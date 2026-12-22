import fs from 'node:fs';
import path from 'node:path';
import {
  getLocalRepoInfo,
  isPathIgnoredByGit,
  normalizeGitUrl,
  readTwoFilesFromGitRef,
  runGit,
} from './git.mjs';
import {
  parseAgentsMergeGate,
  parseBuildManifests,
  parseChangelog,
  parseDependencyFile,
  parseExpectedDepsTable,
  parseProfileCard,
} from './parsers.mjs';
import {
  compareSemver,
  defaultRangeFor,
  parseSemver,
  satisfiesRange,
  validateReleaseBump,
} from './semver.mjs';
import {
  entityAbsDir,
  filterEntitiesByScope,
  isEntityMaterialized,
  loadConfig,
  loadRegistry,
  loadSummary,
  profilePath,
} from './store.mjs';

function readEntityLocalDeps(repoDir) {
  const depsDir = path.join(repoDir, 'engineering-context', 'dependencies');
  const list = [];
  if (!fs.existsSync(depsDir) || !fs.statSync(depsDir).isDirectory()) return list;
  for (const entry of fs.readdirSync(depsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.md') || entry.name.toLowerCase() === 'readme.md') continue;
    const raw = fs.readFileSync(path.join(depsDir, entry.name), 'utf8');
    list.push(parseDependencyFile(raw, entry.name));
  }
  return list;
}

function detectCycles(adjacency) {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const stack = [];
  const cycles = [];

  for (const node of adjacency.keys()) color.set(node, WHITE);

  function dfs(u) {
    color.set(u, GRAY);
    stack.push(u);
    for (const v of adjacency.get(u) || []) {
      const c = color.get(v) ?? WHITE;
      if (c === GRAY) {
        const idx = stack.indexOf(v);
        cycles.push([...stack.slice(idx), v]);
      } else if (c === WHITE) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, BLACK);
  }

  for (const node of adjacency.keys()) {
    if ((color.get(node) ?? WHITE) === WHITE) dfs(node);
  }
  return cycles;
}

/**
 * 全量 / 按组 / 按实体确定性校验（FR-014, FR-015）
 */
export async function validateWorkspace(workspaceRoot, opts = {}) {
  const config = loadConfig(workspaceRoot);
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group, entityId: opts.entityId });
  const targetIdSet = new Set(targets.map((r) => r.id));

  const errors = [];
  const warnings = [];
  const infos = [];
  const perEntityErrors = new Map();
  const perEntityWarnings = new Map();

  const addIssue = (entityId, level, rule, message, { neverDowngrade = false } = {}) => {
    const repo = registry.repos.find((r) => r.id === entityId);
    const effectiveLevel =
      level === 'error' && repo?.transitional && !neverDowngrade ? 'warning' : level;
    const item = { entityId, rule, message, downgraded: effectiveLevel !== level };
    if (effectiveLevel === 'error') {
      errors.push(item);
      if (entityId) perEntityErrors.set(entityId, (perEntityErrors.get(entityId) || 0) + 1);
    } else {
      warnings.push(item);
      if (entityId) perEntityWarnings.set(entityId, (perEntityWarnings.get(entityId) || 0) + 1);
    }
  };

  for (const repo of targets) {
    if (repo.archived) continue;

    // 1. 集中定位卡校验（存在、含一句话定位、≤5,000 字符）
    const pFile = profilePath(workspaceRoot, repo.id);
    if (!fs.existsSync(pFile)) {
      addIssue(repo.id, 'error', 'profile-missing', `缺少集中定位卡 .bulk/repos/${repo.id}/profile.md`);
    } else {
      const p = parseProfileCard(fs.readFileSync(pFile, 'utf8'));
      if (!p.has_one_liner) {
        addIssue(repo.id, 'error', 'profile-one-liner', `集中定位卡缺少有效的「- 一句话定位：」字段`);
      }
      if (p.exceeds_limit) {
        addIssue(
          repo.id,
          'error',
          'profile-size',
          `集中定位卡字符数超限（${p.char_count} > 5000 字符，含标点空白）`,
        );
      }
    }

    // 2. 本地已物化仓 vs 空壳/轻量实体校验
    const materialized = isEntityMaterialized(workspaceRoot, repo);
    const sumEntry = summary.entities[repo.id];

    if (materialized) {
      const dir = entityAbsDir(workspaceRoot, repo);
      const localInfo = await getLocalRepoInfo(dir);
      const onTargetBranch = localInfo.branch === repo.branch;

      // .gitignore 误忽略依赖声明目录检测
      const ignoredDeps = await isPathIgnoredByGit(dir, 'engineering-context/dependencies/sample.md');
      const ignoredCtx = await isPathIgnoredByGit(dir, 'engineering-context/capability-registry.md');
      if (ignoredDeps || ignoredCtx) {
        addIssue(
          repo.id,
          'warning',
          'gitignore-ignored-deps',
          `子项目 .gitignore 误忽略了 engineering-context/dependencies/ 目录，请移除对应忽略规则以便跨仓提取`,
        );
      }

      let parsedDeps = [];
      let clRaw = null;

      if (onTargetBranch) {
        parsedDeps = readEntityLocalDeps(dir);
        const clPath = path.join(dir, 'CHANGELOG.md');
        if (fs.existsSync(clPath)) clRaw = fs.readFileSync(clPath, 'utf8');
      } else {
        // 非目标分支：从目标分支 Git ref 读取双文件，避免误读临时开发分支
        addIssue(
          repo.id,
          'warning',
          'non-target-branch',
          `当前签出分支为 ${localInfo.branch}（目标分支 ${repo.branch}），已从目标分支 ref 读取契约双文件并跳过工作区构建清单比对`,
        );
        const refCandidates = [repo.branch, `origin/${repo.branch}`];
        for (const ref of refCandidates) {
          const check = await runGit(['rev-parse', '--verify', ref], { cwd: dir });
          if (check.ok) {
            const refData = await readTwoFilesFromGitRef(dir, ref);
            parsedDeps = refData.dependencies.map((f) => parseDependencyFile(f.content, f.fileName));
            clRaw = refData.changelog;
            break;
          }
        }
      }

      const manifests = onTargetBranch ? parseBuildManifests(dir) : new Map();

      for (const dep of parsedDeps) {
        if (dep.has_credentials) {
          addIssue(
            repo.id,
            'error',
            'dep-credentials',
            `${dep.file_name}: 仓库地址含明文凭据，严禁入库`,
            { neverDowngrade: true },
          );
        }
        for (const errMsg of dep.errors) {
          if (errMsg.includes('凭据')) continue;
          addIssue(repo.id, 'error', 'dep-format', errMsg);
        }
        for (const warnMsg of dep.warnings) {
          addIssue(repo.id, 'warning', 'dep-format', warnMsg);
        }

        // 本地构建清单版本漂移提醒（仅本地目标分支完整源码生效）
        if (onTargetBranch && dep.locked_version && dep.locked_version !== '未发布') {
          const cleanLocked = dep.locked_version.replace(/^[vV](?=\d)/, '');
          const m = manifests.get(dep.upstream_name);
          if (m && m.version !== cleanLocked) {
            addIssue(
              repo.id,
              'warning',
              'manifest-version-drift',
              `${dep.file_name}: 构建清单 ${m.source} 中 ${dep.upstream_name} 版本为 ${m.version}，与依赖声明锁定版本 ${cleanLocked} 不一致`,
            );
          }
        }
      }

      if (clRaw === null) {
        addIssue(repo.id, 'error', 'changelog-missing', `缺少仓库根 CHANGELOG.md`);
      } else {
        const cl = parseChangelog(clRaw);
        if (!cl.unreleased) {
          addIssue(repo.id, 'error', 'changelog-unreleased', `CHANGELOG.md 缺少顶部「## 未发布」节`);
        } else if (cl.unreleased.unknown_subsections.length > 0) {
          addIssue(
            repo.id,
            'error',
            'changelog-subsection',
            `CHANGELOG.md 「## 未发布」含非法小节：${cl.unreleased.unknown_subsections.join(', ')}`,
          );
        }
      }
    } else if (sumEntry) {
      // 未物化/轻量空壳：复用共享脱敏摘要中的契约校验问题（跳过本地构建清单与 .gitignore）
      if (!sumEntry.has_changelog) {
        addIssue(repo.id, 'error', 'changelog-missing', `远端提取未发现仓库根 CHANGELOG.md`);
      }
      for (const clMsg of sumEntry.changelog_issues || []) {
        addIssue(repo.id, 'error', 'changelog-format', clMsg);
      }
      for (const iss of sumEntry.dep_validation_issues || []) {
        addIssue(repo.id, iss.level || 'error', iss.rule || 'dep-format', iss.message, {
          neverDowngrade: Boolean(iss.never_downgrade),
        });
      }
      for (const d of sumEntry.deps || []) {
        if (d.git_url === '[REDACTED_CREDENTIALS]' && !(sumEntry.dep_validation_issues || []).some((x) => x.rule === 'dep-credentials')) {
          addIssue(repo.id, 'error', 'dep-credentials', `依赖 ${d.upstream_name} 仓库地址含明文凭据`, {
            neverDowngrade: true,
          });
        }
      }
    }

    // 3. 对已归档实体的引用检查
    if (sumEntry && Array.isArray(sumEntry.deps)) {
      for (const d of sumEntry.deps) {
        if (d.scope !== '作用域内' || !d.target_id) continue;
        const upRepo = registry.repos.find((r) => r.id === d.target_id);
        if (upRepo?.archived) {
          addIssue(
            repo.id,
            'error',
            'dep-archived',
            `活跃实体 ${repo.id} 仍依赖已归档实体 ${upRepo.id}，请清理或重新激活上游`,
          );
        }
      }
    }
  }

  // 4. 全工作区循环依赖检查（永不降级）
  const adj = new Map();
  for (const r of registry.repos) {
    if (r.archived) continue;
    const entry = summary.entities[r.id];
    const outs = [];
    if (entry && Array.isArray(entry.deps)) {
      for (const d of entry.deps) {
        if (d.scope === '作用域内' && d.target_id) outs.push(d.target_id);
      }
    }
    adj.set(r.id, outs);
  }
  const cycles = detectCycles(adj);
  for (const cyc of cycles) {
    if (cyc.some((id) => targetIdSet.has(id))) {
      addIssue(
        cyc[0],
        'error',
        'cyclic-dependency',
        `检测到循环依赖：${cyc.join(' -> ')}`,
        { neverDowngrade: true },
      );
    }
  }

  // 5. 设计 vs 现实架构漂移校验（docs/ARCHITECTURE.md 预期项目间依赖表）
  const archRel = config.architecture_doc || 'docs/ARCHITECTURE.md';
  const archPath = path.join(workspaceRoot, archRel);
  if (!fs.existsSync(archPath)) {
    if (opts.strict) {
      errors.push({ entityId: null, rule: 'architecture-doc-missing', message: `严格模式下缺少架构文档 ${archRel}` });
    } else {
      infos.push(`未找到架构文档 ${archRel}，已跳过架构漂移比对（传 --strict 可升级为报错）。`);
    }
  } else {
    const parsedArch = parseExpectedDepsTable(fs.readFileSync(archPath, 'utf8'));
    if (!parsedArch.found || !parsedArch.valid_header) {
      const msg = !parsedArch.found
        ? `${archRel} 未填写「预期项目间依赖表」`
        : `${archRel} 「预期项目间依赖表」表头不合规（须含：下游实体 | 上游实体 | 允许版本范围 | 依赖说明）`;
      if (opts.strict) {
        errors.push({ entityId: null, rule: 'architecture-table-missing', message: `严格模式报错：${msg}` });
      } else {
        infos.push(`${msg}，已跳过架构漂移比对（传 --strict 可升级为报错）。`);
      }
    } else {
      const expectedMap = new Map();
      for (const row of parsedArch.rows) {
        if (!targetIdSet.has(row.downstream) && (opts.group || opts.entityId)) continue;
        expectedMap.set(`${row.downstream}->${row.upstream}`, row);
      }

      const actualSet = new Set();
      for (const repo of targets) {
        if (repo.archived) continue;
        const entry = summary.entities[repo.id];
        if (!entry || !Array.isArray(entry.deps)) continue;
        for (const d of entry.deps) {
          if (d.scope !== '作用域内') continue;
          const upId = d.target_id || d.upstream_name;
          const edgeKey = `${repo.id}->${upId}`;
          actualSet.add(edgeKey);
          if (!expectedMap.has(edgeKey)) {
            addIssue(
              repo.id,
              opts.strict ? 'error' : 'warning',
              'architecture-drift-undeclared',
              `架构漂移（未声明依赖）：实际存在 ${repo.id} -> ${upId}，但 ${archRel} 预期项目间依赖表未记录`,
            );
          }
        }
      }

      for (const [edgeKey, row] of expectedMap.entries()) {
        if (!actualSet.has(edgeKey)) {
          addIssue(
            row.downstream,
            opts.strict ? 'error' : 'warning',
            'architecture-drift-missing',
            `架构漂移（缺失预期依赖）：${archRel} 预期 ${row.downstream} -> ${row.upstream}，但实际依赖声明未发现`,
          );
        }
      }
    }
  }

  const perEntityStatus = {};
  for (const repo of targets) {
    if ((perEntityErrors.get(repo.id) || 0) > 0) perEntityStatus[repo.id] = '失败';
    else if ((perEntityWarnings.get(repo.id) || 0) > 0) perEntityStatus[repo.id] = '告警';
    else perEntityStatus[repo.id] = '通过';
  }

  return {
    ok: errors.length === 0,
    refreshed_at: summary.refreshed_at || '尚未刷新',
    refresh_source: summary.refresh_source || 'local',
    errors,
    warnings,
    infos,
    perEntityStatus,
  };
}

/**
 * 只读导出 docs/ARCHITECTURE.md 预期项目间依赖表草稿（FR-015）
 */
export function exportDepsDraft(workspaceRoot, opts = {}) {
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group });

  const lines = [
    '## 预期项目间依赖表',
    '',
    '| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |',
    '|---|---|---|---|',
  ];

  const seen = new Set();
  let count = 0;
  for (const repo of [...targets].sort((a, b) => a.id.localeCompare(b.id))) {
    if (repo.archived) continue;
    const entry = summary.entities[repo.id];
    if (!entry || !Array.isArray(entry.deps)) continue;
    for (const d of entry.deps) {
      if (d.scope !== '作用域内') continue;
      const upId = d.target_id || d.upstream_name;
      const key = `${repo.id}->${upId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const range = d.allowed_range || defaultRangeFor(d.locked_version) || '—';
      const ifaces = Array.isArray(d.interfaces) && d.interfaces.length > 0 ? `使用：${d.interfaces.join(', ')}` : '作用域内依赖';
      lines.push(`| ${repo.id} | ${upId} | \`${range}\` | ${ifaces} |`);
      count++;
    }
  }

  if (count === 0) {
    lines.push('| — | — | — | — |');
  }
  return { ok: true, count, markdown: lines.join('\n') };
}

function resolveTargetRepoDir(workspaceRoot, targetArg) {
  if (!targetArg) return process.cwd();
  const asPath = path.resolve(targetArg);
  if (fs.existsSync(asPath) && fs.statSync(asPath).isDirectory()) {
    return asPath;
  }
  if (workspaceRoot) {
    const registry = loadRegistry(workspaceRoot);
    const entity = registry.repos.find((r) => r.id === targetArg);
    if (entity) return entityAbsDir(workspaceRoot, entity);
  }
  return asPath;
}

function collectSectionEntries(section) {
  if (!section || !section.subsections) return [];
  const all = [];
  for (const [sub, items] of Object.entries(section.subsections)) {
    for (const text of items || []) {
      all.push(`${sub}::${text}`);
    }
  }
  return all;
}

function countAddedEntries(baseList, curList) {
  const counts = new Map();
  for (const item of baseList) {
    counts.set(item, (counts.get(item) || 0) + 1);
  }
  let added = 0;
  for (const item of curList) {
    const left = counts.get(item) || 0;
    if (left > 0) {
      counts.set(item, left - 1);
    } else {
      added++;
    }
  }
  return added;
}

/**
 * 合入前程序化护栏（FR-016）：
 * 结构化比对 base 版本与当前 CHANGELOG.md：
 * - 必须满足二选一：
 *   (A) 「## 未发布」相较基线真正新增了至少 1 条记录，且其「不兼容」条目均含接口名与旧/新/迁移；
 *   (B) 相较基线新增了一个发版节（merge-gate="pr" 备好发版件或发版提交），新版本节合规且至少含 1 条记录（此时允许顶部「## 未发布」为空）。
 * - 仅修改历史已发版节、或未改 CHANGELOG.md（即使 ## 未发布 已有旧提交条目）均严格阻断！
 */
export async function checkMergeGate(workspaceRoot, targetArg, opts = {}) {
  const repoDir = resolveTargetRepoDir(workspaceRoot, targetArg);
  const clPath = path.join(repoDir, 'CHANGELOG.md');
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(clPath)) {
    return { ok: false, errors: [`缺少仓库根 CHANGELOG.md：${clPath}`], warnings };
  }

  const raw = fs.readFileSync(clPath, 'utf8');
  const curCl = parseChangelog(raw);

  if (!curCl.unreleased) {
    errors.push('CHANGELOG.md 缺少顶部「## 未发布」节');
    return { ok: false, errors, warnings };
  }
  if (curCl.unreleased.unknown_subsections.length > 0) {
    errors.push(`「## 未发布」含非法小节：${curCl.unreleased.unknown_subsections.join(', ')}`);
  }

  const agentsPath = path.join(repoDir, 'AGENTS.md');
  const mergeGateMode = fs.existsSync(agentsPath) ? parseAgentsMergeGate(fs.readFileSync(agentsPath, 'utf8')) : null;

  // 解析基线 ref 并结构化加载 base CHANGELOG.md
  let baseRef = null;
  let baseCl = null;
  if (fs.existsSync(path.join(repoDir, '.git'))) {
    if (opts.base) {
      baseRef = opts.base;
    } else {
      // 若工作区/暂存区对 CHANGELOG.md 有未提交改动，基线取 HEAD；
      // 否则（工作区干净，或改了代码未改 CHANGELOG.md），基线取 HEAD~1 以检测本次提交是否写了 CHANGELOG！
      const wdDiff = await runGit(['diff', '--name-only', 'HEAD', '--', 'CHANGELOG.md'], { cwd: repoDir });
      if (wdDiff.ok && wdDiff.stdout.trim()) {
        baseRef = 'HEAD';
      } else {
        const hasParent = await runGit(['rev-parse', '--verify', 'HEAD~1'], { cwd: repoDir });
        if (hasParent.ok) {
          baseRef = 'HEAD~1';
        }
      }
    }

    if (baseRef) {
      const baseShow = await runGit(['show', `${baseRef}:CHANGELOG.md`], { cwd: repoDir });
      baseCl = baseShow.ok ? parseChangelog(baseShow.stdout) : parseChangelog('');
    }
  }

  if (baseCl) {
    const baseReleaseHeadings = new Set(baseCl.released.map((r) => r.heading));
    const newlyAddedReleases = curCl.released.filter((r) => !baseReleaseHeadings.has(r.heading));

    // 路径 B：相较基线新增了发版节（merge-gate="pr" 备好发版件或发版提交）
    if (newlyAddedReleases.length > 0) {
      const topRelease = newlyAddedReleases[0];
      if (!topRelease.valid_heading) {
        errors.push(`新版本节标题不合规（须为严格 SemVer + YYYY-MM-DD）：## ${topRelease.heading}`);
      }
      if (topRelease.items_count === 0) {
        errors.push(`新版本节 ## ${topRelease.heading} 至少须含 1 条变更记录`);
      }
      if (topRelease.unknown_subsections.length > 0) {
        errors.push(`新版本节 ## ${topRelease.heading} 含非法小节：${topRelease.unknown_subsections.join(', ')}`);
      }
      for (const b of topRelease.breaking_items) {
        if (!b.valid_breaking) {
          errors.push(`新版本节「不兼容」条目缺少必填三项（接口名 / 旧：/ 新：/ 迁移：）：${b.summary}`);
        }
      }
      return {
        ok: errors.length === 0,
        mode: 'release-commit',
        checkedSection: topRelease.heading,
        errors,
        warnings,
      };
    }

    // 路径 A：常规合入 —— 严格校验 ## 未发布 相较基线新增了至少 1 条条目（编辑历史版本节不计！）
    const baseUnreleasedItems = collectSectionEntries(baseCl.unreleased);
    const curUnreleasedItems = collectSectionEntries(curCl.unreleased);
    const addedInUnreleased = countAddedEntries(baseUnreleasedItems, curUnreleasedItems);

    if (addedInUnreleased === 0) {
      errors.push(
        `本次变更相较基线（${baseRef}）未在 CHANGELOG.md 的「## 未发布」下新增至少 1 条记录（仅修改历史版本节或保留旧条目不通过）`,
      );
    }
    for (const b of curCl.unreleased.breaking_items) {
      if (!b.valid_breaking) {
        errors.push(`「## 未发布 / 不兼容」条目缺少必填三项（接口名 / 旧：/ 新：/ 迁移：）：${b.summary}`);
      }
    }
    return {
      ok: errors.length === 0,
      mode: 'unreleased',
      checkedSection: '未发布',
      errors,
      warnings,
    };
  }

  // 无 Git 基线（首次提交或非 Git 目录）回退检查当前文件内容
  if (mergeGateMode === 'pr' && curCl.unreleased.items_count === 0 && curCl.released.length > 0) {
    const topRelease = curCl.released[0];
    if (!topRelease.valid_heading) {
      errors.push(`新版本节标题不合规（须为严格 SemVer + YYYY-MM-DD）：## ${topRelease.heading}`);
    }
    if (topRelease.items_count === 0) {
      errors.push(`新版本节 ## ${topRelease.heading} 至少须含 1 条变更记录`);
    }
    for (const b of topRelease.breaking_items) {
      if (!b.valid_breaking) {
        errors.push(`新版本节「不兼容」条目缺少必填三项（接口名 / 旧：/ 新：/ 迁移：）：${b.summary}`);
      }
    }
    return { ok: errors.length === 0, mode: 'release-commit', checkedSection: topRelease.heading, errors, warnings };
  }

  if (curCl.unreleased.items_count === 0) {
    errors.push('CHANGELOG.md 的「## 未发布」下至少须包含 1 条记录');
  }
  for (const b of curCl.unreleased.breaking_items) {
    if (!b.valid_breaking) {
      errors.push(`「## 未发布 / 不兼容」条目缺少必填三项（接口名 / 旧：/ 新：/ 迁移：）：${b.summary}`);
    }
  }
  return {
    ok: errors.length === 0,
    mode: 'unreleased',
    checkedSection: '未发布',
    errors,
    warnings,
  };
}

/**
 * 发版门校验（FR-017）：
 * 仅校验最新发版节（历史已发版节豁免）：严格 SemVer 标题、不兼容三项与主/次版本升位规则（含 0.x 例外）
 */
export function checkReleaseGate(workspaceRoot, targetArg) {
  const repoDir = resolveTargetRepoDir(workspaceRoot, targetArg);
  const clPath = path.join(repoDir, 'CHANGELOG.md');
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(clPath)) {
    return { ok: false, errors: [`缺少仓库根 CHANGELOG.md：${clPath}`], warnings };
  }

  const cl = parseChangelog(fs.readFileSync(clPath, 'utf8'));
  if (cl.released.length === 0) {
    return { ok: false, errors: ['CHANGELOG.md 尚未包含任何已发布版本节（## X.Y.Z — YYYY-MM-DD）'], warnings };
  }

  const latest = cl.released[0];
  const prev = cl.released[1] || null;

  if (!latest.valid_heading) {
    errors.push(`最新发版节标题不合规（须为 ## X.Y.Z — YYYY-MM-DD，不含 v 前缀）：## ${latest.heading}`);
  }
  if (latest.items_count === 0) {
    errors.push(`最新发版节 ## ${latest.heading} 不能为空，至少须含 1 条变更记录`);
  }
  if (latest.unknown_subsections.length > 0) {
    errors.push(`最新发版节 ## ${latest.heading} 含非法小节：${latest.unknown_subsections.join(', ')}`);
  }
  for (const b of latest.breaking_items) {
    if (!b.valid_breaking) {
      errors.push(`最新发版节「不兼容」条目缺少必填三项（接口名 / 旧：/ 新：/ 迁移：）：${b.summary}`);
    }
  }

  const bump = validateReleaseBump(prev?.version || null, latest.version, latest.breaking_items.length > 0);
  if (!bump.ok) {
    errors.push(bump.reason);
  }

  return {
    ok: errors.length === 0,
    version: latest.version,
    previousVersion: prev?.version || null,
    hasBreaking: latest.breaking_items.length > 0,
    errors,
    warnings,
  };
}

/**
 * 下游升级自主五步程序化侦测（FR-018）
 */
export function checkUpgradeGate(workspaceRoot, downstreamArg, upstreamArg, opts = {}) {
  const downstreamDir = resolveTargetRepoDir(workspaceRoot, downstreamArg);
  const deps = readEntityLocalDeps(downstreamDir);
  const warnings = [];
  const errors = [];
  const infos = [];

  // 校验显式传入的 --target 参数格式（仅允许「未发布」或合法 SemVer）
  if (opts.target !== undefined && opts.target !== null && opts.target !== '' && opts.target !== '未发布') {
    if (!parseSemver(opts.target, { allowPrefixV: true })) {
      return {
        ok: false,
        errors: [`目标版本号不合法（须为严格 SemVer 或「未发布」）：${opts.target}`],
        warnings,
        infos,
      };
    }
  }

  const registry = workspaceRoot ? loadRegistry(workspaceRoot) : null;
  const summary = workspaceRoot ? loadSummary(workspaceRoot) : null;

  const upstreamEntity = registry
    ? registry.repos.find((r) => r.id === upstreamArg || r.normalized_url === normalizeGitUrl(upstreamArg))
    : null;

  // Step 1: 读下游依赖声明（含本地调用点）
  const dep = deps.find((d) => {
    if (d.upstream_name === upstreamArg) return true;
    if (path.basename(d.file_name, '.md') === upstreamArg) return true;
    if (upstreamEntity && d.normalized_url && d.normalized_url === upstreamEntity.normalized_url) {
      if (!d.branch || d.branch === upstreamEntity.branch) return true;
    }
    return false;
  });

  if (!dep) {
    return {
      ok: false,
      errors: [`下游 ${downstreamArg} 的 engineering-context/dependencies/ 中未找到对上游 "${upstreamArg}" 的依赖声明`],
      warnings,
      infos,
    };
  }

  const manifests = parseBuildManifests(downstreamDir);
  const manifestHit = manifests.get(dep.upstream_name);
  if (manifestHit && dep.locked_version && dep.locked_version !== '未发布') {
    const cleanLocked = dep.locked_version.replace(/^[vV](?=\d)/, '');
    if (manifestHit.version !== cleanLocked) {
      warnings.push(
        `[构建清单漂移] ${manifestHit.source} 中 ${dep.upstream_name}=${manifestHit.version} 与依赖声明锁定版本 ${cleanLocked} 不一致`,
      );
    }
  }

  // Step 2: 获取上游不兼容变更来源（优先本地上游 CHANGELOG.md -> 回退 .bulk/summary.yaml -> 无 repo_bulk 优雅降级）
  let sourceKind = null;
  let breakingByVersion = null;
  let upstreamCurrentVer = null;

  if (workspaceRoot && upstreamEntity && isEntityMaterialized(workspaceRoot, upstreamEntity)) {
    const upClPath = path.join(entityAbsDir(workspaceRoot, upstreamEntity), 'CHANGELOG.md');
    if (fs.existsSync(upClPath)) {
      const parsedUp = parseChangelog(fs.readFileSync(upClPath, 'utf8'));
      breakingByVersion = parsedUp.breaking_changes;
      upstreamCurrentVer = parsedUp.current_version;
      sourceKind = 'local_changelog';
    }
  }

  if (!breakingByVersion && summary && upstreamEntity && summary.entities[upstreamEntity.id]) {
    const sumUp = summary.entities[upstreamEntity.id];
    breakingByVersion = sumUp.breaking_changes || {};
    upstreamCurrentVer = sumUp.current_version || '未发布';
    sourceKind = 'bulk_summary';
  }

  if (!breakingByVersion) {
    warnings.push(
      `[优雅降级] 未探测到 repo_bulk 工作区或上游 "${upstreamArg}" 的 CHANGELOG/共享摘要，请人工核对上游发版说明后再继续升级。`,
    );
    return {
      ok: true,
      degraded: true,
      source: 'none',
      lockedVersion: dep.locked_version,
      targetVersion: opts.target || null,
      matched: [],
      unmatchedBreaking: [],
      errors,
      warnings,
      infos,
    };
  }

  const lockedVer = dep.locked_version || '未发布';
  const targetVer = opts.target || upstreamCurrentVer || '未发布';
  const isPreviewUnreleased = targetVer === '未发布';

  if (!isPreviewUnreleased && !parseSemver(targetVer, { allowPrefixV: true })) {
    return {
      ok: false,
      errors: [`目标版本号不合法（须为严格 SemVer 或「未发布」）：${targetVer}`],
      warnings,
      infos,
    };
  }

  const effectiveRange = dep.allowed_range || defaultRangeFor(lockedVer);

  if (!isPreviewUnreleased && lockedVer !== '未发布') {
    const cmp = compareSemver(targetVer, lockedVer, { allowPrefixV: true });
    if (cmp === 0) {
      infos.push(`上游 ${upstreamArg} 锁定版本与目标版本一致（${lockedVer}），无需升级检查。`);
      return {
        ok: true,
        noChange: true,
        source: sourceKind,
        lockedVersion: lockedVer,
        targetVersion: targetVer,
        effectiveRange,
        matched: [],
        unmatchedBreaking: [],
        errors,
        warnings,
        infos,
      };
    }
    if (cmp !== null && cmp < 0) {
      warnings.push(`[降级提醒] 目标版本 ${targetVer} 低于当前锁定版本 ${lockedVer}，属于版本降级，请人工核对兼容性。`);
      return {
        ok: true,
        downgrade: true,
        source: sourceKind,
        lockedVersion: lockedVer,
        targetVersion: targetVer,
        effectiveRange,
        matched: [],
        unmatchedBreaking: [],
        errors,
        warnings,
        infos,
      };
    }
  }

  if (lockedVer === '未发布' && !isPreviewUnreleased) {
    warnings.push(`[首次锁定提醒] 当前声明版本为「未发布」，首次锁定至 ${targetVer}，请逐项确认兼容性。`);
  }

  const intervalBreaking = [];
  const versionKeys = Object.keys(breakingByVersion || {});
  for (const vk of versionKeys) {
    const items = breakingByVersion[vk] || [];
    if (items.length === 0) continue;

    if (vk === '未发布') {
      if (isPreviewUnreleased) {
        for (const it of items) intervalBreaking.push({ version: '未发布', ...it });
      }
      continue;
    }

    const pv = parseSemver(vk, { allowPrefixV: true });
    if (!pv) continue;

    const gtLocked =
      lockedVer === '未发布' ? true : (compareSemver(pv, lockedVer, { allowPrefixV: true }) ?? 0) > 0;
    const lteTarget = isPreviewUnreleased
      ? true
      : (compareSemver(pv, targetVer, { allowPrefixV: true }) ?? 1) <= 0;

    if (gtLocked && lteTarget) {
      for (const it of items) intervalBreaking.push({ version: vk, ...it });
    }
  }

  // Step 3: 按接口名与下游「用到的部分」取精确交集
  const usageMap = new Map();
  for (const u of dep.usages) {
    if (!usageMap.has(u.interface_name)) usageMap.set(u.interface_name, []);
    usageMap.get(u.interface_name).push(u);
  }

  const matched = [];
  const unmatchedBreaking = [];
  for (const b of intervalBreaking) {
    const hits = usageMap.get(b.interface_name);
    if (hits && hits.length > 0) {
      matched.push({
        version: b.version,
        interface_name: b.interface_name,
        summary: b.summary,
        call_sites: hits.map((h) => h.call_site),
      });
    } else {
      unmatchedBreaking.push(b);
    }
  }

  // Step 4: 版本范围判定与兜底提醒
  const inRange = isPreviewUnreleased
    ? true
    : effectiveRange
      ? satisfiesRange(targetVer, effectiveRange)
      : true;

  if (isPreviewUnreleased) {
    if (intervalBreaking.length > 0) {
      warnings.push(
        `[预演提醒] 目标「未发布」区间含 ${intervalBreaking.length} 条不兼容变更（命中下游接口 ${matched.length} 条），请在联调前核对迁移步骤。`,
      );
    } else {
      infos.push(`预演「未发布」区间无不兼容变更。`);
    }
  } else if (!inRange) {
    if (intervalBreaking.length > 0) {
      errors.push(
        `[升级阻断] 目标版本 ${targetVer} 超出允许版本范围（${effectiveRange}）且区间包含 ${intervalBreaking.length} 条不兼容变更（命中下游接口 ${matched.length} 条），请核对迁移并同步更新允许版本范围。`,
      );
    } else {
      warnings.push(
        `[超范围告警] 目标版本 ${targetVer} 超出允许版本范围（${effectiveRange}），但区间无不兼容变更，建议确认后更新允许版本范围。`,
      );
    }
  } else if (intervalBreaking.length > 0) {
    warnings.push(
      `[范围内不兼容提醒] 目标版本 ${targetVer} 在允许范围（${effectiveRange}）内，但区间含 ${intervalBreaking.length} 条不兼容变更（命中 ${matched.length} 条），请按迁移步骤核对调用点（不阻断 CI）。`,
    );
  }

  if (intervalBreaking.length > 0 && matched.length === 0) {
    warnings.push(
      `[兜底人工核对] 区间包含 ${intervalBreaking.length} 条不兼容变更，但与下游「用到的部分」按接口名精确交集为空（可能存在接口名写法不一致），请人工逐条核对以下不兼容项。`,
    );
  }

  infos.push(
    `[升级收尾] 确认完成后请更新 engineering-context/dependencies/${dep.file_name} 的「上游与当前版本」与「确认时间」。`,
  );

  return {
    ok: errors.length === 0,
    source: sourceKind,
    refreshed_at: summary?.refreshed_at || null,
    refresh_source: summary?.refresh_source || null,
    lockedVersion: lockedVer,
    targetVersion: targetVer,
    effectiveRange,
    inRange,
    intervalBreaking,
    matched,
    unmatchedBreaking,
    errors,
    warnings,
    infos,
  };
}

/**
 * 上游 Spec 兼容取舍确认门反查全部下游影响面（FR-019）
 */
export function checkUpstreamImpact(workspaceRoot, upstreamArg) {
  if (!workspaceRoot) {
    return {
      ok: true,
      degraded: true,
      dependents: [],
      notice: '[优雅降级] 当前不在 repo_bulk 工作区中，无法自动反查跨仓下游清单；按既有单仓流程继续。',
    };
  }
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const upEntity = registry.repos.find((r) => r.id === upstreamArg || r.normalized_url === normalizeGitUrl(upstreamArg));
  const upId = upEntity ? upEntity.id : upstreamArg;

  const dependents = [];
  for (const repo of registry.repos) {
    if (repo.archived || repo.id === upId) continue;
    const entry = summary.entities[repo.id];
    if (!entry || !Array.isArray(entry.deps)) continue;
    for (const d of entry.deps) {
      if (d.scope !== '作用域内') continue;
      if (d.target_id === upId || d.upstream_name === upId) {
        dependents.push({
          downstream_id: repo.id,
          group: repo.group || '/',
          locked_version: d.locked_version || '未发布',
          allowed_range: d.allowed_range || defaultRangeFor(d.locked_version) || '—',
          interfaces: Array.isArray(d.interfaces) ? d.interfaces : [],
        });
      }
    }
  }

  return {
    ok: true,
    degraded: false,
    upstream: upId,
    current_version: summary.entities[upId]?.current_version || '未发布',
    refreshed_at: summary.refreshed_at || '尚未刷新',
    refresh_source: summary.refresh_source || 'local',
    dependents,
  };
}

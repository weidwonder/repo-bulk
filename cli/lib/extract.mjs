import fs from 'node:fs';
import path from 'node:path';
import {
  extractRemoteTwoFiles,
  getLocalRepoInfo,
  readTwoFilesFromGitRef,
  runGit,
} from './git.mjs';
import {
  parseChangelog,
  parseDependencyFile,
  parseExpectedDepsTable,
  parseProfileCard,
} from './parsers.mjs';
import {
  entityAbsDir,
  isEntityMaterialized,
  isEntitySymlink,
  loadConfig,
  loadLocalState,
  loadRegistry,
  loadSummary,
  mapWithConcurrency,
  profilePath,
  saveLocalState,
  saveSummary,
  statusPath,
  tmpBaseDir,
} from './store.mjs';

/**
 * 从本地已物化仓库的目标分支读取两类文件（绝不扫描开发期临时分支与 worktree，忽略 dependencies 子目录）。
 */
export async function readLocalTwoFiles(repoDir, targetBranch, opts = {}) {
  const info = await getLocalRepoInfo(repoDir, opts);
  const dependencies = [];
  let changelog = null;
  let commit = info.head_commit;

  // 若当前签出分支正是目标分支，从工作区读顶层文件（兼容本地未提交校验）；
  // 若当前签出非目标分支（如临时开发分支），直接通过 git 对象库读取目标分支，避免污染。
  if (info.branch === targetBranch) {
    const depsDir = path.join(repoDir, 'engineering-context', 'dependencies');
    if (fs.existsSync(depsDir) && fs.statSync(depsDir).isDirectory()) {
      for (const entry of fs.readdirSync(depsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!entry.name.endsWith('.md')) continue;
        if (entry.name.toLowerCase() === 'readme.md') continue;
        const content = fs.readFileSync(path.join(depsDir, entry.name), 'utf8');
        dependencies.push({ fileName: entry.name, content });
      }
    }
    const clPath = path.join(repoDir, 'CHANGELOG.md');
    if (fs.existsSync(clPath) && fs.statSync(clPath).isFile()) {
      changelog = fs.readFileSync(clPath, 'utf8');
    }
    return {
      ok: true,
      status: 'ok',
      error: null,
      mode: 'local',
      commit,
      dependencies,
      changelog,
    };
  }

  // 非目标分支时复用 readTwoFilesFromGitRef 从 git ref 读取目标分支
  const refCandidates = [targetBranch, `origin/${targetBranch}`];
  let resolvedRef = null;
  for (const ref of refCandidates) {
    const check = await runGit(['rev-parse', '--verify', '--short=8', ref], { cwd: repoDir, ...opts });
    if (check.ok) {
      resolvedRef = ref;
      break;
    }
  }
  if (!resolvedRef) {
    return {
      ok: false,
      status: 'branch_not_found',
      error: `本地仓库缺少目标分支 ${targetBranch}`,
      mode: 'local',
      commit: null,
      dependencies: [],
      changelog: null,
    };
  }

  const refData = await readTwoFilesFromGitRef(repoDir, resolvedRef, opts);
  return {
    ok: true,
    status: 'ok',
    error: null,
    mode: 'local_ref',
    commit: refData.commit,
    dependencies: refData.dependencies,
    changelog: refData.changelog,
  };
}

/**
 * 提取单个实体的两类文件（本地已物化优先，否则远端双文件提取）。
 */
export async function extractEntityTwoFiles(workspaceRoot, entity, opts = {}) {
  const timeoutMs = opts.timeoutMs || 30000;
  if (isEntityMaterialized(workspaceRoot, entity)) {
    const dir = entityAbsDir(workspaceRoot, entity);
    const localRes = await readLocalTwoFiles(dir, entity.branch, { timeoutMs });
    if (localRes.ok) return localRes;
  }
  const remoteRes = await extractRemoteTwoFiles(entity.git_url, entity.branch, tmpBaseDir(workspaceRoot), { timeoutMs });
  return {
    ...remoteRes,
    mode: 'remote',
  };
}

export function resolveDepTargetId(dep, allEntities) {
  if (!dep || dep.scope !== '作用域内' || !dep.normalized_url) return null;
  const byUrl = allEntities.filter((e) => e.normalized_url === dep.normalized_url);
  if (byUrl.length === 0) return null;
  if (dep.branch) {
    const exact = byUrl.find((e) => e.branch === dep.branch);
    return exact ? exact.id : null;
  }
  const def = byUrl.find((e) => e.is_default_branch);
  if (def) return def.id;
  return byUrl[0].id;
}

/**
 * 严格脱敏构造共享 summary.yaml 的单实体条目：
 * 绝不包含任何源码、原文正文或内部调用点（文件:行）！
 */
export function buildSanitizedEntitySummary(workspaceRoot, entity, extracted, allEntities) {
  const pFile = profilePath(workspaceRoot, entity.id);
  const profileRaw = fs.existsSync(pFile) ? fs.readFileSync(pFile, 'utf8') : '';
  const profile = parseProfileCard(profileRaw);

  const parsedDeps = (extracted.dependencies || []).map((f) => parseDependencyFile(f.content, f.fileName));
  const sanitizedDeps = parsedDeps.map((d) => ({
    upstream_name: d.upstream_name,
    target_id: resolveDepTargetId(d, allEntities),
    scope: d.scope,
    git_url: d.has_credentials ? '[REDACTED_CREDENTIALS]' : d.git_url,
    normalized_url: d.has_credentials ? null : d.normalized_url,
    branch: d.branch,
    allowed_range: d.allowed_range,
    locked_version: d.locked_version,
    // 严格仅保留公开接口名清单，严禁写入 call_site（文件:行）或 notes
    interfaces: d.usages.map((u) => u.interface_name),
  }));

  // 仅保留脱敏后的格式/范围/凭据规则问题（不含调用点或源码路径），供空壳/轻量实体校验复用
  const dep_validation_issues = [];
  for (const d of parsedDeps) {
    if (d.has_credentials) {
      dep_validation_issues.push({
        level: 'error',
        rule: 'dep-credentials',
        message: `${d.file_name}: 仓库地址含明文凭据，严禁入库`,
        never_downgrade: true,
      });
    }
    for (const errMsg of d.errors) {
      if (errMsg.includes('凭据')) continue;
      dep_validation_issues.push({
        level: 'error',
        rule: 'dep-format',
        message: errMsg,
        never_downgrade: false,
      });
    }
    for (const warnMsg of d.warnings) {
      dep_validation_issues.push({
        level: 'warning',
        rule: 'dep-format',
        message: warnMsg,
        never_downgrade: false,
      });
    }
  }

  const parsedCl = extracted.changelog !== null ? parseChangelog(extracted.changelog) : null;
  const changelog_issues = [];
  if (parsedCl) {
    if (!parsedCl.unreleased) {
      changelog_issues.push('CHANGELOG.md 缺少顶部「## 未发布」节');
    } else if (parsedCl.unreleased.unknown_subsections.length > 0) {
      changelog_issues.push(`CHANGELOG.md 「## 未发布」含非法小节：${parsedCl.unreleased.unknown_subsections.join(', ')}`);
    }
  }

  return {
    id: entity.id,
    group: entity.group || '',
    one_liner: profile.has_one_liner ? profile.one_liner : '（待补充一句话定位）',
    current_version: parsedCl ? parsedCl.current_version : '未发布',
    has_unreleased_entries: parsedCl ? parsedCl.has_unreleased_entries : false,
    has_changelog: extracted.changelog !== null,
    changelog_issues,
    fan_in: 0,
    fan_out: 0,
    deps: sanitizedDeps,
    dep_validation_issues,
    breaking_changes: parsedCl ? parsedCl.breaking_changes : {},
    validation_status: 'ok',
    drift_flags: [],
    last_commit: extracted.commit || null,
    last_extracted_at: new Date().toISOString(),
    extract_mode: extracted.mode || 'remote',
    light: Boolean(entity.light),
    archived: Boolean(entity.archived),
    transitional: Boolean(entity.transitional),
  };
}

function findCyclicNodes(adjacency) {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const stack = [];
  const inCycle = new Set();

  for (const n of adjacency.keys()) color.set(n, WHITE);

  function dfs(u) {
    color.set(u, GRAY);
    stack.push(u);
    for (const v of adjacency.get(u) || []) {
      const c = color.get(v) ?? WHITE;
      if (c === GRAY) {
        const idx = stack.indexOf(v);
        for (const node of stack.slice(idx)) inCycle.add(node);
      } else if (c === WHITE) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, BLACK);
  }

  for (const n of adjacency.keys()) {
    if ((color.get(n) ?? WHITE) === WHITE) dfs(n);
  }
  return inCycle;
}

/**
 * 重算全量 fan_in / fan_out、target_id、架构漂移标记与真实 validation_status（ok / warn / fail）。
 */
export function recomputeSummaryMetrics(workspaceRoot, registry, summary) {
  const repos = registry.repos || [];
  const entityMap = summary.entities || {};
  const repoIds = new Set(repos.map((r) => r.id));

  for (const key of Object.keys(entityMap)) {
    if (!repoIds.has(key)) {
      delete entityMap[key];
    }
  }

  for (const repo of repos) {
    const entry = entityMap[repo.id];
    if (!entry) continue;
    entry.group = repo.group || '';
    entry.light = Boolean(repo.light);
    entry.archived = Boolean(repo.archived);
    entry.transitional = Boolean(repo.transitional);

    const pFile = profilePath(workspaceRoot, repo.id);
    if (fs.existsSync(pFile)) {
      const profile = parseProfileCard(fs.readFileSync(pFile, 'utf8'));
      if (profile.has_one_liner) {
        entry.one_liner = profile.one_liner;
      } else if (!entry.one_liner) {
        entry.one_liner = '（待补充一句话定位）';
      }
    }

    entry.fan_in = 0;
    entry.fan_out = 0;
    entry.drift_flags = [];
    if (Array.isArray(entry.deps)) {
      for (const d of entry.deps) {
        if (d.scope === '作用域内') {
          d.target_id = resolveDepTargetId(d, repos);
        } else {
          d.target_id = null;
        }
      }
    }
  }

  const actualEdges = new Set();
  const adjacency = new Map();
  for (const repo of repos) {
    if (repo.archived) continue;
    const entry = entityMap[repo.id];
    const outs = [];
    if (entry && Array.isArray(entry.deps)) {
      const seenTargets = new Set();
      for (const d of entry.deps) {
        if (d.scope !== '作用域内' || !d.target_id) continue;
        if (!seenTargets.has(d.target_id)) {
          seenTargets.add(d.target_id);
          outs.push(d.target_id);
          entry.fan_out++;
          if (entityMap[d.target_id]) {
            entityMap[d.target_id].fan_in++;
          }
          actualEdges.add(`${repo.id}->${d.target_id}`);
        }
      }
    }
    adjacency.set(repo.id, outs);
  }

  // 计算架构漂移标记
  const config = loadConfig(workspaceRoot);
  const archPath = path.join(workspaceRoot, config.architecture_doc || 'docs/ARCHITECTURE.md');
  if (fs.existsSync(archPath)) {
    const parsedArch = parseExpectedDepsTable(fs.readFileSync(archPath, 'utf8'));
    if (parsedArch.found && parsedArch.valid_header) {
      const expectedEdges = new Set(parsedArch.rows.map((r) => `${r.downstream}->${r.upstream}`));
      for (const edge of actualEdges) {
        if (!expectedEdges.has(edge)) {
          const [down, up] = edge.split('->');
          if (entityMap[down]) entityMap[down].drift_flags.push(`未声明依赖:${up}`);
        }
      }
      for (const edge of expectedEdges) {
        if (!actualEdges.has(edge)) {
          const [down, up] = edge.split('->');
          if (entityMap[down]) entityMap[down].drift_flags.push(`缺失预期依赖:${up}`);
        }
      }
    }
  }

  // 计算各实体真实的 validation_status（ok / warn / fail）
  const cyclicNodes = findCyclicNodes(adjacency);
  const archivedSet = new Set(repos.filter((r) => r.archived).map((r) => r.id));

  for (const repo of repos) {
    const entry = entityMap[repo.id];
    if (!entry) continue;
    if (repo.archived) {
      entry.validation_status = 'ok';
      continue;
    }

    let hasErr = false;
    let hasWarn = false;
    const mark = (level, neverDowngrade = false) => {
      if (level === 'error') {
        if (repo.transitional && !neverDowngrade) hasWarn = true;
        else hasErr = true;
      } else if (level === 'warning') {
        hasWarn = true;
      }
    };

    // 1) 定位卡
    const pFile = profilePath(workspaceRoot, repo.id);
    if (!fs.existsSync(pFile)) {
      mark('error');
    } else {
      const p = parseProfileCard(fs.readFileSync(pFile, 'utf8'));
      if (!p.has_one_liner) mark('error');
      if (p.exceeds_limit) mark('error');
    }

    // 2) CHANGELOG
    if (entry.has_changelog === false) mark('error');
    if (Array.isArray(entry.changelog_issues) && entry.changelog_issues.length > 0) mark('error');

    // 3) 依赖声明格式 / 凭据 / 归档引用
    for (const iss of entry.dep_validation_issues || []) {
      mark(iss.level || 'error', Boolean(iss.never_downgrade));
    }
    for (const d of entry.deps || []) {
      if (d.git_url === '[REDACTED_CREDENTIALS]') mark('error', true);
      if (d.scope === '作用域内' && d.target_id && archivedSet.has(d.target_id)) mark('error');
    }

    // 4) 循环依赖（永不降级）
    if (cyclicNodes.has(repo.id)) mark('error', true);

    // 5) 架构漂移（默认告警）
    if (Array.isArray(entry.drift_flags) && entry.drift_flags.length > 0) mark('warning');

    entry.validation_status = hasErr ? 'fail' : hasWarn ? 'warn' : 'ok';
  }

  return summary;
}

/**
 * 渲染 .bulk/STATUS.md（严格脱敏，显式标明上次刷新时间与来源）
 */
export function renderStatusMarkdown(workspaceRoot, registry, summary) {
  const repos = registry.repos || [];
  const entities = summary.entities || {};
  const refreshedAt = summary.refreshed_at || new Date().toISOString();
  const source = summary.refresh_source || 'local';

  const lines = [
    '# repo_bulk 状态总览（STATUS）',
    '',
    '> AUTO-GENERATED BY repo_bulk — 禁止手工修改。共享脱敏摘要，不含任何子项目源码或内部调用点。',
    '',
    `- 上次刷新时间：\`${refreshedAt}\`（来源：\`${source}\`）`,
    `- 已登记实体总数：${repos.length}（活跃：${repos.filter((r) => !r.archived).length}，归档：${repos.filter((r) => r.archived).length}，轻量：${repos.filter((r) => r.light).length}）`,
    '',
    '## 实体摘要表',
    '',
    '| 实体 ID | 所属组 | 分支 | 当前版本 | 扇入/扇出 | 模式 | 漂移/状态 | 一句话定位 |',
    '|---|---|---|---|---|---|---|---|',
  ];

  const sorted = [...repos].sort((a, b) => {
    const ga = a.group || '';
    const gb = b.group || '';
    if (ga !== gb) return ga.localeCompare(gb);
    return a.id.localeCompare(b.id);
  });

  if (sorted.length === 0) {
    lines.push('| — | — | — | — | — | — | — | 尚未登记子项目 |');
  } else {
    for (const r of sorted) {
      const e = entities[r.id];
      const groupLabel = r.group ? `\`${r.group}\`` : '`/`';
      const ver = e?.current_version || '未发布';
      const fan = e ? `${e.fan_in}/${e.fan_out}` : '0/0';
      const modeTags = [];
      if (r.archived) modeTags.push('归档');
      if (r.light) modeTags.push('轻量');
      if (r.transitional) modeTags.push('过渡');
      const modeStr = modeTags.length > 0 ? modeTags.join(',') : '常规';
      const statusParts = [];
      if (e?.validation_status === 'fail') statusParts.push('校验失败');
      else if (e?.validation_status === 'warn') statusParts.push('校验告警');
      if (e && Array.isArray(e.drift_flags) && e.drift_flags.length > 0) {
        statusParts.push(...e.drift_flags);
      }
      const driftStr = statusParts.length > 0 ? statusParts.join('；') : '正常';
      const oneLiner = (e?.one_liner || '（暂无摘要）').replace(/\|/g, '\\|');
      lines.push(
        `| \`${r.id}\` | ${groupLabel} | \`${r.branch}\` | \`${ver}\` | ${fan} | ${modeStr} | ${driftStr} | ${oneLiner} |`,
      );
    }
  }

  lines.push('');
  fs.writeFileSync(statusPath(workspaceRoot), `${lines.join('\n')}`, 'utf8');
}

/**
 * 按范围有界并发刷新指定实体列表，遵守双层状态隔离不变量：
 * 当本机访问某实体返回 no_access/unreachable 时，仅写入 .bulk/.local/state.yaml，
 * 绝不覆写或清空共享 .bulk/summary.yaml 中已有的该实体摘要！
 */
export async function extractAndUpdateSummary(workspaceRoot, targetEntities, { source = 'local', timeoutMs = 30000 } = {}) {
  const config = loadConfig(workspaceRoot);
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const localState = loadLocalState(workspaceRoot);
  const concurrency = config.sync?.concurrency || 6;

  const extractedList = await mapWithConcurrency(targetEntities, concurrency, async (entity) => {
    if (entity.archived) {
      return { entity, skipped: true };
    }
    const extracted = await extractEntityTwoFiles(workspaceRoot, entity, { timeoutMs });
    return { entity, skipped: false, extracted };
  });

  const results = [];
  for (const item of extractedList) {
    const { entity, skipped, extracted } = item;
    if (skipped) {
      results.push({ id: entity.id, status: 'skipped_archived' });
      continue;
    }
    const prevLocalLink = isEntitySymlink(workspaceRoot, entity)
      ? localState.entities[entity.id]?.local_link
      : undefined;
    if (!extracted.ok) {
      // 关键不变量：无权限/不可达仅记于本机隔离态，绝不覆写共享 summary.yaml 已有摘要！
      localState.entities[entity.id] = {
        ...(prevLocalLink ? { local_link: prevLocalLink } : {}),
        access: extracted.status,
        checked_at: new Date().toISOString(),
        error: extracted.error || extracted.status,
      };
      results.push({ id: entity.id, status: extracted.status, error: extracted.error });
      continue;
    }

    localState.entities[entity.id] = {
      ...(prevLocalLink ? { local_link: prevLocalLink } : {}),
      access: 'ok',
      checked_at: new Date().toISOString(),
      error: null,
    };
    summary.entities[entity.id] = buildSanitizedEntitySummary(
      workspaceRoot,
      entity,
      extracted,
      registry.repos,
    );
    results.push({ id: entity.id, status: 'ok', mode: extracted.mode });
  }

  summary.refreshed_at = new Date().toISOString();
  summary.refresh_source = source === 'ci' ? 'ci' : 'local';
  recomputeSummaryMetrics(workspaceRoot, registry, summary);
  saveSummary(workspaceRoot, summary);
  saveLocalState(workspaceRoot, localState);
  renderStatusMarkdown(workspaceRoot, registry, summary);

  return { summary, localState, results };
}

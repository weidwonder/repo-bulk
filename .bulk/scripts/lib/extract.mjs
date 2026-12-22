import fs from 'node:fs';
import path from 'node:path';
import {
  extractRemoteTwoFiles,
  getLocalRepoInfo,
  normalizeGitUrl,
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
  loadConfig,
  loadLocalState,
  loadRegistry,
  loadSummary,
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
        if (!entry.isFile()) continue; // 严格忽略子目录（依赖仓事实卡）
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

  // 非目标分支时从 git ref 读取目标分支
  const refCandidates = [targetBranch, `origin/${targetBranch}`];
  let resolvedRef = null;
  for (const ref of refCandidates) {
    const check = await runGit(['rev-parse', '--verify', '--short=8', ref], { cwd: repoDir, ...opts });
    if (check.ok) {
      resolvedRef = ref;
      commit = check.stdout.trim();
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

  const treeRes = await runGit(['ls-tree', resolvedRef, 'engineering-context/dependencies/'], { cwd: repoDir, ...opts });
  if (treeRes.ok && treeRes.stdout.trim()) {
    for (const line of treeRes.stdout.trim().split('\n')) {
      const m = line.match(/^\d+\s+(\w+)\s+[0-9a-f]+\t(.+)$/);
      if (!m) continue;
      const [, type, filePath] = m;
      if (type !== 'blob') continue;
      const base = path.posix.basename(filePath);
      if (!base.endsWith('.md') || base.toLowerCase() === 'readme.md') continue;
      const showRes = await runGit(['show', `${resolvedRef}:${filePath}`], { cwd: repoDir, ...opts });
      if (showRes.ok) {
        dependencies.push({ fileName: base, content: showRes.stdout });
      }
    }
  }
  const clRes = await runGit(['show', `${resolvedRef}:CHANGELOG.md`], { cwd: repoDir, ...opts });
  if (clRes.ok) {
    changelog = clRes.stdout;
  }

  return {
    ok: true,
    status: 'ok',
    error: null,
    mode: 'local_ref',
    commit,
    dependencies,
    changelog,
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
    // 若本地缺目标分支则回退远端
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

  const parsedCl = extracted.changelog !== null ? parseChangelog(extracted.changelog) : null;

  return {
    id: entity.id,
    group: entity.group || '',
    one_liner: profile.has_one_liner ? profile.one_liner : '（待补充一句话定位）',
    current_version: parsedCl ? parsedCl.current_version : '未发布',
    has_unreleased_entries: parsedCl ? parsedCl.has_unreleased_entries : false,
    has_changelog: extracted.changelog !== null,
    fan_in: 0,
    fan_out: 0,
    deps: sanitizedDeps,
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

/**
 * 重算全量 fan_in / fan_out、target_id 与架构漂移标记。
 */
export function recomputeSummaryMetrics(workspaceRoot, registry, summary) {
  const repos = registry.repos || [];
  const entityMap = summary.entities || {};
  const repoIds = new Set(repos.map((r) => r.id));

  // 清理已从 registry 移除的孤立摘要条目
  for (const key of Object.keys(entityMap)) {
    if (!repoIds.has(key)) {
      delete entityMap[key];
    }
  }

  // 刷新元信息字段（group/light/archived/transitional/one_liner）及 target_id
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

  // 计算活跃作用域内依赖扇入/扇出
  const actualEdges = new Set();
  for (const repo of repos) {
    if (repo.archived) continue;
    const entry = entityMap[repo.id];
    if (!entry || !Array.isArray(entry.deps)) continue;
    const seenTargets = new Set();
    for (const d of entry.deps) {
      if (d.scope !== '作用域内' || !d.target_id) continue;
      if (!seenTargets.has(d.target_id)) {
        seenTargets.add(d.target_id);
        entry.fan_out++;
        if (entityMap[d.target_id]) {
          entityMap[d.target_id].fan_in++;
        }
        actualEdges.add(`${repo.id}->${d.target_id}`);
      }
    }
  }

  // 计算架构漂移标记（供 nav / STATUS.md 展示）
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
      const driftStr =
        e && Array.isArray(e.drift_flags) && e.drift_flags.length > 0
          ? e.drift_flags.join('；')
          : e?.validation_status === 'fail'
            ? '校验失败'
            : '正常';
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
 * 按范围刷新指定实体列表，遵守双层状态隔离不变量：
 * 当本机访问某实体返回 no_access/unreachable 时，仅写入 .bulk/.local/state.yaml，
 * 绝不覆写或清空共享 .bulk/summary.yaml 中已有的该实体摘要！
 */
export async function extractAndUpdateSummary(workspaceRoot, targetEntities, { source = 'local', timeoutMs = 30000 } = {}) {
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const localState = loadLocalState(workspaceRoot);
  const results = [];

  for (const entity of targetEntities) {
    if (entity.archived) {
      results.push({ id: entity.id, status: 'skipped_archived' });
      continue;
    }
    const extracted = await extractEntityTwoFiles(workspaceRoot, entity, { timeoutMs });
    if (!extracted.ok) {
      // 关键不变量：无权限/不可达仅记于本机隔离态，绝不覆写共享 summary.yaml 已有摘要！
      localState.entities[entity.id] = {
        access: extracted.status,
        checked_at: new Date().toISOString(),
        error: extracted.error || extracted.status,
      };
      results.push({ id: entity.id, status: extracted.status, error: extracted.error });
      continue;
    }

    localState.entities[entity.id] = {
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

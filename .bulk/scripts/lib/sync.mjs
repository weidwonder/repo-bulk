import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { matchAnyGlob, normalizePosixPath } from './glob.mjs';
import {
  classifyGitError,
  detectHostPlatform,
  isPartialCloneUnsupported,
  lsRemoteHead,
  runGit,
} from './git.mjs';
import {
  formatLocalIso,
  formatShortTime,
  hydrateWorkspace,
  inspectTopLevelEntry,
  loadConfig,
  loadMeta,
  loadPaths,
  loadProfiles,
} from './workspace.mjs';
import {
  parseMarkdownTables,
  replaceAutoBlock,
  stringifyYaml,
  stripCellDecorators,
} from './yaml.mjs';

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const limit = Math.max(1, Math.min(concurrency || 6, items.length || 1));

  async function runWorker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export function classifyEntityType(relPath) {
  const p = normalizePosixPath(relPath);
  const lower = p.toLowerCase();
  if (lower === 'changelog.md') return 'changelog';
  if (lower === 'readme.md') return 'readme';
  if (lower === 'engineering-context/capability-registry.md') return 'registry';
  if (lower === 'engineering-context/glossary.md') return 'glossary';
  if (lower.startsWith('engineering-context/scenes/')) return 'scene';
  if (lower.startsWith('engineering-context/dependencies/')) return 'dependency';
  if (/^engineering-context\/cards\/[^/]+\.md$/i.test(p)) return 'card-map';
  if (/^engineering-context\/cards\/[^/]+\/.+\.md$/i.test(p)) return 'card-domain';
  if (lower === 'docs/requirements.md' || lower.startsWith('docs/requirements/')) return 'requirements';
  if (lower === 'docs/architecture.md') return 'architecture';
  if (lower === 'docs/todo.md') return 'todo';
  if (lower === 'docs/index.md') return 'docs-index';
  if (lower.startsWith('docs/spec/')) return 'spec';
  if (lower.startsWith('docs/decisions/')) return 'decision';
  return 'doc';
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

function walkFiles(dir, baseDir = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkFiles(full, baseDir));
    } else if (ent.isFile()) {
      out.push(normalizePosixPath(path.relative(baseDir, full)));
    }
  }
  return out;
}

function removeEmptyDirs(dir, stopDir) {
  if (!fs.existsSync(dir) || path.resolve(dir) === path.resolve(stopDir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) removeEmptyDirs(full, stopDir);
  }
  if (fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
  }
}

async function readGitRefMeta(gitCwd, ref, timeoutMs) {
  const res = await runGit(['log', '-1', '--format=%H%x1f%cI', ref], {
    cwd: gitCwd,
    timeoutMs,
  });
  if (!res.ok) return null;
  const [sha, date] = res.stdout.trim().split('\x1f');
  return { sha, shortSha: sha?.slice(0, 8) || '', date: date || null };
}

async function listMatchingTreeFiles(gitCwd, ref, syncPaths, timeoutMs) {
  const res = await runGit(['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', ref], {
    cwd: gitCwd,
    timeoutMs,
  });
  if (!res.ok) return { ok: false, files: [], error: res.stderr.trim() };
  const all = res.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const matched = all.filter((f) => matchAnyGlob(f, syncPaths));
  return { ok: true, files: matched, error: null };
}

async function extractFileTimestamp(gitCwd, ref, relPath, timeoutMs) {
  const res = await runGit(
    ['-c', 'core.quotePath=false', 'log', '-1', '--format=%cI%x1f%H', ref, '--', relPath],
    { cwd: gitCwd, timeoutMs },
  );
  if (!res.ok || !res.stdout.trim()) return { updated_at: null, commit: null };
  const [updated_at, fullSha] = res.stdout.trim().split('\x1f');
  return { updated_at: updated_at || null, commit: fullSha ? fullSha.slice(0, 8) : null };
}

async function readBlobAtRef(gitCwd, ref, relPath, timeoutMs) {
  const res = await runGit(['-c', 'core.quotePath=false', 'show', `${ref}:${relPath}`], {
    cwd: gitCwd,
    timeoutMs,
  });
  if (!res.ok) return null;
  return res.stdout;
}

async function prepareRemoteBareCache(cacheDir, gitUrl, branch, timeoutMs) {
  fs.mkdirSync(path.dirname(cacheDir), { recursive: true });
  const isShallowMarker = path.join(cacheDir, 'shallow');

  if (!fs.existsSync(path.join(cacheDir, 'HEAD'))) {
    if (fs.existsSync(cacheDir)) fs.rmSync(cacheDir, { recursive: true, force: true });
    // Tier 1：尝试无 Blob 历史克隆（极快且保留完整 commit 时间图）
    const blobless = await runGit(
      ['clone', '--bare', '--filter=blob:none', '--single-branch', '-b', branch, gitUrl, cacheDir],
      { timeoutMs },
    );
    if (blobless.ok) {
      return { ok: true, transport: 'remote-blobless', isShallow: false };
    }
    if (!isPartialCloneUnsupported(blobless.stderr)) {
      const cls = classifyGitError(blobless.stderr);
      if (cls === 'no_access' || cls === 'unreachable') {
        return { ok: false, status: cls, error: blobless.stderr.trim() };
      }
    }
    // Tier 2：降级浅克隆（兼容 Codeup / 旧 GitLab）
    if (fs.existsSync(cacheDir)) fs.rmSync(cacheDir, { recursive: true, force: true });
    const shallow = await runGit(
      ['clone', '--bare', '--depth=1', '--single-branch', '-b', branch, gitUrl, cacheDir],
      { timeoutMs },
    );
    if (!shallow.ok) {
      return {
        ok: false,
        status: classifyGitError(shallow.stderr),
        error: shallow.stderr.trim(),
      };
    }
    return { ok: true, transport: 'remote-shallow', isShallow: true };
  }

  // 已有缓存，做增量 fetch
  const alreadyShallow = fs.existsSync(isShallowMarker);
  const fetchArgs = alreadyShallow
    ? ['fetch', '--depth=1', 'origin', `+refs/heads/${branch}:refs/heads/${branch}`]
    : ['fetch', '--filter=blob:none', 'origin', `+refs/heads/${branch}:refs/heads/${branch}`];

  let fetched = await runGit(fetchArgs, { cwd: cacheDir, timeoutMs });
  if (!fetched.ok && !alreadyShallow && isPartialCloneUnsupported(fetched.stderr)) {
    fetched = await runGit(
      ['fetch', '--depth=1', 'origin', `+refs/heads/${branch}:refs/heads/${branch}`],
      { cwd: cacheDir, timeoutMs },
    );
  }
  if (!fetched.ok) {
    return {
      ok: false,
      status: classifyGitError(fetched.stderr),
      error: fetched.stderr.trim(),
    };
  }
  const nowShallow = fs.existsSync(isShallowMarker);
  return {
    ok: true,
    transport: nowShallow ? 'remote-shallow' : 'remote-blobless',
    isShallow: nowShallow,
  };
}

function updateProfileSyncedLinks(profile, meta) {
  const raw = fs.readFileSync(profile.profilePath, 'utf8');
  const lines = [];
  if (meta.status === 'ok' || meta.status === 'unchanged') {
    lines.push(
      `- 最新提交：\`${meta.head_commit_short || '—'}\`（${formatShortTime(meta.repo_updated_at)}）｜同步于 ${formatShortTime(meta.synced_at)}｜方式：\`${meta.transport}\``,
    );
    const entities = Array.isArray(meta.entities) ? meta.entities : [];
    if (entities.length === 0) {
      lines.push('- 当前 `sync_paths` 未命中任何文件');
    } else {
      for (const ent of entities.slice(0, 15)) {
        const enc = ent.path.split('/').map(encodeURIComponent).join('/');
        lines.push(
          `- [${ent.path}](./synced/${enc})（${ent.type}，更新于 ${formatShortTime(ent.updated_at)}）`,
        );
      }
      if (entities.length > 15) {
        lines.push(`- ……其余 ${entities.length - 15} 个实体见 [\`meta.yaml\`](./meta.yaml)`);
      }
    }
  } else {
    lines.push(
      `- 同步状态：\`${meta.status}\`（${formatShortTime(meta.synced_at)}）${meta.error ? ` — ${meta.error.split('\n')[0]}` : ''}`,
    );
  }
  const updated = replaceAutoBlock(raw, 'SYNCED-LINKS', lines.join('\n'));
  fs.writeFileSync(profile.profilePath, updated, 'utf8');
}

export async function syncSingleRepo(root, profile, config, pathsData, opts = {}) {
  const { id } = profile;
  const gitUrl = profile.data.git_url;
  const branch = profile.data.default_branch || 'main';
  const syncPaths = profile.data.sync_paths || config.default_sync_paths;
  const timeoutMs = (config.sync?.timeout_seconds || 30) * 1000;
  const prevMeta = loadMeta(root, id);
  const nowIso = formatLocalIso();

  // 判断是否存在本地仓库（Tier 0）
  let localRepoDir = null;
  if (!opts.remoteOnly) {
    const topInfo = inspectTopLevelEntry(root, id);
    if (topInfo.state === 'hydrated' || topInfo.state === 'linked') {
      localRepoDir = topInfo.target;
    } else if (pathsData.repos?.[id]?.local_path && fs.existsSync(pathsData.repos[id].local_path)) {
      localRepoDir = pathsData.repos[id].local_path;
    }
  }

  let gitCwd = null;
  let targetRef = null;
  let transport = null;
  let isShallow = false;

  if (localRepoDir) {
    // Tier 0：本地仓快速路径（绝不改动工作区，只读取 ref）
    if (!opts.localOnly) {
      await runGit(['fetch', 'origin', branch], { cwd: localRepoDir, timeoutMs });
    }
    const candidates = opts.localOnly
      ? [`refs/heads/${branch}`, 'HEAD']
      : [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`, 'HEAD'];

    for (const cand of candidates) {
      const check = await runGit(['rev-parse', '--verify', cand], { cwd: localRepoDir, timeoutMs });
      if (check.ok) {
        targetRef = cand;
        break;
      }
    }
    if (targetRef) {
      gitCwd = localRepoDir;
      transport = opts.localOnly ? 'local-only' : 'local-git';
      const shRes = await runGit(['rev-parse', '--is-shallow-repository'], {
        cwd: localRepoDir,
        timeoutMs,
      });
      isShallow = shRes.ok && shRes.stdout.trim() === 'true';
    }
  }

  if (!gitCwd) {
    // Tier 1 / Tier 2：远端先 ls-remote 检查 SHA，未变则 0ms 跳过
    const headCheck = await lsRemoteHead(gitUrl, branch, { timeoutMs });
    if (!headCheck.ok) {
      const nextMeta = {
        ...(prevMeta || {}),
        repo: id,
        git_url: gitUrl,
        platform: detectHostPlatform(gitUrl),
        branch,
        status: headCheck.status,
        error: headCheck.error,
        synced_at: nowIso,
      };
      fs.writeFileSync(profile.metaPath, stringifyYaml(nextMeta) + '\n', 'utf8');
      updateProfileSyncedLinks(profile, nextMeta);
      return { id, status: headCheck.status, error: headCheck.error, changed: false };
    }

    if (
      !opts.force &&
      prevMeta &&
      prevMeta.head_commit === headCheck.sha &&
      prevMeta.status === 'ok'
    ) {
      return {
        id,
        status: 'unchanged',
        head_commit: headCheck.sha.slice(0, 8),
        changed: false,
      };
    }

    const cacheDir = path.join(root, '.bulk', '.local', 'git-cache', `${id}.git`);
    const prep = await prepareRemoteBareCache(cacheDir, gitUrl, branch, timeoutMs);
    if (!prep.ok) {
      const nextMeta = {
        ...(prevMeta || {}),
        repo: id,
        git_url: gitUrl,
        platform: detectHostPlatform(gitUrl),
        branch,
        status: prep.status,
        error: prep.error,
        synced_at: nowIso,
      };
      fs.writeFileSync(profile.metaPath, stringifyYaml(nextMeta) + '\n', 'utf8');
      updateProfileSyncedLinks(profile, nextMeta);
      return { id, status: prep.status, error: prep.error, changed: false };
    }

    gitCwd = cacheDir;
    targetRef = `refs/heads/${branch}`;
    transport = prep.transport;
    isShallow = prep.isShallow;
  }

  const headInfo = await readGitRefMeta(gitCwd, targetRef, timeoutMs);
  if (!headInfo) {
    return { id, status: 'error', error: `无法读取 ${targetRef}`, changed: false };
  }

  if (
    !opts.force &&
    prevMeta &&
    prevMeta.head_commit === headInfo.sha &&
    prevMeta.status === 'ok'
  ) {
    return {
      id,
      status: 'unchanged',
      head_commit: headInfo.shortSha,
      changed: false,
    };
  }

  const treeRes = await listMatchingTreeFiles(gitCwd, targetRef, syncPaths, timeoutMs);
  if (!treeRes.ok) {
    return { id, status: 'error', error: treeRes.error, changed: false };
  }

  const prevEntitiesMap = new Map();
  if (Array.isArray(prevMeta?.entities)) {
    for (const e of prevMeta.entities) {
      if (e?.path) prevEntitiesMap.set(e.path, e);
    }
  }

  fs.mkdirSync(profile.syncedDir, { recursive: true });
  const newEntities = [];
  const writtenSet = new Set();

  for (const relPath of treeRes.files) {
    const content = await readBlobAtRef(gitCwd, targetRef, relPath, timeoutMs);
    if (content === null) continue;
    const dstPath = path.join(profile.syncedDir, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    fs.writeFileSync(dstPath, content, 'utf8');
    writtenSet.add(relPath);

    const digest = sha256(Buffer.from(content, 'utf8'));
    let updated_at = headInfo.date;
    let commit = headInfo.shortSha;

    if (!isShallow) {
      const ts = await extractFileTimestamp(gitCwd, targetRef, relPath, timeoutMs);
      if (ts.updated_at) updated_at = ts.updated_at;
      if (ts.commit) commit = ts.commit;
    } else {
      // 浅克隆时间戳防失真：内容哈希未变则沿用上次精确记录的时间与 commit
      const prev = prevEntitiesMap.get(relPath);
      if (prev && prev.sha256 === digest && prev.updated_at) {
        updated_at = prev.updated_at;
        commit = prev.commit || commit;
      }
    }

    newEntities.push({
      path: relPath,
      type: classifyEntityType(relPath),
      updated_at,
      commit,
      sha256: digest,
    });
  }

  // 清理源仓已删除或不再匹配 sync_paths 的旧镜像文件
  for (const existingRel of walkFiles(profile.syncedDir)) {
    if (!writtenSet.has(existingRel)) {
      fs.unlinkSync(path.join(profile.syncedDir, ...existingRel.split('/')));
    }
  }
  removeEmptyDirs(profile.syncedDir, profile.syncedDir);

  newEntities.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  const nextMeta = {
    repo: id,
    git_url: gitUrl,
    platform: detectHostPlatform(gitUrl),
    branch,
    head_commit: headInfo.sha,
    head_commit_short: headInfo.shortSha,
    repo_updated_at: headInfo.date,
    synced_at: nowIso,
    transport,
    timestamp_precision: isShallow ? 'hash-diff' : 'git-log-exact',
    status: 'ok',
    entities: newEntities,
  };

  fs.writeFileSync(profile.metaPath, stringifyYaml(nextMeta) + '\n', 'utf8');
  updateProfileSyncedLinks(profile, nextMeta);

  return {
    id,
    status: 'synced',
    head_commit: headInfo.shortSha,
    entityCount: newEntities.length,
    transport,
    changed: true,
  };
}

export function extractChangelogBreaking(markdown) {
  const norm = String(markdown || '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  let inBreaking = false;
  let seenVersionBlocks = 0;
  const items = [];

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      seenVersionBlocks++;
      inBreaking = false;
      // 只检查顶部「未发布」和最近 1 个已发布版本
      if (seenVersionBlocks > 2) break;
      continue;
    }
    if (/^###\s+/.test(line)) {
      inBreaking = /不兼容|breaking/i.test(line);
      continue;
    }
    if (inBreaking && /^\s*[-*]\s+/.test(line)) {
      const txt = line.replace(/^\s*[-*]\s+/, '').trim();
      if (txt && txt !== '无' && !txt.startsWith('【')) {
        items.push(txt);
      }
    }
  }
  return items;
}

export function extractDeclaredDependencies(syncedDir) {
  const depDir = path.join(syncedDir, 'engineering-context', 'dependencies');
  if (!fs.existsSync(depDir)) return [];
  const deps = [];
  for (const ent of fs.readdirSync(depDir, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith('.md') || ent.name.toLowerCase() === 'readme.md') {
      continue;
    }
    const name = ent.name.replace(/\.md$/, '').replace(/__/g, '/');
    deps.push(name);
  }
  return deps;
}

function buildMermaidGraph(edges, emptyLabel) {
  if (edges.length === 0) {
    return ['```mermaid', 'flowchart LR', `  empty["${emptyLabel}"]`, '```'].join('\n');
  }
  const sanitizeId = (s) => 'n_' + s.replace(/[^a-zA-Z0-9_]/g, '_');
  const lines = ['```mermaid', 'flowchart LR'];
  const seenNodes = new Set();
  for (const { from, to, label } of edges) {
    for (const node of [from, to]) {
      if (!seenNodes.has(node)) {
        seenNodes.add(node);
        lines.push(`  ${sanitizeId(node)}["${node.replace(/"/g, "'")}"]`);
      }
    }
    if (label) {
      const short = label.replace(/"/g, "'").slice(0, 28);
      lines.push(`  ${sanitizeId(from)} -->|"${short}"| ${sanitizeId(to)}`);
    } else {
      lines.push(`  ${sanitizeId(from)} --> ${sanitizeId(to)}`);
    }
  }
  lines.push('```');
  return lines.join('\n');
}

export function rebuildStatusAndGraphs(root, profiles, config) {
  const relationsDir = path.join(root, '.bulk', 'relations');
  const techFile = path.join(relationsDir, 'tech-deps.md');
  const bizFile = path.join(relationsDir, 'business-deps.md');

  // 1. 解析并刷新业务依赖图与技术依赖图
  const techEdges = [];
  if (fs.existsSync(techFile)) {
    const raw = fs.readFileSync(techFile, 'utf8');
    const tables = parseMarkdownTables(raw);
    for (const t of tables) {
      for (const r of t.rows) {
        const from = stripCellDecorators(r['调用方'] || r['下游'] || '');
        const to = stripCellDecorators(r['被调方'] || r['上游'] || '');
        const via = stripCellDecorators(r['方式'] || '');
        const api = stripCellDecorators(r['接口 / Topic / 包名'] || r['接口'] || '');
        const verified = stripCellDecorators(r['核对日期'] || '');
        if (from && to) {
          techEdges.push({ from, to, via, api, verified, label: via || api });
        }
      }
    }
    const updated = replaceAutoBlock(
      raw,
      'GRAPH',
      buildMermaidGraph(techEdges, '尚未登记技术依赖'),
    );
    fs.writeFileSync(techFile, updated, 'utf8');
  }

  const bizEdges = [];
  if (fs.existsSync(bizFile)) {
    const raw = fs.readFileSync(bizFile, 'utf8');
    const tables = parseMarkdownTables(raw);
    for (const t of tables) {
      for (const r of t.rows) {
        const from = stripCellDecorators(r['上游项目'] || '');
        const to = stripCellDecorators(r['下游项目'] || '');
        const desc = stripCellDecorators(r['依赖的业务能力与口径'] || '');
        if (from && to) {
          bizEdges.push({ from, to, label: desc });
        }
      }
    }
    const updated = replaceAutoBlock(
      raw,
      'GRAPH',
      buildMermaidGraph(bizEdges, '尚未登记业务依赖'),
    );
    fs.writeFileSync(bizFile, updated, 'utf8');
  }

  // 2. 汇总所有项目状态、实体更新时间、漂移与告警
  const now = new Date();
  const staleDays = config.sync?.stale_days || 90;
  const alerts = [];
  const repoRows = [];
  const allEntities = [];
  const profileIds = new Set(profiles.map((p) => p.id));
  const techEdgeSet = new Set(techEdges.map((e) => `${e.from}->${e.to}`));

  let okCount = 0;
  let noAccessCount = 0;
  let errorCount = 0;

  for (const p of profiles) {
    const meta = loadMeta(root, p.id);
    const topInfo = inspectTopLevelEntry(root, p.id);
    const stateLabel = {
      hydrated: '实体仓',
      linked: '本机软链',
      stub: '空壳',
      missing: '未物化',
      'broken-link': '⚠️断链',
    }[topInfo.state] || topInfo.state;

    if (!meta) {
      repoRows.push(
        `| [${p.id}](./repos/${p.id}/profile.md) | ${detectHostPlatform(p.data.git_url)} | ${stateLabel} | \`${p.data.default_branch}\` | — | — | ⏳ 未同步 |`,
      );
      continue;
    }

    if (meta.status === 'ok') okCount++;
    else if (meta.status === 'no_access') {
      noAccessCount++;
      alerts.push(`🔒 \`${p.id}\` 无访问权限（已跳过，保留历史快照）`);
    } else {
      errorCount++;
      alerts.push(`❌ \`${p.id}\` 同步失败（${meta.status}）：${(meta.error || '').split('\n')[0]}`);
    }

    const statusIcon =
      meta.status === 'ok'
        ? '✅ 已同步'
        : meta.status === 'no_access'
          ? '🔒 无权限'
          : `⚠️ ${meta.status}`;

    repoRows.push(
      `| [${p.id}](./repos/${p.id}/profile.md) | ${meta.platform || detectHostPlatform(p.data.git_url)} | ${stateLabel} | \`${meta.branch}\` | \`${meta.head_commit_short || '—'}\` | ${formatShortTime(meta.repo_updated_at)} | ${statusIcon} |`,
    );

    // 收集实体更新时间
    for (const ent of meta.entities || []) {
      allEntities.push({
        repo: p.id,
        ...ent,
      });
    }

    // 检查 CHANGELOG 不兼容变更与技术依赖核对时间漂移
    const changelogPath = path.join(p.syncedDir, 'CHANGELOG.md');
    if (fs.existsSync(changelogPath)) {
      const breaking = extractChangelogBreaking(fs.readFileSync(changelogPath, 'utf8'));
      const clEnt = (meta.entities || []).find((e) => e.path.toLowerCase() === 'changelog.md');
      const clDate = clEnt?.updated_at?.slice(0, 10) || meta.repo_updated_at?.slice(0, 10);
      if (breaking.length > 0 && clDate) {
        const affected = techEdges.filter(
          (e) => e.to === p.id && (!e.verified || e.verified < clDate),
        );
        for (const edge of affected) {
          alerts.push(
            `⚠️ \`${p.id}\` 的 \`CHANGELOG.md\`（${clDate}）含 ${breaking.length} 条不兼容变更，晚于技术依赖 \`${edge.from} → ${edge.to}\` 的核对日期（${edge.verified || '未填'}）`,
          );
        }
      }
    }

    // 检查已同步的 dependencies/*.md 是否登记在 relations/tech-deps.md
    for (const depName of extractDeclaredDependencies(p.syncedDir)) {
      if (profileIds.has(depName) && !techEdgeSet.has(`${p.id}->${depName}`)) {
        alerts.push(
          `🔍 \`${p.id}\` 声明了依赖 \`${depName}\`（\`engineering-context/dependencies/${depName}.md\`），但尚未登记到 \`.bulk/relations/tech-deps.md\``,
        );
      }
    }
  }

  // 检查技术依赖核对时间是否超过陈旧阈值
  for (const edge of techEdges) {
    if (edge.verified && /^\d{4}-\d{2}-\d{2}$/.test(edge.verified)) {
      const diffDays = Math.floor((now - new Date(edge.verified)) / (1000 * 60 * 60 * 24));
      if (diffDays > staleDays) {
        alerts.push(
          `🕒 技术依赖 \`${edge.from} → ${edge.to}\`（${edge.api || edge.via}）已 ${diffDays} 天未核对（上次：${edge.verified}）`,
        );
      }
    }
  }

  allEntities.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  const entityRows = allEntities.slice(0, 100).map((e) => {
    const enc = e.path.split('/').map(encodeURIComponent).join('/');
    return `| [${e.path}](./repos/${e.repo}/synced/${enc}) | \`${e.repo}\` | ${e.type} | ${formatShortTime(e.updated_at)} | \`${e.commit || '—'}\` |`;
  });

  const md = [
    '# 全局同步状态与实体更新时间',
    '',
    `> 最近刷新：${formatLocalIso(now)} ｜ 项目总数：${profiles.length} ｜ 已同步：${okCount} ｜ 无权限：${noAccessCount} ｜ 异常：${errorCount}`,
    '',
    '## 漂移与关注项',
    alerts.length > 0 ? alerts.map((a) => `- ${a}`).join('\n') : '- ✅ 当前无漂移或异常告警。',
    '',
    '## 项目总览',
    '| 项目 | 平台 | 本地形态 | 分支 | HEAD | 仓库更新时间 | 同步状态 |',
    '|---|---|---|---|---|---|---|',
    repoRows.length > 0 ? repoRows.join('\n') : '| — | — | — | — | — | — | 尚未登记项目 |',
    '',
    '## 实体更新时间明细（按源仓最近更新倒序）',
    '| 实体路径 | 所属项目 | 类型 | 源仓更新时间 | Commit |',
    '|---|---|---|---|---|',
    entityRows.length > 0 ? entityRows.join('\n') : '| — | — | — | — | — |',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(root, '.bulk', 'STATUS.md'), md, 'utf8');
  return { alerts, entityCount: allEntities.length, okCount, noAccessCount, errorCount };
}

export async function syncWorkspace(root, opts = {}) {
  const config = loadConfig(root);
  const allProfiles = loadProfiles(root);
  const pathsData = loadPaths(root);

  const targets = opts.repo
    ? allProfiles.filter((p) => p.id === opts.repo)
    : allProfiles;

  if (opts.repo && targets.length === 0) {
    throw new Error(`未找到已登记项目：${opts.repo}`);
  }

  const concurrency = opts.concurrency || config.sync?.concurrency || 6;
  const results = await mapWithConcurrency(targets, concurrency, (profile) =>
    syncSingleRepo(root, profile, config, pathsData, opts),
  );

  const summary = rebuildStatusAndGraphs(root, allProfiles, config);
  hydrateWorkspace(root);

  return { results, summary };
}

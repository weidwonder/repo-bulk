import fs from 'node:fs';
import path from 'node:path';
import {
  parseFrontmatter,
  parseYaml,
  stringifyFrontmatter,
  stringifyYaml,
} from './yaml.mjs';
import {
  detectHostPlatform,
  getLocalRepoInfo,
  inferRepoId,
  normalizeGitUrl,
  probeDefaultBranch,
  runGit,
} from './git.mjs';

export function formatLocalIso(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${offH}:${offM}`;
}

export function formatShortTime(iso) {
  if (!iso) return '—';
  const s = String(iso);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (m) return `${m[1]} ${m[2]}`;
  return s.slice(0, 16);
}

export function findWorkspaceRoot(startDir = process.cwd(), fallbackDir = null) {
  let dir = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(dir, '.bulk', 'config.yaml'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      if (fallbackDir && fs.existsSync(path.join(path.resolve(fallbackDir), '.bulk', 'config.yaml'))) {
        return path.resolve(fallbackDir);
      }
      return path.resolve(startDir);
    }
    dir = parent;
  }
}

export function loadConfig(root) {
  const cfgPath = path.join(root, '.bulk', 'config.yaml');
  const defaults = {
    version: 1,
    workspace_name: path.basename(root),
    default_sync_paths: [
      'engineering-context/**',
      'docs/index.md',
      'docs/REQUIREMENTS.md',
      'docs/ARCHITECTURE.md',
      'docs/TODO.md',
      'CHANGELOG.md',
      'README.md',
    ],
    sync: { concurrency: 6, timeout_seconds: 30, stale_days: 90 },
    hydrate: { link_existing_local: true },
    scan: { default_roots: ['..'], max_depth: 2 },
  };
  if (!fs.existsSync(cfgPath)) return defaults;
  const parsed = parseYaml(fs.readFileSync(cfgPath, 'utf8')) || {};
  return {
    ...defaults,
    ...parsed,
    sync: { ...defaults.sync, ...(parsed.sync || {}) },
    hydrate: { ...defaults.hydrate, ...(parsed.hydrate || {}) },
    scan: { ...defaults.scan, ...(parsed.scan || {}) },
  };
}

export function loadProfiles(root) {
  const reposDir = path.join(root, '.bulk', 'repos');
  if (!fs.existsSync(reposDir)) return [];
  const entries = fs.readdirSync(reposDir, { withFileTypes: true });
  const profiles = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const profilePath = path.join(reposDir, ent.name, 'profile.md');
    if (!fs.existsSync(profilePath)) continue;
    const raw = fs.readFileSync(profilePath, 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const id = data.id || ent.name;
    profiles.push({
      id,
      dirName: ent.name,
      profilePath,
      repoMetaDir: path.join(reposDir, ent.name),
      metaPath: path.join(reposDir, ent.name, 'meta.yaml'),
      syncedDir: path.join(reposDir, ent.name, 'synced'),
      data: {
        id,
        name: data.name || id,
        kind: data.kind || 'service',
        owner: data.owner || '',
        git_url: data.git_url || '',
        default_branch: data.default_branch || 'main',
        domains: Array.isArray(data.domains) ? data.domains : [],
        sync_paths: Array.isArray(data.sync_paths) ? data.sync_paths : null,
        ...data,
      },
      body,
    });
  }
  profiles.sort((a, b) => a.id.localeCompare(b.id));
  return profiles;
}

export function loadMeta(root, id) {
  const metaPath = path.join(root, '.bulk', 'repos', id, 'meta.yaml');
  if (!fs.existsSync(metaPath)) return null;
  try {
    return parseYaml(fs.readFileSync(metaPath, 'utf8')) || null;
  } catch {
    return null;
  }
}

export function loadPaths(root) {
  const pathsFile = path.join(root, '.bulk', '.local', 'paths.yaml');
  if (!fs.existsSync(pathsFile)) return { scanned_at: null, scan_roots: [], repos: {} };
  try {
    const parsed = parseYaml(fs.readFileSync(pathsFile, 'utf8')) || {};
    return {
      scanned_at: parsed.scanned_at || null,
      scan_roots: Array.isArray(parsed.scan_roots) ? parsed.scan_roots : [],
      repos: parsed.repos && typeof parsed.repos === 'object' ? parsed.repos : {},
    };
  } catch {
    return { scanned_at: null, scan_roots: [], repos: {} };
  }
}

export function savePaths(root, data) {
  const localDir = path.join(root, '.bulk', '.local');
  fs.mkdirSync(localDir, { recursive: true });
  const header = '# 自动生成的本机仓库路径映射（已在 .gitignore 中，请勿提交）\n';
  fs.writeFileSync(
    path.join(localDir, 'paths.yaml'),
    header + stringifyYaml(data) + '\n',
    'utf8',
  );
}

export function loadOverrides(root) {
  const file = path.join(root, '.bulk', '.local', 'overrides.yaml');
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = parseYaml(fs.readFileSync(file, 'utf8')) || {};
    return parsed.repos && typeof parsed.repos === 'object' ? parsed.repos : parsed;
  } catch {
    return {};
  }
}

export function createDirSymlink(targetPath, linkPath) {
  if (process.platform === 'win32') {
    const absTarget = path.resolve(path.dirname(linkPath), targetPath);
    fs.symlinkSync(absTarget, linkPath, 'junction');
  } else {
    fs.symlinkSync(targetPath, linkPath, 'dir');
  }
}

export function ensureGitExcludeEntry(repoDir, entry) {
  const dotGit = path.join(repoDir, '.git');
  if (!fs.existsSync(dotGit)) return false;
  let gitDir = dotGit;
  const stat = fs.lstatSync(dotGit);
  if (stat.isFile()) {
    const content = fs.readFileSync(dotGit, 'utf8');
    const m = content.match(/^gitdir:\s*(.+)$/m);
    if (!m) return false;
    gitDir = path.resolve(repoDir, m[1].trim());
  }
  const infoDir = path.join(gitDir, 'info');
  fs.mkdirSync(infoDir, { recursive: true });
  const excludeFile = path.join(infoDir, 'exclude');
  const existing = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(entry) || lines.includes(`/${entry}`)) return false;
  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(excludeFile, `${existing}${prefix}${entry}\n`, 'utf8');
  return true;
}

export function ensureInnerBulkLink(root, projectDir, id, isExternal = false) {
  const linkPath = path.join(projectDir, '.bulk');
  const metaAbs = path.join(root, '.bulk', 'repos', id);
  const target = isExternal ? metaAbs : path.join('..', '.bulk', 'repos', id);

  let needCreate = true;
  try {
    const st = fs.lstatSync(linkPath);
    if (st.isSymbolicLink()) {
      const current = fs.readlinkSync(linkPath);
      const resolvedCur = path.resolve(projectDir, current);
      if (resolvedCur === path.resolve(metaAbs)) {
        needCreate = false;
      } else {
        fs.unlinkSync(linkPath);
      }
    } else {
      // 非软链的 .bulk 已存在，不破坏用户文件
      needCreate = false;
    }
  } catch {
    needCreate = true;
  }

  if (needCreate) {
    createDirSymlink(target, linkPath);
  }
  ensureGitExcludeEntry(projectDir, '.bulk');
}

export function inspectTopLevelEntry(root, id) {
  const fullPath = path.join(root, id);
  let st;
  try {
    st = fs.lstatSync(fullPath);
  } catch {
    return { state: 'missing', path: fullPath, target: null };
  }

  if (st.isSymbolicLink()) {
    const rawTarget = fs.readlinkSync(fullPath);
    const absTarget = path.resolve(root, rawTarget);
    if (fs.existsSync(absTarget)) {
      return { state: 'linked', path: fullPath, target: absTarget };
    }
    return { state: 'broken-link', path: fullPath, target: absTarget };
  }

  if (st.isDirectory()) {
    if (fs.existsSync(path.join(fullPath, '.git'))) {
      return { state: 'hydrated', path: fullPath, target: fullPath };
    }
    const items = fs
      .readdirSync(fullPath)
      .filter((name) => name !== '.DS_Store' && name !== 'Thumbs.db');
    if (items.length === 0 || (items.length === 1 && items[0] === '.bulk')) {
      return { state: 'stub', path: fullPath, target: null };
    }
    return { state: 'foreign-dir', path: fullPath, target: fullPath };
  }

  return { state: 'foreign-file', path: fullPath, target: fullPath };
}

export function installPostMergeHook(root) {
  const gitHooksDir = path.join(root, '.git', 'hooks');
  const srcHook = path.join(root, '.bulk', 'hooks', 'post-merge');
  if (!fs.existsSync(gitHooksDir) || !fs.existsSync(srcHook)) return false;
  const dstHook = path.join(gitHooksDir, 'post-merge');
  if (fs.existsSync(dstHook)) return false;
  fs.copyFileSync(srcHook, dstHook);
  try {
    fs.chmodSync(dstHook, 0o755);
  } catch {
    // Windows 忽略 chmod
  }
  return true;
}

export function hydrateWorkspace(root, opts = {}) {
  const config = loadConfig(root);
  const profiles = loadProfiles(root);
  const pathsData = loadPaths(root);
  const linkLocal =
    opts.linkLocal !== undefined ? opts.linkLocal : Boolean(config.hydrate?.link_existing_local);

  const results = [];
  for (const profile of profiles) {
    const { id } = profile;
    const info = inspectTopLevelEntry(root, id);
    const knownLocal = pathsData.repos?.[id]?.local_path || null;
    const hasExternalLocal =
      knownLocal &&
      path.resolve(knownLocal) !== path.resolve(root, id) &&
      fs.existsSync(knownLocal);

    if (info.state === 'hydrated') {
      ensureInnerBulkLink(root, info.path, id, false);
      results.push({ id, action: 'kept-hydrated', path: info.path });
      continue;
    }

    if (info.state === 'linked') {
      results.push({ id, action: 'kept-linked', path: info.target });
      continue;
    }

    if (info.state === 'broken-link') {
      fs.unlinkSync(info.path);
      if (linkLocal && hasExternalLocal) {
        createDirSymlink(knownLocal, info.path);
        results.push({ id, action: 'relinked', path: knownLocal });
      } else {
        fs.mkdirSync(info.path, { recursive: true });
        ensureInnerBulkLink(root, info.path, id, false);
        results.push({ id, action: 'stubbed', path: info.path });
      }
      continue;
    }

    if (info.state === 'stub') {
      if (linkLocal && hasExternalLocal) {
        // 将空壳切换为本机已有仓库的软链
        const innerLink = path.join(info.path, '.bulk');
        if (fs.existsSync(innerLink) || isSymlink(innerLink)) fs.unlinkSync(innerLink);
        fs.rmSync(info.path, { recursive: true, force: true });
        createDirSymlink(knownLocal, info.path);
        results.push({ id, action: 'linked', path: knownLocal });
      } else {
        ensureInnerBulkLink(root, info.path, id, false);
        results.push({ id, action: 'kept-stub', path: info.path });
      }
      continue;
    }

    if (info.state === 'missing') {
      if (linkLocal && hasExternalLocal) {
        createDirSymlink(knownLocal, info.path);
        results.push({ id, action: 'linked', path: knownLocal });
      } else {
        fs.mkdirSync(info.path, { recursive: true });
        ensureInnerBulkLink(root, info.path, id, false);
        results.push({ id, action: 'stubbed', path: info.path });
      }
      continue;
    }

    results.push({ id, action: `skipped-${info.state}`, path: info.path });
  }

  installPostMergeHook(root);
  return results;
}

function isSymlink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function discoverGitDirs(scanRoot, maxDepth, skipAbsSet) {
  const found = [];
  const absRoot = path.resolve(scanRoot);
  if (!fs.existsSync(absRoot)) return found;

  const ignoreNames = new Set([
    'node_modules',
    '.git',
    '.tmp',
    '.worktrees',
    '.bulk',
    '.venv',
    'venv',
    'dist',
    'build',
    'target',
    '__pycache__',
  ]);

  function walk(dir, depth) {
    const resolved = path.resolve(dir);
    if (skipAbsSet.has(resolved)) return;
    if (fs.existsSync(path.join(resolved, '.git'))) {
      found.push(resolved);
      return;
    }
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(resolved, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.') || ignoreNames.has(ent.name)) continue;
      walk(path.join(resolved, ent.name), depth + 1);
    }
  }

  walk(absRoot, 0);
  return found;
}

export async function scanWorkspace(root, rawScanDirs = [], opts = {}) {
  const config = loadConfig(root);
  const profiles = loadProfiles(root);
  const overrides = loadOverrides(root);
  const maxDepth = opts.maxDepth ?? config.scan?.max_depth ?? 2;

  const scanRoots = (
    rawScanDirs.length > 0 ? rawScanDirs : config.scan?.default_roots || ['..']
  ).map((d) => path.resolve(root, d));

  const skipSet = new Set([path.resolve(root)]);
  const discoveredDirs = new Set();

  // 先收录直接在 repo_bulk 顶层已物化的真实仓库
  for (const p of profiles) {
    const topInfo = inspectTopLevelEntry(root, p.id);
    if (topInfo.state === 'hydrated') {
      discoveredDirs.add(path.resolve(topInfo.path));
    }
  }

  for (const sr of scanRoots) {
    for (const d of discoverGitDirs(sr, maxDepth, skipSet)) {
      discoveredDirs.add(d);
    }
  }

  const byNormUrl = new Map();
  const byId = new Map();
  for (const p of profiles) {
    byId.set(p.id, p);
    const norm = normalizeGitUrl(p.data.git_url);
    if (norm) byNormUrl.set(norm, p);
  }

  const matched = {};
  const unregistered = [];

  for (const dir of discoveredDirs) {
    const info = await getLocalRepoInfo(dir, { timeoutMs: 5000 });
    const normRemote = normalizeGitUrl(info.remote_url);
    const normLocal = normalizeGitUrl(dir);
    let profile = (normRemote && byNormUrl.get(normRemote)) || byNormUrl.get(normLocal);

    // 若位于 repo_bulk/<id> 且直接是该仓目录，按目录名兜底匹配
    if (!profile && path.dirname(dir) === path.resolve(root)) {
      profile = byId.get(path.basename(dir));
    }

    if (profile) {
      // 优先保留位于 repo_bulk 内部的实体克隆
      const prev = matched[profile.id];
      const isInsideBulk = path.dirname(dir) === path.resolve(root);
      if (!prev || isInsideBulk) {
        matched[profile.id] = {
          local_path: dir,
          remote_url: info.remote_url || profile.data.git_url,
          branch: info.branch,
          head_commit: info.head_commit,
          dirty: info.dirty,
          status: 'present',
        };
      }
    } else {
      unregistered.push({
        local_path: dir,
        remote_url: info.remote_url,
        branch: info.branch,
        platform: detectHostPlatform(info.remote_url || dir),
      });
    }
  }

  const reposOut = {};
  for (const p of profiles) {
    const ov = overrides?.[p.id];
    if (ov && typeof ov === 'string' && fs.existsSync(ov)) {
      const info = await getLocalRepoInfo(ov, { timeoutMs: 5000 });
      reposOut[p.id] = {
        local_path: path.resolve(ov),
        remote_url: info.remote_url || p.data.git_url,
        branch: info.branch,
        head_commit: info.head_commit,
        dirty: info.dirty,
        status: 'present',
        pinned: true,
      };
    } else if (matched[p.id]) {
      reposOut[p.id] = matched[p.id];
    } else {
      reposOut[p.id] = {
        local_path: null,
        remote_url: p.data.git_url,
        branch: null,
        head_commit: null,
        dirty: false,
        status: 'not_cloned',
      };
    }
  }

  const pathsData = {
    scanned_at: formatLocalIso(),
    scan_roots: scanRoots,
    repos: reposOut,
  };
  savePaths(root, pathsData);

  if (opts.hydrate !== false) {
    hydrateWorkspace(root, { linkLocal: opts.linkLocal });
  }

  return { pathsData, unregistered };
}

export async function addRepo(root, urlOrPath, opts = {}) {
  const absCandidate = path.resolve(urlOrPath);
  const isLocalWorkingRepo =
    !String(urlOrPath).includes('://') &&
    fs.existsSync(path.join(absCandidate, '.git'));

  let gitUrl = urlOrPath;
  let localPath = null;
  let branch = opts.branch || null;

  if (isLocalWorkingRepo) {
    localPath = absCandidate;
    const info = await getLocalRepoInfo(absCandidate, { timeoutMs: 5000 });
    gitUrl = info.remote_url || absCandidate;
    if (!branch && info.branch && info.branch !== 'HEAD') {
      branch = info.branch;
    }
  }

  const id = opts.id || inferRepoId(isLocalWorkingRepo ? absCandidate : gitUrl);
  const repoMetaDir = path.join(root, '.bulk', 'repos', id);
  const profilePath = path.join(repoMetaDir, 'profile.md');

  if (fs.existsSync(profilePath) && !opts.force) {
    throw new Error(`项目 ${id} 已存在：${profilePath}（如需覆盖请加 --force）`);
  }

  if (!branch) {
    branch = (await probeDefaultBranch(gitUrl, { timeoutMs: 10000 })) || 'main';
  }

  const domains = opts.domains
    ? opts.domains
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const frontmatter = {
    id,
    name: opts.name || id,
    kind: opts.kind || 'service',
    owner: opts.owner || '',
    git_url: gitUrl,
    default_branch: branch,
    domains,
  };

  if (opts.syncPaths && opts.syncPaths.length > 0) {
    frontmatter.sync_paths = opts.syncPaths;
  }

  const body = `# ${id} — ${frontmatter.name}

## 作用与边界
- **职责**：${opts.desc || '（待补充：一句话说明该仓库的核心作用）'}
- **明确不负责**：（待补充）

## 同步快照与实体
<!-- AUTO:SYNCED-LINKS:START -->
- 尚未同步，请运行 \`node .bulk/scripts/bulk.mjs sync --repo ${id}\`
<!-- AUTO:SYNCED-LINKS:END -->
`;

  fs.mkdirSync(repoMetaDir, { recursive: true });
  fs.writeFileSync(profilePath, stringifyFrontmatter(frontmatter, body), 'utf8');

  if (localPath) {
    const pathsData = loadPaths(root);
    const info = await getLocalRepoInfo(localPath, { timeoutMs: 5000 });
    pathsData.repos[id] = {
      local_path: localPath,
      remote_url: gitUrl,
      branch: info.branch,
      head_commit: info.head_commit,
      dirty: info.dirty,
      status: 'present',
    };
    pathsData.scanned_at = formatLocalIso();
    savePaths(root, pathsData);
  }

  hydrateWorkspace(root, { linkLocal: opts.linkLocal });
  return { id, profilePath, gitUrl, branch, localPath };
}

export async function checkoutRepo(root, id, opts = {}) {
  const profiles = loadProfiles(root);
  const profile = profiles.find((p) => p.id === id);
  if (!profile) {
    throw new Error(`未找到已登记项目：${id}`);
  }
  const gitUrl = profile.data.git_url;
  const branch = profile.data.default_branch || 'main';
  if (!gitUrl) {
    throw new Error(`项目 ${id} 的 profile.md 未配置 git_url`);
  }

  const topInfo = inspectTopLevelEntry(root, id);
  if (topInfo.state === 'hydrated') {
    ensureInnerBulkLink(root, topInfo.path, id, false);
    return { id, status: 'already-hydrated', path: topInfo.path };
  }
  if (topInfo.state === 'linked' && !opts.materialize) {
    return { id, status: 'already-linked', path: topInfo.target };
  }
  if (topInfo.state === 'foreign-dir' || topInfo.state === 'foreign-file') {
    throw new Error(`根目录 ${id} 存在非空壳内容（${topInfo.state}），拒绝覆盖`);
  }

  // 安全移除空壳或旧软链
  if (topInfo.state === 'stub') {
    const inner = path.join(topInfo.path, '.bulk');
    if (isSymlink(inner)) fs.unlinkSync(inner);
    fs.rmSync(topInfo.path, { recursive: true, force: true });
  } else if (topInfo.state === 'linked' || topInfo.state === 'broken-link') {
    fs.unlinkSync(topInfo.path);
  }

  const cloneArgs = ['clone', '--branch', branch];
  if (opts.depth) {
    cloneArgs.push('--depth', String(opts.depth));
  }
  cloneArgs.push(gitUrl, topInfo.path);

  const res = await runGit(cloneArgs, {
    cwd: root,
    timeoutMs: opts.timeoutMs || 180000,
  });

  if (!res.ok) {
    // 克隆失败，恢复空壳，保持工作区一致
    fs.mkdirSync(topInfo.path, { recursive: true });
    ensureInnerBulkLink(root, topInfo.path, id, false);
    throw new Error(`拉取 ${id} 失败：${res.stderr.trim()}`);
  }

  ensureInnerBulkLink(root, topInfo.path, id, false);

  const pathsData = loadPaths(root);
  const info = await getLocalRepoInfo(topInfo.path, { timeoutMs: 5000 });
  pathsData.repos[id] = {
    local_path: topInfo.path,
    remote_url: gitUrl,
    branch: info.branch,
    head_commit: info.head_commit,
    dirty: info.dirty,
    status: 'present',
  };
  pathsData.scanned_at = formatLocalIso();
  savePaths(root, pathsData);

  return { id, status: 'cloned', path: topInfo.path };
}

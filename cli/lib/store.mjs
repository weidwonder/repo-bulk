import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter, parseYaml, stringifyFrontmatter, stringifyYaml } from './yaml.mjs';

export const RESERVED_TOP_NAMES = new Set([
  'docs',
  'engineering-context',
  'AGENTS.md',
  'README.md',
  'GEMINI.md',
  'CHANGELOG.md',
]);

const RESERVED_TOP_LOWER = new Set([...RESERVED_TOP_NAMES].map((s) => s.toLowerCase()));

export function isReservedTopName(name) {
  if (!name) return true;
  if (name.startsWith('.')) return true;
  return RESERVED_TOP_LOWER.has(String(name).toLowerCase());
}

export function normalizeGroupPath(raw) {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim().replace(/\\/g, '/');
  if (!s || s === '/' || s === '.') return '';
  s = s.replace(/^\/+/, '').replace(/\/+$/, '');
  return s;
}

export function entityRelDir(entity) {
  const g = normalizeGroupPath(entity.group);
  return g ? path.posix.join(g, entity.id) : entity.id;
}

export function entityAbsDir(workspaceRoot, entity) {
  return path.join(workspaceRoot, ...entityRelDir(entity).split('/'));
}

export function validateEntityId(id, group = '') {
  if (!id || typeof id !== 'string') {
    return { ok: false, error: '实体 ID 不能为空' };
  }
  const s = id.trim();
  if (!s) return { ok: false, error: '实体 ID 不能为空' };
  if (s.includes('/') || s.includes('\\') || s.includes('..')) {
    return { ok: false, error: `实体 ID 非法（禁止路径分隔符或 ..）：${s}` };
  }
  if (s.startsWith('.')) {
    return { ok: false, error: `实体 ID 禁止以 "." 开头：${s}` };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s)) {
    return { ok: false, error: `实体 ID 含非法字符（仅允许字母、数字、.、_、-）：${s}` };
  }
  const normGroup = normalizeGroupPath(group);
  if (!normGroup && isReservedTopName(s)) {
    return { ok: false, error: `顶层实体名命中保留名：${s}` };
  }
  return { ok: true, id: s };
}

export function validateGroupPath(rawGroup, workspaceRoot, registry = { repos: [] }) {
  if (rawGroup === null || rawGroup === undefined) {
    return { ok: true, group: '' };
  }
  const raw = String(rawGroup).trim();
  if (!raw || raw === '/') {
    return { ok: true, group: '' };
  }
  if (raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('~')) {
    return { ok: false, error: `仓库组路径禁止绝对路径：${raw}` };
  }
  const posix = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = posix.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return { ok: false, error: `仓库组路径含非法段（禁止空段、. 或 ..）：${raw}` };
    }
    if (seg.startsWith('.')) {
      return { ok: false, error: `仓库组路径段禁止以 "." 开头：${seg}` };
    }
    if (/[\0:*?"<>|]/.test(seg)) {
      return { ok: false, error: `仓库组路径段含非法字符：${seg}` };
    }
  }
  if (isReservedTopName(segments[0])) {
    return { ok: false, error: `顶层仓库组名命中保留名：${segments[0]}` };
  }

  const group = segments.join('/');
  const repos = Array.isArray(registry?.repos) ? registry.repos : [];
  for (const repo of repos) {
    const rDir = entityRelDir(repo);
    if (group === rDir) {
      return { ok: false, error: `仓库组路径与已有实体重名：${group}` };
    }
    if (group.startsWith(`${rDir}/`)) {
      return { ok: false, error: `禁止在子项目源码目录内嵌套建组：${group}（位于 ${rDir} 内）` };
    }
  }

  // 检查物理路径上是否已存在某祖先是 git 仓库（非 workspaceRoot 自身）
  let acc = workspaceRoot;
  for (const seg of segments) {
    acc = path.join(acc, seg);
    if (fs.existsSync(path.join(acc, '.git'))) {
      return { ok: false, error: `禁止在已有子项目 Git 仓库内建组：${group}` };
    }
  }

  return { ok: true, group };
}

export function bulkDir(workspaceRoot) {
  return path.join(workspaceRoot, '.bulk');
}

export function configPath(workspaceRoot) {
  return path.join(bulkDir(workspaceRoot), 'config.yaml');
}

export function registryPath(workspaceRoot) {
  return path.join(bulkDir(workspaceRoot), 'registry.yaml');
}

export function summaryPath(workspaceRoot) {
  return path.join(bulkDir(workspaceRoot), 'summary.yaml');
}

export function statusPath(workspaceRoot) {
  return path.join(bulkDir(workspaceRoot), 'STATUS.md');
}

export function localStatePath(workspaceRoot) {
  return path.join(bulkDir(workspaceRoot), '.local', 'state.yaml');
}

export function profilePath(workspaceRoot, entityId) {
  return path.join(bulkDir(workspaceRoot), 'repos', entityId, 'profile.md');
}

export function tmpBaseDir(workspaceRoot) {
  return path.join(workspaceRoot, '.tmp');
}

export function loadConfig(workspaceRoot) {
  const defaults = {
    version: 2,
    workspace_name: 'repo_bulk',
    architecture_doc: 'docs/ARCHITECTURE.md',
    cascade_allowlist: [],
    protected_branches: [],
    sync: {
      concurrency: 6,
      timeout_seconds: 30,
    },
  };
  const p = configPath(workspaceRoot);
  if (!fs.existsSync(p)) return defaults;
  const parsed = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  return {
    ...defaults,
    ...parsed,
    cascade_allowlist: Array.isArray(parsed.cascade_allowlist) ? parsed.cascade_allowlist : [],
    protected_branches: Array.isArray(parsed.protected_branches) ? parsed.protected_branches : [],
    sync: {
      ...defaults.sync,
      ...(parsed.sync && typeof parsed.sync === 'object' ? parsed.sync : {}),
    },
  };
}

export function loadRegistry(workspaceRoot) {
  const p = registryPath(workspaceRoot);
  if (!fs.existsSync(p)) return { version: 2, repos: [] };
  const parsed = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  const repos = Array.isArray(parsed.repos) ? parsed.repos : [];
  return {
    version: 2,
    repos: repos.map((r) => ({
      id: String(r.id),
      group: normalizeGroupPath(r.group || ''),
      git_url: String(r.git_url || ''),
      normalized_url: String(r.normalized_url || ''),
      branch: String(r.branch || 'main'),
      is_default_branch: Boolean(r.is_default_branch ?? true),
      light: Boolean(r.light ?? false),
      archived: Boolean(r.archived ?? false),
      transitional: Boolean(r.transitional ?? false),
      protected_branches: Array.isArray(r.protected_branches) ? r.protected_branches : [],
      added_at: r.added_at || new Date().toISOString(),
    })),
  };
}

export function saveRegistry(workspaceRoot, registry) {
  const p = registryPath(workspaceRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const payload = {
    version: 2,
    repos: (registry.repos || []).map((r) => ({
      id: r.id,
      group: normalizeGroupPath(r.group || ''),
      git_url: r.git_url,
      normalized_url: r.normalized_url,
      branch: r.branch,
      is_default_branch: Boolean(r.is_default_branch),
      light: Boolean(r.light),
      archived: Boolean(r.archived),
      transitional: Boolean(r.transitional),
      protected_branches: Array.isArray(r.protected_branches) ? r.protected_branches : [],
      added_at: r.added_at,
    })),
  };
  fs.writeFileSync(p, `${stringifyYaml(payload)}\n`, 'utf8');
}

export function loadSummary(workspaceRoot) {
  const p = summaryPath(workspaceRoot);
  if (!fs.existsSync(p)) {
    return {
      version: 2,
      refreshed_at: null,
      refresh_source: 'local',
      entities: {},
    };
  }
  const parsed = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  return {
    version: 2,
    refreshed_at: parsed.refreshed_at || null,
    refresh_source: parsed.refresh_source || 'local',
    entities: parsed.entities && typeof parsed.entities === 'object' ? parsed.entities : {},
  };
}

export function saveSummary(workspaceRoot, summary) {
  const p = summaryPath(workspaceRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const header = '# AUTO-GENERATED BY repo_bulk — 禁止手工修改（共享脱敏摘要，不含源码与调用点）\n';
  fs.writeFileSync(p, `${header}${stringifyYaml(summary)}\n`, 'utf8');
}

export function loadLocalState(workspaceRoot) {
  const p = localStatePath(workspaceRoot);
  if (!fs.existsSync(p)) {
    return {
      updated_at: null,
      entities: {},
    };
  }
  const parsed = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  return {
    updated_at: parsed.updated_at || null,
    entities: parsed.entities && typeof parsed.entities === 'object' ? parsed.entities : {},
  };
}

export function saveLocalState(workspaceRoot, state) {
  const p = localStatePath(workspaceRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const payload = {
    updated_at: new Date().toISOString(),
    entities: state.entities || {},
  };
  fs.writeFileSync(p, `${stringifyYaml(payload)}\n`, 'utf8');
}

export function stripWinLongPathPrefix(p) {
  const s = String(p || '');
  if (/^\\\\\?\\UNC\\/i.test(s)) {
    return `\\\\${s.slice(8)}`;
  }
  if (s.startsWith('\\\\?\\')) {
    return s.slice(4);
  }
  return s;
}

export function normalizeFsPathForCompare(p) {
  const resolved = stripWinLongPathPrefix(path.resolve(stripWinLongPathPrefix(p)));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isPathSameOrInside(childPath, parentPath) {
  const child = normalizeFsPathForCompare(childPath);
  const parent = normalizeFsPathForCompare(parentPath);
  if (child === parent) return true;
  const prefix = parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`;
  return child.startsWith(prefix);
}

export function readSymlinkTarget(linkPath) {
  const raw = stripWinLongPathPrefix(fs.readlinkSync(linkPath));
  return stripWinLongPathPrefix(path.resolve(path.dirname(linkPath), raw));
}

export function isEntityMaterialized(workspaceRoot, entity) {
  const dir = entityAbsDir(workspaceRoot, entity);
  return fs.existsSync(path.join(dir, '.git'));
}

export function isEntitySymlink(workspaceRoot, entity) {
  const dir = entityAbsDir(workspaceRoot, entity);
  try {
    return fs.lstatSync(dir).isSymbolicLink();
  } catch {
    return false;
  }
}

export function removeDirSymlink(linkPath) {
  let st;
  try {
    st = fs.lstatSync(linkPath);
  } catch {
    return false;
  }
  if (!st.isSymbolicLink()) return false;
  try {
    fs.unlinkSync(linkPath);
  } catch (err) {
    if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EISDIR')) {
      fs.rmdirSync(linkPath);
    } else {
      throw err;
    }
  }
  return true;
}

export function ensureEntityLocalSymlink(workspaceRoot, entity, localTargetDir) {
  const dir = entityAbsDir(workspaceRoot, entity);
  const resolvedDir = path.resolve(dir);
  const absTarget = path.resolve(localTargetDir);
  fs.mkdirSync(path.dirname(resolvedDir), { recursive: true });

  const realTarget = (() => {
    try {
      return fs.realpathSync(absTarget);
    } catch {
      return absTarget;
    }
  })();

  let existingStat = null;
  try {
    existingStat = fs.lstatSync(resolvedDir);
  } catch {
    existingStat = null;
  }

  if (existingStat && existingStat.isSymbolicLink()) {
    const currentTarget = readSymlinkTarget(resolvedDir);
    let currentRealTarget = null;
    try {
      currentRealTarget = stripWinLongPathPrefix(fs.realpathSync(resolvedDir));
    } catch {
      currentRealTarget = null;
    }
    if (
      normalizeFsPathForCompare(currentTarget) === normalizeFsPathForCompare(absTarget) ||
      (currentRealTarget !== null &&
        normalizeFsPathForCompare(currentRealTarget) === normalizeFsPathForCompare(realTarget))
    ) {
      return { ok: true, linked: true, existed: true, target: currentTarget };
    }
  }

  const canonicalDir = (() => {
    try {
      return stripWinLongPathPrefix(
        path.join(fs.realpathSync(path.dirname(resolvedDir)), path.basename(resolvedDir)),
      );
    } catch {
      return resolvedDir;
    }
  })();

  if (
    normalizeFsPathForCompare(absTarget) === normalizeFsPathForCompare(resolvedDir) ||
    normalizeFsPathForCompare(realTarget) === normalizeFsPathForCompare(canonicalDir)
  ) {
    return { ok: false, error: '禁止创建指向自身路径的软链' };
  }

  if (existingStat) {
    if (existingStat.isSymbolicLink()) {
      removeDirSymlink(resolvedDir);
    } else if (existingStat.isDirectory()) {
      const nonBulk = fs.readdirSync(resolvedDir).filter((n) => n !== '.bulk');
      if (nonBulk.length > 0) {
        return {
          ok: false,
          error: `目录 ${entityRelDir(entity)} 已存在非空内容，拒绝覆盖为本机软链`,
        };
      }
      removeBulkLinkIfPresent(resolvedDir);
      fs.rmdirSync(resolvedDir);
    } else {
      return {
        ok: false,
        error: `路径 ${entityRelDir(entity)} 已存在非目录文件，拒绝覆盖为本机软链`,
      };
    }
  }

  const finalTarget =
    normalizeFsPathForCompare(realTarget) !== normalizeFsPathForCompare(canonicalDir)
      ? stripWinLongPathPrefix(realTarget)
      : absTarget;
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(finalTarget, resolvedDir, linkType);
  return { ok: true, linked: true, existed: false, target: finalTarget };
}

export function relativeBulkTarget(workspaceRoot, entity) {
  const dir = entityAbsDir(workspaceRoot, entity);
  const target = bulkDir(workspaceRoot);
  if (process.platform === 'win32') {
    return path.resolve(target);
  }
  return path.relative(dir, target);
}

export function ensureGitExcludeBulk(repoDir) {
  const dotGit = path.join(repoDir, '.git');
  if (!fs.existsSync(dotGit)) return;
  let gitDir = dotGit;
  const stat = fs.lstatSync(dotGit);
  if (stat.isFile()) {
    const content = fs.readFileSync(dotGit, 'utf8');
    const m = content.match(/^gitdir:\s*(.+)$/m);
    if (!m) return;
    gitDir = path.resolve(repoDir, m[1].trim());
  }
  const excludeFile = path.join(gitDir, 'info', 'exclude');
  fs.mkdirSync(path.dirname(excludeFile), { recursive: true });
  let cur = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
  const lines = cur.split(/\r?\n/).map((l) => l.trim());
  if (!lines.includes('.bulk') && !lines.includes('/.bulk')) {
    const suffix = cur && !cur.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(excludeFile, `${cur}${suffix}.bulk\n`, 'utf8');
  }
}

export function removeBulkLinkIfPresent(dir) {
  const linkPath = path.join(dir, '.bulk');
  removeDirSymlink(linkPath);
}

export function ensureStubAndBulkLink(workspaceRoot, entity) {
  if (isEntitySymlink(workspaceRoot, entity)) return;
  const dir = entityAbsDir(workspaceRoot, entity);
  fs.mkdirSync(dir, { recursive: true });

  const linkPath = path.join(dir, '.bulk');
  const desired = relativeBulkTarget(workspaceRoot, entity);

  let needsCreate = true;
  try {
    const st = fs.lstatSync(linkPath);
    if (st.isSymbolicLink()) {
      const matchesExisting =
        process.platform === 'win32'
          ? normalizeFsPathForCompare(readSymlinkTarget(linkPath)) === normalizeFsPathForCompare(desired)
          : fs.readlinkSync(linkPath) === desired;
      if (matchesExisting) {
        needsCreate = false;
      } else {
        removeDirSymlink(linkPath);
      }
    } else {
      // 非软链实体目录不覆盖
      needsCreate = false;
    }
  } catch {
    needsCreate = true;
  }

  if (needsCreate) {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(desired, linkPath, linkType);
  }

  if (fs.existsSync(path.join(dir, '.git'))) {
    ensureGitExcludeBulk(dir);
  }
}

export function writeProfileSkeleton(workspaceRoot, entity, { overwrite = false } = {}) {
  const p = profilePath(workspaceRoot, entity.id);
  if (fs.existsSync(p) && !overwrite) return p;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const data = {
    id: entity.id,
    group: normalizeGroupPath(entity.group || ''),
    git_url: entity.git_url,
    branch: entity.branch,
    updated_at: today,
  };
  const body = `# ${entity.id}

- 一句话定位：【待补充：该子项目在大系统中的职责与定位】

## 职责与所属组角色

【待补充：说明本子项目在项目集中的角色定位】

## 对外提供能力

【待补充：列出本子项目对外提供的核心服务、接口或组件】

## 边界与非目标

【待补充：明确本子项目不负责的边界】
`;
  fs.writeFileSync(p, stringifyFrontmatter(data, body), 'utf8');
  return p;
}

export function updateProfileGroup(workspaceRoot, entityId, newGroup) {
  const p = profilePath(workspaceRoot, entityId);
  if (!fs.existsSync(p)) return;
  const raw = fs.readFileSync(p, 'utf8');
  const { data, body } = parseFrontmatter(raw);
  data.group = normalizeGroupPath(newGroup || '');
  data.updated_at = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(p, stringifyFrontmatter(data, body), 'utf8');
}

export function findWorkspaceRoot(startDir = process.cwd()) {
  let cur = path.resolve(startDir);
  while (true) {
    const bulkConfig = path.join(cur, '.bulk', 'config.yaml');
    if (fs.existsSync(bulkConfig)) {
      return cur;
    }
    // 不越过 .tmp 隔离边界向上误命中外层元仓库
    if (path.basename(cur) === '.tmp') {
      return null;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

export function filterEntitiesByScope(repos, { group, entityId } = {}) {
  let list = repos;
  if (entityId) {
    list = list.filter((r) => r.id === entityId);
  }
  if (group !== undefined && group !== null && group !== '') {
    const norm = normalizeGroupPath(group);
    if (norm) {
      list = list.filter((r) => r.group === norm || r.group.startsWith(`${norm}/`));
    }
  }
  return list;
}

/**
 * 有界并发执行器：按 concurrency 上限并发执行，按输入顺序返回结果以保证输出确定性。
 */
export async function mapWithConcurrency(items, concurrency, fn) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, list.length));
  const results = new Array(list.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= list.length) break;
      results[idx] = await fn(list[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

export function askYesNo(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, (ans) => {
      rl.close();
      const s = String(ans || '').trim().toLowerCase();
      resolve(s === 'y' || s === 'yes');
    });
  });
}

export function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return (
      normalizeFsPathForCompare(fs.realpathSync(path.resolve(process.argv[1]))) ===
      normalizeFsPathForCompare(fs.realpathSync(fileURLToPath(metaUrl)))
    );
  } catch {
    return (
      normalizeFsPathForCompare(path.resolve(process.argv[1])) ===
      normalizeFsPathForCompare(path.resolve(fileURLToPath(metaUrl)))
    );
  }
}

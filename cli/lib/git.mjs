import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 防止 Git 参数注入：拒绝空值、以 '-' 开头的参数以及包含控制字符 (\r \n \0) 的输入。
 */
export function assertSafeGitArg(value, label = 'git 参数') {
  if (value === null || value === undefined || typeof value !== 'string') {
    throw new Error(`非法的 ${label}：不能为空`);
  }
  const s = value.trim();
  if (!s) {
    throw new Error(`非法的 ${label}：不能为空`);
  }
  if (s.startsWith('-')) {
    throw new Error(`拒绝潜在 Git 选项注入（${label} 禁止以 "-" 开头）：${s}`);
  }
  if (/[\r\n\0]/.test(s)) {
    throw new Error(`非法的 ${label}：禁止包含控制字符`);
  }
  return s;
}

/**
 * 检测仓库地址是否包含明文账号/密码/Token 凭据。
 * 放行标准无密码 SSH（如 git@github.com:org/repo.git 或 ssh://git@host/org/repo.git）；
 * 拒绝任何 HTTP(S) 中的 userinfo（user@ / user:pass@ / token@）、SSH/Git URL 中的密码（user:pass@）、
 * SCP 风格中的 user:pass@ 以及 query 中的 token/password 参数。
 */
export function hasCredentialsInUrl(rawUrl) {
  if (!rawUrl) return false;
  const s = String(rawUrl).trim();
  if (!s) return false;

  // 本地文件路径不含网络凭据
  if (s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s)) {
    return false;
  }

  // SCP 风格：user@host:path 或 user:pass@host:path
  if (!s.includes('://')) {
    const scp = s.match(/^([^@]+)@([^:/]+):(.+)$/);
    if (scp) {
      const userPart = scp[1];
      if (userPart.includes(':')) return true;
      return false;
    }
    return false;
  }

  // 去掉可选 git+ 前缀
  const cleaned = s.replace(/^git\+/, '');
  let u;
  try {
    u = new URL(cleaned);
  } catch {
    // 非法 URL 包含 user:pass@ 或 http(s)://userinfo@ 形态时一律按含凭据拒绝
    return /:\/\/[^/\s]*:[^/\s]*@/.test(cleaned) || /^https?:\/\/[^/\s]*@/i.test(cleaned);
  }

  const proto = u.protocol.toLowerCase();
  if (proto === 'file:') {
    return false;
  }

  // HTTP / HTTPS 任何 userinfo 均视作凭据（如 https://ghp_xxx@github.com/... 或 https://user:pass@...）
  if (proto === 'http:' || proto === 'https:') {
    if (u.username || u.password) return true;
  } else {
    // ssh:// / git:// 放行无密码用户名（如 git@），禁止携带密码
    if (u.password) return true;
  }

  // 检查 query string 中的敏感凭据参数
  for (const [k] of u.searchParams.entries()) {
    if (/^(token|access_token|private_token|password|passwd|secret|api_key|auth)$/i.test(k)) {
      return true;
    }
  }

  return false;
}

export function normalizeGitUrl(rawUrl) {
  if (!rawUrl) return '';
  let s = String(rawUrl).trim();
  if (!s) return '';

  // 本地文件路径或 file:// URL（统一使用 POSIX 分隔符，Windows 盘符统一小写）
  if (s.startsWith('file://')) {
    let local = s.replace(/^file:\/\//, '');
    try {
      local = fileURLToPath(s);
    } catch {
      // 非标准 file:// 路径回退原始截断
    }
    local = local.replace(/^\/([A-Za-z]:[\\/])/, '$1').replace(/[\\/]+$/, '').replace(/\.git$/, '');
    const resolved = /^[A-Za-z]:[\\/]/.test(local)
      ? local.replace(/\\/g, '/').replace(/^[A-Z]:/, (m) => m.toLowerCase())
      : path.resolve(local).replace(/\\/g, '/').replace(/^[A-Z]:/, (m) => m.toLowerCase());
    return `local:${resolved}`;
  }
  if (s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s)) {
    const local = s.replace(/[\\/]+$/, '').replace(/\.git$/, '');
    const resolved = /^[A-Za-z]:[\\/]/.test(local)
      ? local.replace(/\\/g, '/').replace(/^[A-Z]:/, (m) => m.toLowerCase())
      : path.resolve(local).replace(/\\/g, '/').replace(/^[A-Z]:/, (m) => m.toLowerCase());
    return `local:${resolved}`;
  }

  // SCP 风格：git@codeup.aliyun.com:org/repo.git
  const scp = s.match(/^(?:[^@]+@)?([^:/]+):(.+)$/);
  if (scp && !s.includes('://')) {
    const host = scp[1].toLowerCase();
    const repoPath = scp[2].replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '');
    return `${host}/${repoPath}`;
  }

  // 标准 URL：https://... 或 ssh://git@host:2222/org/repo.git
  try {
    const u = new URL(s.replace(/^git\+/, ''));
    const host = u.hostname.toLowerCase();
    const repoPath = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '');
    return `${host}/${repoPath}`;
  } catch {
    return s.replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
  }
}

export function sanitizeBranchForId(branch) {
  return String(branch || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '') || 'branch';
}

export function inferRepoId(urlOrPath) {
  const cleaned = String(urlOrPath || '')
    .trim()
    .replace(/[\\/]+$/, '')
    .replace(/\.git$/, '');
  const parts = cleaned.split(/[/:\\]/).filter(Boolean);
  const last = parts[parts.length - 1] || 'repo';
  return last
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'repo';
}

export function classifyGitError(stderr, killed = false) {
  if (killed) return 'timeout';
  const s = String(stderr || '').toLowerCase();
  if (s.includes('timed out') || s.includes('timeout') || s.includes('etimedout')) {
    return 'timeout';
  }
  if (
    s.includes('protected branch') ||
    s.includes('pre-receive hook declined') ||
    s.includes('gh006') ||
    s.includes('not allowed to push') ||
    s.includes('push declined') ||
    s.includes('you are not allowed to push') ||
    (s.includes('remote rejected') && (s.includes('protect') || s.includes('hook') || s.includes('denied')))
  ) {
    return 'protected_rejected';
  }
  if (
    s.includes('non-fast-forward') ||
    s.includes('fetch first') ||
    s.includes('failed to push some refs')
  ) {
    return 'remote_ahead';
  }
  if (
    s.includes('permission denied') ||
    s.includes('authentication failed') ||
    s.includes('could not read username') ||
    s.includes('repository not found') ||
    s.includes('does not appear to be a git repository') ||
    s.includes('access denied') ||
    /(?:returned error:|http(?:\/[\d.]+)?)\s*(?:401|403)\b/.test(s) ||
    /\b(?:401\s+unauthorized|403\s+forbidden)\b/.test(s) ||
    s.includes('host key verification failed') ||
    s.includes('terminal prompts disabled')
  ) {
    return 'no_access';
  }
  if (
    s.includes('could not resolve host') ||
    s.includes('connection refused') ||
    s.includes('network is unreachable')
  ) {
    return 'unreachable';
  }
  return 'error';
}

export function isPartialCloneUnsupported(stderr) {
  const s = String(stderr || '').toLowerCase();
  return (
    s.includes('filtering not recognized') ||
    (s.includes('filter') && (s.includes('not supported') || s.includes('unsupported') || s.includes('invalid'))) ||
    s.includes('uploadpack.allowfilter')
  );
}

export function runGit(args, options = {}) {
  const { cwd, timeoutMs = 30000, maxBuffer = 20 * 1024 * 1024, extraEnv = {} } = options;
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND:
      process.env.GIT_SSH_COMMAND ||
      'ssh -o BatchMode=yes -o ConnectTimeout=10',
    ...extraEnv,
  };

  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd, env, timeout: timeoutMs, maxBuffer, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) {
          const killed = Boolean(err.killed || err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT');
          resolve({
            ok: false,
            code: typeof err.code === 'number' ? err.code : 1,
            stdout: stdout || '',
            stderr: stderr || err.message || '',
            killed,
          });
        } else {
          resolve({
            ok: true,
            code: 0,
            stdout: stdout || '',
            stderr: stderr || '',
            killed: false,
          });
        }
      },
    );
  });
}

export async function lsRemoteHead(gitUrl, branch, opts = {}) {
  const safeUrl = assertSafeGitArg(gitUrl, '仓库地址');
  const safeBranch = assertSafeGitArg(branch, '目标分支');
  const res = await runGit(['ls-remote', '--heads', '--', safeUrl, safeBranch], opts);
  if (!res.ok) {
    return {
      ok: false,
      status: classifyGitError(res.stderr, res.killed),
      error: res.stderr.trim(),
      sha: null,
    };
  }
  const line = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.endsWith(`refs/heads/${safeBranch}`));
  if (!line) {
    return {
      ok: false,
      status: 'branch_not_found',
      error: `远端不存在分支 ${safeBranch}`,
      sha: null,
    };
  }
  return {
    ok: true,
    status: 'ok',
    sha: line.split(/\s+/)[0],
    error: null,
  };
}

export async function probeDefaultBranch(gitUrl, opts = {}) {
  const safeUrl = assertSafeGitArg(gitUrl, '仓库地址');
  const res = await runGit(['ls-remote', '--symref', '--', safeUrl, 'HEAD'], opts);
  if (!res.ok) {
    return {
      ok: false,
      status: classifyGitError(res.stderr, res.killed),
      branch: null,
      error: res.stderr.trim(),
    };
  }
  for (const line of res.stdout.split(/\r?\n/)) {
    const m = line.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/);
    if (m) return { ok: true, status: 'ok', branch: m[1], error: null };
  }
  return { ok: true, status: 'ok', branch: 'main', error: null };
}

export async function getLocalRepoInfo(dir, opts = {}) {
  const remoteRes = await runGit(['remote', 'get-url', 'origin'], { cwd: dir, ...opts });
  const branchRes = await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: dir, ...opts });
  const headRes = await runGit(['rev-parse', '--short=8', 'HEAD'], { cwd: dir, ...opts });
  const fullHeadRes = await runGit(['rev-parse', 'HEAD'], { cwd: dir, ...opts });
  const statusRes = await runGit(['status', '--porcelain'], { cwd: dir, ...opts });
  return {
    remote_url: remoteRes.ok ? remoteRes.stdout.trim() : null,
    branch: branchRes.ok ? branchRes.stdout.trim() : 'HEAD',
    head_commit: headRes.ok ? headRes.stdout.trim() : null,
    head_sha: fullHeadRes.ok ? fullHeadRes.stdout.trim() : null,
    dirty: statusRes.ok ? statusRes.stdout.trim().length > 0 : false,
  };
}

export async function hasActiveWorktrees(dir, opts = {}) {
  const res = await runGit(['worktree', 'list', '--porcelain'], { cwd: dir, ...opts });
  if (!res.ok) return { hasWorktrees: false, paths: [] };
  const paths = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      paths.push(line.slice('worktree '.length).trim());
    }
  }
  return {
    hasWorktrees: paths.length > 1,
    paths,
  };
}

/**
 * 只读检测本地仓库指定分支与远端 origin 的领先/落后状态（不修改本地 refs）。
 */
export async function checkRemoteBehindAhead(dir, branch, opts = {}) {
  const info = await getLocalRepoInfo(dir, opts);
  const targetBranch = branch || info.branch;
  if (!info.remote_url || !targetBranch || targetBranch === 'HEAD') {
    return { ok: false, status: 'no_remote', ahead: 0, behind: 0, branch: targetBranch };
  }
  const remote = await lsRemoteHead(info.remote_url, targetBranch, opts);
  if (!remote.ok) {
    if (remote.status === 'branch_not_found') {
      const cntRes = await runGit(['rev-list', '--count', 'HEAD'], { cwd: dir, ...opts });
      const ahead = cntRes.ok ? Number(cntRes.stdout.trim()) || 0 : 0;
      return { ok: true, status: 'new_branch', ahead, behind: 0, branch: targetBranch, localSha: info.head_sha, remoteSha: null };
    }
    return { ok: false, status: remote.status, error: remote.error, ahead: 0, behind: 0, branch: targetBranch };
  }

  if (remote.sha === info.head_sha) {
    return { ok: true, status: 'up_to_date', ahead: 0, behind: 0, branch: targetBranch, localSha: info.head_sha, remoteSha: remote.sha };
  }

  const hasRemoteObj = await runGit(['cat-file', '-e', `${remote.sha}^{commit}`], { cwd: dir, ...opts });
  if (!hasRemoteObj.ok) {
    return { ok: true, status: 'behind', ahead: 0, behind: 1, branch: targetBranch, localSha: info.head_sha, remoteSha: remote.sha };
  }

  const lr = await runGit(['rev-list', '--left-right', '--count', `${remote.sha}...HEAD`], { cwd: dir, ...opts });
  if (!lr.ok) {
    return { ok: true, status: 'behind', ahead: 0, behind: 1, branch: targetBranch, localSha: info.head_sha, remoteSha: remote.sha };
  }
  const parts = lr.stdout.trim().split(/\s+/);
  const behind = Number(parts[0]) || 0;
  const ahead = Number(parts[1]) || 0;
  const status = behind > 0 && ahead > 0 ? 'diverged' : behind > 0 ? 'behind' : ahead > 0 ? 'ahead' : 'up_to_date';
  return { ok: true, status, ahead, behind, branch: targetBranch, localSha: info.head_sha, remoteSha: remote.sha };
}

export async function isPathIgnoredByGit(dir, relPath, opts = {}) {
  if (!fs.existsSync(path.join(dir, '.git'))) return false;
  const res = await runGit(['check-ignore', '--no-index', '-q', '--', relPath], { cwd: dir, ...opts });
  return res.code === 0;
}

/**
 * 从指定本地 Git 仓库的 ref 读取契约双文件（复用于远端提取与本地非目标分支读取）：
 * 1) engineering-context/dependencies/*.md（仅顶层 blob，严格忽略子目录与 README.md）
 * 2) 仓库根 CHANGELOG.md
 */
export async function readTwoFilesFromGitRef(cwd, ref, opts = {}) {
  const safeRef = assertSafeGitArg(ref, 'git ref');
  const dependencies = [];
  const treeRes = await runGit(['ls-tree', safeRef, '--', 'engineering-context/dependencies/'], { cwd, ...opts });
  if (treeRes.ok && treeRes.stdout.trim()) {
    for (const line of treeRes.stdout.trim().split(/\r?\n/)) {
      const m = line.match(/^\d+\s+(\w+)\s+[0-9a-f]+\t(.+)$/);
      if (!m) continue;
      const [, type, filePath] = m;
      if (type !== 'blob') continue;
      const base = path.posix.basename(filePath);
      if (!base.endsWith('.md') || base.toLowerCase() === 'readme.md') continue;
      const showRes = await runGit(['show', `${safeRef}:${filePath}`], { cwd, ...opts });
      if (showRes.ok) {
        dependencies.push({ fileName: base, content: showRes.stdout });
      }
    }
  }

  let changelog = null;
  const clRes = await runGit(['show', `${safeRef}:CHANGELOG.md`], { cwd, ...opts });
  if (clRes.ok) {
    changelog = clRes.stdout;
  }

  const headRes = await runGit(['rev-parse', '--short=8', safeRef], { cwd, ...opts });
  const commit = headRes.ok ? headRes.stdout.trim() : null;

  return { commit, dependencies, changelog };
}

/**
 * 仅从远端目标分支定向提取两类文件；临时目录严格创建于 tmpBaseDir（<workspaceRoot>/.tmp/），并在 finally 清理。
 */
export async function extractRemoteTwoFiles(gitUrl, branch, tmpBaseDir, opts = {}) {
  const safeUrl = assertSafeGitArg(gitUrl, '仓库地址');
  const safeBranch = assertSafeGitArg(branch, '目标分支');
  fs.mkdirSync(tmpBaseDir, { recursive: true });
  const scratchDir = path.join(tmpBaseDir, `extract-${crypto.randomUUID()}`);

  try {
    const probe = await lsRemoteHead(safeUrl, safeBranch, opts);
    if (!probe.ok) {
      return {
        ok: false,
        status: probe.status,
        error: probe.error,
        commit: null,
        dependencies: [],
        changelog: null,
      };
    }

    let cloneRes = await runGit(
      ['clone', '--filter=blob:none', '--depth=1', '--single-branch', '--branch', safeBranch, '--no-checkout', '--', safeUrl, scratchDir],
      opts,
    );
    if (!cloneRes.ok && isPartialCloneUnsupported(cloneRes.stderr)) {
      fs.rmSync(scratchDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      cloneRes = await runGit(
        ['clone', '--depth=1', '--single-branch', '--branch', safeBranch, '--no-checkout', '--', safeUrl, scratchDir],
        opts,
      );
    }
    if (!cloneRes.ok) {
      return {
        ok: false,
        status: classifyGitError(cloneRes.stderr, cloneRes.killed),
        error: cloneRes.stderr.trim(),
        commit: null,
        dependencies: [],
        changelog: null,
      };
    }

    const { commit, dependencies, changelog } = await readTwoFilesFromGitRef(scratchDir, 'HEAD', opts);
    return {
      ok: true,
      status: 'ok',
      error: null,
      commit: commit || probe.sha.slice(0, 8),
      dependencies,
      changelog,
    };
  } finally {
    fs.rmSync(scratchDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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
    // 非法 URL 但包含 user:pass@ 形态时按含凭据拒绝
    return /:\/\/[^/\s]*:[^/\s]*@/.test(cleaned);
  }

  const proto = u.protocol.toLowerCase();
  if (proto === 'file:') {
    return false;
  }

  // HTTP / HTTPS 任何 userinfo 均视作凭据（如 https://ghp_xxx@github.com/... 或 https://user:pass@...）
  if (proto === 'http:' || proto === 'https:') {
    if (u.username || u.password) return true;
  } else {
    // ssh:// / git:// 允许无密码用户名（如 git@），但禁止密码或形如 token 的长凭据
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

  // 本地文件路径或 file:// URL（统一使用 POSIX 分隔符）
  if (s.startsWith('file://')) {
    const local = s.replace(/^file:\/\//, '').replace(/[\\/]+$/, '').replace(/\.git$/, '');
    const resolved = path.resolve(local).replace(/\\/g, '/');
    return `local:${resolved}`;
  }
  if (s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s)) {
    const local = s.replace(/[\\/]+$/, '').replace(/\.git$/, '');
    const resolved = path.resolve(local).replace(/\\/g, '/');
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
    s.includes('403') ||
    s.includes('401') ||
    s.includes('host key verification failed') ||
    s.includes('the requested url returned error: 403') ||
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
  const res = await runGit(['ls-remote', '--heads', gitUrl, branch], opts);
  if (!res.ok) {
    return {
      ok: false,
      status: classifyGitError(res.stderr, res.killed),
      error: res.stderr.trim(),
      sha: null,
    };
  }
  const line = res.stdout
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.endsWith(`refs/heads/${branch}`));
  if (!line) {
    return {
      ok: false,
      status: 'branch_not_found',
      error: `远端不存在分支 ${branch}`,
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
  const res = await runGit(['ls-remote', '--symref', gitUrl, 'HEAD'], opts);
  if (!res.ok) {
    return {
      ok: false,
      status: classifyGitError(res.stderr, res.killed),
      branch: null,
      error: res.stderr.trim(),
    };
  }
  for (const line of res.stdout.split('\n')) {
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
  for (const line of res.stdout.split('\n')) {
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
      // 远端尚未建该分支：若本地有提交则视为领先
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
    // 远端存在本地尚无的提交 => 本地落后（远端领先）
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
 * 仅从远端目标分支定向提取两类文件：
 * 1) engineering-context/dependencies/*.md（仅顶层文件，排除 README.md 与全部子目录）
 * 2) 仓库根 CHANGELOG.md
 * 临时目录严格创建于 tmpBaseDir（即 <workspaceRoot>/.tmp/），并在 finally 清理。
 */
export async function extractRemoteTwoFiles(gitUrl, branch, tmpBaseDir, opts = {}) {
  fs.mkdirSync(tmpBaseDir, { recursive: true });
  const scratchDir = path.join(tmpBaseDir, `extract-${crypto.randomUUID()}`);

  try {
    // 先探测分支与权限
    const probe = await lsRemoteHead(gitUrl, branch, opts);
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

    // 优先使用 blobless partial clone (--no-checkout)，不支持则回退 --depth=1 --no-checkout
    let cloneRes = await runGit(
      ['clone', '--filter=blob:none', '--depth=1', '--single-branch', '--branch', branch, '--no-checkout', gitUrl, scratchDir],
      opts,
    );
    if (!cloneRes.ok && isPartialCloneUnsupported(cloneRes.stderr)) {
      fs.rmSync(scratchDir, { recursive: true, force: true });
      cloneRes = await runGit(
        ['clone', '--depth=1', '--single-branch', '--branch', branch, '--no-checkout', gitUrl, scratchDir],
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

    const headRes = await runGit(['rev-parse', '--short=8', 'HEAD'], { cwd: scratchDir, ...opts });
    const commit = headRes.ok ? headRes.stdout.trim() : probe.sha.slice(0, 8);

    // 1) 提取 engineering-context/dependencies/ 仅顶层 *.md（使用 ls-tree 非递归，排除 tree 子目录与 README.md）
    const dependencies = [];
    const treeRes = await runGit(['ls-tree', 'HEAD', 'engineering-context/dependencies/'], { cwd: scratchDir, ...opts });
    if (treeRes.ok && treeRes.stdout.trim()) {
      for (const line of treeRes.stdout.trim().split('\n')) {
        // 格式：<mode> <type> <sha>\t<path>
        const m = line.match(/^\d+\s+(\w+)\s+[0-9a-f]+\t(.+)$/);
        if (!m) continue;
        const [, type, filePath] = m;
        if (type !== 'blob') continue; // 严格忽略子目录（依赖仓事实卡）
        const base = path.posix.basename(filePath);
        if (!base.endsWith('.md') || base.toLowerCase() === 'readme.md') continue;
        const showRes = await runGit(['show', `HEAD:${filePath}`], { cwd: scratchDir, ...opts });
        if (showRes.ok) {
          dependencies.push({ fileName: base, content: showRes.stdout });
        }
      }
    }

    // 2) 提取仓库根 CHANGELOG.md
    let changelog = null;
    const clRes = await runGit(['show', 'HEAD:CHANGELOG.md'], { cwd: scratchDir, ...opts });
    if (clRes.ok) {
      changelog = clRes.stdout;
    }

    return {
      ok: true,
      status: 'ok',
      error: null,
      commit,
      dependencies,
      changelog,
    };
  } finally {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
}

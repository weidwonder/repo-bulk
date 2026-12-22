import { execFile } from 'node:child_process';
import path from 'node:path';

export function normalizeGitUrl(rawUrl) {
  if (!rawUrl) return '';
  let s = String(rawUrl).trim();
  if (!s) return '';

  // 本地文件路径或 file:// URL
  if (s.startsWith('file://')) {
    const local = s.replace(/^file:\/\//, '').replace(/\/+$/, '').replace(/\.git$/, '');
    return `local:${path.resolve(local)}`;
  }
  if (s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s)) {
    const local = s.replace(/[\\/]+$/, '').replace(/\.git$/, '');
    return `local:${path.resolve(local)}`;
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
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    const repoPath = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '');
    return `${host}/${repoPath}`;
  } catch {
    return s.replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
  }
}

export function detectHostPlatform(rawUrl) {
  const norm = normalizeGitUrl(rawUrl);
  if (norm.startsWith('local:')) return 'Local';
  if (norm.startsWith('codeup.aliyun.com/')) return 'Codeup';
  if (norm.startsWith('github.com/')) return 'GitHub';
  if (norm.includes('gitlab')) return 'GitLab';
  return 'Git';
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

export function classifyGitError(stderr) {
  const s = String(stderr || '').toLowerCase();
  if (
    s.includes('permission denied') ||
    s.includes('authentication failed') ||
    s.includes('could not read username') ||
    s.includes('repository not found') ||
    s.includes('access denied') ||
    s.includes('403') ||
    s.includes('401') ||
    s.includes('host key verification failed') ||
    s.includes('the requested url returned error: 403')
  ) {
    return 'no_access';
  }
  if (
    s.includes('could not resolve host') ||
    s.includes('timed out') ||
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
    s.includes('filter') && (s.includes('not supported') || s.includes('unsupported') || s.includes('invalid')) ||
    s.includes('uploadpack.allowfilter')
  );
}

export function runGit(args, options = {}) {
  const { cwd, timeoutMs = 30000, maxBuffer = 20 * 1024 * 1024 } = options;
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND:
      process.env.GIT_SSH_COMMAND ||
      'ssh -o BatchMode=yes -o ConnectTimeout=10',
  };

  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd, env, timeout: timeoutMs, maxBuffer, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            code: typeof err.code === 'number' ? err.code : 1,
            stdout: stdout || '',
            stderr: stderr || err.message || '',
            killed: Boolean(err.killed),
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
      status: classifyGitError(res.stderr),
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
  if (!res.ok) return null;
  for (const line of res.stdout.split('\n')) {
    const m = line.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/);
    if (m) return m[1];
  }
  return null;
}

export async function getLocalRepoInfo(dir, opts = {}) {
  const remoteRes = await runGit(['remote', 'get-url', 'origin'], { cwd: dir, ...opts });
  const branchRes = await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: dir, ...opts });
  const headRes = await runGit(['rev-parse', '--short=8', 'HEAD'], { cwd: dir, ...opts });
  const statusRes = await runGit(['status', '--porcelain'], { cwd: dir, ...opts });
  return {
    remote_url: remoteRes.ok ? remoteRes.stdout.trim() : null,
    branch: branchRes.ok ? branchRes.stdout.trim() : 'HEAD',
    head_commit: headRes.ok ? headRes.stdout.trim() : null,
    dirty: statusRes.ok ? statusRes.stdout.trim().length > 0 : false,
  };
}

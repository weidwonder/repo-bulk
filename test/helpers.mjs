import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const WORKTREE_ROOT = path.resolve(__dirname, '..');
export const TMP_ROOT = path.join(WORKTREE_ROOT, '.tmp');
export const BULK_CLI_ENTRY = path.join(WORKTREE_ROOT, 'cli', 'bulk.mjs');
export const INSTALLER_ENTRY = path.join(WORKTREE_ROOT, 'install.mjs');

export function gitExec(args, cwd, extraEnv = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      GCM_INTERACTIVE: 'never',
      GIT_AUTHOR_NAME: 'Test Bot',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Bot',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      ...extraEnv,
    },
  });
}

export function createTestSandbox(prefix) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = path.join(TMP_ROOT, `test-${prefix}-${crypto.randomUUID().slice(0, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanupDir(dir) {
  if (dir && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

export function createWorkspace(sandboxDir, {
  allowlist = [],
  protectedBranches = [],
  archDoc = null,
  initGitWithRemote = false,
} = {}) {
  const wsDir = path.join(sandboxDir, 'workspace');
  fs.mkdirSync(path.join(wsDir, '.bulk', 'repos'), { recursive: true });
  fs.mkdirSync(path.join(wsDir, 'docs'), { recursive: true });

  const allowYaml = allowlist.length === 0
    ? '[]'
    : `\n${allowlist.map((a) => `  - ${JSON.stringify(a)}`).join('\n')}`;
  const protYaml = protectedBranches.length === 0
    ? '[]'
    : `\n${protectedBranches.map((b) => `  - ${JSON.stringify(b)}`).join('\n')}`;

  fs.writeFileSync(
    path.join(wsDir, '.bulk', 'config.yaml'),
    `version: 2\nworkspace_name: test_bulk\narchitecture_doc: docs/ARCHITECTURE.md\ncascade_allowlist: ${allowYaml}\nprotected_branches: ${protYaml}\nsync:\n  concurrency: 4\n  timeout_seconds: 15\n`,
    'utf8',
  );
  fs.writeFileSync(path.join(wsDir, '.bulk', 'registry.yaml'), 'version: 2\nrepos: []\n', 'utf8');
  fs.writeFileSync(
    path.join(wsDir, 'docs', 'ARCHITECTURE.md'),
    archDoc ??
      `# 架构文档\n\n## 预期项目间依赖表\n\n| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |\n|---|---|---|---|\n| — | — | — | — |\n`,
    'utf8',
  );

  let metaBare = null;
  if (initGitWithRemote) {
    metaBare = path.join(sandboxDir, 'meta-origin.git');
    fs.mkdirSync(metaBare, { recursive: true });
    gitExec(['init', '--bare', '--initial-branch=main'], metaBare);
    gitExec(['init', '--initial-branch=main'], wsDir);
    gitExec(['remote', 'add', 'origin', metaBare], wsDir);
    fs.writeFileSync(path.join(wsDir, '.gitignore'), '/*\n!.gitignore\n!docs/\n!.bulk/\n.bulk/.local/\n.tmp/\n', 'utf8');
    gitExec(['add', '.'], wsDir);
    gitExec(['commit', '-m', 'init workspace'], wsDir);
    gitExec(['push', '-u', 'origin', 'main'], wsDir);
  }

  return { wsDir, metaBare };
}

export function createBareRepo(sandboxDir, name, files = {}, { branch = 'main', extraBranches = {} } = {}) {
  const bareDir = path.join(sandboxDir, 'remotes', `${name}.git`);
  const seedDir = path.join(sandboxDir, 'seeds', `${name}-${crypto.randomUUID().slice(0, 6)}`);
  fs.mkdirSync(bareDir, { recursive: true });
  fs.mkdirSync(seedDir, { recursive: true });

  gitExec(['init', '--bare', `--initial-branch=${branch}`], bareDir);
  gitExec(['init', `--initial-branch=${branch}`], seedDir);
  gitExec(['remote', 'add', 'origin', bareDir], seedDir);

  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(seedDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  if (Object.keys(files).length === 0) {
    fs.writeFileSync(path.join(seedDir, 'README.md'), `# ${name}\n`, 'utf8');
  }

  gitExec(['add', '-A'], seedDir);
  gitExec(['commit', '-m', `init ${name}`], seedDir);
  gitExec(['push', '-u', 'origin', branch], seedDir);

  for (const [bName, bFiles] of Object.entries(extraBranches)) {
    gitExec(['checkout', '-b', bName], seedDir);
    for (const [rel, content] of Object.entries(bFiles)) {
      const abs = path.join(seedDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf8');
    }
    gitExec(['add', '-A'], seedDir);
    gitExec(['commit', '--allow-empty', '-m', `init branch ${bName}`], seedDir);
    gitExec(['push', '-u', 'origin', bName], seedDir);
    gitExec(['checkout', branch], seedDir);
  }

  fs.rmSync(seedDir, { recursive: true, force: true });
  return bareDir;
}

export function commitToBare(sandboxDir, bareDir, branch, files, message = 'update') {
  const workDir = path.join(sandboxDir, 'pushers', `p-${crypto.randomUUID().slice(0, 6)}`);
  fs.mkdirSync(path.dirname(workDir), { recursive: true });
  gitExec(['clone', '--branch', branch, bareDir, workDir], sandboxDir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(workDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  gitExec(['add', '-A'], workDir);
  gitExec(['commit', '--allow-empty', '-m', message], workDir);
  gitExec(['push', 'origin', branch], workDir);
  fs.rmSync(workDir, { recursive: true, force: true });
}

export function runCli(wsDir, args, { cwd = wsDir, extraEnv = {} } = {}) {
  const defaultBulkHome = path.join(wsDir || TMP_ROOT, '.tmp', 'isolated-bulk-home');
  const res = spawnSync(process.execPath, [BULK_CLI_ENTRY, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      BULK_HOME: defaultBulkHome,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      ...extraEnv,
    },
  });
  return {
    code: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

export function makeDepMd({
  upstream,
  version = '1.0.0',
  date = '2026-12-22',
  scope = '作用域内',
  gitUrl = null,
  branch = null,
  allowedRange = null,
  usages = [{ name: 'createOrder', site: 'src/order/service.ts:41', notes: '默认 CNY' }],
}) {
  const lines = [
    `# 依赖声明：${upstream}`,
    '',
    `- 上游与当前版本：${upstream} @ ${version}`,
    `- 确认时间：${date}`,
  ];
  if (scope) lines.push(`- 作用域：${scope}`);
  if (gitUrl) lines.push(`- 仓库地址：${gitUrl}`);
  if (branch) lines.push(`- 目标分支：${branch}`);
  if (allowedRange) lines.push(`- 允许版本范围：${allowedRange}`);
  lines.push('', '## 用到的部分', '', '| 接口名 | 调用点（文件:行） | 注意事项 |', '|---|---|---|');
  for (const u of usages) {
    lines.push(`| ${u.name} | ${u.site} | ${u.notes} |`);
  }
  lines.push('');
  return lines.join('\n');
}

export function makeChangelogMd({
  unreleased = {},
  releases = [],
} = {}) {
  const subs = ['不兼容', '新增', '变更', '修复', '内部'];
  const renderSec = (title, itemsMap) => {
    const out = [`## ${title}`, ''];
    for (const s of subs) {
      out.push(`### ${s}`, '');
      for (const item of itemsMap[s] || []) {
        out.push(`- ${item}`);
      }
      if ((itemsMap[s] || []).length > 0) out.push('');
    }
    return out.join('\n');
  };
  const parts = ['# Changelog', '', renderSec('未发布', unreleased)];
  for (const r of releases) {
    parts.push(renderSec(r.heading, r.items || {}));
  }
  return `${parts.join('\n')}\n`;
}

export function writeValidProfile(wsDir, id, oneLiner = '核心业务服务模块', extraBody = '') {
  const p = path.join(wsDir, '.bulk', 'repos', id, 'profile.md');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(
    p,
    `---\nid: ${id}\ngroup: ""\nupdated_at: "2026-12-22"\n---\n\n# ${id}\n\n- 一句话定位：${oneLiner}\n\n${extraBody}\n`,
    'utf8',
  );
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  parseFrontmatter,
  parseMarkdownTables,
  parseYaml,
  stringifyFrontmatter,
  stringifyYaml,
} from '../scripts/lib/yaml.mjs';
import { matchAnyGlob } from '../scripts/lib/glob.mjs';
import { detectHostPlatform, normalizeGitUrl } from '../scripts/lib/git.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, '.bulk', 'scripts', 'bulk.mjs');
const TMP_BASE = path.join(REPO_ROOT, '.tmp', 'test-suite');

function gitSync(args, cwd, extraEnv = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      ...extraEnv,
    },
  });
}

function runCli(args, cwd) {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

test('YAML 解析与序列化：兼容 Codeup/GitHub URL、中文域、@owner、嵌套实体列表', () => {
  const sample = {
    id: 'order-service',
    name: '订单核心服务',
    owner: '@zhangsan',
    git_url: 'git@codeup.aliyun.com:61a2b3/team/order-service.git',
    https_url: 'https://github.com/org/order-service.git',
    domains: ['交易', '履约'],
    dirty: false,
    count: 12,
    empty_val: null,
    sync_paths: ['engineering-context/**', 'docs/REQUIREMENTS.md', 'CHANGELOG.md'],
    entities: [
      {
        path: 'engineering-context/cards/order-service.md',
        type: 'card-map',
        updated_at: '2026-12-20T11:05:00+08:00',
        commit: '4f1e2d3a',
        sha256: '0123456789abcdef',
      },
    ],
  };

  const yamlText = stringifyYaml(sample);
  const parsed = parseYaml(yamlText);
  assert.deepEqual(parsed, sample);

  const md = stringifyFrontmatter(sample, '# 标题\n\n正文内容。\n');
  const fm = parseFrontmatter(md);
  assert.equal(fm.data.git_url, sample.git_url);
  assert.equal(fm.data.owner, '@zhangsan');
  assert.match(fm.body, /^# 标题/);
});

test('Git URL 归一化与托管平台识别：Codeup / GitHub / GitLab SSH 与 HTTPS 等价', () => {
  assert.equal(
    normalizeGitUrl('git@codeup.aliyun.com:org/team/order.git'),
    normalizeGitUrl('https://codeup.aliyun.com/org/team/order'),
  );
  assert.equal(
    normalizeGitUrl('git@github.com:weidwonder/dw-system.git'),
    normalizeGitUrl('https://github.com/weidwonder/dw-system'),
  );
  assert.equal(
    normalizeGitUrl('ssh://git@gitlab.internal.com:2222/core/billing.git'),
    normalizeGitUrl('https://gitlab.internal.com/core/billing.git'),
  );
  assert.equal(detectHostPlatform('git@codeup.aliyun.com:org/a.git'), 'Codeup');
  assert.equal(detectHostPlatform('https://github.com/org/a.git'), 'GitHub');
  assert.equal(detectHostPlatform('git@gitlab.company.io:org/a.git'), 'GitLab');
});

test('Glob 匹配：支持 **、*、! 排除', () => {
  const pats = ['engineering-context/**', '!engineering-context/.index/**', 'CHANGELOG.md', 'docs/*.md'];
  assert.equal(matchAnyGlob('engineering-context/cards/a/域.md', pats), true);
  assert.equal(matchAnyGlob('engineering-context/.index/history.json', pats), false);
  assert.equal(matchAnyGlob('CHANGELOG.md', pats), true);
  assert.equal(matchAnyGlob('docs/REQUIREMENTS.md', pats), true);
  assert.equal(matchAnyGlob('docs/spec/a.md', pats), false);
  assert.equal(matchAnyGlob('src/index.ts', pats), false);
});

test('Markdown 表格解析：跳过示例行', () => {
  const md = `
| 调用方 | 被调方 | 方式 |
|---|---|---|
| （示例）\`a\` | \`b\` | HTTP |
| \`web\` | \`order\` | HTTP |
`;
  const tables = parseMarkdownTables(md);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].rows.length, 1);
  assert.equal(tables[0].rows[0]['调用方'], '`web`');
});

test('端到端工作流：add -> 空壳可见性 -> sync 精确单文件时间戳 -> checkout 双仓干净 -> scan 软链 -> impact & drift', () => {
  fs.rmSync(TMP_BASE, { recursive: true, force: true });
  fs.mkdirSync(TMP_BASE, { recursive: true });

  // 1. 准备两个本地 bare 远端仓库（order-service、web-console）
  const remotesDir = path.join(TMP_BASE, 'remotes');
  const seedDir = path.join(TMP_BASE, 'seed');
  const extLocalDir = path.join(TMP_BASE, 'external-clones');
  const wsDir = path.join(TMP_BASE, 'workspace');
  fs.mkdirSync(remotesDir, { recursive: true });
  fs.mkdirSync(seedDir, { recursive: true });
  fs.mkdirSync(extLocalDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });

  const orderRemote = path.join(remotesDir, 'order-service.git');
  gitSync(['init', '--bare', '-b', 'main', orderRemote], remotesDir);

  const orderSeed = path.join(seedDir, 'order-service');
  gitSync(['clone', orderRemote, orderSeed], seedDir);
  fs.mkdirSync(path.join(orderSeed, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(orderSeed, 'engineering-context', 'cards'), { recursive: true });
  fs.writeFileSync(path.join(orderSeed, 'docs', 'REQUIREMENTS.md'), '# 订单需求\n', 'utf8');
  fs.writeFileSync(path.join(orderSeed, 'src.txt'), 'secret source code\n', 'utf8');
  gitSync(['add', '.'], orderSeed);
  gitSync(['commit', '-m', 'init requirements'], orderSeed, {
    GIT_AUTHOR_DATE: '2026-10-01T10:00:00+08:00',
    GIT_COMMITTER_DATE: '2026-10-01T10:00:00+08:00',
  });
  // 第二次提交只改 CHANGELOG（带不兼容变更）和卡片，验证单文件时间戳不互相覆盖
  fs.writeFileSync(
    path.join(orderSeed, 'CHANGELOG.md'),
    '# CHANGELOG\n\n## 未发布\n\n### 不兼容\n- `createOrder()` —— currency 必填\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(orderSeed, 'engineering-context', 'cards', 'order-service.md'),
    '# 地图卡\n',
    'utf8',
  );
  gitSync(['add', '.'], orderSeed);
  gitSync(['commit', '-m', 'add breaking changelog'], orderSeed, {
    GIT_AUTHOR_DATE: '2026-12-20T15:30:00+08:00',
    GIT_COMMITTER_DATE: '2026-12-20T15:30:00+08:00',
  });
  gitSync(['push', '-u', 'origin', 'main'], orderSeed);

  // web-console 远端 + 外部已有克隆（测试 scan 自动软链 + 未登记依赖探测 + 脏工作区不泄漏）
  const webRemote = path.join(remotesDir, 'web-console.git');
  gitSync(['init', '--bare', '-b', 'main', webRemote], remotesDir);
  const webExt = path.join(extLocalDir, 'my-custom-folder-web');
  gitSync(['clone', webRemote, webExt], extLocalDir);
  fs.mkdirSync(path.join(webExt, 'engineering-context', 'dependencies'), { recursive: true });
  fs.writeFileSync(
    path.join(webExt, 'engineering-context', 'dependencies', 'order-service.md'),
    '# 依赖声明：order-service\n',
    'utf8',
  );
  fs.writeFileSync(path.join(webExt, 'README.md'), '# Web Console\n', 'utf8');
  gitSync(['add', '.'], webExt);
  gitSync(['commit', '-m', 'init web'], webExt, {
    GIT_AUTHOR_DATE: '2026-12-18T09:00:00+08:00',
    GIT_COMMITTER_DATE: '2026-12-18T09:00:00+08:00',
  });
  gitSync(['push', '-u', 'origin', 'main'], webExt);
  // 制造本地未提交脏修改，验证 sync 绝不把脏内容同步进映射仓
  fs.writeFileSync(path.join(webExt, 'README.md'), '# DIRTY UNCOMMITTED\n', 'utf8');

  // 2. 初始化测试用 repo_bulk 工作区（复制骨架）
  gitSync(['init', '-b', 'main'], wsDir);
  fs.copyFileSync(path.join(REPO_ROOT, '.gitignore'), path.join(wsDir, '.gitignore'));
  fs.copyFileSync(path.join(REPO_ROOT, 'AGENTS.md'), path.join(wsDir, 'AGENTS.md'));
  fs.cpSync(path.join(REPO_ROOT, '.bulk'), path.join(wsDir, '.bulk'), {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}.local`),
  });

  // 3. 登记 order-service（远端 URL）→ 验证顶层是干净空壳，内部藏 .bulk/profile.md
  runCli(['add', orderRemote, '--id', 'order-service', '--name', '订单服务', '--domains', '交易,履约'], wsDir);
  const orderTopEntries = fs.readdirSync(path.join(wsDir, 'order-service')).filter((n) => !n.startsWith('.'));
  assert.deepEqual(orderTopEntries, [], '未拉取的项目顶层可见文件应为空');
  assert.equal(fs.existsSync(path.join(wsDir, 'order-service', '.bulk', 'profile.md')), true);

  // 4. 登记 web-console 并 scan 外部目录 → 验证自动按 remote URL 匹配即使目录名不同，且建顶层软链
  runCli(['add', webRemote, '--id', 'web-console', '--name', 'Web 控制台', '--kind', 'frontend'], wsDir);
  runCli(['scan', extLocalDir], wsDir);
  assert.equal(fs.lstatSync(path.join(wsDir, 'web-console')).isSymbolicLink(), true);
  assert.equal(fs.realpathSync(path.join(wsDir, 'web-console')), fs.realpathSync(webExt));

  // 5. 首次 sync → 验证精确单文件时间、源码未泄漏、脏工作区未泄漏
  const syncOut1 = runCli(['sync'], wsDir);
  assert.match(syncOut1, /order-service: ✅ 已同步/);
  assert.match(syncOut1, /web-console: ✅ 已同步/);

  const orderMeta = parseYaml(fs.readFileSync(path.join(wsDir, '.bulk', 'repos', 'order-service', 'meta.yaml'), 'utf8'));
  const reqEnt = orderMeta.entities.find((e) => e.path === 'docs/REQUIREMENTS.md');
  const clEnt = orderMeta.entities.find((e) => e.path === 'CHANGELOG.md');
  assert.ok(reqEnt && reqEnt.updated_at.startsWith('2026-10-01'), `REQUIREMENTS 时间应为 2026-10-01，实际 ${reqEnt?.updated_at}`);
  assert.ok(clEnt && clEnt.updated_at.startsWith('2026-12-20'), `CHANGELOG 时间应为 2026-12-20，实际 ${clEnt?.updated_at}`);
  assert.equal(fs.existsSync(path.join(wsDir, '.bulk', 'repos', 'order-service', 'synced', 'src.txt')), false, '非 sync_paths 的源码不应被同步');

  const syncedWebReadme = fs.readFileSync(path.join(wsDir, '.bulk', 'repos', 'web-console', 'synced', 'README.md'), 'utf8');
  assert.equal(syncedWebReadme, '# Web Console\n', 'sync 应读取 origin/main 而非本机脏工作区');

  // 6. 二次 sync → 无变更快速跳过
  const syncOut2 = runCli(['sync'], wsDir);
  assert.match(syncOut2, /order-service: ⏭️ 无变更/);
  assert.match(syncOut2, /web-console: ⏭️ 无变更/);

  // 7. 验证未登记依赖告警与 impact 影响面
  const statusMd = fs.readFileSync(path.join(wsDir, '.bulk', 'STATUS.md'), 'utf8');
  assert.match(statusMd, /web-console.*声明了依赖.*order-service/);

  // 往 tech-deps.md 补登记一条核对日期早于 2026-12-20 的记录，验证不兼容变更漂移告警
  const techFile = path.join(wsDir, '.bulk', 'relations', 'tech-deps.md');
  const techRaw = fs.readFileSync(techFile, 'utf8');
  fs.writeFileSync(
    techFile,
    techRaw.replace(
      '| （示例）`web-console` | `order-service` | HTTP | `POST /api/v1/orders` | `v1.x` | 必须传幂等键 `Idempotency-Key` | 2026-12-21 |',
      '| `web-console` | `order-service` | HTTP | `POST /api/v1/orders` | `v1.x` | 必须传幂等键 | 2026-11-01 |',
    ),
    'utf8',
  );
  runCli(['sync', '--force'], wsDir);
  const statusAfter = fs.readFileSync(path.join(wsDir, '.bulk', 'STATUS.md'), 'utf8');
  assert.match(statusAfter, /不兼容变更.*晚于技术依赖.*web-console → order-service/);

  const impactOut = runCli(['impact', 'order-service'], wsDir);
  assert.match(impactOut, /`web-console` 依赖 `order-service`/);

  // 8. checkout 将空壳 order-service 原地拉取成完整仓库，验证父仓 & 子仓 git status 全干净！
  runCli(['checkout', 'order-service'], wsDir);
  assert.equal(fs.existsSync(path.join(wsDir, 'order-service', '.git')), true);
  assert.equal(fs.existsSync(path.join(wsDir, 'order-service', 'src.txt')), true);
  assert.equal(fs.existsSync(path.join(wsDir, 'order-service', '.bulk', 'profile.md')), true);

  const childStatus = gitSync(['status', '--porcelain'], path.join(wsDir, 'order-service')).trim();
  assert.equal(childStatus, '', '子仓 .bulk 已写入 .git/info/exclude，git status 必须完全干净');

  gitSync(['add', '.gitignore', 'AGENTS.md', '.bulk'], wsDir);
  gitSync(['commit', '-m', 'commit workspace'], wsDir);
  const parentStatus = gitSync(['status', '--porcelain'], wsDir).trim();
  assert.equal(parentStatus, '', '父仓忽略所有顶层项目目录，git status 必须完全干净');

  // 9. locate 与 doctor 验证
  const locOut = runCli(['locate', '交易'], wsDir);
  assert.match(locOut, /## order-service/);
  assert.match(locOut, /状态：`hydrated`/);

  const docOut = runCli(['doctor'], wsDir);
  assert.match(docOut, /未发现问题/);

  // 清理测试临时目录
  fs.rmSync(TMP_BASE, { recursive: true, force: true });
});

test('无权限/不可达仓库快速跳过且保留历史快照，绝不卡死', () => {
  const wsDir = path.join(TMP_BASE, 'no-access-ws');
  fs.rmSync(wsDir, { recursive: true, force: true });
  fs.mkdirSync(wsDir, { recursive: true });

  gitSync(['init', '-b', 'main'], wsDir);
  fs.copyFileSync(path.join(REPO_ROOT, '.gitignore'), path.join(wsDir, '.gitignore'));
  fs.copyFileSync(path.join(REPO_ROOT, 'AGENTS.md'), path.join(wsDir, 'AGENTS.md'));
  fs.cpSync(path.join(REPO_ROOT, '.bulk'), path.join(wsDir, '.bulk'), {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}.local`),
  });

  // 登记一个不存在的本地远端路径（立刻返回 repository not found / does not appear to be a git repository）
  const badRemote = path.join(TMP_BASE, 'nonexistent-secret-repo.git');
  runCli(['add', badRemote, '--id', 'secret-billing', '--branch', 'main'], wsDir);

  // 预置一份历史快照，验证失败后不会被删
  const syncedFile = path.join(wsDir, '.bulk', 'repos', 'secret-billing', 'synced', 'README.md');
  fs.mkdirSync(path.dirname(syncedFile), { recursive: true });
  fs.writeFileSync(syncedFile, '# 历史公开摘要\n', 'utf8');

  const out = runCli(['sync'], wsDir);
  assert.match(out, /secret-billing:/);
  assert.equal(fs.existsSync(syncedFile), true, '同步失败/无权限时应保留历史公开快照');
  assert.equal(fs.existsSync(path.join(wsDir, 'secret-billing', '.bulk', 'synced', 'README.md')), true);

  fs.rmSync(TMP_BASE, { recursive: true, force: true });
});


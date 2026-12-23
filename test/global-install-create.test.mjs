import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  loadGlobalWorkspaces,
  loadInstallManifest,
  saveGlobalWorkspaces,
  uninstallGlobalBulk,
} from '../cli/lib/global.mjs';
import { ensureEntityLocalSymlink, loadLocalState, loadRegistry, loadSummary } from '../cli/lib/store.mjs';
import {
  INSTALLER_ENTRY,
  WORKTREE_ROOT,
  cleanupDir,
  createBareRepo,
  createTestSandbox,
  gitExec,
  makeChangelogMd,
  makeDepMd,
  writeValidProfile,
} from './helpers.mjs';

function runInstalledBulk(bulkHome, args, { cwd, homeDir, unsetBulkHomeEnv = false, extraEnv = {} }) {
  const binPath = process.platform === 'win32'
    ? path.join(bulkHome, 'bin', 'bulk.cmd')
    : path.join(bulkHome, 'bin', 'bulk');
  const baseEnv = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    ...extraEnv,
  };
  if (unsetBulkHomeEnv) {
    delete baseEnv.BULK_HOME;
  } else if (baseEnv.BULK_HOME === undefined) {
    baseEnv.BULK_HOME = bulkHome;
  }
  const res =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/c', binPath, ...args], {
          cwd,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
          env: baseEnv,
        })
      : spawnSync(binPath, args, {
          cwd,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
          env: baseEnv,
        });
  return {
    code: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function runInstaller(args, { homeDir, bulkHome, pathEnv, cwd = WORKTREE_ROOT }) {
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
  };
  if (bulkHome === null) {
    delete env.BULK_HOME;
  } else if (bulkHome !== undefined) {
    env.BULK_HOME = bulkHome;
  }
  if (pathEnv !== undefined) {
    env.PATH = pathEnv;
  }
  const res = spawnSync(process.execPath, [INSTALLER_ENTRY, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env,
  });
  return {
    code: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

describe('全局安装器（install.mjs）、宿主自动软链、全局项目集注册表与安全卸载', () => {
  it('install.mjs 支持 --dry-run、安装到隔离 BULK_HOME、自动软链已存在宿主、跳过冲突与幂等重装', () => {
    const sandbox = createTestSandbox('global-install');
    try {
      const fakeHome = path.join(sandbox, 'fake-home');
      const fakeBulkHome = path.join(fakeHome, '.bulk');
      const fakeLocalBin = path.join(fakeHome, '.local', 'bin');
      fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true });
      fs.mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
      fs.mkdirSync(fakeLocalBin, { recursive: true });
      // ZCode 未安装（不创建 .zcode）

      const customPath = `${fakeLocalBin}${path.delimiter}${process.env.PATH || ''}`;

      // 1) --dry-run 零写入
      const dry = runInstaller(['--dry-run'], { homeDir: fakeHome, bulkHome: fakeBulkHome, pathEnv: customPath });
      assert.equal(dry.code, 0, dry.stderr);
      assert.match(dry.stdout, /演练模式/);
      assert.equal(fs.existsSync(fakeBulkHome), false);
      assert.equal(fs.existsSync(path.join(fakeHome, '.codex', 'skills', 'repo-bulk')), false);

      // 2) 正式安装
      const inst = runInstaller([], { homeDir: fakeHome, bulkHome: fakeBulkHome, pathEnv: customPath });
      assert.equal(inst.code, 0, inst.stderr);
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'app', 'cli', 'bulk.mjs')));
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'bin', 'bulk')));
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'bin', 'bulk.cmd')));
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'skills', 'repo-bulk', 'SKILL.md')));
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'skills', 'repo-bulk', 'references', 'commands.md')));
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'skills', 'repo-bulk', 'references', 'collaboration.md')));
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'skills', 'repo-bulk', 'references', 'install.md')));

      // Codex & Antigravity 均已创建指向 fakeBulkHome/skills/repo-bulk 的软链，ZCode 未安装跳过
      const codexLink = path.join(fakeHome, '.codex', 'skills', 'repo-bulk');
      const agyLink = path.join(fakeHome, '.gemini', 'config', 'skills', 'repo-bulk');
      const zcodeLink = path.join(fakeHome, '.zcode', 'skills', 'repo-bulk');
      assert.equal(fs.lstatSync(codexLink).isSymbolicLink(), true);
      assert.equal(fs.realpathSync(codexLink), fs.realpathSync(path.join(fakeBulkHome, 'skills', 'repo-bulk')));
      assert.ok(fs.existsSync(path.join(codexLink, 'references', 'collaboration.md')));
      assert.equal(fs.lstatSync(agyLink).isSymbolicLink(), true);
      assert.equal(fs.realpathSync(agyLink), fs.realpathSync(path.join(fakeBulkHome, 'skills', 'repo-bulk')));
      assert.equal(fs.existsSync(zcodeLink), false);

      // ~/.local/bin/bulk 软链就绪且可执行
      if (process.platform !== 'win32') {
        const binLink = path.join(fakeLocalBin, 'bulk');
        assert.equal(fs.lstatSync(binLink).isSymbolicLink(), true);
        const viaBinLink = spawnSync(binLink, ['--help'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, HOME: fakeHome, BULK_HOME: fakeBulkHome },
        });
        assert.equal(viaBinLink.status, 0, viaBinLink.stderr);
        assert.match(viaBinLink.stdout, /bulk —/);
      }

      // install-manifest.yaml 正确记录
      const manifest = loadInstallManifest(fakeBulkHome);
      assert.ok(manifest);
      assert.equal(manifest.skill_links.length, 2);

      // 3) 在 ZCode 预埋非本工具真实目录与外部软链冲突测试，确认重装幂等且绝不覆盖冲突目录
      fs.mkdirSync(path.join(fakeHome, '.zcode', 'skills', 'repo-bulk'), { recursive: true });
      fs.writeFileSync(path.join(fakeHome, '.zcode', 'skills', 'repo-bulk', 'custom.txt'), 'do-not-overwrite');

      const reinst = runInstaller([], { homeDir: fakeHome, bulkHome: fakeBulkHome, pathEnv: customPath });
      assert.equal(reinst.code, 0, reinst.stderr);
      assert.match(reinst.stdout, /Codex: 已链接（幂等跳过）/);
      assert.match(reinst.stdout, /ZCode: 冲突跳过/);
      assert.match(reinst.stderr, /\[告警\]\[ZCode\].*已跳过保护不覆盖/);
      assert.equal(
        fs.readFileSync(path.join(fakeHome, '.zcode', 'skills', 'repo-bulk', 'custom.txt'), 'utf8'),
        'do-not-overwrite',
      );

      // 4) PATH bin 同名非本工具可执行文件绝不覆盖（真实放在 ~/.local/bin/bulk 命中探测分支并断言告警）
      const fakeHomeConflict = path.join(sandbox, 'fake-home-conflict');
      const fakeBulkConflict = path.join(fakeHomeConflict, '.bulk');
      const fakeLocalBinConflict = path.join(fakeHomeConflict, '.local', 'bin');
      fs.mkdirSync(fakeLocalBinConflict, { recursive: true });
      const foreignBulk = path.join(fakeLocalBinConflict, 'bulk');
      fs.writeFileSync(foreignBulk, '#!/bin/sh\necho foreign\n', { mode: 0o755 });
      const instConflictBin = runInstaller([], {
        homeDir: fakeHomeConflict,
        bulkHome: fakeBulkConflict,
        pathEnv: fakeLocalBinConflict,
      });
      assert.equal(instConflictBin.code, 0, instConflictBin.stderr);
      if (process.platform !== 'win32') {
        assert.match(instConflictBin.stderr, /\[告警\]\[PATH\]/);
      }
      assert.equal(fs.readFileSync(foreignBulk, 'utf8'), '#!/bin/sh\necho foreign\n');

      // 5) Node 20 兼容与祖先 package.json("type":"module") 免疫回归：bin-entry.mjs 与 bin 包装器在两类环境下均正常运行
      const node20Compat = spawnSync(
        process.execPath,
        ['--no-experimental-detect-module', path.join(fakeBulkHome, 'app', 'cli', 'bin-entry.mjs'), '--help'],
        {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, HOME: fakeHome, BULK_HOME: fakeBulkHome },
        },
      );
      assert.equal(node20Compat.status, 0, node20Compat.stderr);
      assert.match(node20Compat.stdout, /bulk —/);

      const esmParent = path.join(sandbox, 'esm-ancestor');
      const esmBulkHome = path.join(esmParent, '.bulk');
      fs.mkdirSync(esmParent, { recursive: true });
      fs.writeFileSync(path.join(esmParent, 'package.json'), '{"type":"module"}\n', 'utf8');
      assert.equal(runInstaller(['--home', esmBulkHome, '--no-bin-link'], { homeDir: fakeHome, bulkHome: null }).code, 0);
      const esmHelp = runInstalledBulk(esmBulkHome, ['--help'], { cwd: esmParent, homeDir: fakeHome, unsetBulkHomeEnv: true });
      assert.equal(esmHelp.code, 0, esmHelp.stderr);
      assert.match(esmHelp.stdout, /bulk —/);

      // 6) 自定义 --home 安装后，即使未设置 BULK_HOME 环境变量，调用 <customHome>/bin/bulk 仍自动推导 BULK_HOME
      const customHome = path.join(sandbox, 'custom-bulk-root');
      const instCustom = runInstaller(['--home', customHome, '--no-bin-link'], {
        homeDir: fakeHome,
        bulkHome: null,
      });
      assert.equal(instCustom.code, 0, instCustom.stderr);
      const wsCustom = path.join(sandbox, 'ws-custom');
      const cCustom = runInstalledBulk(customHome, ['create', wsCustom], {
        cwd: sandbox,
        homeDir: fakeHome,
        unsetBulkHomeEnv: true,
      });
      assert.equal(cCustom.code, 0, cCustom.stderr);
      assert.ok(fs.existsSync(path.join(customHome, 'workspaces.yaml')));
      const lCustom = runInstalledBulk(customHome, ['list'], {
        cwd: sandbox,
        homeDir: fakeHome,
        unsetBulkHomeEnv: true,
      });
      assert.equal(lCustom.code, 0, lCustom.stderr);
      assert.match(lCustom.stdout, /ws-custom/);
      const uCustom = runInstalledBulk(customHome, ['uninstall', '--yes'], {
        cwd: sandbox,
        homeDir: fakeHome,
        unsetBulkHomeEnv: true,
      });
      assert.equal(uCustom.code, 0, uCustom.stderr);
      assert.equal(fs.existsSync(customHome), false);
      assert.ok(fs.existsSync(path.join(wsCustom, '.bulk', 'config.yaml')));

      // 7) 严格 --home 参数校验（空值 / 缺失 / 以 - 开头均拒绝退出 1）
      assert.equal(runInstaller(['--home='], { homeDir: fakeHome, bulkHome: fakeBulkHome }).code, 1);
      assert.equal(runInstaller(['--home'], { homeDir: fakeHome, bulkHome: fakeBulkHome }).code, 1);
      assert.equal(runInstaller(['--home', '--dry-run'], { homeDir: fakeHome, bulkHome: fakeBulkHome }).code, 1);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('bulk create 建无脚本副本工作区并全局唯一注册、冲突零落盘、list / unregister 与跨目录 -w 生效', () => {
    const sandbox = createTestSandbox('global-create');
    try {
      const fakeHome = path.join(sandbox, 'fake-home');
      const fakeBulkHome = path.join(fakeHome, '.bulk');
      const workBase = path.join(sandbox, 'work');
      const anywhereDir = path.join(sandbox, 'anywhere');
      fs.mkdirSync(fakeHome, { recursive: true });
      fs.mkdirSync(workBase, { recursive: true });
      fs.mkdirSync(anywhereDir, { recursive: true });

      assert.equal(runInstaller(['--no-bin-link'], { homeDir: fakeHome, bulkHome: fakeBulkHome }).code, 0);

      // 1) bulk create ./my-ws
      const c1 = runInstalledBulk(fakeBulkHome, ['create', './my-ws'], { cwd: workBase, homeDir: fakeHome });
      assert.equal(c1.code, 0, c1.stderr);
      const ws1 = path.join(workBase, 'my-ws');
      assert.ok(fs.existsSync(path.join(ws1, '.bulk', 'config.yaml')));
      assert.ok(fs.existsSync(path.join(ws1, '.bulk', 'registry.yaml')));
      assert.ok(fs.existsSync(path.join(ws1, '.bulk', 'hooks', 'post-merge')));
      assert.ok(fs.existsSync(path.join(ws1, 'docs', 'ARCHITECTURE.md')));
      assert.ok(fs.existsSync(path.join(ws1, 'AGENTS.md')));
      const ws1Agents = fs.readFileSync(path.join(ws1, 'AGENTS.md'), 'utf8');
      assert.match(ws1Agents, /repo_bulk` 工作区：`my-ws`/);
      assert.match(ws1Agents, /`repo-bulk` 技能/);
      assert.match(ws1Agents, /docs\/ARCHITECTURE\.md/);
      assert.match(ws1Agents, /## 项目全局记忆/);
      assert.doesNotMatch(ws1Agents, /## 常用命令/);
      assert.doesNotMatch(ws1Agents, /## 集群多 Agent 分级协作原则/);
      assert.doesNotMatch(ws1Agents, /bulk group create/);
      assert.ok(fs.existsSync(path.join(fakeBulkHome, 'skills', 'repo-bulk', 'references', 'collaboration.md')));
      assert.ok(fs.existsSync(path.join(ws1, 'CHANGELOG.md')));
      assert.ok(fs.existsSync(path.join(ws1, '.git')));
      // 关键不变量：新建工作区绝对不含 .bulk/scripts/
      assert.equal(fs.existsSync(path.join(ws1, '.bulk', 'scripts')), false);

      // 2) 同名冲突硬失败且零落盘 + 非空目录拒绝 + 严格值参数校验
      const dupTarget = path.join(sandbox, 'other', 'my-ws');
      const cDup = runInstalledBulk(fakeBulkHome, ['create', dupTarget], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(cDup.code, 1);
      assert.match(cDup.stderr, /全局项目集名称 "my-ws" 已存在/);
      assert.equal(fs.existsSync(dupTarget), false, '冲突创建必须零落盘，不能新建目标目录');

      const nonEmptyDir = path.join(sandbox, 'non-empty-ws');
      fs.mkdirSync(nonEmptyDir, { recursive: true });
      fs.writeFileSync(path.join(nonEmptyDir, 'keep.txt'), 'important');
      const cNonEmpty = runInstalledBulk(fakeBulkHome, ['create', nonEmptyDir], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(cNonEmpty.code, 1);
      assert.match(cNonEmpty.stderr, /非空/);
      assert.equal(fs.readFileSync(path.join(nonEmptyDir, 'keep.txt'), 'utf8'), 'important');

      const emptyName = runInstalledBulk(fakeBulkHome, ['create', path.join(sandbox, 'ws-bad-name'), '--name='], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(emptyName.code, 1);
      assert.equal(fs.existsSync(path.join(sandbox, 'ws-bad-name')), false);

      const missingName = runInstalledBulk(fakeBulkHome, ['create', path.join(sandbox, 'ws-bad-name2'), '--name'], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(missingName.code, 1);
      assert.equal(fs.existsSync(path.join(sandbox, 'ws-bad-name2')), false);

      // 3) 自定义 --name 建第二个工作区
      const ws2 = path.join(workBase, 'another-dir');
      const c2 = runInstalledBulk(fakeBulkHome, ['create', ws2, '--name', 'suite-two'], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(c2.code, 0, c2.stderr);

      // 4) bulk list
      const list1 = runInstalledBulk(fakeBulkHome, ['list'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(list1.code, 0);
      assert.match(list1.stdout, /my-ws/);
      assert.match(list1.stdout, /suite-two/);

      // 5) 跨目录 -w <全局名> 执行 nav & validate（参数在前或在后均可）
      const nav1 = runInstalledBulk(fakeBulkHome, ['-w', 'my-ws', 'nav'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(nav1.code, 0, nav1.stderr);
      assert.match(nav1.stdout, /分层导航/);
      const val1 = runInstalledBulk(fakeBulkHome, ['validate', '--workspace', 'my-ws'], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(val1.code, 0, val1.stderr);

      // 6) 删除 suite-two 磁盘目录后，-w 提示 unregister，list 标注路径缺失
      fs.rmSync(ws2, { recursive: true, force: true });
      const missingNav = runInstalledBulk(fakeBulkHome, ['-w', 'suite-two', 'nav'], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(missingNav.code, 1);
      assert.match(missingNav.stderr, /bulk unregister suite-two/);

      const list2 = runInstalledBulk(fakeBulkHome, ['list'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.match(list2.stdout, /suite-two.*路径缺失/);

      // 7) bulk unregister 只删登记，不动磁盘目录
      const unreg = runInstalledBulk(fakeBulkHome, ['unregister', 'my-ws'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(unreg.code, 0, unreg.stderr);
      assert.ok(fs.existsSync(ws1), 'unregister 绝不能删除磁盘工作区目录');
      assert.equal(loadGlobalWorkspaces(fakeBulkHome).workspaces.some((w) => w.name === 'my-ws'), false);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('bulk add 默认 --light（本机路径软链零侵入 / 远端空壳）、空壳升级软链、软链全周期保护与 --real 干净克隆', () => {
    const sandbox = createTestSandbox('add-local-light-real');
    try {
      const fakeHome = path.join(sandbox, 'fake-home');
      const fakeBulkHome = path.join(fakeHome, '.bulk');
      const anywhereDir = path.join(sandbox, 'anywhere');
      fs.mkdirSync(fakeHome, { recursive: true });
      fs.mkdirSync(anywhereDir, { recursive: true });

      assert.equal(runInstaller(['--no-bin-link'], { homeDir: fakeHome, bulkHome: fakeBulkHome }).code, 0);
      const wsDir = path.join(sandbox, 'my-suite');
      assert.equal(runInstalledBulk(fakeBulkHome, ['create', wsDir], { cwd: anywhereDir, homeDir: fakeHome }).code, 0);

      // 1) 准备有 origin 的本地工作树（带未提交文件以检验软链零侵入与 --real 克隆走 origin）
      const bareOrigin = createBareRepo(sandbox, 'order-svc', {
        'CHANGELOG.md': makeChangelogMd({
          releases: [{ heading: '1.1.0 — 2026-12-20', items: { 新增: ['order api'] } }],
        }),
        'engineering-context/dependencies/pay.md': makeDepMd({
          upstream: 'pay',
          version: '1.0.0',
          scope: '外部',
        }),
        'src/app.js': 'export const ok = true;\n',
      });
      const localWithOrigin = path.join(sandbox, 'dev-repos', 'order-svc');
      fs.mkdirSync(path.dirname(localWithOrigin), { recursive: true });
      gitExec(['clone', bareOrigin, localWithOrigin], sandbox);
      fs.writeFileSync(path.join(localWithOrigin, 'local-untracked.txt'), 'keep-untouched');

      const origStatusBefore = gitExec(['status', '--porcelain'], localWithOrigin);
      const origExcludePath = path.join(localWithOrigin, '.git', 'info', 'exclude');
      const origExcludeBefore = fs.existsSync(origExcludePath) ? fs.readFileSync(origExcludePath, 'utf8') : '';

      const assertOrigUntouched = () => {
        assert.ok(fs.existsSync(path.join(localWithOrigin, '.git')), '原本地仓必须完好');
        assert.equal(fs.readFileSync(path.join(localWithOrigin, 'local-untracked.txt'), 'utf8'), 'keep-untouched');
        assert.equal(fs.existsSync(path.join(localWithOrigin, '.bulk')), false, '原本地仓绝不能被写入 .bulk');
        assert.equal(gitExec(['status', '--porcelain'], localWithOrigin), origStatusBefore);
        assert.equal(fs.existsSync(origExcludePath) ? fs.readFileSync(origExcludePath, 'utf8') : '', origExcludeBefore);
      };

      // 1a) --light --real 互斥报错
      const mutErr = runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'add', localWithOrigin, '--light', '--real'], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(mutErr.code, 1);
      assert.match(mutErr.stderr, /互斥/);

      // 1b) 非 Git 普通目录、普通文件以及缺少值参数的 --group --real 均报错退出 1
      const plainDir = path.join(sandbox, 'plain-folder');
      fs.mkdirSync(plainDir, { recursive: true });
      const plainErr = runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'add', plainDir], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(plainErr.code, 1);
      assert.match(plainErr.stderr, /不是有效的 Git 仓库/);

      const regularFile = path.join(sandbox, 'not-a-repo.md');
      fs.writeFileSync(regularFile, '# plain file\n');
      const fileErr = runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'add', regularFile], {
        cwd: anywhereDir,
        homeDir: fakeHome,
      });
      assert.equal(fileErr.code, 1);
      assert.match(fileErr.stderr, /不是目录或有效 Git 仓库/);

      const missingGroupVal = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', localWithOrigin, '--group', '--real'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(missingGroupVal.code, 1);
      assert.match(missingGroupVal.stderr, /--group 缺少有效值/);

      // 1c) 默认（无 --real）add 本机仓 => light: true，目录软链指向原目录、原目录零侵入、extract_mode: local
      const addLightLocal = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', localWithOrigin, '--group', 'light-grp', '--id', 'order-light'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(addLightLocal.code, 0, addLightLocal.stderr);
      assert.match(addLightLocal.stdout, /order-light\(light-grp@main,light-symlink\)/);
      const reg1 = loadRegistry(wsDir);
      const eLight = reg1.repos.find((r) => r.id === 'order-light');
      assert.equal(eLight?.light, true);
      assert.equal(eLight?.git_url, bareOrigin);

      const lightLinkPath = path.join(wsDir, 'light-grp', 'order-light');
      assert.equal(fs.lstatSync(lightLinkPath).isSymbolicLink(), true, '默认 --light 本机路径应创建目录软链');
      assert.equal(fs.realpathSync(lightLinkPath), fs.realpathSync(localWithOrigin));
      assert.equal(loadLocalState(wsDir).entities['order-light']?.local_link, fs.realpathSync(localWithOrigin));
      assert.equal(loadSummary(wsDir).entities['order-light']?.current_version, '1.1.0');
      assert.equal(loadSummary(wsDir).entities['order-light']?.extract_mode, 'local');
      assertOrigUntouched();

      // refresh / validate / nav 均正常、保留 local_link 且不动原目录
      writeValidProfile(wsDir, 'order-light', '订单轻量软链服务');
      assert.equal(runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'refresh'], { cwd: anywhereDir, homeDir: fakeHome }).code, 0);
      assert.equal(loadLocalState(wsDir).entities['order-light']?.local_link, fs.realpathSync(localWithOrigin));
      assert.equal(runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'validate'], { cwd: anywhereDir, homeDir: fakeHome }).code, 0);
      const navLight = runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'nav', 'order-light'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(navLight.code, 0, navLight.stderr);
      assert.match(navLight.stdout, /订单轻量软链服务/);
      assertOrigUntouched();

      // group move 仅移动软链（即使原目录有未提交文件也不阻断），且不动原目录
      const moveLight = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'group', 'move', 'order-light', 'moved-grp/sub'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(moveLight.code, 0, moveLight.stderr);
      assert.equal(fs.existsSync(lightLinkPath), false);
      const movedLinkPath = path.join(wsDir, 'moved-grp', 'sub', 'order-light');
      assert.equal(fs.lstatSync(movedLinkPath).isSymbolicLink(), true);
      assert.equal(fs.realpathSync(movedLinkPath), fs.realpathSync(localWithOrigin));
      assertOrigUntouched();

      // 自引用软链环保护：误传工作区内软链路径自身执行 bulk add 绝不破坏原软链，且直接自链返回 ok:false
      const selfAddRes = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', movedLinkPath],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(selfAddRes.code, 0, selfAddRes.stderr);
      assert.equal(fs.lstatSync(movedLinkPath).isSymbolicLink(), true);
      assert.equal(fs.realpathSync(movedLinkPath), fs.realpathSync(localWithOrigin));
      assert.equal(loadLocalState(wsDir).entities['order-light']?.local_link, fs.realpathSync(localWithOrigin));

      const selfLoopRes = ensureEntityLocalSymlink(
        wsDir,
        { id: 'self-loop', group: '' },
        path.join(wsDir, 'self-loop'),
      );
      assert.equal(selfLoopRes.ok, false);
      assert.match(selfLoopRes.error, /自身路径/);

      // pull 保持软链原样与 local_link，不动原目录
      const pullLight = runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'pull'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(pullLight.code, 0, pullLight.stderr);
      assert.equal(fs.lstatSync(movedLinkPath).isSymbolicLink(), true);
      assert.equal(loadLocalState(wsDir).entities['order-light']?.local_link, fs.realpathSync(localWithOrigin));
      assertOrigUntouched();

      // push 安全跳过软链轻量实体
      const pushLight = runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'push', '--yes'], { cwd: anywhereDir, homeDir: fakeHome });
      assert.equal(pushLight.code, 0, pushLight.stderr);
      assert.match(pushLight.stdout, /order-light.*轻量模式/);
      assertOrigUntouched();

      // pull --materialize --entity 仅移除软链并克隆独立实仓，清除 local_link，原本地目录完好无损
      const matLight = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'pull', '--materialize', '--entity', 'order-light'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(matLight.code, 0, matLight.stderr);
      assert.equal(fs.lstatSync(movedLinkPath).isSymbolicLink(), false, '--materialize 后应为独立实仓而非软链');
      assert.ok(fs.existsSync(path.join(movedLinkPath, '.git')));
      assert.equal(fs.existsSync(path.join(movedLinkPath, 'local-untracked.txt')), false, '实仓应从 origin 独立克隆');
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'order-light')?.light, false);
      assert.equal(loadLocalState(wsDir).entities['order-light']?.local_link, undefined, '实体化成功后应清除 local_link');
      assertOrigUntouched();

      // 移除该实体并清理实仓目录
      assert.equal(
        runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'remove', 'order-light'], { cwd: anywhereDir, homeDir: fakeHome }).code,
        0,
      );
      fs.rmSync(movedLinkPath, { recursive: true, force: true });

      // 1c-2) 远端裸仓 URL 默认 --light 仍建空壳（非软链）；对已登记空壳实体再执行 bulk add <本机路径> 自动升级为软链；remove 仅删软链不删原目录
      const addRemoteLight = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', bareOrigin, '--group', 'upgrade-grp', '--id', 'order-stub'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(addRemoteLight.code, 0, addRemoteLight.stderr);
      const stubPath = path.join(wsDir, 'upgrade-grp', 'order-stub');
      assert.equal(fs.lstatSync(stubPath).isSymbolicLink(), false, '远端 URL 默认 --light 应建空壳目录而非软链');
      assert.equal(fs.existsSync(path.join(stubPath, '.git')), false);

      const upgradeToLink = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', localWithOrigin],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(upgradeToLink.code, 0, upgradeToLink.stderr);
      assert.match(upgradeToLink.stdout, /已就地升级实体 order-stub 为本机软链/);
      assert.match(upgradeToLink.stderr, /已软链本机目录/);
      assert.equal(fs.lstatSync(stubPath).isSymbolicLink(), true, '重复 add 本机路径应将空壳升级为软链');
      assert.equal(fs.realpathSync(stubPath), fs.realpathSync(localWithOrigin));
      assert.equal(loadSummary(wsDir).entities['order-stub']?.extract_mode, 'local');
      assertOrigUntouched();

      // remove 软链实体仅删除软链本身，原本地目录完好无损
      const rmLink = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'remove', 'order-stub'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(rmLink.code, 0, rmLink.stderr);
      assert.equal(fs.existsSync(stubPath), false, 'remove 应删除软链本身');
      assertOrigUntouched();

      // 1c-3) 首次 add 本机路径但提取失败（远端不可达 + 指定不存在分支）时仍保留 local_link
      const localExtractFail = path.join(sandbox, 'dev-repos', 'offline-svc');
      fs.mkdirSync(localExtractFail, { recursive: true });
      gitExec(['init', '--initial-branch=main'], localExtractFail);
      fs.writeFileSync(path.join(localExtractFail, 'CHANGELOG.md'), makeChangelogMd());
      gitExec(['add', '-A'], localExtractFail);
      gitExec(['commit', '-m', 'init offline'], localExtractFail);
      gitExec(['remote', 'add', 'origin', path.join(sandbox, 'remotes', 'missing-origin.git')], localExtractFail);

      const addExtractFail = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', localExtractFail, '--branch', 'no-such-branch', '--id', 'offline-svc'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(addExtractFail.code, 0, addExtractFail.stderr);
      assert.match(addExtractFail.stderr, /提取跳过/);
      assert.equal(fs.lstatSync(path.join(wsDir, 'offline-svc')).isSymbolicLink(), true);
      assert.equal(loadLocalState(wsDir).entities['offline-svc']?.local_link, fs.realpathSync(localExtractFail));
      assert.equal(fs.existsSync(path.join(localExtractFail, '.bulk')), false);
      assert.equal(
        runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'remove', 'offline-svc'], { cwd: anywhereDir, homeDir: fakeHome }).code,
        0,
      );

      // 1c-4) pull --materialize 克隆失败回滚：lsRemoteHead 成功但 git clone 失败时原软链、local_link 完好且暂存目录已清理
      const bareFailClone = createBareRepo(sandbox, 'fail-clone-svc', {
        'CHANGELOG.md': makeChangelogMd({ releases: [{ heading: '1.0.0 — 2026-12-20', items: { 新增: ['init'] } }] }),
      });
      const localFailClone = path.join(sandbox, 'dev-repos', 'fail-clone-svc');
      gitExec(['clone', bareFailClone, localFailClone], sandbox);
      assert.equal(
        runInstalledBulk(
          fakeBulkHome,
          ['-w', 'my-suite', 'add', localFailClone, '--id', 'fail-clone-svc'],
          { cwd: anywhereDir, homeDir: fakeHome },
        ).code,
        0,
      );
      const failLinkPath = path.join(wsDir, 'fail-clone-svc');
      assert.equal(fs.lstatSync(failLinkPath).isSymbolicLink(), true);

      // 破坏远端 bare 仓 refs/heads/main 指向不存在的对象 SHA：ls-remote 仍成功，但 git clone 必失败
      const packedRefs = path.join(bareFailClone, 'packed-refs');
      if (fs.existsSync(packedRefs)) fs.unlinkSync(packedRefs);
      fs.writeFileSync(
        path.join(bareFailClone, 'refs', 'heads', 'main'),
        '1111111111111111111111111111111111111111\n',
      );

      const matFail = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'pull', '--materialize', '--entity', 'fail-clone-svc'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(matFail.code, 0, matFail.stderr);
      assert.match(matFail.stdout, /fail-clone-svc.*skipped_error/);
      assert.equal(fs.lstatSync(failLinkPath).isSymbolicLink(), true, '克隆失败后原软链必须保持完好');
      assert.equal(fs.realpathSync(failLinkPath), fs.realpathSync(localFailClone));
      assert.equal(loadLocalState(wsDir).entities['fail-clone-svc']?.local_link, fs.realpathSync(localFailClone));
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'fail-clone-svc')?.light, true);
      assert.equal(fs.existsSync(path.join(localFailClone, '.bulk')), false);
      const wsTmpEntries = fs.existsSync(path.join(wsDir, '.tmp'))
        ? fs.readdirSync(path.join(wsDir, '.tmp')).filter((n) => n.startsWith('materialize-'))
        : [];
      assert.equal(wsTmpEntries.length, 0, '.tmp 中不得残留 materialize 暂存目录');
      assert.equal(
        runInstalledBulk(fakeBulkHome, ['-w', 'my-suite', 'remove', 'fail-clone-svc'], { cwd: anywhereDir, homeDir: fakeHome }).code,
        0,
      );

      // 1d) 显式 --real add 有 origin 本机仓 => 优先按 origin 干净克隆，原目录零改动
      const addRealOrigin = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', localWithOrigin, '--group', 'services/core', '--real'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(addRealOrigin.code, 0, addRealOrigin.stderr);
      const clonedDir = path.join(wsDir, 'services', 'core', 'order-svc');
      assert.equal(fs.lstatSync(clonedDir).isSymbolicLink(), false);
      assert.ok(fs.existsSync(path.join(clonedDir, '.git')));
      assert.ok(fs.existsSync(path.join(clonedDir, 'src', 'app.js')));
      // 克隆来源为 origin，所以不含原本地目录未追踪文件
      assert.equal(fs.existsSync(path.join(clonedDir, 'local-untracked.txt')), false);
      assert.equal(gitExec(['remote', 'get-url', 'origin'], clonedDir).trim(), bareOrigin);
      assert.equal(fs.lstatSync(path.join(clonedDir, '.bulk')).isSymbolicLink(), true);

      // 验证原本地仓零改动（无 .bulk、无 exclude 改动、git status 完全一致）
      assertOrigUntouched();

      // 2) 无 origin 的纯本地 Git 仓库 + --real => 从本机路径克隆，原目录零改动
      const localNoOrigin = path.join(sandbox, 'dev-repos', 'local-only-lib');
      fs.mkdirSync(localNoOrigin, { recursive: true });
      gitExec(['init', '--initial-branch=main'], localNoOrigin);
      fs.writeFileSync(
        path.join(localNoOrigin, 'CHANGELOG.md'),
        makeChangelogMd({ releases: [{ heading: '0.3.0 — 2026-12-21', items: { 新增: ['local lib'] } }] }),
      );
      fs.writeFileSync(path.join(localNoOrigin, 'lib.js'), 'export const v = 3;\n');
      gitExec(['add', '-A'], localNoOrigin);
      gitExec(['commit', '-m', 'init local only'], localNoOrigin);

      const addRealLocalOnly = runInstalledBulk(
        fakeBulkHome,
        ['-w', 'my-suite', 'add', localNoOrigin, '--group', 'libs', '--real'],
        { cwd: anywhereDir, homeDir: fakeHome },
      );
      assert.equal(addRealLocalOnly.code, 0, addRealLocalOnly.stderr);
      const clonedLocalOnly = path.join(wsDir, 'libs', 'local-only-lib');
      assert.ok(fs.existsSync(path.join(clonedLocalOnly, '.git')));
      assert.ok(fs.existsSync(path.join(clonedLocalOnly, 'lib.js')));
      assert.equal(loadSummary(wsDir).entities['local-only-lib']?.current_version, '0.3.0');
      assert.equal(fs.existsSync(path.join(localNoOrigin, '.bulk')), false);
      assert.equal(gitExec(['status', '--porcelain'], localNoOrigin), '');
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('bulk uninstall 与 install.mjs --uninstall：非交互预览、仅删指向 BULK_HOME 的软链、防前缀碰撞与危险路径护栏', async () => {
    const sandbox = createTestSandbox('global-uninstall');
    try {
      const fakeHome = path.join(sandbox, 'fake-home');
      const fakeBulkHome = path.join(fakeHome, '.bulk');
      const fakeLocalBin = path.join(fakeHome, '.local', 'bin');
      // 刻意构造与 fakeBulkHome 共享字符串前缀的兄弟目录 `<fakeBulkHome>2`，验证前缀碰撞不被误删
      const prefixSiblingSkill = path.join(`${fakeBulkHome}2`, 'skills', 'repo-bulk');
      fs.mkdirSync(path.join(fakeHome, '.codex', 'skills', 'other-skill'), { recursive: true });
      fs.writeFileSync(path.join(fakeHome, '.codex', 'skills', 'other-skill', 'SKILL.md'), '# keep other skill\n');
      fs.mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
      fs.mkdirSync(path.join(fakeHome, '.zcode', 'skills'), { recursive: true });
      fs.mkdirSync(prefixSiblingSkill, { recursive: true });
      fs.writeFileSync(path.join(prefixSiblingSkill, 'SKILL.md'), '# prefix sibling skill\n');
      fs.symlinkSync(
        prefixSiblingSkill,
        path.join(fakeHome, '.zcode', 'skills', 'repo-bulk'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      fs.mkdirSync(fakeLocalBin, { recursive: true });

      const customPath = `${fakeLocalBin}${path.delimiter}${process.env.PATH || ''}`;
      assert.equal(runInstaller([], { homeDir: fakeHome, bulkHome: fakeBulkHome, pathEnv: customPath }).code, 0);

      // 创建一个受登记的用户项目集（卸载绝不能删除！）
      const userWs = path.join(sandbox, 'precious-workspace');
      assert.equal(runInstalledBulk(fakeBulkHome, ['create', userWs], { cwd: sandbox, homeDir: fakeHome }).code, 0);
      writeValidProfile(userWs, 'note', '重要资产');

      // 1) 非交互不传 --yes => 仅预览，零删除
      const dryNonInteractive = runInstalledBulk(fakeBulkHome, ['uninstall'], { cwd: sandbox, homeDir: fakeHome });
      assert.equal(dryNonInteractive.code, 0, dryNonInteractive.stderr);
      assert.match(dryNonInteractive.stdout, /非交互终端未传 --yes/);
      assert.match(dryNonInteractive.stdout, /precious-workspace/);
      assert.ok(fs.existsSync(fakeBulkHome));

      // 2) --dry-run => 仅预览，零删除
      const dryFlag = runInstalledBulk(fakeBulkHome, ['uninstall', '--dry-run'], { cwd: sandbox, homeDir: fakeHome });
      assert.equal(dryFlag.code, 0);
      assert.ok(fs.existsSync(fakeBulkHome));

      // 3) 破坏性路径护栏单测：拒绝删除文件系统根目录、用户主目录、以及包含已注册项目集的祖先目录
      const rootGuard = await uninstallGlobalBulk({ home: path.parse(fakeHome).root, userHome: fakeHome, yes: true });
      assert.equal(rootGuard.ok, false);
      assert.match(rootGuard.error, /文件系统根目录/);

      const homeGuard = await uninstallGlobalBulk({ home: fakeHome, userHome: fakeHome, yes: true });
      assert.equal(homeGuard.ok, false);
      assert.match(homeGuard.error, /用户主目录/);

      const dangerousBulkHome = path.join(sandbox, 'unsafe-parent');
      const nestedWs = path.join(dangerousBulkHome, 'nested-ws');
      fs.mkdirSync(nestedWs, { recursive: true });
      saveGlobalWorkspaces(dangerousBulkHome, {
        version: 1,
        workspaces: [{ name: 'nested-ws', path: nestedWs, created_at: '2026-12-23T00:00:00Z' }],
      });
      const ancestorGuard = await uninstallGlobalBulk({ home: dangerousBulkHome, userHome: fakeHome, yes: true });
      assert.equal(ancestorGuard.ok, false);
      assert.match(ancestorGuard.error, /重合或是其祖先目录/);
      assert.ok(fs.existsSync(nestedWs), '护栏拦截后不得删除子项目集目录');

      // 4) bulk uninstall --home 非法参数校验
      assert.equal(runInstalledBulk(fakeBulkHome, ['uninstall', '--home='], { cwd: sandbox, homeDir: fakeHome }).code, 1);
      assert.equal(runInstalledBulk(fakeBulkHome, ['uninstall', '--home', '-bad'], { cwd: sandbox, homeDir: fakeHome }).code, 1);

      // 5) bulk uninstall --yes => 仅删指向 fakeBulkHome 的软链与 fakeBulkHome 本体
      const doUninstall = runInstalledBulk(fakeBulkHome, ['uninstall', '--yes'], { cwd: sandbox, homeDir: fakeHome });
      assert.equal(doUninstall.code, 0, doUninstall.stderr);
      assert.equal(fs.existsSync(fakeBulkHome), false, 'BULK_HOME 应已移除');
      assert.equal(fs.existsSync(path.join(fakeHome, '.codex', 'skills', 'repo-bulk')), false, 'Codex 受管软链应已移除');
      assert.equal(
        fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'skills', 'repo-bulk')),
        false,
        'Antigravity 受管软链应已移除',
      );
      if (process.platform !== 'win32') {
        assert.equal(fs.existsSync(path.join(fakeLocalBin, 'bulk')), false, 'PATH bin 受管软链应已移除');
      }

      // 保护边界核验：前缀碰撞外部软链（<fakeBulkHome>2）、同目录其他技能与用户项目集毫发无损
      assert.equal(fs.lstatSync(path.join(fakeHome, '.zcode', 'skills', 'repo-bulk')).isSymbolicLink(), true);
      assert.equal(
        fs.realpathSync(path.join(fakeHome, '.zcode', 'skills', 'repo-bulk')),
        fs.realpathSync(prefixSiblingSkill),
      );
      assert.ok(fs.existsSync(path.join(fakeHome, '.codex', 'skills', 'other-skill', 'SKILL.md')));
      assert.ok(fs.existsSync(path.join(userWs, '.bulk', 'config.yaml')));
      assert.ok(fs.existsSync(path.join(userWs, '.bulk', 'repos', 'note', 'profile.md')));

      // 6) 重装后验证 install.mjs --uninstall --yes 等效可用
      assert.equal(runInstaller(['--no-bin-link'], { homeDir: fakeHome, bulkHome: fakeBulkHome }).code, 0);
      assert.ok(fs.existsSync(fakeBulkHome));
      const viaInstaller = runInstaller(['--uninstall', '--yes'], { homeDir: fakeHome, bulkHome: fakeBulkHome });
      assert.equal(viaInstaller.code, 0, viaInstaller.stderr);
      assert.equal(fs.existsSync(fakeBulkHome), false);
      assert.ok(fs.existsSync(path.join(userWs, '.bulk', 'config.yaml')));
    } finally {
      cleanupDir(sandbox);
    }
  });
});

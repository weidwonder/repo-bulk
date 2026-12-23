import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { loadRegistry } from '../cli/lib/store.mjs';
import {
  cleanupDir,
  createBareRepo,
  createTestSandbox,
  createWorkspace,
  gitExec,
  makeChangelogMd,
  makeDepMd,
  runCli,
} from './helpers.mjs';

describe('嵌套仓库组、保留名、移动保护与精准 add/remove/archive', () => {
  it('支持任意深度嵌套组，拒绝保留名、路径穿越与源码目录内嵌组', () => {
    const sandbox = createTestSandbox('groups');
    try {
      const { wsDir } = createWorkspace(sandbox);
      assert.equal(runCli(wsDir, ['group', 'create', 'skills/common']).code, 0);
      assert.equal(runCli(wsDir, ['group', 'create', 'skills/domain/billing']).code, 0);
      assert.ok(fs.existsSync(path.join(wsDir, 'skills', 'common')));
      assert.ok(fs.existsSync(path.join(wsDir, 'skills', 'domain', 'billing')));

      for (const bad of ['docs', 'engineering-context', 'AGENTS.md', 'README.md', 'GEMINI.md', 'CHANGELOG.md', '.secret']) {
        const res = runCli(wsDir, ['group', 'create', bad]);
        assert.equal(res.code, 1, `保留名 ${bad} 应被拒绝`);
      }

      assert.equal(runCli(wsDir, ['group', 'create', '../escape']).code, 1);
      assert.equal(runCli(wsDir, ['group', 'create', '/abs/path']).code, 1);

      const bareA = createBareRepo(sandbox, 'svc-a', { 'CHANGELOG.md': makeChangelogMd() });
      assert.equal(runCli(wsDir, ['add', bareA, '--group', 'skills/common']).code, 0);
      assert.equal(runCli(wsDir, ['group', 'create', 'skills/common/svc-a/sub']).code, 1);

      const listRes = runCli(wsDir, ['group', 'list']);
      assert.equal(listRes.code, 0);
      assert.match(listRes.stdout, /skills\/common\//);
      assert.match(listRes.stdout, /svc-a/);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('add 拒绝明文凭据与 Git 选项注入，支持多分支分身(/转-)、全局 ID 唯一、幂等去重与轻量模式', () => {
    const sandbox = createTestSandbox('add-shadow');
    try {
      const { wsDir } = createWorkspace(sandbox);

      // 拒绝含凭据 URL
      const credRes = runCli(wsDir, ['add', 'https://user:secret@github.com/org/repo.git']);
      assert.equal(credRes.code, 1);
      assert.match(credRes.stderr, /凭据/);

      // 拒绝 Git 选项注入（URL 或 branch 以 '-' 开头）
      const injUrl = runCli(wsDir, ['add', '--', '--upload-pack=echo_pwn']);
      assert.equal(injUrl.code, 1);
      assert.match(injUrl.stderr, /选项注入/);

      const bare = createBareRepo(
        sandbox,
        'core-sdk',
        { 'CHANGELOG.md': makeChangelogMd({ releases: [{ heading: '1.0.0 — 2026-12-01', items: { 新增: ['init'] } }] }) },
        {
          branch: 'main',
          extraBranches: {
            'release/2.0': {
              'CHANGELOG.md': makeChangelogMd({ releases: [{ heading: '2.0.0 — 2026-12-20', items: { 新增: ['v2'] } }] }),
            },
          },
        },
      );

      const injBranch = runCli(wsDir, ['add', bare, '--branch=-evil']);
      assert.equal(injBranch.code, 1);
      assert.match(injBranch.stderr, /选项注入/);

      assert.equal(runCli(wsDir, ['add', bare, '--group', 'libs']).code, 0);
      assert.equal(runCli(wsDir, ['add', bare, '--branch', 'release/2.0', '--group', 'v2']).code, 0);

      const reg = loadRegistry(wsDir);
      assert.equal(reg.repos.length, 2);
      assert.ok(reg.repos.find((r) => r.id === 'core-sdk' && r.branch === 'main' && r.group === 'libs'));
      assert.ok(reg.repos.find((r) => r.id === 'core-sdk-release-2.0' && r.branch === 'release/2.0' && r.group === 'v2'));

      // 重复 add（含 file:// 形态）幂等跳过
      const dup = runCli(wsDir, ['add', pathToFileURL(bare).href]);
      assert.equal(dup.code, 0);
      assert.equal(loadRegistry(wsDir).repos.length, 2);

      // 全局 ID 冲突拒绝
      const bareOther = createBareRepo(sandbox, 'other', { 'CHANGELOG.md': makeChangelogMd() });
      const conflict = runCli(wsDir, ['add', bareOther, '--id', 'core-sdk', '--group', 'other-group']);
      assert.equal(conflict.code, 1);
      assert.match(conflict.stderr, /全局唯一/);

      // 默认即为轻量模式，--light --real 互斥报错，--real 标记为非轻量并立即克隆
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'core-sdk')?.light, true);
      const conflictFlags = runCli(wsDir, ['add', bareOther, '--light', '--real']);
      assert.equal(conflictFlags.code, 1);
      assert.match(conflictFlags.stderr, /互斥/);
      assert.equal(runCli(wsDir, ['add', bareOther, '--light']).code, 0);
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'other')?.light, true);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('add 级联引入：空白名单 fail-closed 零外网探测、白名单放行落根层、循环终止、不存在分支中止与已归档提示', () => {
    const sandbox = createTestSandbox('cascade');
    try {
      // 使用不存在的远端地址验证空白名单时直接本地 fail-closed，绝不触发外网探测错误或超时
      const unreachableUrl = 'https://nonexistent.invalid/org/repo-b.git';
      const bareA = createBareRepo(sandbox, 'repo-a', {
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/repo-b.md': makeDepMd({
          upstream: 'repo-b',
          scope: '作用域内',
          gitUrl: unreachableUrl,
        }),
      });

      const { wsDir: wsEmpty } = createWorkspace(sandbox, { allowlist: [] });
      const t0 = Date.now();
      const resEmpty = runCli(wsEmpty, ['add', bareA, '--group', 'skills/common']);
      const elapsed = Date.now() - t0;
      assert.equal(resEmpty.code, 0);
      assert.match(resEmpty.stderr, /白名单拦截/);
      assert.doesNotMatch(resEmpty.stderr, /could not resolve host|timed out/i);
      assert.ok(elapsed < 10000, `空白名单应秒级本地拒绝，实际耗时 ${elapsed}ms`);
      assert.equal(loadRegistry(wsEmpty).repos.length, 1);
      assert.equal(loadRegistry(wsEmpty).repos[0].id, 'repo-a');

      const sandbox2 = createTestSandbox('cascade-allow');
      try {
        const bareC = createBareRepo(sandbox2, 'svc-c', { 'CHANGELOG.md': makeChangelogMd() });
        const bareD = createBareRepo(sandbox2, 'svc-d', {
          'CHANGELOG.md': makeChangelogMd(),
          'engineering-context/dependencies/svc-c.md': makeDepMd({
            upstream: 'svc-c',
            scope: '作用域内',
            gitUrl: bareC,
          }),
          'engineering-context/dependencies/missing-branch.md': makeDepMd({
            upstream: 'svc-c-missing',
            scope: '作用域内',
            gitUrl: bareC,
            branch: 'no-such-branch',
          }),
        });
        const bareCycle = createBareRepo(sandbox2, 'cyc-x', { 'CHANGELOG.md': makeChangelogMd() });
        const bareCycleY = createBareRepo(sandbox2, 'cyc-y', {
          'CHANGELOG.md': makeChangelogMd(),
          'engineering-context/dependencies/cyc-x.md': makeDepMd({ upstream: 'cyc-x', scope: '作用域内', gitUrl: bareCycle }),
        });
        const tmpPush = path.join(sandbox2, 'push-cyc');
        gitExec(['clone', bareCycle, tmpPush], sandbox2);
        fs.mkdirSync(path.join(tmpPush, 'engineering-context', 'dependencies'), { recursive: true });
        fs.writeFileSync(
          path.join(tmpPush, 'engineering-context', 'dependencies', 'cyc-y.md'),
          makeDepMd({ upstream: 'cyc-y', scope: '作用域内', gitUrl: bareCycleY }),
        );
        gitExec(['add', '-A'], tmpPush);
        gitExec(['commit', '-m', 'add cycle'], tmpPush);
        gitExec(['push', 'origin', 'main'], tmpPush);
        fs.rmSync(tmpPush, { recursive: true, force: true });

        const { wsDir } = createWorkspace(sandbox2, { allowlist: [path.join(sandbox2, 'remotes')] });
        const r1 = runCli(wsDir, ['add', bareD, '--group', 'skills/common']);
        assert.equal(r1.code, 0);
        assert.match(r1.stderr, /不存在目标分支 no-such-branch/);
        const reg1 = loadRegistry(wsDir);
        assert.equal(reg1.repos.find((r) => r.id === 'svc-d')?.group, 'skills/common');
        assert.equal(reg1.repos.find((r) => r.id === 'svc-c')?.group, '');

        assert.equal(runCli(wsDir, ['archive', 'svc-c']).code, 0);
        const bareE = createBareRepo(sandbox2, 'svc-e', {
          'CHANGELOG.md': makeChangelogMd(),
          'engineering-context/dependencies/svc-c.md': makeDepMd({ upstream: 'svc-c', scope: '作用域内', gitUrl: bareC }),
        });
        const rArch = runCli(wsDir, ['add', bareE]);
        assert.equal(rArch.code, 0);
        assert.match(rArch.stderr, /已归档上游/);
        assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'svc-c')?.archived, true);

        const rCyc = runCli(wsDir, ['add', bareCycle]);
        assert.equal(rCyc.code, 0);
        assert.match(rCyc.stderr, /循环依赖/);
      } finally {
        cleanupDir(sandbox2);
      }
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('group move 阻止脏工作区与活跃 worktree，干净移动保 ID/定位卡并同步 .bulk 软链深度', () => {
    const sandbox = createTestSandbox('move');
    try {
      const { wsDir } = createWorkspace(sandbox);
      const bareA = createBareRepo(sandbox, 'app-a', { 'CHANGELOG.md': makeChangelogMd() });
      assert.equal(runCli(wsDir, ['add', bareA, '--group', 'skills/common', '--real']).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);

      const appDir = path.join(wsDir, 'skills', 'common', 'app-a');
      const profileFile = path.join(wsDir, '.bulk', 'repos', 'app-a', 'profile.md');
      fs.writeFileSync(profileFile, fs.readFileSync(profileFile, 'utf8') + '\n自定义定位备注\n');

      fs.writeFileSync(path.join(appDir, 'dirty.txt'), 'uncommitted');
      const dirtyMove = runCli(wsDir, ['group', 'move', 'app-a', 'skills/domain']);
      assert.equal(dirtyMove.code, 1);
      assert.match(dirtyMove.stderr, /未提交改动/);
      fs.unlinkSync(path.join(appDir, 'dirty.txt'));

      const wtDir = path.join(sandbox, 'wt-app-a');
      gitExec(['worktree', 'add', '-b', 'feat/tmp', wtDir], appDir);
      const wtMove = runCli(wsDir, ['group', 'move', 'app-a', 'skills/domain']);
      assert.equal(wtMove.code, 1);
      assert.match(wtMove.stderr, /worktree/);
      gitExec(['worktree', 'remove', '--force', wtDir], appDir);

      assert.equal(runCli(wsDir, ['group', 'move', 'app-a', '/']).code, 0);
      assert.ok(fs.existsSync(path.join(wsDir, 'app-a', '.git')));
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'app-a')?.group, '');
      assert.match(fs.readFileSync(profileFile, 'utf8'), /自定义定位备注/);
      if (process.platform !== 'win32') {
        assert.equal(fs.readlinkSync(path.join(wsDir, 'app-a', '.bulk')), '../.bulk');
      } else {
        assert.equal(
          fs.realpathSync(path.join(wsDir, 'app-a', '.bulk')).toLowerCase(),
          fs.realpathSync(path.join(wsDir, '.bulk')).toLowerCase(),
        );
      }
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('remove 删定位卡留源码并告警被依赖，重 add 远端一致接管、不一致拒绝；unarchive 恢复活跃', () => {
    const sandbox = createTestSandbox('remove-takeover');
    try {
      const bareB = createBareRepo(sandbox, 'lib-b', { 'CHANGELOG.md': makeChangelogMd() });
      const bareA = createBareRepo(sandbox, 'app-a', {
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/lib-b.md': makeDepMd({ upstream: 'lib-b', scope: '作用域内', gitUrl: bareB }),
      });
      const bareOther = createBareRepo(sandbox, 'other-repo', { 'CHANGELOG.md': makeChangelogMd() });

      const { wsDir } = createWorkspace(sandbox, { allowlist: [path.join(sandbox, 'remotes')] });
      assert.equal(runCli(wsDir, ['add', bareA, '--real']).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);

      const rmRes = runCli(wsDir, ['remove', 'lib-b']);
      assert.equal(rmRes.code, 0);
      assert.match(rmRes.stderr, /仍被活跃实体依赖.*app-a/);
      assert.equal(fs.existsSync(path.join(wsDir, '.bulk', 'repos', 'lib-b')), false);
      assert.equal(fs.existsSync(path.join(wsDir, 'lib-b', '.git')), true);

      const badAdd = runCli(wsDir, ['add', bareOther, '--id', 'lib-b']);
      assert.equal(badAdd.code, 1);
      assert.match(badAdd.stderr, /拒绝覆盖/);

      const takeover = runCli(wsDir, ['add', bareB]);
      assert.equal(takeover.code, 0);
      assert.match(takeover.stderr, /接管本地目录/);

      assert.equal(runCli(wsDir, ['archive', 'lib-b']).code, 0);
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'lib-b')?.archived, true);
      assert.equal(runCli(wsDir, ['unarchive', 'lib-b']).code, 0);
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'lib-b')?.archived, false);
    } finally {
      cleanupDir(sandbox);
    }
  });
});

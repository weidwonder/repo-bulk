import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadRegistry } from '../scripts/lib/store.mjs';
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

      // 顶层保留名全部拒绝
      for (const bad of ['docs', 'engineering-context', 'AGENTS.md', 'README.md', 'GEMINI.md', 'CHANGELOG.md', '.secret']) {
        const res = runCli(wsDir, ['group', 'create', bad], { expectFail: true });
        assert.equal(res.code, 1, `保留名 ${bad} 应被拒绝`);
      }

      // 路径穿越与绝对路径拒绝
      assert.equal(runCli(wsDir, ['group', 'create', '../escape'], { expectFail: true }).code, 1);
      assert.equal(runCli(wsDir, ['group', 'create', '/abs/path'], { expectFail: true }).code, 1);

      // 禁止在子项目源码目录内嵌组
      const bareA = createBareRepo(sandbox, 'svc-a', { 'CHANGELOG.md': makeChangelogMd() });
      assert.equal(runCli(wsDir, ['add', bareA, '--group', 'skills/common']).code, 0);
      assert.equal(
        runCli(wsDir, ['group', 'create', 'skills/common/svc-a/sub'], { expectFail: true }).code,
        1,
      );

      const listRes = runCli(wsDir, ['group', 'list']);
      assert.equal(listRes.code, 0);
      assert.match(listRes.stdout, /skills\/common\//);
      assert.match(listRes.stdout, /svc-a/);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('add 拒绝明文凭据、支持多分支分身(/转-)、全局 ID 唯一、幂等去重与轻量模式', () => {
    const sandbox = createTestSandbox('add-shadow');
    try {
      const { wsDir } = createWorkspace(sandbox);

      // 拒绝含凭据 URL
      const credRes = runCli(wsDir, ['add', 'https://user:secret@github.com/org/repo.git'], { expectFail: true });
      assert.equal(credRes.code, 1);
      assert.match(credRes.stderr, /凭据/);

      // 同仓多分支分身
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

      assert.equal(runCli(wsDir, ['add', bare, '--group', 'libs']).code, 0);
      assert.equal(runCli(wsDir, ['add', bare, '--branch', 'release/2.0', '--group', 'v2']).code, 0);

      const reg = loadRegistry(wsDir);
      assert.equal(reg.repos.length, 2);
      assert.ok(reg.repos.find((r) => r.id === 'core-sdk' && r.branch === 'main' && r.group === 'libs'));
      assert.ok(reg.repos.find((r) => r.id === 'core-sdk-release-2.0' && r.branch === 'release/2.0' && r.group === 'v2'));

      // 重复 add（含 file:// 形态）幂等跳过
      const dup = runCli(wsDir, ['add', `file://${bare}`]);
      assert.equal(dup.code, 0);
      assert.equal(loadRegistry(wsDir).repos.length, 2);

      // 全局 ID 冲突拒绝
      const bareOther = createBareRepo(sandbox, 'other', { 'CHANGELOG.md': makeChangelogMd() });
      const conflict = runCli(wsDir, ['add', bareOther, '--id', 'core-sdk', '--group', 'other-group'], { expectFail: true });
      assert.equal(conflict.code, 1);
      assert.match(conflict.stderr, /全局唯一/);

      // 轻量模式
      assert.equal(runCli(wsDir, ['add', bareOther, '--light']).code, 0);
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'other')?.light, true);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('add 级联引入：空白名单 fail-closed、白名单放行落根层、循环终止、不存在分支中止与已归档提示', () => {
    const sandbox = createTestSandbox('cascade');
    try {
      const bareB = createBareRepo(sandbox, 'repo-b', { 'CHANGELOG.md': makeChangelogMd() });
      const bareA = createBareRepo(sandbox, 'repo-a', {
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/repo-b.md': makeDepMd({
          upstream: 'repo-b',
          scope: '作用域内',
          gitUrl: bareB,
        }),
      });

      // 1) 空白名单 => fail-closed 拒绝级联，仅登记 repo-a
      const { wsDir: wsEmpty } = createWorkspace(sandbox, { allowlist: [] });
      const resEmpty = runCli(wsEmpty, ['add', bareA, '--group', 'skills/common']);
      assert.equal(resEmpty.code, 0);
      assert.match(resEmpty.stderr, /白名单拦截/);
      assert.equal(loadRegistry(wsEmpty).repos.length, 1);
      assert.equal(loadRegistry(wsEmpty).repos[0].id, 'repo-a');

      // 2) 白名单允许 => repo-b 自动级联引入至工作区根目录（group: ''）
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
        // 给 svc-c 反向依赖 svc-d 制造循环依赖
        const bareCycle = createBareRepo(sandbox2, 'cyc-x', { 'CHANGELOG.md': makeChangelogMd() });
        const bareCycleY = createBareRepo(sandbox2, 'cyc-y', {
          'CHANGELOG.md': makeChangelogMd(),
          'engineering-context/dependencies/cyc-x.md': makeDepMd({ upstream: 'cyc-x', scope: '作用域内', gitUrl: bareCycle }),
        });
        // 让 cyc-x 也依赖 cyc-y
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
        assert.equal(reg1.repos.find((r) => r.id === 'svc-c')?.group, ''); // 级联实体默认落根层

        // 归档 svc-c 后再登记依赖它的 svc-e => 保持归档并告警
        assert.equal(runCli(wsDir, ['archive', 'svc-c']).code, 0);
        const bareE = createBareRepo(sandbox2, 'svc-e', {
          'CHANGELOG.md': makeChangelogMd(),
          'engineering-context/dependencies/svc-c.md': makeDepMd({ upstream: 'svc-c', scope: '作用域内', gitUrl: bareC }),
        });
        const rArch = runCli(wsDir, ['add', bareE]);
        assert.equal(rArch.code, 0);
        assert.match(rArch.stderr, /已归档上游/);
        assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'svc-c')?.archived, true);

        // 循环依赖立即终止递归并告警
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
      assert.equal(runCli(wsDir, ['add', bareA, '--group', 'skills/common']).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);

      const appDir = path.join(wsDir, 'skills', 'common', 'app-a');
      const profileFile = path.join(wsDir, '.bulk', 'repos', 'app-a', 'profile.md');
      fs.writeFileSync(profileFile, fs.readFileSync(profileFile, 'utf8') + '\n自定义定位备注\n');

      // 1) 未提交改动阻止移动
      fs.writeFileSync(path.join(appDir, 'dirty.txt'), 'uncommitted');
      const dirtyMove = runCli(wsDir, ['group', 'move', 'app-a', 'skills/domain'], { expectFail: true });
      assert.equal(dirtyMove.code, 1);
      assert.match(dirtyMove.stderr, /未提交改动/);
      fs.unlinkSync(path.join(appDir, 'dirty.txt'));

      // 2) 活跃 worktree 阻止移动
      const wtDir = path.join(sandbox, 'wt-app-a');
      gitExec(['worktree', 'add', '-b', 'feat/tmp', wtDir], appDir);
      const wtMove = runCli(wsDir, ['group', 'move', 'app-a', 'skills/domain'], { expectFail: true });
      assert.equal(wtMove.code, 1);
      assert.match(wtMove.stderr, /worktree/);
      gitExec(['worktree', 'remove', '--force', wtDir], appDir);

      // 3) 干净移动至根层 / ：ID、定位卡正文不变，.bulk 软链深度从 ../../../.bulk 更新为 ../.bulk
      assert.equal(runCli(wsDir, ['group', 'move', 'app-a', '/']).code, 0);
      assert.ok(fs.existsSync(path.join(wsDir, 'app-a', '.git')));
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'app-a')?.group, '');
      assert.match(fs.readFileSync(profileFile, 'utf8'), /自定义定位备注/);
      if (process.platform !== 'win32') {
        assert.equal(fs.readlinkSync(path.join(wsDir, 'app-a', '.bulk')), '../.bulk');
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
      assert.equal(runCli(wsDir, ['add', bareA]).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);

      // remove lib-b：被 app-a 依赖 => 告警，删除定位卡，保留本地源码目录
      const rmRes = runCli(wsDir, ['remove', 'lib-b']);
      assert.equal(rmRes.code, 0);
      assert.match(rmRes.stderr, /仍被活跃实体依赖.*app-a/);
      assert.equal(fs.existsSync(path.join(wsDir, '.bulk', 'repos', 'lib-b')), false);
      assert.equal(fs.existsSync(path.join(wsDir, 'lib-b', '.git')), true);

      // 用不同远端地址重 add 命中 lib-b 目录 => 拒绝
      const badAdd = runCli(wsDir, ['add', bareOther, '--id', 'lib-b'], { expectFail: true });
      assert.equal(badAdd.code, 1);
      assert.match(badAdd.stderr, /拒绝覆盖/);

      // 用相同远端地址重 add => 接管成功
      const takeover = runCli(wsDir, ['add', bareB]);
      assert.equal(takeover.code, 0);
      assert.match(takeover.stderr, /接管本地目录/);

      // archive & unarchive
      assert.equal(runCli(wsDir, ['archive', 'lib-b']).code, 0);
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'lib-b')?.archived, true);
      assert.equal(runCli(wsDir, ['unarchive', 'lib-b']).code, 0);
      assert.equal(loadRegistry(wsDir).repos.find((r) => r.id === 'lib-b')?.archived, false);
    } finally {
      cleanupDir(sandbox);
    }
  });
});

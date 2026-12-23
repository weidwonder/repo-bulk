import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  WORKTREE_ROOT,
  cleanupDir,
  createBareRepo,
  createTestSandbox,
  createWorkspace,
  gitExec,
  makeChangelogMd,
  makeDepMd,
  runCli,
  writeValidProfile,
} from './helpers.mjs';

describe('分层 Agent 导航（nav）与仓库不变量 E2E', () => {
  it('nav 提供 Layer 1 按组总索引与 Layer 2 1～2 跳上下游明细、完整定位卡及刷新来源', () => {
    const sandbox = createTestSandbox('nav-e2e');
    try {
      const bareC = createBareRepo(sandbox, 'svc-c', {
        'CHANGELOG.md': makeChangelogMd({ releases: [{ heading: '1.0.0 — 2026-12-01', items: { 新增: ['base'] } }] }),
      });
      const bareB = createBareRepo(sandbox, 'svc-b', {
        'CHANGELOG.md': makeChangelogMd({
          releases: [{ heading: '2.0.0 — 2026-12-10', items: { 不兼容: ['`calcFee` —— 旧：a；新：b；迁移：c'] } }],
        }),
        'engineering-context/dependencies/svc-c.md': makeDepMd({
          upstream: 'svc-c',
          version: '1.0.0',
          scope: '作用域内',
          gitUrl: bareC,
          usages: [{ name: 'getRate', site: 'src/b.ts:10', notes: '无' }],
        }),
      });
      const bareA = createBareRepo(sandbox, 'svc-a', {
        'CHANGELOG.md': makeChangelogMd({ releases: [{ heading: '1.1.0 — 2026-12-15', items: { 新增: ['ui'] } }] }),
        'engineering-context/dependencies/svc-b.md': makeDepMd({
          upstream: 'svc-b',
          version: '2.0.0',
          scope: '作用域内',
          gitUrl: bareB,
          usages: [{ name: 'calcFee', site: 'src/a.ts:20', notes: '无' }],
        }),
      });

      const { wsDir } = createWorkspace(sandbox, { allowlist: [path.join(sandbox, 'remotes')] });
      assert.equal(runCli(wsDir, ['add', bareA, '--group', 'apps/web', '--source', 'ci']).code, 0);
      assert.equal(runCli(wsDir, ['group', 'move', 'svc-b', 'services/core']).code, 0);
      writeValidProfile(wsDir, 'svc-a', '前端应用 A');
      writeValidProfile(wsDir, 'svc-b', '计费核心 B');
      writeValidProfile(wsDir, 'svc-c', '汇率基础 C');
      assert.equal(runCli(wsDir, ['refresh', '--source', 'ci']).code, 0);

      // Layer 1 全局总索引
      const l1 = runCli(wsDir, ['nav']);
      assert.equal(l1.code, 0);
      assert.match(l1.stdout, /来源：ci/);
      assert.match(l1.stdout, /## 组：apps\/web/);
      assert.match(l1.stdout, /## 组：services\/core/);
      assert.match(l1.stdout, /\| svc-b \| 计费核心 B \| 2\.0\.0 \| 1\/1 \|/);

      // Layer 2 实体明细：svc-a 看到 1 跳 svc-b + 2 跳 svc-c；svc-c 看到 1 跳 svc-b + 2 跳 svc-a
      const l2a = runCli(wsDir, ['nav', 'svc-a']);
      assert.equal(l2a.code, 0);
      assert.match(l2a.stdout, /\[1跳\] svc-b/);
      assert.match(l2a.stdout, /\[2跳 经 svc-b\] svc-c/);
      assert.match(l2a.stdout, /## 集中定位卡全文/);

      const l2c = runCli(wsDir, ['nav', 'svc-c']);
      assert.equal(l2c.code, 0);
      assert.match(l2c.stdout, /\[1跳\] svc-b/);
      assert.match(l2c.stdout, /\[2跳 经 svc-b\] svc-a/);

      // 关键词按接口名检索
      const kw = runCli(wsDir, ['nav', 'calcFee']);
      assert.equal(kw.code, 0);
      assert.match(kw.stdout, /svc-a/);
      assert.match(kw.stdout, /svc-b/);

      // 回归验证：经符号链接路径执行 bulk.mjs（含空格/中文路径兼容）不会静默退出
      const linkDir = path.join(sandbox, '软链 调用');
      fs.mkdirSync(linkDir, { recursive: true });
      const linkedScript = path.join(linkDir, 'bulk-link.mjs');
      let fileSymlinkSupported = true;
      try {
        fs.symlinkSync(path.join(WORKTREE_ROOT, 'cli', 'bulk.mjs'), linkedScript);
      } catch (err) {
        if (process.platform === 'win32' && err?.code === 'EPERM') {
          // Windows 未开启开发者模式/管理员权限时不允许创建文件符号链接，跳过此子断言
          fileSymlinkSupported = false;
        } else {
          throw err;
        }
      }
      if (fileSymlinkSupported) {
        const viaLink = spawnSync(process.execPath, [linkedScript, 'nav', '--workspace', wsDir], {
          cwd: linkDir,
          encoding: 'utf8',
        });
        assert.equal(viaLink.status, 0, viaLink.stderr);
        assert.match(viaLink.stdout, /svc-b/, '经符号链接调用 bulk.mjs 必须真正执行并输出导航内容');
      }
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('repo_bulk 仓库不变量：零追踪态 JSON 文件，无废弃旧脚本残留，CI 模板齐全', () => {
    const tracked = gitExec(['ls-files'], WORKTREE_ROOT).split(/\r?\n/).filter(Boolean);
    const jsonFiles = tracked.filter((f) => f.endsWith('.json'));
    assert.deepEqual(jsonFiles, [], `仓库追踪态禁止存在 JSON 文件：${jsonFiles.join(', ')}`);

    // 替换清单核销：旧目录与旧模块均已删除
    assert.equal(fs.existsSync(path.join(WORKTREE_ROOT, '.bulk', 'relations')), false);
    assert.equal(fs.existsSync(path.join(WORKTREE_ROOT, '.bulk', 'scripts')), false);
    assert.equal(fs.existsSync(path.join(WORKTREE_ROOT, '.bulk', 'test')), false);
    assert.equal(fs.existsSync(path.join(WORKTREE_ROOT, '.bulk', 'ci-templates')), false);

    // 新顶层核心资产齐全
    for (const f of [
      'LICENSE',
      '.gitattributes',
      'install.mjs',
      'README.md',
      'README.zh-CN.md',
      'cli/bulk.mjs',
      'cli/lib/global.mjs',
      'skills/repo-bulk/SKILL.md',
      'skills/repo-bulk/references/commands.md',
      'skills/repo-bulk/references/collaboration.md',
      'skills/repo-bulk/references/install.md',
    ]) {
      assert.ok(fs.existsSync(path.join(WORKTREE_ROOT, f)), `缺少核心文件 ${f}`);
    }

    // 三平台 CI 模板齐全
    for (const f of [
      'github-actions-refresh.yml',
      'github-actions-child-gate.yml',
      'github-actions-test.yml',
      'gitlab-ci-refresh.yml',
      'codeup-flow-refresh.yaml',
      'README.md',
    ]) {
      assert.ok(fs.existsSync(path.join(WORKTREE_ROOT, 'ci-templates', f)), `缺少 CI 模板 ${f}`);
    }
  });
});

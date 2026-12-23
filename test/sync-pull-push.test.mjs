import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { formatPushResultsTable } from '../cli/bulk.mjs';
import { loadLocalState, loadSummary, saveSummary } from '../cli/lib/store.mjs';
import { pushWorkspace } from '../cli/lib/sync.mjs';
import {
  cleanupDir,
  commitToBare,
  createBareRepo,
  createTestSandbox,
  createWorkspace,
  gitExec,
  makeChangelogMd,
  makeDepMd,
  runCli,
  writeValidProfile,
} from './helpers.mjs';

describe('双文件脱敏提取、双层隔离与按权限安全批量 pull / push', () => {
  it('仅提取顶层 dependencies/*.md（忽略子目录事实卡）且共享 summary 零源码零调用点', () => {
    const sandbox = createTestSandbox('dual-extract');
    try {
      const bareB = createBareRepo(sandbox, 'up-b', {
        'CHANGELOG.md': makeChangelogMd({
          releases: [{ heading: '1.2.0 — 2026-12-20', items: { 新增: ['add api'] } }],
        }),
      });
      const bareA = createBareRepo(sandbox, 'down-a', {
        'src/secret/internal.ts': 'export const SECRET_LOGIC = 42;\n',
        'CHANGELOG.md': makeChangelogMd({
          releases: [{ heading: '1.0.0 — 2026-12-20', items: { 新增: ['init'] } }],
        }),
        'engineering-context/dependencies/README.md': '# ignore me\n',
        'engineering-context/dependencies/up-b.md': makeDepMd({
          upstream: 'up-b',
          version: '1.2.0',
          scope: '作用域内',
          gitUrl: bareB,
          usages: [{ name: 'createOrder', site: 'src/secret/internal.ts:99', notes: '敏感内部注释' }],
        }),
        // 子目录依赖仓事实卡必须被完全忽略
        'engineering-context/dependencies/up-b/计费域.md':
          '- 上游与当前版本：fake-sub @ 9.9.9\n- 作用域：作用域内\n- 仓库地址：https://example.com/fake.git\n',
      });

      const { wsDir } = createWorkspace(sandbox, { allowlist: [path.join(sandbox, 'remotes')] });
      assert.equal(runCli(wsDir, ['add', bareA]).code, 0);

      const summaryRaw = fs.readFileSync(path.join(wsDir, '.bulk', 'summary.yaml'), 'utf8');
      const statusRaw = fs.readFileSync(path.join(wsDir, '.bulk', 'STATUS.md'), 'utf8');

      // 严禁包含源码、内部调用点（文件:行）与子目录事实卡内容
      assert.equal(summaryRaw.includes('SECRET_LOGIC'), false);
      assert.equal(summaryRaw.includes('src/secret/internal.ts:99'), false);
      assert.equal(summaryRaw.includes('fake-sub'), false);
      assert.equal(statusRaw.includes('src/secret/internal.ts:99'), false);

      const sum = loadSummary(wsDir);
      assert.equal(sum.entities['down-a'].deps.length, 1);
      assert.deepEqual(sum.entities['down-a'].deps[0].interfaces, ['createOrder']);
      assert.equal(sum.entities['up-b'].fan_in, 1);
      assert.equal(sum.entities['down-a'].fan_out, 1);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('按权限局部 pull（3 有权 + 2 无权空壳 + 1 轻量）、本机无权不覆写共享 summary 与元仓落后页头提醒', () => {
    const sandbox = createTestSandbox('pull-perm');
    try {
      const { wsDir, metaBare } = createWorkspace(sandbox, { initGitWithRemote: true });
      const r1 = createBareRepo(sandbox, 'svc-1', { 'CHANGELOG.md': makeChangelogMd() });
      const r2 = createBareRepo(sandbox, 'svc-2', { 'CHANGELOG.md': makeChangelogMd() });
      const r3 = createBareRepo(sandbox, 'svc-3', { 'CHANGELOG.md': makeChangelogMd() });
      const rLight = createBareRepo(sandbox, 'svc-light', { 'CHANGELOG.md': makeChangelogMd() });
      // 两个无权限/不存在仓库（非交互立判 no_access）
      const noAcc1 = path.join(sandbox, 'remotes', 'forbidden-1.git');
      const noAcc2 = path.join(sandbox, 'remotes', 'forbidden-2.git');

      assert.equal(runCli(wsDir, ['add', r1, '--group', 'core', '--real']).code, 0);
      assert.equal(runCli(wsDir, ['add', r2, '--group', 'core', '--real']).code, 0);
      assert.equal(runCli(wsDir, ['add', r3, '--group', 'edge', '--real']).code, 0);
      // 不传 --light / --real：默认 --light（不克隆源码）
      assert.equal(runCli(wsDir, ['add', rLight]).code, 0);
      assert.equal(runCli(wsDir, ['add', noAcc1, '--real']).code, 0);
      assert.equal(runCli(wsDir, ['add', noAcc2, '--real']).code, 0);
      // 模拟新检出工作区尚未拉取 svc-1 源码，以验证 pull 的按权限克隆能力
      fs.rmSync(path.join(wsDir, 'core', 'svc-1'), { recursive: true, force: true });

      // 模拟 CI 先前已向共享 summary.yaml 写入 forbidden-1 的脱敏摘要
      const preSum = loadSummary(wsDir);
      preSum.entities['forbidden-1'] = {
        id: 'forbidden-1',
        group: '',
        one_liner: 'CI 已同步的机密服务摘要',
        current_version: '3.0.0',
        fan_in: 0,
        fan_out: 0,
        deps: [],
        breaking_changes: { '3.0.0': [{ interface_name: 'auth', summary: '旧：a；新：b；迁移：c' }] },
      };
      saveSummary(wsDir, preSum);

      // 制造元仓库落后远端 1 提交
      commitToBare(sandbox, metaBare, 'main', { 'docs/note.md': 'remote update\n' }, 'remote meta update');

      // 首次 pull：3 个有权克隆、2 个无权跳过留空壳且保留共享 summary、1 个轻量仅刷元信息不克隆
      const pullRes = runCli(wsDir, ['pull']);
      assert.equal(pullRes.code, 0);
      assert.match(pullRes.stderr, /元仓提醒.*落后远端/);
      assert.ok(fs.existsSync(path.join(wsDir, 'core', 'svc-1', '.git')));
      assert.ok(fs.existsSync(path.join(wsDir, 'core', 'svc-2', '.git')));
      assert.ok(fs.existsSync(path.join(wsDir, 'edge', 'svc-3', '.git')));
      assert.equal(fs.existsSync(path.join(wsDir, 'svc-light', '.git')), false);
      assert.equal(fs.existsSync(path.join(wsDir, 'forbidden-1', '.git')), false);
      assert.equal(fs.existsSync(path.join(wsDir, 'forbidden-2', '.git')), false);

      // 关键不变量：本机 no_access 仅记于 .bulk/.local/state.yaml，绝不覆写共享 summary.yaml
      const afterSum = loadSummary(wsDir);
      assert.equal(afterSum.entities['forbidden-1']?.current_version, '3.0.0');
      assert.equal(afterSum.entities['forbidden-1']?.one_liner, 'CI 已同步的机密服务摘要');
      const localSt = loadLocalState(wsDir);
      assert.equal(localSt.entities['forbidden-1']?.access, 'no_access');

      // 制造脏工作区、非目标分支、分叉冲突后再次 pull => 全部安全跳过保留现场
      const svc1Dir = path.join(wsDir, 'core', 'svc-1');
      const svc2Dir = path.join(wsDir, 'core', 'svc-2');
      const svc3Dir = path.join(wsDir, 'edge', 'svc-3');
      fs.writeFileSync(path.join(svc1Dir, 'uncommitted.txt'), 'keep me');
      gitExec(['checkout', '-b', 'feat/other'], svc2Dir);
      // svc-3 制造分叉
      commitToBare(sandbox, r3, 'main', { 'remote.txt': 'remote' }, 'remote commit');
      fs.writeFileSync(path.join(svc3Dir, 'local.txt'), 'local');
      gitExec(['add', '-A'], svc3Dir);
      gitExec(['commit', '-m', 'local diverge'], svc3Dir);

      const pull2 = runCli(wsDir, ['pull']);
      assert.equal(pull2.code, 0);
      assert.match(pull2.stdout, /svc-1.*skipped_dirty/);
      assert.match(pull2.stdout, /svc-2.*skipped_wrong_branch/);
      assert.match(pull2.stdout, /svc-3.*skipped_conflict/);
      assert.equal(fs.readFileSync(path.join(svc1Dir, 'uncommitted.txt'), 'utf8'), 'keep me');

      // --materialize 将轻量实体转为完整本地仓
      const matRes = runCli(wsDir, ['pull', '--entity', 'svc-light', '--materialize']);
      assert.equal(matRes.code, 0);
      assert.ok(fs.existsSync(path.join(wsDir, 'svc-light', '.git')));
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('push 两步预检含校验状态列、非交互安全退出、校验失败默认跳过与保护分支保护', () => {
    const sandbox = createTestSandbox('push-safe');
    try {
      const rOk = createBareRepo(sandbox, 'svc-ok', { 'CHANGELOG.md': makeChangelogMd() });
      const rBad = createBareRepo(sandbox, 'svc-invalid', { 'CHANGELOG.md': makeChangelogMd() });
      const rPr = createBareRepo(sandbox, 'svc-pr', {
        'CHANGELOG.md': makeChangelogMd(),
        'AGENTS.md': '<!-- dw-workflow:start -->\n(collaboration="team" merge-gate="pr")\n<!-- dw-workflow:end -->\n',
      });
      const rHook = createBareRepo(sandbox, 'svc-hook-prot', { 'CHANGELOG.md': makeChangelogMd() });
      const rBehind = createBareRepo(sandbox, 'svc-behind', { 'CHANGELOG.md': makeChangelogMd() });

      // 给 svc-hook-prot 安装远端 pre-receive 拒绝钩子模拟服务端保护分支
      const hookPath = path.join(rHook, 'hooks', 'pre-receive');
      fs.writeFileSync(hookPath, '#!/bin/sh\necho "remote: protected branch hook declined" >&2\nexit 1\n', { mode: 0o755 });

      const { wsDir } = createWorkspace(sandbox);
      for (const u of [rOk, rBad, rPr, rHook, rBehind]) {
        assert.equal(runCli(wsDir, ['add', u, '--real']).code, 0);
      }
      assert.equal(runCli(wsDir, ['pull']).code, 0);

      // 给正常实体写合法定位卡；故意让 svc-invalid 定位卡超 5000 字符导致校验失败
      for (const id of ['svc-ok', 'svc-pr', 'svc-hook-prot', 'svc-behind']) {
        writeValidProfile(wsDir, id, `${id} 定位`);
      }
      writeValidProfile(wsDir, 'svc-invalid', '超长定位卡', 'X'.repeat(5100));

      // 为全部 5 个仓库制造本地待推提交
      for (const id of ['svc-ok', 'svc-invalid', 'svc-pr', 'svc-hook-prot', 'svc-behind']) {
        const d = path.join(wsDir, id);
        fs.writeFileSync(path.join(d, 'change.txt'), `new-${id}\n`);
        gitExec(['add', '-A'], d);
        gitExec(['commit', '-m', `feat ${id}`], d);
      }
      // 给 svc-behind 远端追加 1 个新提交（远端领先）
      commitToBare(sandbox, rBehind, 'main', { 'upstream.txt': 'ahead' }, 'remote ahead');

      // 1) 非交互不传 --yes => 仅打印含「本地校验状态」列的预检清单并安全退出 0，零推送
      const dryRes = runCli(wsDir, ['push']);
      assert.equal(dryRes.code, 0);
      assert.match(dryRes.stdout, /本地校验状态/);
      assert.match(dryRes.stdout, /非交互终端未传 --yes/);
      assert.match(dryRes.stdout, /svc-invalid.*失败.*标红跳过/);
      assert.match(dryRes.stdout, /svc-pr.*merge-gate="pr"/);
      assert.match(dryRes.stdout, /svc-behind.*远端领先/);
      // 确认 svc-ok 尚未被推送
      assert.equal(gitExec(['rev-list', '--count', 'main'], rOk).trim(), '1');

      // 2) 传 --yes（不传 --force-invalid）=> 仅 svc-ok 推送成功，svc-invalid 仍跳过，svc-hook-prot 遭远端保护拒收跳过
      const pushRes = runCli(wsDir, ['push', '--yes']);
      assert.equal(pushRes.code, 0);
      assert.match(pushRes.stdout, /svc-ok.*pushed/);
      assert.match(pushRes.stdout, /svc-invalid.*skipped/);
      assert.match(pushRes.stdout, /svc-hook-prot.*skipped_protected_rejected/);
      assert.equal(gitExec(['rev-list', '--count', 'main'], rOk).trim(), '2');
      assert.equal(gitExec(['rev-list', '--count', 'main'], rBad).trim(), '1');

      // 3) 显式传 --yes --force-invalid => svc-invalid 放行推送
      const forceRes = runCli(wsDir, ['push', '--entity', 'svc-invalid', '--yes', '--force-invalid']);
      assert.equal(forceRes.code, 0);
      assert.match(forceRes.stdout, /svc-invalid.*pushed/);
      assert.equal(gitExec(['rev-list', '--count', 'main'], rBad).trim(), '2');

      // 4) 验证 refresh 写入真实 validation_status（svc-invalid 定位卡超 5K => summary=fail & STATUS.md 含「校验失败」）
      assert.equal(runCli(wsDir, ['refresh']).code, 0);
      const sumAfterRefresh = loadSummary(wsDir);
      assert.equal(sumAfterRefresh.entities['svc-invalid']?.validation_status, 'fail');
      assert.equal(sumAfterRefresh.entities['svc-ok']?.validation_status, 'ok');
      const statusMd = fs.readFileSync(path.join(wsDir, '.bulk', 'STATUS.md'), 'utf8');
      assert.match(statusMd, /`svc-invalid`.*校验失败/);

      // 5) 验证非法 --timeout 校验拦截
      assert.equal(runCli(wsDir, ['pull', '--timeout', '0']).code, 1);
      assert.equal(runCli(wsDir, ['pull', '--timeout', 'abc']).code, 1);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('交互式 push 确认流（confirmFn 返回 true）仅打印一次预检并输出推送结果表', async () => {
    const sandbox = createTestSandbox('push-interactive');
    try {
      const r1 = createBareRepo(sandbox, 'svc-int', { 'CHANGELOG.md': makeChangelogMd() });
      const { wsDir } = createWorkspace(sandbox);
      assert.equal(runCli(wsDir, ['add', r1, '--real']).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);
      writeValidProfile(wsDir, 'svc-int', '交互推送测试服务');

      const repoDir = path.join(wsDir, 'svc-int');
      fs.writeFileSync(path.join(repoDir, 'a.txt'), 'hello\n');
      gitExec(['add', '-A'], repoDir);
      gitExec(['commit', '-m', 'interactive push commit'], repoDir);

      let precheckPrintCount = 0;
      const res = await pushWorkspace(wsDir, {
        yes: false,
        isTTY: true,
        onPrecheckPrint: () => {
          precheckPrintCount++;
        },
        confirmFn: async () => true,
      });

      assert.equal(res.ok, true);
      assert.equal(res.dryRunNonInteractive, false);
      assert.equal(res.cancelled, false);
      assert.equal(res.precheckPrinted, true);
      assert.equal(precheckPrintCount, 1);
      assert.equal(res.results.length, 1);
      assert.equal(res.results[0].action, 'pushed');

      const table = formatPushResultsTable(res.results);
      assert.match(table, /\| svc-int \| 通过 \| pushed \|/);
      assert.equal(gitExec(['rev-list', '--count', 'main'], r1).trim(), '2');
    } finally {
      cleanupDir(sandbox);
    }
  });
});

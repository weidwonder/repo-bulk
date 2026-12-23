import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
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

describe('纯程序化校验器、架构漂移与上下游门控', () => {
  it('校验定位卡 5K、.gitignore 误忽略、构建清单漂移、轻量空壳格式校验、transitional 不降级循环/凭据与架构漂移(--strict)', () => {
    const sandbox = createTestSandbox('validate-core');
    try {
      const bareC = createBareRepo(sandbox, 'svc-c', { 'CHANGELOG.md': makeChangelogMd() });
      const bareA = createBareRepo(sandbox, 'svc-a', {
        '.gitignore': '/engineering-context/\n',
        'package.json': JSON.stringify({ dependencies: { 'svc-c': '^1.5.0' } }),
        'CHANGELOG.md': makeChangelogMd(),
      });
      const tmp = path.join(sandbox, 'force-a');
      gitExec(['clone', bareA, tmp], sandbox);
      fs.mkdirSync(path.join(tmp, 'engineering-context', 'dependencies'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'engineering-context', 'dependencies', 'svc-c.md'),
        makeDepMd({ upstream: 'svc-c', version: '1.0.0', scope: '作用域内', gitUrl: bareC, allowedRange: '^1.0.0' }),
      );
      gitExec(['add', '-f', 'engineering-context/dependencies/svc-c.md'], tmp);
      gitExec(['commit', '-m', 'force add deps'], tmp);
      gitExec(['push', 'origin', 'main'], tmp);
      fs.rmSync(tmp, { recursive: true, force: true });

      const { wsDir } = createWorkspace(sandbox, { allowlist: [path.join(sandbox, 'remotes')] });
      assert.equal(runCli(wsDir, ['add', bareA, '--real']).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);
      writeValidProfile(wsDir, 'svc-c', '上游服务 C');
      writeValidProfile(wsDir, 'svc-a', '下游服务 A', 'Z'.repeat(5050));

      const v1 = runCli(wsDir, ['validate']);
      assert.equal(v1.code, 1);
      assert.match(v1.stderr, /profile-size.*> 5000/);
      assert.match(v1.stderr, /gitignore-ignored-deps/);
      assert.match(v1.stderr, /manifest-version-drift.*1\.5\.0.*1\.0\.0/);
      assert.match(v1.stderr, /architecture-drift-undeclared.*svc-a -> svc-c/);

      writeValidProfile(wsDir, 'svc-a', '下游服务 A');
      const vWarn = runCli(wsDir, ['validate']);
      assert.equal(vWarn.code, 0);
      assert.match(vWarn.stderr, /architecture-drift-undeclared/);

      const vStrict = runCli(wsDir, ['validate', '--strict']);
      assert.equal(vStrict.code, 1);

      const draft = runCli(wsDir, ['export-deps-draft']);
      assert.equal(draft.code, 0);
      assert.match(draft.stdout, /\| svc-a \| svc-c \| `\^1\.0\.0` \|/);

      fs.writeFileSync(path.join(wsDir, 'docs', 'ARCHITECTURE.md'), `# 架构\n\n${draft.stdout}\n`);
      assert.equal(runCli(wsDir, ['validate', '--strict']).code, 0);

      fs.writeFileSync(path.join(wsDir, 'docs', 'ARCHITECTURE.md'), '# 架构\n\n暂无表格\n');
      assert.equal(runCli(wsDir, ['validate']).code, 0);
      assert.equal(runCli(wsDir, ['validate', '--strict']).code, 1);

      // 轻量空壳含非法允许版本范围，无需克隆即可被 validate 捕获
      const bareBadRange = createBareRepo(sandbox, 'light-bad', {
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/ext.md': makeDepMd({
          upstream: 'ext',
          version: '1.0.0',
          scope: '外部',
          allowedRange: 'bad-range!!!',
        }),
      });
      assert.equal(runCli(wsDir, ['add', bareBadRange, '--light']).code, 0);
      writeValidProfile(wsDir, 'light-bad', '轻量坏范围测试');
      const vLightBad = runCli(wsDir, ['validate', '--entity', 'light-bad']);
      assert.equal(vLightBad.code, 1);
      assert.match(vLightBad.stderr, /允许版本范围.*不合法/);

      // transitional 降级缺文档，但永不降级凭据泄露与循环依赖
      const bareTrans = createBareRepo(sandbox, 'legacy-repo', {
        'engineering-context/dependencies/cred.md': makeDepMd({
          upstream: 'cred',
          scope: '作用域内',
          gitUrl: 'https://user:pass@github.com/org/cred.git',
        }),
      });
      assert.equal(runCli(wsDir, ['add', bareTrans, '--transitional', '--no-cascade', '--real']).code, 0);
      assert.equal(runCli(wsDir, ['pull', '--entity', 'legacy-repo']).code, 0);
      const vTrans = runCli(wsDir, ['validate', '--entity', 'legacy-repo']);
      assert.equal(vTrans.code, 1);
      assert.match(vTrans.stderr, /\[告警·过渡降级\]\[legacy-repo\]\[changelog-missing\]/);
      assert.match(vTrans.stderr, /\[阻断\]\[legacy-repo\]\[dep-credentials\]/);

      // transitional 实体构成循环依赖时永不降级（依然退出 1）
      const bareCyc1 = createBareRepo(sandbox, 't-cyc-1', { 'CHANGELOG.md': makeChangelogMd() });
      const bareCyc2 = createBareRepo(sandbox, 't-cyc-2', {
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/t-cyc-1.md': makeDepMd({ upstream: 't-cyc-1', scope: '作用域内', gitUrl: bareCyc1 }),
      });
      const pushCyc = path.join(sandbox, 'push-tcyc');
      gitExec(['clone', bareCyc1, pushCyc], sandbox);
      fs.mkdirSync(path.join(pushCyc, 'engineering-context', 'dependencies'), { recursive: true });
      fs.writeFileSync(
        path.join(pushCyc, 'engineering-context', 'dependencies', 't-cyc-2.md'),
        makeDepMd({ upstream: 't-cyc-2', scope: '作用域内', gitUrl: bareCyc2 }),
      );
      gitExec(['add', '-A'], pushCyc);
      gitExec(['commit', '-m', 'cycle'], pushCyc);
      gitExec(['push', 'origin', 'main'], pushCyc);
      fs.rmSync(pushCyc, { recursive: true, force: true });

      assert.equal(runCli(wsDir, ['add', bareCyc1, '--transitional', '--no-cascade']).code, 0);
      assert.equal(runCli(wsDir, ['add', bareCyc2, '--transitional', '--no-cascade']).code, 0);
      writeValidProfile(wsDir, 't-cyc-1', '过渡循环 1');
      writeValidProfile(wsDir, 't-cyc-2', '过渡循环 2');
      assert.equal(runCli(wsDir, ['refresh']).code, 0);
      const vCyc = runCli(wsDir, ['validate', '--entity', 't-cyc-1']);
      assert.equal(vCyc.code, 1);
      assert.match(vCyc.stderr, /\[阻断\].*\[cyclic-dependency\]/);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('--check-merge 防绕过（旧未发布不放行、改历史节不放行、新增未发布与 merge-gate="pr" 发版提交通过）与 --check-release', () => {
    const sandbox = createTestSandbox('merge-release');
    try {
      const { wsDir } = createWorkspace(sandbox);
      const repoDir = path.join(sandbox, 'child-repo');
      fs.mkdirSync(repoDir, { recursive: true });
      gitExec(['init', '--initial-branch=main'], repoDir);
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          unreleased: { 新增: ['先前提交已写的旧条目'] },
          releases: [{ heading: '1.0.0 — 2026-11-01', items: { 新增: ['历史已发布功能'] } }],
        }),
      );
      gitExec(['add', '-A'], repoDir);
      gitExec(['commit', '-m', 'init with existing unreleased'], repoDir);

      // 回归测试 1：已有 ## 未发布 旧条目，但本次仅提交业务代码未改 CHANGELOG => 必须阻断（exit 1）！
      fs.writeFileSync(path.join(repoDir, 'index.js'), 'export const x = 1;\n');
      gitExec(['add', '-A'], repoDir);
      gitExec(['commit', '-m', 'code without changelog'], repoDir);
      const noClEdit = runCli(wsDir, ['validate', '--check-merge', repoDir]);
      assert.equal(noClEdit.code, 1);
      assert.match(noClEdit.stderr, /未在 CHANGELOG\.md 的「## 未发布」下新增/);

      // 回归测试 2：只编辑历史已发版节 ## 1.0.0 — 2026-11-01 而不改 ## 未发布 => 必须阻断（exit 1）！
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          unreleased: { 新增: ['先前提交已写的旧条目'] },
          releases: [{ heading: '1.0.0 — 2026-11-01', items: { 新增: ['历史已发布功能', '企图绕过门控的历史行'] } }],
        }),
      );
      const histEdit = runCli(wsDir, ['validate', '--check-merge', repoDir]);
      assert.equal(histEdit.code, 1);
      assert.match(histEdit.stderr, /未在 CHANGELOG\.md 的「## 未发布」下新增/);

      // 回归测试 3：## 未发布 不兼容缺三项 => 阻断
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          unreleased: { 新增: ['先前提交已写的旧条目'], 不兼容: ['`foo` 改了'] },
          releases: [{ heading: '1.0.0 — 2026-11-01', items: { 新增: ['历史已发布功能'] } }],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir]).code, 1);

      // 回归测试 4：真正向 ## 未发布 新增合规条目 => 通过
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          unreleased: {
            新增: ['先前提交已写的旧条目'],
            不兼容: ['`foo` —— 旧：foo(a)；新：foo({ a })；迁移：改为对象参数'],
          },
          releases: [{ heading: '1.0.0 — 2026-11-01', items: { 新增: ['历史已发布功能'] } }],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir]).code, 0);

      // 回归测试 5：merge-gate="pr" 发版提交（把 ## 未发布 结算入新发版节 ## 2.0.0 — 2026-12-22，顶部 ## 未发布 为空）=> 通过
      gitExec(['add', '-A'], repoDir);
      gitExec(['commit', '-m', 'feat'], repoDir);
      fs.writeFileSync(
        path.join(repoDir, 'AGENTS.md'),
        '<!-- dw-workflow:start -->\n(merge-gate="pr")\n<!-- dw-workflow:end -->\n',
      );
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [
            {
              heading: '2.0.0 — 2026-12-22',
              items: { 不兼容: ['`foo` —— 旧：a；新：b；迁移：c'] },
            },
            {
              heading: '1.0.0 — 2026-11-01',
              items: { 新增: ['历史已发布功能'] },
            },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir]).code, 0);

      // 发版门测试：首次发版 0.1.0 含不兼容不强制 1.0.0；0.x 升次版本；1.x+ 升主版本；历史旧格式豁免
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [{ heading: '0.1.0 — 2026-12-22', items: { 不兼容: ['`foo` —— 旧：a；新：b；迁移：c'] } }],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir]).code, 0);

      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [
            { heading: '0.1.1 — 2026-12-23', items: { 不兼容: ['`bar` —— 旧：a；新：b；迁移：c'] } },
            { heading: '0.1.0 — 2026-12-22', items: { 新增: ['init'] } },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir]).code, 1);

      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [
            { heading: '0.2.0 — 2026-12-23', items: { 不兼容: ['`bar` —— 旧：a；新：b；迁移：c'] } },
            { heading: '0.1.0 — 2026-12-22', items: { 新增: ['init'] } },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir]).code, 0);

      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [
            { heading: '1.3.0 — 2026-12-24', items: { 不兼容: ['`baz` —— 旧：a；新：b；迁移：c'] } },
            { heading: '1.2.0 — 2026-12-22', items: { 新增: ['old'] } },
            { heading: 'v0.1-legacy', items: { 新增: ['ancient'] } },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir]).code, 1);

      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [
            { heading: '2.0.0 — 2026-12-24', items: { 不兼容: ['`baz` —— 旧：a；新：b；迁移：c'] } },
            { heading: '1.2.0 — 2026-12-22', items: { 新增: ['old'] } },
            { heading: 'v0.1-legacy', items: { 新增: ['ancient'] } },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir]).code, 0);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('--check-upgrade 五步侦测（含非法 --target 拦截、--workspace 相对路径、未发布预演、.bulk 回退、无 repo_bulk 降级与交集空兜底）与 --upstream-impact', () => {
    const sandbox = createTestSandbox('upgrade-impact');
    try {
      const bareUp = createBareRepo(sandbox, 'up-sdk', {
        'CHANGELOG.md': makeChangelogMd({
          unreleased: {
            不兼容: ['`createOrder` —— 旧：currency 可省；新：currency 必填；迁移：显式传 CNY'],
          },
          releases: [
            {
              heading: '2.0.0 — 2026-12-22',
              items: {
                不兼容: ['`payOrder` —— 旧：元为单位；新：分为单位；迁移：乘以 100'],
              },
            },
            {
              heading: '1.0.0 — 2026-11-01',
              items: { 新增: ['init'] },
            },
          ],
        }),
      });
      const bareDown = createBareRepo(sandbox, 'down-app', {
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/up-sdk.md': makeDepMd({
          upstream: 'up-sdk',
          version: '1.0.0',
          scope: '作用域内',
          gitUrl: bareUp,
          allowedRange: '^1.0.0',
          usages: [
            { name: 'payOrder', site: 'src/pay.ts:88', notes: '无' },
            { name: 'createOrder', site: 'src/order.ts:12', notes: '无' },
          ],
        }),
      });

      const { wsDir } = createWorkspace(sandbox, { allowlist: [path.join(sandbox, 'remotes')] });
      assert.equal(runCli(wsDir, ['add', bareUp, '--light']).code, 0);
      assert.equal(runCli(wsDir, ['add', bareDown, '--real']).code, 0);
      assert.equal(runCli(wsDir, ['pull', '--entity', 'down-app']).code, 0);

      // 非法 --target 拒绝退出 1
      const badTarget = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', 'bad-ver']);
      assert.equal(badTarget.code, 1);
      assert.match(badTarget.stderr, /目标版本号不合法/);

      // 上游 Spec 门反查下游（顺测 --workspace 相对路径解析）
      const imp = runCli(wsDir, ['validate', '--workspace', './workspace', '--upstream-impact', 'up-sdk'], { cwd: sandbox });
      assert.equal(imp.code, 0);
      assert.match(imp.stdout, /down-app.*1\.0\.0.*\^1\.0\.0.*payOrder, createOrder/);

      const same = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '1.0.0']);
      assert.equal(same.code, 0);
      assert.match(same.stdout, /无需升级检查/);

      const block = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '2.0.0']);
      assert.equal(block.code, 1);
      assert.match(block.stdout, /数据来源：bulk_summary/);
      assert.match(block.stdout, /src\/pay\.ts:88/);
      assert.match(block.stderr, /升级阻断/);

      const preview = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '未发布']);
      assert.equal(preview.code, 0);
      assert.match(preview.stdout, /src\/order\.ts:12/);
      assert.match(preview.stderr, /预演提醒/);

      const downDepFile = path.join(wsDir, 'down-app', 'engineering-context', 'dependencies', 'up-sdk.md');
      fs.writeFileSync(
        downDepFile,
        makeDepMd({
          upstream: 'up-sdk',
          version: '1.0.0',
          scope: '作用域内',
          gitUrl: bareUp,
          allowedRange: '>=1.0.0 <=2.0.0',
          usages: [{ name: 'payOrder', site: 'src/pay.ts:88', notes: '无' }],
        }),
      );
      const inRange = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '2.0.0']);
      assert.equal(inRange.code, 0);
      assert.match(inRange.stderr, /范围内不兼容提醒.*不阻断 CI/);

      fs.writeFileSync(
        downDepFile,
        makeDepMd({
          upstream: 'up-sdk',
          version: '1.0.0',
          scope: '作用域内',
          gitUrl: bareUp,
          allowedRange: '>=1.0.0 <=2.0.0',
          usages: [{ name: 'pay_order_alias', site: 'src/pay.ts:88', notes: '无' }],
        }),
      );
      const fallback = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '2.0.0']);
      assert.equal(fallback.code, 0);
      assert.match(fallback.stderr, /兜底人工核对/);

      const soloDir = path.join(sandbox, 'solo-app');
      fs.mkdirSync(path.join(soloDir, 'engineering-context', 'dependencies'), { recursive: true });
      fs.writeFileSync(
        path.join(soloDir, 'engineering-context', 'dependencies', 'up-sdk.md'),
        makeDepMd({ upstream: 'up-sdk', version: '1.0.0', scope: '外部' }),
      );
      const degraded = runCli(wsDir, ['validate', '--check-upgrade', soloDir, '--upstream', 'up-sdk', '--target', '2.0.0'], {
        cwd: soloDir,
      });
      assert.equal(degraded.code, 0);
      assert.match(degraded.stderr, /优雅降级/);

      const impDegraded = runCli(wsDir, ['validate', '--upstream-impact', 'up-sdk'], { cwd: soloDir });
      assert.equal(impDegraded.code, 0);
      assert.match(impDegraded.stdout, /优雅降级/);
    } finally {
      cleanupDir(sandbox);
    }
  });
});

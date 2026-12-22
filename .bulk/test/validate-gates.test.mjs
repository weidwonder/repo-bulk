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
  it('校验定位卡 5K、.gitignore 误忽略、构建清单漂移、transitional 降级红线与架构漂移(--strict)', () => {
    const sandbox = createTestSandbox('validate-core');
    try {
      const bareC = createBareRepo(sandbox, 'svc-c', { 'CHANGELOG.md': makeChangelogMd() });
      const bareA = createBareRepo(sandbox, 'svc-a', {
        '.gitignore': '/engineering-context/\n',
        'package.json': JSON.stringify({ dependencies: { 'svc-c': '^1.5.0' } }),
        'CHANGELOG.md': makeChangelogMd(),
        'engineering-context/dependencies/svc-c.md': makeDepMd({
          upstream: 'svc-c',
          version: '1.0.0',
          scope: '作用域内',
          gitUrl: bareC,
          allowedRange: '^1.0.0',
        }),
      });
      // 用 -f 确保测试夹具把被 gitignore 忽略的文件也推进去以便本地检出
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
      assert.equal(runCli(wsDir, ['add', bareA]).code, 0);
      assert.equal(runCli(wsDir, ['pull']).code, 0);
      writeValidProfile(wsDir, 'svc-c', '上游服务 C');
      writeValidProfile(wsDir, 'svc-a', '下游服务 A', 'Z'.repeat(5050));

      // 默认校验：svc-a 定位卡 > 5K 阻断，同时检出 .gitignore 误忽略、package.json 版本漂移、架构漂移告警
      const v1 = runCli(wsDir, ['validate'], { expectFail: true });
      assert.equal(v1.code, 1);
      assert.match(v1.stderr, /profile-size.*> 5000/);
      assert.match(v1.stderr, /gitignore-ignored-deps/);
      assert.match(v1.stderr, /manifest-version-drift.*1\.5\.0.*1\.0\.0/);
      assert.match(v1.stderr, /architecture-drift-undeclared.*svc-a -> svc-c/);

      // 修好定位卡后：默认校验仅架构漂移告警 => 退出 0；加 --strict => 架构漂移升级阻断（退出 1）
      writeValidProfile(wsDir, 'svc-a', '下游服务 A');
      const vWarn = runCli(wsDir, ['validate']);
      assert.equal(vWarn.code, 0);
      assert.match(vWarn.stderr, /architecture-drift-undeclared/);

      const vStrict = runCli(wsDir, ['validate', '--strict'], { expectFail: true });
      assert.equal(vStrict.code, 1);

      // export-deps-draft 导出标准表
      const draft = runCli(wsDir, ['export-deps-draft']);
      assert.equal(draft.code, 0);
      assert.match(draft.stdout, /\| svc-a \| svc-c \| `\^1\.0\.0` \|/);

      // 贴入 docs/ARCHITECTURE.md 后 --strict 转绿
      fs.writeFileSync(path.join(wsDir, 'docs', 'ARCHITECTURE.md'), `# 架构\n\n${draft.stdout}\n`);
      assert.equal(runCli(wsDir, ['validate', '--strict']).code, 0);

      // 缺少预期依赖表：默认提示跳过（0），--strict 报错（1）
      fs.writeFileSync(path.join(wsDir, 'docs', 'ARCHITECTURE.md'), '# 架构\n\n暂无表格\n');
      assert.equal(runCli(wsDir, ['validate']).code, 0);
      assert.equal(runCli(wsDir, ['validate', '--strict'], { expectFail: true }).code, 1);

      // transitional 降级非安全项，但永不降级凭据泄露与循环依赖
      const bareTrans = createBareRepo(sandbox, 'legacy-repo', {
        'engineering-context/dependencies/cred.md': makeDepMd({
          upstream: 'cred',
          scope: '作用域内',
          gitUrl: 'https://user:pass@github.com/org/cred.git',
        }),
      });
      assert.equal(runCli(wsDir, ['add', bareTrans, '--transitional', '--no-cascade']).code, 0);
      assert.equal(runCli(wsDir, ['pull', '--entity', 'legacy-repo']).code, 0);
      const vTrans = runCli(wsDir, ['validate', '--entity', 'legacy-repo'], { expectFail: true });
      assert.equal(vTrans.code, 1);
      assert.match(vTrans.stderr, /\[告警·过渡降级\]\[legacy-repo\]\[changelog-missing\]/);
      assert.match(vTrans.stderr, /\[阻断\]\[legacy-repo\]\[dep-credentials\]/);
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('--check-merge 校验 ## 未发布（含 merge-gate="pr" 发版提交）与 --check-release（含 0.x 与历史豁免）', () => {
    const sandbox = createTestSandbox('merge-release');
    try {
      const { wsDir } = createWorkspace(sandbox);
      const repoDir = path.join(sandbox, 'child-repo');
      fs.mkdirSync(repoDir, { recursive: true });
      gitExec(['init', '--initial-branch=main'], repoDir);
      fs.writeFileSync(path.join(repoDir, 'CHANGELOG.md'), makeChangelogMd());
      gitExec(['add', '-A'], repoDir);
      gitExec(['commit', '-m', 'init'], repoDir);

      // 1) 未新增条目 => --check-merge 阻断
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir], { expectFail: true }).code, 1);

      // 2) 不兼容缺三项 => 阻断
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({ unreleased: { 不兼容: ['`foo` 改了'] } }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir], { expectFail: true }).code, 1);

      // 3) 合法 ## 未发布 条目 => 通过
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          unreleased: {
            不兼容: ['`foo` —— 旧：foo(a)；新：foo({ a })；迁移：改为对象参数'],
          },
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir]).code, 0);

      // 4) merge-gate="pr" 发版提交（## 未发布 结算入 ## 0.1.0 — 2026-12-22，顶部 ## 未发布 为空）=> 通过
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
              heading: '0.1.0 — 2026-12-22',
              items: { 不兼容: ['`foo` —— 旧：a；新：b；迁移：c'] },
            },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-merge', repoDir]).code, 0);
      // 首次发版 0.1.0 含不兼容 => 不强制 1.0.0，--check-release 通过
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir]).code, 0);

      // 5) 0.x 含不兼容：0.1.0 -> 0.1.1 阻断；0.1.0 -> 0.2.0 通过（不强制 1.0.0）
      fs.writeFileSync(
        path.join(repoDir, 'CHANGELOG.md'),
        makeChangelogMd({
          releases: [
            { heading: '0.1.1 — 2026-12-23', items: { 不兼容: ['`bar` —— 旧：a；新：b；迁移：c'] } },
            { heading: '0.1.0 — 2026-12-22', items: { 新增: ['init'] } },
          ],
        }),
      );
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir], { expectFail: true }).code, 1);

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

      // 6) 1.x+ 含不兼容：1.2.0 -> 1.3.0 阻断；1.2.0 -> 2.0.0 通过；历史旧格式节豁免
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
      assert.equal(runCli(wsDir, ['validate', '--check-release', repoDir], { expectFail: true }).code, 1);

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

  it('--check-upgrade 五步侦测（含未发布预演、.bulk 回退、无 repo_bulk 降级、范围内不阻断 CI、交集空兜底）与 --upstream-impact', () => {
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
      // 上游采用 --light 轻量模式（本地无源码，验证回退读 .bulk/summary.yaml！）
      assert.equal(runCli(wsDir, ['add', bareUp, '--light']).code, 0);
      assert.equal(runCli(wsDir, ['add', bareDown]).code, 0);
      assert.equal(runCli(wsDir, ['pull', '--entity', 'down-app']).code, 0);

      // 1) 上游 Spec 门反查下游
      const imp = runCli(wsDir, ['validate', '--upstream-impact', 'up-sdk']);
      assert.equal(imp.code, 0);
      assert.match(imp.stdout, /down-app.*1\.0\.0.*\^1\.0\.0.*payOrder, createOrder/);

      // 2) 未升级（target 1.0.0 === locked 1.0.0）零骚扰
      const same = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '1.0.0']);
      assert.equal(same.code, 0);
      assert.match(same.stdout, /无需升级检查/);

      // 3) 超允许范围 + 含不兼容（1.0.0 -> 2.0.0，范围 ^1.0.0）=> 阻断（exit 1），回退 bulk_summary 并输出调用点
      const block = runCli(
        wsDir,
        ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '2.0.0'],
        { expectFail: true },
      );
      assert.equal(block.code, 1);
      assert.match(block.stdout, /数据来源：bulk_summary/);
      assert.match(block.stdout, /src\/pay\.ts:88/);
      assert.match(block.stderr, /升级阻断/);

      // 4) 主动预演 --target 未发布 => 命中 createOrder 并提示迁移，退出 0
      const preview = runCli(wsDir, ['validate', '--check-upgrade', 'down-app', '--upstream', 'up-sdk', '--target', '未发布']);
      assert.equal(preview.code, 0);
      assert.match(preview.stdout, /src\/order\.ts:12/);
      assert.match(preview.stderr, /预演提醒/);

      // 5) 合法升级已放宽允许范围（>=1.0.0 <=2.0.0）=> 范围内含不兼容告警不阻断 CI（exit 0）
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

      // 6) 接口名写法不一致（精确交集为空但区间有不兼容）=> 触发兜底人工核对告警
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

      // 7) 独立单仓无 repo_bulk 环境运行 => 优雅降级退出 0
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

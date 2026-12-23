import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  assertSafeGitArg,
  classifyGitError,
  hasCredentialsInUrl,
  normalizeGitUrl,
  sanitizeBranchForId,
} from '../cli/lib/git.mjs';
import { matchesCascadeAllowlist } from '../cli/lib/sync.mjs';
import {
  parseAgentsMergeGate,
  parseBuildManifests,
  parseChangelog,
  parseDependencyFile,
  parseExpectedDepsTable,
  parseProfileCard,
} from '../cli/lib/parsers.mjs';
import {
  compareSemver,
  defaultRangeFor,
  isValidRange,
  parseSemver,
  satisfiesRange,
  validateReleaseBump,
} from '../cli/lib/semver.mjs';
import {
  isPathSameOrInside,
  readSymlinkTarget,
  stripWinLongPathPrefix,
} from '../cli/lib/store.mjs';
import { parseYaml, stringifyYaml } from '../cli/lib/yaml.mjs';
import { cleanupDir, createTestSandbox, makeChangelogMd, makeDepMd } from './helpers.mjs';

describe('URL 凭据拦截、标准化与分支规范化', () => {
  it('拒绝含明文账号/密码/Token 的地址，放行标准 HTTPS/SSH', () => {
    assert.equal(hasCredentialsInUrl('https://user:pass@github.com/org/repo.git'), true);
    assert.equal(hasCredentialsInUrl('https://ghp_secret123@github.com/org/repo.git'), true);
    assert.equal(hasCredentialsInUrl('http://oauth2:tok@gitlab.com/org/repo.git'), true);
    assert.equal(hasCredentialsInUrl('ssh://git:secret@github.com/org/repo.git'), true);
    assert.equal(hasCredentialsInUrl('git:pass@github.com:org/repo.git'), true);
    assert.equal(hasCredentialsInUrl('https://github.com/org/repo.git?token=abc'), true);
    assert.equal(hasCredentialsInUrl('https://tok@bad host/org/repo.git'), true);

    assert.equal(hasCredentialsInUrl('https://github.com/org/repo.git'), false);
    assert.equal(hasCredentialsInUrl('git@github.com:org/repo.git'), false);
    assert.equal(hasCredentialsInUrl('ssh://git@codeup.aliyun.com/org/repo.git'), false);
    assert.equal(hasCredentialsInUrl('/Users/dev/repos/a.git'), false);
  });

  it('assertSafeGitArg 拦截以 "-" 开头的选项注入与控制字符', () => {
    assert.throws(() => assertSafeGitArg('--upload-pack=touch /tmp/pwn', '仓库地址'), /选项注入/);
    assert.throws(() => assertSafeGitArg('-evil-branch', '目标分支'), /选项注入/);
    assert.throws(() => assertSafeGitArg('main\n--evil', '目标分支'), /控制字符/);
    assert.throws(() => assertSafeGitArg('   ', '仓库地址'), /不能为空/);
    assert.equal(assertSafeGitArg('https://github.com/org/repo.git', '仓库地址'), 'https://github.com/org/repo.git');
  });

  it('matchesCascadeAllowlist 拒绝空白名单与裸通配符 "*" / "/*"', () => {
    assert.equal(matchesCascadeAllowlist('/abs/org/repo.git', 'local:/abs/org/repo', []), false);
    assert.equal(matchesCascadeAllowlist('/abs/org/repo.git', 'local:/abs/org/repo', ['*']), false);
    assert.equal(matchesCascadeAllowlist('/abs/org/repo.git', 'local:/abs/org/repo', ['/*']), false);
    assert.equal(matchesCascadeAllowlist('https://github.com/evil/r.git', 'github.com/evil/r', ['*', '/*']), false);
    assert.equal(matchesCascadeAllowlist('https://github.com/my-org/r.git', 'github.com/my-org/r', ['github.com/my-org/*']), true);
  });

  it('消除 SSH 与 HTTPS 差异并统一分支 ID 字符', () => {
    const a = normalizeGitUrl('git@GitHub.com:Org/Repo.git');
    const b = normalizeGitUrl('https://github.com/Org/Repo');
    const c = normalizeGitUrl('ssh://git@github.com:22/Org/Repo.git');
    assert.equal(a, b);
    assert.equal(b, c);
    assert.equal(sanitizeBranchForId('release/2.0'), 'release-2.0');
    assert.equal(sanitizeBranchForId('feat/a/b_1'), 'feat-a-b_1');
  });
});

describe('严格 SemVer、默认范围、范围匹配与发版升位规则', () => {
  it('解析与比较严格 SemVer 并推导默认范围', () => {
    assert.ok(parseSemver('1.2.3'));
    assert.equal(parseSemver('v1.2.3'), null);
    assert.ok(parseSemver('v1.2.3', { allowPrefixV: true }));
    assert.equal(parseSemver('1.2'), null);
    assert.ok(compareSemver('2.0.0', '1.9.9') > 0);
    assert.ok(compareSemver('1.0.0', '1.0.0-alpha.1') > 0);

    assert.equal(defaultRangeFor('1.4.2'), '^1.0.0');
    assert.equal(defaultRangeFor('0.9.2'), '~0.9.0');
  });

  it('支持 ^ ~ >= <= || 与复合范围匹配', () => {
    assert.equal(isValidRange('^1.0.0'), true);
    assert.equal(isValidRange('>=1.0.0 <2.0.0'), true);
    assert.equal(isValidRange('~0.9.0 || ^1.0.0'), true);
    assert.equal(isValidRange('not-a-range'), false);

    assert.equal(satisfiesRange('1.5.0', '^1.0.0'), true);
    assert.equal(satisfiesRange('2.0.0', '^1.0.0'), false);
    assert.equal(satisfiesRange('0.9.5', '~0.9.0'), true);
    assert.equal(satisfiesRange('0.10.0', '~0.9.0'), false);
    assert.equal(satisfiesRange('2.0.0', '>=1.0.0 <=2.0.0'), true);
  });

  it('发版升位校验：1.x+ 升主版本、0.x 至少升次版本（不强制 1.0.0）、首次发版不强制 1.0.0', () => {
    assert.equal(validateReleaseBump(null, '0.1.0', true).ok, true);
    assert.equal(validateReleaseBump('0.9.0', '0.9.1', true).ok, false);
    assert.equal(validateReleaseBump('0.9.0', '0.10.0', true).ok, true);
    assert.equal(validateReleaseBump('1.2.0', '1.3.0', true).ok, false);
    assert.equal(validateReleaseBump('1.2.0', '2.0.0', true).ok, true);
    assert.equal(validateReleaseBump('1.2.0', '1.2.1', false).ok, true);
    assert.equal(validateReleaseBump('1.2.0', 'v2.0.0', true).ok, false);
  });
});

describe('核心文档与 4 类构建清单解析器', () => {
  it('解析依赖声明（含默认外部作用域、跨仓字段与凭据拦截）', () => {
    const dep = parseDependencyFile(
      makeDepMd({
        upstream: 'billing',
        version: '1.2.0',
        scope: '作用域内',
        gitUrl: 'https://github.com/org/billing.git',
        branch: 'release/1.x',
        allowedRange: '^1.0.0',
      }),
      'billing.md',
    );
    assert.equal(dep.errors.length, 0);
    assert.equal(dep.scope, '作用域内');
    assert.equal(dep.branch, 'release/1.x');
    assert.equal(dep.allowed_range, '^1.0.0');
    assert.equal(dep.usages.length, 1);

    const ext = parseDependencyFile(
      makeDepMd({ upstream: 'lodash', version: '4.17.21', scope: null }),
      'lodash.md',
    );
    assert.equal(ext.scope, '外部');
    assert.equal(ext.errors.length, 0);

    const cred = parseDependencyFile(
      makeDepMd({ upstream: 'x', gitUrl: 'https://tok@github.com/org/x.git' }),
      'x.md',
    );
    assert.equal(cred.has_credentials, true);
    assert.ok(cred.errors.some((e) => e.includes('凭据')));

    // 真实脱敏样本回归：带 @scope/pkg 前缀、反引号、加粗版本号及附加说明文字
    const scopedRaw = [
      '# 依赖声明：@acme/sdk',
      '',
      '- 上游与当前版本：`@acme/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明）',
      '- 确认时间：2026-12-23',
      '',
      '## 用到的部分',
      '| 接口名 | 调用点（文件:行） | 注意事项 |',
      '|---|---|---|',
      '| startClaw | src/main.ts:12 | 无 |',
      '',
    ].join('\n');
    const scoped = parseDependencyFile(scopedRaw, '@acme__sdk.md');
    assert.equal(scoped.errors.length, 0);
    assert.equal(scoped.upstream_name, '@acme/sdk');
    assert.equal(scoped.locked_version, '0.9.2');

    // 无空格紧贴形态 @scope/pkg@1.2.3
    const compactRaw = scopedRaw.replace(
      '`@acme/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明）',
      '@scope/pkg@1.2.3',
    );
    const compact = parseDependencyFile(compactRaw, '@scope__pkg.md');
    assert.equal(compact.upstream_name, '@scope/pkg');
    assert.equal(compact.locked_version, '1.2.3');

    // 加粗「未发布」及反引号双端包裹形态
    const unreleasedRaw = scopedRaw.replace(
      '`@acme/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明）',
      '`@acme/sdk` @ **未发布**（联调阶段）',
    );
    const unreleasedDep = parseDependencyFile(unreleasedRaw, '@acme__sdk.md');
    assert.equal(unreleasedDep.upstream_name, '@acme/sdk');
    assert.equal(unreleasedDep.locked_version, '未发布');

    const bothBacktickRaw = scopedRaw.replace(
      '`@acme/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明）',
      '`@acme/sdk` @ `v1.4.0-rc.1`',
    );
    const bothBacktick = parseDependencyFile(bothBacktickRaw, '@acme__sdk.md');
    assert.equal(bothBacktick.upstream_name, '@acme/sdk');
    assert.equal(bothBacktick.locked_version, '1.4.0-rc.1');

    // 带装饰符紧贴、单侧空格、加粗紧贴与整行反引号包裹
    for (const [expr, expectedVer] of [
      ['`@acme/sdk`@0.9.2', '0.9.2'],
      ['`@acme/sdk` @0.9.2', '0.9.2'],
      ['**@acme/sdk**@1.2.3', '1.2.3'],
      ['`@acme/sdk@0.9.2`', '0.9.2'],
    ]) {
      const sample = scopedRaw.replace(
        '`@acme/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明）',
        expr,
      );
      const res = parseDependencyFile(sample, '@acme__sdk.md');
      assert.equal(res.errors.length, 0, `${expr} 不应报错：${res.errors.join('; ')}`);
      assert.equal(res.upstream_name, '@acme/sdk', `${expr} 包名解析错误`);
      assert.equal(res.locked_version, expectedVer, `${expr} 版本解析错误`);
    }

    // 负例：缺少版本号且带反引号与中文说明，必须报缺少 @ 版本号且绝不能误产 "`"
    const missingVerRaw = scopedRaw.replace(
      '`@acme/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明）',
      '`@acme/sdk`（说明）',
    );
    const missingVer = parseDependencyFile(missingVerRaw, '@acme__sdk.md');
    assert.ok(missingVer.errors.some((e) => e.includes('缺少 @ 版本号')));
    assert.notEqual(missingVer.upstream_name, '`');
    assert.equal(missingVer.locked_version, '');
  });

  it('解析 CHANGELOG、预期依赖表、AGENTS merge-gate 与定位卡 5K 上限', () => {
    const cl = parseChangelog(
      makeChangelogMd({
        unreleased: {
          不兼容: ['`createOrder` —— 旧：可选；新：必填；迁移：传 currency'],
        },
        releases: [
          {
            heading: '2.0.0 — 2026-12-22',
            items: {
              不兼容: ['`pay` —— 旧：int；新：string；迁移：改传字符串'],
            },
          },
        ],
      }),
    );
    assert.equal(cl.current_version, '2.0.0');
    assert.equal(cl.has_unreleased_entries, true);
    assert.equal(cl.breaking_changes['2.0.0'][0].interface_name, 'pay');
    assert.equal(cl.breaking_changes['未发布'][0].interface_name, 'createOrder');

    const arch = parseExpectedDepsTable(
      `## 预期项目间依赖表\n\n| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |\n|---|---|---|---|\n| app | core | \`^1.0.0\` | 核心能力 |\n`,
    );
    assert.equal(arch.found, true);
    assert.equal(arch.valid_header, true);
    assert.equal(arch.rows.length, 1);
    assert.equal(arch.rows[0].downstream, 'app');

    assert.equal(
      parseAgentsMergeGate('<!-- dw-workflow:start -->\n(collaboration="team" merge-gate="pr")\n<!-- dw-workflow:end -->'),
      'pr',
    );

    const longCard = `- 一句话定位：简述\n\n${'A'.repeat(5001)}`;
    const parsedCard = parseProfileCard(longCard);
    assert.equal(parsedCard.has_one_liner, true);
    assert.equal(parsedCard.exceeds_limit, true);
  });

  it('解析 4 种本地构建清单（package.json / go.mod / pyproject.toml / pom.xml）', () => {
    const sandbox = createTestSandbox('manifests');
    try {
      fs.writeFileSync(
        path.join(sandbox, 'package.json'),
        JSON.stringify({ dependencies: { 'b-sdk': '^1.3.0' } }),
      );
      fs.writeFileSync(
        path.join(sandbox, 'go.mod'),
        `module example.com/app\r\n\r\nrequire (\r\n\tgithub.com/org/go-lib v0.8.1\r\n)\r\n`,
      );
      fs.writeFileSync(
        path.join(sandbox, 'pyproject.toml'),
        `[project]\r\ndependencies = ["py-core==2.1.0"]\r\n\r\n[tool.poetry.dependencies]\r\npoetry-lib = "^0.4.2"\r\n`,
      );
      fs.writeFileSync(
        path.join(sandbox, 'pom.xml'),
        `<project><properties><core.ver>3.1.4</core.ver></properties><dependencies><dependency><groupId>com.org</groupId><artifactId>java-core</artifactId><version>\${core.ver}</version></dependency></dependencies></project>`,
      );

      const m = parseBuildManifests(sandbox);
      assert.equal(m.get('b-sdk')?.version, '1.3.0');
      assert.equal(m.get('github.com/org/go-lib')?.version, '0.8.1');
      assert.equal(m.get('py-core')?.version, '2.1.0');
      assert.equal(m.get('poetry-lib')?.version, '0.4.2');
      assert.equal(m.get('java-core')?.version, '3.1.4');
      assert.equal(m.get('com.org:java-core')?.version, '3.1.4');
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('Windows 路径、file:///C:/ 规范化、长路径前缀剥离、路径包含边界与软链目标读取', () => {
    assert.equal(normalizeGitUrl('C:\\Users\\Dev\\my-repo.git'), 'local:c:/Users/Dev/my-repo');
    assert.equal(normalizeGitUrl('c:/Users/Dev/my-repo/'), 'local:c:/Users/Dev/my-repo');
    assert.equal(normalizeGitUrl('file:///C:/Users/Dev/my-repo.git'), 'local:c:/Users/Dev/my-repo');
    assert.equal(stripWinLongPathPrefix('\\\\?\\C:\\Users\\dev\\.bulk'), 'C:\\Users\\dev\\.bulk');
    assert.equal(stripWinLongPathPrefix('\\\\?\\UNC\\server\\share\\repo'), '\\\\server\\share\\repo');
    assert.equal(stripWinLongPathPrefix('\\\\?\\unc\\server\\share\\repo'), '\\\\server\\share\\repo');
    assert.equal(stripWinLongPathPrefix('/Users/dev/.bulk'), '/Users/dev/.bulk');
    assert.equal(
      classifyGitError('fatal: failed to clone into /work/.tmp/materialize-1798013403224-07170418'),
      'error',
      '路径或时间戳包含 403/401 不得误判为 no_access',
    );
    assert.equal(
      classifyGitError('fatal: unable to access https://git.example.com/a.git: The requested URL returned error: 403'),
      'no_access',
    );
    assert.equal(classifyGitError('HTTP/2 401 Unauthorized'), 'no_access');

    const sandbox = createTestSandbox('win-path-helpers');
    try {
      const bulkDir = path.join(sandbox, '.bulk');
      const siblingDir = path.join(sandbox, '.bulk2', 'skills');
      const childDir = path.join(bulkDir, 'skills', 'repo-bulk');
      const linkPath = path.join(sandbox, 'link-to-skill');
      fs.mkdirSync(childDir, { recursive: true });
      fs.mkdirSync(siblingDir, { recursive: true });
      assert.equal(isPathSameOrInside(bulkDir, bulkDir), true);
      assert.equal(isPathSameOrInside(childDir, bulkDir), true);
      assert.equal(isPathSameOrInside(siblingDir, bulkDir), false, '前缀碰撞兄弟目录不得误判为内部');
      assert.equal(isPathSameOrInside(bulkDir, path.parse(bulkDir).root), true, '根目录带尾分隔符应正确判定包含');

      fs.symlinkSync(childDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
      assert.equal(fs.realpathSync(readSymlinkTarget(linkPath)), fs.realpathSync(childDir));
    } finally {
      cleanupDir(sandbox);
    }
  });

  it('YAML 序列化与反序列化保真（含中文键与嵌套数组对象）', () => {
    const data = {
      version: 2,
      refreshed_at: '2026-12-22T10:00:00Z',
      entities: {
        app: {
          id: 'app',
          deps: [{ upstream_name: 'core', interfaces: ['createOrder', 'pay'] }],
          breaking_changes: {
            '未发布': [{ interface_name: 'pay', summary: '旧：a；新：b；迁移：c' }],
            '2.0.0': [{ interface_name: 'foo', summary: 'old: 1 # comment-like' }],
          },
        },
      },
    };
    const text = stringifyYaml(data);
    const parsed = parseYaml(text);
    assert.deepEqual(parsed, data);
  });
});

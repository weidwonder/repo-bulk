#!/usr/bin/env node
import {
  createWorkspaceProject,
  formatUninstallReport,
  listGlobalWorkspaces,
  resolveWorkspaceArg,
  uninstallGlobalBulk,
  unregisterGlobalWorkspace,
} from './lib/global.mjs';
import { queryNav } from './lib/nav.mjs';
import { isDirectRun } from './lib/store.mjs';
import {
  addEntity,
  createGroup,
  listGroups,
  moveEntityToGroup,
  pullWorkspace,
  pushWorkspace,
  refreshWorkspace,
  removeEntity,
  setEntityArchived,
} from './lib/sync.mjs';
import {
  checkMergeGate,
  checkReleaseGate,
  checkUpgradeGate,
  checkUpstreamImpact,
  exportDepsDraft,
  validateWorkspace,
} from './lib/validate.mjs';

const HELP = `bulk — 纯程序化大系统级多仓库元工作区全局 CLI（零依赖 Node.js ≥20）

用法：
  bulk [-w <全局项目集名|路径>] <命令> [参数] [选项]

通用选项：
  -w, --workspace <名|路径>                                指定项目集（优先匹配 ~/.bulk/workspaces.yaml 全局名，其次按路径解析）
  --timeout <秒>                                           单仓 Git 操作超时时间（正数秒）

全局项目集与安装管理：
  create [./]<项目集目录> [--name <全局名>]                 新建无脚本副本的项目集并全局唯一注册
  list                                                     列出全部已登记的全局项目集与状态
  unregister <全局名>                                      注销全局注册表记录（不删磁盘目录）
  uninstall [--home <目录>] [--yes] [--dry-run]            安全卸载 ~/.bulk/ 及受管软链（绝不删用户项目集）

逻辑仓库组管理：
  group create <组路径>                                    创建逻辑仓库组（支持任意深度嵌套）
  group list                                               树形列出全部逻辑组与实体
  group move <实体ID> <目标组路径|/>                        移动实体到指定嵌套组（实仓脏/worktree 阻止；本机软链实体直接移动软链、不改原目录）

精准纳管与生命周期：
  add <本机路径|git-url> [--group <组>] [--branch <分支>] [--id <ID>] [--light | --real] [--transitional] [--no-cascade] [--source <local|ci>] [--timeout <秒>]
                                                           精准登记子项目（默认 --light：远端 URL 留空壳，本机路径建零侵入目录软链且重复传入可将已有空壳就地升级为软链；加 --real 克隆独立实仓）
  remove <实体ID>                                           移除登记与集中定位卡（实仓保留本地源码；本机软链实体仅删软链、绝不删原目录）
  archive <实体ID> / unarchive <实体ID>                     归档下线 / 重新激活实体

按权限安全批量同步与刷新：
  pull [--group <组>] [--entity <ID>] [--materialize] [--timeout <秒>] [--source <local|ci>]
                                                           按权限安全批量拉取（无权限跳过留空壳）
  push [--group <组>] [--entity <ID>] [--yes] [--force-invalid] [--timeout <秒>]
                                                           两步预检安全批量推送（含本地校验状态列）
  refresh [--group <组>] [--source <local|ci>] [--quiet] [--timeout <秒>]
                                                           重建空壳与 .bulk 软链（跳过本机软链实体）并刷新脱敏摘要与 STATUS.md

纯程序化校验、门控与分层导航：
  validate [--group <组>] [--entity <ID>] [--strict]       全量/按组程序化校验与架构漂移比对
  validate --check-merge <目录|实体ID> [--base <ref>]       上游合入前 CHANGELOG 门控（兼容 PR 发版件）
  validate --check-release <目录|实体ID>                    上游发版严格 SemVer 升位门控（含 0.x 规则）
  validate --check-upgrade <下游> --upstream <上游> [--target <版本|未发布>]
                                                           下游升级 5 步自主程序化侦测
  validate --upstream-impact <上游实体ID>                   上游 Spec 兼容取舍反查全部下游影响面
  export-deps-draft [--group <组>]                         只读导出预期项目间依赖表 Markdown 草稿
  nav [实体ID|组路径|关键词] [--group <组>]                 Agent 分层导航（全局总索引 / 1～2 跳明细）
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  const boolFlags = new Set([
    'help',
    'light',
    'real',
    'transitional',
    'no-cascade',
    'materialize',
    'yes',
    'force-invalid',
    'quiet',
    'strict',
    'dry-run',
  ]);
  const valueFlags = new Set([
    'name',
    'group',
    'branch',
    'id',
    'source',
    'timeout',
    'workspace',
    'base',
    'upstream',
    'target',
    'entity',
    'home',
  ]);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        if (valueFlags.has(key) && (!val.trim() || (key === 'home' && val.startsWith('-')))) {
          return { error: `参数 --${key} 必须提供有效的非空值` };
        }
        flags[key] = val;
      } else {
        const key = arg.slice(2);
        if (boolFlags.has(key)) {
          flags[key] = true;
        } else if (valueFlags.has(key)) {
          const next = argv[i + 1];
          if (
            next === undefined ||
            !next.trim() ||
            next.startsWith('--') ||
            (key === 'home' && next.startsWith('-'))
          ) {
            return { error: `参数 --${key} 缺少有效值` };
          }
          flags[key] = argv[++i];
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
          flags[key] = argv[++i];
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-w') {
      const next = argv[i + 1];
      if (!next || !next.trim() || next.startsWith('-')) {
        return { error: '-w / --workspace 必须指定项目集全局名称或路径' };
      }
      flags.workspace = argv[++i];
    } else if (arg.startsWith('-w=')) {
      const val = arg.slice(3);
      if (!val.trim()) {
        return { error: '-w / --workspace 必须指定项目集全局名称或路径' };
      }
      flags.workspace = val;
    } else if (arg === '-h') {
      flags.help = true;
    } else if (arg === '-y') {
      flags.yes = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function parseTimeoutOption(raw) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    console.error(`错误：--timeout 必须为正数（秒），当前值：${raw}`);
    process.exit(1);
  }
  return n;
}

export function formatPushResultsTable(results) {
  const lines = [
    '| 实体 | 校验状态 | 推送结果 | 说明 |',
    '|---|---|---|---|',
  ];
  for (const r of results) {
    lines.push(`| ${r.id} | ${r.validationStatus} | ${r.action} | ${r.reason} |`);
  }
  return lines.join('\n');
}

function printPushPrecheck(precheck) {
  console.log('\n待推预检清单：');
  console.log('| 实体 | 目标分支 | 待推提交 | 本地校验状态 | 计划动作/跳过原因 |');
  console.log('|---|---|---|---|---|');
  for (const p of precheck) {
    const action = p.eligible ? '将推送' : p.skipReason;
    console.log(`| ${p.id} | ${p.branch} | ${p.ahead} | ${p.validationStatus} | ${action} |`);
  }
  console.log('');
}

export async function runCliMain(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(`错误：${parsed.error}`);
    process.exit(1);
  }
  const { positional, flags } = parsed;
  const cmd = positional[0];

  if (!cmd || flags.help || cmd === 'help') {
    console.log(HELP);
    process.exit(0);
  }

  // 全局级命令：不依赖当前目录位于某个项目集内
  if (cmd === 'create') {
    const res = await createWorkspaceProject(positional[1], {
      cwd: process.cwd(),
      name: flags.name !== undefined ? String(flags.name) : undefined,
    });
    if (!res.ok) {
      console.error(`错误：${res.error}`);
      process.exit(1);
    }
    console.log(`已创建并全局注册项目集 "${res.name}"：${res.path}`);
    console.log(`后续在任意目录可执行：bulk -w ${res.name} nav`);
    return;
  }

  if (cmd === 'list') {
    const res = listGlobalWorkspaces();
    if (res.workspaces.length === 0) {
      console.log('尚未在全局注册表中登记任何项目集（可用 bulk create ./my-platform 新建）。');
      return;
    }
    console.log('| 项目集名称 | 本地路径 | 状态 | 实体数(活跃/总计) |');
    console.log('|---|---|---|---|');
    for (const w of res.workspaces) {
      const st = w.exists ? '正常' : '路径缺失（可用 bulk unregister 清理）';
      const cnt = w.exists ? `${w.activeCount}/${w.entityCount}` : '—';
      console.log(`| ${w.name} | ${w.path} | ${st} | ${cnt} |`);
    }
    return;
  }

  if (cmd === 'unregister') {
    const res = unregisterGlobalWorkspace(positional[1]);
    if (!res.ok) {
      console.error(`错误：${res.error}`);
      process.exit(1);
    }
    console.log(`已从全局注册表注销项目集 "${res.name}"（原目录保留未删：${res.path}）。`);
    return;
  }

  if (cmd === 'uninstall') {
    const res = await uninstallGlobalBulk({
      home: flags.home,
      dryRun: Boolean(flags['dry-run']),
      yes: Boolean(flags.yes),
      onPlanPrint: (plan) => {
        console.log(formatUninstallReport({ ...plan, executed: false }));
      },
    });
    if (!res.ok) {
      console.error(`错误：${res.error}`);
      process.exit(1);
    }
    if (res.cancelled) {
      console.log(res.notice);
      return;
    }
    console.log(formatUninstallReport(res));
    return;
  }

  const timeoutSec = parseTimeoutOption(flags.timeout);
  const hasExplicitWorkspace = flags.workspace !== undefined;
  if (hasExplicitWorkspace && (flags.workspace === '' || flags.workspace === true)) {
    console.error('错误：-w / --workspace 必须指定项目集全局名称或路径');
    process.exit(1);
  }

  const allowWithoutWorkspace =
    cmd === 'validate' &&
    Boolean(flags['check-merge'] || flags['check-release'] || flags['check-upgrade'] || flags['upstream-impact']);

  const wsRes = resolveWorkspaceArg(hasExplicitWorkspace ? String(flags.workspace) : null, process.cwd());
  let workspaceRoot = wsRes.ok ? wsRes.root : null;

  if (!workspaceRoot) {
    if (hasExplicitWorkspace || !allowWithoutWorkspace) {
      console.error(`错误：${wsRes.error}`);
      process.exit(1);
    }
  }

  switch (cmd) {
    case 'group': {
      const sub = positional[1];
      if (sub === 'create') {
        const res = createGroup(workspaceRoot, positional[2]);
        if (!res.ok) {
          console.error(`错误：${res.error}`);
          process.exit(1);
        }
        console.log(`已创建仓库组：${res.group}/`);
        return;
      }
      if (sub === 'list') {
        const res = listGroups(workspaceRoot);
        console.log(res.output);
        return;
      }
      if (sub === 'move') {
        const res = await moveEntityToGroup(workspaceRoot, positional[2], positional[3] ?? '');
        if (!res.ok) {
          console.error(`错误：${res.error}`);
          process.exit(1);
        }
        console.log(res.message || `已将 ${res.id} 从 ${res.from} 移动至 ${res.to}（路径：${res.relDir}）`);
        return;
      }
      console.error('错误：group 子命令仅支持 create / list / move');
      process.exit(1);
    }

    case 'add': {
      const res = await addEntity(workspaceRoot, positional[1], {
        cwd: process.cwd(),
        group: flags.group || '',
        branch: flags.branch || null,
        id: flags.id || null,
        light: Boolean(flags.light),
        real: Boolean(flags.real),
        transitional: Boolean(flags.transitional),
        noCascade: Boolean(flags['no-cascade']),
        source: flags.source || 'local',
        timeout: timeoutSec,
      });
      for (const w of res.warnings || []) console.warn(w);
      if (!res.ok) {
        console.error(`错误：${res.error}`);
        process.exit(1);
      }
      if (res.upgradedLink) {
        console.log(`已就地升级实体 ${res.entity.id} 为本机软链（${res.entity.group || '/'}@${res.entity.branch}）。`);
      } else if (!res.alreadyExists) {
        console.log(
          `已登记 ${res.added.length} 个实体：${res.added.map((e) => `${e.id}(${e.group || '/'}@${e.branch}${e.localSymlinked ? ',light-symlink' : e.light ? ',light' : ',real'})`).join(', ')}`,
        );
      }
      return;
    }

    case 'remove': {
      const res = removeEntity(workspaceRoot, positional[1]);
      for (const w of res.warnings || []) console.warn(w);
      if (!res.ok) {
        console.error(`错误：${res.error}`);
        process.exit(1);
      }
      const suffix = res.removedSymlink
        ? `，已移除软链 ${res.removedSymlink}（原本地目录完好未删）`
        : res.preservedDir
          ? `，本地源码保留于 ${res.preservedDir}`
          : '';
      console.log(`已移除实体 ${res.id}（已删除 .bulk/ 登记与定位卡${suffix}）。`);
      return;
    }

    case 'archive':
    case 'unarchive': {
      const res = setEntityArchived(workspaceRoot, positional[1], cmd === 'archive');
      if (!res.ok) {
        console.error(`错误：${res.error}`);
        process.exit(1);
      }
      console.log(`实体 ${res.id} 已${res.archived ? '归档下线' : '重新激活'}。`);
      return;
    }

    case 'refresh': {
      const res = await refreshWorkspace(workspaceRoot, {
        group: flags.group,
        source: flags.source || 'local',
        timeout: timeoutSec,
      });
      if (!flags.quiet) {
        if (res.metaNotice) console.warn(res.metaNotice);
        console.log(`刷新完成：上次刷新时间 ${res.refreshed_at}（来源：${res.refresh_source}），共处理 ${res.results.length} 个实体。`);
      }
      return;
    }

    case 'pull': {
      const res = await pullWorkspace(workspaceRoot, {
        group: flags.group,
        entityId: flags.entity,
        materialize: Boolean(flags.materialize),
        source: flags.source || 'local',
        timeout: timeoutSec,
      });
      if (res.metaNotice) console.warn(res.metaNotice);
      console.log(`上次刷新时间：${res.refreshed_at}（来源：${res.refresh_source}）`);
      console.log('| 实体 | 所属组 | 结果 | 说明 |');
      console.log('|---|---|---|---|');
      for (const item of res.report) {
        console.log(`| ${item.id} | ${item.group} | ${item.action} | ${item.reason} |`);
      }
      return;
    }

    case 'push': {
      const res = await pushWorkspace(workspaceRoot, {
        group: flags.group,
        entityId: flags.entity,
        yes: Boolean(flags.yes),
        forceInvalid: Boolean(flags['force-invalid']),
        timeout: timeoutSec,
        onPrecheckPrint: printPushPrecheck,
      });
      if (!res.precheckPrinted) {
        printPushPrecheck(res.precheck);
      }
      if (res.dryRunNonInteractive || res.cancelled || res.results.length === 0) {
        if (res.notice) console.log(res.notice);
        return;
      }
      console.log(formatPushResultsTable(res.results));
      return;
    }

    case 'validate': {
      if (flags['check-merge']) {
        const target = typeof flags['check-merge'] === 'string' ? flags['check-merge'] : positional[1];
        const res = await checkMergeGate(workspaceRoot, target, { base: flags.base });
        for (const w of res.warnings) console.warn(`[告警] ${w}`);
        for (const e of res.errors) console.error(`[阻断] ${e}`);
        if (res.ok) console.log(`[通过] 合入前 CHANGELOG 门控通过（模式：${res.mode}，核对节：${res.checkedSection}）。`);
        process.exit(res.ok ? 0 : 1);
      }

      if (flags['check-release']) {
        const target = typeof flags['check-release'] === 'string' ? flags['check-release'] : positional[1];
        const res = checkReleaseGate(workspaceRoot, target);
        for (const w of res.warnings) console.warn(`[告警] ${w}`);
        for (const e of res.errors) console.error(`[阻断] ${e}`);
        if (res.ok) console.log(`[通过] 发版门控通过（版本：${res.version}，上一版本：${res.previousVersion || '首次发版'}）。`);
        process.exit(res.ok ? 0 : 1);
      }

      if (flags['check-upgrade']) {
        const downstream = typeof flags['check-upgrade'] === 'string' ? flags['check-upgrade'] : positional[1];
        const upstream = flags.upstream;
        if (!upstream) {
          console.error('错误：--check-upgrade 必须指定 --upstream <上游名或实体ID>');
          process.exit(1);
        }
        const res = checkUpgradeGate(workspaceRoot, downstream, upstream, { target: flags.target });
        if (res.refreshed_at) {
          console.log(`上次刷新时间：${res.refreshed_at}（来源：${res.refresh_source || 'local'}）`);
        }
        console.log(
          `升级侦测：${downstream} 依赖 ${upstream}（${res.lockedVersion || '?'} -> ${res.targetVersion || '?'}，允许范围：${res.effectiveRange || '—'}，数据来源：${res.source || 'none'}）`,
        );
        if (res.matched?.length) {
          console.log('\n命中不兼容变更与受影响调用点：');
          for (const m of res.matched) {
            console.log(`- [${m.version}] ${m.interface_name} | 调用点：${m.call_sites.join('；')}`);
            console.log(`  迁移：${m.summary}`);
          }
        }
        if (res.unmatchedBreaking?.length && res.matched?.length === 0) {
          console.log('\n区间不兼容变更清单（请人工核对）：');
          for (const u of res.unmatchedBreaking) {
            console.log(`- [${u.version}] ${u.interface_name}：${u.summary}`);
          }
        }
        for (const i of res.infos || []) console.log(`[提示] ${i}`);
        for (const w of res.warnings || []) console.warn(`[告警] ${w}`);
        for (const e of res.errors || []) console.error(`[阻断] ${e}`);
        process.exit(res.ok ? 0 : 1);
      }

      if (flags['upstream-impact']) {
        const up = typeof flags['upstream-impact'] === 'string' ? flags['upstream-impact'] : positional[1];
        const res = checkUpstreamImpact(workspaceRoot, up);
        if (res.degraded) {
          console.log(res.notice);
          process.exit(0);
        }
        console.log(`上次刷新时间：${res.refreshed_at}（来源：${res.refresh_source}）`);
        console.log(`上游实体：${res.upstream}（当前版本：${res.current_version}），受影响下游数：${res.dependents.length}`);
        if (res.dependents.length > 0) {
          console.log('| 下游实体 | 所属组 | 锁定版本 | 允许版本范围 | 依赖接口 |');
          console.log('|---|---|---|---|---|');
          for (const d of res.dependents) {
            console.log(`| ${d.downstream_id} | ${d.group} | ${d.locked_version} | ${d.allowed_range} | ${d.interfaces.join(', ') || '—'} |`);
          }
        }
        process.exit(0);
      }

      const res = await validateWorkspace(workspaceRoot, {
        group: flags.group,
        entityId: flags.entity,
        strict: Boolean(flags.strict),
      });
      console.log(`上次刷新时间：${res.refreshed_at}（来源：${res.refresh_source}）`);
      for (const i of res.infos) console.log(`[提示] ${i}`);
      for (const w of res.warnings) {
        console.warn(`[告警${w.downgraded ? '·过渡降级' : ''}][${w.entityId || 'cluster'}][${w.rule}] ${w.message}`);
      }
      for (const e of res.errors) {
        console.error(`[阻断][${e.entityId || 'cluster'}][${e.rule}] ${e.message}`);
      }
      console.log(`校验汇总：阻断 ${res.errors.length}，告警 ${res.warnings.length}`);
      process.exit(res.ok ? 0 : 1);
    }

    case 'export-deps-draft': {
      const res = exportDepsDraft(workspaceRoot, { group: flags.group });
      console.log(res.markdown);
      return;
    }

    case 'nav': {
      const res = queryNav(workspaceRoot, positional[1] || null, { group: flags.group });
      console.log(res.output);
      process.exit(res.ok ? 0 : 1);
    }

    default: {
      console.error(`未知命令：${cmd}\n`);
      console.error(HELP);
      process.exit(1);
    }
  }
}

// 仅作为主脚本执行时运行 main，支持单测直接导入纯格式化函数及 bin/bulk 包装调用。
if (isDirectRun(import.meta.url)) {
  runCliMain().catch((err) => {
    console.error(`执行异常：${err?.stack || err}`);
    process.exit(1);
  });
}

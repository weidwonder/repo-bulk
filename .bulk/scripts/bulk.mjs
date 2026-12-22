#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addRepo,
  checkoutRepo,
  findWorkspaceRoot,
  hydrateWorkspace,
  loadProfiles,
  scanWorkspace,
} from './lib/workspace.mjs';

const SCRIPT_WORKSPACE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
import { syncWorkspace } from './lib/sync.mjs';
import {
  analyzeImpact,
  formatImpactMarkdown,
  formatLocateMarkdown,
  locateRepos,
  runDoctor,
} from './lib/query.mjs';
import { stringifyYaml } from './lib/yaml.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(tok);
    }
  }
  return { positionals, flags };
}

function printHelp() {
  console.log(`repo_bulk CLI — 多仓库隐藏元信息与快速同步工作区（零依赖 Node.js ≥20）

用法：
  node .bulk/scripts/bulk.mjs <命令> [参数] [选项]

命令：
  hydrate [--no-link] [--quiet]              在根目录物化所有项目（空壳或软链本机已有仓）
  scan [目录...] [--no-hydrate] [--all]      扫描本机目录，按归一化 remote URL 生成 .bulk/.local/paths.yaml
  add <git-url|本地路径> [--id <id>] [--name <名>] [--kind <类型>] [--owner <人>] [--domains a,b] [--branch <分支>] [--sync-paths a,b] [--force]
                                             登记新项目到 .bulk/repos/<id>/profile.md 并物化顶层目录
  checkout <repo-id> [--all] [--depth <n>] [--materialize]
                                             将空壳项目原地拉取为完整 Git 仓库（自动挂载 .bulk 并写入 exclude）
  sync [--repo <id>] [--force] [--local-only] [--remote-only] [--concurrency <n>]
                                             跨 Codeup/GitHub/GitLab 增量快速同步文档、实体时间与 STATUS.md
  locate [关键词] [--yaml]                    查项目 Git 地址、本机路径、状态与已同步实体更新时间
  impact <repo-id> [关键词]                   查上下游技术依赖、业务逻辑依赖与关联场景
  doctor                                     检查断链、未登记依赖、过期核对与同步异常

公共选项：
  --root <路径>                              显式指定 repo_bulk 根目录（默认自动向上探测）
`);
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  const root = flags.root
    ? findWorkspaceRoot(flags.root, SCRIPT_WORKSPACE_ROOT)
    : findWorkspaceRoot(process.cwd(), SCRIPT_WORKSPACE_ROOT);

  switch (cmd) {
    case 'hydrate': {
      const linkLocal = flags['no-link'] ? false : undefined;
      const results = hydrateWorkspace(root, { linkLocal });
      if (!flags.quiet) {
        if (results.length === 0) {
          console.log('尚无已登记项目（.bulk/repos/ 为空）。');
        } else {
          for (const r of results) {
            console.log(`- ${r.id}: ${r.action} (${r.path})`);
          }
        }
      }
      break;
    }

    case 'scan': {
      const dirs = positionals.slice(1);
      const { pathsData, unregistered } = await scanWorkspace(root, dirs, {
        hydrate: !flags['no-hydrate'],
        linkLocal: flags['no-link'] ? false : undefined,
        maxDepth: flags['max-depth'] ? Number(flags['max-depth']) : undefined,
      });
      const entries = Object.entries(pathsData.repos);
      const present = entries.filter(([, v]) => v.status === 'present');
      console.log(`扫描完成：已登记 ${entries.length} 个项目，本机命中 ${present.length} 个。`);
      for (const [id, v] of entries) {
        console.log(
          `- ${id}: ${v.status === 'present' ? `✅ ${v.local_path} (${v.branch}@${v.head_commit || '—'}${v.dirty ? ', dirty' : ''})` : '⬜ 未在本地找到'}`,
        );
      }
      if (flags.all && unregistered.length > 0) {
        console.log(`\n未登记的本机仓库（共 ${unregistered.length} 个）：`);
        for (const u of unregistered) {
          console.log(`- ${u.local_path} ｜ ${u.platform} ｜ ${u.remote_url || '(无 origin)'}`);
        }
      }
      break;
    }

    case 'add': {
      const target = positionals[1];
      if (!target) {
        console.error('用法：bulk add <git-url|本地路径> [--id <id>] [--name <名>] ...');
        process.exitCode = 1;
        return;
      }
      const syncPaths =
        typeof flags['sync-paths'] === 'string'
          ? flags['sync-paths']
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : null;
      const res = await addRepo(root, target, {
        id: typeof flags.id === 'string' ? flags.id : undefined,
        name: typeof flags.name === 'string' ? flags.name : undefined,
        kind: typeof flags.kind === 'string' ? flags.kind : undefined,
        owner: typeof flags.owner === 'string' ? flags.owner : undefined,
        domains: typeof flags.domains === 'string' ? flags.domains : undefined,
        branch: typeof flags.branch === 'string' ? flags.branch : undefined,
        desc: typeof flags.desc === 'string' ? flags.desc : undefined,
        syncPaths,
        force: Boolean(flags.force),
        linkLocal: flags['no-link'] ? false : undefined,
      });
      console.log(`已登记项目 ${res.id}：`);
      console.log(`- 元信息：${res.profilePath}`);
      console.log(`- Git 地址：${res.gitUrl}（分支 ${res.branch}）`);
      if (res.localPath) {
        console.log(`- 本机路径：${res.localPath}`);
      }
      break;
    }

    case 'checkout': {
      const ids = flags.all
        ? loadProfiles(root).map((p) => p.id)
        : positionals.slice(1);
      if (ids.length === 0) {
        console.error('用法：bulk checkout <repo-id...> 或 bulk checkout --all');
        process.exitCode = 1;
        return;
      }
      for (const id of ids) {
        const r = await checkoutRepo(root, id, {
          depth: flags.depth ? Number(flags.depth) : undefined,
          materialize: Boolean(flags.materialize),
        });
        console.log(`- ${r.id}: ${r.status} (${r.path})`);
      }
      break;
    }

    case 'sync': {
      const { results, summary } = await syncWorkspace(root, {
        repo: typeof flags.repo === 'string' ? flags.repo : undefined,
        force: Boolean(flags.force),
        localOnly: Boolean(flags['local-only']),
        remoteOnly: Boolean(flags['remote-only']),
        concurrency: flags.concurrency ? Number(flags.concurrency) : undefined,
      });
      for (const r of results) {
        if (r.status === 'synced') {
          console.log(`- ${r.id}: ✅ 已同步 (${r.head_commit}, ${r.entityCount} 个实体, ${r.transport})`);
        } else if (r.status === 'unchanged') {
          console.log(`- ${r.id}: ⏭️ 无变更 (${r.head_commit})`);
        } else if (r.status === 'no_access') {
          console.log(`- ${r.id}: 🔒 无权限跳过`);
        } else {
          console.log(`- ${r.id}: ⚠️ ${r.status}${r.error ? ` — ${r.error.split('\n')[0]}` : ''}`);
        }
      }
      console.log(
        `\n汇总：同步成功 ${summary.okCount}，无权限 ${summary.noAccessCount}，异常 ${summary.errorCount}，跟踪实体 ${summary.entityCount} 个，告警 ${summary.alerts.length} 条。`,
      );
      break;
    }

    case 'locate': {
      const query = positionals.slice(1).join(' ');
      const records = locateRepos(root, query);
      if (flags.yaml) {
        console.log(stringifyYaml({ repos: records }));
      } else {
        console.log(formatLocateMarkdown(records));
      }
      break;
    }

    case 'impact': {
      const repoId = positionals[1];
      if (!repoId) {
        console.error('用法：bulk impact <repo-id> [关键词]');
        process.exitCode = 1;
        return;
      }
      const kw = positionals.slice(2).join(' ');
      const res = analyzeImpact(root, repoId, kw);
      console.log(formatImpactMarkdown(res));
      break;
    }

    case 'doctor': {
      const report = runDoctor(root);
      console.log(`# repo_bulk 体检报告（已登记 ${report.totalRepos} 个项目）\n`);
      if (report.issues.length === 0) {
        console.log('✅ 未发现问题。');
      } else {
        console.log('## 需处理项');
        for (const i of report.issues) console.log(`- ❌ ${i}`);
        process.exitCode = 1;
      }
      if (report.infos.length > 0) {
        console.log('\n## 提示');
        for (const i of report.infos) console.log(`- ℹ️ ${i}`);
      }
      break;
    }

    default:
      console.error(`未知命令：${cmd}（运行 bulk help 查看帮助）`);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`错误：${err.message}`);
  process.exitCode = 1;
});

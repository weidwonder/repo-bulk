#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatInstallReport,
  formatUninstallReport,
  installGlobalBulk,
  uninstallGlobalBulk,
} from './cli/lib/global.mjs';

const HELP = `repo_bulk 全局安装/卸载器（零依赖 Node.js ≥20）

用法：
  node ./install.mjs [选项]

选项：
  --home <目录>          指定安装根目录（默认 $BULK_HOME 或 ~/.bulk）
  --no-bin-link          不向用户 PATH bin 目录创建 bulk 软链（仅安装到 ~/.bulk/bin/bulk）
  --dry-run              仅输出安装或卸载计划，不修改任何文件
  --uninstall            安全卸载全局 bulk 及受管软链（绝不删用户项目集目录）
  --yes / -y             配合 --uninstall 跳过交互确认直接执行卸载
  --help / -h            显示本帮助信息
`;

function parseInstallerArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') flags.help = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--no-bin-link') flags.noBinLink = true;
    else if (arg === '--uninstall') flags.uninstall = true;
    else if (arg === '--yes' || arg === '-y') flags.yes = true;
    else if (arg === '--home' && i + 1 < argv.length) flags.home = argv[++i];
    else if (arg.startsWith('--home=')) flags.home = arg.slice('--home='.length);
    else {
      console.error(`错误：未知参数 ${arg}\n`);
      console.error(HELP);
      process.exit(1);
    }
  }
  return flags;
}

async function main() {
  const flags = parseInstallerArgs(process.argv.slice(2));
  if (flags.help) {
    console.log(HELP);
    process.exit(0);
  }

  const sourceRoot = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));

  if (flags.uninstall) {
    const res = await uninstallGlobalBulk({
      home: flags.home,
      dryRun: Boolean(flags.dryRun),
      yes: Boolean(flags.yes),
      onPlanPrint: (plan) => {
        console.log(formatUninstallReport({ ...plan, executed: false }));
      },
    });
    if (!res.ok) {
      console.error(`错误：${res.error}`);
      process.exit(1);
    }
    console.log(formatUninstallReport(res));
    return;
  }

  const res = installGlobalBulk({
    sourceRoot,
    home: flags.home,
    noBinLink: Boolean(flags.noBinLink),
    dryRun: Boolean(flags.dryRun),
  });
  for (const w of res.warnings || []) console.warn(w);
  if (!res.ok) {
    console.error(`错误：${res.error}`);
    process.exit(1);
  }
  console.log(formatInstallReport(res));
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectRun()) {
  main().catch((err) => {
    console.error(`安装器异常：${err?.stack || err}`);
    process.exit(1);
  });
}

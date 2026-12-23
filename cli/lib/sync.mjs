import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractAndUpdateSummary,
  extractEntityTwoFiles,
  recomputeSummaryMetrics,
  renderStatusMarkdown,
} from './extract.mjs';
import {
  assertSafeGitArg,
  checkRemoteBehindAhead,
  classifyGitError,
  getLocalRepoInfo,
  hasActiveWorktrees,
  hasCredentialsInUrl,
  inferRepoId,
  lsRemoteHead,
  normalizeGitUrl,
  probeDefaultBranch,
  runGit,
  sanitizeBranchForId,
} from './git.mjs';
import { resolveUserHome } from './global.mjs';
import { parseAgentsMergeGate, parseDependencyFile } from './parsers.mjs';
import {
  askYesNo,
  ensureEntityLocalSymlink,
  ensureGitExcludeBulk,
  ensureStubAndBulkLink,
  entityAbsDir,
  entityRelDir,
  filterEntitiesByScope,
  isEntityMaterialized,
  isEntitySymlink,
  normalizeFsPathForCompare,
  readSymlinkTarget,
  isReservedTopName,
  loadConfig,
  loadLocalState,
  loadRegistry,
  loadSummary,
  mapWithConcurrency,
  profilePath,
  removeBulkLinkIfPresent,
  removeDirSymlink,
  saveLocalState,
  saveRegistry,
  saveSummary,
  tmpBaseDir,
  updateProfileGroup,
  validateEntityId,
  validateGroupPath,
  writeProfileSkeleton,
} from './store.mjs';
import { validateWorkspace } from './validate.mjs';

/**
 * 级联白名单校验（严格 fail-closed：白名单为空或仅通配符 "*" / "/*" 均拒绝匹配）
 */
export function matchesCascadeAllowlist(gitUrl, normalizedUrl, allowlist) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return false;
  const normTarget = String(normalizedUrl || '').toLowerCase();
  const rawTarget = String(gitUrl || '').replace(/\\/g, '/').toLowerCase();

  for (const rawPat of allowlist) {
    if (!rawPat || typeof rawPat !== 'string') continue;
    let pat = rawPat.trim();
    if (!pat) continue;
    if (pat.endsWith('*')) pat = pat.slice(0, -1);
    pat = pat.replace(/\/+$/, '').trim();
    // 禁止裸 "*"、"/*" 或空串退化成全局通配放行
    if (!pat || pat === '*') continue;

    const normPat = normalizeGitUrl(pat).replace(/\/+$/, '').toLowerCase();
    const cleanPat = pat.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (!cleanPat && !normPat) continue;

    if (normPat && (normTarget === normPat || normTarget.startsWith(`${normPat}/`))) return true;
    if (cleanPat && (normTarget === cleanPat || normTarget.startsWith(`${cleanPat}/`))) return true;
    if (cleanPat && (rawTarget === cleanPat || rawTarget.startsWith(`${cleanPat}/`))) return true;
  }
  return false;
}

/**
 * 只读检查 repo_bulk 元仓库自身是否落后远端（绝不修改元仓库工作区或 refs）。
 */
export async function checkMetaRepoHeaderNotice(workspaceRoot, opts = {}) {
  if (!fs.existsSync(path.join(workspaceRoot, '.git'))) {
    return { behind: false, notice: null };
  }
  const status = await checkRemoteBehindAhead(workspaceRoot, null, { timeoutMs: opts.timeoutMs || 5000 });
  if (status.ok && status.behind > 0) {
    return {
      behind: true,
      branch: status.branch,
      behindCount: status.behind,
      notice: `[元仓提醒] repo_bulk 当前分支 ${status.branch} 落后远端（至少 ${status.behind} 个提交），请按需独立执行 git pull 同步元仓库。`,
    };
  }
  return { behind: false, notice: null };
}

export function createGroup(workspaceRoot, rawGroupPath) {
  const registry = loadRegistry(workspaceRoot);
  const v = validateGroupPath(rawGroupPath, workspaceRoot, registry);
  if (!v.ok) return { ok: false, error: v.error };
  if (!v.group) return { ok: false, error: '请指定非空的逻辑仓库组路径（如 skills/common）' };

  const absDir = path.join(workspaceRoot, ...v.group.split('/'));
  fs.mkdirSync(absDir, { recursive: true });
  return { ok: true, group: v.group, absDir };
}

export function listGroups(workspaceRoot) {
  const registry = loadRegistry(workspaceRoot);
  const groupMap = new Map();
  groupMap.set('', []);

  for (const r of registry.repos) {
    const g = r.group || '';
    if (g) {
      const segs = g.split('/');
      for (let i = 1; i <= segs.length; i++) {
        const prefix = segs.slice(0, i).join('/');
        if (!groupMap.has(prefix)) groupMap.set(prefix, []);
      }
    }
    groupMap.get(g).push(r);
  }

  const entityDirs = new Set(registry.repos.map((r) => entityRelDir(r)));
  const walk = (absDir, relPrefix) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!relPrefix && isReservedTopName(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entityDirs.has(rel)) continue;
      const childAbs = path.join(absDir, entry.name);
      if (fs.existsSync(path.join(childAbs, '.git'))) continue;
      if (!groupMap.has(rel)) groupMap.set(rel, []);
      walk(childAbs, rel);
    }
  };
  walk(workspaceRoot, '');

  const sortedGroups = [...groupMap.keys()].sort((a, b) => a.localeCompare(b));
  const lines = [];
  for (const g of sortedGroups) {
    const label = g ? `${g}/` : '/ (根层)';
    lines.push(label);
    const items = (groupMap.get(g) || []).sort((a, b) => a.id.localeCompare(b.id));
    for (const item of items) {
      const tags = [];
      if (item.light) tags.push('light');
      if (item.archived) tags.push('archived');
      if (!item.is_default_branch) tags.push(`branch:${item.branch}`);
      const suffix = tags.length > 0 ? ` [${tags.join(', ')}]` : '';
      lines.push(`  - ${item.id}${suffix}`);
    }
  }
  return { ok: true, groups: sortedGroups, output: lines.join('\n') };
}

export async function moveEntityToGroup(workspaceRoot, entityId, rawTargetGroup) {
  const registry = loadRegistry(workspaceRoot);
  const entity = registry.repos.find((r) => r.id === entityId);
  if (!entity) {
    return { ok: false, error: `未找到实体：${entityId}` };
  }

  const gv = validateGroupPath(rawTargetGroup, workspaceRoot, {
    repos: registry.repos.filter((r) => r.id !== entityId),
  });
  if (!gv.ok) return { ok: false, error: gv.error };
  const destGroup = gv.group;

  const idCheck = validateEntityId(entity.id, destGroup);
  if (!idCheck.ok) return { ok: false, error: idCheck.error };

  if ((entity.group || '') === destGroup) {
    return { ok: true, moved: false, message: `实体 ${entity.id} 已位于 ${destGroup || '/'}，无需移动` };
  }

  const destRel = destGroup ? `${destGroup}/${entity.id}` : entity.id;
  for (const other of registry.repos) {
    if (other.id === entity.id) continue;
    const otherRel = entityRelDir(other);
    if (otherRel === destRel || otherRel.startsWith(`${destRel}/`) || destRel.startsWith(`${otherRel}/`)) {
      return { ok: false, error: `目标路径 ${destRel} 与已有实体 ${other.id} 冲突` };
    }
  }

  const srcDir = entityAbsDir(workspaceRoot, entity);
  const destDir = path.join(workspaceRoot, ...destRel.split('/'));
  const isLink = isEntitySymlink(workspaceRoot, entity);

  if (!isLink && isEntityMaterialized(workspaceRoot, entity)) {
    const info = await getLocalRepoInfo(srcDir);
    if (info.dirty) {
      return {
        ok: false,
        error: `阻止移动 ${entity.id}：存在未提交改动，请先提交或清理工作区后再移动。`,
      };
    }
    const wt = await hasActiveWorktrees(srcDir);
    if (wt.hasWorktrees) {
      return {
        ok: false,
        error: `阻止移动 ${entity.id}：检测到活跃开发 worktree（${wt.paths.length - 1} 个），移动会破坏 worktree 路径引用，请先清理 worktree 后再移动。`,
      };
    }
  }

  let destStat = null;
  try {
    destStat = fs.lstatSync(destDir);
  } catch {
    destStat = null;
  }
  if (destStat) {
    if (destStat.isSymbolicLink()) {
      return { ok: false, error: `目标路径已存在软链：${destRel}` };
    }
    const entries = fs.readdirSync(destDir).filter((n) => n !== '.bulk');
    if (entries.length > 0) {
      return { ok: false, error: `目标目录已存在且非空：${destRel}` };
    }
    removeBulkLinkIfPresent(destDir);
    fs.rmSync(destDir, { recursive: true, force: true });
  }

  if (isLink) {
    const linkTarget = readSymlinkTarget(srcDir);
    fs.mkdirSync(path.dirname(destDir), { recursive: true });
    try {
      fs.renameSync(srcDir, destDir);
    } catch (err) {
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EXDEV' || err?.code === 'EACCES')) {
        fs.symlinkSync(linkTarget, destDir, 'junction');
        removeDirSymlink(srcDir);
      } else {
        throw err;
      }
    }
  } else if (fs.existsSync(srcDir)) {
    removeBulkLinkIfPresent(srcDir);
    fs.mkdirSync(path.dirname(destDir), { recursive: true });
    fs.renameSync(srcDir, destDir);
  }

  const oldGroup = entity.group || '';
  entity.group = destGroup;
  saveRegistry(workspaceRoot, registry);
  ensureStubAndBulkLink(workspaceRoot, entity);
  updateProfileGroup(workspaceRoot, entity.id, destGroup);

  const summary = loadSummary(workspaceRoot);
  if (summary.entities[entity.id]) {
    summary.entities[entity.id].group = destGroup;
    recomputeSummaryMetrics(workspaceRoot, registry, summary);
    saveSummary(workspaceRoot, summary);
    renderStatusMarkdown(workspaceRoot, registry, summary);
  }

  return {
    ok: true,
    moved: true,
    id: entity.id,
    from: oldGroup || '/',
    to: destGroup || '/',
    relDir: destRel,
  };
}

function checkDirCollisionWithGroups(registry, newEntity) {
  const newRel = entityRelDir(newEntity);
  for (const r of registry.repos) {
    const existingRel = entityRelDir(r);
    if (existingRel === newRel) {
      return `路径 ${newRel} 与已有实体 ${r.id} 冲突`;
    }
    if (existingRel.startsWith(`${newRel}/`)) {
      return `实体名 ${newEntity.id} 与同级逻辑组 ${newRel}/ 重名`;
    }
    if (newRel.startsWith(`${existingRel}/`)) {
      return `禁止在已有实体 ${r.id} 目录内嵌套添加实体`;
    }
  }
  return null;
}

function isNetworkGitUrl(raw) {
  const s = String(raw || '').trim();
  if (s.includes('://')) return true;
  if (/^[^@/\\]+@[^:/\\]+:.+/.test(s)) return true;
  return false;
}

function expandTildePath(raw) {
  const s = String(raw || '').trim();
  if (s === '~') return resolveUserHome();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(resolveUserHome(), s.slice(2));
  }
  return s;
}

/**
 * 解析 add 输入：区分本机 Git 工作树路径（只读读取 origin 与当前分支，绝不改原目录）、
 * 本地裸仓库路径与远端 Git 地址。
 */
async function resolveAddInput(rawInput, cwd, { timeoutMs }) {
  const safeInput = assertSafeGitArg(rawInput, '仓库地址或本机路径');

  if (!isNetworkGitUrl(safeInput)) {
    const expanded = expandTildePath(safeInput);
    const absPath = path.resolve(cwd || process.cwd(), expanded);
    if (fs.existsSync(absPath)) {
      const st = fs.statSync(absPath);
      if (!st.isDirectory()) {
        return {
          ok: false,
          error: `本地路径不是目录或有效 Git 仓库：${absPath}`,
        };
      }
      if (st.isDirectory()) {
        if (fs.existsSync(path.join(absPath, '.git'))) {
          const info = await getLocalRepoInfo(absPath, { timeoutMs });
          const localBranch = info.branch && info.branch !== 'HEAD' ? info.branch : null;
          if (info.remote_url) {
            const safeOrigin = assertSafeGitArg(info.remote_url, '本地仓库 origin 地址');
            if (hasCredentialsInUrl(safeOrigin)) {
              return {
                ok: false,
                error: `拒绝登记：本地仓库 ${absPath} 的 origin 地址含明文账号/密码/Token 凭据：${safeOrigin}`,
              };
            }
            return {
              ok: true,
              gitUrl: safeOrigin,
              localSourceDir: absPath,
              localBranch,
              hasOrigin: true,
            };
          }
          return {
            ok: true,
            gitUrl: absPath,
            localSourceDir: absPath,
            localBranch,
            hasOrigin: false,
          };
        }
        if (fs.existsSync(path.join(absPath, 'HEAD')) && fs.existsSync(path.join(absPath, 'objects'))) {
          return {
            ok: true,
            gitUrl: absPath,
            localSourceDir: null,
            localBranch: null,
            hasOrigin: false,
          };
        }
        return {
          ok: false,
          error: `本地路径 ${absPath} 不是有效的 Git 仓库（缺少 .git 目录）。`,
        };
      }
    }
  }

  if (hasCredentialsInUrl(safeInput)) {
    return {
      ok: false,
      error: `拒绝登记含明文账号/密码/Token 凭据的仓库地址：${safeInput}`,
    };
  }

  return {
    ok: true,
    gitUrl: safeInput,
    localSourceDir: null,
    localBranch: null,
    hasOrigin: false,
  };
}

/**
 * 精准登记子项目（支持本机路径或 Git 地址、默认 --light、显式 --real 立即克隆、嵌套组、分身、本地接管与白名单保护自动级联引入）。
 */
export async function addEntity(workspaceRoot, rawUrl, opts = {}) {
  const warnings = [];
  const added = [];
  const config = loadConfig(workspaceRoot);
  const timeoutMs = (opts.timeout || config.sync.timeout_seconds || 30) * 1000;

  if (opts.light && opts.real) {
    return {
      ok: false,
      error: '--light 与 --real 参数互斥，不能同时传入。',
      warnings,
      added,
    };
  }
  const effectiveLight = opts.real ? false : true;

  let resolvedInput;
  try {
    if (opts.branch) assertSafeGitArg(opts.branch, '目标分支');
    resolvedInput = await resolveAddInput(rawUrl, opts.cwd || process.cwd(), { timeoutMs });
  } catch (err) {
    return { ok: false, error: err.message, warnings, added };
  }

  if (!resolvedInput.ok) {
    return { ok: false, error: resolvedInput.error, warnings, added };
  }

  const registry = loadRegistry(workspaceRoot);
  const gv = validateGroupPath(opts.group || '', workspaceRoot, registry);
  if (!gv.ok) {
    return { ok: false, error: gv.error, warnings, added };
  }

  async function registerOne(url, {
    group = '',
    explicitBranch = null,
    explicitId = null,
    light = true,
    transitional = false,
    isCascade = false,
    localSourceDir = null,
    localBranch = null,
    ancestors = new Set(),
  }) {
    let safeUrl;
    try {
      safeUrl = assertSafeGitArg(url, '仓库地址');
      if (explicitBranch) assertSafeGitArg(explicitBranch, '目标分支');
    } catch (err) {
      if (isCascade) {
        warnings.push(`[级联拒绝] ${err.message}`);
        return { ok: false, cascaded: false };
      }
      return { ok: false, error: err.message };
    }

    if (hasCredentialsInUrl(safeUrl)) {
      const msg = `拒绝含明文凭据的仓库地址：${safeUrl}`;
      if (isCascade) {
        warnings.push(`[级联拒绝] ${msg}`);
        return { ok: false, cascaded: false };
      }
      return { ok: false, error: msg };
    }

    const normUrl = normalizeGitUrl(safeUrl);
    const probe = await probeDefaultBranch(safeUrl, { timeoutMs });
    let remoteAccessStatus = probe.ok ? 'ok' : probe.status;
    const defaultBranch = probe.ok && probe.branch ? probe.branch : (localBranch || 'main');
    const branch = explicitBranch || defaultBranch;
    const isDefaultBranch = probe.ok ? branch === defaultBranch : !explicitBranch || branch === defaultBranch;

    if (probe.ok && explicitBranch) {
      const headProbe = await lsRemoteHead(safeUrl, branch, { timeoutMs });
      if (!headProbe.ok) {
        if (headProbe.status === 'branch_not_found') {
          const msg = `远端仓库 ${safeUrl} 不存在目标分支 ${branch}`;
          if (isCascade) {
            warnings.push(`[级联中止] ${msg}`);
            return { ok: false, branchNotFound: true };
          }
          return { ok: false, error: msg };
        }
        remoteAccessStatus = headProbe.status;
      }
    }

    const key = `${normUrl}#${branch}`;
    if (ancestors.has(key)) {
      warnings.push(`[循环依赖] 检测到循环依赖，已终止递归：${key}`);
      return { ok: true, cycle: true };
    }

    const existing = registry.repos.find((r) => r.normalized_url === normUrl && r.branch === branch);
    if (existing) {
      if (existing.archived) {
        warnings.push(`[已归档] 实体 ${existing.id}（${normUrl} @ ${branch}）处于归档状态，保持归档；如需恢复请执行 unarchive ${existing.id}`);
        return { ok: true, entity: existing, alreadyExists: true };
      }
      if (!isCascade && light && localSourceDir) {
        if (!isEntityMaterialized(workspaceRoot, existing) || isEntitySymlink(workspaceRoot, existing)) {
          const linkRes = ensureEntityLocalSymlink(workspaceRoot, existing, localSourceDir);
          if (!linkRes.ok) {
            return { ok: false, error: linkRes.error };
          }
          const linkedTarget = linkRes.target || path.resolve(localSourceDir);
          const localState = loadLocalState(workspaceRoot);
          localState.entities[existing.id] = {
            ...(localState.entities[existing.id] || {}),
            local_link: linkedTarget,
            checked_at: new Date().toISOString(),
          };
          saveLocalState(workspaceRoot, localState);
          warnings.push(`[已软链本机目录] ${existing.id} -> ${linkedTarget}（原目录零侵入）`);
          return { ok: true, entity: existing, alreadyExists: true, upgradedLink: true };
        }
      }
      if (!isCascade) {
        warnings.push(`[幂等跳过] 实体已存在：${existing.id}（${normUrl} @ ${branch}）`);
      }
      return { ok: true, entity: existing, alreadyExists: true };
    }

    const baseName = inferRepoId(safeUrl);
    const candidateId = explicitId
      ? String(explicitId).trim()
      : isDefaultBranch
        ? baseName
        : `${baseName}-${sanitizeBranchForId(branch)}`;

    const idCheck = validateEntityId(candidateId, group);
    if (!idCheck.ok) {
      if (isCascade) {
        warnings.push(`[级联中止] ${idCheck.error}`);
        return { ok: false };
      }
      return { ok: false, error: idCheck.error };
    }

    if (registry.repos.some((r) => r.id === candidateId)) {
      const msg = `实体 ID "${candidateId}" 在工作区中已存在（全局唯一冲突），请使用 --id 指定唯一名称`;
      if (isCascade) {
        warnings.push(`[级联冲突] ${msg}`);
        return { ok: false };
      }
      return { ok: false, error: msg };
    }

    const newEntity = {
      id: candidateId,
      group,
      git_url: safeUrl,
      normalized_url: normUrl,
      branch,
      is_default_branch: isDefaultBranch,
      light: Boolean(light),
      archived: false,
      transitional: Boolean(transitional),
      protected_branches: [],
      added_at: new Date().toISOString(),
    };

    const dirErr = checkDirCollisionWithGroups(registry, newEntity);
    if (dirErr) {
      if (isCascade) {
        warnings.push(`[级联冲突] ${dirErr}`);
        return { ok: false };
      }
      return { ok: false, error: dirErr };
    }

    const targetDir = entityAbsDir(workspaceRoot, newEntity);
    let tookOver = false;
    if (fs.existsSync(targetDir)) {
      if (fs.existsSync(path.join(targetDir, '.git'))) {
        const localInfo = await getLocalRepoInfo(targetDir, { timeoutMs });
        const localNorm = normalizeGitUrl(localInfo.remote_url || '');
        if (
          (localNorm && localNorm === normUrl) ||
          (localSourceDir && normalizeFsPathForCompare(localSourceDir) === normalizeFsPathForCompare(targetDir))
        ) {
          tookOver = true;
          warnings.push(`[接管本地目录] ${entityRelDir(newEntity)} 远端地址一致，已直接接管。`);
        } else {
          const msg = `目录 ${entityRelDir(newEntity)} 已存在其他 Git 仓库（origin=${localInfo.remote_url || '无'}，期望=${safeUrl}），拒绝覆盖`;
          if (isCascade) {
            warnings.push(`[级联拒绝] ${msg}`);
            return { ok: false };
          }
          return { ok: false, error: msg };
        }
      } else {
        const nonBulk = fs.readdirSync(targetDir).filter((n) => n !== '.bulk');
        if (nonBulk.length > 0) {
          const msg = `目录 ${entityRelDir(newEntity)} 已存在非空非 Git 文件（可能与现有仓库组重名），拒绝登记`;
          if (isCascade) {
            warnings.push(`[级联拒绝] ${msg}`);
            return { ok: false };
          }
          return { ok: false, error: msg };
        }
      }
    }

    registry.repos.push(newEntity);
    saveRegistry(workspaceRoot, registry);

    let isLocalSymlinked = false;
    let localLinkTarget = null;
    if (!tookOver && newEntity.light && localSourceDir) {
      const linkRes = ensureEntityLocalSymlink(workspaceRoot, newEntity, localSourceDir);
      if (!linkRes.ok) {
        registry.repos.pop();
        saveRegistry(workspaceRoot, registry);
        return { ok: false, error: linkRes.error };
      }
      isLocalSymlinked = true;
      localLinkTarget = linkRes.target || path.resolve(localSourceDir);
      const localState = loadLocalState(workspaceRoot);
      localState.entities[newEntity.id] = {
        ...(localState.entities[newEntity.id] || {}),
        local_link: localLinkTarget,
        checked_at: new Date().toISOString(),
      };
      saveLocalState(workspaceRoot, localState);
    } else {
      ensureStubAndBulkLink(workspaceRoot, newEntity);
    }

    writeProfileSkeleton(workspaceRoot, newEntity);
    added.push({ ...newEntity, tookOver, isCascade, localSymlinked: isLocalSymlinked });

    if (!tookOver && !isLocalSymlinked && remoteAccessStatus === 'no_access') {
      const localState = loadLocalState(workspaceRoot);
      localState.entities[newEntity.id] = {
        access: 'no_access',
        checked_at: new Date().toISOString(),
        error: probe.error || '无权限访问远端仓库',
      };
      saveLocalState(workspaceRoot, localState);
      warnings.push(`[无权限空壳] ${newEntity.id} 无远端访问权限，已保留空壳并停止该支递归。`);
      return { ok: true, entity: newEntity, noAccess: true };
    }

    // 显式 --real（非轻量）且未本地接管时，立即干净克隆进项目集目录（绝不改动原本地目录）
    if (!tookOver && !newEntity.light) {
      if (fs.existsSync(targetDir)) {
        removeBulkLinkIfPresent(targetDir);
        const rest = fs.readdirSync(targetDir);
        if (rest.length === 0) {
          fs.rmdirSync(targetDir);
        }
      }
      fs.mkdirSync(path.dirname(targetDir), { recursive: true });
      const cloneRes = await runGit(['clone', '--branch', branch, '--', safeUrl, targetDir], { timeoutMs });
      if (!cloneRes.ok) {
        const st = classifyGitError(cloneRes.stderr, cloneRes.killed);
        ensureStubAndBulkLink(workspaceRoot, newEntity);
        const localState = loadLocalState(workspaceRoot);
        localState.entities[newEntity.id] = {
          access: st,
          checked_at: new Date().toISOString(),
          error: cloneRes.stderr.trim() || st,
        };
        saveLocalState(workspaceRoot, localState);
        warnings.push(`[克隆降级空壳] ${newEntity.id} 克隆失败（${st}），已保留空壳：${cloneRes.stderr.trim()}`);
        if (st === 'no_access') {
          return { ok: true, entity: newEntity, noAccess: true };
        }
      } else {
        ensureStubAndBulkLink(workspaceRoot, newEntity);
        ensureGitExcludeBulk(targetDir);
      }
    }

    const extracted = await extractEntityTwoFiles(workspaceRoot, newEntity, { timeoutMs });
    if (!extracted.ok) {
      const localState = loadLocalState(workspaceRoot);
      localState.entities[newEntity.id] = {
        ...(isLocalSymlinked && localLinkTarget ? { local_link: localLinkTarget } : {}),
        access: extracted.status,
        checked_at: new Date().toISOString(),
        error: extracted.error || extracted.status,
      };
      saveLocalState(workspaceRoot, localState);
      warnings.push(`[提取跳过] ${newEntity.id}（${extracted.status}）：${extracted.error || ''}`);
      return { ok: true, entity: newEntity, extractFailed: true };
    }

    if (!opts.noCascade) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(key);

      for (const depFile of extracted.dependencies || []) {
        const parsed = parseDependencyFile(depFile.content, depFile.fileName);
        if (parsed.scope !== '作用域内') continue;
        if (parsed.has_credentials || !parsed.git_url) {
          warnings.push(`[级联跳过] ${newEntity.id}/${depFile.fileName} 仓库地址缺失或含凭据，已跳过级联。`);
          continue;
        }
        try {
          assertSafeGitArg(parsed.git_url, '依赖仓库地址');
          if (parsed.branch) assertSafeGitArg(parsed.branch, '依赖目标分支');
        } catch (err) {
          warnings.push(`[级联拒绝] ${newEntity.id}/${depFile.fileName}: ${err.message}`);
          continue;
        }

        const depNorm = parsed.normalized_url;

        // 先做本地已登记/归档与祖先循环预检（零外网请求）
        const localRegHit = parsed.branch
          ? registry.repos.find((r) => r.normalized_url === depNorm && r.branch === parsed.branch)
          : registry.repos.find((r) => r.normalized_url === depNorm && r.is_default_branch);

        if (localRegHit) {
          const hitKey = `${depNorm}#${localRegHit.branch}`;
          if (nextAncestors.has(hitKey)) {
            warnings.push(`[循环依赖] ${newEntity.id} -> ${parsed.upstream_name}（${hitKey}）形成循环依赖，已终止递归。`);
          } else if (localRegHit.archived) {
            warnings.push(`[已归档上游] ${newEntity.id} 依赖已归档实体 ${localRegHit.id}，保持归档状态。`);
          }
          continue;
        }

        // 严格先于任何外网探测（probeDefaultBranch）执行白名单 fail-closed 拦截！
        if (!matchesCascadeAllowlist(parsed.git_url, depNorm, config.cascade_allowlist)) {
          warnings.push(
            `[白名单拦截] 发现未登记作用域内依赖 ${parsed.upstream_name}（${parsed.git_url}），因 cascade_allowlist 为空或未匹配，已 fail-closed 拒绝自动级联；请配置 .bulk/config.yaml 白名单或手动执行 add。`,
          );
          continue;
        }

        // 白名单放行后才探测远端默认分支
        const depBranchProbe = parsed.branch ? null : await probeDefaultBranch(parsed.git_url, { timeoutMs });
        const depBranch = parsed.branch || (depBranchProbe?.ok && depBranchProbe.branch ? depBranchProbe.branch : 'main');
        const depKey = `${depNorm}#${depBranch}`;

        if (nextAncestors.has(depKey)) {
          warnings.push(`[循环依赖] ${newEntity.id} -> ${parsed.upstream_name}（${depKey}）形成循环依赖，已终止递归。`);
          continue;
        }

        const alreadyReg = registry.repos.find((r) => r.normalized_url === depNorm && r.branch === depBranch);
        if (alreadyReg) {
          if (alreadyReg.archived) {
            warnings.push(`[已归档上游] ${newEntity.id} 依赖已归档实体 ${alreadyReg.id}，保持归档状态。`);
          }
          continue;
        }

        await registerOne(parsed.git_url, {
          group: '',
          explicitBranch: parsed.branch || null,
          explicitId: null,
          light: effectiveLight,
          transitional: false,
          isCascade: true,
          ancestors: nextAncestors,
        });
      }
    }

    return { ok: true, entity: newEntity };
  }

  const primary = await registerOne(resolvedInput.gitUrl, {
    group: gv.group,
    explicitBranch: opts.branch || null,
    explicitId: opts.id || null,
    light: effectiveLight,
    transitional: Boolean(opts.transitional),
    isCascade: false,
    localSourceDir: resolvedInput.localSourceDir,
    localBranch: resolvedInput.localBranch,
    ancestors: new Set(),
  });

  if (!primary.ok) {
    return { ok: false, error: primary.error, warnings, added };
  }

  await extractAndUpdateSummary(workspaceRoot, added.length > 0 ? added : [primary.entity], {
    source: opts.source || 'local',
    timeoutMs,
  });

  return {
    ok: true,
    entity: primary.entity,
    alreadyExists: Boolean(primary.alreadyExists),
    upgradedLink: Boolean(primary.upgradedLink),
    added,
    warnings,
  };
}

export function removeEntity(workspaceRoot, entityId) {
  const registry = loadRegistry(workspaceRoot);
  const idx = registry.repos.findIndex((r) => r.id === entityId);
  if (idx === -1) {
    return { ok: false, error: `未找到实体：${entityId}` };
  }
  const entity = registry.repos[idx];
  const warnings = [];

  const summary = loadSummary(workspaceRoot);
  const activeDependents = [];
  for (const r of registry.repos) {
    if (r.id === entityId || r.archived) continue;
    const entry = summary.entities[r.id];
    if (!entry || !Array.isArray(entry.deps)) continue;
    if (entry.deps.some((d) => d.scope === '作用域内' && d.target_id === entityId)) {
      activeDependents.push(r.id);
    }
  }
  if (activeDependents.length > 0) {
    warnings.push(`[依赖告警] 实体 ${entityId} 仍被活跃实体依赖：${activeDependents.join(', ')}`);
  }

  registry.repos.splice(idx, 1);
  saveRegistry(workspaceRoot, registry);

  const repoMetaDir = path.dirname(profilePath(workspaceRoot, entityId));
  fs.rmSync(repoMetaDir, { recursive: true, force: true });

  const dir = entityAbsDir(workspaceRoot, entity);
  const isLink = isEntitySymlink(workspaceRoot, entity);
  let preservedDir = null;
  let removedSymlink = null;
  if (isLink) {
    removeDirSymlink(dir);
    removedSymlink = entityRelDir(entity);
  } else if (fs.existsSync(dir)) {
    removeBulkLinkIfPresent(dir);
    preservedDir = entityRelDir(entity);
  }

  delete summary.entities[entityId];
  recomputeSummaryMetrics(workspaceRoot, registry, summary);
  saveSummary(workspaceRoot, summary);
  renderStatusMarkdown(workspaceRoot, registry, summary);

  const localState = loadLocalState(workspaceRoot);
  delete localState.entities[entityId];
  saveLocalState(workspaceRoot, localState);

  return {
    ok: true,
    id: entityId,
    preservedDir,
    removedSymlink,
    activeDependents,
    warnings,
  };
}

export function setEntityArchived(workspaceRoot, entityId, archived) {
  const registry = loadRegistry(workspaceRoot);
  const entity = registry.repos.find((r) => r.id === entityId);
  if (!entity) {
    return { ok: false, error: `未找到实体：${entityId}` };
  }
  entity.archived = Boolean(archived);
  saveRegistry(workspaceRoot, registry);

  const summary = loadSummary(workspaceRoot);
  if (summary.entities[entityId]) {
    summary.entities[entityId].archived = Boolean(archived);
  }
  recomputeSummaryMetrics(workspaceRoot, registry, summary);
  saveSummary(workspaceRoot, summary);
  renderStatusMarkdown(workspaceRoot, registry, summary);

  return { ok: true, id: entityId, archived: entity.archived };
}

export async function refreshWorkspace(workspaceRoot, opts = {}) {
  const config = loadConfig(workspaceRoot);
  const timeoutMs = (opts.timeout || config.sync.timeout_seconds || 30) * 1000;
  const registry = loadRegistry(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group, entityId: opts.entityId });

  const metaNotice = await checkMetaRepoHeaderNotice(workspaceRoot, { timeoutMs: Math.min(timeoutMs, 5000) });

  for (const entity of targets) {
    if (entity.archived) continue;
    ensureStubAndBulkLink(workspaceRoot, entity);
    writeProfileSkeleton(workspaceRoot, entity);
  }

  const { summary, results } = await extractAndUpdateSummary(workspaceRoot, targets, {
    source: opts.source || 'local',
    timeoutMs,
  });

  return {
    ok: true,
    metaNotice: metaNotice.notice,
    refreshed_at: summary.refreshed_at,
    refresh_source: summary.refresh_source,
    results,
  };
}

export async function pullWorkspace(workspaceRoot, opts = {}) {
  const config = loadConfig(workspaceRoot);
  const timeoutMs = (opts.timeout || config.sync.timeout_seconds || 30) * 1000;
  const concurrency = config.sync?.concurrency || 6;
  const registry = loadRegistry(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group, entityId: opts.entityId });
  const localState = loadLocalState(workspaceRoot);

  const metaNotice = await checkMetaRepoHeaderNotice(workspaceRoot, { timeoutMs: Math.min(timeoutMs, 5000) });

  // 按 config.sync.concurrency 有界并发拉取，保持报告与摘要确定性顺序
  const outcomes = await mapWithConcurrency(targets, concurrency, async (entity) => {
    if (entity.archived) {
      return {
        reportItem: { id: entity.id, group: entity.group || '/', action: 'skipped_archived', reason: '已归档' },
      };
    }

    const dir = entityAbsDir(workspaceRoot, entity);
    const isLink = isEntitySymlink(workspaceRoot, entity);

    if (entity.light && !opts.materialize) {
      ensureStubAndBulkLink(workspaceRoot, entity);
      return {
        reportItem: {
          id: entity.id,
          group: entity.group || '/',
          action: 'light_refreshed',
          reason: isLink ? '轻量模式（本机软链，仅刷元信息）' : '轻量模式（仅刷元信息）',
        },
        needsRefresh: true,
      };
    }

    if (isLink && !opts.materialize) {
      return {
        reportItem: {
          id: entity.id,
          group: entity.group || '/',
          action: 'skipped_symlink',
          reason: '本机软链模式（跳过拉取保护原目录，加 --materialize 可克隆独立实仓）',
        },
        needsRefresh: true,
      };
    }

    if (isLink || !isEntityMaterialized(workspaceRoot, entity)) {
      let safeUrl;
      let safeBranch;
      try {
        safeUrl = assertSafeGitArg(entity.git_url, '仓库地址');
        safeBranch = assertSafeGitArg(entity.branch, '目标分支');
      } catch (err) {
        const prevLink = isLink ? localState.entities[entity.id]?.local_link : undefined;
        return {
          reportItem: { id: entity.id, group: entity.group || '/', action: 'skipped_error', reason: err.message },
          localStateUpdate: {
            ...(prevLink ? { local_link: prevLink } : {}),
            access: 'error',
            checked_at: new Date().toISOString(),
            error: err.message,
          },
        };
      }

      let origLinkTarget = null;
      if (isLink) {
        try {
          origLinkTarget = readSymlinkTarget(dir);
        } catch {
          origLinkTarget = localState.entities[entity.id]?.local_link || null;
        }
      }

      const probe = await lsRemoteHead(safeUrl, safeBranch, { timeoutMs });
      if (!probe.ok) {
        if (!isLink) {
          ensureStubAndBulkLink(workspaceRoot, entity);
        }
        const action =
          probe.status === 'no_access'
            ? 'skipped_no_access'
            : probe.status === 'timeout'
              ? 'skipped_timeout'
              : 'skipped_error';
        const prevLink = isLink ? (localState.entities[entity.id]?.local_link || origLinkTarget) : undefined;
        return {
          reportItem: {
            id: entity.id,
            group: entity.group || '/',
            action,
            reason: probe.status === 'no_access' ? '无权限（保留空壳与已有摘要）' : probe.error || probe.status,
          },
          localStateUpdate: {
            ...(prevLink ? { local_link: prevLink } : {}),
            access: probe.status,
            checked_at: new Date().toISOString(),
            error: probe.error,
          },
        };
      }

      if (!isLink && fs.existsSync(dir)) {
        const nonBulk = fs.readdirSync(dir).filter((n) => n !== '.bulk');
        if (nonBulk.length > 0) {
          return {
            reportItem: {
              id: entity.id,
              group: entity.group || '/',
              action: 'skipped_error',
              reason: `目录 ${entityRelDir(entity)} 非空且非 Git 仓库，已跳过保护现场`,
            },
          };
        }
      }

      const tmpRoot = tmpBaseDir(workspaceRoot);
      fs.mkdirSync(tmpRoot, { recursive: true });
      const stagingDir = path.join(
        tmpRoot,
        `materialize-${entity.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      );
      let movedToTarget = false;

      try {
        const cloneRes = await runGit(['clone', '--branch', safeBranch, '--', safeUrl, stagingDir], { timeoutMs });
        if (!cloneRes.ok) {
          const st = classifyGitError(cloneRes.stderr, cloneRes.killed);
          if (!isLink) {
            ensureStubAndBulkLink(workspaceRoot, entity);
          }
          const action =
            st === 'no_access'
              ? 'skipped_no_access'
              : st === 'timeout'
                ? 'skipped_timeout'
                : 'skipped_error';
          const prevLink = isLink ? (localState.entities[entity.id]?.local_link || origLinkTarget) : undefined;
          return {
            reportItem: { id: entity.id, group: entity.group || '/', action, reason: cloneRes.stderr.trim() || st },
            localStateUpdate: {
              ...(prevLink ? { local_link: prevLink } : {}),
              access: st,
              checked_at: new Date().toISOString(),
              error: cloneRes.stderr.trim(),
            },
          };
        }

        try {
          if (isLink) {
            removeDirSymlink(dir);
          } else if (fs.existsSync(dir)) {
            removeBulkLinkIfPresent(dir);
            fs.rmdirSync(dir);
          }
          fs.mkdirSync(path.dirname(dir), { recursive: true });
          fs.renameSync(stagingDir, dir);
          movedToTarget = true;
        } catch (moveErr) {
          if (isLink && origLinkTarget) {
            try {
              ensureEntityLocalSymlink(workspaceRoot, entity, origLinkTarget);
            } catch {
              // ignore restore failure
            }
          }
          const prevLink = isLink ? (localState.entities[entity.id]?.local_link || origLinkTarget) : undefined;
          return {
            reportItem: {
              id: entity.id,
              group: entity.group || '/',
              action: 'skipped_error',
              reason: `实体化移入目录失败：${moveErr.message}`,
            },
            localStateUpdate: {
              ...(prevLink ? { local_link: prevLink } : {}),
              access: 'error',
              checked_at: new Date().toISOString(),
              error: moveErr.message,
            },
          };
        }
      } finally {
        if (!movedToTarget) {
          fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        }
      }

      ensureStubAndBulkLink(workspaceRoot, entity);
      ensureGitExcludeBulk(dir);
      return {
        reportItem: { id: entity.id, group: entity.group || '/', action: 'cloned', reason: `已克隆 ${entity.branch}` },
        needsRefresh: true,
        clearLight: Boolean(entity.light && opts.materialize),
        clearLocalLink: isLink,
      };
    }

    const info = await getLocalRepoInfo(dir, { timeoutMs });
    if (info.dirty) {
      return {
        reportItem: { id: entity.id, group: entity.group || '/', action: 'skipped_dirty', reason: '存在未提交改动' },
      };
    }
    if (info.branch !== entity.branch) {
      return {
        reportItem: {
          id: entity.id,
          group: entity.group || '/',
          action: 'skipped_wrong_branch',
          reason: `当前签出分支 ${info.branch} ≠ 目标分支 ${entity.branch}`,
        },
      };
    }

    const safeBranch = assertSafeGitArg(entity.branch, '目标分支');
    const fetchRes = await runGit(['fetch', 'origin', '--', safeBranch], { cwd: dir, timeoutMs });
    if (!fetchRes.ok) {
      const st = classifyGitError(fetchRes.stderr, fetchRes.killed);
      const action =
        st === 'no_access'
          ? 'skipped_no_access'
          : st === 'timeout'
            ? 'skipped_timeout'
            : 'skipped_error';
      return {
        reportItem: { id: entity.id, group: entity.group || '/', action, reason: fetchRes.stderr.trim() || st },
        localStateUpdate:
          st === 'no_access'
            ? { access: 'no_access', checked_at: new Date().toISOString(), error: fetchRes.stderr.trim() }
            : null,
      };
    }

    const lr = await runGit(['rev-list', '--left-right', '--count', 'HEAD...FETCH_HEAD'], { cwd: dir, timeoutMs });
    let ahead = 0;
    let behind = 0;
    if (lr.ok) {
      const parts = lr.stdout.trim().split(/\s+/);
      ahead = Number(parts[0]) || 0;
      behind = Number(parts[1]) || 0;
    }

    if (behind === 0) {
      ensureStubAndBulkLink(workspaceRoot, entity);
      return {
        reportItem: { id: entity.id, group: entity.group || '/', action: 'up_to_date', reason: '无变化' },
        needsRefresh: true,
      };
    }

    if (ahead > 0 && behind > 0) {
      return {
        reportItem: {
          id: entity.id,
          group: entity.group || '/',
          action: 'skipped_conflict',
          reason: `本地领先 ${ahead} 且远端领先 ${behind}（分叉冲突，保留现场）`,
        },
      };
    }

    const mergeRes = await runGit(['merge', '--ff-only', 'FETCH_HEAD'], { cwd: dir, timeoutMs });
    if (!mergeRes.ok) {
      return {
        reportItem: {
          id: entity.id,
          group: entity.group || '/',
          action: 'skipped_conflict',
          reason: `无法快进合并：${mergeRes.stderr.trim()}`,
        },
      };
    }

    ensureStubAndBulkLink(workspaceRoot, entity);
    return {
      reportItem: { id: entity.id, group: entity.group || '/', action: 'updated', reason: `快进更新 ${behind} 提交` },
      needsRefresh: true,
    };
  });

  const report = [];
  const toRefresh = [];
  let registryDirty = false;

  for (let i = 0; i < targets.length; i++) {
    const entity = targets[i];
    const out = outcomes[i];
    report.push(out.reportItem);
    if (out.localStateUpdate) {
      localState.entities[entity.id] = out.localStateUpdate;
    }
    if (out.clearLocalLink && localState.entities[entity.id]) {
      delete localState.entities[entity.id].local_link;
    }
    if (out.clearLight) {
      entity.light = false;
      registryDirty = true;
    }
    if (out.needsRefresh) {
      toRefresh.push(entity);
    }
  }

  if (registryDirty) {
    saveRegistry(workspaceRoot, registry);
  }
  saveLocalState(workspaceRoot, localState);

  const refreshRes = await extractAndUpdateSummary(workspaceRoot, toRefresh, {
    source: opts.source || 'local',
    timeoutMs,
  });

  for (const r of refreshRes.results) {
    if (r.status === 'no_access') {
      const item = report.find((x) => x.id === r.id && x.action === 'light_refreshed');
      if (item) {
        item.action = 'skipped_no_access';
        item.reason = '无权限（轻量空壳，保留已有摘要）';
      }
    }
  }

  return {
    ok: true,
    metaNotice: metaNotice.notice,
    refreshed_at: refreshRes.summary.refreshed_at,
    refresh_source: refreshRes.summary.refresh_source,
    report,
  };
}

function isProtectedBranchLocally(workspaceRoot, entity, config) {
  if ((config.protected_branches || []).includes(entity.branch)) {
    return { protected: true, reason: '受保护分支（.bulk/config.yaml 显式清单）' };
  }
  if ((entity.protected_branches || []).includes(entity.branch)) {
    return { protected: true, reason: '受保护分支（实体保护分支清单）' };
  }
  const dir = entityAbsDir(workspaceRoot, entity);
  const agentsPath = path.join(dir, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    const mg = parseAgentsMergeGate(fs.readFileSync(agentsPath, 'utf8'));
    if (mg === 'pr') {
      return { protected: true, reason: '受保护分支（子仓 AGENTS.md merge-gate="pr"）' };
    }
  }
  return { protected: false, reason: null };
}

export async function pushWorkspace(workspaceRoot, opts = {}) {
  const config = loadConfig(workspaceRoot);
  const timeoutMs = (opts.timeout || config.sync.timeout_seconds || 30) * 1000;
  const registry = loadRegistry(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group, entityId: opts.entityId });

  const valResult = await validateWorkspace(workspaceRoot, { group: opts.group, entityId: opts.entityId });
  const precheck = [];

  for (const entity of targets) {
    const vStatus = valResult.perEntityStatus?.[entity.id] || '通过';

    if (entity.archived) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: '已归档' });
      continue;
    }
    if (entity.light || isEntitySymlink(workspaceRoot, entity)) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: '轻量模式（软链/空壳，不执行批量推送）' });
      continue;
    }
    if (!isEntityMaterialized(workspaceRoot, entity)) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: '未拉取空壳' });
      continue;
    }

    const dir = entityAbsDir(workspaceRoot, entity);
    const info = await getLocalRepoInfo(dir, { timeoutMs });
    if (info.dirty) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: '存在未提交改动' });
      continue;
    }
    if (info.branch !== entity.branch) {
      precheck.push({
        id: entity.id,
        branch: entity.branch,
        ahead: 0,
        validationStatus: vStatus,
        eligible: false,
        skipReason: `当前签出非目标分支(${info.branch})`,
      });
      continue;
    }

    const prot = isProtectedBranchLocally(workspaceRoot, entity, config);
    if (prot.protected) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: prot.reason });
      continue;
    }

    const remote = await checkRemoteBehindAhead(dir, entity.branch, { timeoutMs });
    if (!remote.ok) {
      const reason =
        remote.status === 'no_access'
          ? '无权限'
          : remote.status === 'timeout'
            ? '网络超时'
            : remote.error || remote.status;
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: reason });
      continue;
    }
    if (remote.behind > 0) {
      precheck.push({
        id: entity.id,
        branch: entity.branch,
        ahead: remote.ahead,
        validationStatus: vStatus,
        eligible: false,
        skipReason: `远端领先（${remote.behind} 提交）`,
      });
      continue;
    }
    if (remote.ahead === 0) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: '无待推提交' });
      continue;
    }

    if (vStatus === '失败' && !opts.forceInvalid) {
      precheck.push({
        id: entity.id,
        branch: entity.branch,
        ahead: remote.ahead,
        validationStatus: '失败',
        eligible: false,
        skipReason: '[标红跳过] 本地校验失败（加 --force-invalid 强制推送）',
      });
      continue;
    }

    precheck.push({
      id: entity.id,
      branch: entity.branch,
      ahead: remote.ahead,
      validationStatus: vStatus,
      eligible: true,
      skipReason: null,
    });
  }

  const eligibleList = precheck.filter((p) => p.eligible);
  let precheckPrinted = false;

  const isInteractive = Boolean(opts.isTTY ?? process.stdin.isTTY);
  if (!opts.yes) {
    if (!isInteractive) {
      return {
        ok: true,
        dryRunNonInteractive: true,
        cancelled: false,
        precheckPrinted: false,
        precheck,
        results: [],
        notice: '非交互终端未传 --yes，已仅输出预检清单并安全退出，未执行任何推送。',
      };
    }
    if (eligibleList.length === 0) {
      return {
        ok: true,
        dryRunNonInteractive: false,
        cancelled: false,
        precheckPrinted: false,
        precheck,
        results: [],
        notice: '无可推送实体。',
      };
    }
    if (opts.onPrecheckPrint) {
      opts.onPrecheckPrint(precheck);
      precheckPrinted = true;
    }
    const confirm = opts.confirmFn || askYesNo;
    const confirmed = await confirm(`确认推送以上 ${eligibleList.length} 个实体？(y/N) `);
    if (!confirmed) {
      return {
        ok: true,
        dryRunNonInteractive: false,
        cancelled: true,
        precheckPrinted,
        precheck,
        results: [],
        notice: '已取消推送。',
      };
    }
  }

  const results = [];
  for (const item of precheck) {
    if (!item.eligible) {
      results.push({ id: item.id, action: 'skipped', reason: item.skipReason, validationStatus: item.validationStatus });
      continue;
    }
    const entity = targets.find((r) => r.id === item.id);
    const dir = entityAbsDir(workspaceRoot, entity);
    const safeBranch = assertSafeGitArg(entity.branch, '目标分支');
    const pushRes = await runGit(['push', 'origin', '--', safeBranch], { cwd: dir, timeoutMs });
    if (pushRes.ok) {
      results.push({ id: item.id, action: 'pushed', reason: `已推送 ${item.ahead} 提交至 ${entity.branch}`, validationStatus: item.validationStatus });
    } else {
      const st = classifyGitError(pushRes.stderr, pushRes.killed);
      const reason =
        st === 'protected_rejected'
          ? '受保护分支（远端拒收）'
          : st === 'remote_ahead'
            ? '远端领先（被拒收）'
            : st === 'no_access'
              ? '无权限'
              : st === 'timeout'
                ? '网络超时'
                : pushRes.stderr.trim() || st;
      results.push({ id: item.id, action: `skipped_${st}`, reason, validationStatus: item.validationStatus });
    }
  }

  return {
    ok: true,
    dryRunNonInteractive: false,
    cancelled: false,
    precheckPrinted,
    precheck,
    results,
  };
}

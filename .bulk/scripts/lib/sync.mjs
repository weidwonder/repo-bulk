import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  extractAndUpdateSummary,
  extractEntityTwoFiles,
  recomputeSummaryMetrics,
  renderStatusMarkdown,
} from './extract.mjs';
import {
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
import { parseAgentsMergeGate, parseDependencyFile } from './parsers.mjs';
import {
  ensureGitExcludeBulk,
  ensureStubAndBulkLink,
  entityAbsDir,
  entityRelDir,
  filterEntitiesByScope,
  isEntityMaterialized,
  isReservedTopName,
  loadConfig,
  loadLocalState,
  loadRegistry,
  loadSummary,
  normalizeGroupPath,
  profilePath,
  removeBulkLinkIfPresent,
  saveLocalState,
  saveRegistry,
  saveSummary,
  updateProfileGroup,
  validateEntityId,
  validateGroupPath,
  writeProfileSkeleton,
} from './store.mjs';
import { validateWorkspace } from './validate.mjs';

/**
 * 级联白名单校验（严格 fail-closed：白名单为空直接返回 false）
 */
export function matchesCascadeAllowlist(gitUrl, normalizedUrl, allowlist) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return false;
  const normTarget = String(normalizedUrl || '').toLowerCase();
  const rawTarget = String(gitUrl || '').replace(/\\/g, '/').toLowerCase();

  for (const rawPat of allowlist) {
    if (!rawPat || typeof rawPat !== 'string') continue;
    let pat = rawPat.trim();
    if (!pat) continue;
    const isWildcard = pat.endsWith('*');
    if (isWildcard) pat = pat.slice(0, -1).replace(/\/+$/, '');

    const normPat = normalizeGitUrl(pat).toLowerCase();
    const cleanPat = pat.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

    if (normTarget === normPat || normTarget.startsWith(`${normPat}/`)) return true;
    if (normTarget === cleanPat || normTarget.startsWith(`${cleanPat}/`)) return true;
    if (rawTarget === cleanPat || rawTarget.startsWith(`${cleanPat}/`)) return true;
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

  // 收集登记表中的全部组及其祖先组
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

  // 扫描物理空组目录（跳过保留名与已登记实体目录）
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

  // 检查目标位置是否与已有实体或组重名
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

  // 移动保护：存在未提交改动或活跃 worktree 时阻止移动
  if (isEntityMaterialized(workspaceRoot, entity)) {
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

  if (fs.existsSync(destDir)) {
    const entries = fs.readdirSync(destDir).filter((n) => n !== '.bulk');
    if (entries.length > 0) {
      return { ok: false, error: `目标目录已存在且非空：${destRel}` };
    }
    fs.rmSync(destDir, { recursive: true, force: true });
  }

  // 执行物理移动并更新软链深度、registry、profile 与 summary
  if (fs.existsSync(srcDir)) {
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

/**
 * 精准登记子项目（支持嵌套组、分身、轻量模式、本地接管与白名单保护自动级联引入）。
 */
export async function addEntity(workspaceRoot, rawUrl, opts = {}) {
  const warnings = [];
  const added = [];
  const config = loadConfig(workspaceRoot);
  const timeoutMs = (opts.timeout || config.sync.timeout_seconds || 30) * 1000;

  if (!rawUrl || !String(rawUrl).trim()) {
    return { ok: false, error: '请提供远端仓库地址', warnings, added };
  }
  const gitUrl = String(rawUrl).trim();
  if (hasCredentialsInUrl(gitUrl)) {
    return {
      ok: false,
      error: `拒绝登记含明文账号/密码/Token 凭据的仓库地址：${gitUrl}`,
      warnings,
      added,
    };
  }

  const registry = loadRegistry(workspaceRoot);
  const gv = validateGroupPath(opts.group || '', workspaceRoot, registry);
  if (!gv.ok) {
    return { ok: false, error: gv.error, warnings, added };
  }

  const visitedKeys = new Set();

  async function registerOne(url, {
    group = '',
    explicitBranch = null,
    explicitId = null,
    light = false,
    transitional = false,
    isCascade = false,
    ancestors = new Set(),
  }) {
    if (hasCredentialsInUrl(url)) {
      const msg = `拒绝含明文凭据的仓库地址：${url}`;
      if (isCascade) {
        warnings.push(`[级联拒绝] ${msg}`);
        return { ok: false, cascaded: false };
      }
      return { ok: false, error: msg };
    }

    const normUrl = normalizeGitUrl(url);
    const probe = await probeDefaultBranch(url, { timeoutMs });
    let remoteAccessStatus = probe.ok ? 'ok' : probe.status;
    const defaultBranch = probe.ok && probe.branch ? probe.branch : 'main';
    const branch = explicitBranch || defaultBranch;
    const isDefaultBranch = probe.ok ? branch === defaultBranch : !explicitBranch || branch === 'main';

    // 若指定了非默认分支且远端可达，验证分支存在
    if (probe.ok && explicitBranch) {
      const headProbe = await lsRemoteHead(url, branch, { timeoutMs });
      if (!headProbe.ok) {
        if (headProbe.status === 'branch_not_found') {
          const msg = `远端仓库 ${url} 不存在目标分支 ${branch}`;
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

    // 幂等去重：同一 (normalized_url, branch)
    const existing = registry.repos.find((r) => r.normalized_url === normUrl && r.branch === branch);
    if (existing) {
      if (existing.archived) {
        warnings.push(`[已归档] 实体 ${existing.id}（${normUrl} @ ${branch}）处于归档状态，保持归档；如需恢复请执行 unarchive ${existing.id}`);
        return { ok: true, entity: existing, alreadyExists: true };
      }
      if (!isCascade) {
        warnings.push(`[幂等跳过] 实体已存在：${existing.id}（${normUrl} @ ${branch}）`);
      }
      return { ok: true, entity: existing, alreadyExists: true };
    }

    // 实体 ID 生成与全局唯一校验
    const baseName = inferRepoId(url);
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
      git_url: url,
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

    // 检查本地是否已存在目录（如 remove 后重新 add 接管）
    const targetDir = entityAbsDir(workspaceRoot, newEntity);
    let tookOver = false;
    if (fs.existsSync(targetDir)) {
      if (fs.existsSync(path.join(targetDir, '.git'))) {
        const localInfo = await getLocalRepoInfo(targetDir, { timeoutMs });
        const localNorm = normalizeGitUrl(localInfo.remote_url || '');
        if (localNorm && localNorm === normUrl) {
          tookOver = true;
          warnings.push(`[接管本地目录] ${entityRelDir(newEntity)} 远端地址一致，已直接接管。`);
        } else {
          const msg = `目录 ${entityRelDir(newEntity)} 已存在其他 Git 仓库（origin=${localInfo.remote_url || '无'}，期望=${url}），拒绝覆盖`;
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

    // 写入登记表、空壳/软链与集中定位卡骨架
    registry.repos.push(newEntity);
    saveRegistry(workspaceRoot, registry);
    ensureStubAndBulkLink(workspaceRoot, newEntity);
    writeProfileSkeleton(workspaceRoot, newEntity);
    added.push({ ...newEntity, tookOver, isCascade });

    // 若本地未物化且远端无权限，建无权限空壳并停止该支递归
    if (!tookOver && remoteAccessStatus === 'no_access') {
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

    // 定向提取 2 类文件
    const extracted = await extractEntityTwoFiles(workspaceRoot, newEntity, { timeoutMs });
    if (!extracted.ok) {
      const localState = loadLocalState(workspaceRoot);
      localState.entities[newEntity.id] = {
        access: extracted.status,
        checked_at: new Date().toISOString(),
        error: extracted.error || extracted.status,
      };
      saveLocalState(workspaceRoot, localState);
      warnings.push(`[提取跳过] ${newEntity.id}（${extracted.status}）：${extracted.error || ''}`);
      return { ok: true, entity: newEntity, extractFailed: true };
    }

    // 级联引入作用域内依赖
    if (!opts.noCascade) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(key);
      visitedKeys.add(key);

      for (const depFile of extracted.dependencies || []) {
        const parsed = parseDependencyFile(depFile.content, depFile.fileName);
        if (parsed.scope !== '作用域内') continue;
        if (parsed.has_credentials || !parsed.git_url) {
          warnings.push(`[级联跳过] ${newEntity.id}/${depFile.fileName} 仓库地址缺失或含凭据，已跳过级联。`);
          continue;
        }
        const depNorm = parsed.normalized_url;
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

        // 白名单 fail-closed 校验
        if (!matchesCascadeAllowlist(parsed.git_url, depNorm, config.cascade_allowlist)) {
          warnings.push(
            `[白名单拦截] 发现未登记作用域内依赖 ${parsed.upstream_name}（${parsed.git_url}），因 cascade_allowlist 为空或未匹配，已 fail-closed 拒绝自动级联；请配置 .bulk/config.yaml 白名单或手动执行 add。`,
          );
          continue;
        }

        // 自动级联引入的新实体默认落于工作区根目录（group: ''）
        await registerOne(parsed.git_url, {
          group: '',
          explicitBranch: parsed.branch || null,
          explicitId: null,
          light: false,
          transitional: false,
          isCascade: true,
          ancestors: nextAncestors,
        });
      }
    }

    return { ok: true, entity: newEntity };
  }

  const primary = await registerOne(gitUrl, {
    group: gv.group,
    explicitBranch: opts.branch || null,
    explicitId: opts.id || null,
    light: Boolean(opts.light),
    transitional: Boolean(opts.transitional),
    isCascade: false,
    ancestors: new Set(),
  });

  if (!primary.ok) {
    return { ok: false, error: primary.error, warnings, added };
  }

  // 刷新摘要与 STATUS.md
  await extractAndUpdateSummary(workspaceRoot, added.length > 0 ? added : [primary.entity], {
    source: opts.source || 'local',
    timeoutMs,
  });

  return {
    ok: true,
    entity: primary.entity,
    alreadyExists: Boolean(primary.alreadyExists),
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

  // 检查是否仍被活跃实体依赖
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

  // 1) 从 registry 移除
  registry.repos.splice(idx, 1);
  saveRegistry(workspaceRoot, registry);

  // 2) 删除集中定位卡目录 .bulk/repos/<id>/
  const repoMetaDir = path.dirname(profilePath(workspaceRoot, entityId));
  fs.rmSync(repoMetaDir, { recursive: true, force: true });

  // 3) 移除本地目录中的 .bulk 软链，但保留本地源码目录
  const dir = entityAbsDir(workspaceRoot, entity);
  if (fs.existsSync(dir)) {
    removeBulkLinkIfPresent(dir);
  }

  // 4) 更新 summary 与本机 state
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
    preservedDir: fs.existsSync(dir) ? entityRelDir(entity) : null,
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
  const registry = loadRegistry(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group, entityId: opts.entityId });
  const localState = loadLocalState(workspaceRoot);

  const metaNotice = await checkMetaRepoHeaderNotice(workspaceRoot, { timeoutMs: Math.min(timeoutMs, 5000) });

  const report = [];
  const toRefresh = [];
  let registryDirty = false;

  for (const entity of targets) {
    if (entity.archived) {
      report.push({ id: entity.id, group: entity.group || '/', action: 'skipped_archived', reason: '已归档' });
      continue;
    }

    // 轻量元信息模式：未传 --materialize 时仅刷元信息不拉源码
    if (entity.light && !opts.materialize) {
      ensureStubAndBulkLink(workspaceRoot, entity);
      toRefresh.push(entity);
      report.push({ id: entity.id, group: entity.group || '/', action: 'light_refreshed', reason: '轻量模式（仅刷元信息）' });
      continue;
    }

    const dir = entityAbsDir(workspaceRoot, entity);
    if (!isEntityMaterialized(workspaceRoot, entity)) {
      // 未物化：先探测权限与分支
      const probe = await lsRemoteHead(entity.git_url, entity.branch, { timeoutMs });
      if (!probe.ok) {
        ensureStubAndBulkLink(workspaceRoot, entity);
        localState.entities[entity.id] = {
          access: probe.status,
          checked_at: new Date().toISOString(),
          error: probe.error,
        };
        const action =
          probe.status === 'no_access'
            ? 'skipped_no_access'
            : probe.status === 'timeout'
              ? 'skipped_timeout'
              : 'skipped_error';
        report.push({
          id: entity.id,
          group: entity.group || '/',
          action,
          reason: probe.status === 'no_access' ? '无权限（保留空壳与已有摘要）' : probe.error || probe.status,
        });
        continue;
      }

      // 若是空壳目录（仅含 .bulk 软链），先移除以便 git clone 落盘
      if (fs.existsSync(dir)) {
        removeBulkLinkIfPresent(dir);
        const rest = fs.readdirSync(dir);
        if (rest.length === 0) {
          fs.rmdirSync(dir);
        } else {
          report.push({
            id: entity.id,
            group: entity.group || '/',
            action: 'skipped_error',
            reason: `目录 ${entityRelDir(entity)} 非空且非 Git 仓库，已跳过保护现场`,
          });
          continue;
        }
      }
      fs.mkdirSync(path.dirname(dir), { recursive: true });

      const cloneRes = await runGit(['clone', '--branch', entity.branch, entity.git_url, dir], { timeoutMs });
      if (!cloneRes.ok) {
        const st = classifyGitError(cloneRes.stderr, cloneRes.killed);
        ensureStubAndBulkLink(workspaceRoot, entity);
        localState.entities[entity.id] = {
          access: st,
          checked_at: new Date().toISOString(),
          error: cloneRes.stderr.trim(),
        };
        const action =
          st === 'no_access'
            ? 'skipped_no_access'
            : st === 'timeout'
              ? 'skipped_timeout'
              : 'skipped_error';
        report.push({ id: entity.id, group: entity.group || '/', action, reason: cloneRes.stderr.trim() || st });
        continue;
      }

      ensureStubAndBulkLink(workspaceRoot, entity);
      ensureGitExcludeBulk(dir);
      if (entity.light && opts.materialize) {
        entity.light = false;
        registryDirty = true;
      }
      toRefresh.push(entity);
      report.push({ id: entity.id, group: entity.group || '/', action: 'cloned', reason: `已克隆 ${entity.branch}` });
      continue;
    }

    // 已物化实体：检查脏工作区与非目标分支
    const info = await getLocalRepoInfo(dir, { timeoutMs });
    if (info.dirty) {
      report.push({ id: entity.id, group: entity.group || '/', action: 'skipped_dirty', reason: '存在未提交改动' });
      continue;
    }
    if (info.branch !== entity.branch) {
      report.push({
        id: entity.id,
        group: entity.group || '/',
        action: 'skipped_wrong_branch',
        reason: `当前签出分支 ${info.branch} ≠ 目标分支 ${entity.branch}`,
      });
      continue;
    }

    const fetchRes = await runGit(['fetch', 'origin', entity.branch], { cwd: dir, timeoutMs });
    if (!fetchRes.ok) {
      const st = classifyGitError(fetchRes.stderr, fetchRes.killed);
      if (st === 'no_access') {
        localState.entities[entity.id] = {
          access: 'no_access',
          checked_at: new Date().toISOString(),
          error: fetchRes.stderr.trim(),
        };
      }
      const action =
        st === 'no_access'
          ? 'skipped_no_access'
          : st === 'timeout'
            ? 'skipped_timeout'
            : 'skipped_error';
      report.push({ id: entity.id, group: entity.group || '/', action, reason: fetchRes.stderr.trim() || st });
      continue;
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
      toRefresh.push(entity);
      report.push({ id: entity.id, group: entity.group || '/', action: 'up_to_date', reason: '无变化' });
      continue;
    }

    if (ahead > 0 && behind > 0) {
      report.push({
        id: entity.id,
        group: entity.group || '/',
        action: 'skipped_conflict',
        reason: `本地领先 ${ahead} 且远端领先 ${behind}（分叉冲突，保留现场）`,
      });
      continue;
    }

    const mergeRes = await runGit(['merge', '--ff-only', 'FETCH_HEAD'], { cwd: dir, timeoutMs });
    if (!mergeRes.ok) {
      report.push({
        id: entity.id,
        group: entity.group || '/',
        action: 'skipped_conflict',
        reason: `无法快进合并：${mergeRes.stderr.trim()}`,
      });
      continue;
    }

    ensureStubAndBulkLink(workspaceRoot, entity);
    toRefresh.push(entity);
    report.push({ id: entity.id, group: entity.group || '/', action: 'updated', reason: `快进更新 ${behind} 提交` });
  }

  if (registryDirty) {
    saveRegistry(workspaceRoot, registry);
  }
  saveLocalState(workspaceRoot, localState);

  // 刷新有变动或轻量实体的摘要（不覆写无权限实体的共享摘要）
  const refreshRes = await extractAndUpdateSummary(workspaceRoot, toRefresh, {
    source: opts.source || 'local',
    timeoutMs,
  });

  // 若轻量实体实际无权限，同步修正 report 状态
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
  // 1) 检查 .bulk/config.yaml 与实体级 protected_branches 显式清单
  if ((config.protected_branches || []).includes(entity.branch)) {
    return { protected: true, reason: '受保护分支（.bulk/config.yaml 显式清单）' };
  }
  if ((entity.protected_branches || []).includes(entity.branch)) {
    return { protected: true, reason: '受保护分支（实体保护分支清单）' };
  }
  // 2) 检查子项目 AGENTS.md 中 merge-gate="pr"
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

function askYesNo(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, (ans) => {
      rl.close();
      const s = String(ans || '').trim().toLowerCase();
      resolve(s === 'y' || s === 'yes');
    });
  });
}

export async function pushWorkspace(workspaceRoot, opts = {}) {
  const config = loadConfig(workspaceRoot);
  const timeoutMs = (opts.timeout || config.sync.timeout_seconds || 30) * 1000;
  const registry = loadRegistry(workspaceRoot);
  const targets = filterEntitiesByScope(registry.repos, { group: opts.group, entityId: opts.entityId });

  // 预检前先执行本地校验以获得各实体校验状态列
  const valResult = await validateWorkspace(workspaceRoot, { group: opts.group, entityId: opts.entityId });
  const precheck = [];

  for (const entity of targets) {
    const vStatus = valResult.perEntityStatus?.[entity.id] || '通过';

    if (entity.archived) {
      precheck.push({ id: entity.id, branch: entity.branch, ahead: 0, validationStatus: vStatus, eligible: false, skipReason: '已归档' });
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

    // 本地校验失败项默认标红跳过，需显式 --force-invalid 才推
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

  // 非交互终端未传 --yes 时，仅输出预检清单并安全退出（不推送）
  const isInteractive = Boolean(opts.isTTY ?? process.stdin.isTTY);
  if (!opts.yes) {
    if (!isInteractive) {
      return {
        ok: true,
        dryRunNonInteractive: true,
        precheck,
        results: [],
        notice: '非交互终端未传 --yes，已仅输出预检清单并安全退出，未执行任何推送。',
      };
    }
    if (eligibleList.length === 0) {
      return {
        ok: true,
        precheck,
        results: [],
        notice: '无可推送实体。',
      };
    }
    if (opts.onPrecheckPrint) opts.onPrecheckPrint(precheck);
    const confirmed = await askYesNo(`确认推送以上 ${eligibleList.length} 个实体？(y/N) `);
    if (!confirmed) {
      return {
        ok: true,
        cancelled: true,
        precheck,
        results: [],
        notice: '已取消推送。',
      };
    }
  }

  // 执行推送
  const results = [];
  for (const item of precheck) {
    if (!item.eligible) {
      results.push({ id: item.id, action: 'skipped', reason: item.skipReason, validationStatus: item.validationStatus });
      continue;
    }
    const entity = targets.find((r) => r.id === item.id);
    const dir = entityAbsDir(workspaceRoot, entity);
    const pushRes = await runGit(['push', 'origin', entity.branch], { cwd: dir, timeoutMs });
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
    precheck,
    results,
  };
}

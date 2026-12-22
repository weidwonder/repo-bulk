import fs from 'node:fs';
import {
  filterEntitiesByScope,
  loadLocalState,
  loadRegistry,
  loadSummary,
  normalizeGroupPath,
  profilePath,
} from './store.mjs';

function buildGraph(registry, summary) {
  const outEdges = new Map(); // id -> [{ target, dep }]
  const inEdges = new Map();  // id -> [{ source, dep }]

  for (const r of registry.repos) {
    outEdges.set(r.id, []);
    inEdges.set(r.id, []);
  }

  for (const r of registry.repos) {
    if (r.archived) continue;
    const entry = summary.entities[r.id];
    if (!entry || !Array.isArray(entry.deps)) continue;
    for (const d of entry.deps) {
      if (d.scope !== '作用域内' || !d.target_id) continue;
      outEdges.get(r.id)?.push({ target: d.target_id, dep: d });
      inEdges.get(d.target_id)?.push({ source: r.id, dep: d });
    }
  }
  return { outEdges, inEdges };
}

function bfsTwoHops(startId, edgeMap, field) {
  const hop1 = [];
  const hop2 = [];
  const seen = new Set([startId]);

  for (const edge of edgeMap.get(startId) || []) {
    const next = edge[field];
    if (!seen.has(next)) {
      seen.add(next);
      hop1.push(edge);
    }
  }
  for (const e1 of hop1) {
    const mid = e1[field];
    for (const edge of edgeMap.get(mid) || []) {
      const next = edge[field];
      if (!seen.has(next)) {
        seen.add(next);
        hop2.push({ via: mid, ...edge });
      }
    }
  }
  return { hop1, hop2 };
}

function formatRefreshHeader(summary) {
  const ts = summary.refreshed_at || '尚未刷新';
  const src = summary.refresh_source || 'local';
  return `上次刷新时间：${ts}（来源：${src}）`;
}

/**
 * Layer 1：极简全局/按组总索引
 */
export function renderNavIndex(workspaceRoot, opts = {}) {
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const localState = loadLocalState(workspaceRoot);
  const repos = filterEntitiesByScope(registry.repos, { group: opts.group });

  const lines = [
    '# repo_bulk 分层导航 · 全局总索引（Layer 1）',
    formatRefreshHeader(summary),
    '',
  ];

  if (repos.length === 0) {
    lines.push('（当前范围内暂无已登记实体）');
    return { ok: true, layer: 1, output: lines.join('\n') };
  }

  const byGroup = new Map();
  for (const r of repos) {
    const g = r.group || '/';
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(r);
  }

  for (const g of [...byGroup.keys()].sort((a, b) => a.localeCompare(b))) {
    lines.push(`## 组：${g}`);
    lines.push('| 实体 ID | 一句话定位 | 当前版本 | 扇入/扇出 | 状态/漂移标记 |');
    lines.push('|---|---|---|---|---|');
    for (const r of byGroup.get(g).sort((a, b) => a.id.localeCompare(b.id))) {
      const e = summary.entities[r.id];
      const loc = localState.entities[r.id];
      const flags = [];
      if (r.archived) flags.push('已归档');
      if (r.light) flags.push('轻量');
      if (r.transitional) flags.push('过渡');
      if (loc?.access && loc.access !== 'ok') flags.push(`本机:${loc.access}`);
      if (e?.drift_flags?.length > 0) flags.push(...e.drift_flags);
      const flagStr = flags.length > 0 ? flags.join('；') : '正常';
      lines.push(
        `| ${r.id} | ${e?.one_liner || '（暂无摘要）'} | ${e?.current_version || '未发布'} | ${e ? `${e.fan_in}/${e.fan_out}` : '0/0'} | ${flagStr} |`,
      );
    }
    lines.push('');
  }

  return { ok: true, layer: 1, output: lines.join('\n') };
}

/**
 * Layer 2：按需查询（实体 1～2 跳明细 + 完整定位卡，或按组/特性关键词检索）
 */
export function queryNav(workspaceRoot, query, opts = {}) {
  if (!query) {
    return renderNavIndex(workspaceRoot, opts);
  }
  const registry = loadRegistry(workspaceRoot);
  const summary = loadSummary(workspaceRoot);
  const localState = loadLocalState(workspaceRoot);

  // 1) 精确命中实体 ID
  const exact = registry.repos.find((r) => r.id === query);
  if (exact) {
    const entry = summary.entities[exact.id] || {};
    const loc = localState.entities[exact.id];
    const { outEdges, inEdges } = buildGraph(registry, summary);
    const up = bfsTwoHops(exact.id, outEdges, 'target');
    const down = bfsTwoHops(exact.id, inEdges, 'source');

    const pFile = profilePath(workspaceRoot, exact.id);
    const profileContent = fs.existsSync(pFile) ? fs.readFileSync(pFile, 'utf8').trim() : '（缺少集中定位卡）';

    const lines = [
      `# repo_bulk 分层导航 · 实体明细（Layer 2）：${exact.id}`,
      formatRefreshHeader(summary),
      '',
      `- 所属组：${exact.group || '/'}`,
      `- 仓库地址：${exact.git_url}`,
      `- 绑定分支：${exact.branch}`,
      `- 当前版本：${entry.current_version || '未发布'}`,
      `- 扇入/扇出：${entry.fan_in ?? 0}/${entry.fan_out ?? 0}`,
      `- 状态标记：${[
        exact.archived ? '已归档' : '活跃',
        exact.light ? '轻量' : '完整',
        exact.transitional ? '过渡降级' : null,
        loc?.access && loc.access !== 'ok' ? `本机:${loc.access}` : null,
      ].filter(Boolean).join(' / ')}`,
      `- 架构漂移：${entry.drift_flags?.length ? entry.drift_flags.join('；') : '无'}`,
      '',
      '## 我依赖谁（1～2 跳上游）',
    ];

    if (up.hop1.length === 0) {
      lines.push('- （无作用域内上游依赖）');
    } else {
      for (const e of up.hop1) {
        const d = e.dep;
        lines.push(
          `- [1跳] ${e.target}（分支：${d.branch || '默认主分支'}，锁定：${d.locked_version || '未发布'}，允许范围：${d.allowed_range || '默认'}，接口：${(d.interfaces || []).join(', ') || '—'}）`,
        );
      }
      for (const e of up.hop2) {
        lines.push(`- [2跳 经 ${e.via}] ${e.target}（锁定：${e.dep.locked_version || '未发布'}）`);
      }
    }

    lines.push('', '## 谁依赖我（1～2 跳下游）');
    if (down.hop1.length === 0) {
      lines.push('- （无作用域内下游依赖）');
    } else {
      for (const e of down.hop1) {
        const d = e.dep;
        lines.push(
          `- [1跳] ${e.source}（锁定：${d.locked_version || '未发布'}，允许范围：${d.allowed_range || '默认'}，依赖接口：${(d.interfaces || []).join(', ') || '—'}）`,
        );
      }
      for (const e of down.hop2) {
        lines.push(`- [2跳 经 ${e.via}] ${e.source}`);
      }
    }

    lines.push('', '## 最近公开不兼容变更摘要');
    const bc = entry.breaking_changes || {};
    const bcKeys = Object.keys(bc);
    if (bcKeys.length === 0) {
      lines.push('- （无不兼容变更记录）');
    } else {
      for (const vk of bcKeys.slice(0, 3)) {
        for (const item of bc[vk] || []) {
          lines.push(`- [${vk}] ${item.interface_name}：${item.summary}`);
        }
      }
    }

    lines.push('', '## 集中定位卡全文', '', profileContent);
    return { ok: true, layer: 2, entity: exact.id, output: lines.join('\n') };
  }

  // 2) 精确命中嵌套仓库组路径
  const normQ = normalizeGroupPath(query);
  const groupHits = registry.repos.filter((r) => r.group === normQ || r.group.startsWith(`${normQ}/`));
  if (normQ && groupHits.length > 0) {
    return renderNavIndex(workspaceRoot, { group: normQ });
  }

  // 3) 按关键词检索（ID、组、定位卡、依赖接口与不兼容特性名）
  const kw = String(query).toLowerCase();
  const matched = [];
  for (const r of registry.repos) {
    const e = summary.entities[r.id] || {};
    const pFile = profilePath(workspaceRoot, r.id);
    const pText = fs.existsSync(pFile) ? fs.readFileSync(pFile, 'utf8') : '';
    const depIfaces = (e.deps || []).flatMap((d) => d.interfaces || []);
    const bcIfaces = Object.values(e.breaking_changes || {})
      .flat()
      .map((x) => `${x.interface_name} ${x.summary}`);
    const haystack = [r.id, r.group, e.one_liner, pText, ...depIfaces, ...bcIfaces].join('\n').toLowerCase();
    if (haystack.includes(kw)) {
      matched.push({ repo: r, entry: e });
    }
  }

  const lines = [
    `# repo_bulk 分层导航 · 关键词检索：${query}`,
    formatRefreshHeader(summary),
    '',
  ];
  if (matched.length === 0) {
    lines.push(`未找到与 "${query}" 匹配的实体、仓库组或接口特性。`);
    return { ok: false, layer: 2, output: lines.join('\n') };
  }
  for (const m of matched) {
    lines.push(
      `- ${m.repo.id}（组：${m.repo.group || '/'}，版本：${m.entry.current_version || '未发布'}，扇入/扇出：${m.entry.fan_in ?? 0}/${m.entry.fan_out ?? 0}）— ${m.entry.one_liner || '（暂无摘要）'}`,
    );
  }
  return { ok: true, layer: 2, matches: matched.map((m) => m.repo.id), output: lines.join('\n') };
}

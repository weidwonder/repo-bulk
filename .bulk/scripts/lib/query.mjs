import fs from 'node:fs';
import path from 'node:path';
import { detectHostPlatform } from './git.mjs';
import { extractDeclaredDependencies } from './sync.mjs';
import {
  formatShortTime,
  inspectTopLevelEntry,
  loadConfig,
  loadMeta,
  loadPaths,
  loadProfiles,
} from './workspace.mjs';
import { parseMarkdownTables, stripCellDecorators } from './yaml.mjs';

export function locateRepos(root, query = '') {
  const profiles = loadProfiles(root);
  const pathsData = loadPaths(root);
  const q = String(query || '').trim().toLowerCase();

  const matched = q
    ? profiles.filter((p) => {
        const hay = [
          p.id,
          p.data.name,
          p.data.kind,
          p.data.owner,
          p.data.git_url,
          ...(p.data.domains || []),
          p.body,
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : profiles;

  return matched.map((p) => {
    const top = inspectTopLevelEntry(root, p.id);
    const meta = loadMeta(root, p.id);
    const localRec = pathsData.repos?.[p.id] || null;
    return {
      id: p.id,
      name: p.data.name,
      kind: p.data.kind,
      owner: p.data.owner,
      domains: p.data.domains,
      git_url: p.data.git_url,
      platform: detectHostPlatform(p.data.git_url),
      default_branch: p.data.default_branch,
      workspace_path: path.join(root, p.id),
      workspace_state: top.state,
      physical_path: top.target || localRec?.local_path || null,
      head_commit: meta?.head_commit_short || localRec?.head_commit || null,
      repo_updated_at: meta?.repo_updated_at || null,
      synced_at: meta?.synced_at || null,
      sync_status: meta?.status || 'never',
      entities: meta?.entities || [],
    };
  });
}

export function formatLocateMarkdown(records) {
  if (records.length === 0) return '未找到匹配的项目。';
  const blocks = [];
  for (const r of records) {
    const lines = [
      `## ${r.id}（${r.name}）`,
      `- **类型 / 域**：\`${r.kind}\` ｜ ${r.domains.length ? r.domains.join(', ') : '未标注域'}${r.owner ? ` ｜ 负责人：${r.owner}` : ''}`,
      `- **Git 地址**：\`${r.git_url}\`（${r.platform}，分支 \`${r.default_branch}\`）`,
      `- **工作区路径**：\`${r.workspace_path}\`（状态：\`${r.workspace_state}\`）`,
      `- **本机物理路径**：${r.physical_path ? `\`${r.physical_path}\`` : '未在本地拉取（可看隐藏元信息 `.bulk/`）'}`,
      `- **最新状态**：commit \`${r.head_commit || '—'}\` ｜ 源仓更新 ${formatShortTime(r.repo_updated_at)} ｜ 同步状态 \`${r.sync_status}\``,
    ];
    if (r.entities.length > 0) {
      lines.push('- **已同步实体**：');
      for (const e of r.entities.slice(0, 8)) {
        lines.push(`  - \`${e.path}\`（${e.type}，${formatShortTime(e.updated_at)}）`);
      }
      if (r.entities.length > 8) {
        lines.push(`  - ……共 ${r.entities.length} 个实体`);
      }
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

export function analyzeImpact(root, repoId, keyword = '') {
  const relationsDir = path.join(root, '.bulk', 'relations');
  const profiles = loadProfiles(root);
  const kw = String(keyword || '').trim().toLowerCase();

  const techEdges = [];
  const techFile = path.join(relationsDir, 'tech-deps.md');
  if (fs.existsSync(techFile)) {
    for (const t of parseMarkdownTables(fs.readFileSync(techFile, 'utf8'))) {
      for (const r of t.rows) {
        const caller = stripCellDecorators(r['调用方'] || r['下游'] || '');
        const provider = stripCellDecorators(r['被调方'] || r['上游'] || '');
        if (!caller || !provider) continue;
        techEdges.push({
          caller,
          provider,
          via: stripCellDecorators(r['方式'] || ''),
          api: stripCellDecorators(r['接口 / Topic / 包名'] || r['接口'] || ''),
          version: stripCellDecorators(r['版本与兼容约束'] || ''),
          notes: stripCellDecorators(r['约定与注意事项'] || ''),
          verified: stripCellDecorators(r['核对日期'] || ''),
          source: 'tech-deps.md',
        });
      }
    }
  }

  // 合并各仓 synced/engineering-context/dependencies/*.md 的自动发现边
  const edgeKeys = new Set(techEdges.map((e) => `${e.caller}->${e.provider}`));
  for (const p of profiles) {
    for (const dep of extractDeclaredDependencies(p.syncedDir)) {
      if (!edgeKeys.has(`${p.id}->${dep}`)) {
        techEdges.push({
          caller: p.id,
          provider: dep,
          via: 'declared-dep',
          api: `engineering-context/dependencies/${dep}.md`,
          version: '',
          notes: '自动从依赖声明识别（未登记到 tech-deps.md）',
          verified: '',
          source: 'synced-dependency',
        });
      }
    }
  }

  const bizEdges = [];
  const bizFile = path.join(relationsDir, 'business-deps.md');
  if (fs.existsSync(bizFile)) {
    for (const t of parseMarkdownTables(fs.readFileSync(bizFile, 'utf8'))) {
      for (const r of t.rows) {
        const upstream = stripCellDecorators(r['上游项目'] || '');
        const downstream = stripCellDecorators(r['下游项目'] || '');
        if (!upstream || !downstream) continue;
        bizEdges.push({
          upstream,
          downstream,
          desc: stripCellDecorators(r['依赖的业务能力与口径'] || ''),
          scene: stripCellDecorators(r['端到端场景'] || ''),
          verified: stripCellDecorators(r['核对日期'] || ''),
        });
      }
    }
  }

  // BFS 计算直接与传递下游受影响项目（谁调用/依赖 repoId）
  const directDownstreamTech = techEdges.filter((e) => {
    if (e.provider !== repoId) return false;
    if (!kw) return true;
    return `${e.api} ${e.via} ${e.notes} ${e.caller}`.toLowerCase().includes(kw);
  });

  const upstreamTech = techEdges.filter((e) => {
    if (e.caller !== repoId) return false;
    if (!kw) return true;
    return `${e.api} ${e.via} ${e.notes} ${e.provider}`.toLowerCase().includes(kw);
  });

  const visited = new Set([repoId]);
  const queue = [{ id: repoId, depth: 0 }];
  const transitiveDownstream = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const e of techEdges) {
      if (e.provider === cur.id && !visited.has(e.caller)) {
        visited.add(e.caller);
        const nextDepth = cur.depth + 1;
        if (nextDepth > 1) {
          transitiveDownstream.push({ repo: e.caller, via: cur.id, depth: nextDepth });
        }
        queue.push({ id: e.caller, depth: nextDepth });
      }
    }
  }

  const relatedBiz = bizEdges.filter(
    (e) =>
      (e.upstream === repoId || e.downstream === repoId) &&
      (!kw || `${e.desc} ${e.scene} ${e.upstream} ${e.downstream}`.toLowerCase().includes(kw)),
  );

  // 关联场景
  const scenesReadme = path.join(relationsDir, 'scenes', 'README.md');
  const relatedScenes = [];
  if (fs.existsSync(scenesReadme)) {
    for (const t of parseMarkdownTables(fs.readFileSync(scenesReadme, 'utf8'))) {
      for (const r of t.rows) {
        const involved = r['涉及项目'] || '';
        const text = Object.values(r).join(' ').toLowerCase();
        if (involved.includes(repoId) && (!kw || text.includes(kw))) {
          relatedScenes.push(r);
        }
      }
    }
  }

  return {
    repoId,
    keyword,
    directDownstreamTech,
    transitiveDownstream,
    upstreamTech,
    relatedBiz,
    relatedScenes,
  };
}

export function formatImpactMarkdown(res) {
  const lines = [
    `# 影响面分析：\`${res.repoId}\`${res.keyword ? `（关键词：\`${res.keyword}\`）` : ''}`,
    '',
    '## 直接受影响的下游（谁依赖我）',
  ];
  if (res.directDownstreamTech.length === 0) {
    lines.push('- 无已登记的直接下游技术依赖。');
  } else {
    for (const e of res.directDownstreamTech) {
      lines.push(
        `- \`${e.caller}\` 依赖 \`${e.provider}\`（${e.via || '—'}｜\`${e.api || '—'}\`${e.version ? `｜${e.version}` : ''}）${e.notes ? ` — ${e.notes}` : ''}`,
      );
    }
  }

  if (res.transitiveDownstream.length > 0) {
    lines.push('', '## 间接传导影响（多跳下游）');
    for (const t of res.transitiveDownstream) {
      lines.push(`- \`${t.repo}\`（经由 \`${t.via}\`，第 ${t.depth} 跳）`);
    }
  }

  lines.push('', '## 我依赖的上游');
  if (res.upstreamTech.length === 0) {
    lines.push('- 无已登记的上游技术依赖。');
  } else {
    for (const e of res.upstreamTech) {
      lines.push(
        `- 依赖 \`${e.provider}\`（${e.via || '—'}｜\`${e.api || '—'}\`${e.version ? `｜${e.version}` : ''}）`,
      );
    }
  }

  if (res.relatedBiz.length > 0) {
    lines.push('', '## 关联业务逻辑依赖');
    for (const b of res.relatedBiz) {
      lines.push(
        `- \`${b.upstream}\` → \`${b.downstream}\`：${b.desc}${b.scene ? `（场景：${b.scene}）` : ''}`,
      );
    }
  }

  if (res.relatedScenes.length > 0) {
    lines.push('', '## 关联端到端场景');
    for (const s of res.relatedScenes) {
      lines.push(`- **${s['场景名'] || '场景'}**：${s['一句话说明'] || ''}（${s['文件'] || ''}）`);
    }
  }

  return lines.join('\n');
}

export function runDoctor(root) {
  const config = loadConfig(root);
  const profiles = loadProfiles(root);
  const issues = [];
  const infos = [];

  if (profiles.length === 0) {
    infos.push('当前尚未登记任何项目，可用 `node .bulk/scripts/bulk.mjs add <git-url|本地路径>` 添加。');
  }

  const profileIds = new Set(profiles.map((p) => p.id));
  const techFile = path.join(root, '.bulk', 'relations', 'tech-deps.md');
  const techEdges = [];
  if (fs.existsSync(techFile)) {
    for (const t of parseMarkdownTables(fs.readFileSync(techFile, 'utf8'))) {
      for (const r of t.rows) {
        const caller = stripCellDecorators(r['调用方'] || r['下游'] || '');
        const provider = stripCellDecorators(r['被调方'] || r['上游'] || '');
        if (caller && provider) techEdges.push({ caller, provider, verified: stripCellDecorators(r['核对日期'] || '') });
      }
    }
  }
  const techSet = new Set(techEdges.map((e) => `${e.caller}->${e.provider}`));

  for (const p of profiles) {
    if (!p.data.git_url) {
      issues.push(`\`${p.id}\` 的 profile.md 缺少 \`git_url\``);
    }
    const top = inspectTopLevelEntry(root, p.id);
    if (top.state === 'missing') {
      issues.push(`\`${p.id}\` 未在根目录物化（运行 \`hydrate\` 修复）`);
    } else if (top.state === 'broken-link') {
      issues.push(`\`${p.id}\` 顶层软链已断开：指向不存在的 \`${top.target}\`（运行 \`scan\` 或 \`hydrate\` 修复）`);
    } else if (top.state === 'foreign-dir' || top.state === 'foreign-file') {
      issues.push(`\`${p.id}\` 根目录存在非空壳占用（${top.state}）`);
    } else if (top.state === 'hydrated') {
      const innerBulk = path.join(top.path, '.bulk');
      if (!fs.existsSync(innerBulk)) {
        issues.push(`\`${p.id}\` 已拉取但缺少隐藏 \`.bulk\` 软链（运行 \`hydrate\` 修复）`);
      }
    }

    const meta = loadMeta(root, p.id);
    if (!meta) {
      infos.push(`\`${p.id}\` 尚未执行首次同步`);
    } else if (meta.status === 'no_access') {
      infos.push(`\`${p.id}\` 当前账号无远端访问权限（已跳过）`);
    } else if (meta.status !== 'ok') {
      issues.push(`\`${p.id}\` 最近同步异常：${meta.status}`);
    }

    for (const dep of extractDeclaredDependencies(p.syncedDir)) {
      if (profileIds.has(dep) && !techSet.has(`${p.id}->${dep}`)) {
        issues.push(`\`${p.id}\` 在 \`dependencies/${dep}.md\` 中声明了依赖，但 \`.bulk/relations/tech-deps.md\` 未登记`);
      }
    }
  }

  const staleDays = config.sync?.stale_days || 90;
  const now = new Date();
  for (const e of techEdges) {
    if (e.verified && /^\d{4}-\d{2}-\d{2}$/.test(e.verified)) {
      const days = Math.floor((now - new Date(e.verified)) / (1000 * 60 * 60 * 24));
      if (days > staleDays) {
        issues.push(`技术依赖 \`${e.caller} → ${e.provider}\` 已 ${days} 天未核对（上次 ${e.verified}）`);
      }
    }
  }

  return { ok: issues.length === 0, issues, infos, totalRepos: profiles.length };
}

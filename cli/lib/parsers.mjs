import fs from 'node:fs';
import path from 'node:path';
import { hasCredentialsInUrl, normalizeGitUrl } from './git.mjs';
import { isValidRange, parseSemver } from './semver.mjs';
import { parseFrontmatter, parseMarkdownTables, stripCellDecorators } from './yaml.mjs';

const STANDARD_CHANGELOG_SUBSECTIONS = new Set(['不兼容', '新增', '变更', '修复', '内部']);

function isPlaceholder(val) {
  if (!val) return true;
  const s = String(val).trim();
  return !s || (s.startsWith('【') && s.endsWith('】'));
}

function cleanValue(raw) {
  return stripCellDecorators(String(raw || '').trim());
}

function stripInlineDecorators(raw) {
  let s = String(raw || '').trim();
  while (true) {
    const prev = s;
    if (s.startsWith('**') && s.endsWith('**') && s.length > 4 && !s.slice(2, -2).includes('**')) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('__') && s.endsWith('__') && s.length > 4 && !s.slice(2, -2).includes('__')) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('`') && s.endsWith('`') && s.length > 2 && !s.slice(1, -1).includes('`')) {
      s = s.slice(1, -1).trim();
    }
    if (s === prev) break;
  }
  return s;
}

function extractLockedVersion(raw) {
  const trimmed = String(raw || '').trim();
  const strippedLead = trimmed.replace(/^(?:\*\*|__|`|[\s])+/, '');
  if (strippedLead.startsWith('未发布')) {
    return '未发布';
  }
  const semverMatch = strippedLead.match(
    /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?=[\s（(，,;；*`_]|$)/,
  );
  if (semverMatch) {
    return semverMatch[1];
  }
  return stripInlineDecorators(trimmed);
}

function splitUpstreamAndVersion(upstreamRaw) {
  const raw = String(upstreamRaw || '').trim();
  if (!raw.includes('@')) return null;

  const spacedAt = /\s+@\s+/.exec(raw);
  if (spacedAt && spacedAt.index > 0) {
    const left = raw.slice(0, spacedAt.index).trim();
    const right = raw.slice(spacedAt.index + spacedAt[0].length).trim();
    if (left && right) return [left, right];
  }

  const unwrapped = stripInlineDecorators(raw);
  if (unwrapped !== raw) {
    const spacedUnwrapped = /\s+@\s+/.exec(unwrapped);
    if (spacedUnwrapped && spacedUnwrapped.index > 0) {
      const left = unwrapped.slice(0, spacedUnwrapped.index).trim();
      const right = unwrapped.slice(spacedUnwrapped.index + spacedUnwrapped[0].length).trim();
      if (left && right) return [left, right];
    }
  }

  const decoratedMatch = unwrapped.match(/^(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__)\s*@\s*(\S.*)$/);
  if (decoratedMatch) {
    return [decoratedMatch[1], decoratedMatch[2]];
  }

  if (!unwrapped.startsWith('`') && !unwrapped.startsWith('**') && !unwrapped.startsWith('__')) {
    const plainMatch = unwrapped.match(/^(@?[^@\s]+)\s*@\s*(\S.*)$/);
    if (plainMatch) {
      return [plainMatch[1], plainMatch[2]];
    }
  }

  return null;
}

/**
 * 解析子项目顶层 engineering-context/dependencies/<上游名>.md
 */
export function parseDependencyFile(raw, fileName = '') {
  const norm = String(raw || '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  const meta = {};

  for (const line of lines) {
    const m = line.match(/^\s*[-*]\s+([^：:]+)[：:]\s*(.+)$/);
    if (!m) continue;
    const key = m[1].trim();
    const val = m[2].trim();
    meta[key] = val;
  }

  const errors = [];
  const warnings = [];

  // 上游与当前版本
  const upstreamRaw = meta['上游与当前版本'] || '';
  let upstream_name = '';
  let locked_version = '';
  if (!isPlaceholder(upstreamRaw)) {
    const parts = splitUpstreamAndVersion(upstreamRaw);
    if (parts) {
      upstream_name = stripInlineDecorators(parts[0]);
      locked_version = extractLockedVersion(parts[1]);
    } else {
      const cleaned = stripInlineDecorators(upstreamRaw);
      upstream_name = cleaned;
      errors.push(`${fileName}: 「上游与当前版本」缺少 @ 版本号（现状：${cleaned}）`);
    }
  } else {
    errors.push(`${fileName}: 缺少必填项「上游与当前版本」`);
  }

  // 确认时间
  const confirmedRaw = meta['确认时间'] || '';
  const confirmed_at = !isPlaceholder(confirmedRaw) ? cleanValue(confirmedRaw) : '';
  if (!confirmed_at) {
    errors.push(`${fileName}: 缺少必填项「确认时间」`);
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmed_at)) {
    warnings.push(`${fileName}: 「确认时间」建议为 YYYY-MM-DD 格式（现状：${confirmed_at}）`);
  }

  // 作用域（默认外部）
  const scopeRaw = meta['作用域'] || '';
  let scope = '外部';
  if (scopeRaw && !isPlaceholder(scopeRaw)) {
    const cleanedScope = cleanValue(scopeRaw);
    if (cleanedScope === '作用域内' || cleanedScope === '外部') {
      scope = cleanedScope;
    } else {
      errors.push(`${fileName}: 「作用域」取值非法（仅允许 作用域内 / 外部，现状：${cleanedScope}）`);
    }
  }

  // 仓库地址
  const gitUrlRaw = meta['仓库地址'] || '';
  const git_url = gitUrlRaw && !isPlaceholder(gitUrlRaw) ? cleanValue(gitUrlRaw) : null;
  let has_credentials = false;
  if (git_url && hasCredentialsInUrl(git_url)) {
    has_credentials = true;
    errors.push(`${fileName}: 「仓库地址」包含明文账号/密码/Token 凭据，严禁入库`);
  }
  if (scope === '作用域内' && !git_url) {
    errors.push(`${fileName}: 作用域内依赖缺少「仓库地址」`);
  }

  // 目标分支（默认 null => 上游主分支）
  const branchRaw = meta['目标分支'] || '';
  const branch = branchRaw && !isPlaceholder(branchRaw) ? cleanValue(branchRaw) : null;

  // 允许版本范围（可选，但填写时必须合法）
  const rangeRaw = meta['允许版本范围'] || '';
  const allowed_range = rangeRaw && !isPlaceholder(rangeRaw) ? cleanValue(rangeRaw) : null;
  if (allowed_range && !isValidRange(allowed_range)) {
    errors.push(`${fileName}: 「允许版本范围」语法不合法（现状：${allowed_range}）`);
  }

  // 解析「用到的部分」表格
  const usages = [];
  const tables = parseMarkdownTables(norm);
  const usageTable = tables.find((t) =>
    t.headers.some((h) => h.includes('接口名')) &&
    t.headers.some((h) => h.includes('调用点')),
  );

  if (usageTable) {
    const ifaceCol = usageTable.headers.find((h) => h.includes('接口名'));
    const siteCol = usageTable.headers.find((h) => h.includes('调用点'));
    const noteCol = usageTable.headers.find((h) => h.includes('注意事项'));
    for (const row of usageTable.rows) {
      const interface_name = cleanValue(row[ifaceCol] || '');
      const call_site = cleanValue(row[siteCol] || '');
      const notes = noteCol ? cleanValue(row[noteCol] || '') : '';
      if (isPlaceholder(interface_name)) continue;
      if (!call_site || isPlaceholder(call_site)) {
        errors.push(`${fileName}: 接口「${interface_name}」缺少「调用点（文件:行）」`);
      }
      if (!notes || isPlaceholder(notes)) {
        errors.push(`${fileName}: 接口「${interface_name}」缺少「注意事项」（无则填 无）`);
      }
      usages.push({ interface_name, call_site, notes });
    }
  }

  if (usages.length === 0) {
    errors.push(`${fileName}: 缺少「用到的部分」表格或未填写任何接口条目`);
  }

  return {
    file_name: fileName,
    upstream_name: upstream_name || path.basename(fileName, '.md'),
    locked_version,
    confirmed_at,
    scope,
    git_url,
    normalized_url: git_url ? normalizeGitUrl(git_url) : null,
    branch,
    allowed_range,
    usages,
    has_credentials,
    errors,
    warnings,
  };
}

function parseBreakingItem(rawLine) {
  const text = rawLine.replace(/^\s*[-*]\s+/, '').trim();
  // 优先提取行首反引号包裹的接口名：- `createOrder(payload)` —— 旧：...
  let interface_name = '';
  const backtick = text.match(/^`([^`]+)`/);
  if (backtick) {
    interface_name = backtick[1].trim();
  } else {
    const sep = text.match(/^([^\s—–:：]+)(?:\s*(?:——|--|:|：|\s))/);
    interface_name = sep ? sep[1].trim() : text.split(/\s+/)[0] || '';
  }

  const has_old = /旧\s*[：:]/.test(text);
  const has_new = /新\s*[：:]/.test(text);
  const has_migration = /迁移\s*[：:]/.test(text);

  return {
    interface_name,
    summary: text,
    has_old,
    has_new,
    has_migration,
    valid_breaking: Boolean(interface_name && has_old && has_new && has_migration),
  };
}

/**
 * 解析子项目根 CHANGELOG.md
 */
export function parseChangelog(raw) {
  const norm = String(raw || '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  const sections = [];
  let currentSection = null;
  let currentSub = null;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      const heading = h2[1].trim();
      const isUnreleased = heading === '未发布';
      let version = null;
      let date = null;
      let valid_heading = isUnreleased;

      if (!isUnreleased) {
        const strict = heading.match(/^(\S+)\s+—\s+(\d{4}-\d{2}-\d{2})$/);
        if (strict) {
          version = strict[1];
          date = strict[2];
          valid_heading = Boolean(parseSemver(version, { allowPrefixV: false }));
        } else {
          // 尽力提取版本名以便诊断报错
          const loose = heading.match(/^(\S+?)(?:\s*[—–-]+\s*(\d{4}-\d{2}-\d{2}))?$/);
          version = loose ? loose[1] : heading;
          date = loose ? loose[2] || null : null;
          valid_heading = false;
        }
      }

      currentSection = {
        heading,
        is_unreleased: isUnreleased,
        version: isUnreleased ? '未发布' : version,
        date,
        valid_heading,
        subsections: {},
        unknown_subsections: [],
        items_count: 0,
        breaking_items: [],
        line: i + 1,
      };
      sections.push(currentSection);
      currentSub = null;
      continue;
    }

    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3 && currentSection) {
      const subName = h3[1].trim();
      currentSub = subName;
      if (!STANDARD_CHANGELOG_SUBSECTIONS.has(subName)) {
        currentSection.unknown_subsections.push(subName);
      }
      if (!currentSection.subsections[subName]) {
        currentSection.subsections[subName] = [];
      }
      continue;
    }

    if (currentSection && /^\s*[-*]\s+\S/.test(line)) {
      const text = line.replace(/^\s*[-*]\s+/, '').trim();
      if (isPlaceholder(text)) continue;
      const bucket = currentSub || '_root';
      if (!currentSection.subsections[bucket]) {
        currentSection.subsections[bucket] = [];
      }
      currentSection.subsections[bucket].push(text);
      currentSection.items_count++;
      if (currentSub === '不兼容') {
        currentSection.breaking_items.push(parseBreakingItem(line));
      }
    }
  }

  const unreleased = sections.find((s) => s.is_unreleased) || null;
  const released = sections.filter((s) => !s.is_unreleased);
  const current_version = released.length > 0 && released[0].version ? released[0].version : '未发布';

  const breaking_changes = {};
  for (const sec of sections) {
    if (sec.breaking_items.length > 0) {
      breaking_changes[sec.version] = sec.breaking_items.map((item) => ({
        interface_name: item.interface_name,
        summary: item.summary,
      }));
    }
  }

  return {
    sections,
    unreleased,
    released,
    current_version,
    has_unreleased_entries: Boolean(unreleased && unreleased.items_count > 0),
    breaking_changes,
  };
}

/**
 * 解析本地源码目录中的构建清单版本（仅在本地完整源码或单仓 CI 中调用）。
 * 首批支持：package.json / go.mod / pyproject.toml / pom.xml
 */
export function parseBuildManifests(repoDir) {
  const found = new Map();
  if (!repoDir || !fs.existsSync(repoDir)) return found;

  const record = (name, version, source) => {
    if (!name || !version) return;
    const cleanVer = String(version).trim().replace(/^[\^~>=<=\s]+/, '').replace(/^[vV](?=\d)/, '');
    if (!cleanVer) return;
    found.set(name, { name, raw_version: String(version).trim(), version: cleanVer, source });
  };

  // 1. package.json
  const pkgPath = path.join(repoDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const deps = pkg[field];
        if (deps && typeof deps === 'object') {
          for (const [name, ver] of Object.entries(deps)) {
            if (typeof ver === 'string') record(name, ver, 'package.json');
          }
        }
      }
    } catch {
      // 忽略畸形 JSON
    }
  }

  // 2. go.mod
  const goModPath = path.join(repoDir, 'go.mod');
  if (fs.existsSync(goModPath)) {
    try {
      const text = fs.readFileSync(goModPath, 'utf8').replace(/\r\n/g, '\n');
      let inRequire = false;
      for (const line of text.split('\n')) {
        const clean = line.replace(/\/\/.*$/, '').trim();
        if (!clean) continue;
        if (/^require\s*\($/.test(clean)) {
          inRequire = true;
          continue;
        }
        if (inRequire && clean === ')') {
          inRequire = false;
          continue;
        }
        if (inRequire) {
          const m = clean.match(/^(\S+)\s+(\S+)$/);
          if (m) record(m[1], m[2], 'go.mod');
        } else {
          const m = clean.match(/^require\s+(\S+)\s+(\S+)$/);
          if (m) record(m[1], m[2], 'go.mod');
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. pyproject.toml
  const pyPath = path.join(repoDir, 'pyproject.toml');
  if (fs.existsSync(pyPath)) {
    try {
      const text = fs.readFileSync(pyPath, 'utf8').replace(/\r\n/g, '\n');
      // PEP 621 [project] dependencies = [ ... ]
      const depsBlock = text.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
      if (depsBlock) {
        const strRe = /["']([^"']+)["']/g;
        let m;
        while ((m = strRe.exec(depsBlock[1])) !== null) {
          const spec = m[1].trim();
          const pm = spec.match(/^([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?\s*(?:==|>=|<=|~=|!=|>|<)\s*([0-9A-Za-z._+-]+)/);
          if (pm) record(pm[1], pm[2], 'pyproject.toml');
        }
      }
      // Poetry [tool.poetry.dependencies]
      const poetryIdx = text.indexOf('[tool.poetry.dependencies]');
      if (poetryIdx !== -1) {
        const rest = text.slice(poetryIdx + '[tool.poetry.dependencies]'.length);
        const nextSection = rest.search(/\n\[/);
        const sectionText = nextSection === -1 ? rest : rest.slice(0, nextSection);
        for (const line of sectionText.split('\n')) {
          const clean = line.replace(/#.*$/, '').trim();
          if (!clean) continue;
          const simple = clean.match(/^([A-Za-z0-9_.-]+)\s*=\s*["']([^"']+)["']/);
          if (simple && simple[1] !== 'python') {
            record(simple[1], simple[2], 'pyproject.toml');
            continue;
          }
          const tbl = clean.match(/^([A-Za-z0-9_.-]+)\s*=\s*\{[^}]*version\s*=\s*["']([^"']+)["']/);
          if (tbl && tbl[1] !== 'python') {
            record(tbl[1], tbl[2], 'pyproject.toml');
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 4. pom.xml
  const pomPath = path.join(repoDir, 'pom.xml');
  if (fs.existsSync(pomPath)) {
    try {
      const xml = fs.readFileSync(pomPath, 'utf8');
      const props = new Map();
      const propsBlock = xml.match(/<properties>([\s\S]*?)<\/properties>/);
      if (propsBlock) {
        const pRe = /<([A-Za-z0-9_.-]+)>([^<]+)<\/\1>/g;
        let pm;
        while ((pm = pRe.exec(propsBlock[1])) !== null) {
          props.set(pm[1], pm[2].trim());
        }
      }
      const depRe = /<dependency>([\s\S]*?)<\/dependency>/g;
      let dm;
      while ((dm = depRe.exec(xml)) !== null) {
        const body = dm[1];
        const g = body.match(/<groupId>([^<]+)<\/groupId>/)?.[1]?.trim();
        const a = body.match(/<artifactId>([^<]+)<\/artifactId>/)?.[1]?.trim();
        let v = body.match(/<version>([^<]+)<\/version>/)?.[1]?.trim();
        if (v && /^\$\{([^}]+)\}$/.test(v)) {
          const propKey = v.slice(2, -1);
          if (props.has(propKey)) v = props.get(propKey);
        }
        if (a && v && !v.startsWith('${')) {
          record(a, v, 'pom.xml');
          if (g) record(`${g}:${a}`, v, 'pom.xml');
        }
      }
    } catch {
      // ignore
    }
  }

  return found;
}

/**
 * 解析 docs/ARCHITECTURE.md 中的固定表头「预期项目间依赖表」
 * 表头固定包含：下游实体 | 上游实体 | 允许版本范围 | 依赖说明
 */
export function parseExpectedDepsTable(archMarkdown) {
  const norm = String(archMarkdown || '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  let startIdx = -1;
  let endIdx = lines.length;
  let headingLevel = 0;

  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^(#{1,6})\s+(.+?)\s*$/);
    if (!hm) continue;
    const lvl = hm[1].length;
    const title = hm[2].trim();
    if (startIdx === -1) {
      if (title.includes('预期项目间依赖表')) {
        startIdx = i + 1;
        headingLevel = lvl;
      }
    } else if (lvl <= headingLevel) {
      endIdx = i;
      break;
    }
  }

  if (startIdx === -1) {
    return { found: false, valid_header: false, rows: [] };
  }

  const sectionText = lines.slice(startIdx, endIdx).join('\n');
  const tables = parseMarkdownTables(sectionText);
  if (tables.length === 0) {
    return { found: false, valid_header: false, rows: [] };
  }

  const table = tables[0];
  const required = ['下游实体', '上游实体', '允许版本范围', '依赖说明'];
  const valid_header = required.every((col) => table.headers.includes(col));
  if (!valid_header) {
    return { found: true, valid_header: false, rows: [] };
  }

  const rows = [];
  for (const r of table.rows) {
    const downstream = cleanValue(r['下游实体'] || '');
    const upstream = cleanValue(r['上游实体'] || '');
    const allowed_range = cleanValue(r['允许版本范围'] || '');
    const description = cleanValue(r['依赖说明'] || '');
    if (!downstream || !upstream || downstream === '—' || upstream === '—') continue;
    rows.push({ downstream, upstream, allowed_range, description });
  }

  return { found: true, valid_header: true, rows };
}

/**
 * 解析子项目 AGENTS.md 中 dw-workflow 标记块的 merge-gate 字段
 */
export function parseAgentsMergeGate(agentsMarkdown) {
  const norm = String(agentsMarkdown || '');
  const blockMatch = norm.match(/<!--\s*dw-workflow:start\s*-->([\s\S]*?)<!--\s*dw-workflow:end\s*-->/);
  const scope = blockMatch ? blockMatch[1] : norm;
  const mg = scope.match(/merge-gate\s*=\s*"([^"]+)"/);
  return mg ? mg[1].trim() : null;
}

/**
 * 解析集中式项目定位卡 .bulk/repos/<id>/profile.md
 */
export function parseProfileCard(raw) {
  const text = String(raw || '');
  const { data, body } = parseFrontmatter(text);
  const m = body.match(/^\s*[-*]\s+一句话定位[：:]\s*(.+)$/m);
  const rawOneLiner = m ? m[1].trim() : '';
  const hasOneLiner = Boolean(rawOneLiner && !isPlaceholder(rawOneLiner));
  const one_liner = rawOneLiner ? cleanValue(rawOneLiner) : '';
  return {
    data,
    body,
    one_liner,
    has_one_liner: hasOneLiner,
    char_count: text.length,
    exceeds_limit: text.length > 5000,
  };
}

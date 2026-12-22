// 零依赖 YAML 子集解析/序列化 + Markdown frontmatter / 表格 / AUTO 区块工具

function stripInlineComment(raw) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && raw[i - 1] !== '\\') {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(raw[i - 1])) {
        return raw.slice(0, i).trimEnd();
      }
    }
  }
  return raw.trimEnd();
}

function splitFlowItems(inner) {
  const items = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
    } else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') {
      inDouble = !inDouble;
      cur += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') {
        depth++;
        cur += ch;
      } else if (ch === ']' || ch === '}') {
        depth--;
        cur += ch;
      } else if (ch === ',' && depth === 0) {
        items.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    } else {
      cur += ch;
    }
  }
  if (cur.trim() !== '') items.push(cur.trim());
  return items;
}

function unquoteDouble(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\' && i + 1 < str.length) {
      const next = str[i + 1];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === '\\') out += '\\';
      else if (next === '"') out += '"';
      else out += next;
      i++;
    } else {
      out += str[i];
    }
  }
  return out;
}

export function parseScalar(raw) {
  const s = stripInlineComment(raw).trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === '[]') return [];
  if (s === '{}') return {};
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return unquoteDouble(s.slice(1, -1));
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map((item) => parseScalar(item));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const obj = {};
    for (const pair of splitFlowItems(inner)) {
      const idx = findKeyColon(pair);
      if (idx !== -1) {
        const k = parseKey(pair.slice(0, idx));
        const v = parseScalar(pair.slice(idx + 1));
        obj[k] = v;
      }
    }
    return obj;
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) {
    return Number(s);
  }
  return s;
}

function findKeyColon(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble) {
      if (i === line.length - 1 || /\s/.test(line[i + 1])) {
        return i;
      }
    }
  }
  return -1;
}

function parseKey(raw) {
  const s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return unquoteDouble(s.slice(1, -1));
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function tokenizeLines(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const tokens = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    tokens.push({ indent, text: trimmed, lineNo: i + 1 });
  }
  return tokens;
}

function parseBlock(tokens, idx, minIndent) {
  if (idx >= tokens.length) return { value: null, next: idx };
  const first = tokens[idx];
  if (first.indent < minIndent) return { value: null, next: idx };

  const isSeq = first.text === '-' || first.text.startsWith('- ');
  if (isSeq) {
    return parseSequence(tokens, idx, first.indent);
  }
  return parseMapping(tokens, idx, first.indent);
}

function parseSequence(tokens, idx, seqIndent) {
  const arr = [];
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok.indent < seqIndent) break;
    if (tok.indent > seqIndent) break;
    if (!(tok.text === '-' || tok.text.startsWith('- '))) break;

    const rest = tok.text === '-' ? '' : tok.text.slice(2).trim();
    idx++;

    if (!rest) {
      if (idx < tokens.length && tokens[idx].indent > seqIndent) {
        const child = parseBlock(tokens, idx, tokens[idx].indent);
        arr.push(child.value);
        idx = child.next;
      } else {
        arr.push(null);
      }
      continue;
    }

    const colonIdx = findKeyColon(rest);
    if (colonIdx !== -1 && !rest.startsWith('"') && !rest.startsWith("'") && !rest.startsWith('[')) {
      // 行内开启一个对象项，如 `- path: a/b.md`
      const itemObj = {};
      const key = parseKey(rest.slice(0, colonIdx));
      const valRaw = stripInlineComment(rest.slice(colonIdx + 1)).trim();
      const itemIndent = seqIndent + 2;
      if (valRaw) {
        itemObj[key] = parseScalar(valRaw);
      } else if (idx < tokens.length && tokens[idx].indent > itemIndent) {
        const nested = parseBlock(tokens, idx, tokens[idx].indent);
        itemObj[key] = nested.value;
        idx = nested.next;
      } else {
        itemObj[key] = null;
      }
      // 读取该对象项其余同级键
      if (idx < tokens.length && tokens[idx].indent >= itemIndent) {
        const more = parseMapping(tokens, idx, tokens[idx].indent);
        Object.assign(itemObj, more.value);
        idx = more.next;
      }
      arr.push(itemObj);
    } else {
      arr.push(parseScalar(rest));
    }
  }
  return { value: arr, next: idx };
}

function parseMapping(tokens, idx, mapIndent) {
  const obj = {};
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok.indent < mapIndent) break;
    if (tok.indent > mapIndent) break;
    if (tok.text === '-' || tok.text.startsWith('- ')) break;

    const colonIdx = findKeyColon(tok.text);
    if (colonIdx === -1) {
      idx++;
      continue;
    }

    const key = parseKey(tok.text.slice(0, colonIdx));
    const valRaw = stripInlineComment(tok.text.slice(colonIdx + 1)).trim();
    idx++;

    if (valRaw !== '') {
      obj[key] = parseScalar(valRaw);
    } else if (idx < tokens.length && tokens[idx].indent > mapIndent) {
      const child = parseBlock(tokens, idx, tokens[idx].indent);
      obj[key] = child.value;
      idx = child.next;
    } else if (
      idx < tokens.length &&
      tokens[idx].indent === mapIndent &&
      (tokens[idx].text === '-' || tokens[idx].text.startsWith('- '))
    ) {
      // 允许无额外缩进的序列紧跟在键下方
      const child = parseSequence(tokens, idx, mapIndent);
      obj[key] = child.value;
      idx = child.next;
    } else {
      obj[key] = null;
    }
  }
  return { value: obj, next: idx };
}

export function parseYaml(text) {
  const tokens = tokenizeLines(text);
  if (tokens.length === 0) return {};
  return parseBlock(tokens, 0, tokens[0].indent).value;
}

function needsQuoting(str) {
  if (str === '') return true;
  if (/^\s|\s$/.test(str)) return true;
  if (/[\n\r\t]/.test(str)) return true;
  if (/^(true|false|null|~)$/i.test(str)) return true;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(str)) return true;
  if (/^[@*&!?,[\]{}"'|>`%-]/.test(str)) return true;
  if (str.includes(': ') || str.endsWith(':') || str.includes(' #') || str.startsWith('#')) {
    return true;
  }
  return false;
}

function formatKey(key) {
  return /^[A-Za-z0-9_.-]+$/.test(key) ? key : JSON.stringify(key);
}

function formatScalar(val) {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  const str = String(val);
  return needsQuoting(str) ? JSON.stringify(str) : str;
}

export function stringifyYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (value === null || value === undefined || typeof value !== 'object') {
    return formatScalar(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const lines = [];
    for (const item of value) {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        const keys = Object.keys(item);
        if (keys.length === 0) {
          lines.push(`${pad}- {}`);
        } else {
          keys.forEach((k, idx) => {
            const v = item[k];
            const prefix = idx === 0 ? `${pad}- ` : `${pad}  `;
            if (v !== null && typeof v === 'object' && ((Array.isArray(v) && v.length > 0) || (!Array.isArray(v) && Object.keys(v).length > 0))) {
              lines.push(`${prefix}${formatKey(k)}:`);
              lines.push(stringifyYaml(v, indent + 4));
            } else {
              lines.push(`${prefix}${formatKey(k)}: ${formatScalarOrEmpty(v)}`);
            }
          });
        }
      } else if (Array.isArray(item) && item.length > 0) {
        lines.push(`${pad}-`);
        lines.push(stringifyYaml(item, indent + 2));
      } else {
        lines.push(`${pad}- ${formatScalarOrEmpty(item)}`);
      }
    }
    return lines.join('\n');
  }

  const keys = Object.keys(value);
  if (keys.length === 0) return '{}';
  const lines = [];
  for (const k of keys) {
    const v = value[k];
    if (v === undefined) continue;
    if (v !== null && typeof v === 'object') {
      if (Array.isArray(v)) {
        if (v.length === 0) {
          lines.push(`${pad}${formatKey(k)}: []`);
        } else if (v.every((x) => typeof x !== 'object' && String(x).length < 24) && v.length <= 5 && k === 'domains') {
          lines.push(`${pad}${formatKey(k)}: [${v.map((x) => formatScalar(x)).join(', ')}]`);
        } else {
          lines.push(`${pad}${formatKey(k)}:`);
          lines.push(stringifyYaml(v, indent + 2));
        }
      } else if (Object.keys(v).length === 0) {
        lines.push(`${pad}${formatKey(k)}: {}`);
      } else {
        lines.push(`${pad}${formatKey(k)}:`);
        lines.push(stringifyYaml(v, indent + 2));
      }
    } else {
      lines.push(`${pad}${formatKey(k)}: ${formatScalar(v)}`);
    }
  }
  return lines.join('\n');
}

function formatScalarOrEmpty(v) {
  if (Array.isArray(v) && v.length === 0) return '[]';
  if (v && typeof v === 'object' && Object.keys(v).length === 0) return '{}';
  return formatScalar(v);
}

export function parseFrontmatter(markdown) {
  const norm = String(markdown || '').replace(/\r\n/g, '\n');
  const match = norm.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { data: {}, body: norm };
  return {
    data: parseYaml(match[1]) || {},
    body: match[2].replace(/^\n+/, ''),
  };
}

export function stringifyFrontmatter(data, body) {
  const fm = stringifyYaml(data).trimEnd();
  const cleanBody = String(body || '').replace(/^\n+/, '');
  return `---\n${fm}\n---\n\n${cleanBody}`;
}

export function stripCellDecorators(cell) {
  return String(cell || '')
    .trim()
    .replace(/^`(.+)`$/, '$1')
    .trim();
}

export function parseMarkdownTables(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const tables = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!trimmed.startsWith('|') || i + 1 >= lines.length) continue;

    const sepLine = lines[i + 1].trim();
    if (!/^\|(?:\s*:?-+:?\s*\|)+$/.test(sepLine)) continue;

    const splitRow = (rowStr) =>
      rowStr
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());

    const headers = splitRow(trimmed);
    const rows = [];
    let j = i + 2;
    while (j < lines.length) {
      const r = lines[j].trim();
      if (!r.startsWith('|')) break;
      const cells = splitRow(r);
      const isExample = cells[0]?.startsWith('（示例）') || cells[0]?.startsWith('(示例)') || cells[0] === '—';
      if (!isExample) {
        const rowObj = {};
        headers.forEach((h, idx) => {
          rowObj[h] = cells[idx] ?? '';
        });
        rows.push(rowObj);
      }
      j++;
    }
    tables.push({ headers, rows });
    i = j - 1;
  }
  return tables;
}

export function replaceAutoBlock(content, markerName, newInner) {
  const startTag = `<!-- AUTO:${markerName}:START -->`;
  const endTag = `<!-- AUTO:${markerName}:END -->`;
  const replacement = `${startTag}\n${newInner.trimEnd()}\n${endTag}`;
  const startIdx = content.indexOf(startTag);
  const endIdx = content.indexOf(endTag);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return (
      content.slice(0, startIdx) +
      replacement +
      content.slice(endIdx + endTag.length)
    );
  }
  return `${content.trimEnd()}\n\n${replacement}\n`;
}

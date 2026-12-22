// 零依赖 glob 匹配器（支持 **、*、? 与 ! 排除模式），统一使用 POSIX 路径分隔符

export function normalizePosixPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

export function globToRegExp(pattern) {
  const norm = normalizePosixPath(pattern);
  let re = '^';
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i];
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        // `**/` 匹配零层或多层目录；末尾 `**` 匹配任意字符
        if (norm[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 3;
        } else {
          re += '.*';
          i += 2;
        }
      } else {
        re += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      re += '[^/]';
      i += 1;
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      re += '\\' + ch;
      i += 1;
    } else {
      re += ch;
      i += 1;
    }
  }
  re += '$';
  return new RegExp(re);
}

export function matchAnyGlob(relPath, patterns) {
  const p = normalizePosixPath(relPath);
  if (!Array.isArray(patterns) || patterns.length === 0) return false;
  let matched = false;
  for (const raw of patterns) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const trimmed = raw.trim();
    if (trimmed.startsWith('!')) {
      const neg = globToRegExp(trimmed.slice(1));
      if (neg.test(p)) matched = false;
    } else {
      const pos = globToRegExp(trimmed);
      if (pos.test(p)) matched = true;
    }
  }
  return matched;
}

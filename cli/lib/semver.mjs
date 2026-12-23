// 零依赖严格 SemVer 解析、比较、范围匹配与发版升位校验

const STRICT_SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseSemver(raw, { allowPrefixV = false } = {}) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  if (allowPrefixV && /^[vV]/.test(s)) {
    s = s.slice(1);
  }
  const m = s.match(STRICT_SEMVER_RE);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
    build: m[5] || null,
    normalized: `${m[1]}.${m[2]}.${m[3]}${m[4] ? `-${m[4]}` : ''}`,
    raw: String(raw).trim(),
  };
}

function comparePrerelease(aPre, bPre) {
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1; // 正式版 > 预发布版
  if (bPre.length === 0) return -1;
  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) - Number(bi);
    if (aNum) return -1;
    if (bNum) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

export function compareSemver(aRaw, bRaw, opts = {}) {
  const a = typeof aRaw === 'object' && aRaw !== null ? aRaw : parseSemver(aRaw, opts);
  const b = typeof bRaw === 'object' && bRaw !== null ? bRaw : parseSemver(bRaw, opts);
  if (!a || !b) return null;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  return comparePrerelease(a.prerelease, b.prerelease);
}

/**
 * 推导未填允许版本范围时的默认范围：
 * - 1.x+ 默认同主版本（^X.0.0）
 * - 0.x 默认同次版本（~0.Y.0）
 */
export function defaultRangeFor(versionStr) {
  const v = parseSemver(versionStr, { allowPrefixV: true });
  if (!v) return null;
  if (v.major >= 1) return `^${v.major}.0.0`;
  return `~0.${v.minor}.0`;
}

function parsePartialVersion(str) {
  const cleaned = String(str || '').trim().replace(/^[vV]/, '');
  if (cleaned === '*' || cleaned.toLowerCase() === 'x') {
    return { major: null, minor: null, patch: null, prerelease: [] };
  }
  const [core, pre] = cleaned.split('-');
  const parts = core.split('.');
  if (parts.length > 3 || parts.length === 0) return null;
  const parsePart = (p) => {
    if (p === undefined || p === '*' || p.toLowerCase() === 'x') return null;
    if (!/^(0|[1-9]\d*)$/.test(p)) return NaN;
    return Number(p);
  };
  const major = parsePart(parts[0]);
  const minor = parts.length >= 2 ? parsePart(parts[1]) : null;
  const patch = parts.length >= 3 ? parsePart(parts[2]) : null;
  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) return null;
  if (major === null && (minor !== null || patch !== null)) return null;
  return {
    major,
    minor,
    patch,
    prerelease: pre ? pre.split('.') : [],
  };
}

function makeVer(major, minor, patch, prerelease = []) {
  return { major, minor, patch, prerelease };
}

function compileComparatorToken(token) {
  const t = token.trim();
  if (!t || t === '*' || t.toLowerCase() === 'x') {
    return [() => true];
  }

  // ^X.Y.Z
  if (t.startsWith('^')) {
    const p = parsePartialVersion(t.slice(1));
    if (!p || p.major === null) return null;
    const low = makeVer(p.major, p.minor ?? 0, p.patch ?? 0, p.prerelease);
    let high;
    if (p.major > 0) {
      high = makeVer(p.major + 1, 0, 0);
    } else if (p.minor !== null && p.minor > 0) {
      high = makeVer(0, p.minor + 1, 0);
    } else if (p.minor === null) {
      high = makeVer(1, 0, 0);
    } else if (p.patch !== null) {
      high = makeVer(0, 0, p.patch + 1);
    } else {
      high = makeVer(0, 1, 0);
    }
    return [(v) => compareSemver(v, low) >= 0 && compareSemver(v, high) < 0];
  }

  // ~X.Y.Z
  if (t.startsWith('~')) {
    const p = parsePartialVersion(t.slice(1));
    if (!p || p.major === null) return null;
    const low = makeVer(p.major, p.minor ?? 0, p.patch ?? 0, p.prerelease);
    const high =
      p.minor !== null
        ? makeVer(p.major, p.minor + 1, 0)
        : makeVer(p.major + 1, 0, 0);
    return [(v) => compareSemver(v, low) >= 0 && compareSemver(v, high) < 0];
  }

  // >= <= > < = ==
  const opMatch = t.match(/^(>=|<=|>|<|==|=)(.+)$/);
  if (opMatch) {
    const [, op, rest] = opMatch;
    const p = parsePartialVersion(rest);
    if (!p) return null;
    if (p.major === null) return [() => true];
    const target = makeVer(p.major, p.minor ?? 0, p.patch ?? 0, p.prerelease);
    if (op === '>=') return [(v) => compareSemver(v, target) >= 0];
    if (op === '<=') {
      if (p.minor === null) {
        const hi = makeVer(p.major + 1, 0, 0);
        return [(v) => compareSemver(v, hi) < 0];
      }
      if (p.patch === null) {
        const hi = makeVer(p.major, p.minor + 1, 0);
        return [(v) => compareSemver(v, hi) < 0];
      }
      return [(v) => compareSemver(v, target) <= 0];
    }
    if (op === '>') {
      if (p.minor === null) {
        const lo = makeVer(p.major + 1, 0, 0);
        return [(v) => compareSemver(v, lo) >= 0];
      }
      if (p.patch === null) {
        const lo = makeVer(p.major, p.minor + 1, 0);
        return [(v) => compareSemver(v, lo) >= 0];
      }
      return [(v) => compareSemver(v, target) > 0];
    }
    if (op === '<') return [(v) => compareSemver(v, target) < 0];
    if (op === '=' || op === '==') {
      if (p.minor === null) {
        const lo = makeVer(p.major, 0, 0);
        const hi = makeVer(p.major + 1, 0, 0);
        return [(v) => compareSemver(v, lo) >= 0 && compareSemver(v, hi) < 0];
      }
      if (p.patch === null) {
        const lo = makeVer(p.major, p.minor, 0);
        const hi = makeVer(p.major, p.minor + 1, 0);
        return [(v) => compareSemver(v, lo) >= 0 && compareSemver(v, hi) < 0];
      }
      return [(v) => compareSemver(v, target) === 0];
    }
  }

  // 裸版本号或 X-range（如 1.2.3, 1.2.x, 1.x）
  const p = parsePartialVersion(t);
  if (!p) return null;
  if (p.major === null) return [() => true];
  if (p.minor === null) {
    const lo = makeVer(p.major, 0, 0);
    const hi = makeVer(p.major + 1, 0, 0);
    return [(v) => compareSemver(v, lo) >= 0 && compareSemver(v, hi) < 0];
  }
  if (p.patch === null) {
    const lo = makeVer(p.major, p.minor, 0);
    const hi = makeVer(p.major, p.minor + 1, 0);
    return [(v) => compareSemver(v, lo) >= 0 && compareSemver(v, hi) < 0];
  }
  const exact = makeVer(p.major, p.minor, p.patch, p.prerelease);
  return [(v) => compareSemver(v, exact) === 0];
}

function compileRange(rangeStr) {
  if (!rangeStr || typeof rangeStr !== 'string') return null;
  const trimmed = rangeStr.trim();
  if (!trimmed) return null;

  const orParts = trimmed.split('||').map((s) => s.trim());
  if (orParts.some((p) => !p)) return null;

  const compiledOr = [];
  for (const part of orParts) {
    // 支持连字符区间：1.0.0 - 2.0.0
    const hyphen = part.match(/^([^\s]+)\s+-\s+([^\s]+)$/);
    if (hyphen) {
      const lo = compileComparatorToken(`>=${hyphen[1]}`);
      const hi = compileComparatorToken(`<=${hyphen[2]}`);
      if (!lo || !hi) return null;
      compiledOr.push([...lo, ...hi]);
      continue;
    }

    // 规范化操作符后多余空格（如 `>= 1.0.0` -> `>=1.0.0`）
    const normalized = part
      .replace(/,/g, ' ')
      .replace(/(>=|<=|>|<|==|=|\^|~)\s+/g, '$1')
      .trim();
    const tokens = normalized.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return null;

    const preds = [];
    for (const tok of tokens) {
      const compiled = compileComparatorToken(tok);
      if (!compiled) return null;
      preds.push(...compiled);
    }
    compiledOr.push(preds);
  }
  return compiledOr;
}

export function isValidRange(rangeStr) {
  return compileRange(rangeStr) !== null;
}

export function satisfiesRange(versionStr, rangeStr, opts = { allowPrefixV: true }) {
  const v = parseSemver(versionStr, opts);
  if (!v) return false;
  const compiled = compileRange(rangeStr);
  if (!compiled) return false;
  return compiled.some((andPreds) => andPreds.every((fn) => fn(v)));
}

/**
 * 校验发版升位规则：
 * - 新版本必须符合严格 SemVer（不含 v 前缀）
 * - 首次发版（prevVer 为空或「未发布」）不强制跳 1.0.0
 * - 1.x+ 含不兼容变更必须升主版本
 * - 0.x 含不兼容变更至少升次版本（不强制跳 1.0.0）
 */
export function validateReleaseBump(prevVer, newVer, hasBreaking) {
  const next = parseSemver(newVer, { allowPrefixV: false });
  if (!next) {
    return { ok: false, reason: `版本号 "${newVer}" 不符合严格 SemVer（须为 X.Y.Z，不含 v 前缀）` };
  }
  if (!prevVer || prevVer === '未发布') {
    return { ok: true, reason: null };
  }
  const prev = parseSemver(prevVer, { allowPrefixV: false });
  if (!prev) {
    return { ok: true, reason: null };
  }
  if (compareSemver(next, prev) <= 0) {
    return { ok: false, reason: `新版本 ${next.normalized} 必须大于上一已发布版本 ${prev.normalized}` };
  }
  if (hasBreaking) {
    if (prev.major >= 1) {
      if (next.major <= prev.major) {
        return {
          ok: false,
          reason: `1.x+ 版本含「不兼容」变更时必须升主版本（上一版本 ${prev.normalized}，当前 ${next.normalized}）`,
        };
      }
    } else {
      // 0.x 含不兼容至少升次版本（不强制跳 1.0.0）
      if (next.major === 0 && next.minor <= prev.minor) {
        return {
          ok: false,
          reason: `0.x 版本含「不兼容」变更时至少须升次版本（不强制跳 1.0.0；上一版本 ${prev.normalized}，当前 ${next.normalized}）`,
        };
      }
    }
  }
  return { ok: true, reason: null };
}

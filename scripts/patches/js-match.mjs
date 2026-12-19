export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Slices a Rolldown/esbuild bundled module delimited by `// src/...` comments.
 * Falls back to the full source when module markers are absent (e.g. unit-test fixtures).
 */
export function sliceModule(source, modulePath) {
  const markerRe = new RegExp(`^// ${escapeRegExp(modulePath)}\\r?\\n`, "m");
  const match = markerRe.exec(source);
  if (!match) {
    return { start: 0, end: source.length, text: source, found: false };
  }

  const start = match.index;
  const nextMarkerRe = /\r?\n\/\/ src\//g;
  nextMarkerRe.lastIndex = match.index + match[0].length;
  const nextMatch = nextMarkerRe.exec(source);
  const end = nextMatch ? nextMatch.index + 1 : source.length;
  return { start, end, text: source.slice(start, end), found: true };
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "delete",
  "void",
  "typeof",
  "yield",
  "await",
  "in",
  "instanceof",
  "new",
  "of",
  "else",
  "do",
]);

function isRegexStart(source, slashIndex) {
  let i = slashIndex - 1;
  while (i >= 0 && /\s/.test(source[i])) i -= 1;
  if (i < 0) return true;

  const ch = source[i];
  if ("([{:;,=!?&|+-*%^~".includes(ch)) return true;
  if (ch === ">") {
    if (i > 0 && source[i - 1] === "=") return true; // arrow =>
  }

  if (/[A-Za-z0-9_$]/.test(ch)) {
    let start = i;
    while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1])) start -= 1;
    const word = source.slice(start, i + 1);
    return REGEX_PRECEDING_KEYWORDS.has(word);
  }

  return false;
}

function skipSimpleString(source, startIndex, quote) {
  let i = startIndex + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return source.length;
}

function skipRegexLiteral(source, startIndex) {
  let i = startIndex + 1;
  let inCharClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
    } else if (ch === "]") {
      inCharClass = false;
    } else if (ch === "/" && !inCharClass) {
      i += 1;
      while (i < source.length && /[A-Za-z]/.test(source[i])) i += 1;
      return i;
    } else if (ch === "\n" || ch === "\r") {
      return startIndex + 1;
    }
    i += 1;
  }
  return source.length;
}

function skipTemplateLiteral(source, startIndex) {
  let i = startIndex + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") return i + 1;
    if (ch === "$" && source[i + 1] === "{") {
      const closeBrace = findMatchingDelimiter(source, i + 1, "{", "}");
      if (closeBrace === -1) return source.length;
      i = closeBrace + 1;
      continue;
    }
    i += 1;
  }
  return source.length;
}

/**
 * If `index` begins a string, template literal, comment, or regex literal,
 * returns the index immediately after it; otherwise returns `index`.
 */
export function skipNonCodeToken(source, index) {
  const ch = source[index];
  if (ch === "'" || ch === '"') {
    return skipSimpleString(source, index, ch);
  }
  if (ch === "`") {
    return skipTemplateLiteral(source, index);
  }
  if (ch === "/") {
    const next = source[index + 1];
    if (next === "/") {
      let i = index + 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      return i;
    }
    if (next === "*") {
      const close = source.indexOf("*/", index + 2);
      return close === -1 ? source.length : close + 2;
    }
    if (isRegexStart(source, index)) {
      return skipRegexLiteral(source, index);
    }
  }
  return index;
}

export function skipWhitespaceAndComments(source, index) {
  let i = index;
  while (i < source.length) {
    if (/\s/.test(source[i])) {
      i += 1;
      continue;
    }
    if (source[i] === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      i = skipNonCodeToken(source, i);
      continue;
    }
    break;
  }
  return i;
}

export function findMatchingDelimiter(source, openIndex, openChar = "{", closeChar = "}") {
  if (source[openIndex] !== openChar) return -1;
  let depth = 0;
  let i = openIndex;

  while (i < source.length) {
    const nextNonCode = skipNonCodeToken(source, i);
    if (nextNonCode !== i) {
      i = nextNonCode;
      continue;
    }

    const ch = source[i];
    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }

  return -1;
}

export function findAllMatches(source, pattern, baseOffset = 0) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const results = [];
  for (const match of source.matchAll(re)) {
    results.push({
      match,
      start: baseOffset + match.index,
      end: baseOffset + match.index + match[0].length,
    });
  }
  return results;
}

export function findUniqueMatch(source, pattern, baseOffset = 0) {
  const matches = findAllMatches(source, pattern, baseOffset);
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Finds all balanced delimiter blocks following matches of `anchorPattern`.
 * Returned offsets are relative to `baseOffset` (so slices map cleanly to the full source).
 */
export function findBlocks(
  source,
  anchorPattern,
  { openChar = "{", closeChar = "}", baseOffset = 0, maxGap = 160 } = {},
) {
  const matches = findAllMatches(source, anchorPattern, 0);
  const blocks = [];

  for (const item of matches) {
    let openIndex = -1;
    const matchText = item.match[0];
    if (matchText.endsWith(openChar)) {
      openIndex = item.end - 1;
    } else {
      let i = item.end;
      const limit = Math.min(source.length, item.end + maxGap);
      while (i < limit) {
        const nextNonCode = skipNonCodeToken(source, i);
        if (nextNonCode !== i) {
          i = nextNonCode;
          continue;
        }
        if (source[i] === openChar) {
          openIndex = i;
          break;
        }
        if (source[i] === ";" && openChar === "{") {
          break;
        }
        i += 1;
      }
    }

    if (openIndex === -1) continue;
    const closeIndex = findMatchingDelimiter(source, openIndex, openChar, closeChar);
    if (closeIndex === -1) continue;

    blocks.push({
      match: item.match,
      start: baseOffset + item.start,
      openIndex: baseOffset + openIndex,
      closeIndex: baseOffset + closeIndex,
      end: baseOffset + closeIndex + 1,
      header: source.slice(item.start, openIndex),
      body: source.slice(openIndex + 1, closeIndex),
      bodyStart: baseOffset + openIndex + 1,
      bodyEnd: baseOffset + closeIndex,
    });
  }

  return blocks;
}

export function findUniqueBlock(source, anchorPattern, options = {}) {
  const predicate = options.predicate ?? null;
  const blocks = findBlocks(source, anchorPattern, options);
  const filtered = predicate ? blocks.filter(predicate) : blocks;
  return filtered.length === 1 ? filtered[0] : null;
}

/**
 * Splits a `[ ... ]` array body into top-level element spans (skipping nested structures).
 * Offsets are relative to `source` (plus `baseOffset`).
 */
export function splitTopLevelArrayElements(source, arrayOpenIndex, arrayCloseIndex, baseOffset = 0) {
  const elements = [];
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let elemStart = arrayOpenIndex + 1;
  let i = arrayOpenIndex + 1;

  const pushElement = (rawStart, rawEnd) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && /\s/.test(source[s])) s += 1;
    while (e > s && /\s/.test(source[e - 1])) e -= 1;
    if (e > s) {
      elements.push({
        start: baseOffset + s,
        end: baseOffset + e,
        text: source.slice(s, e),
      });
    }
  };

  while (i < arrayCloseIndex) {
    const nextNonCode = skipNonCodeToken(source, i);
    if (nextNonCode !== i) {
      i = nextNonCode;
      continue;
    }

    const ch = source[i];
    if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen -= 1;
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace -= 1;
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket -= 1;
    else if (ch === "," && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      pushElement(elemStart, i);
      elemStart = i + 1;
    }
    i += 1;
  }

  pushElement(elemStart, arrayCloseIndex);
  return elements;
}

/**
 * Splits a top-level ternary expression `cond ? consequent : alternate`.
 * Returns `null` if the expression is not a top-level ternary.
 */
export function splitTopLevelTernary(expr) {
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let questionIndex = -1;
  let nestedTernaries = 0;
  let i = 0;

  while (i < expr.length) {
    const nextNonCode = skipNonCodeToken(expr, i);
    if (nextNonCode !== i) {
      i = nextNonCode;
      continue;
    }

    const ch = expr[i];
    if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen -= 1;
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace -= 1;
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket -= 1;
    else if (depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      if (ch === "?") {
        // Ignore optional chaining `?.` and nullish coalescing `??`
        if (expr[i + 1] === "." || expr[i + 1] === "?" || expr[i - 1] === "?") {
          i += 1;
          continue;
        }
        if (questionIndex === -1) {
          questionIndex = i;
        } else {
          nestedTernaries += 1;
        }
      } else if (ch === ":" && questionIndex !== -1) {
        if (nestedTernaries === 0) {
          return {
            condition: expr.slice(0, questionIndex).trim(),
            consequent: expr.slice(questionIndex + 1, i).trim(),
            alternate: expr.slice(i + 1).trim(),
          };
        }
        nestedTernaries -= 1;
      }
    }
    i += 1;
  }

  return null;
}

/**
 * Resolves a Rolldown-suffixed Effect/helper identifier (e.g. `catchCause$3`, `logWarning$5`).
 * Prefers a unique match referenced in `scopeText`, then falls back to `canonicalPatterns`
 * against `fullSource`. Never guesses hardcoded `$N` names.
 */
export function resolveEffectSymbol(
  fullSource,
  scopeText,
  baseName,
  { scopeUsagePatterns = [], canonicalPatterns = [], allowAnyScopeIdentifier = false } = {},
) {
  for (const pattern of scopeUsagePatterns) {
    const matches = findAllMatches(scopeText, pattern);
    const names = [...new Set(matches.map((item) => item.match[1]).filter(Boolean))];
    if (names.length === 1) return names[0];
  }

  if (allowAnyScopeIdentifier) {
    const idRe = new RegExp(`\\b(${escapeRegExp(baseName)}(?:\\$\\d+)?)\\b`, "g");
    const names = [...new Set([...scopeText.matchAll(idRe)].map((m) => m[1]))];
    if (names.length === 1) return names[0];
  }

  for (const pattern of canonicalPatterns) {
    const matches = findAllMatches(fullSource, pattern);
    const names = [...new Set(matches.map((item) => item.match[1]).filter(Boolean))];
    if (names.length === 1) return names[0];
  }

  return null;
}

/**
 * Applies non-overlapping `{ start, end, replacement }` span edits atomically in reverse order.
 */
export function applySpanEdits(source, edits) {
  if (!Array.isArray(edits) || edits.length === 0) {
    return source;
  }

  const normalized = edits.map((edit) => {
    if (
      typeof edit.start !== "number" ||
      typeof edit.end !== "number" ||
      typeof edit.replacement !== "string" ||
      edit.start < 0 ||
      edit.end < edit.start ||
      edit.end > source.length
    ) {
      throw new Error(`Invalid span edit: [${edit.start}, ${edit.end}] for length ${source.length}`);
    }
    return edit;
  });

  const asc = [...normalized].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < asc.length; i += 1) {
    if (asc[i].start < asc[i - 1].end) {
      throw new Error(
        `Overlapping span edits: [${asc[i - 1].start}, ${asc[i - 1].end}] and [${asc[i].start}, ${asc[i].end}]`,
      );
    }
  }

  let updated = source;
  for (let i = asc.length - 1; i >= 0; i -= 1) {
    const edit = asc[i];
    updated = updated.slice(0, edit.start) + edit.replacement + updated.slice(edit.end);
  }
  return updated;
}

// Pure deterministic text counting & fold calculation.
// Supports graphemes, codepoints, utf16, and full offline twitter-text v3 x-weighted counting.
// CRITICAL: Never NFC-normalize the entire source string upfront — normalizing per
// grapheme cluster preserves exact UTF-16 source offsets for overflow highlighting.
const NON_ASCII_OR_CR = /[^\x00-\x7f]|\r/;
let cachedSegmenter;
let segmenterChecked = false;

export function getGraphemeSegmenter() {
  if (!segmenterChecked) {
    segmenterChecked = true;
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      try {
        cachedSegmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
      } catch {
        cachedSegmenter = null;
      }
    }
  }
  return cachedSegmenter;
}

export function countGraphemes(s) {
  if (!NON_ASCII_OR_CR.test(s)) return s.length;
  const seg = getGraphemeSegmenter();
  if (seg) {
    let n = 0;
    for (const _ of seg.segment(s)) n++;
    return n;
  }
  return Array.from(s).length;
}

export function sliceGraphemes(s, max) {
  if (max <= 0) return "";
  const seg = getGraphemeSegmenter();
  if (seg) {
    let n = 0;
    let end = s.length;
    for (const part of seg.segment(s)) {
      if (n >= max) {
        end = part.index;
        break;
      }
      n++;
    }
    return n >= max ? s.slice(0, end) : s;
  }
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join("");
}

const TRAILING_URL_PUNCT_RE = /[.,;:!?)\]"'’”]+$/;
const URL_RE = /(?:https?:\/\/[^\s<>\]\)`"]+|(?<![@\w/.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|co|ai|dev|app|blog|me|info|edu|gov|uk|in|us|ca|au|de|fr|jp|ly|gg|xyz|sh|so|to|cc|tv|fm|news|substack|be)(?:\/[^\s<>\]\)`"]*)?)/gi;

const PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;
const FLAG_PAIR_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
const KEYCAP_RE = /^[0-9#*]\uFE0F?\u20E3$/u;

export function extractUrls(text) {
  const src = String(text ?? "");
  const out = [];
  URL_RE.lastIndex = 0;
  let m;
  while ((m = URL_RE.exec(src)) !== null) {
    const raw = m[0];
    const trimmed = raw.replace(TRAILING_URL_PUNCT_RE, "");
    if (!trimmed) continue;
    // Avoid matching abbreviations or decimals like "e.g." or "v2.1"
    if (/^\d+\.\d+$/.test(trimmed)) continue;
    const from = m.index;
    const to = from + trimmed.length;
    out.push({ from, to, url: trimmed });
  }
  return out;
}

function isWeightTwoEmojiCluster(cluster) {
  if (!cluster) return false;
  if (FLAG_PAIR_RE.test(cluster) || KEYCAP_RE.test(cluster)) return true;
  if (PICTOGRAPHIC_RE.test(cluster)) return true;
  return false;
}

function isXWeightOneCodePoint(cp) {
  return (
    (cp >= 0x0000 && cp <= 0x10ff) ||
    (cp >= 0x2000 && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x201f) ||
    (cp >= 0x2032 && cp <= 0x2037)
  );
}

function isFastW1(c) {
  return (c < 0x80 && c !== 0x0d) || (c >= 0x2010 && c <= 0x201f);
}

function clusterXWeight(cluster) {
  if (cluster.length === 1 && isFastW1(cluster.charCodeAt(0))) return 1;
  if (isWeightTwoEmojiCluster(cluster)) return 2;
  const nfc = cluster.normalize("NFC");
  let w = 0;
  for (const ch of nfc) {
    const cp = ch.codePointAt(0);
    w += isXWeightOneCodePoint(cp) ? 1 : 2;
  }
  return w;
}

export function codePointCountFast(src) {
  if (!NON_ASCII_OR_CR.test(src)) return src.length;
  let count = src.length;
  for (let i = 0; i < src.length - 1; i++) {
    const c = src.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = src.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { count--; i++; }
    }
  }
  return count;
}

function walkXWeightedSlice(slice, baseOffset, max, state) {
  const len = slice.length;
  const seg = getGraphemeSegmenter();
  let i = 0;
  while (i < len) {
    let j = i;
    while (j < len && isFastW1(slice.charCodeAt(j))) j++;
    // Keep preceding char in segmenter chunk if stopped at non-ASCII (combining marks / keycaps).
    if (j < len && slice.charCodeAt(j) >= 0x80 && j > i) j--;
    if (j > i) {
      const run = j - i;
      if (state.overflowOffset === null && max > 0 && state.total + run > max) {
        state.overflowOffset = baseOffset + i + (max - state.total);
      }
      state.total += run;
      i = j;
      if (i >= len) break;
    }
    let k = i + 1;
    while (k < len) {
      const c = slice.charCodeAt(k);
      if (!isFastW1(c)) { k++; continue; }
      if (c === 0x0a && slice.charCodeAt(k - 1) === 0x0d) { k++; continue; }
      if (k + 1 < len && !isFastW1(slice.charCodeAt(k + 1)) && slice.charCodeAt(k + 1) >= 0x80) { k++; continue; }
      const prev = slice.charCodeAt(k - 1);
      if ((prev >= 0x0600 && prev <= 0x08ff) || (prev >= 0xdc00 && prev <= 0xdfff)) { k++; continue; }
      break;
    }
    const sub = slice.slice(i, k);
    if (seg) {
      for (const part of seg.segment(sub)) {
        const w = clusterXWeight(part.segment);
        if (state.overflowOffset === null && max > 0 && state.total + w > max) {
          state.overflowOffset = baseOffset + i + part.index;
        }
        state.total += w;
      }
    } else {
      let idx = 0;
      for (const ch of sub) {
        const w = clusterXWeight(ch);
        if (state.overflowOffset === null && max > 0 && state.total + w > max) {
          state.overflowOffset = baseOffset + i + idx;
        }
        state.total += w;
        idx += ch.length;
      }
    }
    i = k;
  }
}

export function measureXWeighted(text, { urlWeight = 23, max = 280 } = {}) {
  const src = String(text ?? "");
  const urls = extractUrls(src);
  const state = { total: 0, overflowOffset: null };
  let pos = 0;

  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    if (u.from > pos) {
      walkXWeightedSlice(src.slice(pos, u.from), pos, max, state);
    }
    if (state.overflowOffset === null && max > 0 && state.total + urlWeight > max) {
      state.overflowOffset = u.from;
    }
    state.total += urlWeight;
    pos = u.to;
  }
  if (pos < src.length) {
    walkXWeightedSlice(pos === 0 ? src : src.slice(pos), pos, max, state);
  }

  return {
    weighted: state.total,
    urls,
    overflowOffset: state.overflowOffset,
  };
}

function measureWithStrategy(text, strategy, { urlWeight = 0, effectiveMax = 0 } = {}) {
  const src = String(text ?? "");
  if (strategy === "x-weighted") {
    const x = measureXWeighted(src, { urlWeight: urlWeight || 23, max: effectiveMax });
    return { primary: x.weighted, overflowOffset: x.overflowOffset, urls: x.urls };
  }
  if (strategy === "utf16") {
    return {
      primary: src.length,
      overflowOffset: effectiveMax > 0 && src.length > effectiveMax ? effectiveMax : null,
      urls: extractUrls(src),
    };
  }
  const urls = urlWeight > 0 ? extractUrls(src) : [];
  let total = 0, overflowOffset = null, pos = 0;
  const step = (from, w) => {
    if (overflowOffset === null && effectiveMax > 0 && total + w > effectiveMax) overflowOffset = from;
    total += w;
  };
  const walkSlice = (slice, base) => {
    if (!NON_ASCII_OR_CR.test(slice)) {
      const len = slice.length;
      if (overflowOffset === null && effectiveMax > 0 && total + len > effectiveMax) {
        overflowOffset = base + (effectiveMax - total);
      }
      total += len;
      return;
    }
    const seg = strategy !== "codepoints" ? getGraphemeSegmenter() : null;
    if (seg) {
      for (const part of seg.segment(slice)) step(base + part.index, 1);
      return;
    }
    let local = base;
    for (const ch of slice) { step(local, 1); local += ch.length; }
  };
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    if (u.from > pos) walkSlice(src.slice(pos, u.from), pos);
    step(u.from, urlWeight);
    pos = u.to;
  }
  if (pos < src.length) walkSlice(pos === 0 ? src : src.slice(pos), pos);
  return { primary: total, overflowOffset, urls };
}

export function measureText(text, countingSpec = {}, { maxOverride = null, numberingToken = "" } = {}) {
  const src = String(text ?? "");
  const strategy = countingSpec.strategy || "graphemes";
  const urlWeight = countingSpec.urlWeight || 0;
  const rawMax = maxOverride != null ? maxOverride : (countingSpec.max || 0);
  const reserveNumbering = Boolean(countingSpec.includeNumberingInBudget && numberingToken);
  const numberingWeight = reserveNumbering
    ? measureWithStrategy(numberingToken, strategy, { urlWeight: 0, effectiveMax: 0 }).primary
    : 0;
  const effectiveMax = rawMax > 0 ? Math.max(0, rawMax - numberingWeight) : 0;

  const isAsciiLf = !NON_ASCII_OR_CR.test(src);
  const res = measureWithStrategy(src, strategy, { urlWeight, effectiveMax });
  const graphemes = isAsciiLf ? src.length : (strategy === "graphemes" && urlWeight === 0 ? res.primary : countGraphemes(src));
  const codepoints = isAsciiLf ? src.length : codePointCountFast(src);
  const utf16 = src.length;
  const weighted = res.primary + numberingWeight;
  const remaining = rawMax > 0 ? rawMax - weighted : null;
  const overBy = rawMax > 0 && weighted > rawMax ? weighted - rawMax : 0;

  return {
    strategy,
    weighted,
    textWeighted: res.primary,
    numberingWeight,
    graphemes,
    codepoints,
    utf16,
    max: rawMax,
    effectiveMax,
    remaining,
    overBy,
    overflowOffset: res.overflowOffset,
    urls: res.urls,
  };
}

export function computeFold(text, foldSpec, hasMedia = false) {
  if (!foldSpec) return null;
  const src = String(text ?? "");
  const charsPerLine = foldSpec.charsPerLine || 65;
  const charLimit = hasMedia && foldSpec.withMediaChars > 0
    ? foldSpec.withMediaChars
    : (foldSpec.maxWeighted || foldSpec.maxChars || 0);
  const lineLimit = foldSpec.maxVisualLines || 0;

  let charCut = null;
  if (charLimit > 0) {
    if (foldSpec.maxWeighted > 0) {
      const x = measureXWeighted(src, { urlWeight: 23, max: charLimit });
      if (x.overflowOffset !== null) charCut = x.overflowOffset;
    } else if (src.length > charLimit) {
      charCut = charLimit;
    }
  }

  let lineCut = null;
  if (lineLimit > 0) {
    let visualLines = 0;
    let pos = 0;
    const lines = src.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const wrapped = Math.max(1, Math.ceil(line.length / charsPerLine));
      if (visualLines + wrapped > lineLimit) {
        const remainingLines = Math.max(0, lineLimit - visualLines);
        lineCut = pos + Math.min(line.length, remainingLines * charsPerLine);
        break;
      }
      visualLines += wrapped;
      pos += line.length + 1;
    }
  }

  if (charCut === null && lineCut === null) {
    return { offset: null, triggered: false, reason: null, previewText: src, remainingChars: charLimit > 0 ? Math.max(0, charLimit - src.length) : null };
  }
  const useLine = lineCut !== null && (charCut === null || lineCut < charCut);
  const offset = useLine ? lineCut : charCut;
  return {
    offset,
    triggered: true,
    reason: useLine ? "lines" : "chars",
    previewText: src.slice(0, offset),
    remainingChars: 0,
  };
}

// Sentence segmentation.
// Preferred: Intl.Segmenter('en',{granularity:'sentence'}) then tested
// protections for abbreviations / decimals / URLs / domains.
// Fallback: deterministic scanner with abbreviation list, initials, decimals,
// ellipses, closing quotes/parens, ?!, punctuation-free final fragments.
// Paragraph ends can close a prose fragment; empty lines are not sentences.

const ABBREVS = new Set([
  "dr", "mr", "mrs", "ms", "prof", "sr", "jr", "st", "vs", "etc", "approx",
  "no", "fig", "eq", "al", "us", "u.s",
  "e.g", "i.e", "eg", "ie",
]);

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s]+/g;
const NUM_RE = /\b\d+\.\d+\b/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const DOM_RE = /\b[\w-]+\.(?:com|org|net|edu|gov|io|app|ai|in|uk|de|fr)\b/gi;
const WORD_END_RE = /([A-Za-z][A-Za-z.]*)$/;
const WORD_END_TRAIL_RE = /([A-Za-z][A-Za-z.]*)\s*["'”’)\]]*\s*$/;
const CAP_START_RE = /^\s*["'”’)\]]*\s*([A-Z(])/;
const FIRST_ALPHA_RE = /^\s*["'“‘(\[]*\s*([A-Za-z])/;
const US_ABBREV_RE = /^[A-Za-z]\.[A-Za-z]$/;
const ALNUM_RE = /[\p{L}\p{N}]/u;
const CLOSE_PUNCT_RE = /["'”’)\]]/;
const TRAILING_WS_RE = /\s+$/;

function protectSpans(text) {
  // returns sorted array of [from,to) spans that must not split: decimals, urls, domains, emails
  const spans = [];
  const push = (from, to) => spans.push([from, to]);
  let m;
  if (text.indexOf("://") !== -1 || text.indexOf("www.") !== -1) {
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(text)) !== null) push(m.index, m.index + m[0].length);
  }
  const hasDot = text.indexOf(".") !== -1;
  if (hasDot) {
    NUM_RE.lastIndex = 0;
    while ((m = NUM_RE.exec(text)) !== null) push(m.index, m.index + m[0].length);
  }
  if (text.indexOf("@") !== -1) {
    EMAIL_RE.lastIndex = 0;
    while ((m = EMAIL_RE.exec(text)) !== null) push(m.index, m.index + m[0].length);
  }
  if (spans.length > 1) spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (hasDot) {
    const baseLen = spans.length;
    DOM_RE.lastIndex = 0;
    let added = false;
    while ((m = DOM_RE.exec(text)) !== null) {
      if (!inSpans(spans, m.index, baseLen)) { push(m.index, m.index + m[0].length); added = true; }
    }
    if (added && spans.length > 1) spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  return spans;
}

function inSpans(spans, idx, limit = spans.length) {
  if (!limit) return false;
  if (limit <= 8) {
    for (let i = 0; i < limit; i++) if (idx >= spans[i][0] && idx < spans[i][1]) return true;
    return false;
  }
  let lo = 0, hi = limit - 1, hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid][0] <= idx) { hit = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  for (let i = hit; i >= 0; i--) {
    if (idx < spans[i][1]) return true;
    if (spans[i][1] <= spans[hit][0] && i < hit) break;
  }
  return false;
}

let cachedSentenceSeg;
let sentenceSegChecked = false;
function getSentenceSegmenter() {
  if (!sentenceSegChecked) {
    sentenceSegChecked = true;
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      try { cachedSentenceSeg = new Intl.Segmenter("en", { granularity: "sentence" }); }
      catch { cachedSentenceSeg = null; }
    }
  }
  return cachedSentenceSeg;
}

export function segmentSentences(text, opts = {}) {
  const forceFallback = !!opts.forceFallback;
  const seg = !forceFallback ? getSentenceSegmenter() : null;
  const spans = protectSpans(text);
  let raw;
  let usedFallback = !seg;
  if (seg) {
    try {
      raw = segmentWithIntl(text, seg);
    } catch {
      raw = fallbackSegment(text, spans);
      usedFallback = true;
    }
  } else {
    raw = fallbackSegment(text, spans);
  }
  // post-process: merge fragments split on protected abbreviations
  const merged = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    if (merged.length === 0) { merged.push(s); continue; }
    const prev = merged[merged.length - 1];
    if (shouldMerge(prev, s, spans)) {
      prev.to = s.to;
      prev.text = text.slice(prev.from, prev.to);
    } else merged.push(s);
  }
  // drop whitespace-only / empty
  const out = [];
  for (let i = 0; i < merged.length; i++) {
    if (ALNUM_RE.test(merged[i].text)) out.push(merged[i]);
  }
  return { sentences: out, usedFallback };
}

function segmentWithIntl(text, seg) {
  const out = [];
  for (const s of seg.segment(text)) {
    const trimmedEnd = s.segment.replace(TRAILING_WS_RE, "");
    if (trimmedEnd.length > 0) out.push({ from: s.index, to: s.index + trimmedEnd.length, text: trimmedEnd });
  }
  return out;
}

function fallbackSegment(text, spans) {
  const out = [];
  let start = 0;
  const n = text.length;
  let i = 0;
  const isBoundary = (idx) => {
    const c = text[idx];
    if (c !== "." && c !== "?" && c !== "!") return false;
    if (inSpans(spans, idx)) return false;
    if (c === "." && text[idx + 1] === ".") return false;
    const before = text.slice(Math.max(0, idx - 12), idx);
    const wordM = before.match(WORD_END_RE);
    if (wordM) {
      const word = wordM[1].replace(/\./g, "").toLowerCase();
      const withDots = wordM[1].toLowerCase();
      if (ABBREVS.has(word) || ABBREVS.has(withDots.replace(/\.+$/, ""))) {
        const rest = text.slice(idx + 1);
        if (word === "etc" || word === "vs") {
          return Boolean(CAP_START_RE.test(rest) || /^\s*$/.test(rest));
        }
        return false;
      }
      if (/^[A-Z]\.?$/.test(wordM[1])) return false;
      if (US_ABBREV_RE.test(wordM[1])) return false;
    }
    return true;
  };
  while (i < n) {
    if (isBoundary(i)) {
      let end = i + 1;
      while (end < n && CLOSE_PUNCT_RE.test(text[end])) end++;
      const chunk = text.slice(start, end);
      if (ALNUM_RE.test(chunk)) out.push({ from: start, to: end, text: chunk });
      let ns = end;
      while (ns < n && (text[ns] === " " || text[ns] === "\t")) ns++;
      if (text[ns] === "\n") {
        while (ns < n && /\s/.test(text[ns])) ns++;
      }
      start = ns;
      i = ns;
      continue;
    }
    if (text[i] === "\n" && text[i + 1] === "\n") {
      const chunk = text.slice(start, i);
      if (ALNUM_RE.test(chunk)) out.push({ from: start, to: i, text: chunk });
      let ns = i;
      while (ns < n && /\s/.test(text[ns])) ns++;
      start = ns;
      i = ns;
      continue;
    }
    i++;
  }
  const tail = text.slice(start);
  if (ALNUM_RE.test(tail)) out.push({ from: start, to: n, text: tail });
  return out;
}

function shouldMerge(prev, cur, spans) {
  const prevText = prev.text;
  const wordM = prevText.match(WORD_END_TRAIL_RE);
  if (wordM) {
    const w = wordM[1].replace(/\.+$/, "").toLowerCase();
    const dotted = wordM[1].toLowerCase().replace(/\.+$/, "");
    if (ABBREVS.has(w) || ABBREVS.has(dotted)) {
      if (w === "etc" || w === "vs") {
        const first = (cur.text.match(FIRST_ALPHA_RE) || [])[1];
        if (first && first === first.toUpperCase()) return false;
        return true;
      }
      return true;
    }
    if (US_ABBREV_RE.test(wordM[1].replace(/\s.*$/, ""))) return true;
  }
  if (inSpans(spans, prev.to - 1)) return true;
  return false;
}

// Shared rule helpers: offset-safe matching, dedupe, sort.
export function makeIssue({ ruleId, category, severity = "review", confidence = "heuristic", from, to, text, explanation, alternatives = [], fix = null }) {
  return {
    id: `${ruleId}@${from}-${to}`,
    ruleId, category, severity, confidence, from, to,
    exactText: text.slice(from, to),
    explanation, alternatives, fix,
  };
}

export function dedupeSort(issues) {
  if (issues.length <= 1) return issues;
  const seen = new Set();
  const out = [];
  for (const i of issues) {
    const k = `${i.ruleId}:${i.from}:${i.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  out.sort((a, b) => a.from - b.from || severityRank(a.severity) - severityRank(b.severity));
  return out;
}

function severityRank(s) {
  return s === "limit" ? 0 : s === "review" ? 1 : 2;
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
export function isWordCharAt(text, idx) {
  if (idx < 0 || idx >= text.length) return false;
  const c = text.charCodeAt(idx);
  if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  return WORD_CHAR_RE.test(text[idx]);
}

// Find all case-insensitive matches of phrases with word boundaries, UTF-16 offsets.
export function findPhrases(text, phrases, { from = 0, to = text.length, lower = text.toLowerCase() } = {}) {
  const out = [];
  for (const p of phrases) {
    const needle = p.toLowerCase();
    let idx = lower.indexOf(needle, from);
    while (idx !== -1 && idx + needle.length <= to) {
      if (!isWordCharAt(text, idx - 1) && !isWordCharAt(text, idx + needle.length)) {
        out.push({ from: idx, to: idx + needle.length, match: text.slice(idx, idx + needle.length) });
      }
      idx = lower.indexOf(needle, idx + 1);
    }
  }
  return out;
}

export function preserveCase(orig, repl) {
  if (!orig || !repl) return repl;
  if (orig === orig.toUpperCase() && orig.length > 1) return repl.toUpperCase();
  if (orig[0] === orig[0].toUpperCase()) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

export function inRanges(ranges, from, to) {
  const len = ranges.length;
  if (!len) return false;
  if (len <= 8) {
    for (let i = 0; i < len; i++) if (from < ranges[i].to && to > ranges[i].from) return true;
    return false;
  }
  let lo = 0, hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (r.to <= from) lo = mid + 1;
    else if (r.from >= to) hi = mid - 1;
    else return true;
  }
  // Check neighbors in case distinct kinds overlap with slightly different spans.
  for (let i = hi; i >= 0 && ranges[i].from < to; i--) {
    if (ranges[i].to > from) return true;
  }
  return false;
}

export function insideRanges(ranges, from, to) {
  const len = ranges.length;
  if (!len) return false;
  if (len <= 8) {
    for (let i = 0; i < len; i++) if (from >= ranges[i].from && to <= ranges[i].to) return true;
    return false;
  }
  let lo = 0, hi = len - 1, hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid].from <= from) { hit = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  for (let i = hit; i >= 0; i--) {
    if (ranges[i].to >= to) return true;
    if (ranges[i].to <= from) break;
  }
  return false;
}

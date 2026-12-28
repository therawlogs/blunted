// Markdown scope scanner — documented small scanner, NOT full CommonMark.
// Never deletes text or changes length; returns offset ranges into original string.
// Offsets are half-open UTF-16 indices matching textarea selectionStart/End.

import { inRanges } from "./rules/helpers.js";

function escapeRegexLocal(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const FM_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/;
const FENCE_RE = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\r?\n|$)/g;
const INLINE_RE = /`[^`\n]+`/g;
const ATX_RE = /^\s{0,3}#{1,6}\s+\S/;
const SETEXT_RE = /^\s{0,3}(=+|-+)\s*$/;
const HR_RE = /^\s{0,3}(?:\*{3,}|_{3,})\s*$/;
const QUOTE_RE = /^\s{0,3}>\s?/;
const REF_RE = /^\s{0,3}\[[^\]]+\]:\s*\S/;
const TAG_RE = /<[^<>\n]+>/g;
const LINK_RE = /(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>\]\)`]+/g;
const AUTO_RE = /<(https?:\/\/[^<>\s]+)>/g;
const SOCIAL_SPECS = [
  { re: /(^|[^\p{L}\p{N}_])(@[a-zA-Z0-9_]{1,30})/gu, kind: "social-mention", ch: "@" },
  { re: /(^|[^\p{L}\p{N}_#&])(#[a-zA-Z_][\p{L}\p{N}_]{0,60})/gu, kind: "social-hashtag", ch: "#" },
  { re: /(^|[^\p{L}\p{N}_$])(\$[A-Z]{1,6}(?![\p{L}\p{N}_]))/gu, kind: "social-cashtag", ch: "$" },
];

export function scanDocument(text, opts = {}) {
  const excluded = []; // {from,to,kind}
  const headings = [];
  const quotes = [];
  const partBreakRanges = [];
  const mediaRanges = [];
  const socialRanges = [];
  const hasOpts = opts && (opts.partSeparator || opts.disableSetext || opts.excludeSocialEntities);
  const partSepRe = opts && opts.partSeparator
    ? new RegExp(`^\\s{0,3}${escapeRegexLocal(String(opts.partSeparator))}[ \\t]*$`)
    : null;
  const disableSetext = Boolean(opts && opts.disableSetext);

  const push = (from, to, kind) => {
    if (to > from) excluded.push({ from, to, kind });
  };

  // 1. YAML frontmatter at document start: ---\n...\n--- (or ...\n)
  if (text.startsWith("---\n") || text.startsWith("---\r\n")) {
    const m = text.match(FM_RE);
    if (m && m[0]) push(0, m[0].length, "frontmatter");
  }

  // 2. Fenced code blocks (``` and ~~~), info strings included.
  let m;
  if (text.indexOf("```") !== -1 || text.indexOf("~~~") !== -1) {
    FENCE_RE.lastIndex = 0;
    while ((m = FENCE_RE.exec(text)) !== null) {
      const start = m.index + (m[1] ? m[1].length : 0);
      push(start, start + m[0].length - (m[1] ? m[1].length : 0), "fenced-code");
    }
  }

  // 3. Inline code spans (`code`), simple single-line matcher.
  if (text.indexOf("`") !== -1) {
    INLINE_RE.lastIndex = 0;
    while ((m = INLINE_RE.exec(text)) !== null) {
      if (!isInsideSorted(excluded, m.index)) push(m.index, m.index + m[0].length, "inline-code");
    }
  }

  // Snapshot sorted pre-existing exclusions (frontmatter, fenced-code, inline-code) for O(1) cursor check during line scan.
  const preEx = excluded.length > 1 ? excluded.slice().sort((a, b) => a.from - b.from || a.to - b.to) : excluded.slice();
  const hasAngle = text.indexOf("<") !== -1;
  let preIdx = 0;
  const inPreEx = (idx) => {
    while (preIdx < preEx.length && preEx[preIdx].to <= idx) preIdx++;
    return preIdx < preEx.length && idx >= preEx[preIdx].from && idx < preEx[preIdx].to;
  };
  const inPreExAt = (idx) => {
    let lo = 0, hi = preEx.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const r = preEx[mid];
      if (r.to <= idx) lo = mid + 1;
      else if (r.from > idx) hi = mid - 1;
      else return true;
    }
    return false;
  };

  let prevProseLine = null;
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? len : nl + 1;
    const rawEnd = nl === -1 ? len : (nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl);
    const stripped = text.slice(pos, rawEnd);
    const blocked = preEx.length > 0 && inPreEx(pos);

    if (partSepRe && !blocked && partSepRe.test(stripped)) {
      partBreakRanges.push({ from: pos, to: end, kind: "part-break" });
      push(pos, end, "part-break");
      prevProseLine = null;
      pos = end;
      continue;
    }
    if (!blocked && stripped.indexOf("#") !== -1 && ATX_RE.test(stripped)) {
      headings.push({ from: pos, to: end, kind: "heading" });
      push(pos, end, "heading");
      if (hasAngle && stripped.indexOf("<") !== -1) {
        TAG_RE.lastIndex = 0;
        let tmh;
        while ((tmh = TAG_RE.exec(stripped)) !== null) {
          const a = pos + tmh.index, b = a + tmh[0].length;
          if (!inPreExAt(a)) push(a, b, "html-tag");
        }
      }
      prevProseLine = null;
      pos = end;
      continue;
    }
    if ((stripped.indexOf("-") !== -1 || stripped.indexOf("=") !== -1) && SETEXT_RE.test(stripped)) {
      if (!blocked) {
        if (prevProseLine && !disableSetext) {
          headings.push({ from: prevProseLine.from, to: end, kind: "heading" });
          push(prevProseLine.from, prevProseLine.to, "heading");
          push(pos, end, "heading-underline");
        } else {
          push(pos, end, "hr");
        }
      }
      prevProseLine = null;
      pos = end;
      continue;
    }
    if ((stripped.indexOf("*") !== -1 || stripped.indexOf("_") !== -1) && HR_RE.test(stripped)) {
      if (!blocked) push(pos, end, "hr");
      prevProseLine = null;
      pos = end;
      continue;
    }
    if (stripped.indexOf(">") !== -1 && QUOTE_RE.test(stripped)) {
      quotes.push({ from: pos, to: end, kind: "quote" });
      prevProseLine = null;
      pos = end;
      continue;
    }
    if (stripped.indexOf("]:") !== -1 && REF_RE.test(stripped)) {
      if (!blocked) push(pos, end, "ref-def");
      prevProseLine = null;
      pos = end;
      continue;
    }
    if (hasAngle && stripped.indexOf("<") !== -1) {
      TAG_RE.lastIndex = 0;
      let tm;
      while ((tm = TAG_RE.exec(stripped)) !== null) {
        const a = pos + tm.index, b = a + tm[0].length;
        if (!inPreExAt(a)) push(a, b, "html-tag");
      }
    }
    prevProseLine = !blocked && stripped.trim().length > 0 ? { from: pos, to: end } : null;
    pos = end;
  }

  // Sort non-heading exclusions for O(log E) lookup in phases 4-6.
  const nonHeadingEx = excluded.filter((r) => r.kind !== "heading" && r.kind !== "heading-underline");
  nonHeadingEx.sort((a, b) => a.from - b.from || a.to - b.to);

  // 4. Links & Images
  if (text.indexOf("](") !== -1) {
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(text)) !== null) {
      if (inRanges(nonHeadingEx, m.index, m.index + 1)) continue;
      const isImg = m[1] === "!";
      const full = m[0];
      const destStart = m.index + full.indexOf("](") + 2;
      const destEnd = m.index + full.length - 1;
      push(destStart, destEnd, isImg ? "media-src" : "link-destination");
      if (isImg) {
        mediaRanges.push({
          from: m.index, to: m.index + full.length,
          altFrom: m.index + 2, altTo: m.index + 2 + m[2].length, kind: "media",
        });
      }
    }
  }

  // 5. Bare URLs & autolinks
  if (text.indexOf("://") !== -1 || text.indexOf("www.") !== -1) {
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(text)) !== null) {
      if (!inRanges(nonHeadingEx, m.index, m.index + 1)) push(m.index, m.index + m[0].length, "url");
    }
  }
  if (hasAngle && text.indexOf("<http") !== -1) {
    AUTO_RE.lastIndex = 0;
    while ((m = AUTO_RE.exec(text)) !== null) {
      if (inRanges(nonHeadingEx, m.index, m.index + 1)) continue;
      push(m.index, m.index + 1, "html-tag");
      push(m.index + m[0].length - 1, m.index + m[0].length, "html-tag");
    }
  }

  // 6. Optional social entities (@mentions, #hashtags, $cashtags) excluded from checks
  if (opts && opts.excludeSocialEntities) {
    for (const spec of SOCIAL_SPECS) {
      if (text.indexOf(spec.ch) === -1) continue;
      spec.re.lastIndex = 0;
      let sm;
      while ((sm = spec.re.exec(text)) !== null) {
        const a = sm.index + sm[1].length;
        const b = a + sm[2].length;
        if (!inRanges(nonHeadingEx, a, a + 1)) {
          socialRanges.push({ from: a, to: b, kind: spec.kind });
          push(a, b, spec.kind);
        }
      }
    }
  }

  excluded.sort((a, b) => a.from - b.from || a.to - b.to);
  const result = { excludedRanges: mergeRanges(excluded), headingRanges: headings, quoteRanges: quotes };
  if (hasOpts) {
    result.partBreakRanges = partBreakRanges;
    result.mediaRanges = mediaRanges;
    result.socialRanges = socialRanges;
  }
  return result;
}

function isInsideSorted(ranges, idx) {
  for (let i = 0; i < ranges.length; i++) {
    if (idx >= ranges[i].from && idx < ranges[i].to) return true;
  }
  return false;
}

export function isExcluded(ranges, from, to) {
  return inRanges(ranges, from, to);
}

export function rangeOverlap(ranges, from, to) {
  const len = ranges.length;
  if (!len) return null;
  if (len <= 8) {
    for (let i = 0; i < len; i++) if (from < ranges[i].to && to > ranges[i].from) return ranges[i];
    return null;
  }
  let lo = 0, hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (r.to <= from) lo = mid + 1;
    else if (r.from >= to) hi = mid - 1;
    else return r;
  }
  for (let i = hi; i >= 0 && ranges[i].from < to; i--) {
    if (ranges[i].to > from) return ranges[i];
  }
  return null;
}

function mergeRanges(ranges) {
  if (!ranges.length) return ranges;
  const byKind = new Map();
  for (const cur of ranges) {
    let list = byKind.get(cur.kind);
    if (!list) {
      list = [{ ...cur }];
      byKind.set(cur.kind, list);
      continue;
    }
    const last = list[list.length - 1];
    if (cur.from <= last.to) {
      last.to = Math.max(last.to, cur.to);
    } else {
      list.push({ ...cur });
    }
  }
  const out = [];
  for (const list of byKind.values()) out.push(...list);
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  return out;
}

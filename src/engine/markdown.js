// Markdown scope scanner — documented small scanner, NOT full CommonMark.
// Never deletes text or changes length; returns offset ranges into original string.
// Offsets are half-open UTF-16 indices matching textarea selectionStart/End.

function escapeRegexLocal(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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
    const m = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/);
    if (m && m[0]) push(0, m[0].length, "frontmatter");
  }

  // 2. Fenced code blocks (``` and ~~~), info strings included.
  const fenceRe = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)/g;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    const start = m.index + (m[1] ? m[1].length : 0);
    push(start, start + m[0].length - (m[1] ? m[1].length : 0), "fenced-code");
  }

  // 3. Inline code spans (`code`), simple single-line matcher.
  const inlineRe = /`[^`\n]+`/g;
  while ((m = inlineRe.exec(text)) !== null) {
    if (!isInside(text, excluded, m.index)) push(m.index, m.index + m[0].length, "inline-code");
  }

  // helper: line-based scan for headings, quotes, refs, html blocks, part breaks
  const lines = [];
  {
    let pos = 0;
    for (const part of text.split(/(?<=\n)/)) {
      lines.push({ start: pos, text: part });
      pos += part.length;
    }
  }

  let prevProseLine = null;
  for (const { start, text: line } of lines) {
    const stripped = line.replace(/\r?\n$/, "");
    // Explicit multipart break (e.g. thread `---`) takes precedence over Setext underline
    if (partSepRe && partSepRe.test(stripped) && !isInsideNonHeading(excluded, start)) {
      partBreakRanges.push({ from: start, to: start + line.length, kind: "part-break" });
      push(start, start + line.length, "part-break");
      prevProseLine = null;
      continue;
    }
    // ATX headings: # .. ######
    const hm = stripped.match(/^\s{0,3}#{1,6}\s+\S/);
    if (hm && !isInsideNonHeading(excluded, start)) {
      headings.push({ from: start, to: start + line.length, kind: "heading" });
      push(start, start + line.length, "heading");
      const tagReH = /<[^<>\n]+>/g;
      let tmh;
      while ((tmh = tagReH.exec(line)) !== null) {
        const a = start + tmh.index, b = a + tmh[0].length;
        if (!isInsideNonHeading(excluded, a)) push(a, b, "html-tag");
      }
      prevProseLine = null;
      continue;
    }
    // Setext underline (=== / ---) vs horizontal rule (---)
    if (/^\s{0,3}(=+|-+)\s*$/.test(stripped) && stripped.trim().length > 0) {
      if (!isInsideNonHeading(excluded, start)) {
        if (prevProseLine && !disableSetext) {
          headings.push({ from: prevProseLine.from, to: start + line.length, kind: "heading" });
          push(prevProseLine.from, prevProseLine.to, "heading");
          push(start, start + line.length, "heading-underline");
        } else {
          push(start, start + line.length, "hr");
        }
      }
      prevProseLine = null;
      continue;
    }
    // Thematic breaks with * or _
    if (/^\s{0,3}(?:\*{3,}|_{3,})\s*$/.test(stripped)) {
      if (!isInsideNonHeading(excluded, start)) push(start, start + line.length, "hr");
      prevProseLine = null;
      continue;
    }
    // Block quotes: lines starting with optional spaces + >
    if (/^\s{0,3}>\s?/.test(stripped)) {
      quotes.push({ from: start, to: start + line.length, kind: "quote" });
      prevProseLine = null;
      continue;
    }
    // Reference definitions: [label]: url "title"
    if (/^\s{0,3}\[[^\]]+\]:\s*\S/.test(stripped)) {
      if (!isInsideNonHeading(excluded, start)) push(start, start + line.length, "ref-def");
      prevProseLine = null;
      continue;
    }
    // HTML tags: exclude tag spans <...>, keep inner text eligible.
    const tagRe = /<[^<>\n]+>/g;
    let tm;
    while ((tm = tagRe.exec(line)) !== null) {
      const a = start + tm.index, b = a + tm[0].length;
      if (!isInsideNonHeading(excluded, a)) push(a, b, "html-tag");
    }
    prevProseLine = stripped.trim().length > 0 && !isInsideNonHeading(excluded, start)
      ? { from: start, to: start + line.length }
      : null;
  }

  // 4. Links: [label](destination) — exclude destination, keep label.
  // Images: ![alt](src) — same handling (alt stays eligible, src excluded)
  const linkRe = /(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g;
  while ((m = linkRe.exec(text)) !== null) {
    if (isInsideNonHeading(excluded, m.index)) continue;
    const isImg = m[1] === "!";
    const full = m[0];
    const parenIdx = m.index + full.indexOf("](");
    const destStart = parenIdx + 2;
    const destEnd = m.index + full.length - 1;
    push(destStart, destEnd, isImg ? "media-src" : "link-destination");
    if (isImg) {
      mediaRanges.push({
        from: m.index,
        to: m.index + full.length,
        altFrom: m.index + 2,
        altTo: m.index + 2 + m[2].length,
        kind: "media",
      });
    }
  }

  // 5. Bare URLs: https?://... and www....
  const urlRe = /\b(?:https?:\/\/|www\.)[^\s<>\]\)`]+/g;
  while ((m = urlRe.exec(text)) !== null) {
    if (!isInsideNonHeading(excluded, m.index)) push(m.index, m.index + m[0].length, "url");
  }
  // Autolinks <https://...>
  const autoRe = /<(https?:\/\/[^<>\s]+)>/g;
  while ((m = autoRe.exec(text)) !== null) {
    if (isInsideNonHeading(excluded, m.index)) continue;
    push(m.index, m.index + 1, "html-tag");
    push(m.index + m[0].length - 1, m.index + m[0].length, "html-tag");
  }

  // 6. Optional social entities (@mentions, #hashtags, $cashtags) excluded from checks
  if (opts && opts.excludeSocialEntities) {
    const socialSpecs = [
      { re: /(^|[^\p{L}\p{N}_])(@[a-zA-Z0-9_]{1,30})/gu, kind: "social-mention" },
      { re: /(^|[^\p{L}\p{N}_#&])(#[a-zA-Z_][\p{L}\p{N}_]{0,60})/gu, kind: "social-hashtag" },
      { re: /(^|[^\p{L}\p{N}_$])(\$[A-Z]{1,6}(?![\p{L}\p{N}_]))/gu, kind: "social-cashtag" },
    ];
    for (const spec of socialSpecs) {
      let sm;
      while ((sm = spec.re.exec(text)) !== null) {
        const a = sm.index + sm[1].length;
        const b = a + sm[2].length;
        if (!isInsideNonHeading(excluded, a)) {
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

function isInside(text, ranges, idx) {
  for (const r of ranges) if (idx >= r.from && idx < r.to) return true;
  return false;
}

function isInsideNonHeading(ranges, idx) {
  for (const r of ranges) {
    if (r.kind === "heading" || r.kind === "heading-underline") continue;
    if (idx >= r.from && idx < r.to) return true;
  }
  return false;
}

export function isExcluded(ranges, from, to) {
  for (const r of ranges) {
    if (from < r.to && to > r.from) return true;
  }
  return false;
}

export function rangeOverlap(ranges, from, to) {
  for (const r of ranges) {
    if (from < r.to && to > r.from) return r;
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

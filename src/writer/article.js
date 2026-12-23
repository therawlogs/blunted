import { segmentSentences } from "../engine/segmenter.js";
import { proseQuoteRanges, hasStructuralMarkup, structuralMarkupRanges } from "../engine/rules/sentences.js";
import { edValidateArticle, edHasSecretKey } from "./editorial.js";

const INLINE_MD_RE = /(!?\[([^\]\n]+)\]\(([^\n)]*)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?:^|(?<=[^\p{L}\p{N}_]))_([^_\n]+)_(?=$|[^\p{L}\p{N}_]))/gu;

export function parseInlineMarkdown(text) {
  const src = String(text ?? "");
  const tokens = [];
  INLINE_MD_RE.lastIndex = 0;
  let last = 0, m;
  while ((m = INLINE_MD_RE.exec(src)) !== null) {
    if (m.index > last) tokens.push({ type: "text", text: src.slice(last, m.index) });
    if (m[2] !== undefined) tokens.push({ type: m[0][0] === "!" ? "image" : "link", label: m[2], url: m[3] });
    else if (m[4] !== undefined) tokens.push({ type: "code", text: m[4] });
    else if (m[5] !== undefined || m[6] !== undefined) tokens.push({ type: "strong", text: m[5] ?? m[6] });
    else tokens.push({ type: "em", text: m[7] ?? m[8] });
    last = INLINE_MD_RE.lastIndex;
  }
  if (last < src.length) tokens.push({ type: "text", text: src.slice(last) });
  return tokens;
}

// Pure article tools. Source offsets are UTF-16, matching textarea selections.
export function articleBlocks(text, opts = {}) {
  const blocks = [];
  const disableSetext = Boolean(opts && opts.disableSetext);
  const partSep = opts && opts.partSeparator ? String(opts.partSeparator) : null;
  const len = text.length;
  let fence = null, code = null, frontmatter = false, pos = 0;
  while (pos < len) {
    const nl = text.indexOf('\n', pos);
    const nextPos = nl === -1 ? len : nl + 1;
    const rawEnd = nl === -1 ? len : nl;
    const lineEnd = rawEnd > pos && text.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    const line = text.slice(pos, lineEnd), from = pos, to = rawEnd;
    pos = nextPos;
    if (from === 0 && line === '---') { frontmatter = true; continue; }
    if (frontmatter) { if (line === '---' || line === '...') frontmatter = false; continue; }
    const f = (line.indexOf('```') !== -1 || line.indexOf('~~~') !== -1) ? line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/) : null;
    if (f && !fence) { fence = f[1]; code = { type: 'code', text: '', from, to }; blocks.push(code); continue; }
    if (fence) {
      code.to = to;
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      else code.text += line + '\n';
      continue;
    }
    if (!line.trim()) continue;
    if (partSep && line.trim() === partSep) continue;
    const h = line.indexOf('#') !== -1 ? line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/) : null;
    if (h) { blocks.push({ type: 'heading', level: h[1].length, text: h[2].trim(), from, to }); continue; }
    // Setext headings: reinterpret the preceding single paragraph (disabled for thread separators).
    const prior = blocks[blocks.length - 1];
    if (!disableSetext && (line.indexOf('=') !== -1 || line.indexOf('-') !== -1) && /^ {0,3}(=+|-+)\s*$/.test(line) && prior && prior.type === 'paragraph' && prior.to + 1 === from && !prior.text.includes('\n')) {
      prior.type = 'heading'; prior.level = line.trim()[0] === '=' ? 1 : 2; prior.to = to; continue;
    }
    if ((line.indexOf('-') !== -1 || line.indexOf('*') !== -1 || line.indexOf('_') !== -1) && /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
    let type = 'paragraph', content = line;
    if (/^\s*>/.test(line)) { type = 'quote'; content = line.replace(/^\s*> ?/, ''); }
    else if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(line)) { type = /^\s*\d/.test(line) ? 'ordered' : 'list'; content = line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, ''); }
    else if (/^(?: {4}|\t)/.test(line)) { type = 'code'; content = line.replace(/^(?: {4}|\t)/, ''); }
    if (prior && prior.type === type && (type === 'paragraph' || type === 'quote' || type === 'code') && prior.to + 1 === from) {
      prior.text += '\n' + content; prior.to = to;
    } else blocks.push({ type, text: content, from, to, ...(type === 'ordered' ? { number: Number(line.match(/^\s*(\d+)/)[1]) } : {}) });
  }
  return blocks;
}

const WORD_APOS_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const NON_ASCII_RE = /[^\x00-\x7f]/;
function countBlockWords(s) {
  if (!NON_ASCII_RE.test(s)) {
    let count = 0, i = 0;
    const len = s.length;
    const isAlnum = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    while (i < len) {
      if (!isAlnum(s.charCodeAt(i))) { i++; continue; }
      count++;
      while (i < len) {
        const c = s.charCodeAt(i);
        if (isAlnum(c)) i++;
        else if (c === 39 && i + 1 < len && isAlnum(s.charCodeAt(i + 1))) i++;
        else break;
      }
    }
    return count;
  }
  return (s.match(WORD_APOS_RE) || []).length;
}

export function structureReport(text, paragraphWords = 120, hasTitle = false, scanOptions = {}) {
  const blocks = articleBlocks(text, scanOptions);
  const blockWords = blocks.map((b) => (b.type === 'heading' || b.type === 'code' ? 0 : countBlockWords(b.text)));
  let documentQuotes = null, documentMarkup = null;
  const headings = blocks.filter((b) => b.type === 'heading');
  const sections = [{ title: 'Opening', from: 0, to: headings[0]?.from ?? text.length, words: 0 }];
  headings.forEach((h, i) => sections.push({ title: h.text, from: h.from, to: headings[i + 1]?.from ?? text.length, words: 0 }));
  let si = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    while (si + 1 < sections.length && b.from >= sections[si + 1].from) si++;
    if (b.type !== 'heading' && b.type !== 'code') sections[si].words += blockWords[i];
  }
  const issues = [];
  function note(b, ruleId, explanation, prompt = false) {
    issues.push({ from: b.from, to: b.to, exactText: text.slice(b.from, b.to), category: 'structure', ruleId, severity: 'info', explanation, prompt });
  }
  let level = hasTitle ? 1 : 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === 'heading') {
      if (b.level > level + 1) {
        note(b, 'heading-gap', `Heading level ${b.level} skips level ${level + 1}. Consider a consistent hierarchy.`);
        const original = text.slice(b.from, b.to);
        const replacement = /^ {0,3}#{1,6}[ \t]/.test(original)
          ? original.replace(/^( {0,3})#{1,6}/, (_, indent) => indent + '#'.repeat(level + 1))
          : original.replace(/(^|\n)( {0,3})(-+)([ \t\r]*)$/, (_, newline, indent, marks, tail) => newline + indent + '='.repeat(marks.length) + tail);
        issues[issues.length - 1].fix = { replacement };
      }
      level = b.level;
    }
    if (b.type === 'paragraph') {
      const pWords = blockWords[i];
      if (pWords > paragraphWords) {
        note(b, 'long-paragraph', `This paragraph has ${pWords} words (profile threshold: ${paragraphWords}). Choose a sentence boundary if a break would help the idea develop, or keep the paragraph intact.`);
        documentQuotes ||= proseQuoteRanges(text);
        documentMarkup ||= structuralMarkupRanges(text);
        const original = text.slice(b.from, b.to), quote = proseQuoteRanges(original);
        issues[issues.length - 1].breakOptions = [];
        if (!hasStructuralMarkup(original) && !documentMarkup.some((range) => b.from < range.to && b.to > range.from) && !quote.ambiguous && !documentQuotes.ambiguous) {
          const boundaries = segmentSentences(original).sentences.slice(1)
            .map((s) => s.from).filter((at) => /[.!?][ \t\r\n]+$/.test(original.slice(0, at)) && !quote.ranges.some((q) => at > q.from && at < q.to) && !documentQuotes.ranges.some((q) => b.from + at > q.from && b.from + at < q.to));
          const newline = original.includes('\r\n') || (!original.includes('\n') && text.includes('\r\n')) ? '\r\n' : '\n';
          issues[issues.length - 1].breakOptions = boundaries.map((at) => ({
            at, replacement: original.slice(0, at).replace(/[ \t\r\n]+$/, '') + newline + newline + original.slice(at),
          }));
        }
      }
    }
  }
  const first = blocks.find((b) => b.type === 'paragraph');
  if (first) note(first, 'opening-prompt', 'Self-review prompt: does this opening tell your intended reader what the article will explore? This is a question, not a detected problem.', true);
  issues.sort((a, b) => a.from - b.from || a.to - b.to);
  return { headings, sections: sections.filter((s) => s.words || s.title !== 'Opening'), issues };
}

// Shared edit contract for Clarity and Structure. Preview exactly the edit that
// Apply will make, including a neighboring space removed with a deleted phrase.
export function correctionForIssue(text, issue) {
  if (!issue || !issue.fix || typeof issue.fix.replacement !== 'string' ||
      !Number.isInteger(issue.from) || !Number.isInteger(issue.to) ||
      issue.from < 0 || issue.to <= issue.from || issue.to > text.length ||
      text.slice(issue.from, issue.to) !== issue.exactText) return null;
  let {from, to} = issue;
  const replacement = issue.fix.replacement;
  if (replacement === '' && issue.fix.consumeAdjacentSpace !== false) {
    if (text[to] === ' ' || text[to] === '\t') to++;
    else if ((text[from - 1] === ' ' || text[from - 1] === '\t') && text[to] !== '\n') from--;
  }
  const expectedText = text.slice(from, to);
  return expectedText === replacement ? null : {from, to, expectedText, replacement};
}

function paragraphSlice(text, from, to, cache) {
  if (cache && cache.seps) {
    const seps = cache.seps;
    let start = 0, lo = 0, hi = seps.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (seps[mid][1] <= from) { start = seps[mid][1]; lo = mid + 1; }
      else hi = mid - 1;
    }
    let end = text.length;
    lo = 0; hi = seps.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (seps[mid][0] >= to) { end = seps[mid][0]; hi = mid - 1; }
      else lo = mid + 1;
    }
    const key = start + ':' + end;
    let s = cache.paras.get(key);
    if (s === undefined) { s = text.slice(start, end); cache.paras.set(key, s); }
    return s;
  }
  if (text.indexOf('\r') === -1) {
    const prev = from >= 2 ? text.lastIndexOf('\n\n', from - 2) : -1;
    const start = prev === -1 ? 0 : prev + 2;
    const next = text.indexOf('\n\n', to);
    const end = next === -1 ? text.length : next;
    return text.slice(start, end);
  }
  const before = text.slice(0, from);
  const sepRe = /\r?\n\r?\n/g;
  let start = 0, m;
  while ((m = sepRe.exec(before)) !== null) start = m.index + m[0].length;
  const after = text.slice(to);
  const endMatch = /\r?\n\r?\n/.exec(after);
  const end = endMatch ? to + endMatch.index : text.length;
  return text.slice(start, end);
}

export function createDismissalCache(text) {
  const seps = [];
  if (text.indexOf('\r') === -1) {
    let idx = text.indexOf('\n\n');
    while (idx !== -1) {
      seps.push([idx, idx + 2]);
      idx = text.indexOf('\n\n', idx + 2);
    }
  } else {
    const sepRe = /\r?\n\r?\n/g;
    let m;
    while ((m = sepRe.exec(text)) !== null) seps.push([m.index, m.index + m[0].length]);
  }
  return { seps, paras: new Map() };
}

export function dismissalKey(issue, text, cache) {
  const from = Math.max(0, issue.from);
  const to = Math.max(0, issue.to);
  const para = paragraphSlice(text, from, to, cache);
  const base = [issue.ruleId || issue.category, para, issue.exactText, issue.explanation];
  if (issue.field != null || issue.partIndex != null) base.push(issue.field || '', issue.partIndex ?? '');
  return JSON.stringify(base);
}

export function validateLibraryBackup(value) {
  if (!value || value.app !== 'blunted-library' || ![1, 2].includes(value.version) || !Array.isArray(value.articles)) throw new Error('Not a supported blunted library backup.');
  const ids = new Set();
  for (const a of value.articles) {
    if (!a || typeof a.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(a.id) || ids.has(a.id) || typeof a.body !== 'string' || typeof a.title !== 'string' || typeof a.createdAt !== 'string' || typeof a.updatedAt !== 'string' || (a.trashedAt != null && typeof a.trashedAt !== 'string')) throw new Error('Backup contains an invalid or duplicate article. Nothing was imported.');
    edValidateArticle(a);
    ids.add(a.id);
  }
  if (value.profiles !== undefined) {
    if (!Array.isArray(value.profiles)) throw new Error('Backup contains invalid profiles.');
    for (const p of value.profiles) {
      if (edHasSecretKey(p)) throw new Error('Backup contains a secret field in profiles.');
    }
  }
  if (value.customPlatforms !== undefined) {
    if (!Array.isArray(value.customPlatforms)) throw new Error('Backup contains invalid custom platforms.');
    for (const cp of value.customPlatforms) {
      if (edHasSecretKey(cp)) throw new Error('Backup contains a secret field in custom platforms.');
    }
  }
  return value.articles;
}

// The headline is article prose, never YAML/application metadata unless frontmatter is explicitly requested.
export function exportArticle(title, body, {headline = true, markdown = true, frontmatter = null} = {}) {
  const clean = String(title || '').replace(/[\r\n]+/g, ' ').trim();
  const first = articleBlocks(String(body))[0];
  let prose = String(body);
  if (headline && clean && !(first?.type === 'heading' && first.level === 1 && first.text === clean)) {
    prose = (markdown ? '# ' : '') + clean + '\n\n' + prose;
  }
  if (frontmatter && typeof frontmatter === 'string' && markdown) {
    return frontmatter + prose;
  }
  return prose;
}

// Offline structural alternatives are deliberately narrow. A supported surface
// pattern is not a claim that a rewrite preserves the author's intended meaning.
import { isWordCharAt } from "./helpers.js";

const MARKUP_CHAR_RE = /[`~*_[\]<>\\|]/;
const INDENT_CODE_RE = /(?:^|\n)(?: {4}|\t)/;
const BLOCK_PREFIX_RE = /(?:^|\n)[ \t]*(?:[#>]|[-+]\s|\d+[.)]\s)/;
const HTTP_RE = /https?:\/\//i;
const BLANK_LINE_RE = /(?:\r\n|\r|\n)[\t ]*(?:\r\n|\r|\n)/g;
const FENCE_LINE_RE = /(^|\r\n|\r|\n) {0,3}(`{3,}|~{3,})([^\r\n]*)/g;
const UNSAFE_SENT_RE = /[\n\r?!():]/;
const ENDS_PERIOD_RE = /\.$/;
const SUBORD_RE = /\b(if|unless|because|although|though|while|when|whenever|until|before|after|whether|that|which|who|whose|despite|either|neither|only|except|without|assuming|provided)\b/i;
const REPORT_RE = /\b(say|says|said|tell|tells|told|think|thinks|thought|believe|believes|believed|assume|assumes|assumed|assumption|assumptions|deny|denies|denied|denial|wish|wishes|wished|hope|hopes|hoped|claim|claims|claimed|argue|argues|argued|suggest|suggests|suggested|imagine|imagines|imagined|suppose|supposes|supposed|reportedly|allegedly|apparently|perhaps|maybe|possibly|probably|potentially|presumably|seemingly|conditionally)\b/i;
const ALNUM_RUN_RE = /[\p{L}\p{N}]+/gu;
const SUBJECT_RE = /^(?:I|we|you|he|she|it|they)\s+(?:(?:still|also|already|never)\s+)?(?:(?:need|needs|reviewed|checked|completed|changed|shared|sent|received|collected|measured|recorded|opened|closed|started|finished|worked|walked|waited)|(?:have|has|had)\s+(?:not\s+)?(?:reviewed|checked|completed|changed|shared|sent|received|collected|measured|recorded|opened|closed|started|finished|worked|walked|waited)|(?:can|could|will|would|shall|should|may|might|must)\s+(?:not\s+)?(?:need|review|check|complete|change|share|send|receive|collect|measure|record|open|close|start|finish|work|walk|wait))\b/i;
const CLAUSE_SPLIT_RE = /;[ \t]+|,[ \t]+(and|but|so|yet)[ \t]+/gi;
const PRONOUN_RE = /\b(?:I|we|you|he|she|it|they)\b/i;
const OPEN_TAIL_RE = /^[ ,\t]+\p{L}/u;
const OPEN_SUBORD_RE = /^(?:if|unless|because|although|though|while|when|whether|that|which|who|whose)\b/i;
const FIRST_WORD_RE = /^[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/u;
const LETTER_OR_NUM_RE = /[\p{L}\p{N}]/u;
const UPPER_START_RE = /^\p{Lu}/u;

// Return quote spans without confusing contractions with quotations. Unmatched
// or crossed quotes are ambiguous and must make structural rewrites abstain.
export function proseQuoteRanges(text) {
  const ranges = [], stack = [];
  let ambiguous = false;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x22 && c !== 0x27 && c !== 0x2018 && c !== 0x2019 && c !== 0x201c && c !== 0x201d && c !== 0x00ab && c !== 0x00bb && c !== 0x2039 && c !== 0x203a) continue;
    if ((c === 0x27 || c === 0x2019) && isWordCharAt(text, i - 1) && isWordCharAt(text, i + 1)) continue;
    if (c === 0x201c) stack.push({ from: i, close: 0x201d });
    else if (c === 0x2018) stack.push({ from: i, close: 0x2019 });
    else if (c === 0x00ab) stack.push({ from: i, close: 0x00bb });
    else if (c === 0x2039) stack.push({ from: i, close: 0x203a });
    else if (c === 0x22 || c === 0x27) {
      if (stack.length && stack[stack.length - 1].close === c) {
        ranges.push({ from: stack.pop().from, to: i + 1 });
      } else stack.push({ from: i, close: c });
    } else {
      if (!stack.length || stack[stack.length - 1].close !== c) ambiguous = true;
      else ranges.push({ from: stack.pop().from, to: i + 1 });
    }
  }
  return { ranges, ambiguous: ambiguous || stack.length > 0 };
}

export function hasStructuralMarkup(text) {
  // Entirely abstain on markup: no attempt to infer Markdown nesting here.
  return MARKUP_CHAR_RE.test(text) || INDENT_CODE_RE.test(text) || BLOCK_PREFIX_RE.test(text) || HTTP_RE.test(text);
}

export function structuralMarkupRanges(text) {
  const ranges = [];
  let from = 0;
  function block(to) { if (hasStructuralMarkup(text.slice(from, to))) ranges.push({ from, to }); }
  // A lazy continuation belongs to its preceding Markdown quote/list until a
  // blank line. Checking only the candidate sentence would lose that scope.
  BLANK_LINE_RE.lastIndex = 0;
  let boundary;
  while ((boundary = BLANK_LINE_RE.exec(text)) !== null) {
    block(boundary.index); from = boundary.index + boundary[0].length;
  }
  block(text.length);
  // Fence scope crosses blank lines, including an unclosed final fence.
  if (text.indexOf("```") !== -1 || text.indexOf("~~~") !== -1) {
    let fence = null;
    FENCE_LINE_RE.lastIndex = 0;
    let line;
    while ((line = FENCE_LINE_RE.exec(text)) !== null) {
      if (!fence) fence = { from: line.index + line[1].length, marks: line[2] };
      else if (line[2][0] === fence.marks[0] && line[2].length >= fence.marks.length && !line[3].trim()) {
        ranges.push({ from: fence.from, to: line.index + line[0].length }); fence = null;
      }
    }
    if (fence) ranges.push({ from: fence.from, to: text.length });
  }
  return ranges;
}

export function sentenceAlternatives(text) {
  const quote = proseQuoteRanges(text);
  if (quote.ambiguous || quote.ranges.length || hasStructuralMarkup(text) ||
      UNSAFE_SENT_RE.test(text) || !ENDS_PERIOD_RE.test(text.trimEnd()) ||
      SUBORD_RE.test(text) || REPORT_RE.test(text)) return [];
  const words = (s) => (s.match(ALNUM_RUN_RE) || []).length;
  const candidates = [];
  CLAUSE_SPLIT_RE.lastIndex = 0;
  let m;
  while ((m = CLAUSE_SPLIT_RE.exec(text)) !== null) {
    const left = text.slice(0, m.index), right = text.slice(m.index + m[0].length);
    if (!SUBJECT_RE.test(left.trimStart()) || !SUBJECT_RE.test(right) || words(left) < 5 || words(right) < 5) continue;
    // Other clause boundaries, embedded pronoun clauses, and sentence punctuation
    // require an author's own alternative instead of guessing the dependency.
    if (/[;,.]/.test(left) || /[;,]/.test(right) || /\.(?!$)/.test(right) ||
        PRONOUN_RE.test(left.trimStart().replace(/^\S+\s+/, '')) ||
        PRONOUN_RE.test(right.replace(/^\S+\s+/, ''))) continue;
    const connector = m[1] ? m[1][0].toUpperCase() + m[1].slice(1) + ' ' : '';
    const second = connector ? right : right[0].toUpperCase() + right.slice(1);
    candidates.push(left + '. ' + connector + second);
  }
  return candidates;
}

export function openingAlternative(text, openingLength, protectedTerms = []) {
  const quote = proseQuoteRanges(text);
  if (quote.ambiguous || quote.ranges.length || hasStructuralMarkup(text) || /[?!\n\r]/.test(text) || !ENDS_PERIOD_RE.test(text.trimEnd())) return null;
  const tail = text.slice(openingLength);
  if (!OPEN_TAIL_RE.test(tail)) return null;
  let replacement = tail.replace(/^[ ,\t]+/, '');
  // No dependent tags, multiple clauses, or leading subordinate fragments.
  if (/[,;:]/.test(replacement) || OPEN_SUBORD_RE.test(replacement)) return null;
  const first = replacement.match(FIRST_WORD_RE)?.[0];
  if (!first) return null;
  const lower = replacement.toLocaleLowerCase('en');
  const protectedWord = protectedTerms.some((term) => {
    const key = String(term).trim().toLocaleLowerCase('en');
    return key && lower.startsWith(key) && !LETTER_OR_NUM_RE.test(lower[key.length] || '');
  });
  // Lowercase opening text can be an intentional style. Preserve it. Preserve
  // mixed case (eBay/iPhone), all caps, and explicitly protected vocabulary too.
  if (!protectedWord && UPPER_START_RE.test(text) && first === first.toLocaleLowerCase('en')) {
    const initial = Array.from(first)[0];
    const upper = initial.toLocaleUpperCase('en');
    // Avoid expanding a Unicode character into several letters (e.g. ß -> SS).
    if (Array.from(upper).length === 1) replacement = upper + replacement.slice(initial.length);
  }
  return replacement;
}

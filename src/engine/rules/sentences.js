// Offline structural alternatives are deliberately narrow. A supported surface
// pattern is not a claim that a rewrite preserves the author's intended meaning.

// Return quote spans without confusing contractions with quotations. Unmatched
// or crossed quotes are ambiguous and must make structural rewrites abstain.
export function proseQuoteRanges(text) {
  const ranges = [], stack = [];
  const pairs = { '“': '”', '‘': '’', '«': '»', '‹': '›' };
  const closers = new Set(Object.values(pairs));
  let ambiguous = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ((c === "'" || c === '’') && /[\p{L}\p{N}]/u.test(text[i - 1] || '') && /[\p{L}\p{N}]/u.test(text[i + 1] || '')) continue;
    if (pairs[c]) stack.push({ from: i, close: pairs[c] });
    else if (c === '"' || c === "'") {
      if (stack.at(-1)?.close === c) {
        const quote = stack.pop(); ranges.push({ from: quote.from, to: i + 1 });
      } else stack.push({ from: i, close: c });
    } else if (closers.has(c)) {
      if (stack.at(-1)?.close !== c) ambiguous = true;
      else { const quote = stack.pop(); ranges.push({ from: quote.from, to: i + 1 }); }
    }
  }
  return { ranges, ambiguous: ambiguous || stack.length > 0 };
}

export function hasStructuralMarkup(text) {
  // Entirely abstain on markup: no attempt to infer Markdown nesting here.
  return /[`~*_[\]<>\\|]/.test(text) || /(?:^|\n)(?: {4}|\t)/.test(text) || /(?:^|\n)[ \t]*(?:[#>]|[-+]\s|\d+[.)]\s)/.test(text) || /https?:\/\//i.test(text);
}

export function structuralMarkupRanges(text) {
  const ranges = [];
  let from = 0;
  function block(to) { if (hasStructuralMarkup(text.slice(from, to))) ranges.push({ from, to }); }
  // A lazy continuation belongs to its preceding Markdown quote/list until a
  // blank line. Checking only the candidate sentence would lose that scope.
  for (const boundary of text.matchAll(/(?:\r\n|\r|\n)[\t ]*(?:\r\n|\r|\n)/g)) {
    block(boundary.index); from = boundary.index + boundary[0].length;
  }
  block(text.length);
  // Fence scope crosses blank lines, including an unclosed final fence.
  let fence = null;
  for (const line of text.matchAll(/(^|\r\n|\r|\n) {0,3}(`{3,}|~{3,})([^\r\n]*)/g)) {
    if (!fence) fence = { from: line.index + line[1].length, marks: line[2] };
    else if (line[2][0] === fence.marks[0] && line[2].length >= fence.marks.length && !line[3].trim()) {
      ranges.push({ from: fence.from, to: line.index + line[0].length }); fence = null;
    }
  }
  if (fence) ranges.push({ from: fence.from, to: text.length });
  return ranges;
}

export function sentenceAlternatives(text) {
  const quote = proseQuoteRanges(text);
  if (quote.ambiguous || quote.ranges.length || hasStructuralMarkup(text) ||
      /[\n\r?!():]/.test(text) || !/\.$/.test(text.trimEnd()) ||
      /\b(if|unless|because|although|though|while|when|whenever|until|before|after|whether|that|which|who|whose|despite|either|neither|only|except|without|assuming|provided)\b/i.test(text)) return [];
  // Reporting/thought/denial scope is unsafe even when "that" is omitted.
  if (/\b(say|says|said|tell|tells|told|think|thinks|thought|believe|believes|believed|assume|assumes|assumed|assumption|assumptions|deny|denies|denied|denial|wish|wishes|wished|hope|hopes|hoped|claim|claims|claimed|argue|argues|argued|suggest|suggests|suggested|imagine|imagines|imagined|suppose|supposes|supposed|reportedly|allegedly|apparently|perhaps|maybe|possibly|probably|potentially|presumably|seemingly|conditionally)\b/i.test(text)) return [];
  const words = s => (s.match(/[\p{L}\p{N}]+/gu) || []).length;
  // A curated finite-verb vocabulary replaces the former arbitrary -ed match.
  const subject = /^(?:I|we|you|he|she|it|they)\s+(?:(?:still|also|already|never)\s+)?(?:(?:need|needs|reviewed|checked|completed|changed|shared|sent|received|collected|measured|recorded|opened|closed|started|finished|worked|walked|waited)|(?:have|has|had)\s+(?:not\s+)?(?:reviewed|checked|completed|changed|shared|sent|received|collected|measured|recorded|opened|closed|started|finished|worked|walked|waited)|(?:can|could|will|would|shall|should|may|might|must)\s+(?:not\s+)?(?:need|review|check|complete|change|share|send|receive|collect|measure|record|open|close|start|finish|work|walk|wait))\b/i;
  const candidates = [];
  for (const m of text.matchAll(/;[ \t]+|,[ \t]+(and|but|so|yet)[ \t]+/gi)) {
    const left = text.slice(0, m.index), right = text.slice(m.index + m[0].length);
    if (!subject.test(left.trimStart()) || !subject.test(right) || words(left) < 5 || words(right) < 5) continue;
    // Other clause boundaries, embedded pronoun clauses, and sentence punctuation
    // require an author's own alternative instead of guessing the dependency.
    if (/[;,.]/.test(left) || /[;,]/.test(right) || /\.(?!$)/.test(right) ||
        /\b(?:I|we|you|he|she|it|they)\b/i.test(left.trimStart().replace(/^\S+\s+/, '')) ||
        /\b(?:I|we|you|he|she|it|they)\b/i.test(right.replace(/^\S+\s+/, ''))) continue;
    const connector = m[1] ? m[1][0].toUpperCase() + m[1].slice(1) + ' ' : '';
    const second = connector ? right : right[0].toUpperCase() + right.slice(1);
    candidates.push(left + '. ' + connector + second);
  }
  return candidates;
}

export function openingAlternative(text, openingLength, protectedTerms = []) {
  const quote = proseQuoteRanges(text);
  if (quote.ambiguous || quote.ranges.length || hasStructuralMarkup(text) || /[?!\n\r]/.test(text) || !/\.$/.test(text.trimEnd())) return null;
  const tail = text.slice(openingLength);
  if (!/^[ ,\t]+\p{L}/u.test(tail)) return null;
  let replacement = tail.replace(/^[ ,\t]+/, '');
  // No dependent tags, multiple clauses, or leading subordinate fragments.
  if (/[,;:]/.test(replacement) || /^(?:if|unless|because|although|though|while|when|whether|that|which|who|whose)\b/i.test(replacement)) return null;
  const first = replacement.match(/^[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/u)?.[0];
  if (!first) return null;
  const lower = replacement.toLocaleLowerCase('en');
  const protectedWord = protectedTerms.some(term => {
    const key = String(term).trim().toLocaleLowerCase('en');
    return key && lower.startsWith(key) && !/[\p{L}\p{N}]/u.test(lower[key.length] || '');
  });
  // Lowercase opening text can be an intentional style. Preserve it. Preserve
  // mixed case (eBay/iPhone), all caps, and explicitly protected vocabulary too.
  if (!protectedWord && /^\p{Lu}/u.test(text) && first === first.toLocaleLowerCase('en')) {
    const initial = Array.from(first)[0];
    const upper = initial.toLocaleUpperCase('en');
    // Avoid expanding a Unicode character into several letters (e.g. ß -> SS).
    if (Array.from(upper).length === 1) replacement = upper + replacement.slice(initial.length);
  }
  return replacement;
}

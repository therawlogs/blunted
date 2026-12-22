// Tokenizer: Unicode letter tokens with internal apostrophes; hyphenated
// compounds count as ONE for counts (documented convention).
// Numbers count in visible totals but standalone numerics are excluded from
// English syllable metrics. Emoji are not prose words.
// Offsets are UTF-16 half-open [from,to) into the original string.

const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*(?:-[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*)*/gu;
const ASCII_WORD_RE = /^[A-Za-z]+$/;
const NUMERIC_RE = /^[0-9]+(?:[.,][0-9]+)*$/;
const HAS_LETTER_RE = /[\p{L}]/u;
const LETTER_DIGIT_RE = /[\p{L}\p{N}]/u;

export function tokenize(text, excludedRanges = []) {
  const tokens = [];
  const rLen = excludedRanges.length;
  let ri = 0;
  WORD_RE.lastIndex = 0;
  let m;
  while ((m = WORD_RE.exec(text)) !== null) {
    const raw = m[0];
    const from = m.index;
    const to = from + raw.length;
    while (ri < rLen && excludedRanges[ri].to <= from) ri++;
    const excluded = ri < rLen && excludedRanges[ri].from < to;
    if (ASCII_WORD_RE.test(raw)) {
      tokens.push({ text: raw, from, to, excluded, isNumeric: false, isEmoji: false, eligible: !excluded });
      continue;
    }
    const isNumeric = raw.indexOf(",") >= 0 ? NUMERIC_RE.test(raw.replace(/,/g, "")) : NUMERIC_RE.test(raw);
    const hasLetter = HAS_LETTER_RE.test(raw);
    tokens.push({
      text: raw,
      from,
      to,
      excluded,
      isNumeric,
      isEmoji: false,
      eligible: hasLetter && !excluded,
    });
  }
  return tokens;
}

// Character counts for readability: letters/digits inside word tokens.
export function countLettersDigits(tokenText) {
  let n = 0;
  for (let i = 0; i < tokenText.length; i++) {
    const c = tokenText.charCodeAt(i);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57)) {
      n++;
    } else if (c >= 128) {
      let count = n;
      for (let j = i; j < tokenText.length; j++) {
        const ch = tokenText[j];
        const code = ch.charCodeAt(0);
        if (code >= 0xd800 && code <= 0xdbff && j + 1 < tokenText.length) {
          if (LETTER_DIGIT_RE.test(tokenText.slice(j, j + 2))) count++;
          j++;
        } else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || (code >= 128 && LETTER_DIGIT_RE.test(ch))) {
          count++;
        }
      }
      return count;
    }
  }
  return n;
}

export function countWords(text) {
  if (!text) return 0;
  const matches = String(text).match(WORD_RE);
  if (!matches) return 0;
  let count = 0;
  for (let i = 0; i < matches.length; i++) {
    if (HAS_LETTER_RE.test(matches[i])) count++;
  }
  return count;
}

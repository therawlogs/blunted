import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractUrls, measureXWeighted, measureText, computeFold, countGraphemes, sliceGraphemes } from '../src/engine/counting.js';

test('sliceGraphemes preserves ZWJ emoji clusters and combining marks', () => {
  const s = 'a👨‍👩‍👧‍👦b';
  assert.equal(countGraphemes(s), 3);
  assert.equal(sliceGraphemes(s, 2), 'a👨‍👩‍👧‍👦');
  assert.equal(sliceGraphemes('e\u0301x', 1), 'e\u0301');
  assert.equal(sliceGraphemes('hello', 0), '');
  assert.equal(sliceGraphemes('hello', 10), 'hello');
});

test('extractUrls trims trailing sentence punctuation and ignores decimals', () => {
  const urls = extractUrls('Check https://example.com/a, and x.com! Version 2.1 is out.');
  assert.deepEqual(urls.map((u) => u.url), ['https://example.com/a', 'x.com']);
});

test('measureXWeighted applies t.co 23 weight, emoji/ZWJ/flag weight 2, CJK weight 2, and NFC per-cluster offsets', () => {
  const shortUrl = measureXWeighted('See https://x.com/a');
  assert.equal(shortUrl.weighted, 4 + 23);

  const longUrl = measureXWeighted('https://example.com/very/long/path/that/exceeds/twenty/three/characters');
  assert.equal(longUrl.weighted, 23);

  // Family ZWJ emoji + flag pair count as 2 each
  const emojis = measureXWeighted('👨‍👩‍👧‍👦🇮🇳');
  assert.equal(emojis.weighted, 4);

  // CJK characters weigh 2 each
  const cjk = measureXWeighted('日本語');
  assert.equal(cjk.weighted, 6);

  // NFD e + combining acute normalizes per cluster to weight 1 while preserving UTF-16 overflow offset
  const decomposed = 'a'.repeat(279) + 'e\u0301' + 'X';
  const res = measureXWeighted(decomposed, { max: 280 });
  assert.equal(res.weighted, 281);
  assert.equal(res.overflowOffset, 281); // 'X' starts at UTF-16 index 281
  assert.equal(decomposed.slice(res.overflowOffset), 'X');
});

test('measureXWeighted fast-run scanner matches full Intl.Segmenter weighting on mixed Unicode edge cases', () => {
  const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
  const picto = /\p{Extended_Pictographic}/u;
  const flag = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
  const keycap = /^[0-9#*]\uFE0F?\u20E3$/u;
  const isW1 = (cp) => cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037);
  const weight = (cl) => {
    if (flag.test(cl) || keycap.test(cl) || picto.test(cl)) return 2;
    let w = 0;
    for (const ch of cl.normalize('NFC')) w += isW1(ch.codePointAt(0)) ? 1 : 2;
    return w;
  };
  const cases = [
    'Hello world',
    'Cafe\u0301 and naïve',
    'Keycaps 1\uFE0F\u20E3 #️⃣ *️⃣ and flags 🇺🇸🇮🇳 and ZWJ 👨‍👩‍👧‍👦',
    'Line1\r\nLine2 — em-dash 🚀✨ 日本語テスト',
    'a\u0301b\u0302c\u0303',
    '\u0600a',
    'x'.repeat(278) + '🚀y',
    'x'.repeat(279) + '🚀y',
    'Shipping a small, fast local editor today 🚀✨ — clean prose wins! '.repeat(6),
  ];
  for (const tc of cases) {
    let total = 0, overflowOffset = null;
    for (const part of seg.segment(tc)) {
      const w = weight(part.segment);
      if (overflowOffset === null && total + w > 280) overflowOffset = part.index;
      total += w;
    }
    const got = measureXWeighted(tc, { max: 280 });
    assert.equal(got.weighted, total, `weight mismatch for ${JSON.stringify(tc)}`);
    assert.equal(got.overflowOffset, overflowOffset, `overflow mismatch for ${JSON.stringify(tc)}`);
  }
});

test('measureText supports numbering reserve and graphemes/codepoints/utf16 strategies', () => {
  const res = measureText('a'.repeat(276), { strategy: 'x-weighted', max: 280, urlWeight: 23, includeNumberingInBudget: true }, { numberingToken: ' 1/12' });
  assert.equal(res.numberingWeight, 5);
  assert.equal(res.effectiveMax, 275);
  assert.equal(res.weighted, 281);
  assert.equal(res.overBy, 1);

  assert.equal(measureText('hi 😀', { strategy: 'utf16' }).weighted, 5);
  assert.equal(measureText('hi 😀', { strategy: 'codepoints' }).weighted, 4);
  assert.equal(measureText('hi 👨‍👩‍👧', { strategy: 'graphemes' }).weighted, 4);
});

test('computeFold detects char limit and visual line limit', () => {
  const foldSpec = { maxWeighted: 280, maxVisualLines: 5, charsPerLine: 65 };
  assert.equal(computeFold('Short post', foldSpec).triggered, false);

  const manyLines = 'l1\nl2\nl3\nl4\nl5\nl6';
  const f1 = computeFold(manyLines, foldSpec);
  assert.equal(f1.triggered, true);
  assert.equal(f1.reason, 'lines');

  const longLine = 'a'.repeat(290);
  const f2 = computeFold(longLine, { maxWeighted: 280, maxVisualLines: 10, charsPerLine: 65 });
  assert.equal(f2.triggered, true);
  assert.equal(f2.reason, 'chars');
  assert.equal(f2.offset, 280);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findVoiceIssues } from '../src/engine/rules/voice.js';
import { analyze } from '../src/engine/analyze.js';
import { analyzeStyleSamples } from '../src/engine/style-sample.js';

test('findVoiceIssues emits avoid-word and custom-replacement with case preservation and code/quote exclusion', () => {
  const text = 'Synergy drives results. We utilize tools. `synergy` in code. "We utilize quotes."';
  const issues = findVoiceIssues({
    text,
    voiceConfig: {
      avoidWords: [{ id: 'a1', term: 'synergy', reason: 'jargon', alternatives: ['teamwork'] }],
      customReplacements: [{ id: 'r1', from: 'utilize', to: 'use', reason: 'plain' }],
    },
    excludedRanges: [{ from: text.indexOf('`synergy`'), to: text.indexOf('`synergy`') + 9 }],
    quoteRanges: [{ from: text.indexOf('"We utilize quotes."'), to: text.length }],
    excludeQuotes: true,
  });
  assert.equal(issues.length, 2);
  const syn = issues.find((i) => i.ruleId === 'voice:avoid-word');
  assert.equal(syn.exactText, 'Synergy');
  assert.equal(syn.fix.replacement, 'Teamwork');
  const ut = issues.find((i) => i.ruleId === 'voice:custom-replacement');
  assert.equal(ut.exactText, 'utilize');
  assert.equal(ut.fix.replacement, 'use');
});

test('findVoiceIssues checks quoteStyle, emDashSpacing, and listMarker', () => {
  const curlyText = 'He said "hello" today — really.\n\n* item one\n* item two';
  const issues = findVoiceIssues({
    text: curlyText,
    voiceConfig: {
      formatting: { quoteStyle: 'curly', emDashSpacing: 'closed', listMarker: '-' },
    },
    excludeQuotes: false,
  });
  assert.ok(issues.some((i) => i.ruleId === 'format:quote-style' && i.fix.replacement === '“hello”'));
  assert.ok(issues.some((i) => i.ruleId === 'format:em-dash-spacing' && i.fix.replacement === '—'));
  assert.equal(issues.filter((i) => i.ruleId === 'format:list-marker' && i.fix.replacement === '- ').length, 2);

  const straightText = 'She said “hi” —no wait a—b.';
  const sIssues = findVoiceIssues({
    text: straightText,
    voiceConfig: { formatting: { quoteStyle: 'straight', emDashSpacing: 'spaced' } },
    excludeQuotes: false,
  });
  assert.ok(sIssues.some((i) => i.ruleId === 'format:quote-style' && i.fix.replacement === '"hi"'));
  assert.ok(sIssues.some((i) => i.ruleId === 'format:em-dash-spacing' && i.fix.replacement === ' — '));
});

test('analyze integrates voiceConfig without breaking default runs', () => {
  const r1 = analyze({ text: 'We leverage synergy daily.' });
  assert.equal(r1.issues.some((i) => i.category === 'voice'), false);

  const r2 = analyze({
    text: 'We leverage synergy daily.',
    voiceConfig: { avoidWords: [{ id: 'a1', term: 'leverage', alternatives: ['use'] }] },
  });
  assert.ok(r2.issues.some((i) => i.ruleId === 'voice:avoid-word' && i.exactText === 'leverage'));
});

test('analyzeStyleSamples computes rhythm, repeated voice words, and >=80% formatting consistency', () => {
  const sample = [
    'Local writing keeps drafts private — fast, reliable, and offline. Local tools respect focus — zero popups, zero tracking.',
    'Writers own every markdown paragraph they compose — simple files remain readable decades later.',
    'Simple drafts become clear essays — steady rhythm guides readers across every idea.',
    'When software stays local — nothing leaks to external servers.',
    'Clear prose avoids clutter — readers finish articles quickly.',
    '',
    'We said "one" and "two" and "three" and "four" and "five" across drafts.',
    '',
    '- alpha',
    '- beta',
    '- gamma',
    '- delta',
    '- epsilon',
  ].join('\n');
  const res = analyzeStyleSamples([sample]);
  assert.ok(res.wordCount > 50);
  assert.ok(res.sentenceCount >= 5);
  assert.ok(res.candidateWords.includes('local'));
  assert.ok(res.suggestions.some((s) => s.id === 'sentence-thresholds'));
  assert.ok(res.suggestions.some((s) => s.id === 'quote-style' && s.value.quoteStyle === 'straight'));
  assert.ok(res.suggestions.some((s) => s.id === 'em-dash-spacing' && s.value.emDashSpacing === 'spaced'));
  assert.ok(res.suggestions.some((s) => s.id === 'list-marker' && s.value.listMarker === '-'));
});

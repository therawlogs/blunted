import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findVoiceIssues } from '../src/engine/rules/voice.js';
import { analyzeStyleSamples } from '../src/engine/style-sample.js';
import { getPlatformTarget } from '../src/engine/platform.js';
import { validateLibraryBackup } from '../src/writer/article.js';
import { edValidateArticle } from '../src/writer/editorial.js';
import { harness, article } from './support/editorial-harness.js';

test('findVoiceIssues checks avoid words, custom replacements, quoteStyle, emDashSpacing, listMarker, and oxfordComma', () => {
  const voiceConfig = {
    avoidWords: [{ term: 'synergy', alternatives: ['teamwork'] }],
    customReplacements: [{ from: 'utilize', to: 'use' }],
    formatting: {
      quoteStyle: 'curly',
      emDashSpacing: 'closed',
      listMarker: '-',
      oxfordComma: 'require',
    },
  };
  const text = 'We utilize synergy for "speed" — red, white and blue.\n* bullet item\n';
  const issues = findVoiceIssues({ text, voiceConfig });
  const ids = new Set(issues.map((i) => i.ruleId));
  assert.ok(ids.has('voice:avoid-word'));
  assert.ok(ids.has('voice:custom-replacement'));
  assert.ok(ids.has('format:quote-style'));
  assert.ok(ids.has('format:em-dash-spacing'));
  assert.ok(ids.has('format:list-marker'));
  assert.ok(ids.has('format:oxford-comma'));

  const ox = issues.find((i) => i.ruleId === 'format:oxford-comma');
  assert.equal(text.slice(ox.from, ox.to), ' and blue');
  assert.equal(ox.fix.replacement, ', and blue');

  // Whitespace-safe offset check for double space after comma
  const ox2 = findVoiceIssues({
    text: 'apples,  bananas  and pears',
    voiceConfig: { formatting: { oxfordComma: 'require' } },
  });
  assert.equal(ox2.length, 1);
  assert.equal('apples,  bananas  and pears'.slice(ox2[0].from, ox2[0].to), '  and pears');
  assert.equal(ox2[0].fix.replacement, ', and pears');
});

test('analyzeStyleSamples extracts repeated voice words and formatting patterns', () => {
  const sample = [
    'We build crisp tools for crisp writers—always crisp, never bloated.',
    'Writers want speed—clarity—focus.',
    'Writers ship work—drafts—notes.',
    'Keep "quotes" crisp. Keep "edges" crisp. Keep "titles" crisp. Keep "lines" crisp. Keep "notes" crisp.',
    '- one',
    '- two',
    '- three',
    '- four',
    '- five',
  ].join('\n\n');
  const report = analyzeStyleSamples([sample]);
  assert.ok(report.wordCount > 20);
  assert.ok(report.candidateWords.includes('crisp'));
  assert.ok(report.suggestions.some((s) => s.id === 'quote-style' && s.value.quoteStyle === 'straight'));
  assert.ok(report.suggestions.some((s) => s.id === 'em-dash-spacing' && s.value.emDashSpacing === 'closed'));
  assert.ok(report.suggestions.some((s) => s.id === 'list-marker' && s.value.listMarker === '-'));
});

test('edValidateArticle accepts optional article-level voice and formatting objects in reviewSettings', () => {
  assert.equal(edValidateArticle({
    ...article('a1', 'B'),
    reviewSettings: {
      activeProfile: 'clear',
      voice: { avoidWords: [{ term: 'very', alternatives: [] }], customReplacements: [] },
      formatting: { oxfordComma: 'require', quoteStyle: 'curly' },
    },
  }), true);
  assert.throws(() => edValidateArticle({
    ...article('a2', 'B'),
    reviewSettings: { activeProfile: 'clear', voice: 'bad' },
  }), /Article voice settings must be an object/);
});

test('blunted-library.json v2 backup keeps legacy profiles/customPlatforms passthrough and rejects secrets', () => {
  const legacyProf = { id: 'author-bk', identity: { displayName: 'Backup Author' } };
  const legacyCp = { id: 'custom:newsletter', name: 'Newsletter' };
  const arts = validateLibraryBackup({ app: 'blunted-library', version: 2, articles: [], profiles: [legacyProf], customPlatforms: [legacyCp] });
  assert.equal(arts.length, 0);
  assert.throws(() => validateLibraryBackup({ app: 'blunted-library', version: 3, articles: [] }));
  assert.throws(() => validateLibraryBackup({ app: 'blunted-library', version: 2, articles: [], profiles: [{ ...legacyProf, token: 'leak' }] }));
  assert.throws(() => validateLibraryBackup({ app: 'blunted-library', version: 2, articles: [], customPlatforms: [{ ...legacyCp, apiKey: 'leak' }] }));
});

test('desktop startup performs one-time read-only migration from legacyProfile into prefs.personal', async () => {
  const legacyProfile = {
    id: 'author-default',
    identity: { displayName: 'Praveen', handle: '@praveen', ghostAuthorEmail: 'p@example.com' },
    voice: { avoidWords: [{ term: 'synergy', alternatives: ['teamwork'] }], customReplacements: [] },
    formatting: { quoteStyle: 'curly', emDashSpacing: 'closed', oxfordComma: 'require', snippets: { ctas: [{ id: 'c1', label: 'Sub', text: 'Subscribe' }], signOffs: [] } },
    defaultTargetId: 'ghost:post',
  };
  const h = await harness({ docs: [article('one', 'Hello.')], legacyProfile, engine: { getPlatformTarget } });
  await h.timers(250);
  const saved = h.prefsSaved.at(-1);
  assert.ok(saved && saved.personal);
  assert.equal(saved.personal.identity.displayName, 'Praveen');
  assert.equal(saved.personal.identity.handle, '@praveen');
  assert.equal(saved.personal.formatting.oxfordComma, 'require');
  assert.equal(saved.personal.snippets.ctas[0].text, 'Subscribe');
  assert.equal(saved.personal.defaultTargetId, 'ghost:post');
});

test('portable startup migrates author-default from blunted.profiles.v1 once without overwriting when prefs.personal exists', async () => {
  const legacyList = [
    { id: 'author-other', identity: { displayName: 'Other' } },
    { id: 'author-default', identity: { displayName: 'Default Author', handle: '@def' }, formatting: { listMarker: '-' } },
  ];
  const h = await harness({
    portable: true,
    initialStorage: [['blunted.profiles.v1', JSON.stringify(legacyList)]],
    engine: { getPlatformTarget },
  });
  await h.timers(250);
  const storedPrefs = JSON.parse(h.storage.get('blunted.prefs.v1'));
  assert.equal(storedPrefs.personal.identity.displayName, 'Default Author');
  assert.equal(storedPrefs.personal.formatting.listMarker, '-');
  // Legacy key remains untouched (read-only migration)
  assert.equal(JSON.parse(h.storage.get('blunted.profiles.v1')).length, 2);

  // When prefs.personal already exists, legacy key is NOT re-applied
  const h2 = await harness({
    portable: true,
    initialStorage: [
      ['blunted.doc.v1', JSON.stringify(article('p1', 'Hello.'))],
      ['blunted.prefs.v1', JSON.stringify({ personal: { identity: { displayName: 'Keep Me' } } })],
      ['blunted.profiles.v1', JSON.stringify(legacyList)],
    ],
    engine: { getPlatformTarget },
  });
  await h2.timers(250);
  const storedPrefs2 = JSON.parse(h2.storage.get('blunted.prefs.v1'));
  assert.equal(storedPrefs2.personal.identity.displayName, 'Keep Me');
});

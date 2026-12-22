import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderPublishHtml, buildPublishPayload, sha256Hex, upsertReceipt, isReceiptStale, findDuplicatePublishWarning } from '../src/publish/publish.js';

test('sha256Hex matches FIPS 180-4 vectors synchronously', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('blunted—✨'), sha256Hex('blunted—✨'));
});

test('renderPublishHtml escapes raw HTML and strips unsafe URL schemes', () => {
  const md = [
    '---',
    'title: Secret FM',
    '---',
    '# Heading <script>alert(1)</script>',
    '',
    'Click [bad](javascript:alert(1)) and [data](data:text/html,x) and [good](https://example.com/a).',
    '',
    '![evil](javascript:void(0)) ![ok](https://example.com/pic.png)',
    '',
    '- **bold** and *italic* and `<code>`',
  ].join('\n');
  const html = renderPublishHtml(md, { includeTitle: false });
  assert.doesNotMatch(html, /<script>/i);
  assert.doesNotMatch(html, /Secret FM/);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /data:text\/html/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<a href="https:\/\/example\.com\/a">good<\/a>/);
  assert.match(html, /<img src="https:\/\/example\.com\/pic\.png" alt="ok">/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code>&lt;code&gt;<\/code>/);
});

test('buildPublishPayload structurally omits editorial/reviewSettings/dismissedNotes and appends snippets without mutation', () => {
  const personal = {
    identity: { displayName: 'Praveen', ghostAuthorEmail: 'p@example.com', byline: '', handle: '@p' },
    snippets: {
      signOffs: [{ id: 'sig-1', label: 'Sign', text: '— Praveen' }],
      ctas: [{ id: 'cta-1', label: 'CTA', text: 'Subscribe now.' }],
    },
  };
  const art = {
    id: 'art-1',
    title: 'Post Title',
    body: 'First paragraph.',
    platform: {
      version: 1,
      targetId: 'ghost:post',
      tier: 'standard',
      metadata: { slug: 'post-title', tags: ['writing'] },
      formatOptions: { ctaId: 'cta-1', signOffId: 'sig-1' },
    },
    editorial: { version: 1, nextStep: 'TOP_SECRET_NEXT', notes: [{ text: 'PRIVATE_NOTE' }], cuts: [{ text: 'PRIVATE_CUT' }], keeps: [], preserves: [], checkpoints: [], alternative: { replacement: 'PRIVATE_ALT' } },
    reviewSettings: { activeProfile: 'clear' },
    dismissedNotes: ['PRIVATE_DISMISS'],
  };
  const pl = buildPublishPayload({ article: art, personal, mode: 'draft', includeSnippets: true });
  const serialized = JSON.stringify(pl);
  assert.doesNotMatch(serialized, /TOP_SECRET_NEXT|PRIVATE_NOTE|PRIVATE_CUT|PRIVATE_ALT|PRIVATE_DISMISS|reviewSettings|editorial|dismissedNotes/);
  assert.match(pl.markdown, /Subscribe now\./);
  assert.match(pl.markdown, /— Praveen/);
  assert.equal(art.body, 'First paragraph.'); // manuscript untouched!
  assert.equal(pl.author.ghostAuthorEmail, 'p@example.com');
  assert.equal(pl.contentHash.length, 64);

  const legacyPl = buildPublishPayload({
    article: art,
    authorProfile: { identity: personal.identity, formatting: { snippets: personal.snippets } },
    mode: 'draft',
    includeSnippets: true,
  });
  assert.equal(legacyPl.contentHash, pl.contentHash);

  const plNoSnip = buildPublishPayload({ article: art, personal, mode: 'draft', includeSnippets: false });
  assert.notEqual(plNoSnip.contentHash, pl.contentHash);
  assert.doesNotMatch(plNoSnip.markdown, /Subscribe now/);
});

test('receipt helpers handle upsert, stale drift, and duplicate warning', () => {
  const art = { id: 'a1', publications: [] };
  const r1 = {
    receiptId: 'r1', connectorId: 'c1', connectorName: 'X', platformId: 'x', targetId: 'x:thread',
    mode: 'publish', status: 'partial', contentHash: 'hash1', publishedAt: 't1', updatedAt: 't1',
    chunks: [{ index: 0, status: 'published', externalId: '100', externalUrl: 'https://x.com/i/web/status/100' }],
  };
  upsertReceipt(art, r1);
  assert.equal(art.publications.length, 1);
  assert.equal(isReceiptStale(r1, 'hash1'), false);
  assert.equal(isReceiptStale(r1, 'hash2'), true);
  assert.ok(findDuplicatePublishWarning(art, 'c1', 'x:thread').message.includes('resuming'));
});

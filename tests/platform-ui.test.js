import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edValidateArticle, edCheckpoint, edRestoreCheckpoint, edImportWorkingCopy, edWorkingCopy } from '../src/writer/editorial.js';
import { dismissalKey } from '../src/writer/article.js';

test('shell.html keeps unique IDs and preserves masthead/statusbar invariants', () => {
  const html = readFileSync(new URL('../src/ui/shell.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(dupes, []);
  assert.ok(html.includes('id="statusPlatform"'));
  assert.ok(html.includes('id="contextStrip"'));
  assert.ok(html.includes('id="platformMetaDrawer"'));
  assert.ok(html.includes('id="reviewerPlatformOpt"'));
  assert.ok(html.includes('id="contextDialog"'));
  assert.ok(html.includes('id="publishDialog"'));
});

test('dismissalKey handles CRLF paragraphs and differentiates metadata fields', () => {
  const text = 'Para one.\r\n\r\nPara two.';
  const a = dismissalKey({ ruleId: 'platform:slug-invalid', category: 'platform', from: 0, to: 0, exactText: '', explanation: 'bad', field: 'metadata.slug' }, text);
  const b = dismissalKey({ ruleId: 'platform:slug-invalid', category: 'platform', from: 0, to: 0, exactText: '', explanation: 'bad', field: 'title' }, text);
  assert.notEqual(a, b);
});

test('checkpoints preserve publications and sourceLink, and imported working copies mark publications readOnly', () => {
  const art = {
    id: 'art-1', title: 'Hello', body: 'World', createdAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z',
    platform: { version: 1, targetId: 'ghost:post', metadata: { slug: 'hello' } },
    publications: [{
      receiptId: 'r1', connectorId: 'c1', connectorName: 'Ghost', platformId: 'ghost', targetId: 'ghost:post',
      mode: 'api', status: 'draft', externalId: 'ext-1', contentHash: 'h1',
      publishedAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z', readOnly: false,
    }],
    sourceLink: { version: 1, sourceArticleId: 'src-1', sourceTitle: 'Src', sourceBodyHash: 'bh1', relation: 'adapted', createdAt: '2026-12-21T00:00:00Z' },
  };
  assert.equal(edValidateArticle(art), true);
  const cp = edCheckpoint(art, 'Before edit', 'cp-1', '2026-12-21T00:01:00Z');
  const edited = {
    ...art,
    body: 'Changed',
    platform: { version: 1, targetId: 'x:thread' },
    publications: [...art.publications, { ...art.publications[0], receiptId: 'r2', contentHash: 'h2' }],
  };
  const restored = edRestoreCheckpoint(edited, cp);
  assert.equal(restored.body, 'World');
  assert.equal(restored.platform.targetId, 'ghost:post');
  assert.equal(restored.publications.length, 2);
  assert.equal(restored.sourceLink.sourceArticleId, 'src-1');

  const env = edWorkingCopy(art);
  assert.equal(env.version, 1);
  const imported = edImportWorkingCopy(env, 'art-imported');
  assert.equal(imported.publications[0].readOnly, true);

  // Secret key rejected
  assert.throws(() => edValidateArticle({ ...art, platform: { version: 1, targetId: 'ghost:post', metadata: { apiKey: 'leak' } } }));
});

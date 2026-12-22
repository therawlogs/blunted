import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedAdaptation, isSourceDrifted, bodyFingerprint } from '../src/writer/adapt.js';
import { measureXWeighted } from '../src/engine/counting.js';

test('adapting a Ghost essay to an X Thread packs paragraphs cleanly and links source receipt URL', () => {
  const source = {
    id: 'art-ghost-1',
    title: 'Why Local First Wins',
    body: 'First short paragraph explains the core idea.\n\nSecond paragraph adds concrete detail. It stays crisp and focused.\n\n' + 'Sentence one is concise. '.repeat(14),
    modeId: 'essay',
    platform: { version: 1, targetId: 'ghost:post', metadata: { slug: 'why-local-first' } },
    publications: [{
      receiptId: 'r1', connectorId: 'c1', connectorName: 'Blog', platformId: 'ghost', targetId: 'ghost:post',
      mode: 'api', status: 'published', externalUrl: 'https://blog.example.com/why-local-first/', contentHash: 'abc',
      publishedAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z',
    }],
  };

  const adapted = seedAdaptation(source, 'x:thread', { newId: 'art-x-1', now: '2026-12-21T00:05:00Z' });
  assert.equal(adapted.id, 'art-x-1');
  assert.equal(adapted.platform.targetId, 'x:thread');
  assert.equal(adapted.sourceLink.sourceArticleId, 'art-ghost-1');
  assert.equal(adapted.sourceLink.sourceBodyHash, bodyFingerprint(source.body));
  assert.ok(adapted.body.includes('https://blog.example.com/why-local-first/'));

  const parts = adapted.body.split('\n\n---\n\n');
  assert.ok(parts.length >= 2);
  for (const part of parts) {
    assert.ok(measureXWeighted(part).weighted <= 280, 'each packed part fits X budget');
  }

  assert.equal(isSourceDrifted(adapted, source), false);
  assert.equal(isSourceDrifted(adapted, { ...source, body: source.body + ' Updated.' }), true);
});

test('adapting an X Thread back to Ghost Post strips separators and manual numbering', () => {
  const thread = {
    id: 'art-x-2',
    title: 'Quick Notes',
    body: '1/2 First idea.\n\n---\n\n2/2 Second idea.',
    platform: { version: 1, targetId: 'x:thread' },
  };
  const ghost = seedAdaptation(thread, 'ghost:post', { newId: 'art-g-2' });
  assert.equal(ghost.platform.targetId, 'ghost:post');
  assert.equal(ghost.body, 'First idea.\n\nSecond idea.');
  assert.equal(ghost.platform.metadata.slug, 'quick-notes');
});

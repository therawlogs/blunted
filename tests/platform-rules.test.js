import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePlatform } from '../src/engine/platform.js';
import { analyze } from '../src/engine/analyze.js';
import { correctionForIssue } from '../src/writer/article.js';

test('evaluatePlatform returns null for general target', () => {
  assert.equal(evaluatePlatform({ text: 'Hello', platform: { version: 1, targetId: 'general' } }), null);
});

test('X thread flags over-limit tail with exact UTF-16 offset, Setext ambiguity, and empty part', () => {
  const over = 'a'.repeat(285);
  const text = `Opening line\n---\n\n---\n\n${over}`;
  const res = evaluatePlatform({
    text,
    platform: { version: 1, targetId: 'x:thread', formatOptions: { threadNumbering: 'none' } },
  });
  const charLimit = res.issues.find((i) => i.ruleId === 'platform:char-limit');
  assert.ok(charLimit);
  assert.equal(charLimit.blocking, true);
  assert.equal(charLimit.exactText, 'aaaaa');

  const setext = res.issues.find((i) => i.ruleId === 'platform:setext-separator-ambiguity');
  assert.ok(setext);
  assert.equal(setext.blocking, false);
  const edit = correctionForIssue(text, setext);
  assert.ok(edit);
  assert.ok(edit.replacement.startsWith('\n'));

  const empty = res.issues.find((i) => i.ruleId === 'platform:part-empty');
  assert.ok(empty);
  assert.ok(correctionForIssue(text, empty));
});

test('Ghost post flags missing title, invalid slug with fix, and long excerpt', () => {
  const res = evaluatePlatform({
    text: 'Some body copy.',
    title: '',
    platform: {
      version: 1,
      targetId: 'ghost:post',
      metadata: { slug: 'Bad Slug!!', excerpt: 'x'.repeat(305), metaTitle: 'y'.repeat(70) },
    },
  });
  assert.ok(res.issues.some((i) => i.ruleId === 'platform:headline-missing' && i.blocking));
  const slug = res.issues.find((i) => i.ruleId === 'platform:slug-invalid');
  assert.ok(slug && slug.blocking);
  assert.equal(slug.metadataFix.value, 'bad-slug');
  assert.ok(res.issues.some((i) => i.ruleId === 'platform:excerpt-limit' && i.blocking));
  assert.ok(res.issues.some((i) => i.ruleId === 'platform:meta-title-limit' && !i.blocking));
});

test('analyze skips frontmatter and part-breaks in paragraph counting and supports intensifier normal/strict', () => {
  const text = '---\ntitle: Test\n---\n\nThis is really clear.\n\n---\n\nSecond post here.';
  const res = analyze({
    text,
    overrides: { rules: { intensifier: 'normal' } },
    scanOptions: { partSeparator: '---', disableSetext: true },
  });
  assert.equal(res.paragraphs, 2);
  assert.ok(res.issues.some((i) => i.ruleId === 'intensifier' && i.exactText === 'really'));
});

test('X thread warns on orphan manual numbering and hashtag limit', () => {
  const text = '1/3 Post one #a #b #c\n\n---\n\n2/3 Post two';
  const res = evaluatePlatform({ text, platform: { version: 1, targetId: 'x:thread' } });
  assert.ok(res.issues.some((i) => i.ruleId === 'platform:thread-orphan-number'));
  assert.ok(res.issues.some((i) => i.ruleId === 'platform:hashtag-count'));
});

test('splitParts ignores --- inside YAML frontmatter and fenced code blocks', async () => {
  const { splitParts } = await import('../src/engine/platform.js');
  const { scanDocument } = await import('../src/engine/markdown.js');
  const text = [
    '---',
    'title: Example',
    '---',
    '',
    'First post with code:',
    '```md',
    '---',
    '```',
    '',
    '---',
    '',
    'Second post body.',
  ].join('\n');
  const { excludedRanges } = scanDocument(text, { partSeparator: '---', disableSetext: true });
  const parts = splitParts(text, '---', excludedRanges);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].rawMarkdown.includes('```md\n---\n```'));
  assert.equal(parts[1].rawMarkdown.trim(), 'Second post body.');
});

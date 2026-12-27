import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLATFORMS, getPlatformTarget, getPlatformScanOptions, parseFrontmatter, serializeFrontmatter, splitParts, buildPlatformIR, projectForPlatform } from '../src/engine/platform.js';
import { scanDocument } from '../src/engine/markdown.js';
import { articleBlocks } from '../src/writer/article.js';

test('single-buffer thread splitting handles --- outside frontmatter and fenced code', () => {
  const text = '---\ntitle: Test\n---\n\nFirst post\n\n---\n\n```\n---\n```\nSecond post';
  const scan = scanDocument(text, getPlatformScanOptions(PLATFORMS['x:thread']));
  const parts = splitParts(text, '---', scan.excludedRanges);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].rawMarkdown.includes('First post'));
  assert.ok(parts[1].rawMarkdown.includes('Second post'));
  assert.ok(parts[1].rawMarkdown.includes('```\n---\n```'));
});

test('a separator inside a CRLF code fence does not split a thread', () => {
  const first = 'First post\r\n\r\n```yaml\r\n---\r\nkey: value\r\n```';
  const text = first + '\r\n\r\n---\r\n\r\nSecond post';
  const scan = scanDocument(text, getPlatformScanOptions(PLATFORMS['x:thread']));
  const parts = splitParts(text, '---', scan.excludedRanges);
  assert.deepEqual(parts.map((part) => part.rawMarkdown), [first, 'Second post']);
});

test('disableSetext prevents thread --- from turning preceding prose into H2 in both scanDocument and articleBlocks', () => {
  const text = 'Final line of post one\n---\nPost two starts here';
  const scanOpts = getPlatformScanOptions(PLATFORMS['x:thread']);
  const scan = scanDocument(text, scanOpts);
  assert.equal(scan.headingRanges.length, 0);
  assert.equal(scan.partBreakRanges.length, 1);

  const blocks = articleBlocks(text, scanOpts);
  assert.ok(blocks.every((b) => b.type !== 'heading'));
  assert.equal(blocks.length, 2);
});

test('social entities (@mentions, #hashtags, $cashtags) are excluded when requested', () => {
  const text = 'Hey @alice check #LaunchDay and $AAPL today.';
  const scan = scanDocument(text, getPlatformScanOptions(PLATFORMS['x:post']));
  const kinds = scan.socialRanges.map((r) => r.kind);
  assert.deepEqual(kinds, ['social-mention', 'social-hashtag', 'social-cashtag']);
});

test('projectForPlatform excludes media syntax and flattens links for plain-text surfaces', () => {
  const src = 'Read [my essay](https://example.com) and check **this**.\n![Chart alt](chart.png)';
  const proj = projectForPlatform(src, PLATFORMS['x:post']);
  assert.equal(proj.text, 'Read my essay (https://example.com) and check this.');
  assert.ok(proj.rawMarkdownTokens.length >= 2);
});

test('frontmatter parser rejects prototype pollution keys and round-trips safely', () => {
  const raw = '---\ntitle: Hello: World\ntags: [one, two]\n__proto__: bad\nconstructor: bad\n---\n\nBody text.';
  const fm = parseFrontmatter(raw);
  assert.equal(fm.data.title, 'Hello: World');
  assert.deepEqual(fm.data.tags, ['one', 'two']);
  assert.equal(Object.hasOwn(fm.data, '__proto__'), false);
  assert.equal(Object.hasOwn(fm.data, 'constructor'), false);

  const out = serializeFrontmatter({ title: 'Hello: World', tags: ['one', 'two'], slug: 'hello-world' });
  assert.ok(out.startsWith('---\n'));
  assert.ok(out.includes('slug: hello-world'));
});

test('getPlatformTarget falls back to general for custom and unknown target IDs', () => {
  assert.equal(getPlatformTarget('custom:my-blog'), PLATFORMS.general);
  assert.equal(getPlatformTarget('unknown:target'), PLATFORMS.general);
  assert.equal(getPlatformTarget('x:thread'), PLATFORMS['x:thread']);
});

test('buildPlatformIR respects CRLF and extracts media alt text', () => {
  const text = 'Post one\r\n![Alt text](pic.png "cap")\r\n\r\n---\r\n\r\nPost two';
  const ir = buildPlatformIR({ text, target: PLATFORMS['x:thread'] });
  assert.equal(ir.parts.length, 2);
  assert.equal(ir.parts[0].media.length, 1);
  assert.equal(ir.parts[0].media[0].alt, 'Alt text');
  assert.equal(ir.parts[0].media[0].caption, 'cap');
  assert.equal(text.slice(ir.parts[0].media[0].altFrom, ir.parts[0].media[0].altTo), 'Alt text');
});

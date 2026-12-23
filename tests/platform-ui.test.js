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

async function makePlatformUiHarness(state, text) {
  const vm = await import('node:vm');
  const engineMod = await import('../src/engine/index.js');
  const platformMod = await import('../src/engine/platform.js');
  const nodes = new Map();
  const findById = (root, id) => {
    if (root.id === id) return root;
    for (const c of root.children || []) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };
  class Node {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.listeners = {};
      this.dataset = {};
      this.attrs = {};
      this.value = '';
      this.text = '';
      this.hidden = false;
      this.style = { setProperty() {} };
    }
    set textContent(v) { this.text = String(v); this.children = []; }
    get textContent() { return (this.text || '') + this.children.map((c) => c.textContent).join(''); }
    appendChild(n) { if (n && n.tagName === 'FRAGMENT') { this.children.push(...n.children); n.children = []; return n; } this.children.push(n); return n; }
    addEventListener(t, cb) { (this.listeners[t] ||= []).push(cb); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    async fire(t) { for (const cb of this.listeners[t] || []) await cb({ target: this }); }
  }
  const copied = [];
  const doc = {
    body: new Node('body'),
    createElement: (t) => new Node(t),
    createTextNode: (t) => { const n = new Node('#text'); n.textContent = t; return n; },
    createDocumentFragment: () => new Node('fragment'),
    getElementById(id) {
      if (!nodes.has(id)) {
        const n = new Node(id === 'editor' ? 'textarea' : 'div');
        n.id = id;
        nodes.set(id, n);
      }
      return nodes.get(id);
    },
    querySelectorAll: () => [],
  };
  const editor = doc.getElementById('editor');
  editor.value = text;
  const ctx = {
    window: { BluntedEngine: { ...engineMod, ...platformMod } },
    document: doc,
    console,
    navigator: { platform: 'Mac' },
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(readFileSync(new URL('../src/ui/dom.js', import.meta.url), 'utf8'), ctx);
  vm.runInNewContext(readFileSync(new URL('../src/ui/platform-ui.js', import.meta.url), 'utf8'), ctx);
  const ui = ctx.window.BluntedPlatformUI({
    getState: () => state,
    getPrefs: () => ({}),
    getEditor: () => editor,
    getTauri: () => null,
    getLastAnalysis: () => null,
    getPersonal: () => null,
    markArticleChanged: () => {},
    copyText: (t) => { copied.push(t); },
    renderProseBlocks: () => {},
  });
  return { ui, doc, copied, findById };
}

test('X thread Copy full thread preserves prefix-slash and prefix-dot numbering', async () => {
  for (const [mode, expectedFirst, expectedSecond] of [
    ['prefix-slash', '1/2 First post', '2/2 Second post'],
    ['prefix-dot', '1. First post', '2. Second post'],
  ]) {
    const state = {
      id: 'x1', title: '', body: 'First post\n\n---\n\nSecond post',
      platform: { version: 1, targetId: 'x:thread', formatOptions: { threadNumbering: mode, includeNumberOnFirst: true } },
    };
    const { ui, doc, copied, findById } = await makePlatformUiHarness(state, state.body);
    const target = doc.createElement('div');
    assert.equal(ui.renderPlatformReading(target, () => {}), true);
    const copyBtn = findById(target, 'copyFullThreadBtn');
    assert.ok(copyBtn, `copyFullThreadBtn missing for ${mode}`);
    await copyBtn.fire('click');
    assert.equal(copied.length, 1);
    assert.equal(copied[0], `${expectedFirst}\n\n---\n\n${expectedSecond}`);
  }
});

test('Ghost Post metaAutoSlug updates slug input value and live character counter', async () => {
  const state = {
    id: 'g1', title: 'Hello World', body: 'Post body.',
    platform: { version: 1, targetId: 'ghost:post', metadata: { slug: '' } },
  };
  const { ui, doc, findById } = await makePlatformUiHarness(state, state.body);
  ui.renderMetaDrawer();
  const drawer = doc.getElementById('platformMetaDrawer');
  const autoSlug = findById(drawer, 'metaAutoSlug');
  const slugInput = findById(drawer, 'metaField-slug');
  assert.ok(autoSlug && slugInput);
  assert.ok(drawer.textContent.includes('0/191'));
  await autoSlug.fire('click');
  assert.equal(slugInput.value, 'hello-world');
  assert.equal(state.platform.metadata.slug, 'hello-world');
  assert.ok(drawer.textContent.includes('11/191'));
});

test('transient showNotice clears after 4000ms while persistent showStorageNotice stays visible', async () => {
  const { harness, article, buttons } = await import('./support/editorial-harness.js');
  const h = await harness({
    docs: [article('one', 'We utilize this method.')],
    undoableEdits: true,
    savedPrefs: { review: 'review' },
  });
  await h.timers(400);
  const apply = buttons(h.get('issues')).find((b) => b.id === 'applyNote');
  assert.ok(apply);
  await apply.fire('click');
  assert.match(h.get('copyNote').textContent, /Undo with Cmd\+Z/);
  await h.timers(3999);
  assert.match(h.get('copyNote').textContent, /Undo with Cmd\+Z/);
  await h.timers(4000);
  assert.equal(h.get('copyNote').textContent, '');

  h.bridge.savePrefs = async () => { throw Error('quota exceeded'); };
  h.get('themeSel').value = 'dark';
  await h.get('themeSel').fire('change');
  await h.timers(200);
  const persistent = h.get('copyNote').textContent;
  assert.match(persistent, /Preferences could not be saved/);
  await h.timers(10000);
  assert.equal(h.get('copyNote').textContent, persistent);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getBuiltBundle } from './support/editorial-harness.js';

function loadPublishUIHarness({ desktop = true, connectors = [], analysis = null, targetId = 'x:thread' } = {}) {
  const html = getBuiltBundle();

  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const elements = new Map();
  function makeEl(tag, id = '') {
    const node = {
      tagName: String(tag).toUpperCase(),
      id,
      className: '',
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      type: '',
      placeholder: '',
      autocomplete: '',
      dataset: {},
      attrs: {},
      children: [],
      options: [],
      listeners: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
      async fire(t, ev = {}) {
        for (const fn of (this.listeners[t] || [])) await fn({ target: this, preventDefault() {}, ...ev });
      },
      appendChild(c) {
        this.children.push(c);
        if (c.id) elements.set(c.id, c);
        if (this.tagName === 'SELECT' && c.tagName === 'OPTION') {
          this.options.push(c);
          if (c.selected || !this.value) this.value = c.value;
        }
        return c;
      },
      click() { return this.fire('click'); },
    };
    if (id) elements.set(id, node);
    return node;
  }
  const doc = {
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ tagName: '#TEXT', textContent: String(t) }),
    getElementById: (id) => elements.get(id) || null,
  };
  for (const id of ['connectorsSettingsRoot', 'publishDialogRoot', 'publishDialog']) makeEl('div', id);

  const calls = { savedConn: [], setSecret: [], executed: [], resumed: [], checkpoints: [], receipts: [], copied: [] };
  let publishing = false;
  const connStore = structuredClone(connectors);
  const tauriBridge = desktop ? {
    connectors: {
      list: async () => ({ connectors: structuredClone(connStore), savedSlotsById: {} }),
      save: async (c) => { calls.savedConn.push(structuredClone(c)); connStore.push(c); return structuredClone(connStore); },
      remove: async (id) => connStore.filter((c) => c.id !== id),
      setSecret: async (id, secrets) => { calls.setSecret.push({ id, secrets: structuredClone(secrets) }); },
      clearSecret: async () => {},
      test: async () => ({ ok: true, message: 'OK' }),
    },
    publish: {
      dryRun: async (cid, pl) => ({
        connectorId: cid, connectorName: 'Mock', kind: 'ghost', summary: 'Dry run OK',
        steps: [{ method: 'POST', url: 'https://blog.example/ghost/api/admin/posts/', headers: { Authorization: 'Ghost [REDACTED — OS KEYCHAIN]' }, bodyPreview: JSON.stringify(pl) }],
      }),
      execute: async (cid, pl, resume = null) => {
        if (resume) {
          calls.resumed.push({ cid, pl, resume });
          return { receiptId: resume.receiptId, connectorId: cid, connectorName: 'X', platformId: 'x', targetId: pl.targetId, mode: 'publish', status: 'published', contentHash: pl.contentHash, publishedAt: 't', updatedAt: 't', chunks: [] };
        }
        calls.executed.push({ cid, pl });
        return {
          receiptId: 'rcpt-1', connectorId: cid, connectorName: 'Mock', platformId: pl.platformId,
          targetId: pl.targetId, mode: pl.mode, status: pl.mode === 'publish' ? 'published' : 'draft',
          contentHash: pl.contentHash, publishedAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z',
          externalId: 'ext-1', externalUrl: 'https://example.com/1', chunks: [],
        };
      },
      onProgress: async () => () => {},
    },
    cli: { pickAndHash: async () => ({ path: '/usr/local/bin/hook', sha256: 'a'.repeat(64) }) },
    openExternal: async () => {},
  } : null;

  const state = {
    id: 'art-1', title: 'Test', body: 'Hello world.',
    platform: { version: 1, targetId, tier: 'standard', metadata: {}, formatOptions: {} },
    publications: [],
  };
  const ctx = { window: {}, document: doc, console, Date, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Math, URL, Promise };
  vm.createContext(ctx);
  vm.runInContext(scripts.find((s) => s.includes('BluntedEngine=') || s.includes('BluntedEngine =')), ctx);
  vm.runInContext(readFileSync(new URL('../src/ui/dom.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('../src/ui/publish-ui.js', import.meta.url), 'utf8'), ctx);

  const ui = ctx.window.BluntedPublishUI({
    getState: () => state,
    getPrefs: () => ({ privateSession: false }),
    getTauri: () => tauriBridge,
    getLastAnalysis: () => analysis,
    getPersonal: () => null,
    getCurrentTarget: () => ctx.window.BluntedEngine.getPlatformTarget(targetId),
    isPublishing: () => publishing,
    setPublishing: (f) => { publishing = f; },
    onConnectorsChanged() {},
    recordPublishReceipt(rcpt, cp) {
      if (cp) calls.checkpoints.push(cp);
      calls.receipts.push(rcpt);
      state.publications.push(rcpt);
    },
    copyText: (t) => calls.copied.push(t),
    copyRichHtml: (h) => calls.copied.push(h),
    downloadFile() {},
    openSettings() {},
    openPanel() {},
    closePanel() {},
    announce() {},
  });
  return { ui, elements, calls, state };
}

test('Settings -> Connectors saves Ghost secret to Keychain and immediately clears password DOM input', async () => {
  const h = loadPublishUIHarness({ desktop: true });
  h.ui.renderConnectorsSettings();
  await new Promise((r) => setTimeout(r, 10));
  await h.elements.get('addConn-ghost').click();
  h.elements.get('connEditUrl').value = 'https://blog.example';
  h.elements.get('connSecret-adminApiKey').value = '641a:abcd1234';
  await h.elements.get('connSaveBtn').click();
  assert.equal(h.elements.get('connSecret-adminApiKey').value, '');
  assert.equal(h.calls.setSecret.length, 1);
  assert.equal(h.calls.setSecret[0].secrets.adminApiKey, '641a:abcd1234');
});

test('X requires explicit confirmation, blocks on platform blockers, and Ghost defaults to draft with receipt/checkpoint', async () => {
  const xConn = { id: 'x1', name: 'My X', kind: 'x', enabled: true, allowedHosts: ['api.x.com'], baseUrl: 'https://api.x.com' };
  const hx = loadPublishUIHarness({
    desktop: true,
    connectors: [xConn],
    targetId: 'x:thread',
    analysis: { platform: { issues: [{ blocking: true, explanation: 'Post 1 over 280 chars' }] } },
  });
  hx.ui.openPublish('publish');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(hx.elements.get('pubExecuteBtn').disabled, true);

  const hg = loadPublishUIHarness({
    desktop: true,
    connectors: [{ id: 'g1', name: 'Blog', kind: 'ghost', enabled: true, allowedHosts: ['blog.example'], baseUrl: 'https://blog.example' }],
    targetId: 'ghost:post',
  });
  hg.ui.openPublish('publish');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(hg.elements.get('pubModeSel').value, 'draft');
  await hg.elements.get('pubExecuteBtn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hg.calls.executed.length, 1);
  assert.equal(hg.calls.executed[0].pl.mode, 'draft');
  assert.equal(hg.calls.checkpoints.length, 1);
  assert.equal(hg.calls.receipts[0].status, 'draft');
});

test('Portable HTML shows air-gapped handoff and logs manual receipt without network bridge', async () => {
  const h = loadPublishUIHarness({ desktop: false, targetId: 'ghost:post' });
  h.ui.openPublish('publish');
  assert.ok(h.elements.get('pubCopyRichHtml'));
  assert.ok(h.elements.get('pubExportFmMd'));
  await h.elements.get('pubLogHandoff').click();
  assert.equal(h.calls.receipts.length, 1);
  assert.equal(h.calls.receipts[0].status, 'handoff');
});

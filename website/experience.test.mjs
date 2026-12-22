import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const homepage = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('./public/site.js', import.meta.url), 'utf8');

function parseAttrs(raw) {
  const attrs = {};
  for (const m of raw.matchAll(/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function page(_t, fragment = '') {
  const byId = new Map();
  const listeners = {};
  const makeNode = (tag, attrs = {}, parent = null) => {
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      parentNode: parent,
      attrs: { ...attrs },
      hidden: Object.hasOwn(attrs, 'hidden'),
      tabIndex: attrs.tabindex !== undefined ? Number(attrs.tabindex) : (tag === 'a' && attrs.href ? 0 : -1),
      textContent: '',
      href: attrs.href || '',
      hash: (attrs.href || '').startsWith('#') ? attrs.href : '',
      children: [],
      listeners: {},
      classList: { add() {}, remove() {} },
      getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      closest(sel) {
        for (let cur = this; cur; cur = cur.parentNode) {
          if (sel === '[hidden]' && cur.hidden) return cur;
          if (sel === 'a' && cur.tagName === 'A') return cur;
        }
        return null;
      },
      querySelector(sel) { return this.children.find(c => c.tagName === sel.toUpperCase()) || null; },
      focus() { document.activeElement = this; },
      scrollIntoView() {},
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      dispatchEvent(ev) {
        ev.target = ev.target || this;
        for (const fn of (this.listeners[ev.type] || [])) fn(ev);
        return !ev.defaultPrevented;
      },
      click() { return this.dispatchEvent({ type: 'click', preventDefault() { this.defaultPrevented = true; } }); },
    };
    if (node.id) byId.set(node.id, node);
    if (parent) parent.children.push(node);
    return node;
  };

  const menu = makeNode('button', { class: 'menu-toggle', 'aria-expanded': 'false' });
  const mobile = makeNode('div', { id: 'mobile-menu', hidden: '' });
  const featureListMatch = homepage.match(/<nav\b[^>]*class="feature-list"[^>]*>([\s\S]*?)<\/nav>/);
  const featureList = makeNode('nav', { class: 'feature-list' });
  const tabs = [];
  for (const m of (featureListMatch?.[1] || '').matchAll(/<a\b([^>]*)>/g)) {
    tabs.push(makeNode('a', parseAttrs(m[1]), featureList));
  }
  const panels = [];
  for (const m of homepage.matchAll(/<section\b([^>]*class="feature-panel"[^>]*)>([\s\S]*?)<\/section>/g)) {
    const panel = makeNode('section', parseAttrs(m[1]));
    const h3 = m[2].match(/<h3[^>]*>([\s\S]*?)<\/h3>/);
    const p = m[2].match(/<p[^>]*>([\s\S]*?)<\/p>/);
    if (h3) makeNode('h3', {}, panel).textContent = h3[1].replace(/<[^>]+>/g, '');
    if (p) makeNode('p', {}, panel).textContent = p[1].replace(/<[^>]+>/g, '');
    panels.push(panel);
  }
  const document = {
    activeElement: null,
    documentElement: { classList: { add() {} } },
    getElementById: id => byId.get(id) || null,
    querySelector(sel) {
      if (sel === '.menu-toggle') return menu;
      if (sel === '#mobile-menu') return mobile;
      if (sel === '.feature-list') return featureList;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '.feature-list a' || sel === '.feature') return tabs;
      return [];
    },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
  };
  featureList.querySelectorAll = sel => sel === '.feature' ? tabs : [];
  const location = { hash: fragment };
  class KeyboardEvent {
    constructor(type, init = {}) { Object.assign(this, { type, defaultPrevented: false }, init); }
    preventDefault() { this.defaultPrevented = true; }
  }
  const window = { KeyboardEvent, addEventListener() {} };
  const enhance = () => runInNewContext(script, { window, document, location, matchMedia: () => ({ matches: true }) });
  return { window, document, tabs, panels, enhance };
}

test('each experience link opens a named, readable section in the static homepage', t => {
  const { tabs, panels } = page(t);
  assert.deepEqual(tabs.map(tab => tab.id), ['tab-write', 'tab-review', 'tab-keep']);
  assert.equal(new Set(panels).size, tabs.length);
  for (const [i, panel] of panels.entries()) {
    assert.ok(panel, tabs[i].hash);
    assert.equal(panel.getAttribute('aria-labelledby'), tabs[i].id);
    assert.equal(panel.closest('[hidden]'), null);
    assert.ok(panel.querySelector('h3').textContent.trim());
    assert.ok(panel.querySelector('p').textContent.trim());
    assert.equal(tabs[i].tabIndex, 0);
  }
});

test('experience tabs honor direct links, clicks, and keyboard focus and wrapping', t => {
  const { window, document, tabs, panels, enhance } = page(t, '#feature-review');
  enhance();
  function check(active) {
    for (const [i, tab] of tabs.entries()) {
      assert.equal(tab.getAttribute('role'), 'tab');
      assert.equal(tab.getAttribute('aria-controls'), panels[i].id);
      assert.equal(tab.getAttribute('aria-selected'), String(i === active));
      assert.equal(tab.tabIndex, i === active ? 0 : -1);
      assert.equal(panels[i].getAttribute('role'), 'tabpanel');
      assert.equal(panels[i].hidden, i !== active);
    }
  }
  check(1);
  tabs[0].click();
  check(0);
  let active = 0;
  for (const [key, next] of [['ArrowUp', 2], ['ArrowRight', 0], ['End', 2], ['Home', 0], ['ArrowDown', 1], ['ArrowLeft', 0]]) {
    tabs[active].dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    check(next);
    assert.equal(document.activeElement, tabs[next]);
    active = next;
  }
});

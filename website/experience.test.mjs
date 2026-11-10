import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';

const homepage = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('./public/site.js', import.meta.url), 'utf8');

function page(t, fragment = '') {
  const window = new Window({ url: 'https://blunted.test/' + fragment });
  t.after(() => window.happyDOM.close());
  const { document, location } = window;
  document.write(homepage);
  const tabs = [...document.querySelectorAll('.feature-list a')];
  const panels = tabs.map(tab => document.getElementById(tab.hash.slice(1)));
  function enhance() {
    runInNewContext(script, { window, document, location, matchMedia: () => ({ matches: true }) });
  }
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

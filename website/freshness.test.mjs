import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('./public/freshness.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
function setup() {
  const events = {}; let html = '<title>blunted v1</title>'; let reloads = 0; let fail = false; const calls = [];
  const document = {hidden:false, addEventListener:(name, callback) => events[name] = callback};
  runInNewContext(source, {document, location:{reload:()=>reloads++}, addEventListener:(name, callback)=>events[name]=callback,
    setInterval:callback=>events.interval=callback, fetch:async (url, options)=>{calls.push({url,options});if(fail)throw Error('offline');return {ok:true,text:async()=>html};}});
  return {events,document,calls,setHtml:value=>html=value,setFail:value=>fail=value,reloads:()=>reloads};
}
test('returning to an open tab reloads changed HTML with a cache-bypassing request', async () => {
  const s=setup();await settle();await s.events.focus();assert.equal(s.reloads(),0);
  s.setHtml('<title>blunted v2</title>');await s.events.visibilitychange();assert.equal(s.reloads(),1);
  assert.ok(s.calls.every(c=>c.url==='/'&&c.options.cache==='no-store'));
});
test('hidden, offline and invalid responses never interrupt the visitor', async () => {
  const s=setup();await settle();s.document.hidden=true;s.setHtml('<title>blunted v2</title>');await s.events.interval();assert.equal(s.calls.length,1);
  s.document.hidden=false;s.setFail(true);await s.events.focus();assert.equal(s.reloads(),0);
  s.setFail(false);s.setHtml('gateway error');await s.events.pageshow();assert.equal(s.reloads(),0);
  s.setHtml('<title>blunted v2</title>');await s.events.interval();assert.equal(s.reloads(),1);
});

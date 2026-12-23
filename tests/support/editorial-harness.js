import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as writer from '../../src/writer/article.js';
import * as editorial from '../../src/writer/editorial.js';
import * as textState from '../../src/writer/text-state.js';
import {analyze} from '../../src/engine/analyze.js';
import {MODES} from '../../src/engine/config.js';

let cachedBundleHtml = null;
export function getBuiltBundle() {
  if (cachedBundleHtml !== null) return cachedBundleHtml;
  const dir = mkdtempSync(join(tmpdir(), 'blunted-bundle-cache-'));
  try {
    const out = join(dir, 'index.html');
    execFileSync(process.execPath, ['scripts/build.mjs', '--out', out], { cwd: new URL('../..', import.meta.url), stdio: 'pipe' });
    cachedBundleHtml = readFileSync(out, 'utf8');
    return cachedBundleHtml;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const source=readFileSync(new URL('../../src/ui/app.js',import.meta.url),'utf8');
class Node {
  constructor(tag='div') { this.tagName=tag.toUpperCase(); this.dataset={}; this.style={setProperty(){}}; this.listeners={}; this.children=[]; this.value=''; this.checked=false; this.hidden=false; this.disabled=false; this.selectionStart=0; this.selectionEnd=0; this.scrollTop=0; this.scrollLeft=0; this.attrs={}; this.classList={add(){},remove(){},toggle(){}}; }
  set textContent(v) { this.text=String(v); this.children=[]; }
  get textContent() { return (this.text||'')+this.children.map(n=>n.textContent).join(''); }
  appendChild(n) { if (n && n.tagName === 'FRAGMENT') { this.children.push(...n.children); n.children = []; return n; } this.children.push(n); return n; }
  addEventListener(type,cb) { (this.listeners[type]||=[]).push(cb); }
  async fire(type,extra={}) { for(const cb of this.listeners[type]||[]) await cb({target:this,preventDefault(){},stopPropagation(){},...extra}); }
  setAttribute(k,v) {this.attrs[k]=v;}
  removeAttribute(k) {delete this.attrs[k];}
  focus() {this.document.activeElement=this;}
  select() {this.selectionStart=0;this.selectionEnd=this.value.length;}
  setSelectionRange(s,e) {this.selectionStart=s;this.selectionEnd=e;}
  setRangeText(s,from,to) {this.value=this.value.slice(0,from)+s+this.value.slice(to);this.setSelectionRange(from+s.length,from+s.length);}
  querySelectorAll(selector) {return this.children.flatMap(n=>[...(selector==='.issue'&&n.className==='issue'?[n]:[]),...n.querySelectorAll(selector)]);}
  click() { return this.fire("click"); }
  showModal() { this.open=true; }
  close() { this.open=false; }
  getBoundingClientRect() { return {top:0,bottom:20}; }
  scrollIntoView() {}
  remove() {}
}
export const article=(id,body='A saved article.')=>({id,title:id,body,createdAt:'2026-10-21T00:00:00Z',updatedAt:'2026-10-21T00:00:00Z'});
export const ticks=async()=>{for(let i=0;i<12;i++) await Promise.resolve();};
export async function harness({docs=[article('one'),article('two')],fail=false, deferred=false, portable=false,loadError=false,worker=false,undoableEdits=false,editorialUI=true,savedPrefs=null,legacyProfile=null,initialStorage=[],storageHooks={},engine={}}={}) {
  const nodes=new Map(), listeners={},timers=new Map(), saved=[],files=[],prefsSaved=[]; let timer=0,hold=null;
  const document={readyState:'loading',addEventListener(type,cb){(listeners[type]||=[]).push(cb);},getElementById(id){if(!nodes.has(id)){const n=this.createElement(id==='editor'?'textarea':'div');n.id=id;if(['workspaceDialog','preferencesDialog','metricsDialog','reviewOptionsDialog','leaveDialog','clearConfirmDialog','findingsView','editorialDialog'].includes(id))n.hidden=true;nodes.set(id,n);}return nodes.get(id);},createElement(tag){const n=new Node(tag);n.document=this;return n;},createTextNode(t){const n=this.createElement('#text');n.textContent=t;return n;},createDocumentFragment(){return this.createElement('fragment');},querySelector(){return null;},querySelectorAll(){return [];},execCommand(command, unused, replacement){
    if(!undoableEdits || !['insertText','delete'].includes(command))return false;
    const editor=this.getElementById('editor');editor.setRangeText(command==='delete'?'':replacement.replace(/\r\n?|\n/g,'\n'),editor.selectionStart,editor.selectionEnd);
    for(const listener of editor.listeners.input||[])listener({target:editor});
    return true;
  }};
  document.body=document.createElement('body'); document.documentElement=document.createElement('html'); document.activeElement=document.body;
  const bridge={library:true,loadDoc:async()=>{if(loadError)throw Error('load failed');return {articles:structuredClone(docs),prefs:structuredClone(savedPrefs),...(legacyProfile?{legacyProfile:structuredClone(legacyProfile)}:{})};},saveDoc:async payload=>{if(fail)throw Error('disk full');if(deferred)await new Promise(r=>hold=r);saved.push(structuredClone(payload.doc));},savePrefs:async value=>{prefsSaved.push(structuredClone(value));},saveFile:async(name,content)=>{files.push({name,content});return true;},clearAll:async()=>{}};
  const window={BluntedEngine:{analyze,MODES,...writer,...editorial,...textState,...engine},__BLUNTED_TAURI__:portable?null:bridge,addEventListener(type,cb){(listeners['window:'+type]||=[]).push(cb);},confirm(){return true;},prompt(){return 'Renamed';}};
  const workers=[], blobs=[];
  class WorkerStub { constructor(){this.requests=[];workers.push(this);} postMessage(request){this.requests.push(structuredClone(request));} }
  class BlobStub { constructor(parts=[],options={}) { this.parts=parts;this.type=options.type;blobs.push(this); } }
  if(worker){window.Worker=WorkerStub;window.Blob=BlobStub;window.BluntedWorkerBoot='test';document.getElementById('blunted-engine').textContent='/*engine*/';}
  const storage=new Map(initialStorage);
  const context={window,document,console,Worker:WorkerStub,Blob:BlobStub,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},navigator:{platform:'Mac'},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>{storageHooks.setItem?.(k,v,storage);storage.set(k,v);},removeItem:k=>storage.delete(k)},setTimeout(cb,ms){const id=++timer;timers.set(id,{cb,ms});return id;},clearTimeout(id){timers.delete(id);},FileReader:class{readAsText(f){this.result=f.content;this.onload();}}};
  vm.runInNewContext(readFileSync(new URL('../../src/ui/dom.js',import.meta.url),'utf8'),context);
  if(editorialUI)vm.runInNewContext(readFileSync(new URL('../../src/ui/editorial.js',import.meta.url),'utf8'),context);
  vm.runInNewContext(source,context);
  for(const cb of listeners.DOMContentLoaded)cb(); await ticks();
  const get=id=>document.getElementById(id);
  return {context,get,saved,files,blobs,prefsSaved,storage,listeners,document,bridge,window,workers, release(){deferred=false;hold?.();},setFail(v){fail=v;},async click(id){await get(id).fire('click');await ticks();},async input(id,value){get(id).value=value;await get(id).fire('input');await ticks();},async timers(ms){for(const [id,t] of [...timers])if(t.ms<=ms){timers.delete(id);t.cb();}await ticks();}};
}
export const buttons=n=>n.children.flatMap(c=>[...(c.tagName==='BUTTON'?[c]:[]),...buttons(c)]);

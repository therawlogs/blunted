import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as writer from '../src/writer/article.js';
import {analyze} from '../src/engine/analyze.js';
import {harness, article, ticks, buttons} from './support/editorial-harness.js';


const MAIN='blunted.doc.v1', BACKUPS=['blunted.backup.v1a','blunted.backup.v1b','blunted.backup.v1c'];
const persisted=body=>JSON.stringify(article('portable',body));
for (const slot of BACKUPS) {
 test(`portable failed replacement retains the only valid copy recovered from ${slot}`,async()=>{
  const h=await harness({portable:true,initialStorage:[[MAIN,'corrupt'],...BACKUPS.map(k=>[k,k===slot?persisted('Recovered writing.'):'corrupt'])],storageHooks:{setItem(k){if(k===MAIN)throw Error('quota');}}});
  assert.equal(h.get('editor').value,'Recovered writing.');
  await h.input('editor','Working text stays available.');await h.timers(800);
  assert.equal(h.get('editor').value,'Working text stays available.');
  assert.ok([MAIN,...BACKUPS].some(k=>{try{return JSON.parse(h.storage.get(k)).body==='Recovered writing.';}catch{return false;}}));
  const reloaded=await harness({portable:true,initialStorage:[...h.storage]});assert.equal(reloaded.get('editor').value,'Recovered writing.');
 });
}
test('portable rotation validates inputs and retains three previous valid copies',async()=>{
 const h=await harness({portable:true,initialStorage:[[MAIN,persisted('Main.')],[BACKUPS[0],persisted('A.')],[BACKUPS[1],persisted('B.')],[BACKUPS[2],persisted('C.')]]});
 await h.input('editor','Replacement.');await h.timers(800);
 assert.equal(JSON.parse(h.storage.get(MAIN)).body,'Replacement.');assert.deepEqual(BACKUPS.map(k=>JSON.parse(h.storage.get(k)).body),['Main.','A.','B.']);
});
test('current worker failure clears every derived consumer, stays until next edit and preserves text/save/export',async()=>{
 const h=await harness({worker:true});const w=h.workers[0];let req=w.requests.at(-1);let r=analyze(req);r.structure=writer.structureReport(req.text);w.onmessage({data:{ok:true,rev:req.textRevision,result:r}});
 await h.input('editor','# Working\n\nWe utilize this method.');await h.timers(150);req=w.requests.at(-1);
 h.get('issues').focus();w.onmessage({data:{ok:false,rev:req.textRevision,error:'injected worker failure'}});
 assert.match(h.get('issues').textContent,/Review is unavailable/);assert.match(h.get('articleOutline').textContent,/Outline is unavailable/);
 assert.equal(h.get('issues').attrs['aria-busy'],'false');assert.equal(h.get('articleOutline').attrs['aria-busy'],'false');
 assert.equal(h.get('sectionLengths').textContent,'');assert.equal(h.get('detailsList').textContent,'');assert.equal(h.get('gradeMain').textContent,'');assert.equal(h.get('findingsList').textContent,'');assert.equal(h.get('allNotes').disabled,true);
 assert.equal(h.get('editor').value,'# Working\n\nWe utilize this method.');assert.equal(h.document.activeElement,h.get('issues'));
 await h.timers(2000);assert.match(h.get('issues').textContent,/Review is unavailable/);
 r=analyze(req);r.structure=writer.structureReport(req.text);w.onmessage({data:{ok:true,rev:req.textRevision,result:r}});assert.match(h.get('issues').textContent,/Review is unavailable/);
 await h.timers(800);assert.equal(h.saved.at(-1).body,h.get('editor').value);await h.click('btnDownload');assert.ok(h.files.at(-1).content.includes('Working'));
 await h.input('editor','We utilize a recovered method.');await h.timers(150);const current=w.requests.at(-1);r=analyze(current);r.structure=writer.structureReport(current.text);w.onmessage({data:{ok:true,rev:current.textRevision,result:r}});
 assert.doesNotMatch(h.get('issues').textContent,/unavailable/);assert.equal(h.get('allNotes').disabled,false);
 w.onmessage({data:{ok:false,rev:req.textRevision,error:'obsolete'}});assert.doesNotMatch(h.get('issues').textContent,/unavailable/);
});
for (const boundary of ['analyze','structureReport']) {
 test(`${boundary} exception creates the shared failure state and editing retries`,async()=>{
  let fail=true;const h=await harness({engine:{[boundary]:(...args)=>{if(fail)throw Error('injected '+boundary);return (boundary==='analyze'?analyze:writer.structureReport)(...args);}}});
  assert.match(h.get('issues').textContent,/Review is unavailable/);assert.match(h.get('articleOutline').textContent,/Outline is unavailable/);
  fail=false;await h.input('editor','We utilize recovered analysis.');await h.timers(150);assert.doesNotMatch(h.get('issues').textContent,/unavailable/);
 });
}

test('worker runtime error falls back through the real main analysis boundary',async()=>{
 const h=await harness({worker:true});const w=h.workers[0];w.onerror();
 assert.doesNotMatch(h.get('issues').textContent,/unavailable/);assert.equal(h.get('issues').attrs['aria-busy'],'false');
});
test('worker fallback exception fails current analysis without interrupting the active editor',async()=>{
 const h=await harness({worker:true,engine:{analyze(){throw Error('fallback');}}});const editor=h.get('editor');editor.focus();editor.setSelectionRange(2,4);editor.scrollTop=55;h.workers[0].onerror();
 assert.match(h.get('issues').textContent,/Review is unavailable/);assert.equal(h.document.activeElement,editor);assert.equal(editor.selectionStart,2);assert.equal(editor.selectionEnd,4);assert.equal(editor.scrollTop,55);
});
test('obsolete worker runtime error cannot fail pending newer text',async()=>{
 const h=await harness({worker:true,engine:{analyze(){throw Error('main');}}});await h.input('editor','New writing.');h.workers[0].onerror();
 assert.doesNotMatch(h.get('issues').textContent,/unavailable/);await h.timers(150);assert.match(h.get('issues').textContent,/unavailable/);
});
test('failure moves a removed outline control to its stable local region',async()=>{
 const h=await harness({worker:true});const w=h.workers[0],req=w.requests.at(-1),r=analyze(req);r.structure=writer.structureReport('# Heading');w.onmessage({data:{ok:true,rev:req.textRevision,result:r}});
 const heading=buttons(h.get('articleOutline'))[0];heading.focus();w.onmessage({data:{ok:false,rev:req.textRevision,error:'failure'}});
 assert.equal(h.document.activeElement,h.get('articleOutline'));assert.match(h.get('articleOutline').textContent,/Outline is unavailable/);
});
for (const rejectedKey of [MAIN,...BACKUPS,'blunted.prefs.v1']) {
 test(`portable write rejection at ${rejectedKey} always leaves a reloadable valid copy`,async()=>{
  const original=persisted('Last persisted article.');const h=await harness({portable:true,initialStorage:[[MAIN,original],...BACKUPS.map(k=>[k,original])],storageHooks:{setItem(k){if(k===rejectedKey)throw Error('write rejected');}}});
  await h.input('editor','New article.');await h.timers(800);
  const reloaded=await harness({portable:true,initialStorage:[...h.storage]});assert.ok(['Last persisted article.','New article.'].includes(reloaded.get('editor').value));
  assert.equal(h.get('editor').value,'New article.');
 });
}
test('aggregate quota pressure during replacement preserves persisted recovery and working text',async()=>{
 const original=persisted('Only valid recovery.');const initial=[[MAIN,'{corrupt'],[BACKUPS[0],'x'],[BACKUPS[1],'x'],[BACKUPS[2],original]];
 const quota=initial.reduce((size,[k,v])=>size+k.length+v.length,0)+50;
 const h=await harness({portable:true,initialStorage:initial,storageHooks:{setItem(k,v,storage){const size=[...storage].reduce((n,[key,value])=>n+(key===k?0:key.length+value.length),0)+k.length+v.length;if(size>quota)throw Error('QuotaExceededError');}}});
 await h.input('editor','Working article longer than available capacity. '.repeat(30));await h.timers(800);
 const reloaded=await harness({portable:true,initialStorage:[...h.storage]});assert.equal(reloaded.get('editor').value,'Only valid recovery.');assert.match(h.get('statusSave').textContent,/failed/);assert.match(h.get('editor').value,/Working article/);
});

test('portable article save acknowledgement is independent of preferences rejection',async()=>{
 const h=await harness({portable:true,storageHooks:{setItem(k){if(k==='blunted.prefs.v1')throw Error('preferences quota');}}});
 await h.input('editor','Article is durably stored despite preferences failure.');await h.timers(800);
 assert.equal(JSON.parse(h.storage.get(MAIN)).body,'Article is durably stored despite preferences failure.');
 assert.equal(h.get('statusSave').textContent,'Saved');assert.match(h.get('copyNote').textContent,/article was saved, but preferences could not/);
});


test('Clarity previews the exact replacement and Apply saves the edited writing', async()=>{
 const h=await harness({docs:[article('one','We utilize this method.')],undoableEdits:true});
 assert.match(h.get('issues').textContent,/OriginalutilizeProposeduse/);
 const apply=buttons(h.get('issues')).find(b=>b.id==='applyNote');assert.ok(apply);
 await apply.fire('click');await h.timers(800);
 assert.equal(h.get('editor').value,'We use this method.');assert.equal(h.saved.at(-1).body,'We use this method.');
 assert.match(h.get('copyNote').textContent,/Undo with Cmd\+Z/);
});
test('Structure uses the same preview and Apply path for heading gaps', async()=>{
 const h=await harness({docs:[article('one','# Title\n\n  #### Café *birds* ###\n\nBody.')],undoableEdits:true});
 h.get('reviewerSel').value='structure';await h.get('reviewerSel').fire('change');
 assert.match(h.get('issues').textContent,/Original  #### Café \*birds\* ###Proposed  ## Café \*birds\* ###/);
 await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');await h.timers(150);
 assert.equal(h.get('editor').value,'# Title\n\n  ## Café *birds* ###\n\nBody.');
 assert.equal(buttons(h.get('issues')).some(b=>b.id==='applyNote'),false);
});
test('old Apply closure cannot edit after unrelated writing changes', async()=>{
 const h=await harness({docs:[article('one','We utilize this method.')],undoableEdits:true});
 const apply=buttons(h.get('issues')).find(b=>b.id==='applyNote');
 await h.input('editor','We utilize this method. More writing.');await apply.fire('click');
 assert.equal(h.get('editor').value,'We utilize this method. More writing.');
});
test('unsupported undoable edit retains writing and restores selection', async()=>{
 const h=await harness({docs:[article('one','We utilize this method.')]});
 h.get('editor').setSelectionRange(1,3);h.get('editor').scrollTop=25;
 await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');
 assert.equal(h.get('editor').value,'We utilize this method.');assert.equal(h.get('editor').selectionStart,1);assert.equal(h.get('editor').selectionEnd,3);assert.equal(h.get('editor').scrollTop,25);
 assert.match(h.get('copyNote').textContent,/could not apply an undoable change/);
});
test('Clarity deletion removes the previewed neighboring space', async()=>{
 const h=await harness({docs:[article('one','We ran quickly today.')],undoableEdits:true});
 assert.match(h.get('issues').textContent,/Proposed\(Remove this text\)/);
 await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');
 assert.equal(h.get('editor').value,'We ran today.');
});

test('a post-Apply analysis failure retains the corrected writing and saving', async()=>{
 let fail=false;const h=await harness({docs:[article('one','We utilize this method.')],undoableEdits:true,engine:{analyze(req){if(fail)throw Error('analysis unavailable');return analyze(req);}}});
 fail=true;await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');await h.timers(800);
 assert.equal(h.get('editor').value,'We use this method.');assert.match(h.get('issues').textContent,/Review is unavailable/);
 assert.equal(h.saved.at(-1).body,'We use this method.');
});

test('Apply cannot interrupt active IME composition', async()=>{
 const h=await harness({docs:[article('one','We utilize this method.')],undoableEdits:true});
 const apply=buttons(h.get('issues')).find(b=>b.id==='applyNote');
 await h.get('editor').fire('compositionstart');await apply.fire('click');
 assert.equal(h.get('editor').value,'We utilize this method.');
 await h.get('editor').fire('compositionend');await apply.fire('click');
 assert.equal(h.get('editor').value,'We use this method.');
});


test('editing the title immediately invalidates a heading correction before analysis debounce', async()=>{
 const original='### Section\n\nBody.';
 const h=await harness({docs:[{...article('one',original),title:''}],undoableEdits:true});
 h.get('reviewerSel').value='structure';await h.get('reviewerSel').fire('change');
 assert.match(h.get('issues').textContent,/Proposed# Section/);
 const oldApply=buttons(h.get('issues')).find(b=>b.id==='applyNote');assert.ok(oldApply);
 await h.input('docTitle','An article title');await oldApply.fire('click');
 assert.equal(h.get('editor').value,original,'the pre-title heading fix must not apply during the150ms debounce');
 await h.timers(150);assert.match(h.get('issues').textContent,/Proposed## Section/);
 await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');
 assert.equal(h.get('editor').value,'## Section\n\nBody.');assert.equal(h.get('docTitle').value,'An article title');
});

test('sentence split previews and Apply saves the complete replacement',async()=>{
 const text='We reviewed the full report with our team during the morning meeting, but we still need more time to check the final results and share our findings.';
 const h=await harness({docs:[article('one',text)],undoableEdits:true});
 const expected=text.replace(', but ','. But ');
 assert.ok(h.get('issues').textContent.includes('Proposed'+expected));
 await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');await h.timers(800);
 assert.equal(h.get('editor').value,expected);assert.equal(h.saved.at(-1).body,expected);
 assert.match(h.get('copyNote').textContent,/Undo with Cmd\+Z/);
});
test('Structure paragraph split uses the preview and save contract',async()=>{
 const text=('We need more time to review the report. ').repeat(18).trim();
 const h=await harness({docs:[article('one',text)],undoableEdits:true});
 h.get('reviewerSel').value='structure';await h.get('reviewerSel').fire('change');
 const issue=writer.structureReport(text).issues.find(i=>i.ruleId==='long-paragraph');
 assert.equal(buttons(h.get('issues')).some(b=>b.id==='applyNote'),false);
 const choice=h.get('issues').children.find(n=>n.tagName==='LABEL').children[0];choice.value='2';await choice.fire('change');
 const expected=issue.breakOptions[2].replacement;
 assert.ok(h.get('issues').textContent.includes('Proposed'+expected));
 await buttons(h.get('issues')).find(b=>b.id==='applyNote').fire('click');await h.timers(800);
 assert.equal(h.get('editor').value,expected);assert.equal(h.saved.at(-1).body,expected);
});

test('analysis failure clears and hides review category pills',async()=>{
 const h=await harness({worker:true});
 const w=h.workers[0];let req=w.requests.at(-1);let r=analyze(req);r.structure=writer.structureReport(req.text);
 w.onmessage({data:{ok:true,rev:req.textRevision,result:r}});
 await h.input('editor','We utilize this method.');await h.timers(150);
 req=w.requests.at(-1);r=analyze(req);r.structure=writer.structureReport(req.text);
 w.onmessage({data:{ok:true,rev:req.textRevision,result:r}});
 await h.click('viewReview');assert.equal(h.get('reviewCategories').hidden,false);
 w.onmessage({data:{ok:false,rev:req.textRevision,error:'failure'}});
 assert.equal(h.get('reviewCategories').hidden,true);
 assert.equal(h.get('reviewCategories').textContent,'');
});

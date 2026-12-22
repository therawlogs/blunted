import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness, article, ticks} from './support/editorial-harness.js';

test('unavailable desktop library owns a persistent recovery strip and retries without adopting loaded writing',async()=>{
 const h=await harness({loadError:true});
 assert.equal(h.get('libraryRecovery').hidden,false);
 await h.input('editor','My active writing.');
 const editor=h.get('editor');editor.setSelectionRange(3,8);editor.scrollTop=71;
 h.bridge.retryLibrary=async()=>({location:'/original/location',articles:[article('existing','Existing library writing.')]});
 await h.click('retryLibrary');
 assert.equal(h.get('libraryRecovery').hidden,true);
 assert.equal(editor.value,'My active writing.');assert.equal(editor.selectionStart,3);assert.equal(editor.selectionEnd,8);assert.equal(editor.scrollTop,71);
 assert.notEqual(h.get('statusSave').textContent,'Saved');
 assert.match(h.get('libraryList').textContent,/existing/);
 await h.click('libraryBackup');assert.ok(JSON.parse(h.files.at(-1).content).articles.some(a=>a.id==='existing' && a.body==='Existing library writing.'));
 await h.timers(800);assert.equal(h.saved.at(-1).body,'My active writing.');
});
test('retry retains failure actions and only restores focus when Retry still owns focus',async()=>{
 const h=await harness({loadError:true});let release;
 h.bridge.retryLibrary=()=>new Promise(resolve=>release=resolve);
 h.get('retryLibrary').focus();const retry=h.click('retryLibrary');await ticks();
 h.get('docTitle').focus();release({});await retry;
 assert.equal(h.document.activeElement,h.get('docTitle'));
 const failed=await harness({loadError:true});failed.bridge.retryLibrary=async()=>{throw Error('still absent');};
 await failed.click('retryLibrary');assert.equal(failed.get('libraryRecovery').hidden,false);assert.equal(failed.get('retryLibrary').disabled,false);
 const recovered=await harness({loadError:true});recovered.bridge.retryLibrary=async()=>({});recovered.get('retryLibrary').focus();await recovered.click('retryLibrary');assert.equal(recovered.document.activeElement,recovered.get('editor'));
});
test('save failure keeps export reachable and unrelated notices cannot replace the warning',async()=>{
 const h=await harness({fail:true});await h.input('editor','Export this surviving text.');await h.timers(800);
 assert.equal(h.get('libraryRecovery').hidden,false);const message=h.get('libraryRecoveryMessage').textContent;
 h.get('copyNote').textContent='Unrelated copy message';assert.equal(h.get('libraryRecoveryMessage').textContent,message);
 await h.click('exportUnavailableArticle');assert.equal(h.files.length,1);assert.match(h.files[0].content,/Export this surviving text/);
});

test('article acknowledgement stays distinct from a rejected preferences write',async()=>{
 const h=await harness();h.bridge.saveDoc=async payload=>{h.saved.push(structuredClone(payload.doc));return {preferencesSaved:false};};
 await h.input('editor','Article persistence succeeds independently.');await h.timers(800);
 assert.equal(h.get('statusSave').textContent,'Saved');assert.match(h.get('copyNote').textContent,/article was saved, but preferences could not/);
 h.get('copyNote').textContent='';await h.click('libraryNew');assert.equal(h.get('editor').value,'');assert.match(h.get('copyNote').textContent,/article was saved, but preferences could not/);
});

test('successful autosave clears its prior failure warning without deleting unrelated notices',async()=>{
 const h=await harness({fail:true});await h.input('editor','Preserve newest writing.');await h.timers(800);
 assert.match(h.get('copyNote').textContent,/Saving failed/);assert.match(h.get('libraryRecoveryMessage').textContent,/Details: disk full/);
 h.setFail(false);await h.input('editor','Recovered and saved writing.');await h.timers(800);
 assert.equal(h.get('statusSave').textContent,'Saved');assert.equal(h.get('copyNote').textContent,'');assert.equal(h.saved.at(-1).body,'Recovered and saved writing.');
 h.get('copyNote').textContent='Unrelated export notice';await h.input('editor','Another saved edit.');await h.timers(800);assert.equal(h.get('copyNote').textContent,'Unrelated export notice');
});

test('native library actions clear a recovered preferences warning',async()=>{
 const h=await harness();h.bridge.saveDoc=async payload=>{h.saved.push(structuredClone(payload.doc));return {preferencesSaved:false};};
 await h.input('editor','Saved with preferences failure.');await h.timers(800);assert.match(h.get('copyNote').textContent,/preferences could not be saved/);
 h.bridge.saveDoc=async payload=>{h.saved.push(structuredClone(payload.doc));return {preferencesSaved:true};};await h.click('libraryNew');assert.equal(h.get('copyNote').textContent,'');
});

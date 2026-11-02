import {test} from 'node:test';
import assert from 'node:assert/strict';
import {edEmpty,edEnsure,edValidate,edValidateArticle,edAnchor,edRemap,edReconcile,edCheckpoint,edRestoreCheckpoint,edWorkingCopy,edImportWorkingCopy,edAlternativeStale,edClone} from '../src/writer/editorial.js';

const now='2026-11-02T10:00:00Z';
const record=(id,fields)=>({id,createdAt:now,updatedAt:now,...fields});
const article=(body='First passage.\n\nSecond passage.')=>({id:'article-one',title:'Draft',body,createdAt:now,updatedAt:now,modeId:'essay',ruleOverrides:{hedge:'note'},ignoredRuleIds:[],ignoredTerms:[],personalWords:[]});
function annotate(doc,kind,from,to,id=kind+'-one') {
 const e=edEnsure(doc),anchor=edAnchor(doc.body,from,to);
 const fields=kind==='notes'?{text:'Private thought',anchor}:kind==='preserves'?{reason:'Keep the uncertainty',anchor}:{ruleId:'simpler',anchor};
 const item=record(id,fields);e[kind].push(item);return item;
}
function change(doc,body){const old=doc.body;doc.body=body;edRemap(doc,old,body);}

test('legacy article gains editorial defaults without modifying prose or unknown material',()=>{
 const a=article('Café 🐦\r\n\r\nA draft.');a.futureField={retained:true};
 assert.equal(edValidateArticle(a),true);const e=edEnsure(a);assert.deepEqual(e.notes,[]);assert.equal(a.body,'Café 🐦\r\n\r\nA draft.');
 const imported=edImportWorkingCopy(edWorkingCopy(a),'article-two');assert.deepEqual(imported.futureField,{retained:true});assert.equal(imported.body,a.body);
});
test('validation fails closed on malformed metadata, duplicate IDs and unsupported versions',()=>{
 const a=article();const e=edEnsure(a);annotate(a,'notes',0,5);
 for(const mutation of [x=>x.version=2,x=>x.notes='lost',x=>x.nextStep=42,x=>x.notes[0].text=null,x=>x.notes.push(edClone(x.notes[0])),x=>x.notes[0].anchor.to=999]) {
  const bad=edClone(e);mutation(bad);assert.throws(()=>edValidate(bad));
 }
 assert.equal(e.notes[0].text,'Private thought');assert.equal(e.version,1);
 assert.throws(()=>edValidateArticle(JSON.parse('{"id":"a","title":"","body":"","createdAt":"x","updatedAt":"x","__proto__":{}}')),/unsafe/);
});
test('known insertion before an anchor preserves UTF-16 ranges, context and identity',()=>{
 const a=article('Café 🐦. Keep this phrase.');const from=a.body.indexOf('Keep');const note=annotate(a,'notes',from,from+16);
 change(a,'😀 Intro. '+a.body);assert.equal(note.anchor.detached,false);assert.equal(a.body.slice(note.anchor.from,note.anchor.to),'Keep this phrase');
 assert.equal(note.id,'notes-one');edReconcile(a);assert.equal(note.anchor.detached,false);
});
test('unaffected identical occurrences keep separate identities after an outside edit',()=>{
 const a=article('First. Echo.\n\nSecond. Echo.');const one=annotate(a,'keeps',7,11,'keep-one');const two=annotate(a,'keeps',22,26,'keep-two');
 change(a,'Introduction. '+a.body);assert.equal(one.anchor.from,21);assert.equal(two.anchor.from,36);assert.equal(one.anchor.detached,false);assert.equal(two.anchor.detached,false);
});
test('deleting one identical occurrence cannot transfer its annotation to the survivor',()=>{
 const a=article('Echo Echo');const note=annotate(a,'notes',0,4);change(a,'Echo');
 assert.equal(note.anchor.detached,true);assert.equal(note.anchor.exactText,'Echo');assert.equal(note.anchor.after,' Echo');
 change(a,'Echo Echo');assert.equal(note.anchor.detached,false);assert.equal(note.anchor.from,0);
});
test('inserting an identical adjacent occurrence does not silently attach to the wrong copy',()=>{
 const a=article('Echo');const note=annotate(a,'notes',0,4);change(a,'EchoEcho');
 assert.equal(note.anchor.detached,true);change(a,'Echo');assert.equal(note.anchor.detached,false);assert.equal(note.anchor.from,0);
 const b=article('Lead. Echo. Tail. '+'.'.repeat(80));const preserved=annotate(b,'preserves',6,11);
 change(b,b.body+' Echo.');assert.equal(preserved.anchor.detached,false);assert.equal(preserved.anchor.from,6);
});
test('substantive changes detach annotations and exact Undo reattaches original context',()=>{
 const a=article();const original=a.body;const note=annotate(a,'notes',0,14);change(a,'Different words.\n\nSecond passage.');
 assert.equal(note.anchor.detached,true);assert.equal(note.text,'Private thought');change(a,original);assert.equal(note.anchor.detached,false);assert.equal(note.anchor.from,0);
 change(a,'Different words.\n\nSecond passage.');assert.equal(note.anchor.detached,true);
});
test('unique moved passages follow their text; duplicate ambiguous moves detach',()=>{
 const a=article();const note=annotate(a,'notes',0,14);change(a,'Second passage.\n\nFirst passage.');
 assert.equal(note.anchor.detached,false);assert.equal(note.anchor.from,17);
 const b=article('Lead. Echo. Tail.');const item=annotate(b,'preserves',6,11);change(b,'Echo.\n\nElsewhere. Echo.');assert.equal(item.anchor.detached,true);
});
test('reopening uses captured source to detect externally edited bodies and detached notes survive serialization',()=>{
 const a=article();annotate(a,'notes',0,14);const reopened=edClone(a);reopened.body='New content.';edReconcile(reopened);
 assert.equal(reopened.editorial.notes[0].anchor.detached,true);assert.equal(reopened.editorial.notes[0].anchor.exactText,'First passage.');
 const roundtrip=edImportWorkingCopy(edWorkingCopy(reopened),'new');assert.equal(roundtrip.editorial.notes[0].anchor.detached,true);
});
test('an anchor without a recorded source must match full captured context on reopening',()=>{
 const a=article('First. Echo. Last.');const note=annotate(a,'notes',7,12);delete a.editorial.anchorBody;
 a.body='Other. Echo. New.';edReconcile(a);assert.equal(note.anchor.detached,true);
});
test('complete working-copy roundtrip preserves cuts, captured attribution, notes and alternatives',()=>{
 const a=article();const e=edEnsure(a);e.nextStep='Write the ending.';annotate(a,'notes',0,14);annotate(a,'preserves',0,14);annotate(a,'keeps',0,5);
 e.cuts.push(record('cut-one',{text:'A saved **cut**.',sourceArticleId:a.id,sourceTitle:a.title,before:'Before.',after:'After.',annotations:[{kind:'note',text:'Source: field notes.'}]}));
 e.alternative=record('alt-one',{articleId:a.id,baseTitle:a.title,baseBody:a.body,from:0,to:14,original:a.body.slice(0,14),replacement:'Another opening.',status:'draft'});
 const envelope=edWorkingCopy(a);assert.equal(envelope.app,'blunted-article');assert.equal(envelope.version,1);const copied=edImportWorkingCopy(envelope,'article-copy');
 assert.equal(copied.editorial.cuts[0].sourceArticleId,'article-one');assert.equal(copied.editorial.alternative.articleId,'article-copy');assert.equal(edAlternativeStale(copied),false);
 assert.deepEqual(copied.editorial.cuts,e.cuts);assert.equal(copied.editorial.nextStep,e.nextStep);
 copied.editorial.notes[0].text='Changed copy';assert.equal(a.editorial.notes[0].text,'Private thought');
 assert.throws(()=>edImportWorkingCopy({...envelope,version:2},'copy'));assert.throws(()=>edImportWorkingCopy(envelope,'../bad'));
});
test('checkpoint captures complete review state without recursive history and restores without replacing identity/history',()=>{
 const a=article();const e=edEnsure(a);annotate(a,'notes',0,14);e.nextStep='Return here';a.dismissedNotes=['old-choice'];a.modeId='essay';
 const cp=edCheckpoint(a,'Before restructuring','cp-one',now);e.checkpoints.push(cp);
 assert.equal(Object.hasOwn(cp.snapshot.editorial,'checkpoints'),false);assert.equal(cp.snapshot.editorial.notes[0].text,'Private thought');
 a.body='A newer version.';a.modeId='clear';a.editorial.nextStep='Different';
 const newer=edCheckpoint(a,'Preserved current','cp-two',now);e.checkpoints.push(newer);
 const restored=edRestoreCheckpoint(a,cp);assert.equal(restored.id,a.id);assert.equal(restored.body,'First passage.\n\nSecond passage.');assert.equal(restored.modeId,'essay');
 assert.equal(restored.editorial.nextStep,'Return here');assert.equal(restored.editorial.checkpoints.length,2);assert.equal(a.body,'A newer version.');
 assert.equal(edImportWorkingCopy(edWorkingCopy(restored),'copy').editorial.checkpoints.length,2);
 const bad=edClone(cp);bad.snapshot.editorial.checkpoints=[];assert.throws(()=>edValidate({...edEmpty(),checkpoints:[bad]}),/history/);
});
test('alternative staleness persists across restart and excludes metadata-only changes',()=>{
 const a=article();const e=edEnsure(a);e.alternative=record('alt',{articleId:a.id,baseTitle:a.title,baseBody:a.body,from:0,to:5,original:'First',replacement:'Opening',status:'draft'});
 assert.equal(edAlternativeStale(a),false);e.nextStep='A note';assert.equal(edAlternativeStale(edClone(a)),false);
 a.title='Revised';assert.equal(edAlternativeStale(a),true);a.title='Draft';a.body+=' More.';assert.equal(edAlternativeStale(a),true);
});

test('checkpoint extensions cannot replace article identity or deletion state',()=>{
 const a=article();const checkpoint=edCheckpoint(a,'Draft','cp',now);
 checkpoint.snapshot.id='wrong-owner';checkpoint.snapshot.trashedAt='unexpected';
 const restored=edRestoreCheckpoint(a,checkpoint);assert.equal(restored.id,a.id);assert.equal(restored.trashedAt,undefined);
});
test('article review settings survive checkpoints, restoration, copies and metadata-only changes',()=>{
 const a=article();a.reviewSettings={activeProfile:'essay',profiles:{essay:{targetGrade:14,yellowWords:40,redWords:70,rules:{hedge:'off',passive:'strict'}}},spelling:false,grammar:true,proofreadingDialect:'indian',includeQuotes:true};
 const cp=edCheckpoint(a,'Essay review','cp-review',now);edEnsure(a).checkpoints.push(cp);
 a.reviewSettings.activeProfile='clear';a.reviewSettings.profiles.essay.rules.hedge='note';
 const restored=edRestoreCheckpoint(a,cp);assert.equal(restored.reviewSettings.activeProfile,'essay');assert.equal(restored.reviewSettings.profiles.essay.rules.hedge,'off');
 const imported=edImportWorkingCopy(edWorkingCopy(restored),'copy');assert.deepEqual(imported.reviewSettings,cp.snapshot.reviewSettings);
 assert.equal(imported.reviewSettings.spelling,false);assert.equal(imported.reviewSettings.includeQuotes,true);
});
test('malformed or unsupported review settings fail without normalizing away stored values',()=>{
 const cases=[{activeProfile:'invented'},{spelling:'false'},{grammar:null},{includeQuotes:1},{proofreadingDialect:'invented'},{profiles:[]},{profiles:{other:{}}},{profiles:{clear:{redWords:8}}},{profiles:{essay:{yellowGrade:30}}},{profiles:{clear:{targetGrade:99}}},{profiles:{clear:{rules:{todo:'off'}}}},{profiles:{clear:{rules:{unknown:true}}}},{unknown:'retained'}];
 for(const settings of cases){const a=article();a.reviewSettings=settings;const before=JSON.stringify(a);assert.throws(()=>edValidateArticle(a));assert.throws(()=>edCheckpoint(a,'Draft','cp',now));assert.throws(()=>edImportWorkingCopy({app:'blunted-article',version:1,article:a},'copy'));assert.equal(JSON.stringify(a),before);}
 const a=article();a.reviewSettings={profiles:{clear:{rules:{hedge:'off',todo:false},yellowWords:10,redWords:10}}};assert.equal(edValidateArticle(a),true);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../src/engine/analyze.js';
import {sentenceAlternatives, proseQuoteRanges} from '../src/engine/rules/sentences.js';
import {structureReport, correctionForIssue} from '../src/writer/article.js';

const long = 'We reviewed the full report with our team during the morning meeting, but we still need more time to check the final results and share our findings.';
test('long sentence offers an exact full-passage correction retaining contrast and all words',()=>{
 const issue=analyze({text:long}).issues.find(i=>i.category==='sentence');
 assert.ok(issue.fix);
 const correction=correctionForIssue(long,issue);
 assert.equal(correction.replacement,long.replace(', but ','. But '));
 assert.deepEqual(correction.replacement.toLowerCase().match(/\w+/g),long.toLowerCase().match(/\w+/g));
});
test('semicolon splits retain negation, modality, numbers and Unicode offsets',()=>{
 const sentence='We have not changed the café budget of 42 dollars; we might need more time to review the next draft.';
 assert.deepEqual(sentenceAlternatives(sentence),[sentence.replace('; we ','. We ')]);
 const text='😀 Intro. '+long;
 const issue=analyze({text}).issues.find(i=>i.category==='sentence');
 assert.equal(text.slice(issue.from,issue.to),long);
 assert.ok(correctionForIssue(text,issue));
});
test('ambiguous scope, shared subjects, quotations and markup remain guidance only',()=>{
 for(const text of [
  'If we finish the full report today, we will send it to the team, and we will start the next task tomorrow.',
  'We reviewed the full report this morning, and shared all the final results with our team.',
  'We said "we reviewed the full report, but we still need to check all the final results".',
  'We reviewed the [full report](https://example.org), but we still need more time to check all the final results.',
  'We have either checked the full report, or we have sent the wrong draft to the team.',
  'We reviewed the report because we needed more time, but we still had to send the results.',
  'We alleged the mayor had misused the money raised for the charity, and we had hidden all the evidence from the investigators.'
 ]) assert.deepEqual(sentenceAlternatives(text),[],text);
});
test('sentence suggestions honor rule ignores and protected ranges',()=>{
 assert.equal(analyze({text:long,ignoredRuleIds:['sentence-long-yellow','sentence-long-red']}).issues.some(i=>i.category==='sentence'),false);
 for(const text of ['> '+long,'```\n'+long+'\n```',long.replace('full report','`full report`')]) {
  assert.equal(analyze({text}).issues.some(i=>i.category==='sentence' && i.fix),false);
 }
});
test('filler removal previews a complete sentence with correct capitalization',()=>{
 const text='It is important to note that we need more time.';
 const issue=analyze({text}).issues.find(i=>i.ruleId==='filler');
 assert.equal(correctionForIssue(text,issue).replacement,'We need more time.');
 assert.equal(analyze({text:'We said it is important to note that we need more time.'}).issues.find(i=>i.ruleId==='filler').fix,null);
});
test('long paragraph break preserves words and uses complete sentence boundaries',()=>{
 const text=('We need more time to review the report. ').repeat(6).trim();
 const issue=structureReport(text,20).issues.find(i=>i.ruleId==='long-paragraph');
 assert.equal(issue.fix,undefined);
 assert.equal(correctionForIssue(text,issue),null);
 assert.equal(issue.breakOptions.length,5);
 assert.deepEqual(issue.breakOptions.map(o=>o.at),[40,80,120,160,200]);
 issue.fix={replacement:issue.breakOptions[2].replacement,kind:'structural',confidence:'heuristic'};
 const edit=correctionForIssue(text,issue);
 assert.ok(edit);assert.match(edit.replacement,/\.\n\nWe/);
 assert.equal(edit.replacement.replace(/\s+/g,' '),text);
 assert.equal(structureReport('word '.repeat(30),20).issues.find(i=>i.ruleId==='long-paragraph').fix,undefined);
});


const unsafeSentences = [
 ['question', 'We can leave the house through the noisy front door without waking the baby, and we can get back home in less than twenty minutes?'],
 ['exclamation', 'We reviewed the whole document with the research team during the meeting, and we completed every requested change in the final version!'],
 ['assumption', 'We assumed we could meet every promised deadline with the current team working on the project, and we could deliver the revised report to the client on Friday.'],
 ['denial', 'We denied we had taken any money from the charity last year, and we had used it to pay for our family holiday in Spain.'],
 ['wish', 'I wished I could walk along the beach with my father again, and I could hear all the old stories he used to tell us.'],
 ['qualifier scope', 'We reviewed the full report under the assumption of complete agreement, and we shared all the details with everyone in the organization.'],
 ['single-quoted testimony', 'We quoted ‘we would send the complete draft to the client on Monday, but we would need more time to finish the remaining work’ in the report.'],
 ['unclosed quote', 'We reviewed the full document with the team yesterday, and we completed the changes in the ‘final version.'],
 ['nested quotations', 'We read “she said ‘we had checked all the figures; we had reviewed all the calculations’ in the report” to the team.'],
];
for (const [meaning, text] of unsafeSentences) test(`withhold structural Apply for ${meaning}`,()=>{
 assert.deepEqual(sentenceAlternatives(text),[]);
 const issues=analyze({text,overrides:{yellowWords:5,redWords:8}}).issues.filter(i=>i.category==='sentence');
 assert.ok(issues.length);assert.ok(issues.every(i=>i.fix===null));
});
test('quote scope is protected across sentence and paragraph boundaries',()=>{
 const text='She said ‘First we made a plan. '+long+'\n\n'+long+' Finally we went home.’';
 assert.ok(analyze({text}).issues.filter(i=>i.category==='sentence').every(i=>i.fix===null));
 for(const issue of structureReport(text,5).issues.filter(i=>i.ruleId==='long-paragraph')) assert.deepEqual(issue.breakOptions,[]);
});
test('in-word apostrophes are not quotations; measured and proposal confidence stay distinct',()=>{
 const text=long.replace('the full report',"everyone’s full report");
 assert.deepEqual(proseQuoteRanges(text),{ranges:[],ambiguous:false});
 const issue=analyze({text}).issues.find(i=>i.category==='sentence');
 assert.ok(issue.fix);assert.equal(issue.confidence,'deterministic');
 assert.equal(issue.fix.confidence,'heuristic');assert.equal(issue.fix.kind,'structural');
});
test('filler changes preserve mixed case, protected terms, Unicode and deliberate lowercase',()=>{
 for(const [text,expected,personalWords] of [
  ['It is important to note that eBay has changed its policy.','eBay has changed its policy.'],
  ['As a matter of fact, iPhone sales rose again this year.','iPhone sales rose again this year.'],
  ['It should be noted that NASA has released the report.','NASA has released the report.'],
  ['IT SHOULD BE NOTED THAT WE NEED MORE TIME.','WE NEED MORE TIME.'],
  ['It should be noted that élan matters in this case.','Élan matters in this case.'],
  ['It should be noted that blunted keeps this writing local.','blunted keeps this writing local.',['blunted']],
  ['It should be noted that blunted app keeps this writing local.','blunted app keeps this writing local.',['blunted app']],
  ['it should be noted that we need more time.','we need more time.'],
 ]) {
  const issue=analyze({text,personalWords}).issues.find(i=>i.ruleId==='filler');
  assert.equal(correctionForIssue(text,issue)?.replacement,expected,text);
 }
});
test('dependent tags, quoted openings and unsupported identifiers receive no filler Apply',()=>{
 for(const text of [
  "It is important to note that the results were inconclusive, isn't it?",
  'It should be noted that this number is an estimate, should it not?',
  'It is important to note that ‘we must preserve this statement’.',
  'It is important to note that my_identifier is reserved.',
 ]) assert.equal(analyze({text}).issues.find(i=>i.ruleId==='filler')?.fix,null,text);
});
test('paragraph choices preserve CRLF and Unicode; stale choice cannot apply',()=>{
 const text='😀 Opening sentence with a clear point.\r\nA middle sentence with more detail.\r\nA final sentence with a conclusion.';
 const issue=structureReport(text,5).issues.find(i=>i.ruleId==='long-paragraph');
 assert.ok(issue.breakOptions.length>=2);assert.equal(issue.fix,undefined);
 for(const option of issue.breakOptions) {
  assert.match(option.replacement,/\r\n\r\n/);
  assert.equal(option.replacement.replace(/\s+/g,' '),text.replace(/\s+/g,' '));
  assert.equal(text.slice(option.at,option.at+1),'A');
 }
 issue.fix={replacement:issue.breakOptions.at(-1).replacement};
 assert.equal(correctionForIssue('Changed '+text,issue),null);
});
test('paragraph boundaries inside balanced quoted speech or Markdown are excluded',()=>{
 const quoted='She said ‘We have waited for this day for years. We have kept every promise we made to one another. We will remember everyone who helped us get here.’ Then she left the stage.';
 assert.deepEqual(structureReport(quoted,5).issues.find(i=>i.ruleId==='long-paragraph').breakOptions,[]);
 for(const text of ['A paragraph with **bold text. More words** in the next sentence. Another sentence follows.', 'A paragraph with [a link](https://example.com). More words appear here. Another sentence follows.']) {
  assert.deepEqual(structureReport(text,5).issues.find(i=>i.ruleId==='long-paragraph').breakOptions,[]);
 }
});
test('single-line paragraph choices use the surrounding document CRLF convention',()=>{
 const paragraph='First we collected the results. Next we checked the figures. Finally we shared the report.';
 const text='# Heading\r\n\r\n'+paragraph+'\r\n\r\nA closing paragraph.';
 const issue=structureReport(text,5).issues.find(i=>i.ruleId==='long-paragraph');
 for(const option of issue.breakOptions) {
  const chosen={...issue,fix:{replacement:option.replacement}};
  const edit=correctionForIssue(text,chosen);
  assert.ok(edit);assert.match(edit.replacement,/\r\n\r\n/);
  const changed=text.slice(0,edit.from)+edit.replacement+text.slice(edit.to);
  assert.ok(changed.startsWith('# Heading\r\n\r\n'));
  assert.ok(changed.endsWith('\r\n\r\nA closing paragraph.'));
 }
});
test('structural changes abstain inside Markdown lazy continuations, strike spans and unclosed fences',()=>{
 for(const prefix of ['> A quoted opening.\n', '- A list opening.\n', '1. A numbered opening.\n', '    ']) {
  const text=prefix+long;
  assert.ok(analyze({text}).issues.filter(i=>i.category==='sentence').every(i=>!i.fix));
  for(const issue of structureReport(text,5).issues.filter(i=>i.ruleId==='long-paragraph')) assert.deepEqual(issue.breakOptions,[]);
 }
 for(const text of ['A ~~long sentence. Still struck through~~ with extra words. Another sentence.', '```text\nCode.\n\n'+long, '~~~text\nCode.\n\n'+long]) {
  assert.ok(analyze({text}).issues.filter(i=>i.category==='sentence').every(i=>!i.fix));
  for(const issue of structureReport(text,5).issues.filter(i=>i.ruleId==='long-paragraph')) assert.deepEqual(issue.breakOptions,[]);
 }
 const quotedOpening='> Quoted context.\nIt is important to note that eBay changed its policy.';
 assert.ok(analyze({text:quotedOpening}).issues.filter(i=>i.ruleId==='filler').every(i=>!i.fix));
 assert.deepEqual(sentenceAlternatives('    '+long),[]);
});

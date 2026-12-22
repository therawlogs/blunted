import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { getBuiltBundle } from './support/editorial-harness.js';

// Execute the emitted artifacts: source-module tests cannot detect a missing
// builder dependency, import stripping failure, or a worker-only runtime error.
const html = getBuiltBundle();
const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), match => match[1]);
const engineScript = scripts.find(source => source.includes('BluntedEngine=') || source.includes('BluntedEngine ='));
const bootScript = scripts.find(source => source.includes('BluntedWorkerBoot=') || source.includes('BluntedWorkerBoot ='));
const main = { window: {} };
vm.runInNewContext(engineScript, main);
vm.runInNewContext(bootScript, main);
const engine = main.window.BluntedEngine;
const plain = value => JSON.parse(JSON.stringify(value));
const supported = 'We reviewed the full report with our team during the morning meeting, but we still need more time to check the final results and share our findings.';

test('built main-thread and analysis worker agree on safe proposals and exact paragraph choices', () => {
  let response;
  const worker = vm.createContext({ postMessage: value => { response = value; } });
  vm.runInContext(engineScript + '\n' + main.window.BluntedWorkerBoot, worker);
  const examples = [
    supported,
    'We assumed we could meet every promised deadline with the current team working on the project, and we could deliver the revised report to the client on Friday.',
    'She said ‘First we made a plan. ' + supported + ' Then we went home.’',
    'It is important to note that eBay has changed its policy.',
    "It is important to note that the results were inconclusive, isn't it?",
    '😀 First we collected the results.\r\nNext we checked the figures.\r\nFinally we shared the report.',
  ];
  for (const [index, text] of examples.entries()) {
    const request = { text, textRevision: index + 1, overrides: { paragraphWords: 5 } };
    const expected = engine.analyze(request);
    expected.structure = engine.structureReport(text, expected.config.paragraphWords, false);
    response = null; worker.onmessage({ data: request });
    assert.equal(response.ok, true, response.error);
    assert.equal(response.rev, request.textRevision);
    assert.deepEqual(plain(response.result), plain(expected));
  }
  const proposal = engine.analyze({ text: supported }).issues.find(issue => issue.category === 'sentence');
  assert.equal(proposal.fix.confidence, 'heuristic');
  assert.equal(proposal.fix.replacement, supported.replace(', but ', '. But '));
  const paragraph = engine.structureReport(examples.at(-1), 5).issues.find(issue => issue.ruleId === 'long-paragraph');
  assert.equal(paragraph.fix, undefined);
  assert.ok(paragraph.breakOptions.length >= 2);
  for (const choice of paragraph.breakOptions) assert.match(choice.replacement, /\r\n\r\n/);
});

test('built main thread preserves complete private data through working-copy and library round trips', () => {
  const article = { id: 'runtime-one', title: 'Canonical title', body: 'Canonical body 🐦.\r\n', createdAt: 'today', updatedAt: 'today', editorial: engine.edEmpty() };
  article.editorial.nextStep = 'PRIVATE next step';
  article.editorial.notes.push({ id: 'note-one', createdAt: 'today', updatedAt: 'today', text: 'PRIVATE note', anchor: null });
  engine.edReconcile(article);
  article.editorial.checkpoints.push(engine.edCheckpoint(article, 'Before changes', 'checkpoint-one', 'today'));
  const workingCopy = engine.edWorkingCopy(article);
  const imported = engine.edImportWorkingCopy(JSON.parse(JSON.stringify(workingCopy)), 'runtime-copy');
  assert.equal(imported.id, 'runtime-copy');
  assert.equal(engine.tsDisplay(imported.body), 'Canonical body 🐦.\n');
  assert.equal(engine.tsAcceptInput(imported.body, 'Revised body 🐦.\n'), 'Revised body 🐦.\r\n');
  assert.deepEqual(plain(imported.editorial), plain(article.editorial));
  assert.equal(Object.hasOwn(imported.editorial.checkpoints[0].snapshot.editorial, 'checkpoints'), false);
  assert.equal(engine.validateLibraryBackup({ app: 'blunted-library', version: 2, articles: [imported] }).length, 1);
  assert.equal(engine.validateLibraryBackup({ app: 'blunted-library', version: 1, articles: [article] }).length, 1);
  assert.throws(() => engine.validateLibraryBackup({ app: 'blunted-library', version: 99, articles: [article] }));
  assert.doesNotMatch(engine.exportArticle(article.title, article.body), /PRIVATE/);
});

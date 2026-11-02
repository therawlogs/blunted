import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

// Execute the emitted artifacts: source-module tests cannot detect a missing
// builder dependency, import stripping failure, or a worker-only runtime error.
const temporary = mkdtempSync(join(tmpdir(), 'blunted-bundle-runtime-'));
after(() => rmSync(temporary, { recursive: true, force: true }));
const output = join(temporary, 'index.html');
execFileSync(process.execPath, ['scripts/build.mjs', '--out', output], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
const html = readFileSync(output, 'utf8');
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), match => match[1]);
const main = { window: {} };
vm.runInNewContext(scripts.find(source => source.includes('window.BluntedEngine =')), main);
vm.runInNewContext(scripts.find(source => source.startsWith('window.BluntedWorkerSrc =')), main);
const engine = main.window.BluntedEngine;
const plain = value => JSON.parse(JSON.stringify(value));
const supported = 'We reviewed the full report with our team during the morning meeting, but we still need more time to check the final results and share our findings.';

test('built main-thread and analysis worker agree on safe proposals and exact paragraph choices', () => {
  let response;
  const worker = vm.createContext({ postMessage: value => { response = value; } });
  vm.runInContext(main.window.BluntedWorkerSrc, worker);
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

test('emitted proofreading worker executes its embedded WASM without external requests', async () => {
  const proofScript = scripts.find(source => source.startsWith('window.BluntedProofreaderSrc ='));
  vm.runInNewContext(proofScript.slice(0, proofScript.indexOf('\n')), main);
  let response;
  const requests = [], diagnostics = [];
  const worker = vm.createContext({
    URL, TextEncoder, TextDecoder, WebAssembly, Response, Request, Headers, crypto: webcrypto, performance,
    // WASM panic stacks can contain the entire data URL. Keep a bounded error
    // excerpt so a failure remains readable and never dumps the binary.
    console: { log() {}, warn: message => diagnostics.push(String(message).slice(0, 300)), error: message => diagnostics.push(String(message).slice(0, 300)) },
    fetch: async (input, options) => {
      const url = typeof input === 'string' ? input : input.url || input.href;
      requests.push(url);
      assert.ok(url.startsWith('data:application/wasm;base64,'), 'Only embedded WASM may be fetched');
      return fetch(input, options);
    },
    postMessage: value => { response = value; },
  });
  worker.self = worker;
  vm.runInContext(main.window.BluntedProofreaderSrc, worker);
  await worker.onmessage({ data: { id: 1, request: { text: 'I recieve teh package. She go home.' } } });
  assert.equal(response.ok, true, response.error || diagnostics.join('\n'));
  assert.ok(response.issues.some(issue => issue.exactText === 'recieve' && issue.fix.replacement === 'receive'));
  assert.ok(response.issues.some(issue => issue.exactText === 'go' && issue.fix.replacement === 'goes'));
  assert.ok(requests.length > 0);
  await assert.rejects(worker.fetch('https://example.invalid/remote.wasm'), /offline/);
});

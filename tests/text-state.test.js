import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tsDisplay, tsSourceOffset, tsDisplayOffset, tsAcceptInput } from '../src/writer/text-state.js';

test('textarea display normalization leaves Unicode and Markdown unchanged', () => {
  const source = '# Café 🐦\r\n\rA **bold** line.\n`code`';
  assert.equal(tsDisplay(source), '# Café 🐦\n\nA **bold** line.\n`code`');
  assert.equal(tsAcceptInput(source, tsDisplay(source)), source);
});

test('UTF-16 source and display offsets round trip across all newline forms and emoji', () => {
  const source = '😀\r\nCafé\rNext\nLast', display = tsDisplay(source);
  for (let offset = 0; offset <= display.length; offset++) {
    const canonicalOffset = tsSourceOffset(source, offset);
    assert.equal(tsDisplayOffset(source, canonicalOffset), offset);
    assert.equal(tsDisplay(source.slice(0, canonicalOffset)), display.slice(0, offset));
  }
  assert.equal(tsSourceOffset(source, 3), 4);
  assert.equal(tsDisplayOffset(source, 3), 3, 'between CR and LF maps after the display newline');
  assert.equal(tsDisplayOffset(source, 4), 3);
  for (const offset of [-1, 0.5, display.length + 1, NaN]) assert.throws(() => tsSourceOffset(source, offset), RangeError);
  for (const offset of [-1, 0.5, source.length + 1, NaN]) assert.throws(() => tsDisplayOffset(source, offset), RangeError);
});

test('typing and guarded paragraph insertion retain CRLF and native Undo display restores the original', () => {
  const source = '# Article\r\n\r\nFirst sentence. Second sentence.\r\n\r\nFinal line.';
  const changedDisplay = tsDisplay(source).replace('First sentence. Second', 'First sentence.\n\nSecond');
  const changed = tsAcceptInput(source, changedDisplay);
  assert.equal(changed, source.replace('First sentence. Second', 'First sentence.\r\n\r\nSecond'));
  assert.equal(tsAcceptInput(changed, tsDisplay(source)), source);
  assert.equal(tsAcceptInput(source, tsDisplay(source).replace('Second', 'Revised second')), source.replace('Second', 'Revised second'));
});

test('edits preserve every mixed line ending outside the changed interval', () => {
  const source = 'First LF\nSecond CRLF\r\nThird CR\rFinal 😀.';
  assert.equal(tsAcceptInput(source, tsDisplay(source).replace('Second', 'Changed second')), source.replace('Second', 'Changed second'));
  assert.equal(tsAcceptInput(source, tsDisplay(source).replace('Second CRLF', 'Second\nCRLF')), 'First LF\nSecond\r\nCRLF\r\nThird CR\rFinal 😀.');
  assert.equal(tsAcceptInput(source, tsDisplay(source).replace('Third CR', 'Third\nCR')), 'First LF\nSecond CRLF\r\nThird\rCR\rFinal 😀.');
  assert.equal(tsAcceptInput(source, tsDisplay(source).replace('Final 😀.', 'Final 😀.\nMore.')), source + '\rMore.');
});

test('deletion and Unicode replacement affect only the selected source interval', () => {
  const source = '😀 Before\r\nA cut paragraph.\r\nAfter 🐦.\nLF tail.';
  const display = tsDisplay(source);
  assert.equal(tsAcceptInput(source, display.replace('A cut paragraph.\n', '')), '😀 Before\r\nAfter 🐦.\nLF tail.');
  assert.equal(tsAcceptInput(source, display.replace('😀', '😃')), source.replace('😀', '😃'));
  assert.equal(tsAcceptInput(source, display.replace('🐦', 'two birds')), source.replace('🐦', 'two birds'));
});

test('mixed-ending Undo needs a canonical snapshot when deleted bytes are no longer inferable', () => {
  const source = 'First\r\nRemoved CR\rRemoved LF\nLast.';
  const removed = tsAcceptInput(source, 'First\nLast.');
  assert.equal(removed, 'First\r\nLast.');
  const inferred = tsAcceptInput(removed, tsDisplay(source));
  assert.equal(tsDisplay(inferred), tsDisplay(source));
  assert.notEqual(inferred, source, 'value-only LF display cannot recover the deleted mixture');
  // The host must restore its exact canonical snapshot for native Undo/Redo.
});

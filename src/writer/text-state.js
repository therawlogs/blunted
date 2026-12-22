// Textareas expose LF-normalized values and UTF-16 display offsets. The article
// remains the source of truth for CRLF, CR, LF, and mixed original line endings.
export function tsDisplay(body) {
  if (typeof body !== 'string') throw new TypeError('Article body must be text.');
  return body.indexOf('\r') === -1 ? body : body.replace(/\r\n?/g, '\n');
}

export function tsSourceOffset(canonical, displayOffset) {
  if (typeof canonical !== 'string' || !Number.isInteger(displayOffset) || displayOffset < 0) throw new RangeError('Invalid display offset.');
  if (canonical.indexOf('\r') === -1) {
    if (displayOffset > canonical.length) throw new RangeError('Display offset is outside the article.');
    return displayOffset;
  }
  let source = 0, display = 0;
  while (source < canonical.length && display < displayOffset) {
    source += canonical[source] === '\r' && canonical[source + 1] === '\n' ? 2 : 1;
    display++;
  }
  if (display !== displayOffset) throw new RangeError('Display offset is outside the article.');
  return source;
}

export function tsDisplayOffset(canonical, sourceOffset) {
  if (typeof canonical !== 'string' || !Number.isInteger(sourceOffset) || sourceOffset < 0 || sourceOffset > canonical.length) throw new RangeError('Invalid source offset.');
  if (canonical.indexOf('\r') === -1) return sourceOffset;
  let source = 0, display = 0;
  while (source < sourceOffset) {
    source += canonical[source] === '\r' && canonical[source + 1] === '\n' ? 2 : 1;
    display++;
  }
  // A source offset between CR and LF maps to the display newline's right edge.
  // Native textarea selections cannot create this otherwise ambiguous offset.
  return display;
}

function tsLocalEnding(canonical, at) {
  // Prefer the ending of the affected line. On its final line, inherit the
  // previous line's ending. A manuscript with no line ending starts with LF.
  for (let i = at; i < canonical.length; i++) {
    if (canonical[i] === '\r') return canonical[i + 1] === '\n' ? '\r\n' : '\r';
    if (canonical[i] === '\n') return '\n';
  }
  for (let i = at - 1; i >= 0; i--) {
    if (canonical[i] === '\n') return canonical[i - 1] === '\r' ? '\r\n' : '\n';
    if (canonical[i] === '\r') return '\r';
  }
  return '\n';
}

export function tsAcceptInput(oldCanonical, newDisplay) {
  if (oldCanonical.indexOf('\r') === -1 && newDisplay.indexOf('\r') === -1) return newDisplay;
  const oldDisplay = tsDisplay(oldCanonical), nextDisplay = tsDisplay(newDisplay);
  if (oldDisplay === nextDisplay) return oldCanonical;
  let from = 0;
  while (from < oldDisplay.length && from < nextDisplay.length && oldDisplay[from] === nextDisplay[from]) from++;
  let oldTo = oldDisplay.length, newTo = nextDisplay.length;
  while (oldTo > from && newTo > from && oldDisplay[oldTo - 1] === nextDisplay[newTo - 1]) { oldTo--; newTo--; }
  const sourceFrom = tsSourceOffset(oldCanonical, from), sourceTo = tsSourceOffset(oldCanonical, oldTo);
  const replacement = nextDisplay.slice(from, newTo).replace(/\n/g, tsLocalEnding(oldCanonical, sourceFrom));
  return oldCanonical.slice(0, sourceFrom) + replacement + oldCanonical.slice(sourceTo);
}

// This value-only diff intentionally makes no claim to reconstruct removed
// mixed line endings on Undo. LF-normalization is many-to-one: restoring exact
// removed CR/LF/CRLF bytes requires the host's transient canonical Undo/Redo
// snapshots (or its known edit range). Unchanged source bytes are always kept.

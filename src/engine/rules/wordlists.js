// Wordiness / hedges / filler / simpler-words / repeated / todo.
// Original curated lists for v1 (documented in docs/rules.md).

export const WORDINESS = [
  { from: "in order to", to: "to" },
  { from: "due to the fact that", to: "because" },
  { from: "at this point in time", to: "now" },
  { from: "in the event that", to: "if" },
  { from: "in spite of the fact that", to: "although" },
  { from: "it is important to note that", to: "" },
  { from: "for all intents and purposes", to: "" },
  { from: "in the process of", to: "" },
  { from: "a large number of", to: "many" },
  { from: "a small number of", to: "few" },
  { from: "has the ability to", to: "can" },
  { from: "is able to", to: "can" },
  { from: "make use of", to: "use" },
  { from: "take into consideration", to: "consider" },
  { from: "with regard to", to: "about" },
  { from: "in regards to", to: "about" },
  { from: "as a matter of fact", to: "" },
  { from: "by means of", to: "by" },
];

export const HEDGES = [
  "i think", "maybe", "probably", "may", "appears to", "seems to",
  "suggests", "might", "could", "possibly", "perhaps", "in my opinion",
];

export const FILLER_OPENINGS = [
  "it is important to note that", "it should be noted that", "as a matter of fact",
];

export const SIMPLER = [
  { from: "utilize", to: "use" },
  { from: "prior to", to: "before" },
  { from: "commence", to: "start" },
  { from: "subsequent to", to: "after" },
  { from: "purchase", to: "buy" },
  { from: "assistance", to: "help" },
  { from: "demonstrate", to: "show" },
  { from: "facilitate", to: "help" },
  { from: "individual", to: "person" },
  { from: "numerous", to: "many" },
  { from: "sufficient", to: "enough" },
  { from: "terminate", to: "end" },
];

export const TODO_PATTERNS = ["TODO", "FIXME", "PLACEHOLDER", "XXX", "[ ... ]", "TBD"];

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compilePhraseMatcher(phrases) {
  const lowered = phrases.map((p) => p.toLowerCase());
  const byPhrase = new Map();
  lowered.forEach((p, idx) => {
    let arr = byPhrase.get(p);
    if (!arr) { arr = []; byPhrase.set(p, arr); }
    arr.push(idx);
  });
  const sorted = [...byPhrase.keys()].sort((a, b) => b.length - a.length);
  const re = new RegExp(sorted.map(escRe).join("|"), "g");
  return (text, lower) => {
    const out = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(lower)) !== null) {
      const idx = m.index;
      const end = idx + m[0].length;
      const okB = idx === 0 || !WORD_CHAR_RE.test(text[idx - 1]);
      const okA = end >= text.length || !WORD_CHAR_RE.test(text[end]);
      if (okB && okA) {
        const match = text.slice(idx, end);
        for (const entryIdx of byPhrase.get(m[0])) {
          out.push({ from: idx, to: end, match, entryIdx });
        }
      }
      if (m[0].length > 1) re.lastIndex = idx + 1;
    }
    return out;
  };
}

export const matchWordiness = compilePhraseMatcher(WORDINESS.map((w) => w.from));
export const matchHedges = compilePhraseMatcher(HEDGES);
export const matchFillers = compilePhraseMatcher(FILLER_OPENINGS);
export const matchSimpler = compilePhraseMatcher(SIMPLER.map((s) => s.from));
export const matchTodos = compilePhraseMatcher(TODO_PATTERNS);

export function findRepeated(tokens) {
  const out = [];
  let prev = null;
  for (const t of tokens) {
    if (!t.eligible) { prev = null; continue; }
    const w = t.text.toLowerCase();
    if (prev && prev.word === w) {
      out.push({ from: prev.from, to: t.to, word: w });
    }
    prev = { word: w, from: t.from, to: t.to };
  }
  return out;
}

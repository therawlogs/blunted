// Possible passive voice — be/get auxiliary + optional not/adverbs + participle.
// Labels "Possible passive voice"; no auto rewrite (actor unknown).
// Handles: was written, has been sent, is being reviewed, will be approved, got delayed.
// Excludes: is tired/married/bored/interested, has written (active perfect), is running.

const BE_FORMS = new Set([
  "am", "is", "are", "was", "were", "be", "been", "being",
  "isn't", "aren't", "wasn't", "weren't",
]);
const BE_PROGRESSIVE_PREFIX = new Set([
  "am", "is", "are", "was", "were", "isn't", "aren't", "wasn't", "weren't",
]);
const GET_FORMS = new Set(["get", "gets", "got", "getting", "gotten"]);
const HAVE_FORMS = new Set(["has", "have", "had", "hasn't", "haven't", "hadn't"]);
const MODAL_FORMS = new Set([
  "will", "would", "shall", "should", "may", "might", "must", "can", "could",
  "won't", "wouldn't", "shan't", "shouldn't", "mightn't", "mustn't", "can't", "cannot", "couldn't",
]);
const ADVERB_SKIP = new Set(["not", "already", "always", "never", "often", "usually", "recently", "just", "still", "also", "even", "really", "very", "quite"]);

// Curated irregular past participles (original small list for v1; provenance: standard English morphology).
const IRREGULAR = new Set((
  "written sent reviewed approved delayed built broken chosen done drawn driven eaten fallen " +
  "forgotten given grown hidden known taken taught thought told understood paid made found " +
  "heard held kept left lost meant met sold spent stood stuck struck sworn swept torn " +
  "worn collected measured considered used shown proven established compared based " +
  "included involved required performed obtained achieved observed noted reported recorded " +
  "created tested selected affected accepted expected"
).split(/\s+/));

// Adjective/copula/non-participle exclusions — -ed words that are usually not passive participles.
const ADJECTIVE_EXCLUSIONS = new Set([
  "tired", "married", "bored", "interested", "surprising", "surprised", "interesting",
  "excited", "worried", "pleased", "delighted", "ashamed", "running",
  "need", "seed", "speed", "feed", "breed", "bleed", "creed", "greed", "weed", "reed",
  "deed", "steed", "tweed", "sled", "hundred", "sacred", "wicked", "naked", "hatred",
  "kindred", "proceed", "succeed", "exceed", "indeed", "crowded", "unprecedented",
  "outdated", "complicated", "sophisticated", "scared", "confused", "disappointed",
  "frustrated", "embarrassed", "exhausted", "amazed", "frightened", "terrified",
  "stressed", "depressed",
]);

function skipAdverbs(lower, j) {
  let adv = 0;
  while (j < lower.length && ADVERB_SKIP.has(lower[j]) && adv < 3) { j++; adv++; }
  return j;
}

export function findPassive(text, sentenceGroups) {
  const out = [];
  // sentenceGroups: [{from, to, toks}] with toks pre-grouped in one pass.
  for (const g of sentenceGroups) {
    const toks = g.toks;
    const lower = toks.map((t) => {
      const w = t._lower || t.text.toLowerCase();
      return w.indexOf("’") === -1 ? w : w.replace(/’/g, "'");
    });
    for (let i = 0; i < toks.length; i++) {
      const w = lower[i];
      let j = i + 1;
      if (BE_FORMS.has(w)) {
        j = skipAdverbs(lower, j);
        if (BE_PROGRESSIVE_PREFIX.has(w) && j < toks.length && lower[j] === "being") {
          j = skipAdverbs(lower, j + 1);
        }
      } else if (GET_FORMS.has(w)) {
        j = skipAdverbs(lower, j);
      } else if (HAVE_FORMS.has(w)) {
        j = skipAdverbs(lower, j);
        if (j >= toks.length || (lower[j] !== "been" && lower[j] !== "got" && lower[j] !== "gotten")) continue;
        j = skipAdverbs(lower, j + 1);
        if (j < toks.length && lower[j] === "being") j = skipAdverbs(lower, j + 1);
      } else if (MODAL_FORMS.has(w)) {
        j = skipAdverbs(lower, j);
        if (j >= toks.length) continue;
        if (lower[j] === "be" || lower[j] === "get") {
          j = skipAdverbs(lower, j + 1);
        } else if (lower[j] === "have") {
          j = skipAdverbs(lower, j + 1);
          if (j >= toks.length || (lower[j] !== "been" && lower[j] !== "got" && lower[j] !== "gotten")) continue;
          j = skipAdverbs(lower, j + 1);
        } else {
          continue;
        }
        if (j < toks.length && lower[j] === "being") j = skipAdverbs(lower, j + 1);
      } else {
        continue;
      }
      if (j >= toks.length) continue;
      const cand = lower[j];
      if (ADJECTIVE_EXCLUSIONS.has(cand)) continue;
      const isIrregular = IRREGULAR.has(cand);
      const isRegular = /^[a-z]+ed$/.test(cand) && cand.length > 3;
      if (!(isIrregular || isRegular)) continue;
      // stop at punctuation between aux and participle
      const between = text.slice(toks[i].to, toks[j].from);
      if (/[.;:!?]/.test(between)) continue;
      out.push({ from: toks[i].from, to: toks[j].to });
      // Advance past matched verb phrase to prevent nested duplicate spans
      // (e.g. "has been sent" must not also emit "been sent").
      i = j;
    }
  }
  return out;
}

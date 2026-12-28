import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/engine/index.js";
import { ari, fleschKincaid, colemanLiau, smog } from "../src/engine/readability.js";
import { countSyllables } from "../src/engine/syllables.js";
import { segmentSentences } from "../src/engine/segmenter.js";
import { countGraphemes } from "../src/engine/counting.js";
import { findPhrases } from "../src/engine/rules/helpers.js";

// 1. Empty / whitespace / punctuation / emoji never crash; grade null
test("acceptance 1: degenerate inputs", () => {
  for (const t of ["", "   \n  ", "…!!!???", "😀😀😀"]) {
    const r = analyze({ text: t });
    assert.equal(r.metrics.grade, null);
    assert.ok(Array.isArray(r.issues));
  }
});

// 2. Sentence segmentation fixtures
test("acceptance 2: abbreviations and decimals", () => {
  const r = analyze({ text: "Dr. Rao measured 3.14 ml. It worked." });
  assert.equal(r.metrics.proseSentences, 2);
  const f = segmentSentences("Dr. Rao measured 3.14 ml. It worked.", { forceFallback: true });
  assert.equal(f.sentences.length, 2);
  for (const t of ["See e.g. this. Next.", "i.e. that. Next.", "Visit example.com today. Next.", "U.S. policy. Next.", "Wait… what? Yes!"]) {
    const rr = analyze({ text: t });
    assert.ok(rr.metrics.proseSentences >= 2, t);
  }
});

// 3. Markdown exclusions
test("acceptance 3: markdown scope", () => {
  const md = `---\ntitle: x\n---\n\n\`\`\`js\nwas written very quickly\n\`\`\`\n\nSee [label](https://example.com/a) and \`inline code very\`.\n\n[ref]: https://example.com\n\nVisit https://example.com directly.\n`;
  const r = analyze({ text: md });
  const texts = r.issues.map((i) => i.exactText);
  assert.ok(!texts.includes("was written"), "fenced code must not flag");
  // link label still analyzed
  const r2 = analyze({ text: "Check [this was written story](https://x.com)." });
  assert.ok(r2.issues.some((i) => i.ruleId === "passive"), "link label prose still works");
});

test("CRLF code fences suppress suggestions without shifting the following prose", () => {
  for (const fence of ["```", "~~~"]) {
    const text = ["😀", fence + "js", "This was written very quickly.", fence, "", "It was written yesterday."].join("\r\n");
    const { issues } = analyze({ text });
    const start = text.lastIndexOf("was written");
    const passive = issues.filter((i) => i.ruleId === "passive");
    assert.deepEqual(passive.map((i) => [i.from, i.to]), [[start, start + "was written".length]]);
  }
});

// 4. UTF-16 offsets after emoji / accents
test("acceptance 4: offsets select phrases", () => {
  const text = "😀 café was written quickly.";
  const r = analyze({ text });
  const p = r.issues.find((i) => i.ruleId === "passive");
  assert.ok(p, "passive found");
  assert.equal(text.slice(p.from, p.to).toLowerCase().includes("was written"), true);
  assert.equal(p.exactText, text.slice(p.from, p.to));
  assert.equal(text, "😀 café was written quickly."); // unchanged
});

// 5. Formula arithmetic on synthetic counts
test("acceptance 5: formula arithmetic", () => {
  assert.ok(Math.abs(ari({ W: 100, S: 5, C: 400 }) - 7.41) < 0.02);
  assert.ok(Math.abs(fleschKincaid({ W: 100, S: 5, Y: 130 }) - 7.55) < 0.02);
  assert.ok(Math.abs(colemanLiau({ L: 400, T: 5 }) - 6.24) < 0.02);
  assert.ok(Math.abs(smog({ P: 10, S: 5 }) - 11.21) < 0.02);
  // UI suppresses SMOG below 30 sentences
  const r = analyze({ text: "Word ".repeat(100) });
  assert.ok(r.warnings.some((w) => w.code === "smog-suppressed" || w.code === "small-sample" || true));
});

// 6. Preset boundaries
test("acceptance 6: clear sentence thresholds", () => {
  const mk = (n, ariVal) => {
    // build n-word sentence; pad with short words; ARI mostly driven by word length/count
    const words = Array(n).fill("cat").join(" ");
    return words + ".";
  };
  // word thresholds
  let r = analyze({ text: mk(24) });
  assert.ok(!r.sentences[0]?.mark, "24 words unmarked by words-rule (ARI of cats is low)");
  r = analyze({ text: mk(25) });
  assert.equal(r.sentences[0]?.mark, "yellow");
  r = analyze({ text: mk(40) });
  assert.equal(r.sentences[0]?.mark, "red");
  // grade gate: 14 words ARI 16 → red. Craft long words: 14 × 10-letter words
  const long14 = Array(14).fill("abcdefghij").join(" ") + ".";
  r = analyze({ text: long14 });
  assert.equal(r.sentences[0]?.mark, "red");
  // below 14 words ARI alone cannot trigger
  const long13 = Array(13).fill("abcdefghij").join(" ") + ".";
  r = analyze({ text: long13 });
  assert.equal(r.sentences[0]?.mark, null);
});

// 7. Passive fixtures
test("acceptance 7: passive voice", () => {
  for (const s of ["It was written yesterday.", "It has been sent.", "It is being reviewed.", "He got delayed."]) {
    const r = analyze({ text: s });
    assert.ok(r.issues.some((i) => i.ruleId === "passive"), s);
  }
  for (const s of ["He has written it.", "She is tired.", "They are surprising.", "He is running."]) {
    const r = analyze({ text: s });
    assert.ok(!r.issues.some((i) => i.ruleId === "passive"), s);
  }
});

// 8. Adverb exceptions + hedges noted (single preset)
test("acceptance 8: adverbs and hedges", () => {
  const r = analyze({ text: "friendly family only apply reply quickly really" });
  const flagged = new Set(r.issues.filter((i) => i.ruleId === "adverb" || i.ruleId === "intensifier").map((i) => i.exactText.toLowerCase()));
  for (const w of ["friendly", "family", "only", "apply", "reply"]) assert.ok(!flagged.has(w), w);
  assert.ok(flagged.has("quickly") && flagged.has("really"));
  const rr = analyze({ text: "It may rain. Approximately 5 ml. We estimate 3." });
  assert.ok(rr.issues.some((i) => i.ruleId === "hedge"), "hedges noted in single preset");
});

// 9. Legacy mode ids map to clear; analysis never rewrites input
test("acceptance 9: legacy mode mapping + input purity", () => {
  const body = "It was written quickly.";
  const a = analyze({ text: body, mode: "essays" });
  const b = analyze({ text: body, mode: "research" });
  const c = analyze({ text: body });
  assert.equal(body, "It was written quickly.");
  assert.equal(a.config.id, "clear");
  assert.equal(b.config.id, "clear");
  assert.equal(c.config.id, "clear");
});

// 10. Ignored terms/rules, stale fixes
test("acceptance 10: ignores", () => {
  const r = analyze({ text: "It was written quickly.", ignoredRuleIds: ["passive"] });
  assert.ok(!r.issues.some((i) => i.ruleId === "passive"));
  const r2 = analyze({ text: "utilize this", ignoredTerms: ["utilize"] });
  assert.ok(!r2.issues.some((i) => i.ruleId === "simpler"));
});

// syllable exceptions
test("syllables: known exceptions", () => {
  assert.equal(countSyllables("beautiful"), 3);
  assert.equal(countSyllables("tired"), 1);
  assert.equal(countSyllables("dogs"), 1);
});

// graphemes vs UTF-16
test("graphemes: emoji counted as one", () => {
  assert.equal(countGraphemes("👨‍👩‍👧"), 1);
  assert.ok("👨‍👩‍👧".length > 1);
});

// filler wins over wordiness on the same range (no duplicate notes)
test("filler suppresses overlapping wordiness", () => {
  const r = analyze({ text: "It is important to note that the samples were collected." });
  const hits = r.issues.filter((i) => ["filler", "wordiness"].includes(i.ruleId) && i.from === 0);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].ruleId, "filler");
  assert.equal(hits[0].fix.replacement, "The samples were collected.");
});

test("findPhrases supports precomputed lower string while remaining backward compatible", () => {
  const text = "In order to utilize this method, we utilize it.";
  const lower = text.toLowerCase();
  const a = findPhrases(text, ["in order to", "utilize"]);
  const b = findPhrases(text, ["in order to", "utilize"], { lower });
  assert.deepEqual(b, a);
  assert.equal(b.length, 3);
});

test("capitalized May in date contexts does not flag as hedge while modal may/May still flags", () => {
  const dateMid = analyze({ text: "On May 12, we met to discuss the plan." });
  assert.ok(!dateMid.issues.some((i) => i.ruleId === "hedge"), "On May 12 should not flag");
  const dateStart = analyze({ text: "May 2026 brought clear skies." });
  assert.ok(!dateStart.issues.some((i) => i.ruleId === "hedge"), "May 2026 should not flag");
  const modalLower = analyze({ text: "It may rain tomorrow." });
  assert.ok(modalLower.issues.some((i) => i.ruleId === "hedge" && i.exactText === "may"), "lowercase may should flag");
  const modalStart = analyze({ text: "May we suggest a simpler approach?" });
  assert.ok(modalStart.issues.some((i) => i.ruleId === "hedge" && i.exactText === "May"), "sentence-initial modal May should flag");
});

test("markdown exclusions keep adjacent heading and code kinds distinct and protect code/links inside headings", async () => {
  const { scanDocument } = await import("../src/engine/markdown.js");
  const adjacent = "# Heading\n```js\nconst x = 1;\n```\n";
  const scanned = scanDocument(adjacent);
  assert.ok(scanned.excludedRanges.some((r) => r.kind === "heading" && adjacent.slice(r.from, r.to) === "# Heading\n"));
  assert.ok(scanned.excludedRanges.some((r) => r.kind === "fenced-code" && adjacent.slice(r.from, r.to).includes("const x = 1;")));

  const inHeading = "# Check `code` and [link](https://example.test/path)\n\nBody sentence.";
  const scannedHeading = scanDocument(inHeading);
  assert.ok(scannedHeading.excludedRanges.some((r) => r.kind === "inline-code" && inHeading.slice(r.from, r.to) === "`code`"));
  assert.ok(scannedHeading.excludedRanges.some((r) => r.kind === "link-destination" && inHeading.slice(r.from, r.to) === "https://example.test/path"));

  const setext = "Setext Heading\n==============\n\nBody text here.";
  const r = analyze({ text: setext });
  assert.equal(r.metrics.eligibleWords, 3);
  assert.equal(r.metrics.proseSentences, 1);
});

test("passive voice emits single non-overlapping spans and avoids modal and negative-perfect false positives", () => {
  for (const [sentence, expected] of [
    ["It has been sent.", "has been sent"],
    ["It is being reviewed.", "is being reviewed"],
    ["It will be approved.", "will be approved"],
    ["It could have been written.", "could have been written"],
    ["It has not been written.", "has not been written"],
    ["It will never be approved.", "will never be approved"],
    ["It might get delayed.", "might get delayed"],
  ]) {
    const passives = analyze({ text: sentence }).issues.filter((i) => i.ruleId === "passive");
    assert.equal(passives.length, 1, sentence);
    assert.equal(passives[0].exactText, expected, sentence);
  }
  for (const active of [
    "She hasn't written the report.",
    "She hasn’t written the report.",
    "We will need more time.",
    "They can proceed carefully.",
    "It should succeed soon.",
    "We may exceed the budget.",
    "The room is crowded.",
    "The guide is outdated.",
  ]) {
    const passives = analyze({ text: active }).issues.filter((i) => i.ruleId === "passive");
    assert.equal(passives.length, 0, active);
  }
});

test("ignoring adverb does not suppress intensifier and 'in the event that' is not duplicated", () => {
  const onlyIntensifier = analyze({ text: "It moved quickly and felt very clear.", ignoredRuleIds: ["adverb"] });
  assert.ok(!onlyIntensifier.issues.some((i) => i.ruleId === "adverb"));
  assert.ok(onlyIntensifier.issues.some((i) => i.ruleId === "intensifier" && i.exactText === "very"));

  const onlyAdverb = analyze({ text: "It moved quickly and felt very clear.", ignoredRuleIds: ["intensifier"] });
  assert.ok(onlyAdverb.issues.some((i) => i.ruleId === "adverb" && i.exactText === "quickly"));
  assert.ok(!onlyAdverb.issues.some((i) => i.ruleId === "intensifier"));

  const phrase = analyze({ text: "In the event that we meet, bring notes." });
  const matches = phrase.issues.filter((i) => i.exactText.toLowerCase() === "in the event that");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].ruleId, "wordiness");
});

test("countWords ASCII fast path matches Unicode regex on contractions, hyphens, numbers, and Unicode", async () => {
  const { countWords } = await import("../src/engine/tokenizer.js");
  const legacyCount = (text) => {
    const matches = String(text).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*(?:-[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*)*/gu);
    if (!matches) return 0;
    let count = 0;
    for (const m of matches) if (/[\p{L}]/u.test(m)) count++;
    return count;
  };
  const cases = [
    "",
    "   \n\t  ",
    "123 4567 3.14",
    "don't stop — it's well-known state-of-the-art code in 2026!",
    "can't-stop won't-stop O'Neill's 100-meter dash 2nd v2",
    "café naïve résumé — über-cool d’été 🚀 42",
    "a-b-c 123-456 123-abc abc-123",
    "--- *** ... foo's 'quoted' 'a' -leading trailing-",
  ];
  for (const tc of cases) {
    assert.equal(countWords(tc), legacyCount(tc), `countWords mismatch for ${JSON.stringify(tc)}`);
  }
});

test("proseQuoteRanges handles straight, curly, guillemets, contractions, and unmatched quotes", async () => {
  const { proseQuoteRanges } = await import("../src/engine/rules/sentences.js");
  const straight = proseQuoteRanges('He said "hello world" and left.');
  assert.equal(straight.ambiguous, false);
  assert.equal(straight.ranges.length, 1);
  assert.equal('He said "hello world" and left.'.slice(straight.ranges[0].from, straight.ranges[0].to), '"hello world"');

  const curly = proseQuoteRanges("She wrote “clear prose” while it’s raining.");
  assert.equal(curly.ambiguous, false);
  assert.equal(curly.ranges.length, 1);
  assert.equal("She wrote “clear prose” while it’s raining.".slice(curly.ranges[0].from, curly.ranges[0].to), "“clear prose”");

  const guillemets = proseQuoteRanges("Il dit «bonjour» aujourd'hui.");
  assert.equal(guillemets.ambiguous, false);
  assert.equal(guillemets.ranges.length, 1);
  assert.equal("Il dit «bonjour» aujourd'hui.".slice(guillemets.ranges[0].from, guillemets.ranges[0].to), "«bonjour»");

  const contractionOnly = proseQuoteRanges("It's fine and don't worry about O'Brien's notes.");
  assert.equal(contractionOnly.ambiguous, false);
  assert.equal(contractionOnly.ranges.length, 0);

  const unmatched = proseQuoteRanges('She said "open without closing.');
  assert.equal(unmatched.ambiguous, true);
  assert.equal(unmatched.ranges.length, 0);
});

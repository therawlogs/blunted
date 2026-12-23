// Pure engine: analyze({text, overrides, ignoredTerms})
// No DOM, storage, clipboard, filesystem, or network calls.
// Supports the Clear and Essay profiles. `mode` remains tolerant of retired
// IDs for compatibility. `subject`/`emailReply` are accepted but ignored.
import { scanDocument, rangeOverlap } from "./markdown.js";
import { tokenize, countLettersDigits } from "./tokenizer.js";
import { segmentSentences } from "./segmenter.js";
import { countSyllables } from "./syllables.js";
import { ari, fleschKincaid, colemanLiau, smog, displayGrade, shouldSuppressGrade } from "./readability.js";
import { getMode, applyOverrides, sentenceMark, ENGINE_VERSION, CONFIG_VERSION } from "./config.js";
import { makeIssue, dedupeSort, inRanges, insideRanges, preserveCase } from "./rules/helpers.js";
import { sentenceAlternatives, openingAlternative, proseQuoteRanges, structuralMarkupRanges } from "./rules/sentences.js";
import { findPassive } from "./rules/passive.js";
import { findAdverbs } from "./rules/adverbs.js";
import { WORDINESS, HEDGES, SIMPLER, matchWordiness, matchHedges, matchFillers, matchSimpler, matchTodos, findRepeated } from "./rules/wordlists.js";
import { findVoiceIssues } from "./rules/voice.js";
import { countGraphemes, codePointCountFast } from "./counting.js";

const HAS_LETTER_RE = /[\p{L}]/u;
const NON_ASCII_RE = /[^\x00-\x7f]/;
const ALNUM_RUN_RE = /[\p{L}\p{N}]+/gu;
const SCRIPT_RANGES_RE = /[\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u0600-\u06FF\u0400-\u04FF\u0370-\u03FF\u0590-\u05FF\u0E00-\u0E7F]/g;
const NON_ASCII_LATIN_RE = /[à-ÿā-žñçßøåæœ]/gi;
const COMMON_EN = new Set(["the", "a", "and", "of", "to", "in", "is", "it", "you", "that", "for", "on", "with"]);

let revisionCounter = 0;

export function analyze({ text = "", mode = "clear", overrides = {}, ignoredTerms = [], ignoredRuleIds = [], personalWords = [], subject = "", emailReply = false, textRevision = null, segmenterFallback = false, scanOptions = null, suppressLegacyCharBudget = false, voiceConfig = null } = {}) {
  const src = String(text ?? "");
  const modeCfg = applyOverrides(mode, overrides);
  const rev = textRevision ?? ++revisionCounter;

  const { excludedRanges, headingRanges, quoteRanges } = scanOptions ? scanDocument(src, scanOptions) : scanDocument(src);
  const tokens = tokenize(src, excludedRanges);
  const seg = segmentSentences(src, { forceFallback: segmenterFallback });
  let structuralQuotes, structuralMarkup;
  const structurallyQuoted = (from, to) => {
    const q = (structuralQuotes ||= proseQuoteRanges(src));
    return q.ambiguous || inRanges(q.ranges, from, to);
  };
  const structurallyMarked = (from, to) => inRanges((structuralMarkup ||= structuralMarkupRanges(src)), from, to);

  // eligible prose words vs total
  const eligibleTokens = [];
  let totalWords = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.eligible) {
      t._lower = t.text.toLowerCase();
      eligibleTokens.push(t);
      totalWords++;
    } else if (HAS_LETTER_RE.test(t.text)) {
      totalWords++;
    }
  }
  const eligibleWords = eligibleTokens.length;

  // Single linear sweep assigns tokens to sentences (both in document order).
  const ordered = seg.sentences.slice().sort((a, b) => a.from - b.from);
  const groups = ordered.map((s) => ({ s, toks: [] }));
  {
    let gi = 0;
    for (let i = 0; i < eligibleTokens.length; i++) {
      const t = eligibleTokens[i];
      while (gi < groups.length && t.from >= groups[gi].s.to) gi++;
      if (gi >= groups.length) break;
      const g = groups[gi];
      if (t.to > g.s.from && t.from < g.s.to) g.toks.push(t);
    }
  }
  const tokenByFrom = new Map();
  for (let i = 0; i < tokens.length; i++) tokenByFrom.set(tokens[i].from, tokens[i]);
  const proseSentences = [];
  const allSentInfo = [];
  let exIdx = 0;
  const exLen = excludedRanges.length;
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const s = g.s;
    while (exIdx < exLen && excludedRanges[exIdx].to <= s.from) exIdx++;
    const fullyExcluded = excludedFullyFrom(excludedRanges, exIdx, s.from, s.to);
    const wc = g.toks.length;
    const inQuote = inRanges(quoteRanges, s.from, s.to);
    allSentInfo.push({ ...s, wordCount: wc, excluded: fullyExcluded, inQuote, _toks: g.toks });
    if (!fullyExcluded && wc > 0) proseSentences.push({ ...s, wordCount: wc, inQuote, _toks: g.toks });
  }

  // Language gate: English-first. Heuristic, never claimed exact.
  const lang = detectLanguage(src, eligibleTokens);
  const englishAllowed = lang.englishLikely !== false;

  // Count-based metrics over eligible prose (compute t._chars once)
  let C = 0, Y = 0, P = 0;
  for (let i = 0; i < eligibleTokens.length; i++) {
    const t = eligibleTokens[i];
    const ch = countLettersDigits(t.text);
    t._chars = ch;
    C += ch;
    if (!t.isNumeric) {
      const sy = countSyllables(t._lower);
      Y += sy;
      if (sy >= 3) P += 1;
    }
  }
  const W = eligibleWords;
  const S = proseSentences.length;
  const L = W ? (C / W) * 100 : null;
  const T = W ? (S / W) * 100 : null;

  const rawAri = ari({ W, S, C });
  const rawFk = fleschKincaid({ W, S, Y });
  const rawCl = L != null && T != null ? colemanLiau({ L, T }) : null;
  const rawSmog = smog({ P, S });
  const suppressed = shouldSuppressGrade({ eligibleWords: W, proseSentences: S });
  const grade = rawAri == null ? null : displayGrade(rawAri);

  // sentence marks (review-level) + fast lookup Map by start offset
  const sentByFrom = new Map();
  const sentences = allSentInfo.map((s) => {
    const { _toks, ...pub } = s;
    let out;
    if (s.excluded || s.wordCount === 0) {
      out = { ...pub, mark: null, rawAri: null };
    } else {
      let cC = 0;
      for (let i = 0; i < _toks.length; i++) cC += _toks[i]._chars;
      const rAri = ari({ W: s.wordCount, S: 1, C: cC });
      const mark = englishAllowed ? sentenceMark({ wordCount: s.wordCount, rawAri: rAri, cfg: modeCfg }) : null;
      out = { ...pub, mark, rawAri: rAri };
    }
    sentByFrom.set(out.from, out);
    return out;
  });

  // ---- rules ----
  const issues = [];
  const ignoredSet = new Set((ignoredTerms || []).map((s) => String(s).toLowerCase()));
  const personalSet = new Set((personalWords || []).map((s) => String(s).toLowerCase()));
  const ignoredRules = new Set(ignoredRuleIds || []);
  const checkQuotes = modeCfg.excludeQuotes && quoteRanges.length > 0;

  const allow = (ruleId, from, to, exact) => {
    if (ignoredRules.has(ruleId)) return false;
    if (exact && ignoredSet.has(exact.toLowerCase())) return false;
    if (exact && personalSet.has(exact.toLowerCase())) return false;
    if (inRanges(excludedRanges, from, to)) return false;
    if (checkQuotes && insideRanges(quoteRanges, from, to) && modeCfg.rules[ruleId] !== "strict") return false;
    return true;
  };

  if (englishAllowed) {
    // passive
    if (modeCfg.rules.passive && !ignoredRules.has("passive")) {
      const passiveGroups = proseSentences.map((s) => ({ from: s.from, to: s.to, toks: s._toks || [] }));
      for (const r of findPassive(src, passiveGroups)) {
        if (!allow("passive", r.from, r.to)) continue;
        issues.push(makeIssue({
          ruleId: "passive", category: "passive", from: r.from, to: r.to, text: src,
          explanation: "Possible passive voice. If the actor matters, name them.",
        }));
      }
    }
    // adverbs / intensifiers
    if ((modeCfg.rules.adverb && !ignoredRules.has("adverb")) || (modeCfg.rules.intensifier && !ignoredRules.has("intensifier"))) {
      for (const r of findAdverbs(tokens, modeCfg)) {
        if (!allow(r.kind === "intensifier" ? "intensifier" : "adverb", r.from, r.to, r.word)) continue;
        issues.push(makeIssue({
          ruleId: r.kind === "intensifier" ? "intensifier" : "adverb",
          category: "adverb",
          from: r.from, to: r.to, text: src,
          explanation: r.kind === "intensifier"
            ? "Intensifier — check whether it adds useful detail."
            : "Possible adverb — check whether it adds useful detail.",
          fix: { replacement: "" },
        }));
      }
    }
    const lowerSrc = src.toLowerCase();
    // filler ranges first: a wordiness hit on the same range is a duplicate
    // note, so the more precise filler label wins.
    const fillerRanges = [];
    if (modeCfg.rules.filler) {
      for (const m of matchFillers(src, lowerSrc)) {
        if (allow("filler", m.from, m.to, m.match)) fillerRanges.push({ from: m.from, to: m.to });
      }
    }
    const overlapsFiller = (from, to) => inRanges(fillerRanges, from, to);
    // wordiness
    if (modeCfg.rules.wordiness) {
      for (const m of matchWordiness(src, lowerSrc)) {
        if (!allow("wordiness", m.from, m.to, m.match)) continue;
        if (overlapsFiller(m.from, m.to)) continue;
        const w = WORDINESS[m.entryIdx];
        issues.push(makeIssue({
          ruleId: "wordiness", category: "wordiness", from: m.from, to: m.to, text: src,
          explanation: w.to ? `Wordy — consider “${w.to}”.` : "Wordy — consider cutting.",
          alternatives: w.to ? [w.to] : [],
          fix: w.to ? { replacement: preserveCase(m.match, w.to) } : null,
        }));
      }
    }
    // hedges: kept as notes (single preset); "off" only via override
    if (modeCfg.rules.hedge === "note" || modeCfg.rules.hedge === "strict") {
      for (const m of matchHedges(src, lowerSrc)) {
        if (!allow("hedge", m.from, m.to, m.match)) continue;
        if (HEDGES[m.entryIdx] === "may" && m.match === "May" && (!sentByFrom.has(m.from) || /^\s+\d/.test(src.slice(m.to, m.to + 8)))) {
          continue;
        }
        issues.push(makeIssue({
          ruleId: "hedge", category: "hedge", severity: "review", confidence: "heuristic",
          from: m.from, to: m.to, text: src,
          explanation: "Hedge — keep if it expresses real uncertainty.",
        }));
      }
    }
    // filler openings (ranges precomputed above; emit the winning note here)
    if (modeCfg.rules.filler) {
      const combinedIgnore = [...(ignoredTerms || []), ...(personalWords || [])];
      for (const r of fillerRanges) {
        const sentence = sentByFrom.get(r.from);
        const replacement = sentence && !structurallyQuoted(sentence.from, sentence.to) && !structurallyMarked(sentence.from, sentence.to) && !inRanges(excludedRanges, sentence.from, sentence.to)
          ? openingAlternative(src.slice(sentence.from, sentence.to), r.to - sentence.from, combinedIgnore) : null;
        const removable = replacement !== null;
        issues.push(makeIssue({
          ruleId: "filler", category: "wordiness", from: r.from, to: removable ? sentence.to : r.to, text: src,
          explanation: "Filler opening — consider starting directly with the point. Keep it if the emphasis matters.",
          fix: removable ? { replacement, kind: "opening", confidence: "heuristic" } : null,
        }));
      }
    }
    // simpler words
    if (modeCfg.rules.simpler) {
      for (const m of matchSimpler(src, lowerSrc)) {
        if (!allow("simpler", m.from, m.to, m.match)) continue;
        const s = SIMPLER[m.entryIdx];
        const repl = preserveCase(m.match, s.to);
        issues.push(makeIssue({
          ruleId: "simpler", category: "simpler", from: m.from, to: m.to, text: src,
          explanation: `Simpler alternative: “${s.to}” — keep original if meaning differs.`,
          alternatives: [repl],
          fix: { replacement: repl },
        }));
      }
    }
    // repeated words (adjacent duplicates across whitespace only)
    if (modeCfg.rules.repeated) {
      for (const r of findRepeated(tokens)) {
        const prevTok = tokenByFrom.get(r.from);
        const gapStart = prevTok ? prevTok.to : r.from;
        const gap = src.slice(gapStart, r.to - r.word.length);
        if (!/^\s+$/.test(gap)) continue;
        if (/\n\s*\n/.test(src.slice(r.from, r.to))) continue;
        if (/[.,;:!?'"“”‘’()\-]/.test(gap)) continue;
        if (!allow("repeated", r.from, r.to)) continue;
        const intentional = r.word === "had" || r.word === "that";
        const keep = prevTok ? src.slice(prevTok.from, prevTok.to) : r.word;
        issues.push(makeIssue({
          ruleId: "repeated", category: "repeated", from: r.from, to: r.to, text: src,
          explanation: intentional
            ? "Repeated word — “had had” / “that that” can be intentional; review."
            : "Repeated word — possible duplicate.",
          alternatives: [keep],
          fix: { replacement: keep },
        }));
      }
    }
    // TODO scan (placeholder markers — on in the single preset)
    if (modeCfg.rules.todo && !ignoredRules.has("todo")) {
      for (const m of matchTodos(src, lowerSrc)) {
        issues.push(makeIssue({
          ruleId: "todo", category: "todo", from: m.from, to: m.to, text: src,
          explanation: "Placeholder marker — resolve before sharing.",
        }));
      }
    }
    // Author voice & opt-in formatting consistency rules
    if (voiceConfig) {
      const voiceIssues = findVoiceIssues({
        text: src,
        lowerSrc,
        voiceConfig,
        excludedRanges,
        quoteRanges,
        excludeQuotes: modeCfg.excludeQuotes,
        ignoredRuleIds,
      });
      for (const vi of voiceIssues) issues.push(vi);
    }
  }

  // sentence-length issues (review-level, one background per sentence; red wins)
  for (const s of sentences) {
    if (!s.mark || s.excluded) continue;
    if (modeCfg.excludeQuotes && s.inQuote) continue;
    const ruleId = s.mark === "red" ? "sentence-long-red" : "sentence-long-yellow";
    if (!allow(ruleId, s.from, s.to)) continue;
    const alternatives = structurallyQuoted(s.from, s.to) || structurallyMarked(s.from, s.to) ? [] : sentenceAlternatives(src.slice(s.from, s.to));
    issues.push(makeIssue({
      ruleId,
      category: "sentence", severity: "review", confidence: "deterministic",
      from: s.from, to: s.to, text: src,
      explanation: alternatives.length
        ? "This proposal replaces one clause boundary with a full stop and retains the connecting words. Compare the meaning and rhythm in context before applying."
        : "Lengthy sentence — look for a complete thought to split off. Keep conditions, qualifications and cause-and-effect relationships together.",
      alternatives,
      fix: alternatives.length ? { replacement: alternatives[0], replacements: alternatives, kind: "structural", confidence: "heuristic" } : null,
    }));
  }

  // paragraph advice (never errors) — skip frontmatter, fenced code, and thread part breaks
  const blockSkip = excludedRanges.filter((r) => r.kind === "frontmatter" || r.kind === "fenced-code" || r.kind === "part-break" || r.kind === "hr");
  let paraSrc = src;
  if (blockSkip.length) {
    const parts = [];
    let pos = 0;
    for (const r of blockSkip) {
      if (r.from > pos) parts.push(src.slice(pos, r.from));
      const end = Math.min(r.to, src.length);
      for (let i = pos < r.from ? r.from : pos; i < end; i++) {
        if (src.charCodeAt(i) === 10) parts.push("\n");
      }
      if (end > pos) pos = end;
    }
    if (pos < src.length) parts.push(src.slice(pos));
    paraSrc = parts.join("");
  }
  const paragraphs = paraSrc.split(/\r?\n[ \t]*\r?\n/).map((p) => p.trim()).filter(Boolean);
  let longParas = 0;
  if (modeCfg.paragraphWords) {
    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i];
      let wc = 0;
      if (!NON_ASCII_RE.test(p)) {
        let inWord = false;
        for (let j = 0; j < p.length; j++) {
          const c = p.charCodeAt(j);
          const isAlnum = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
          if (isAlnum) {
            if (!inWord) {
              wc++;
              inWord = true;
              if (wc > modeCfg.paragraphWords) break;
            }
          } else {
            inWord = false;
          }
        }
      } else {
        const m = p.match(ALNUM_RUN_RE);
        wc = m ? m.length : 0;
      }
      if (wc > modeCfg.paragraphWords) longParas++;
    }
  }
  if (modeCfg.paragraphWords && longParas > 0) {
    issues.push(makeIssue({
      ruleId: "paragraph-long", category: "paragraph", severity: "info", confidence: "deterministic",
      from: 0, to: 0, text: src,
      explanation: `${longParas} paragraph${longParas > 1 ? "s" : ""} over ${modeCfg.paragraphWords} words — advice, not an error.`,
    }));
  }

  // character count metric (platform limits handled by platform.js)
  const charCount = countGraphemes(src);

  const warnings = [];
  if (segmenterFallback || seg.usedFallback) warnings.push({ code: "segmenter-fallback", message: "Using fallback sentence segmenter (Intl.Segmenter unavailable)." });
  if (!englishAllowed) warnings.push({ code: "non-english", message: "Non-English input detected — English scores and word rules suppressed." });
  if (suppressed) warnings.push({ code: "small-sample", message: "Too little text for a steady estimate." });
  if (rawSmog != null && S < 30) warnings.push({ code: "smog-suppressed", message: "SMOG suppressed below 30 sentences (conservative product choice)." });

  const email = null;
  void subject; void emailReply; void mode;

  // reading time estimate
  const wpm = modeCfg.readingWpm || 200;
  const minutes = W / wpm;
  const readingTime = minutes < 1 ? "<1 min" : `${Math.max(1, Math.round(minutes))} min`;

  const final = dedupeSort(issues.filter((i) => !(i.from === 0 && i.to === 0) || i.ruleId === "paragraph-long"));

  return {
    metrics: {
      totalWords, eligibleWords: W, proseSentences: S,
      rawAri, rawFk, rawCl, rawSmog,
      grade: suppressed ? null : grade,
      gradeSuppressed: suppressed,
      provisionalGrade: grade,
      readingTime, charCount,
      language: lang,
    },
    sentences,
    issues: final,
    excludedRanges, headingRanges, quoteRanges,
    paragraphs: paragraphs.length,
    warnings,
    email,
    engineVersion: ENGINE_VERSION,
    configVersion: CONFIG_VERSION,
    config: modeCfg,
    textRevision: rev,
  };
}

function excludedFullyFrom(ranges, startIdx, from, to) {
  if (from >= to) return true;
  let covered = from;
  for (let i = startIdx; i < ranges.length; i++) {
    const r = ranges[i];
    if (r.to <= covered) continue;
    if (r.from > covered) return false;
    covered = Math.max(covered, r.to);
    if (covered >= to) return true;
  }
  return covered >= to;
}

// Very small heuristic language gate. Never claimed exact.
// Suppresses English rules only for clearly non-English input.
function detectLanguage(src, eligibleTokens) {
  if (!src.trim()) return { code: "unknown", englishLikely: true };
  if (!NON_ASCII_RE.test(src)) return { code: "en", englishLikely: true };
  SCRIPT_RANGES_RE.lastIndex = 0;
  const scriptHits = (src.match(SCRIPT_RANGES_RE) || []).length;
  const totalChars = codePointCountFast(src) || 1;
  if (scriptHits / totalChars > 0.3) {
    return { code: "non-en", englishLikely: false, detail: "non-Latin script majority" };
  }
  NON_ASCII_LATIN_RE.lastIndex = 0;
  const nonAsciiLatin = (src.match(NON_ASCII_LATIN_RE) || []).length;
  if (eligibleTokens.length >= 20 && nonAsciiLatin > eligibleTokens.length * 0.2) {
    let hits = 0;
    for (let i = 0; i < eligibleTokens.length; i++) {
      if (COMMON_EN.has(eligibleTokens[i].text.toLowerCase())) { hits++; break; }
    }
    if (hits === 0) {
      return { code: "non-en?", englishLikely: false, detail: "non-English Latin diacritics without English function words" };
    }
  }
  return { code: "en", englishLikely: true };
}

export { detectLanguage };

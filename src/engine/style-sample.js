// Upgraded offline writing-sample analyzer using real scanDocument, tokenize,
// segmentSentences, ari, and articleBlocks. Zero AI, 100% deterministic.
import { scanDocument } from "./markdown.js";
import { tokenize, countLettersDigits } from "./tokenizer.js";
import { segmentSentences } from "./segmenter.js";
import { ari, displayGrade } from "./readability.js";
import { articleBlocks } from "../writer/article.js";

const STOPWORDS = new Set((
  "the and that have with this from they will would there their what about which when make like time just know take people into year your good some could them other than then look only come its over think also back after used work first well even want because these give most very really more been were was are has had but not for you can one all out get use"
).split(/\s+/));

function quantile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function analyzeStyleSamples(samples, currentConfig = null) {
  const texts = (Array.isArray(samples) ? samples : [samples])
    .map((s) => String(s || ""))
    .filter((s) => s.trim().length > 0);
  if (!texts.length) {
    return { sampleCount: 0, sentenceCount: 0, wordCount: 0, suggestions: [] };
  }

  const sentLengths = [];
  const paraLengths = [];
  const grades = [];
  const wordCounts = new Map();
  let curlyQuotes = 0, straightQuotes = 0;
  let closedEmDash = 0, spacedEmDash = 0;
  let dashBullets = 0, starBullets = 0;
  let totalWords = 0;

  for (const text of texts) {
    const { excludedRanges } = scanDocument(text);
    const tokens = tokenize(text, excludedRanges).filter((t) => t.eligible);
    totalWords += tokens.length;
    for (const t of tokens) {
      const w = t.text.toLowerCase();
      if (w.length >= 4 && /^[a-z]+(?:['’][a-z]+)?$/i.test(w) && !STOPWORDS.has(w)) {
        wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
      }
    }

    const seg = segmentSentences(text);
    let ti = 0;
    for (const s of seg.sentences) {
      while (ti < tokens.length && tokens[ti].to <= s.from) ti++;
      let count = 0, chars = 0;
      let k = ti;
      while (k < tokens.length && tokens[k].from < s.to) {
        if (tokens[k].to <= s.to) {
          count++;
          chars += countLettersDigits(tokens[k].text);
        }
        k++;
      }
      if (count >= 3) {
        sentLengths.push(count);
        if (count >= 10) {
          const g = ari({ W: count, S: 1, C: chars });
          if (g != null && Number.isFinite(g)) grades.push(g);
        }
      }
    }

    const blocks = articleBlocks(text);
    for (const b of blocks) {
      if (b.type === "paragraph") {
        const wc = (b.text.match(/[\p{L}\p{N}]+/gu) || []).length;
        if (wc >= 5) paraLengths.push(wc);
      }
      if (b.type === "list") {
        const line = text.slice(b.from, b.to).trimStart();
        if (line.startsWith("- ")) dashBullets++;
        else if (line.startsWith("* ")) starBullets++;
      }
    }

    curlyQuotes += (text.match(/“[^”\n]+”/g) || []).length;
    straightQuotes += (text.match(/"[^"\n]+"/g) || []).length;
    closedEmDash += (text.match(/\S—\S/g) || []).length;
    spacedEmDash += (text.match(/[ \t]+—[ \t]+/g) || []).length;
  }

  sentLengths.sort((a, b) => a - b);
  paraLengths.sort((a, b) => a - b);
  grades.sort((a, b) => a - b);

  const suggestions = [];
  const candidates = [...wordCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([w]) => w);

  if (candidates.length) {
    suggestions.push({
      id: "voice-words",
      kind: "voiceWords",
      label: `Add ${candidates.length} repeated sample word${candidates.length === 1 ? "" : "s"} to Voice words`,
      detail: candidates.join(", "),
      value: candidates,
    });
  }

  if (sentLengths.length >= 5) {
    const median = Math.round(quantile(sentLengths, 0.5));
    const p85 = Math.max(10, Math.min(80, Math.round(quantile(sentLengths, 0.85))));
    const p95 = Math.max(p85 + 5, Math.min(120, Math.round(quantile(sentLengths, 0.95))));
    suggestions.push({
      id: "sentence-thresholds",
      kind: "styleTargets",
      label: `Set sentence thresholds near sample rhythm (${p85} / ${p95} words)`,
      detail: `Median sentence: ${median} words across ${sentLengths.length} sentences.`,
      value: { yellowWords: p85, redWords: p95 },
    });
  }

  if (grades.length >= 5) {
    const gMed = Math.max(4, Math.min(20, Math.round(quantile(grades, 0.5))));
    suggestions.push({
      id: "target-grade",
      kind: "styleTargets",
      label: `Set target grade near ${displayGrade(gMed)}`,
      detail: `Computed from ${grades.length} prose sentences (ARI).`,
      value: { targetGrade: gMed },
    });
  }

  if (paraLengths.length >= 4) {
    const p85Para = Math.max(40, Math.min(300, Math.round(quantile(paraLengths, 0.85) / 10) * 10));
    suggestions.push({
      id: "paragraph-words",
      kind: "styleTargets",
      label: `Set paragraph length guide to ${p85Para} words`,
      detail: `Based on ${paraLengths.length} paragraphs in the sample.`,
      value: { paragraphWords: p85Para },
    });
  }

  // Formatting consistency suggestions (require >= 80% consistency and N >= 5)
  const qTotal = curlyQuotes + straightQuotes;
  if (qTotal >= 5 && Math.max(curlyQuotes, straightQuotes) / qTotal >= 0.8) {
    const pref = curlyQuotes >= straightQuotes ? "curly" : "straight";
    suggestions.push({
      id: "quote-style",
      kind: "formatting",
      label: `Use ${pref} quotation marks`,
      detail: `${Math.max(curlyQuotes, straightQuotes)} of ${qTotal} quoted spans in sample.`,
      value: { quoteStyle: pref },
    });
  }
  const dTotal = closedEmDash + spacedEmDash;
  if (dTotal >= 5 && Math.max(closedEmDash, spacedEmDash) / dTotal >= 0.8) {
    const pref = closedEmDash >= spacedEmDash ? "closed" : "spaced";
    suggestions.push({
      id: "em-dash-spacing",
      kind: "formatting",
      label: `Use ${pref} em-dash spacing`,
      detail: `${Math.max(closedEmDash, spacedEmDash)} of ${dTotal} em-dashes in sample.`,
      value: { emDashSpacing: pref },
    });
  }
  const bTotal = dashBullets + starBullets;
  if (bTotal >= 5 && Math.max(dashBullets, starBullets) / bTotal >= 0.8) {
    const pref = dashBullets >= starBullets ? "-" : "*";
    suggestions.push({
      id: "list-marker",
      kind: "formatting",
      label: `Use “${pref}” for bullet lists`,
      detail: `${Math.max(dashBullets, starBullets)} of ${bTotal} bullet items in sample.`,
      value: { listMarker: pref },
    });
  }

  void currentConfig;
  return {
    sampleCount: texts.length,
    sentenceCount: sentLengths.length,
    wordCount: totalWords,
    candidateWords: candidates,
    medianSentenceWords: sentLengths.length ? Math.round(quantile(sentLengths, 0.5)) : null,
    suggestions,
  };
}

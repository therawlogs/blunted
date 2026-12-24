// Pure Author Voice & Formatting consistency rules (Clarity pass step).
// Never mutates text while typing; emits standard previewable makeIssue findings.
import { makeIssue, findPhrases, inRanges, insideRanges, preserveCase } from "./helpers.js";

const STRAIGHT_Q_RE = /"([^"\n]+)"/g;
const CURLY_Q_RE = /“([^”\n]+)”/g;
const CLOSED_ED_RE = /[ \t]+—[ \t]+/g;
const SPACED_ED_RE = /(?<=\S)—(?=\S)/g;
const DASH_LIST_RE = /^([ \t]{0,4})-([ \t]+)(?=\S)/gm;
const STAR_LIST_RE = /^([ \t]{0,4})\*([ \t]+)(?=\S)/gm;
const OXFORD_RE = /\b([A-Za-z][A-Za-z'’-]*,[ \t]+[A-Za-z][A-Za-z'’-]*)[ \t]+(and|or)[ \t]+([A-Za-z][A-Za-z'’-]*)\b/g;

export function findVoiceIssues({ text = "", lowerSrc = null, voiceConfig = null, excludedRanges = [], quoteRanges = [], excludeQuotes = true, ignoredRuleIds = [] } = {}) {
  if (!voiceConfig || typeof voiceConfig !== "object") return [];
  const src = String(text ?? "");
  const lower = lowerSrc !== null ? lowerSrc : src.toLowerCase();
  const ignored = new Set(ignoredRuleIds || []);
  const checkQuotes = excludeQuotes && quoteRanges.length > 0;
  const out = [];

  const allow = (ruleId, from, to) => {
    if (ignored.has(ruleId)) return false;
    if (inRanges(excludedRanges, from, to)) return false;
    if (checkQuotes && insideRanges(quoteRanges, from, to)) return false;
    return true;
  };

  // 1. Author/brand avoid words
  const avoidWords = Array.isArray(voiceConfig.avoidWords) ? voiceConfig.avoidWords : [];
  if (!ignored.has("voice:avoid-word")) {
    for (const aw of avoidWords) {
      if (!aw || !aw.term) continue;
      const term = String(aw.term);
      for (const m of findPhrases(src, [term], { lower })) {
        if (aw.caseSensitive && m.match !== term) continue;
        if (!allow("voice:avoid-word", m.from, m.to)) continue;
        const alts = Array.isArray(aw.alternatives) ? aw.alternatives.filter(Boolean) : [];
        const fixRepl = alts.length ? preserveCase(m.match, alts[0]) : null;
        out.push(makeIssue({
          ruleId: "voice:avoid-word",
          category: "voice",
          severity: "review",
          confidence: "deterministic",
          from: m.from,
          to: m.to,
          text: src,
          explanation: aw.reason
            ? `Avoid “${m.match}” — ${aw.reason}`
            : `In your avoid list${alts.length ? ` — consider “${alts[0]}”.` : "."}`,
          alternatives: alts.map((a) => preserveCase(m.match, a)),
          fix: fixRepl ? { replacement: fixRepl, replacements: alts.map((a) => preserveCase(m.match, a)) } : null,
        }));
      }
    }
  }

  // 2. Custom house-style replacements
  const repls = Array.isArray(voiceConfig.customReplacements) ? voiceConfig.customReplacements : [];
  if (!ignored.has("voice:custom-replacement")) {
    for (const cr of repls) {
      if (!cr || !cr.from || typeof cr.to !== "string") continue;
      for (const m of findPhrases(src, [cr.from], { lower })) {
        if (!allow("voice:custom-replacement", m.from, m.to)) continue;
        const replacement = cr.preserveCase === false ? cr.to : preserveCase(m.match, cr.to);
        if (replacement === m.match) continue;
        out.push(makeIssue({
          ruleId: "voice:custom-replacement",
          category: "voice",
          severity: "review",
          confidence: "deterministic",
          from: m.from,
          to: m.to,
          text: src,
          explanation: cr.reason ? `House style: “${replacement}” — ${cr.reason}` : `House style prefers “${replacement}” over “${m.match}”.`,
          alternatives: [replacement],
          fix: { replacement },
        }));
      }
    }
  }

  // 3. Opt-in formatting consistency checks
  const fmt = voiceConfig.formatting || {};

  // Quote style (straight vs curly)
  if (fmt.quoteStyle === "curly" && !ignored.has("format:quote-style") && src.indexOf('"') !== -1) {
    STRAIGHT_Q_RE.lastIndex = 0;
    let m;
    while ((m = STRAIGHT_Q_RE.exec(src)) !== null) {
      if (!allow("format:quote-style", m.index, m.index + m[0].length)) continue;
      out.push(makeIssue({
        ruleId: "format:quote-style", category: "voice", severity: "info", confidence: "deterministic",
        from: m.index, to: m.index + m[0].length, text: src,
        explanation: "Profile prefers curly quotation marks.",
        fix: { replacement: `“${m[1]}”` },
      }));
    }
  } else if (fmt.quoteStyle === "straight" && !ignored.has("format:quote-style") && src.indexOf("“") !== -1) {
    CURLY_Q_RE.lastIndex = 0;
    let m;
    while ((m = CURLY_Q_RE.exec(src)) !== null) {
      if (!allow("format:quote-style", m.index, m.index + m[0].length)) continue;
      out.push(makeIssue({
        ruleId: "format:quote-style", category: "voice", severity: "info", confidence: "deterministic",
        from: m.index, to: m.index + m[0].length, text: src,
        explanation: "Profile prefers straight quotation marks.",
        fix: { replacement: `"${m[1]}"` },
      }));
    }
  }

  // Em-dash spacing (closed vs spaced)
  if (!ignored.has("format:em-dash-spacing") && src.indexOf("—") !== -1) {
    if (fmt.emDashSpacing === "closed") {
      CLOSED_ED_RE.lastIndex = 0;
      let m;
      while ((m = CLOSED_ED_RE.exec(src)) !== null) {
        if (!allow("format:em-dash-spacing", m.index, m.index + m[0].length)) continue;
        out.push(makeIssue({
          ruleId: "format:em-dash-spacing", category: "voice", severity: "info", confidence: "deterministic",
          from: m.index, to: m.index + m[0].length, text: src,
          explanation: "Profile prefers closed em-dashes (no surrounding spaces).",
          fix: { replacement: "—" },
        }));
      }
    } else if (fmt.emDashSpacing === "spaced") {
      SPACED_ED_RE.lastIndex = 0;
      let m;
      while ((m = SPACED_ED_RE.exec(src)) !== null) {
        if (!allow("format:em-dash-spacing", m.index, m.index + 1)) continue;
        out.push(makeIssue({
          ruleId: "format:em-dash-spacing", category: "voice", severity: "info", confidence: "deterministic",
          from: m.index, to: m.index + 1, text: src,
          explanation: "Profile prefers spaced em-dashes.",
          fix: { replacement: " — " },
        }));
      }
    }
  }

  // Unordered list marker consistency (- vs *)
  if ((fmt.listMarker === "-" || fmt.listMarker === "*") && !ignored.has("format:list-marker")) {
    const other = fmt.listMarker === "-" ? "*" : "-";
    if (src.indexOf(other) !== -1) {
      const re = fmt.listMarker === "-" ? STAR_LIST_RE : DASH_LIST_RE;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src)) !== null) {
        if (!allow("format:list-marker", m.index, m.index + m[0].length)) continue;
        out.push(makeIssue({
          ruleId: "format:list-marker", category: "voice", severity: "info", confidence: "deterministic",
          from: m.index, to: m.index + m[0].length, text: src,
          explanation: `Profile prefers “${fmt.listMarker}” for bullet lists.`,
          fix: { replacement: `${m[1]}${fmt.listMarker}${m[2]}` },
        }));
      }
    }
  }

  // Oxford comma (serial comma before "and"/"or" in 3+ item lists)
  if (fmt.oxfordComma === "require" && !ignored.has("format:oxford-comma") && src.indexOf(",") !== -1 && (lower.indexOf(" and ") !== -1 || lower.indexOf(" or ") !== -1)) {
    OXFORD_RE.lastIndex = 0;
    let m;
    while ((m = OXFORD_RE.exec(src)) !== null) {
      const from = m.index + m[1].length;
      const to = m.index + m[0].length;
      if (!allow("format:oxford-comma", from, to)) continue;
      out.push(makeIssue({
        ruleId: "format:oxford-comma", category: "voice", severity: "info", confidence: "heuristic",
        from, to, text: src,
        explanation: `Missing Oxford comma before “${m[2]}” in series.`,
        fix: { replacement: `, ${m[2]} ${m[3]}` },
      }));
    }
  }

  return out;
}

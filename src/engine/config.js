// Built-in writing profiles. Unknown and retired profile ids remain compatible
// by falling back to Clear; the historic Essays id maps to Essay.
export const ENGINE_VERSION = "0.1.3";
export const CONFIG_VERSION = 2;
export const CONFIG_SCHEMA_VERSION = 2;

export const MODES = {
  clear: {
    id: "clear", label: "Clear",
    targetGrade: 8,
    yellowWords: 25, redWords: 40, yellowGrade: 12, redGrade: 16,
    minGradeWords: 14, paragraphWords: 120,
    rules: { passive: true, adverb: true, intensifier: true, wordiness: true, hedge: "note", filler: true, simpler: true, repeated: true, todo: true },
    excludeQuotes: true, readingWpm: 200,
    schemaVersion: CONFIG_SCHEMA_VERSION,
  },
  essay: {
    id: "essay", label: "Essay",
    targetGrade: 12,
    yellowWords: 35, redWords: 55, yellowGrade: 14, redGrade: 18,
    minGradeWords: 14, paragraphWords: 180,
    rules: { passive: true, adverb: true, intensifier: true, wordiness: true, hedge: "note", filler: true, simpler: true, repeated: true, todo: true },
    excludeQuotes: true, readingWpm: 200,
    schemaVersion: CONFIG_SCHEMA_VERSION,
  },
};

const LEGACY_IDS = new Set(["essays", "social", "message", "email", "research", "clear", "default"]);

export function getMode(id) {
  if (id && MODES[id]) return MODES[id];
  if (id && id === "essays") return MODES.essay;
  if (id && LEGACY_IDS.has(id)) return MODES.clear;
  return MODES.clear;
}

export function validateConfig(cfg) {
  const errors = [];
  for (const k of ["yellowWords", "redWords", "yellowGrade", "redGrade", "minGradeWords"]) {
    if (!Number.isFinite(cfg[k])) errors.push(`${k} must be finite`);
  }
  if (cfg.redWords < cfg.yellowWords) errors.push("redWords must be >= yellowWords");
  if (cfg.redGrade < cfg.yellowGrade) errors.push("redGrade must be >= yellowGrade");
  if (cfg.paragraphWords != null && cfg.paragraphWords !== 0 && (!Number.isFinite(cfg.paragraphWords) || cfg.paragraphWords < 1 || cfg.paragraphWords > 500)) {
    errors.push("paragraphWords 1–500");
  }
  if (cfg.readingWpm != null && (cfg.readingWpm < 100 || cfg.readingWpm > 400)) errors.push("readingWpm 100–400");
  return errors;
}

export function applyOverrides(modeId, overrides = {}) {
  const base = { ...getMode(modeId), rules: { ...getMode(modeId).rules } };
  const ruleKeys = new Set(Object.keys(base.rules));
  const top = {};
  const flatRules = {};
  for (const [k, v] of Object.entries(overrides || {})) {
    if (k === "rules" || v === undefined) continue;
    if (ruleKeys.has(k)) flatRules[k] = v;
    else top[k] = v;
  }
  const nested = (overrides && overrides.rules) || {};
  const next = { ...base, ...top, rules: { ...base.rules, ...flatRules, ...nested } };
  const errors = validateConfig(next);
  if (errors.length) throw new Error("Invalid config: " + errors.join("; "));
  
  const NON_PRESET_KEYS = new Set(["readingWpm", "excludeQuotes"]);
  const ruleDiff = Object.keys(next.rules).some((k) => next.rules[k] !== base.rules[k]);
  const topDiff = Object.keys(top).some((k) => !NON_PRESET_KEYS.has(k) && top[k] !== base[k]);
  next.customized = ruleDiff || topDiff;

  // normalize any legacy stored id to the single preset
  next.id = modeId === "essay" ? "essay" : "clear";
  return next;
}

// Sentence highlight algorithm per §8.
// Red if words>=redWords OR (words>=minGrade AND ari>=redGrade).
// Else yellow if words>=yellowWords OR (words>=minGrade AND ari>=yellowGrade).
export function sentenceMark({ wordCount, rawAri, cfg }) {
  if (wordCount >= cfg.redWords) return "red";
  if (wordCount >= cfg.minGradeWords && rawAri != null && rawAri >= cfg.redGrade) return "red";
  if (wordCount >= cfg.yellowWords) return "yellow";
  if (wordCount >= cfg.minGradeWords && rawAri != null && rawAri >= cfg.yellowGrade) return "yellow";
  return null;
}

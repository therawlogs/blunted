// Consolidated Platform Target, Frontmatter, IR, Rules & Evaluator — pure, zero DOM/IO.
import { measureText, computeFold } from "./counting.js";
import { scanDocument, isExcluded } from "./markdown.js";
import { countWords } from "./tokenizer.js";
import { makeIssue, dedupeSort } from "./rules/helpers.js";

export const TARGET_ID_RE = /^(general|[a-z0-9-]+:[a-z0-9-]+)$/;
export const MAX_TARGET_ID_LEN = 64;

const BASE_CAPS = { title: true, headings: true, richMarkdown: true, tables: true, rawHtml: true, codeBlocks: true, footnotes: true, mediaAttachments: true, maxMediaPerPart: 0, altTextMax: 0, socialEntities: { mentions: false, hashtags: false, cashtags: false } };
const PLAIN_CAPS = { title: false, headings: false, richMarkdown: false, tables: false, rawHtml: false, codeBlocks: false, footnotes: false, mediaAttachments: true, maxMediaPerPart: 4, altTextMax: 1000, socialEntities: { mentions: true, hashtags: true, cashtags: true } };
const X_TIERS = {
  standard: { max: 280, fold: null },
  premium: { max: 25000, fold: { maxWeighted: 280, maxVisualLines: 5, charsPerLine: 65 } },
};
const GHOST_BASE_META = [
  { key: "title", label: "Title", type: "string", maxLength: 255, required: true, source: "title" },
  { key: "slug", label: "Slug", type: "slug", maxLength: 191, required: false },
  { key: "excerpt", label: "Excerpt", type: "text", maxLength: 300, required: false },
  { key: "visibility", label: "Visibility", type: "select", options: ["public", "members", "paid"], defaultValue: "public", required: false },
  { key: "featureImage", label: "Feature image URL", type: "url", maxLength: 1000, required: false },
  { key: "featureImageAlt", label: "Feature image alt text", type: "string", maxLength: 125, required: false },
  { key: "canonicalUrl", label: "Canonical URL", type: "url", maxLength: 1000, required: false },
  { key: "metaTitle", label: "SEO meta title", type: "string", maxLength: 60, required: false },
  { key: "metaDescription", label: "SEO meta description", type: "text", maxLength: 156, required: false },
];
const GHOST_POST_META = [
  ...GHOST_BASE_META.slice(0, 3),
  { key: "tags", label: "Tags (comma-separated)", type: "tags", maxItems: 10, required: false },
  GHOST_BASE_META[3],
  GHOST_BASE_META[4],
  GHOST_BASE_META[5],
  { key: "featureImageCaption", label: "Feature image caption", type: "string", maxLength: 500, required: false },
  ...GHOST_BASE_META.slice(6),
];
const GHOST_BASE_RULES = { headlineMissing: "review", titleLimit: "limit", slugInvalid: "limit", excerptLimit: "limit", metaTitleLimit: "info", metaDescriptionLimit: "info", missingAltText: "review", altTextLimit: "limit", prepublishTodo: "review" };

function defineTarget({ id, platformId, name, family, surface, counting = {}, multipart = {}, capabilities = {}, metadataFields = [], lintRules = {}, clarityDefaults = null, exportDefaults = {} }) {
  return {
    schemaVersion: 1, id, platformId, name, shortLabel: name, family, surface,
    counting: { strategy: "graphemes", max: 0, tiers: null, urlWeight: 0, excludeMediaSyntax: false, includeNumberingInBudget: false, ...counting },
    fold: null,
    multipart: { enabled: false, separator: "---", maxParts: 1, allowEmptyParts: false, defaultNumbering: "none", numberingTemplates: { none: "" }, ...multipart },
    capabilities: { ...BASE_CAPS, ...capabilities, socialEntities: { ...BASE_CAPS.socialEntities, ...(capabilities.socialEntities || {}) } },
    metadataFields, lintRules, clarityDefaults,
    exportDefaults: { copyFormat: "markdown", headline: true, frontmatter: false, ...exportDefaults },
  };
}

export const PLATFORMS = {
  general: defineTarget({ id: "general", platformId: "general", name: "General", family: "article", surface: "markdown", multipart: { allowEmptyParts: true } }),
  "x:post": defineTarget({
    id: "x:post", platformId: "x", name: "X Post", family: "microblog", surface: "plain-text",
    counting: { strategy: "x-weighted", max: 280, tiers: X_TIERS, urlWeight: 23, excludeMediaSyntax: true },
    capabilities: PLAIN_CAPS,
    lintRules: { charLimit: "limit", foldCutoff: "info", hashtagCount: { severity: "info", max: 2 }, linkPlacement: { severity: "info", warnInFirstPart: false }, mediaCount: "limit", missingAltText: "review", altTextLimit: "limit", rawMarkdown: "info", prepublishTodo: "review" },
    clarityDefaults: { paragraphWords: 60, yellowWords: 20, redWords: 32 },
    exportDefaults: { copyFormat: "plain-text", headline: false, frontmatter: false },
  }),
  "x:thread": defineTarget({
    id: "x:thread", platformId: "x", name: "X Thread", family: "microblog", surface: "plain-text",
    counting: { strategy: "x-weighted", max: 280, tiers: X_TIERS, urlWeight: 23, excludeMediaSyntax: true, includeNumberingInBudget: true },
    multipart: { enabled: true, maxParts: 25, numberingTemplates: { none: "", "suffix-slash": " {n}/{total}", "prefix-slash": "{n}/{total} ", "prefix-dot": "{n}. ", "thread-emoji": " 🧵" } },
    capabilities: PLAIN_CAPS,
    lintRules: { charLimit: "limit", partEmpty: "review", setextAmbiguity: "review", threadMaxParts: "limit", threadPacing: "info", threadOrphanNumber: "review", hashtagCount: { severity: "info", max: 2 }, linkPlacement: { severity: "info", warnInFirstPart: true }, mediaCount: "limit", missingAltText: "review", altTextLimit: "limit", rawMarkdown: "info", prepublishTodo: "review" },
    clarityDefaults: { paragraphWords: 60, yellowWords: 20, redWords: 32 },
    exportDefaults: { copyFormat: "plain-text-parts", headline: false, frontmatter: false },
  }),
  "x:article": defineTarget({
    id: "x:article", platformId: "x", name: "X Article", family: "article", surface: "rich-markdown",
    counting: { max: 100000 },
    capabilities: { tables: false, rawHtml: false, footnotes: false, altTextMax: 1000, socialEntities: { mentions: true, hashtags: false, cashtags: false } },
    metadataFields: [
      { key: "title", label: "Title", type: "string", maxLength: 200, required: true, source: "title" },
      { key: "featureImage", label: "Cover image URL or path", type: "url", maxLength: 500, required: false },
      { key: "featureImageAlt", label: "Cover image alt text", type: "string", maxLength: 1000, required: false },
    ],
    lintRules: { charLimit: "limit", headlineMissing: "review", titleLimit: "limit", missingAltText: "review", altTextLimit: "limit", prepublishTodo: "review" },
  }),
  "ghost:post": defineTarget({
    id: "ghost:post", platformId: "ghost", name: "Ghost Post", family: "blog", surface: "markdown",
    capabilities: { altTextMax: 125 }, metadataFields: GHOST_POST_META,
    lintRules: { ...GHOST_BASE_RULES, hashtagCount: { severity: "info", max: 10 } },
    exportDefaults: { copyFormat: "html", headline: true, frontmatter: true },
  }),
  "ghost:page": defineTarget({
    id: "ghost:page", platformId: "ghost", name: "Ghost Page", family: "blog", surface: "markdown",
    capabilities: { altTextMax: 125 }, metadataFields: GHOST_BASE_META,
    lintRules: GHOST_BASE_RULES,
    exportDefaults: { copyFormat: "html", headline: true, frontmatter: true },
  }),
};

export function getPlatformTarget(id) {
  return id && Object.hasOwn(PLATFORMS, id) ? PLATFORMS[id] : PLATFORMS.general;
}

export function listPlatformTargets() {
  return Object.values(PLATFORMS);
}

export function resolveTierSpec(target, tier = "standard") {
  const counting = target.counting || PLATFORMS.general.counting;
  if (counting.tiers && tier && Object.hasOwn(counting.tiers, tier)) {
    return { tier, max: counting.tiers[tier].max ?? counting.max ?? 0, fold: counting.tiers[tier].fold ?? target.fold ?? null };
  }
  return { tier: "standard", max: counting.max ?? 0, fold: target.fold ?? null };
}

export function getPlatformScanOptions(target) {
  if (!target || target.id === "general") return {};
  const mp = target.multipart || {}, caps = target.capabilities || {}, social = caps.socialEntities || {};
  return {
    partSeparator: mp.enabled ? (mp.separator || "---") : null,
    disableSetext: Boolean(mp.enabled && !caps.headings),
    excludeSocialEntities: Boolean(social.mentions || social.hashtags || social.cashtags),
  };
}

export function formatNumberingToken(formatOptions, index, total, target) {
  const mp = (target && target.multipart) || {};
  if (!mp.enabled || total <= 1) return "";
  const mode = (formatOptions && formatOptions.threadNumbering) || mp.defaultNumbering || "none";
  if (mode === "none" || (index === 0 && formatOptions && formatOptions.includeNumberOnFirst === false)) return "";
  const tpl = mode === "custom"
    ? String((formatOptions && formatOptions.customNumberingTemplate) || "{n}/{total}")
    : String((mp.numberingTemplates && mp.numberingTemplates[mode]) || "");
  return tpl.replaceAll("{n}", String(index + 1)).replaceAll("{total}", String(total));
}

export function slugifyTitle(title) {
  return String(title || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

// ---- Flat YAML frontmatter parser & serializer (zero eval, blocks unsafe keys) ----

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

function parseScalar(raw) {
  const s = raw.trim();
  if (!s) return "";
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1);
    return s[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
  }
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith("[") && s.endsWith("]")) {
    const body = s.slice(1, -1).trim();
    return body ? body.split(",").map((item) => String(parseScalar(item) ?? "")).filter(Boolean) : [];
  }
  return s;
}

export function parseFrontmatter(text) {
  const src = String(text ?? "");
  if (!src.startsWith("---\n") && !src.startsWith("---\r\n")) return null;
  const m = FRONTMATTER_RE.exec(src);
  if (!m) return null;
  const data = Object.create(null);
  let currentListKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const listItem = line.match(/^[ \t]+-[ \t]+(.*)$/);
    if (listItem && currentListKey) {
      data[currentListKey].push(String(parseScalar(listItem[1]) ?? ""));
      continue;
    }
    const kv = line.match(/^([a-zA-Z0-9_-]+)[ \t]*:[ \t]*(.*)$/);
    if (!kv || UNSAFE_KEYS.has(kv[1])) { currentListKey = null; continue; }
    if (!kv[2].trim()) { data[kv[1]] = []; currentListKey = kv[1]; }
    else { data[kv[1]] = parseScalar(kv[2]); currentListKey = null; }
  }
  return { data: { ...data }, from: 0, to: m[0].length, raw: m[0] };
}

function escapeYamlString(value) {
  const s = String(value ?? "").replace(/\r?\n/g, " ");
  if (!s) return '""';
  return /[:#\[\]{}&*!|>'"%@`]|^\s|\s$|^(?:true|false|null|~|-?\d)/.test(s)
    ? '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"'
    : s;
}

export function serializeFrontmatter(metadata = {}, fieldOrder = null) {
  const entries = [];
  for (const key of (Array.isArray(fieldOrder) ? fieldOrder : Object.keys(metadata))) {
    if (UNSAFE_KEYS.has(key) || !/^[a-zA-Z0-9_-]+$/.test(key) || !Object.hasOwn(metadata, key)) continue;
    const val = metadata[key];
    if (val === undefined || val === null || val === "") continue;
    if (Array.isArray(val)) { if (val.length) entries.push(`${key}: [${val.map(escapeYamlString).join(", ")}]`); }
    else if (typeof val === "boolean" || typeof val === "number") entries.push(`${key}: ${val}`);
    else entries.push(`${key}: ${escapeYamlString(val)}`);
  }
  return entries.length ? `---\n${entries.join("\n")}\n---\n\n` : "";
}

// ---- Platform IR (single canonical Markdown buffer -> parts, media, entities, counts) ----

const IMG_STICKY_RE = /!\[([^\]\n]*)\]\(([^)\n]+)\)/y;
const LINK_STICKY_RE = /\[([^\]\n]*)\]\(([^)\n]+)\)/y;
const HEADING_STICKY_RE = /(#{1,6}[ \t]+)/y;
const IMG_G_RE = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
const LINK_G_RE = /(?<!!)\[([^\]\n]*)\]\(([^)\n]+)\)/g;
const BARE_URL_G_RE = /\b(?:https?:\/\/|www\.)[^\s<>\]\)`"]+/g;
const MENTION_G_RE = /(^|[^\p{L}\p{N}_])(@[a-zA-Z0-9_]{1,30})/gu;
const HASHTAG_G_RE = /(^|[^\p{L}\p{N}_#&])(#[a-zA-Z_][\p{L}\p{N}_]{0,60})/gu;
const CASHTAG_G_RE = /(^|[^\p{L}\p{N}_$])(\$[A-Z]{1,6}(?![\p{L}\p{N}_]))/gu;
const TRAIL_URL_RE = /[.,;:!?)\]"'’”]+$/;
const CAP_URL_RE = /^(\S+)(?:\s+["']([^"']*)["'])?$/;
const ALPHA_NUM_RE = /[\p{L}\p{N}]/u;

function isSeparatorLine(raw, sep) {
  let s = 0;
  const maxLead = Math.min(3, raw.length);
  while (s < maxLead && /\s/.test(raw[s])) s++;
  if (!raw.startsWith(sep, s)) return false;
  for (let i = s + sep.length; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
  }
  return true;
}

export function splitParts(text, separator = "---", excludedRanges = []) {
  const src = String(text ?? "");
  const trimSpan = (from, to) => {
    let cf = from, ct = to;
    while (cf < ct && /\s/.test(src[cf])) cf++;
    while (ct > cf && /\s/.test(src[ct - 1])) ct--;
    return { contentFrom: cf, contentTo: ct, rawMarkdown: src.slice(cf, ct) };
  };
  if (!separator) return [{ index: 0, from: 0, to: src.length, ...trimSpan(0, src.length), separatorRange: null, prevLineNoBlank: false }];
  const nonBreak = (excludedRanges || []).filter((r) => r.kind === "frontmatter" || r.kind === "fenced-code");
  let nbIdx = 0;
  const nbLen = nonBreak.length;
  const breaks = [];
  let pos = 0, prevNonEmpty = false;
  const len = src.length;
  while (pos < len) {
    const nl = src.indexOf("\n", pos);
    const end = nl === -1 ? len : nl + 1;
    const rawEnd = nl === -1 ? len : (nl > pos && src.charCodeAt(nl - 1) === 13 ? nl - 1 : nl);
    const raw = src.slice(pos, rawEnd);
    while (nbIdx < nbLen && nonBreak[nbIdx].to <= pos) nbIdx++;
    const inIgnored = nbIdx < nbLen && nonBreak[nbIdx].from < Math.max(pos + 1, rawEnd);
    if (!inIgnored && raw.indexOf(separator) !== -1 && isSeparatorLine(raw, separator)) {
      breaks.push({ from: pos, to: end, contentTo: rawEnd, prevLineNoBlank: prevNonEmpty });
      prevNonEmpty = false;
    } else {
      prevNonEmpty = !inIgnored && raw.trim().length > 0;
    }
    pos = end;
  }
  const parts = [];
  let cursor = 0;
  for (let i = 0; i <= breaks.length; i++) {
    const b = breaks[i] || null;
    const end = b ? b.from : len;
    parts.push({
      index: i, from: cursor, to: end, ...trimSpan(cursor, end),
      separatorRange: b ? { from: b.from, to: b.to, contentTo: b.contentTo } : null,
      prevLineNoBlank: b ? b.prevLineNoBlank : false,
    });
    if (b) cursor = b.to;
  }
  return parts;
}

export function extractMediaAndEntities(text, excludedRanges = [], baseOffset = 0) {
  const src = String(text ?? "");
  const media = [], links = [], hashtags = [], mentions = [], cashtags = [];
  const blockEx = (excludedRanges || []).filter((r) => r.kind === "frontmatter" || r.kind === "fenced-code" || r.kind === "inline-code");
  const blocked = (from, to) => blockEx.length > 0 && isExcluded(blockEx, baseOffset + from, baseOffset + to);
  let m;

  if (src.indexOf("![") !== -1) {
    IMG_G_RE.lastIndex = 0;
    while ((m = IMG_G_RE.exec(src)) !== null) {
      if (blocked(m.index, m.index + m[0].length)) continue;
      const alt = m[1], capMatch = m[2].trim().match(CAP_URL_RE);
      media.push({
        from: baseOffset + m.index, to: baseOffset + m.index + m[0].length,
        altFrom: baseOffset + m.index + 2, altTo: baseOffset + m.index + 2 + alt.length,
        alt, src: capMatch ? capMatch[1] : m[2].trim(), caption: capMatch && capMatch[2] ? capMatch[2] : "",
      });
    }
  }
  if (src.indexOf("](") !== -1) {
    LINK_G_RE.lastIndex = 0;
    while ((m = LINK_G_RE.exec(src)) !== null) {
      if (!blocked(m.index, m.index + m[0].length)) {
        links.push({ from: baseOffset + m.index, to: baseOffset + m.index + m[0].length, label: m[1], url: m[2].trim(), isBare: false });
      }
    }
  }
  if (src.indexOf("://") !== -1 || src.indexOf("www.") !== -1) {
    BARE_URL_G_RE.lastIndex = 0;
    while ((m = BARE_URL_G_RE.exec(src)) !== null) {
      const start = baseOffset + m.index, raw = m[0].replace(TRAIL_URL_RE, ""), end = start + raw.length;
      if (!blocked(m.index, m.index + raw.length) && !isExcluded(links, start, end) && !isExcluded(media, start, end)) {
        links.push({ from: start, to: end, label: raw, url: raw, isBare: true });
      }
    }
  }
  if (links.length > 1) links.sort((a, b) => a.from - b.from);

  const skipSpan = (af, at) => (blockEx.length > 0 && isExcluded(blockEx, af, at)) || isExcluded(media, af, at) || isExcluded(links, af, at);
  const scanEnt = (re, ch, out, key) => {
    if (src.indexOf(ch) === -1) return;
    re.lastIndex = 0;
    while ((m = re.exec(src)) !== null) {
      const from = baseOffset + m.index + m[1].length, to = from + m[2].length;
      if (!skipSpan(from, to)) out.push({ from, to, [key]: m[2] });
    }
  };
  scanEnt(MENTION_G_RE, "@", mentions, "handle");
  scanEnt(HASHTAG_G_RE, "#", hashtags, "tag");
  scanEnt(CASHTAG_G_RE, "$", cashtags, "symbol");
  return { media, links, hashtags, mentions, cashtags };
}

export function projectForPlatform(partText, target) {
  const src = String(partText ?? "");
  const isPlain = target && target.surface === "plain-text";
  const excludeMedia = Boolean(target && target.counting && target.counting.excludeMediaSyntax);
  if (!isPlain && !excludeMedia) return { text: src, offsetMap: null, rawMarkdownTokens: [] };

  const rawMarkdownTokens = [], offsetMap = [];
  let out = "", i = 0, runStart = 0;
  const flush = (end) => {
    if (end <= runStart) return;
    out += src.slice(runStart, end);
    for (let k = runStart; k < end; k++) offsetMap.push(k);
  };
  const len = src.length;
  while (i < len) {
    const ch = src.charCodeAt(i);
    if (excludeMedia && ch === 33 && i + 1 < len && src.charCodeAt(i + 1) === 91) {
      IMG_STICKY_RE.lastIndex = i;
      const m = IMG_STICKY_RE.exec(src);
      if (m) {
        flush(i);
        i += m[0].length;
        if (src.charCodeAt(i) === 10 && (!out.length || out.endsWith("\n"))) i++;
        runStart = i;
        continue;
      }
    }
    if (isPlain) {
      if (ch === 91) {
        LINK_STICKY_RE.lastIndex = i;
        const lm = LINK_STICKY_RE.exec(src);
        if (lm) {
          flush(i);
          rawMarkdownTokens.push({ from: i, to: i + lm[0].length, kind: "link" });
          const label = lm[1].trim(), url = lm[2].trim();
          const repl = !label || label === url ? url : `${label} (${url})`;
          for (let k = 0; k < repl.length; k++) offsetMap.push(i);
          out += repl; i += lm[0].length; runStart = i; continue;
        }
      }
      if (ch === 35 && (i === 0 || src.charCodeAt(i - 1) === 10)) {
        HEADING_STICKY_RE.lastIndex = i;
        const hm = HEADING_STICKY_RE.exec(src);
        if (hm) { flush(i); rawMarkdownTokens.push({ from: i, to: i + hm[1].length, kind: "heading" }); i += hm[1].length; runStart = i; continue; }
      }
      if ((ch === 42 || ch === 95 || ch === 126) && i + 1 < len && src.charCodeAt(i + 1) === ch) {
        const close = src.indexOf(src.slice(i, i + 2), i + 2);
        const nlPos = close > i + 2 ? src.indexOf("\n", i + 2) : -1;
        if (close > i + 2 && (nlPos === -1 || nlPos > close)) {
          flush(i);
          rawMarkdownTokens.push({ from: i, to: close + 2, kind: "emphasis" });
          out += src.slice(i + 2, close);
          for (let k = i + 2; k < close; k++) offsetMap.push(k);
          i = close + 2; runStart = i; continue;
        }
      }
      if ((ch === 42 || ch === 95) && i + 1 < len && !/\s/.test(src[i + 1]) && !ALPHA_NUM_RE.test(src[i - 1] || "")) {
        const close = src.indexOf(src[i], i + 1);
        const nlPos = close > i + 1 ? src.indexOf("\n", i + 1) : -1;
        if (close > i + 1 && (nlPos === -1 || nlPos > close) && !/\s/.test(src[close - 1])) {
          flush(i);
          rawMarkdownTokens.push({ from: i, to: close + 1, kind: "emphasis" });
          out += src.slice(i + 1, close);
          for (let k = i + 1; k < close; k++) offsetMap.push(k);
          i = close + 1; runStart = i; continue;
        }
      }
    }
    i++;
  }
  flush(len);
  return { text: out.trimEnd(), offsetMap, rawMarkdownTokens };
}

function mapProjectedOffset(off, offsetMap, contentFrom, contentTo) {
  if (off === null) return null;
  if (!offsetMap || !offsetMap.length) return Math.min(contentTo, contentFrom + off);
  return off >= offsetMap.length ? contentTo : Math.min(contentTo, contentFrom + offsetMap[off]);
}

export function buildPlatformIR({ text = "", title = "", target, tier = "standard", formatOptions = {}, metadata = {}, excludedRanges = null } = {}) {
  const src = String(text ?? "");
  const tierSpec = resolveTierSpec(target, tier);
  const frontmatter = parseFrontmatter(src);
  const scanRanges = excludedRanges || scanDocument(src, {
    partSeparator: target.multipart && target.multipart.enabled ? target.multipart.separator : null,
    disableSetext: Boolean(target.multipart && target.multipart.enabled && !target.capabilities.headings),
  }).excludedRanges;

  const mergedMeta = {
    title: String(title || (frontmatter && frontmatter.data.title) || ""),
    subtitle: "", slug: "", excerpt: "", tags: [], audience: "everyone", visibility: "public",
    metaTitle: "", metaDescription: "", canonicalUrl: "", featureImage: "", featureImageAlt: "", featureImageCaption: "", custom: {},
  };
  if (frontmatter && frontmatter.data) {
    for (const [k, v] of Object.entries(frontmatter.data)) {
      if (k === "title") continue;
      if (k === "tags" && Array.isArray(v)) mergedMeta.tags = v;
      else if (k === "description" && !mergedMeta.excerpt) mergedMeta.excerpt = String(v ?? "");
      else if (k === "feature_image" && !mergedMeta.featureImage) mergedMeta.featureImage = String(v ?? "");
      else if (k === "canonical_url" && !mergedMeta.canonicalUrl) mergedMeta.canonicalUrl = String(v ?? "");
      else if (Object.hasOwn(mergedMeta, k) && typeof v === "string") mergedMeta[k] = v;
    }
  }
  if (metadata && typeof metadata === "object") {
    for (const [k, v] of Object.entries(metadata)) {
      if (v === undefined || v === null) continue;
      if (k === "tags") mergedMeta.tags = Array.isArray(v) ? v.map(String) : String(v).split(",").map((s) => s.trim()).filter(Boolean);
      else if (k === "custom" && typeof v === "object" && !Array.isArray(v)) mergedMeta.custom = { ...mergedMeta.custom, ...v };
      else if (Object.hasOwn(mergedMeta, k) && v !== "") mergedMeta[k] = v;
    }
  }

  const bodyStart = frontmatter ? frontmatter.to : 0;
  const rawParts = target.multipart && target.multipart.enabled
    ? splitParts(src, target.multipart.separator, scanRanges)
    : (() => {
      let cf = bodyStart, ct = src.length;
      while (cf < ct && /\s/.test(src[cf])) cf++;
      while (ct > cf && /\s/.test(src[ct - 1])) ct--;
      return [{ index: 0, from: bodyStart, to: src.length, contentFrom: cf, contentTo: ct, rawMarkdown: src.slice(cf, ct), separatorRange: null, prevLineNoBlank: false }];
    })();

  let totalWeighted = 0, totalGraphemes = 0, totalWords = 0, totalMedia = 0, totalLinks = 0, totalHashtags = 0, totalMentions = 0, overLimitParts = 0;
  const parts = rawParts.map((rp, idx) => {
    const entities = extractMediaAndEntities(rp.rawMarkdown, scanRanges, rp.contentFrom);
    const projected = projectForPlatform(rp.rawMarkdown, target);
    const numberingToken = formatNumberingToken(formatOptions, idx, rawParts.length, target);
    const counts = measureText(projected.text, target.counting, { maxOverride: tierSpec.max, numberingToken });
    const sourceOverflowOffset = mapProjectedOffset(counts.overflowOffset, projected.offsetMap, rp.contentFrom, rp.contentTo);
    const foldRaw = computeFold(projected.text, tierSpec.fold, entities.media.length > 0);
    const fold = foldRaw ? { ...foldRaw, offset: mapProjectedOffset(foldRaw.offset, projected.offsetMap, rp.contentFrom, rp.contentTo) } : null;
    const partWords = countWords(projected.text);
    if (counts.overBy > 0) overLimitParts++;
    totalWeighted += counts.weighted; totalGraphemes += counts.graphemes; totalWords += partWords;
    totalMedia += entities.media.length; totalLinks += entities.links.length; totalHashtags += entities.hashtags.length; totalMentions += entities.mentions.length;
    return {
      index: idx, total: rawParts.length, from: rp.from, to: rp.to, contentFrom: rp.contentFrom, contentTo: rp.contentTo,
      rawMarkdown: rp.rawMarkdown, projectedText: projected.text,
      rawMarkdownTokens: projected.rawMarkdownTokens.map((t) => ({ from: rp.contentFrom + t.from, to: rp.contentFrom + t.to, kind: t.kind })),
      numberingToken, separatorRange: rp.separatorRange, prevLineNoBlank: rp.prevLineNoBlank,
      counts: { ...counts, overflowOffset: sourceOverflowOffset }, fold, ...entities,
      wordCount: partWords,
      sentenceCount: (projected.text.match(/[.!?]+(?:\s|$)/g) || []).length || (projected.text.trim() ? 1 : 0),
    };
  });

  return {
    target: { ...target, effectiveTier: tierSpec.tier, effectiveMax: tierSpec.max, effectiveFold: tierSpec.fold },
    frontmatter, metadata: mergedMeta, parts,
    totals: { partCount: rawParts.length, weighted: totalWeighted, graphemes: totalGraphemes, words: totalWords, mediaCount: totalMedia, linkCount: totalLinks, hashtagCount: totalHashtags, mentionCount: totalMentions, overLimitParts },
  };
}

// ---- Platform review rules (4th Review Pass) ----

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MANUAL_NUM_RE = /^\s*(?:(\d+)\s*\/\s*(\d+)|(\d+)\s*\/|(\d+)\.)(?=\s|$)/;

function ruleSev(rules, key, fallback = "off") {
  const v = rules && rules[key];
  return typeof v === "string" ? v : (v && typeof v.severity === "string" ? v.severity : fallback);
}
function ruleOpt(rules, key, field, fallback) {
  const v = rules && rules[key];
  return v && typeof v === "object" && v[field] !== undefined ? v[field] : fallback;
}
function addIssue(out, ignored, spec) {
  if (ignored.has(spec.ruleId)) return;
  const issue = makeIssue({ ruleId: spec.ruleId, category: "platform", severity: spec.severity || "review", confidence: "deterministic", from: spec.from, to: spec.to, text: spec.text, explanation: spec.explanation, alternatives: spec.alternatives || [], fix: spec.fix || null });
  issue.partIndex = spec.partIndex ?? null;
  issue.field = spec.field ?? null;
  issue.blocking = Boolean(spec.blocking);
  issue.prompt = Boolean(spec.prompt);
  if (spec.metadataFix) issue.metadataFix = spec.metadataFix;
  out.push(issue);
}

export function evaluatePlatformRules({ text = "", ir, formatOptions = {}, analysis = null, ignoredRuleIds = [] } = {}) {
  const src = String(text ?? ""), target = ir.target, rules = target.lintRules || {}, caps = target.capabilities || {};
  const ignored = new Set(ignoredRuleIds || []), issues = [], meta = ir.metadata || {};

  if (ruleSev(rules, "headlineMissing") !== "off" && !String(meta.title || "").trim()) {
    addIssue(issues, ignored, { ruleId: "platform:headline-missing", severity: ruleSev(rules, "headlineMissing"), from: 0, to: 0, text: src, field: "title", blocking: true, explanation: `${target.name} requires a title before publishing.` });
  }
  const metaChecks = {
    title: ["titleLimit", "platform:title-limit", "title", true, (v, max) => `Title is ${v.length} characters (limit: ${max} for ${target.name}).`],
    excerpt: ["excerptLimit", "platform:excerpt-limit", "metadata.excerpt", true, (v, max) => `Excerpt is ${v.length} characters (limit: ${max}).`],
    metaTitle: ["metaTitleLimit", "platform:meta-title-limit", "metadata.metaTitle", false, (v, max) => `SEO meta title is ${v.length} characters (recommended max: ${max}).`],
    metaDescription: ["metaDescriptionLimit", "platform:meta-description-limit", "metadata.metaDescription", false, (v, max) => `SEO meta description is ${v.length} characters (recommended max: ${max}).`],
    featureImageAlt: ["altTextLimit", "platform:alt-text-limit", "metadata.featureImageAlt", true, (v, max) => `Feature image alt text is ${v.length} characters (limit: ${max}).`],
  };
  for (const fieldDef of (target.metadataFields || [])) {
    const val = fieldDef.key === "title" ? meta.title : meta[fieldDef.key];
    if (fieldDef.key === "slug") {
      const sSev = ruleSev(rules, "slugInvalid");
      if (sSev !== "off" && typeof val === "string" && val.trim() && !SLUG_RE.test(val.trim())) {
        const norm = slugifyTitle(val);
        addIssue(issues, ignored, { ruleId: "platform:slug-invalid", severity: sSev, from: 0, to: 0, text: src, field: "metadata.slug", blocking: true, explanation: `Slug “${val}” should contain lowercase letters, digits, and single hyphens only.`, alternatives: norm ? [norm] : [], metadataFix: norm ? { field: "slug", value: norm } : null });
      }
      continue;
    }
    const spec = metaChecks[fieldDef.key];
    if (spec && ruleSev(rules, spec[0]) !== "off" && fieldDef.maxLength > 0 && typeof val === "string" && val.length > fieldDef.maxLength) {
      addIssue(issues, ignored, { ruleId: spec[1], severity: ruleSev(rules, spec[0]), from: 0, to: 0, text: src, field: spec[2], blocking: spec[3], explanation: spec[4](val, fieldDef.maxLength) });
    }
  }
  if (ruleSev(rules, "missingAltText") !== "off" && meta.featureImage && !String(meta.featureImageAlt || "").trim()) {
    addIssue(issues, ignored, { ruleId: "platform:missing-alt-text", severity: ruleSev(rules, "missingAltText", "review"), from: 0, to: 0, text: src, field: "metadata.featureImageAlt", blocking: false, explanation: "Feature image is missing alt text for accessibility." });
  }
  const maxParts = target.multipart && target.multipart.enabled ? (target.multipart.maxParts || 0) : 0;
  if (ruleSev(rules, "threadMaxParts") !== "off" && maxParts > 0 && ir.parts.length > maxParts) {
    const excess = ir.parts[maxParts];
    addIssue(issues, ignored, { ruleId: "platform:thread-max-parts", severity: ruleSev(rules, "threadMaxParts"), from: excess.contentFrom, to: Math.max(excess.contentFrom, excess.contentTo), text: src, partIndex: maxParts, blocking: true, explanation: `Thread has ${ir.parts.length} posts (recommended max: ${maxParts}).` });
  }
  if (target.family === "blog" && Array.isArray(meta.tags) && ruleSev(rules, "hashtagCount") !== "off") {
    const maxTags = ruleOpt(rules, "hashtagCount", "max", 10);
    if (meta.tags.length > maxTags) addIssue(issues, ignored, { ruleId: "platform:hashtag-count", severity: ruleSev(rules, "hashtagCount"), from: 0, to: 0, text: src, field: "metadata.tags", blocking: false, explanation: `${meta.tags.length} tags added (recommended max: ${maxTags}).` });
  }

  const autoNum = formatOptions && formatOptions.threadNumbering && formatOptions.threadNumbering !== "none";
  let expectedManualNum = null;
  for (const part of ir.parts) {
    const pLabel = ir.parts.length > 1 ? `Post ${part.index + 1}/${ir.parts.length}` : target.name;
    if (ruleSev(rules, "partEmpty") !== "off" && ir.parts.length > 1 && !part.rawMarkdown.trim()) {
      const sep = part.separatorRange || (part.index > 0 ? ir.parts[part.index - 1].separatorRange : null);
      if (sep) addIssue(issues, ignored, { ruleId: "platform:part-empty", severity: ruleSev(rules, "partEmpty"), from: sep.from, to: sep.to, text: src, partIndex: part.index, explanation: `${pLabel} is empty. Remove the extra separator.`, fix: { replacement: "", consumeAdjacentSpace: false } });
    }
    if (ruleSev(rules, "setextAmbiguity") !== "off" && part.separatorRange && part.prevLineNoBlank) {
      const sepExact = src.slice(part.separatorRange.from, part.separatorRange.to);
      addIssue(issues, ignored, { ruleId: "platform:setext-separator-ambiguity", severity: ruleSev(rules, "setextAmbiguity"), from: part.separatorRange.from, to: part.separatorRange.to, text: src, partIndex: part.index, explanation: `Missing blank line before “${target.multipart.separator}”. Standard Markdown tools may read the preceding line as an H2 heading.`, fix: { replacement: (sepExact.includes("\r\n") ? "\r\n" : "\n") + sepExact, consumeAdjacentSpace: false } });
    }
    if (ruleSev(rules, "charLimit") !== "off" && part.counts.max > 0 && part.counts.overBy > 0) {
      const from = part.counts.overflowOffset ?? part.contentFrom;
      const reserve = part.counts.numberingWeight > 0 ? ` (includes ${part.counts.numberingWeight} reserved for “${part.numberingToken}”)` : "";
      addIssue(issues, ignored, { ruleId: "platform:char-limit", severity: ruleSev(rules, "charLimit"), from, to: Math.max(from, part.contentTo), text: src, partIndex: part.index, blocking: true, explanation: `${pLabel} is over the limit by ${part.counts.overBy} (${part.counts.weighted} / ${part.counts.max})${reserve}.` });
    }
    if (ruleSev(rules, "foldCutoff") !== "off" && part.fold && part.fold.triggered && part.fold.offset !== null) {
      const end = Math.min(part.contentTo, part.fold.offset + 24);
      addIssue(issues, ignored, { ruleId: "platform:fold-cutoff", severity: ruleSev(rules, "foldCutoff"), from: Math.min(part.fold.offset, end), to: Math.max(Math.min(part.fold.offset, end), end), text: src, partIndex: part.index, explanation: `“Show more” fold falls here (${part.fold.reason === "lines" ? "line limit" : "character limit"}). Check that your hook stands on its own.` });
    }
    if (ruleSev(rules, "threadOrphanNumber") !== "off" && ir.parts.length > 1) {
      const nm = MANUAL_NUM_RE.exec(part.rawMarkdown);
      if (nm) {
        const num = Number(nm[1] || nm[3] || nm[4]), declaredTotal = nm[2] ? Number(nm[2]) : null;
        if (autoNum) addIssue(issues, ignored, { ruleId: "platform:thread-orphan-number", severity: ruleSev(rules, "threadOrphanNumber"), from: part.contentFrom, to: part.contentFrom + nm[0].length, text: src, partIndex: part.index, explanation: `Manual numbering “${nm[0].trim()}” duplicates automatic thread numbering (“${part.numberingToken.trim()}”).`, fix: { replacement: "", consumeAdjacentSpace: true } });
        else if ((declaredTotal !== null && declaredTotal !== ir.parts.length) || (expectedManualNum !== null && num !== expectedManualNum)) {
          addIssue(issues, ignored, { ruleId: "platform:thread-orphan-number", severity: ruleSev(rules, "threadOrphanNumber"), from: part.contentFrom, to: part.contentFrom + nm[0].length, text: src, partIndex: part.index, explanation: declaredTotal !== null && declaredTotal !== ir.parts.length ? `Manual total says ${declaredTotal}, but this thread has ${ir.parts.length} posts.` : `Expected post number ${expectedManualNum}, found ${num}.` });
        }
        expectedManualNum = num + 1;
      } else if (expectedManualNum !== null) expectedManualNum += 1;
    }
    if (ruleSev(rules, "threadPacing") !== "off" && ir.parts.length > 1 && part.rawMarkdown.trim()) {
      if (part.counts.weighted > 240 && !part.rawMarkdown.includes("\n")) addIssue(issues, ignored, { ruleId: "platform:thread-pacing", severity: ruleSev(rules, "threadPacing"), from: part.contentFrom, to: part.contentTo, text: src, partIndex: part.index, explanation: `${pLabel} is a dense single block (${part.counts.weighted} weighted chars). Consider a line break for scannability.` });
      else if (part.counts.graphemes > 0 && part.counts.graphemes < 25) addIssue(issues, ignored, { ruleId: "platform:thread-pacing", severity: ruleSev(rules, "threadPacing"), from: part.contentFrom, to: part.contentTo, text: src, partIndex: part.index, explanation: `${pLabel} is very short (${part.counts.graphemes} chars) — intentional punchline, or worth merging?` });
    }
    const hashMax = ruleOpt(rules, "hashtagCount", "max", 2);
    if (target.family !== "blog" && ruleSev(rules, "hashtagCount") !== "off" && part.hashtags.length > hashMax) {
      addIssue(issues, ignored, { ruleId: "platform:hashtag-count", severity: ruleSev(rules, "hashtagCount"), from: part.hashtags[hashMax].from, to: part.hashtags[hashMax].to, text: src, partIndex: part.index, explanation: `${pLabel} uses ${part.hashtags.length} hashtags (recommended max: ${hashMax}).` });
    }
    if (ruleSev(rules, "linkPlacement") !== "off" && ruleOpt(rules, "linkPlacement", "warnInFirstPart", false) && part.index === 0 && ir.parts.length > 1 && part.links.length > 0) {
      addIssue(issues, ignored, { ruleId: "platform:link-placement", severity: ruleSev(rules, "linkPlacement"), from: part.links[0].from, to: part.links[0].to, text: src, partIndex: 0, explanation: "Link in the opening post of a thread — some writers move links to the final reply." });
    }
    if (ruleSev(rules, "mediaCount") !== "off" && caps.maxMediaPerPart > 0 && part.media.length > caps.maxMediaPerPart) {
      const extra = part.media[caps.maxMediaPerPart];
      addIssue(issues, ignored, { ruleId: "platform:media-count", severity: ruleSev(rules, "mediaCount"), from: extra.from, to: extra.to, text: src, partIndex: part.index, blocking: true, explanation: `${pLabel} has ${part.media.length} media attachments (limit: ${caps.maxMediaPerPart}).` });
    }
    for (const img of part.media) {
      if (ruleSev(rules, "missingAltText") !== "off" && !img.alt.trim()) addIssue(issues, ignored, { ruleId: "platform:missing-alt-text", severity: ruleSev(rules, "missingAltText"), from: img.from, to: img.to, text: src, partIndex: part.index, explanation: "Image is missing alt text — describe it for readers using screen readers." });
      if (ruleSev(rules, "altTextLimit") !== "off" && caps.altTextMax > 0 && img.alt.length > caps.altTextMax) addIssue(issues, ignored, { ruleId: "platform:alt-text-limit", severity: ruleSev(rules, "altTextLimit"), from: img.altFrom, to: img.altTo, text: src, partIndex: part.index, blocking: true, explanation: `Image alt text is ${img.alt.length} characters (limit: ${caps.altTextMax}).` });
    }
    if (ruleSev(rules, "rawMarkdown") !== "off" && target.surface === "plain-text" && part.rawMarkdownTokens.length > 0) {
      const tok = part.rawMarkdownTokens[0];
      addIssue(issues, ignored, { ruleId: "platform:raw-markdown-in-plaintext", severity: ruleSev(rules, "rawMarkdown"), from: tok.from, to: tok.to, text: src, partIndex: part.index, explanation: `${target.name} posts plain text. Markdown markup (${tok.kind}) will be flattened when copying or publishing.` });
    }
  }
  const todoSev = ruleSev(rules, "prepublishTodo");
  if (todoSev !== "off" && analysis && Array.isArray(analysis.issues)) {
    for (const iss of analysis.issues) {
      if (iss.ruleId === "todo") addIssue(issues, ignored, { ruleId: "platform:prepublish-todo", severity: todoSev, from: iss.from, to: iss.to, text: src, explanation: "Placeholder marker still in draft — resolve before publishing." });
    }
  }
  return dedupeSort(issues);
}

export function evaluatePlatform({ text = "", title = "", platform = null, analysis = null, ignoredRuleIds = [] } = {}) {
  const targetId = platform && platform.targetId ? platform.targetId : "general";
  if (targetId === "general") return null;
  const target = getPlatformTarget(targetId);
  if (!target || target.id === "general") return null;
  const formatOptions = (platform && platform.formatOptions) || {};
  const ir = buildPlatformIR({ text, title, target, tier: (platform && platform.tier) || "standard", formatOptions, metadata: (platform && platform.metadata) || {}, excludedRanges: analysis ? analysis.excludedRanges : null });
  const issues = evaluatePlatformRules({ text, ir, formatOptions, analysis, ignoredRuleIds });
  return {
    target: ir.target, frontmatter: ir.frontmatter, metadata: ir.metadata, parts: ir.parts,
    totals: { ...ir.totals, blockingCount: issues.filter((i) => i.blocking).length, warningCount: issues.filter((i) => !i.blocking && !i.prompt).length },
    issues,
  };
}

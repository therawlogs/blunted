// Consolidated pure publish helpers: escaped semantic HTML renderer, FIPS 180-4 SHA-256,
// PublishPayloadV1 builder (structurally excludes editorial/reviewSettings/dismissedNotes),
// and publication receipt helpers. Zero DOM, zero innerHTML, zero network calls.
import { articleBlocks, parseInlineMarkdown } from "../writer/article.js";
import { getPlatformTarget, getPlatformScanOptions, parseFrontmatter, buildPlatformIR } from "../engine/platform.js";

const escapeHtml = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const safeUrl = (raw) => { const u = String(raw || "").trim(); return u && !/[\u0000-\u001f\u007f]/.test(u) && /^(https?:\/\/|mailto:)/i.test(u) ? u : null; };

function renderInline(text) {
  return parseInlineMarkdown(text).map((tok) => {
    if (tok.type === "text") return escapeHtml(tok.text);
    if (tok.type === "image" || tok.type === "link") {
      const href = safeUrl(tok.url);
      if (!href) return escapeHtml(tok.label);
      return tok.type === "image" ? `<img src="${escapeHtml(href)}" alt="${escapeHtml(tok.label)}">` : `<a href="${escapeHtml(href)}">${escapeHtml(tok.label)}</a>`;
    }
    const tag = tok.type === "code" ? "code" : tok.type === "strong" ? "strong" : "em";
    return `<${tag}>${escapeHtml(tok.text)}</${tag}>`;
  }).join("");
}

export function renderPublishHtml(markdown, { title = "", includeTitle = false, scanOptions = {} } = {}) {
  const raw = String(markdown ?? "");
  const fm = parseFrontmatter(raw);
  const blocks = articleBlocks(fm ? raw.slice(fm.to) : raw, scanOptions || {});
  const parts = [];
  const cleanTitle = String(title || "").replace(/[\r\n]+/g, " ").trim();
  if (includeTitle && cleanTitle && !(blocks[0] && blocks[0].type === "heading" && blocks[0].level === 1 && blocks[0].text === cleanTitle)) {
    parts.push(`<h1>${escapeHtml(cleanTitle)}</h1>`);
  }
  let openList = null;
  const closeList = () => { if (openList) { parts.push(`</${openList}>`); openList = null; } };
  for (const b of blocks) {
    if (b.type === "list" || b.type === "ordered") {
      const tag = b.type === "list" ? "ul" : "ol";
      if (openList !== tag) { closeList(); openList = tag; parts.push(tag === "ol" && b.number && b.number !== 1 ? `<ol start="${Number(b.number)}">` : `<${tag}>`); }
      parts.push(`<li>${renderInline(b.text)}</li>`);
      continue;
    }
    closeList();
    if (b.type === "heading") { const lvl = Math.min(6, Math.max(1, Number(b.level) || 2)); parts.push(`<h${lvl}>${renderInline(b.text)}</h${lvl}>`); }
    else if (b.type === "quote") parts.push(`<blockquote><p>${renderInline(b.text).replace(/\n/g, "<br>")}</p></blockquote>`);
    else if (b.type === "code") parts.push(`<pre><code>${escapeHtml(b.text.replace(/\n$/, ""))}</code></pre>`);
    else parts.push(`<p>${renderInline(b.text).replace(/\n/g, "<br>")}</p>`);
  }
  closeList();
  return parts.join("\n");
}

// Compact sync pure-JS FIPS 180-4 SHA-256 (file:// & WKWebView safe; TextEncoder is baseline ES2020).
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);
let enc;
function utf8Bytes(s) {
  if (typeof TextEncoder === "function") return (enc ||= new TextEncoder()).encode(s);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (n - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}
const rr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

export function sha256Hex(input) {
  const bytes = typeof input === "string" ? utf8Bytes(input) : input;
  const bitLen = bytes.length * 8, padLen = ((56 - ((bytes.length + 1) % 64)) + 64) % 64;
  const buf = new Uint8Array(bytes.length + 1 + padLen + 8);
  buf.set(bytes); buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(buf.length - 4, bitLen >>> 0, false);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let off = 0; off < buf.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) w[i] = (w[i - 16] + (rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10))) >>> 0;
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}

function appendSnippets(body, personal, formatOptions) {
  const sn = (personal && personal.formatting && personal.formatting.snippets) || (personal && personal.snippets);
  if (!sn || !formatOptions) return body;
  const extras = [];
  for (const [idKey, listKey] of [["ctaId", "ctas"], ["signOffId", "signOffs"]]) {
    const id = formatOptions[idKey], arr = sn[listKey];
    const hit = id && Array.isArray(arr) && arr.find((c) => c && c.id === id && c.text);
    if (hit) extras.push(String(hit.text).trim());
  }
  if (!extras.length) return body;
  const trimmed = String(body || "").replace(/\s+$/, "");
  return trimmed ? trimmed + "\n\n" + extras.join("\n\n") : extras.join("\n\n");
}

export function buildPublishPayload({ article, authorProfile = null, personal = null, platformTarget = null, mode = "draft", includeSnippets = true, updateReceipt = null } = {}) {
  if (!article || typeof article !== "object") throw new Error("Article is required.");
  const ps = article.platform || { version: 1, targetId: "general", tier: "standard", metadata: {}, formatOptions: {} };
  const target = platformTarget || getPlatformTarget(ps.targetId || "general");
  const rawBody = String(article.body || "");
  const fm = parseFrontmatter(rawBody);
  const proseBody = fm ? rawBody.slice(fm.to) : rawBody;
  const person = personal || authorProfile;
  const finalMarkdown = includeSnippets ? appendSnippets(proseBody, person, ps.formatOptions || {}) : proseBody;

  const ir = buildPlatformIR({ text: finalMarkdown, title: article.title || "", target, tier: ps.tier || "standard", formatOptions: ps.formatOptions || {}, metadata: ps.metadata || {} });
  const fo = ps.formatOptions || {};
  const parts = ir.parts.map((p) => {
    const isPrefix = p.numberingToken && (fo.threadNumbering === "prefix-slash" || fo.threadNumbering === "prefix-dot");
    return {
      index: p.index, total: p.total,
      text: p.numberingToken ? (isPrefix ? p.numberingToken + p.projectedText : p.projectedText + p.numberingToken) : p.projectedText,
      weighted: p.counts.weighted, max: p.counts.max, overBy: p.counts.overBy,
    };
  });
  const html = renderPublishHtml(finalMarkdown, { title: article.title || "", includeTitle: false, scanOptions: getPlatformScanOptions(target) });
  const id = (person && person.identity) || {};
  const m = ir.metadata || {};
  const meta = {
    subtitle: String(m.subtitle || ""), slug: String(m.slug || ""), excerpt: String(m.excerpt || ""),
    tags: Array.isArray(m.tags) ? m.tags.map(String) : [],
    canonicalUrl: String(m.canonicalUrl || ""), metaTitle: String(m.metaTitle || ""), metaDescription: String(m.metaDescription || ""),
    featureImage: String(m.featureImage || ""), featureImageAlt: String(m.featureImageAlt || ""), featureImageCaption: String(m.featureImageCaption || ""),
    visibility: String(m.visibility || "public"), audience: String(m.audience || "everyone"),
  };
  const title = String(m.title || article.title || "");
  const payload = {
    schemaVersion: 1, articleId: String(article.id || ""), targetId: String(target.id || "general"), platformId: String(target.platformId || "general"),
    mode: String(mode || "draft"), title, markdown: finalMarkdown, html, plainText: parts.map((p) => p.text).join("\n\n"), parts, metadata: meta,
    author: { displayName: String(id.displayName || ""), byline: String(id.byline || ""), handle: String(id.handle || ""), ghostAuthorEmail: String(id.ghostAuthorEmail || "") },
    contentHash: sha256Hex(JSON.stringify({ targetId: target.id, title, markdown: finalMarkdown, parts: parts.map((p) => p.text), meta })),
  };
  if (updateReceipt && updateReceipt.externalId) {
    payload.update = { externalId: String(updateReceipt.externalId), revisionToken: updateReceipt.revisionToken ? String(updateReceipt.revisionToken) : null, overwriteConflict: Boolean(updateReceipt.overwriteConflict) };
  }
  return payload;
}

export function upsertReceipt(article, receipt) {
  if (!article || typeof article !== "object") throw new Error("Article is required.");
  if (!receipt || typeof receipt.receiptId !== "string" || !receipt.receiptId) throw new Error("Receipt requires receiptId.");
  const list = Array.isArray(article.publications) ? article.publications.slice() : [];
  const idx = list.findIndex((r) => r && r.receiptId === receipt.receiptId);
  const copy = JSON.parse(JSON.stringify(receipt));
  if (idx >= 0) list[idx] = copy; else list.push(copy);
  article.publications = list;
  return list;
}

export function isReceiptStale(receipt, currentContentHash) {
  if (!receipt || !currentContentHash || receipt.status === "failed" || receipt.status === "handoff") return false;
  return Boolean(receipt.contentHash && receipt.contentHash !== currentContentHash);
}

export function findDuplicatePublishWarning(article, connectorId, targetId) {
  if (!article || !Array.isArray(article.publications)) return null;
  const hit = article.publications.find((r) => r && r.connectorId === connectorId && r.targetId === targetId && (r.status === "published" || r.status === "scheduled" || r.status === "partial") && !r.readOnly);
  if (!hit) return null;
  return {
    receiptId: hit.receiptId, status: hit.status, publishedAt: hit.publishedAt, externalUrl: hit.externalUrl || null,
    message: hit.status === "partial" ? "A partial thread publish exists for this connector. Consider resuming instead of starting over." : `Already ${hit.status} to this connector on ${hit.publishedAt}.`,
  };
}

// Deterministic offline cross-platform repurposing (linked standalone articles).
// Never mutates or overloads editorial.alternative; preserves source provenance.
import { articleBlocks } from "./article.js";
import { measureXWeighted } from "../engine/counting.js";
import { segmentSentences } from "../engine/segmenter.js";
import { slugifyTitle } from "../engine/platform.js";

// Deterministic FNV-1a 64-bit-ish hex fingerprint (works synchronously offline everywhere).
export function bodyFingerprint(text) {
  const s = String(text ?? "");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function isSourceDrifted(article, sourceArticle) {
  if (!article || !article.sourceLink || !sourceArticle) return false;
  return article.sourceLink.sourceBodyHash !== bodyFingerprint(sourceArticle.body || "");
}

function packIntoThreadParts(blocks, title, maxWeighted = 255) {
  const rawParagraphs = [];
  if (title && title.trim()) rawParagraphs.push(title.trim());
  for (const b of blocks) {
    if (b.type === "code") continue;
    const t = b.type === "heading" ? b.text.trim()
      : b.type === "quote" ? `“${b.text.trim()}”`
      : b.type === "list" || b.type === "ordered" ? `• ${b.text.trim()}`
      : b.text.trim();
    if (t) rawParagraphs.push(t);
  }
  const chunks = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = "";
  };
  const fits = (s) => measureXWeighted(s, { max: maxWeighted }).weighted <= maxWeighted;

  for (const para of rawParagraphs) {
    const candidate = cur ? `${cur}\n\n${para}` : para;
    if (fits(candidate)) {
      cur = candidate;
      continue;
    }
    flush();
    if (fits(para)) {
      cur = para;
      continue;
    }
    // Split oversized paragraph on sentence boundaries
    const sents = segmentSentences(para).sentences.map((s) => para.slice(s.from, s.to).trim()).filter(Boolean);
    for (const sent of sents) {
      const next = cur ? `${cur} ${sent}` : sent;
      if (fits(next)) {
        cur = next;
      } else {
        flush();
        if (fits(sent)) cur = sent;
        else chunks.push(sent); // writer will tighten manually; never truncate prose!
      }
    }
  }
  flush();
  return chunks.length ? chunks : [""];
}

export function seedAdaptation(sourceArticle, targetId, {
  newId,
  now = new Date().toISOString(),
  mode = "scaffold", // "scaffold" | "full" | "blank"
  includeSourceUrl = true,
} = {}) {
  if (!sourceArticle) throw new Error("Source article is required.");
  const srcTitle = String(sourceArticle.title || "Untitled").trim();
  const srcBody = String(sourceArticle.body || "");
  const srcTarget = (sourceArticle.platform && sourceArticle.platform.targetId) || "general";
  const srcMeta = (sourceArticle.platform && sourceArticle.platform.metadata) || {};
  const blocks = articleBlocks(srcBody);

  // Pick latest published URL from source receipts if available
  const pubWithUrl = Array.isArray(sourceArticle.publications)
    ? [...sourceArticle.publications].reverse().find((p) => p && p.externalUrl)
    : null;
  const sourceUrl = pubWithUrl ? pubWithUrl.externalUrl : "";

  let nextBody = "";
  let nextMeta = {
    subtitle: "", slug: "", excerpt: "", tags: [],
    audience: "everyone", visibility: "public",
    metaTitle: "", metaDescription: "",
    canonicalUrl: "", featureImage: "", featureImageAlt: "", featureImageCaption: "",
    custom: {},
  };

  if (mode === "blank") {
    nextBody = "";
  } else if (targetId === "x:thread") {
    const parts = mode === "full"
      ? packIntoThreadParts(blocks, srcTitle, 270)
      : packIntoThreadParts(blocks, srcTitle, 255);
    if (includeSourceUrl && sourceUrl) parts.push(`Full piece: ${sourceUrl}`);
    nextBody = parts.join("\n\n---\n\n");
  } else if (targetId === "x:post") {
    const firstPara = blocks.find((b) => b.type === "paragraph");
    const hook = [srcTitle, firstPara ? firstPara.text.trim() : ""].filter(Boolean).join("\n\n");
    nextBody = includeSourceUrl && sourceUrl ? `${hook}\n\n${sourceUrl}` : hook;
  } else if (targetId === "ghost:post" || targetId === "ghost:page" || targetId === "x:article") {
    if (srcTarget === "x:thread") {
      // Strip thread breaks and leading manual numbering like "1/3 " or "1. "
      nextBody = srcBody
        .split(/\r?\n\s*---\s*\r?\n/)
        .map((p) => p.trim().replace(/^(?:\d+\/\d+|\d+\/|\d+\.)\s+/, ""))
        .filter(Boolean)
        .join("\n\n");
    } else {
      nextBody = srcBody;
    }
    nextMeta = {
      ...nextMeta,
      slug: srcMeta.slug || slugifyTitle(srcTitle),
      excerpt: srcMeta.excerpt || srcMeta.subtitle || "",
      tags: Array.isArray(srcMeta.tags) ? [...srcMeta.tags] : [],
      featureImage: srcMeta.featureImage || "",
      featureImageAlt: srcMeta.featureImageAlt || "",
      canonicalUrl: includeSourceUrl && sourceUrl ? sourceUrl : (srcMeta.canonicalUrl || ""),
      metaTitle: srcMeta.metaTitle || "",
      metaDescription: srcMeta.metaDescription || "",
    };
  } else {
    nextBody = srcBody;
  }

  const labelMap = {
    "x:thread": "X Thread",
    "x:post": "X Post",
    "x:article": "X Article",
    "ghost:post": "Ghost Post",
    "ghost:page": "Ghost Page",
  };
  const suffix = labelMap[targetId] || targetId;

  return {
    id: newId,
    title: `${srcTitle} — ${suffix}`.slice(0, 120),
    body: nextBody,
    createdAt: now,
    updatedAt: now,
    modeId: sourceArticle.modeId || "clear",
    ...(sourceArticle.authorId ? { authorId: sourceArticle.authorId } : {}),
    platform: {
      version: 1,
      targetId,
      tier: "standard",
      metadata: nextMeta,
      formatOptions: {
        threadNumbering: "none",
        includeNumberOnFirst: true,
        customNumberingTemplate: "{n}/{total}",
        applyClarityDefaults: false,
        signOffId: null,
        ctaId: null,
      },
    },
    sourceLink: {
      version: 1,
      sourceArticleId: sourceArticle.id,
      sourceTitle: srcTitle,
      sourceCheckpointId: null,
      sourceBodyHash: bodyFingerprint(srcBody),
      relation: "adapted",
      createdAt: now,
    },
  };
}

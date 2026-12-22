// blunted builder — Node + pinned esbuild. Produces a self-contained client in
// dist/index.html. Deterministic: fixed file order, no timestamps in output.
// Usage: node scripts/build.mjs [--out dist/index.html]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildSync, transformSync } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outArg = process.argv.indexOf("--out");
const outPath = resolve(root, outArg !== -1 ? process.argv[outArg + 1] : "dist/index.html");

function load(p) {
  return readFileSync(resolve(root, p), "utf8");
}

function safeInline(js) {
  if (js.includes("</script")) throw new Error("inline JS contains </script — refusing to embed");
  return js;
}

const ENGINE_ENTRY = `
import { articleBlocks, structureReport, correctionForIssue, dismissalKey, createDismissalCache, validateLibraryBackup, exportArticle, parseInlineMarkdown } from "./src/writer/article.js";
import { edClone, edEmpty, edValidate, edValidateArticle, edEnsure, edAnchor, edRemap, edReconcile, edAlternativeStale, edCheckpoint, edRestoreCheckpoint, edWorkingCopy, edImportWorkingCopy, edHasSecretKey, edValidatePlatform, edValidateSourceLink, edValidateStyleOverrides, edValidatePublications } from "./src/writer/editorial.js";
import { tsDisplay, tsSourceOffset, tsDisplayOffset, tsAcceptInput } from "./src/writer/text-state.js";
import { bodyFingerprint, isSourceDrifted, seedAdaptation } from "./src/writer/adapt.js";
import { MODES, getMode, ENGINE_VERSION, CONFIG_VERSION } from "./src/engine/config.js";
import { countWords } from "./src/engine/tokenizer.js";
import { analyze } from "./src/engine/analyze.js";
import { measureText, measureXWeighted, computeFold, extractUrls, countGraphemes, sliceGraphemes } from "./src/engine/counting.js";
import { PLATFORMS, getPlatformTarget, listPlatformTargets, getPlatformScanOptions, resolveTierSpec, formatNumberingToken, slugifyTitle, parseFrontmatter, serializeFrontmatter, buildPlatformIR, splitParts, projectForPlatform, extractMediaAndEntities, evaluatePlatform } from "./src/engine/platform.js";
import { findVoiceIssues } from "./src/engine/rules/voice.js";
import { analyzeStyleSamples } from "./src/engine/style-sample.js";
import { renderPublishHtml, buildPublishPayload, sha256Hex, upsertReceipt, isReceiptStale, findDuplicatePublishWarning } from "./src/publish/publish.js";
globalThis.BluntedEngine = { articleBlocks, structureReport, correctionForIssue, dismissalKey, createDismissalCache, validateLibraryBackup, exportArticle, parseInlineMarkdown, edClone, edEmpty, edValidate, edValidateArticle, edEnsure, edAnchor, edRemap, edReconcile, edAlternativeStale, edCheckpoint, edRestoreCheckpoint, edWorkingCopy, edImportWorkingCopy, edHasSecretKey, edValidatePlatform, edValidateSourceLink, edValidateStyleOverrides, edValidatePublications, tsDisplay, tsSourceOffset, tsDisplayOffset, tsAcceptInput, bodyFingerprint, isSourceDrifted, seedAdaptation, MODES, getMode, ENGINE_VERSION, CONFIG_VERSION, countWords, analyze, measureText, measureXWeighted, computeFold, extractUrls, countGraphemes, sliceGraphemes, PLATFORMS, getPlatformTarget, listPlatformTargets, getPlatformScanOptions, resolveTierSpec, formatNumberingToken, slugifyTitle, parseFrontmatter, serializeFrontmatter, buildPlatformIR, splitParts, projectForPlatform, extractMediaAndEntities, evaluatePlatform, findVoiceIssues, analyzeStyleSamples, renderPublishHtml, buildPublishPayload, sha256Hex, upsertReceipt, isReceiptStale, findDuplicatePublishWarning };
if (typeof window !== "undefined") window.BluntedEngine = globalThis.BluntedEngine;
`;

const mainEngine = buildSync({
  stdin: { contents: ENGINE_ENTRY, resolveDir: root, sourcefile: "engine-entry.js" },
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: "es2020",
  charset: "utf8",
  legalComments: "none",
}).outputFiles[0].text;

const smokeCtx = { window: {} };
vm.runInNewContext(mainEngine, smokeCtx);
const smokeEngine = smokeCtx.window.BluntedEngine;
if (!smokeEngine || typeof smokeEngine.analyze !== "function" || typeof smokeEngine.structureReport !== "function" || !smokeEngine.MODES) {
  throw new Error("engine bundle missing required exports after minification");
}

const workerBootRaw = `onmessage = function (e) {
  try {
    var req = e.data || {};
    var r = BluntedEngine.analyze(req);
    if (BluntedEngine.structureReport) r.structure = BluntedEngine.structureReport(req.text || "", r.config.paragraphWords, !!(req.title), req.scanOptions || {});
    if (req.platform && req.platform.targetId && req.platform.targetId !== "general" && BluntedEngine.evaluatePlatform) {
      var pr = BluntedEngine.evaluatePlatform({ text: req.text || "", title: req.title || "", platform: req.platform, analysis: r, ignoredRuleIds: req.ignoredRuleIds || [] });
      if (pr) r.platform = pr;
    }
    postMessage({ ok: true, rev: req.textRevision, result: r });
  } catch (err) {
    postMessage({ ok: false, rev: (e.data || {}).textRevision, error: String((err && err.message) || err) });
  }
};`;
const workerBoot = transformSync(workerBootRaw, { loader: "js", minify: true, target: "es2020" }).code;

const cssRaw = load("src/ui/styles.css");
if (cssRaw.includes("@import") || /url\(\s*http/i.test(cssRaw)) throw new Error("CSS must not reference remote assets");
const css = transformSync(cssRaw, { loader: "css", minify: true }).code;

const appJsRaw = ["src/ui/dom.js", "src/ui/editorial.js", "src/ui/platform-ui.js", "src/ui/publish-ui.js", "src/ui/app.js"].map(load).join("\n");
const appJs = transformSync(appJsRaw, { loader: "js", minify: true, target: "es2020", charset: "utf8" }).code;

let shell = load("src/ui/shell.html").replace(/>\s*\n\s*</g, "><").trim();
for (const j of [mainEngine, workerBoot, appJs]) safeInline(j);
if (/src\s*=\s*"http|href\s*=\s*"http/i.test(shell)) throw new Error("shell must not reference remote assets");

shell = shell.replace("<!--BLUNTED:STYLES-->", () => `<style>${css}</style>`);
shell = shell.replace("<!--BLUNTED:ENGINE-->", () => `<script id="blunted-engine">${mainEngine}</script>`);
shell = shell.replace("<!--BLUNTED:WORKER-->", () => `<script>window.BluntedWorkerBoot=${JSON.stringify(workerBoot)};</script>`);
shell = shell.replace("<!--BLUNTED:EDITORIAL-->", () => "");
shell = shell.replace("<!--BLUNTED:APP-->", () => `<script>${appJs}</script>`);
shell = shell.replace("<!--BLUNTED:LICENSE-->", () => load("LICENSE").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));

if (shell.includes("BLUNTED:")) throw new Error("unreplaced placeholder in shell");

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, shell, "utf8");
console.log(`blunted: wrote ${outPath} (${Buffer.byteLength(shell, "utf8")} bytes)`);

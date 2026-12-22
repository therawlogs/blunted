# Architecture

Local readability, voice, formatting, and platform analysis plus opt-in desktop
publishing, shipped in two deliverables (portable HTML and Tauri desktop shell).

```
src/engine/        pure JS: no DOM, storage, clipboard, FS, or network
  counting.js      code-point, grapheme, and X weighted-length counting
  markdown.js      scope scanner → excludedRanges / headings / quotes
  syllables.js     exception table + vowel-group heuristic (approximate)
  tokenizer.js     Unicode word tokens with UTF-16 offsets
  segmenter.js     Intl.Segmenter + protections, deterministic fallback
  readability.js   ARI / FK / Coleman-Liau / SMOG + display + suppression
  config.js        Clear/Essay presets, engine/config versions, thresholds
  platform.js      built-in targets (General, X Post/Thread/Article, Ghost Post/Page)
  style-sample.js  local user-approved style sample suggestions
  rules/           helpers, passive, adverbs, sentences, voice (incl. oxford-comma), wordlists
  analyze.js       pipeline → {metrics, sentences, issues, …}
  index.js         public re-exports (source use only)

src/writer/        pure article blocks, editorial state, adapt/thread transforms, text-state
  adapt.js         platform draft adaptation helpers
  article.js       Markdown block scanning, section counts, validation, dismissal keys
  editorial.js     notes, cuts, keeps, preserves, checkpoints, alternatives
  text-state.js    CRLF/LF canonical text normalization

src/publish/       pure publish payload builder, SHA-256 helper, handoff formatters
  publish.js       PublishPayloadV1 (structurally excludes editorial), thread/Ghost/HTML export

src/ui/            browser UI with no external runtime assets
  shell.html       HTML skeleton with build placeholders (whitespace-collapsed at build)
  styles.css       system fonts, light/dark/system, forced-colors
  dom.js           shared DOM builders, safe file read, save/download helpers
  editorial.js     editorial inspector/drawer UI
  platform-ui.js   platform target switcher, X thread cards, adapt UI
  publish-ui.js    connector editor & publish dialog (desktop + portable handoff)
  app.js           state, backdrop renderer, issue list, storage adapter

scripts/build.mjs        deterministic concat + esbuild bundle → dist/index.html
scripts/bundle-tauri.mjs injects src-tauri/adapter.js for the desktop frontend
scripts/measure-typing.mjs disposable Chromium typing-latency harness
dist/index.html          generated portable artifact (not edited directly)

src-tauri/         Desktop shell (macOS + Windows, 0 Tauri plugins, rfd, target-gated keyring):
  adapter.js       shell-only bridge injected by bundle-tauri.mjs
  src/main.rs      22 IPC commands, menus, zoom, one-time legacy profile read
  src/library.rs   article validation, migration, atomic flushed writes, backups
  src/storage.rs   configured root checks, Clear outcomes (incl. legacy folders)
  src/clipboard.rs native clipboard text/HTML helpers
  src/publish/     mod.rs, crypto.rs (std-only HS256/HMAC/SHA-256), drivers.rs,
                   policy.rs (SSRF/DNS/IP checks), store.rs (connectors.json + keyring),
                   transport.rs (MockTransport + hardened CurlTransport)
tests/             node:test engine, writer, publish, profile, and UI regression fixtures
tests/support/     shared editorial-harness.js UI test fixture
docs/              formulas, rules, clarity, privacy, a11y, mac/win-release
```

Data flow: `textarea → debounce 150ms → (Blob Worker | main-thread fallback)
→ analyze({text, profile, overrides…}) → merge current-revision notes
→ render backdrop + score + issue list`.
Spelling uses host OS/browser `spellcheck="true"`. Revision counters discard
stale results and errors. The analysis engines never touch the DOM; the UI
coordinates checks and renders their results. No bundled WebAssembly engine or
dictionary is shipped.

Storage: the portable web adapter uses `localStorage` (one draft, `prefs`
including `prefs.personal`, and three rotating backups). The desktop adapter
loads any legacy draft and migrates it once into `articles/legacy-draft.json`;
the original stays untouched. Subsequent articles use stable random IDs,
independent JSON files, and three last-good backups. There is no title-derived
path and no central index to lose. Library loading scans article files and
backup-only identities. Unrecoverable articles block loading and saving rather
than disappearing from the library.

`src-tauri/src/library.rs` owns article validation, migration, atomic flushed
writes, and recovery (preserving the `editorial.version == 1` overwrite guard).
`src-tauri/src/storage.rs` checks configured roots, reports Clear outcomes, and
separates article durability from preference-save results. Native commands
serialize filesystem operations with `LIBRARY_LOCK` (never held across `.await`
or outbound I/O). UI saves use immutable snapshots and a promise queue; an old
acknowledgement cannot mark new edits saved. Switching waits for saving and
stops on failure. Native window close requests ask the UI to flush before
exiting. Abrupt process termination can still lose edits made since the last
successful autosave.

`src/writer/article.js` supplies pure Markdown block scanning, section counts,
structure notes, paragraph-scoped dismissal keys (memoized), and backup
validation. It is bundled into both the worker and main engine. The UI
invalidates in-flight analysis as soon as typing changes the text. Write, Review,
and Read toggle the same textarea without replacing its contents or native undo
history. Reading preview uses text nodes and a bounded set of local markup,
never raw HTML.

The desktop bridge uses `withGlobalTauri` and is injected only into the desktop
frontend. Portable HTML never includes native IPC, the multi-article library, or
network calls. Outbound direct publishing lives solely in `src-tauri/src/publish/`
behind the `native-publish` feature using hardened system `curl` (`CurlTransport`),
strict post-DNS SSRF/IP checks, and OS Keychain / Credential Manager secrets.
Backup import validates the entire file before writing, then imports articles
independently. Existing IDs can be skipped or copied, never silently replaced;
partial write failure reports how many articles were imported. Global settings
are optional on restore and pass through the existing allow-list sanitizer.

## Minimal workspace

The header opens tools on demand. Native dialogs host library and preferences;
the responsive inspector renders one active note. All-notes lists load in batches
without truncating the analysis results. Workspace preferences retain article ID,
selection, reading anchor, and scroll position independently from article saves.
Passage navigation measures wrapped textarea text with a styled mirror. Reading
uses local DOM nodes and source offsets, never remote image or link requests.
Prose export includes an optional headline and excludes application metadata.

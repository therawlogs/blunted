# Changelog

All notable changes to blunted will be documented here. Format follows
(loosely) Keep a Changelog.

## [2.2.2] - 2026-12-28

### Fixed

- Recognized Markdown closing backtick and tilde code fences before CRLF (`\r\n`) line
  endings followed by another line (`src/engine/markdown.js` `FENCE_RE` lookahead
  `(?=\n|$)` → `(?=\r?\n|$)`), preventing writing suggestions inside fenced code blocks
  and preventing YAML `---` inside fenced examples from splitting X threads while
  preserving exact UTF-16 offsets, with regression tests in `tests/engine.test.js` and
  `tests/platform-ir.test.js` (contributed by `@AlanQiang0418` in PR #19).

See [the v2.2.2 release record](docs/v2.2.2-release.md) for verification receipts and
remaining platform/human acceptance gates.

## [2.2.1] - 2026-12-24

### Fixed

- Added an inline SVG favicon in `src/ui/shell.html` to eliminate `/favicon.ico` HTTP
  404 requests when serving the portable build over HTTP.
- Refined the Ghost Post details drawer grid (`.meta-field` / `.meta-field-head`) with
  external `<label>` alignment, immediate live character counters (including after
  clicking **From title**), and a single-line right-aligned **From title** button.
- Replaced sticky centered notices in Review mode with an auto-dismissing `showNotice()`
  toast (`4,000 ms`, while persistent storage/recovery warnings remain visible)
  anchored in the bottom-left gutter at `>= 1040px` and top-right below the masthead
  on narrower viewports (`<= 1039px`), with `pointer-events: none`.
- Fixed X thread **Copy full thread** so `prefix-slash` (`1/2 ...`) and `prefix-dot`
  (`1. ...`) numbering are preserved as prefixes instead of appended at the end.

### Changed

- Optimized the analysis engine, writer helpers, and platform projection with hoisted
  regexes, `indexOf` guards, zero-alloc ASCII fast paths (`countWords`,
  `detectLanguage`, long-paragraph counting, lowercase-keyed syllable cache),
  binary-search range checks, monotonic cursors, and batched run emission — cutting
  20k-word `analyze()` median from `126.98 ms` to `74.65 ms` (`-41%`),
  `structureReport()` from `12.69 ms` to `2.50 ms` (`-80%`), and
  `evaluatePlatform(20k Ghost)` from `12.07 ms` to `3.16 ms` (`-74%`).
- Optimized UI runtime with lazy dismissal key calculation, `Set` for ignored rules,
  `Map` indexing for kept passages, single-loop closest-match selection,
  `DocumentFragment` batching across backdrop/outline/reading/thread renders, cached
  status slots, hidden backdrop/scroll/click guards, and `state.editorial` guards —
  lowering Chrome typing latency p50 from `2.0 / 2.8 / 6.1 ms` to
  `1.5 / 1.8 / 4.2 ms` (`1k / 5k / 20k` words).
- Moved blocking connector config loads and SHA-256 file hashing inside
  `spawn_blocking` across `blunted_connector_test`, `blunted_publish_dry_run`,
  `blunted_publish_execute`, and `blunted_cli_pick_and_hash` in `src-tauri/src/main.rs`.

See [the v2.2.1 release record](docs/v2.2.1-release.md) for verification receipts and
remaining platform/human acceptance gates.

## [2.2.0] - 2026-12-23

### Added

- **Platform targets (`Cmd/Ctrl+Shift+T`):** built-in **General**, **X Post**,
  **X Thread** (single buffer with `---` breaks, weighted 280-char counting,
  fold/break/overflow guides, and Read card preview), **X Article**, **Ghost Post**
  (auto-slug and frontmatter), and **Ghost Page** targets. Adds a **Platform** review
  pass separating blockers from advisories, plus **Adapt for platform…** linked draft
  creation without altering the source manuscript.
- **Personal voice & formatting (`Settings → Review`):** two-layer author voice
  settings covering identity, voice words, avoid words, house-style replacements,
  formatting rules (quotes, em-dashes, Oxford comma, bullet markers), sign-off/CTA
  snippets, and sample-based style learning requiring writer approval.
- **Opt-in direct publishing (`Cmd/Ctrl+Shift+P`, `Settings → Connectors`):** desktop
  publishing to **Ghost** (Admin API HS256 JWT, draft-first with conflict checks),
  **X** (OAuth 1.0a static keys, 2-step live confirmation, partial-thread resume),
  any **HTTPS Webhook** (HMAC-SHA256 signed), and SHA-256-pinned **Local CLI**
  executables. Remains offline by default with zero Blunted servers, secrets in OS
  Keychain / Credential Manager, and private `editorial` material structurally
  excluded from payloads. Portable HTML stays air-gapped with one-click Rich HTML,
  thread text, frontmatter Markdown handoff, and publish receipt logging.
- Embedded the full `MITNC-1.0` license notice inside **Settings → Library → About
  blunted → License (MITNC-1.0)** via `src/ui/shell.html` and `scripts/build.mjs`.
- Added `website/public/robots.txt` blocking Anthropic crawlers (`ClaudeBot`,
  `Claude-Web`, `Claude-User`, `Claude-SearchBot`, `anthropic-ai`).
- Added tag-triggered `.github/workflows/release.yml` to verify cross-OS
  deterministic portable HTML and attach packaged macOS/Windows installers, portable
  `index.html`, and unified `SHA256SUMS.txt` directly to GitHub Releases.

### Changed

- Switched original blunted code from proprietary (`UNLICENSED`) to the **MIT + NO CLAUDE
  License (`MITNC-1.0`, SPDX `LicenseRef-MITNC-1.0`)** (source-available, not OSI Open
  Source) and made `therawlogs/blunted` public on GitHub. Updated package metadata,
  repository docs, and the website to reflect public source availability and `MITNC-1.0`.
- **Footprint & performance optimization (Profile 2b):** replaced the bundled Harper
  3.0.0 WASM binary with native OS `spellcheck="true"` plus local Clarity, Voice,
  Structure, and Platform rules (portable `dist/index.html` reduced from `27.86 MB`
  to `~312 KB`; macOS DMG `~1.5 MiB` and Windows NSIS `~1.2 MiB` vs `~11 MB`).
  Removed all Tauri plugins (`0` plugins, `6` unique direct Rust crates, native `rfd`,
  native macOS `NSPasteboard` / Windows `CF_HTML` clipboard, hardened `CurlTransport`,
  `opt-level = "z"` / fat LTO); trimmed npm dependencies to `0` prod / `1` dev
  (`esbuild`); added fast-path ASCII/punctuation X weighted counting (`~6×` faster)
  and lazy/binary-searched `analyze()`; pruned checked-in installers, historical
  `docs/evidence/`, and unused `icon-1024.png`.

See [the v2.2.0 release record](docs/v2.2-release.md) for verification receipts and
remaining platform/human acceptance gates.

## [2.1.0] - 2026-12-07

### Added

- Show live selection word counts (`selected of total words`) in the status bar while
  text is selected in Write or Review mode.
- Add interactive category count pills in the Review inspector, synced with Review
  Options (including `Sentence length`, `Paragraph`, and `Length`), plus subtle
  category badges in the All notes list.
- Add a per-article **Ignore rule in article** action on review notes (for Clarity,
  Structure, and bundled Harper proofreading rules) with one-click restoration lists in
  Review Options and Settings → Review, and include ignored rules in settings export/import.

### Fixed

- Wire the **Words to ignore** and **Words in my voice** inputs in Settings → Review so
  edits take effect immediately, deduplicate case-insensitively, cap at 300 entries, and
  persist with the article.
- Fix macOS desktop Print by exposing `print()` (`blunted_print`) on the Tauri bridge
  instead of calling an undefined `invoke` helper.
- Fix **Reset all dismissal decisions…** to clear v2.0 occurrence-specific `keeps`
  alongside legacy dismissals.
- Align Advanced Review Settings threshold validation in the UI with `editorial.js` and
  `library.rs` (`yellowGrade` 1–30, `redWords` 8–150, `redGrade` 2–35) so out-of-range
  values are rejected cleanly instead of blocking saves.
- Route desktop **Export settings…** through the native Save dialog (`saveFile`).
- Keep presentation-only preference changes (theme, font, size, line spacing, WPM)
  separate from article saves so they do not rewrite untouched articles or rotate
  article backups, and eliminate duplicate analysis/save triggers on rule toggles.
- Preserve distinct exclusion kinds in `scanDocument()` / `mergeRanges()` so fenced
  code blocks and reference definitions adjacent to headings—as well as inline code,
  HTML tags, and link destinations inside headings—stay protected from Harper
  proofreading while Setext headings remain fully excluded from readability counts.
- Fix passive-voice detection to avoid overlapping duplicate spans (`has been sent` +
  `been sent`), skip active negative perfects (`hasn't written`) and modal + `-ed`
  verbs (`will need`, `can proceed`), and catch adverbs before `be`/`been`.
- Fix adverb/intensifier rule gating so ignoring `adverb` does not silence
  `intensifier`, and remove the duplicate `in the event that` entry from `SIMPLER`.

### Changed

- Include prior post-v2.0.0 improvements on `main`: engine/bundler/Tauri shell
  refinements, bounded canonical Undo history, `_italic_` / `__bold__` Read preview
  support, native `openFile` integration, `targetGrade` up to 35, and smaller Windows
  NSIS packaging using the WebView2 `downloadBootstrapper`.

See [the v2.1.0 release record](docs/v2.1-release.md) for verification receipts and
remaining platform/human acceptance gates.

## [2.0.0] - 2026-11-02

- Add private passage and article notes, a next-step note, explicit saved cuts,
  named checkpoints, occurrence-specific Keep decisions, and positive Preserve
  annotations.
- Add three focused review passes and one writer-authored alternative experiment
  per article, with stale-source protection and previewed, undoable Apply.
- Repair supported sentence and opening alternatives and make paragraph breaks
  writer-selected. Ambiguous wording remains advice without executable edits.
- Add complete working-copy export/import and preserve editorial material through
  article saves, backups, recovery, private sessions, and the portable edition.
- Keep Write quiet and ordinary Read, Copy, Print, Markdown, and text outputs free
  of private working material.

Release limitations and still-pending independent acceptance are recorded in
[the v2.0 release record](docs/v2.0-release.md).

## [1.2.1] - 2026-10-31

- Add genuine native whole-interface zoom, including 200% and Actual Size reset.
- Improve placeholder contrast in light and dark themes.
- Keep Clear confirmation in one accessible modal with a named warning, visible
  Cancel focus and safe cancellation/focus restoration.
- Clear stale autosave and preferences error notices after successful recovery,
  preserve unrelated notices, and expose the underlying reason for save failures.
- Expand the Mac acceptance ledger while keeping Windows, clean-Mac and
  independent-writer requirements separate.

## [1.2.0] - 2026-10-27

- Bundle Harper 3.0.0 for fully offline English spelling, grammar and punctuation
  checking. Preview alternatives, Apply individual undoable edits, keep intentional
  words for an article, and choose among five English varieties in Settings.

- Preview the original and proposed text before applying supported Clarity edits
  or Structure heading-level corrections. Edits stay offline and use native Undo;
  stale suggestions cannot change newer writing.
- Group settings into Appearance, Review and Library, with advanced review controls,
  separate destructive data controls and visible settings-save feedback.
- Preserve CRLF heading recognition and formatting in Structure review.
- Require an explicit in-app confirmation before clearing local data, and keep
  closing after Clear from recreating preferences.
- Reconcile published v1.1.0 artifacts with the remaining acceptance ledger;
  record additional local verification without claiming clean-machine acceptance.

## [1.1.0] — 2026-10-26

### Fixed

- Keep writing and export available when the selected library disappears, with
  an explicit retry that preserves the active article and editing position.
- Recover Review and Outline after analysis errors without exposing stale notes
  or changing writing, and retry analysis on the next edit.
- Report complete, partial and failed Clear outcomes accurately; preserve writing
  after incomplete clearing and prevent pending saves from recreating cleared data.
- Keep confirmed backup imports stable through asynchronous saves, preserve
  originals and report exact imported/skipped counts and preference outcomes.
- Preserve the last valid portable draft through corrupt saves and storage-quota
  failures, and distinguish saved articles from failed preference writes.
- Keep the native window open after a final preferences-save failure until retry
  succeeds or the writer explicitly exits without saving preferences.

### Changed

- Embed the offline WebView2 installer in new Windows packages instead of the
  network bootstrapper. Disconnected Windows installation remains unverified.

### Removed

- Unused renderer filesystem-plugin access. Selected-folder persistence and
  explicit native exports continue through the intended custom commands.

## [1.0.0] — 2026-10-21

- Article-first redesign: one header, stable 42rem prose column, title above
  text, quiet save footer and tools grouped under More.
- Single-note review inspector, active passage highlighting, complete incremental
  findings list and individual dismissal recovery. Remove bulk replacements.
- Independent navigation preferences, reading anchors, wrapped-passage scrolling,
  faithful numbering, omitted-image labels and headline-aware prose exports.

- Desktop article library with independent stable-ID files, legacy migration,
  recovery, search, rename, trash/restore and explicit library backup/restore.
- Quiet drafting, Markdown shortcuts, heading outline and safe reading/print
  preview. Clear/Essay remain writing profiles, separate from reviewers.
- Clarity and Structure reviews with passage actions, paragraph-scoped
  dismissals and immediate invalidation of stale analysis.
- Serialized save snapshots, failed-save switching protection and native
  close/quit-time flushing. Correct desktop bridge configuration and move
  blocking file/folder dialogs off the UI thread. Portable HTML remains a single-draft editor.
- See `docs/article-workspace.md` for validation and remaining acceptance gates.

## [0.1.6] — 2026-10-16

- Configure Tauri ad-hoc code signing for the macOS app bundle and verify the
  signature inside the DMG in CI. The downloaded DMG app passes strict deep
  signature verification. v0.1.5 was withdrawn and its tag remains unchanged.
- Carry forward v0.1.5 profile, writing-mode, and autosave changes. Clean
  machine installs and the 0.1.4 upgrade check remain pending.

## [0.1.5] — withdrawn 2026-10-16

- Add editable Clear and Essay profiles, per-rule strictness, personal voice
  words, and reviewed sample-based suggestions.
- Write mode hides review metrics and the review rail. Autosave stays enabled
  by default; desktop first run selects a persistent local folder and names
  drafts from their first line.
- README leads with a paste-and-flag example. The GitHub release was withdrawn
  after the macOS app failed signature verification and Gatekeeper blocked it
  with a damaged-app alert. Do not install or run v0.1.5. Its tag will not be
  moved or reused. The Mac DMG was unsigned and not notarized; the Windows
  installer was unsigned.

## [0.1.4] — 2026-10-15

- Startup: reproduced the exception against the original app and shell:
  the app registered a `change` handler on `filePick`, but the shell omitted
  that element, throwing before `keydown` and the remaining handlers were
  registered. Add the missing file picker, register shortcuts before control
  wiring, and isolate preference/control initialization. A regression
  reproduces the missing-control exception and confirms F2 remains registered.
- Mobile: the Notes jump leaves room below the sticky header for the Notes
  heading and category chips.
- README and app metadata describe offline writing and include a real
  application screenshot.
- Release docs record generated artifact hashes separately from clean-machine
  install results, which remain for the owner to complete and record.

## [0.1.3] — 2026-10-14

- Highlights by problem type: passive, adverb, wordy, simpler, and repeated
  each get their own underline colour + style, with a matching legend and
  category-coloured note labels.
- Notes: category summary chips above the list (`2 passive, 3 wordy…`),
  tap to filter (highlights + list); clicking a highlight jumps to its note.
- Grade: explicit early estimate from ~30 prose words with the grade-8
  target marked on a meter (steady estimate still 100+ words / 5+ sentences).
- Layout: slim sticky top bar, primary Copy button, merged Download menu
  (.md / .txt), mobile `Notes` chip jumping to the list.
- Fixes: one-click remove for adverbs/intensifiers (space-aware), keep-first
  fix for repeated words, plus `Apply all safe fixes` (wordiness, simpler,
  repeated — bulk rechecks each, undo stepwise).
- Rail: quick per-rule toggles (Passive/Adverb/Wordy/Simpler/Repeated) kept
  in sync with Preferences; `F2` / `Shift+F2` steps notes; editor defaults
  to serif.
- Release state: Mac/Windows builds stay unsigned — signing needs a paid
  membership the project will not take (see `docs/mac-release.md`).

## [0.1.2] — 2026-10-05

- Fix rule overrides: `applyOverrides` now correctly handles flat rule overrides
  from Preferences UI toggles (such as passive voice, adverbs, simpler words).
- Fix preset customization detection: non-preset preferences (e.g. `readingWpm`,
  `excludeQuotes`) no longer mistakenly trigger "preset customized" state.
- Accessibility / Color contrast: increased muted text contrast (`--muted: #6b655b`)
  in light theme to achieve 5.49:1 (exceeding WCAG AA 4.5:1 requirement).
- Regression tests: added automated tests for flat and nested rule overrides.

## [0.1.1] — 2026-10-01

- Single clarity preset: Essay/Social/Message/Email/Research modes removed
  (config v2). Legacy mode ids map to `clear`; old drafts migrate without
  rewrites. Email greeting/sign-off/subject notes, Social character budget,
  and Message paragraph-count notes removed with their modes.
- Windows x64 support: NSIS per-user installer (`embedBootstrapper`
  WebView2, +~1.8 MB), `win-build.yml` CI, zipped setup installer `.zip` alongside
  `-setup.exe`, `docs/win-release.md`. Unsigned forever (free).
- Windows correctness: CRLF normalized on open, reserved filenames
  (`CON`/`PRN`/`AUX`/…) sanitized on save, release size profile
  (`lto`, `opt-level="s"`, `strip`) in `src-tauri`.
- No-sync affirmed: manual export is the sync story; docs updated.
- Data safety: 3-slot backup rotation (web + desktop shells) that actually
  restores — unreadable saves fall back to the newest working backup with a
  visible "Recovered from backup" notice. Fixed desktop shells never
  restoring drafts (async IPC load mishandled as sync). Stored prefs are
  now allow-list sanitized on load/import.
- Export: optional title/date front-matter on `.md` download (off by
  default), Download `.txt`, Print via a print-only sheet (textareas print
  empty), settings export/import (`blunted-settings.json`) as the manual
  carry-your-settings path. Fixed NSIS `installMode` value (`currentUser`).
- Find in document: in-page search bar (Cmd/Ctrl+F, Enter/Shift+Enter,
  counts, prev/next), wired to the desktop Find menu. Shortcuts: Cmd/Ctrl+S
  downloads `.md` (browser; the shell menu owns it there).
- Comfort: editor font (system/serif/mono) + line spacing
  (compact/comfortable/roomy), sentence count in the status line,
  undo-preserving one-click fixes and paste (`setRangeText` before the
  value-splice last resort).
- Layout: status line + highlight legend moved above the editor (glanceable
  while writing) instead of below it.
- Build/CI: `npm ci` in all workflows, explicit test-file list (Node 22
  rejects a bare directory arg), LF checkouts enforced (`.gitattributes`)
  plus a deterministic-rebuild check — the portable HTML is byte-identical
  across macOS local + CI builds.

## [0.1.0] — 2026-09-30 (planned)

- Initial development preview: pure-JS analysis engine (ARI primary,
  Flesch-Kincaid + Coleman-Liau details, Research-only SMOG), five presets,
  offline single-file `dist/index.html` (textarea + backdrop, issue list,
  Copy/Download only), unsigned Tauri v2 Apple-Silicon shell scaffold.
- Known gaps: no Mac screenshot yet; Mac bundle not built/tested on a clean
  machine; Find menu focuses the editor (no in-page find UI); no worker
  fallback test in a real browser yet.

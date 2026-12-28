# blunted — offline writing clarity for Mac and Windows

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

Write essays, explainers and opinion pieces entirely offline. Draft in Markdown,
organize with an outline, read a clean preview, then choose a focused
review. Keep your voice: notes are prompts for your judgment, and changes require
an explicit action. No accounts, network, telemetry or sync — forever free.

The desktop source now includes a small local article library: create, search,
rename, move to trash and restore. Each article saves independently with rotating
backups. Export individual articles or back up the whole library. Portable HTML
keeps its single-draft workflow. These features ship in v1.0.0; older builds do not include them. See [the article workflow and acceptance status](docs/article-workspace.md).

v1.1.0 adds recovery and persistence repairs. See the
[implementation evidence and remaining acceptance](docs/implementation-evidence-2026-10-26.md)
and [v1.1.0 notes and local app cleanup](docs/v1.1-release.md).

The **v1.2.0 release** originally introduced English spelling and grammar checking
powered by bundled Harper; see historical [offline proofreading and verification](docs/offline-proofreading.md)
and [v1.2.0 release status](docs/v1.2-release.md). Current source replaces the
embedded Harper WASM bundle with native OS `spellcheck="true"` plus local
Clarity, Voice, formatting (including Oxford comma), and Platform rules — zero
runtime downloads and a single-file portable app around ~300 KB.

v1.2.1 improves placeholder contrast, adds native whole-interface zoom, repairs
Clear confirmation accessibility and removes stale autosave errors after recovery.
See [v1.2.1 notes and verification limits](docs/v1.2.1-release.md).

v2.0.0 adds the **core writing workflows**:
private notes and a next step, explicit saved cuts, named checkpoints,
occurrence-specific Keep decisions, positive Preserve annotations, and one
writer-authored alternative per article. Proofread, Clarity and Structure are
separate passes. Supported sentence/opening changes require previews; paragraph
breaks require a writer-selected boundary. Both editions can export and import
a complete working copy containing private editorial material.

See [the implementation](docs/core-writing-implementation.md),
[requirement-by-requirement evidence and open gates](docs/core-writing-evidence.md),
and [v2.0.0 release limitations](docs/v2.0-release.md). The owner authorized
publication with Windows native and independent human acceptance still pending.

**v2.1.0** adds selection word counts in the status bar,
interactive Review category count/filter pills, and per-article rule ignoring with
one-click restoration in Review Options and Settings → Review. It also fixes Settings
vocabulary inputs, macOS native Print, v2.0 Keep dismissal resets, profile threshold
validation, desktop settings export, Markdown heading/code proofreading boundaries,
and passive-voice false positives/duplicates. See [the v2.1.0 release record](docs/v2.1-release.md).

**v2.2.0** transitions original blunted code to the source-available
**MIT + NO CLAUDE (`MITNC-1.0`)** license, adds X and Ghost platform targeting
(`Cmd/Ctrl+Shift+T`), two-layer personal voice settings, and opt-in direct publishing
(`Cmd/Ctrl+Shift+P`) alongside air-gapped portable handoff. It also removes the
bundled Harper WASM binary in favor of native OS `spellcheck="true"` plus local rules,
shrinking portable `dist/index.html` to `~312 KB` and desktop installers to `~1.5 MiB`
(macOS) / `~1.2 MiB` (Windows) with zero Tauri plugins. See
[the v2.2.0 release record](docs/v2.2-release.md).

**v2.2.1** adds UI polish and a full-stack performance pass: inline SVG favicon
(no `/favicon.ico` 404s), aligned Ghost Post details drawer with a single-line
**From title** button and live slug counter, non-overlapping auto-dismissing
bottom-left toasts, X thread prefix-numbering copy fix, faster engine/UI runtime
(`20k`-word `analyze()` `-41%`, `structureReport()` `-80%`, Chrome typing p50
`1.5 / 1.8 / 4.2 ms`), and `spawn_blocking` hygiene in the desktop shell. See
[the v2.2.1 release record](docs/v2.2.1-release.md).

**v2.2.2** fixes Markdown closing backtick/tilde code-fence recognition before CRLF
line endings (`src/engine/markdown.js`, contributed by `@AlanQiang0418` in PR #19),
preventing writing suggestions inside fenced code blocks and stopping YAML `---`
inside fenced examples from splitting X threads while preserving exact UTF-16 offsets.
See [the v2.2.2 release record](docs/v2.2.2-release.md).

Find (Cmd/Ctrl+F), bold/italic (Cmd/Ctrl+B / Cmd/Ctrl+I), and next/previous
review note (F2 / Shift+F2) work from the keyboard. New articles start in Write
mode. Preferences remain available while drafting.

![blunted app screenshot](docs/images/blunted-minimal-write.png)

## Paste and flag

Paste this sentence into the editor:

> It is important to note that the report was written in order to utilize the new method.

Review mode flags possible wordiness, passive voice, and a phrase to
reconsider. These are prompts for your judgment, not automatic corrections.

## Profiles and controls

Choose Clear for general prose or Essay for longer essays, and configure your
personal identity, voice words, avoid words, house-style replacements,
formatting preferences (quotes, em-dashes, Oxford comma, bullet markers),
sign-off/CTA snippets, and sample learning in **Settings → Review**. Sample
suggestions require your approval. A highlight means **review**, not wrong. See
`docs/clarity.md`.

## Platform targets & opt-in direct publishing

Pick a writing target (`Cmd/Ctrl+Shift+T`) from the built-in targets:
**General**, **X Post**, **X Thread** (single buffer with `---` breaks and
weighted 280-char counts), **X Article**, **Ghost Post**, or **Ghost Page**.
Review includes a dedicated **Platform** pass separating blockers from
advisories, plus **Adapt for platform…** to create linked drafts without
changing the source.

In the **desktop app**, configure opt-in connectors in **Settings → Connectors**
and publish (`Cmd/Ctrl+Shift+P`) to **Ghost** (Admin API HS256 JWT, draft-first
with conflict checks), **X** (OAuth 1.0a static keys, 2-step live confirmation,
partial-thread resume), any **HTTPS Webhook** (HMAC-SHA256 signed), or a
SHA-256-pinned **Local CLI** executable. Blunted stays offline by default with
zero Blunted servers, secrets stay in OS Keychain / Credential Manager, and
private `editorial` material is never included in publish payloads. The portable
HTML build stays completely air-gapped with one-click Rich HTML, thread text,
and frontmatter Markdown handoff.

## Download & run

Get [blunted v2.2.2](https://www.useblunted.com/) or download directly from
[GitHub Releases](https://github.com/therawlogs/blunted/releases/latest): Mac Apple
Silicon DMG, Windows x64 installer, or portable `index.html`. Checksums, CI artifact
links, and publication details are in [the v2.2.2 release record](docs/v2.2.2-release.md).

The Mac app is ad-hoc signed, without Developer ID signing or notarization.
The Windows installer is unsigned. Compare downloads against the published
SHA-256 checksums on [the v2.2 release page](https://www.useblunted.com/release-v2.2.html)
and in [the v2.2.2 release record](docs/v2.2.2-release.md). See [Mac details](docs/mac-release.md) and
[Windows details](docs/win-release.md) for platform limitations.

For portable HTML, download `index.html` and open it locally in your browser.
Desktop first run asks for a local save folder; that choice persists across
updates. All writing and review runs offline. The desktop edition includes the
article library; portable HTML keeps one draft.

Clean-machine offline installation and independent writer acceptance remain
pending; see [validation](docs/minimalism-validation.md). v0.1.5 remains withdrawn.

## Offline / privacy (with limits)

Analysis runs on-device; there is nothing to phone home to. Draft recovery
(localStorage on web, independent article files in a chosen local folder on desktop) is convenience storage —
a 3-slot rotating backup restores automatically with a visible notice —
**not** encrypted sync. Anyone with device access may read it. There is
no sync. Ordinary `.md`/text/Copy/Print output contains the manuscript only.
The candidate's complete `.blunted.json` working copy and library backup also
contain private notes, cuts, checkpoints and alternatives. Copy those files
deliberately when you want to retain the full working state. Details: `docs/privacy.md`.

## Build from source

```sh
node --version   # >= 20
npm ci           # install esbuild dev dependency (0 production npm deps)
npm test         # engine, writer, publish, and UI regression fixtures
npm run build    # -> dist/index.html (~300 KB single-file portable app)
```

Mac shell (Apple Silicon; needs Xcode Command Line Tools + Rust):

```sh
npm run build:tauri:mac
```

Windows shell (x64; needs MSVC + Rust — or use CI):

```sh
npm run build:tauri:win
```

## Scores and detectors — read this

- Grades are **estimates from surface counts** (ARI primary; Flesch-Kincaid
  and Coleman-Liau as details). They don’t know your reader, argument, or
  whether a term is necessary. Below 100 words / 5 sentences the steady grade
  is suppressed; an explicit early estimate shows from ~30 words with the
  selected profile target marked (Clear starts at grade 8; Essay at 12).
- **English-first.** Other scripts stay editable and export intact, but
  English scores/rules are suppressed for clearly non-English input. French
  and other languages may come later; the engine stays English-only for now.
- Detectors are heuristics with documented false positives (`docs/rules.md`).
  Spelling uses your OS/browser `spellcheck="true"` support alongside local
  Clarity, Voice, formatting, and Platform rules; blunted does not add semantic
  rewrites, tone judgment, or citation checking.
- blunted itself makes no AI requests. Where your OS offers system writing
  tools (right-click in the editor), they remain available — they run under
  your OS vendor's policy, not blunted's, and blunted sends nothing itself.

## Non-goals

Generative AI, translation, factual checking, plagiarism,
collaboration, citation management, rich text, accounts, sync,
publishing, analytics, subscriptions, update checks, browser extensions,
Linux binaries, code signing / Store distribution.

## License

Original blunted code is licensed under the **MIT + NO CLAUDE License (`MITNC-1.0`,
SPDX `LicenseRef-MITNC-1.0`)** — MIT-style permissive terms for everyone except
Anthropic, PBC (source-available, not OSI Open Source); see [`LICENSE`](LICENSE).
Official installers are distributed through https://www.useblunted.com and GitHub Releases. See
[third-party notices](THIRD_PARTY_NOTICES.md). Contributing:
`CONTRIBUTING.md`. Security: `SECURITY.md`.

## Website

The standalone marketing/download site lives in [`website/`](website/README.md) and is deployed at https://www.useblunted.com. Vercel publishes only its static public files (including `website/public/robots.txt`, which disallows Anthropic crawlers per `MITNC-1.0`), with no Rust or desktop build. See the website README for root-directory settings.

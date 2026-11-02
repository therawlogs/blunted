# Core writing evidence ledger

**Date:** 2 November 2026. **Contract baseline:** `07e95ca50955a8ec60033bb578646b420f8ca80f` plus existing uncommitted sentence-suggestion work. **Overall state:** v2.0 release candidate; contract completion is not certified. Final integrated local checks passed, while native platform and independent human acceptance remain open.

**Release exception:** After the open gates were explained, the owner explicitly authorized publishing v2.0 with pending gates disclosed. The owner will check Windows; Mac verification is assigned to the implementation agent. No unrun gate is reclassified as passed by this decision.

The implementation description is [core-writing-implementation.md](core-writing-implementation.md). This ledger records exercised cases and remaining obligations. Passing a fixture means that fixture passed in the stated environment. It is not native-platform, accessibility, editorial or writer acceptance.

## Status vocabulary and environments

The contract states are **Not started**, **Implemented—unverified**, **Locally verified**, **Platform accepted**, **Human accepted**, **Blocked** and **Failed**. Each requirement below has a local state and explicit remaining gates. A locally verified case does not promote its whole requirement to platform or human acceptance.

| Environment | What was exercised | What it cannot establish |
| --- | --- | --- |
| N | Node tests of real source modules. | Native Undo, focus, actual browser layout, printing or hardware responsiveness. |
| U | Node synthetic DOM/controller harness executing the actual app and desk scripts, with mocked native editing, IPC, storage and file readers. | Real browser/native editing APIs, IME behavior, assistive technology or print pagination. |
| R | macOS Rust tests with locked offline dependencies and disposable temporary library directories. | Windows filesystem behavior, installed-app native dialogs or renderer IPC acceptance. |
| B | Execution of freshly emitted main-thread, analysis-worker and bundled proofreading-worker artifacts in Node VM contexts. | A native webview, actual browser UI or the absence of every possible runtime network request. |
| P | Actual browser/native interaction receipts, when separately recorded below. | Any untested platform/device or independent human workflow. |

Source fixtures are permanent evidence locations; session command receipts are under [evidence/core-writing-2026-11-02/](evidence/core-writing-2026-11-02/). The final integrated local check and partial actual-browser observations are recorded below; native and human acceptance remain separate. Older receipts elsewhere in `docs/evidence/` are historical and are not reused as acceptance here.

## Local check receipts

| Check | Observed state at this documentation pass | Evidence |
| --- | --- | --- |
| Model tests | 16 passed, including settings capture/validation, duplicate anchors and complete copy/checkpoint round trips. | [editorial.test.js](../tests/editorial.test.js) and focused receipt below. |
| Native tests | 17 passed in the recorded rerun with `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml`; metadata read/write/recovery fixtures use disposable directories. | [library.rs tests](../src-tauri/src/library.rs), [Rust receipt](evidence/core-writing-2026-11-02/rust-tests.txt). |
| Native development check | `cargo check --locked --offline --manifest-path src-tauri/Cargo.toml` passed on the integrated source. | [Cargo check](evidence/core-writing-2026-11-02/cargo-check.txt). |
| Focused model/UI/sentence/text-state run | 84 passed after additional regression coverage. Earlier run: 68 passed, 1 failed because it expected CRLF inside the LF-normalized textarea display. The corrected fixture asserts LF display and exact canonical CRLF export. | [Passing focused receipt](evidence/core-writing-2026-11-02/focused-tests.txt), [initial failure](evidence/core-writing-2026-11-02/focused-tests-before-crlf.txt). |
| Emitted-artifact execution | 3 passed: newly built main/analysis worker parity, complete private-data round trip, and emitted Harper WASM execution with external fetch refused. | [Runtime receipt](evidence/core-writing-2026-11-02/bundle-runtime-tests.txt), [bundle-runtime.test.js](../tests/bundle-runtime.test.js). |
| Isolated macOS debug candidate | Locked/offline native debug build, isolated QA packaging and ad-hoc signature verification passed. Identifier: `app.blunted.core-writing-qa-20261102`. A later partial native UI run exercised Apply/Undo and Read/Write with synthetic prose. | [Artifact hashes](evidence/core-writing-2026-11-02/native-artifact.json), [native UI observations](evidence/core-writing-2026-11-02/native-ui.md), [build](evidence/core-writing-2026-11-02/native-build.txt), [packaging](evidence/core-writing-2026-11-02/native-package.txt). No notarization or complete runtime acceptance. |
| Full Node suite; portable build; native frontend bundle | The initial integrated `npm test` passed 237/237; after the v2 modal edit repair, `npm test` passed 239/239 and both frontend builds completed again. | [Initial Node receipt](evidence/core-writing-2026-11-02/node-tests.txt), [v2 Mac UI and repair observations](evidence/core-writing-2026-11-02/v2-mac-ui.md). |
| Whitespace/source diff | Whole-tree `git diff --check` and `git show --check HEAD` passed. | Current implementation session. |
| Synthetic anchoring timing | 63,490 UTF-16 characters, 100 notes and 20 full checkpoints; 30 end insertions: about 6.0 ms median and 6.7 ms p95 in Node. | Session benchmark; no persisted benchmark artifact and no baseline/browser comparison. This is diagnostic only. |

## Requirement scenarios

### R01 — Sentence alternatives

**Requirement state: Implemented—unverified.** Listed mechanical cases are locally verified; human editorial and real-platform Apply/Undo/IME acceptance are open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| S01: Analyze the supported report-review sentence; inspect complete replacement and word sequence. | N | Proposed `, but ` → `. But `; all lexical words/connectors retained. Passed. | [sentence-suggestions.test.js](../tests/sentence-suggestions.test.js), first two tests. Mechanical preservation does not establish intended meaning. |
| S02: Run question, exclamation, assumption, denial, wish, qualifier and testimony challenge inputs below. | N | Length findings may remain; no generated structural replacement. Passed. | Same file, named `withhold structural Apply` cases. |
| S03: Nested/unclosed quotation marks, multi-sentence quotations, contractions, code, links and emphasis. | N | Uncertain/protected passages abstain; in-word apostrophe remains prose. Passed. | Same file, quote scope, markup and apostrophe tests. Curated parsing cases only. |
| S04: Hold an old Apply callback, edit prose/title or begin composition, then invoke it; force unavailable undoable editing. | U | Stale/composing edits refused; rejected edit preserves text/selection. Passed in synthetic harness. | [analysis-portable.test.js](../tests/analysis-portable.test.js), stale/IME/unsupported-edit cases. Real IME and native Undo remain open. |
| S05: Execute supported/abstaining cases through built main and worker bundles. | B | Identical results, proposal confidence separate from finding confidence. Passed. | [bundle-runtime.test.js](../tests/bundle-runtime.test.js), [runtime receipt](evidence/core-writing-2026-11-02/bundle-runtime-tests.txt). |

### R02 — Optional openings

**Requirement state: Implemented—unverified.** Local proposal tests pass; native editing and independent editorial review remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| O01: Remove supported opening before `eBay`, `iPhone`, `NASA`, uppercase prose, `élan`, a protected lowercase name and intentional lowercase prose. | N | Exact expected capitalization/spacing; case-sensitive names retained. Passed. | [sentence-suggestions.test.js](../tests/sentence-suggestions.test.js), filler cases. |
| O02: Both tag questions below, quoted opening, unsupported identifier and a filler phrase inside another sentence. | N | Advice without executable removal. Passed. | Same file, dependent tags/quoted openings and full-sentence filler tests. |
| O03: Preview deletion, reject stale or failed native edit. | N/U | Previewed neighboring whitespace is the edit boundary; failure retains the original. Passed in fixtures. | [article.test.js](../tests/article.test.js), [analysis-portable.test.js](../tests/analysis-portable.test.js). Actual platform behavior remains open. |

### R03 — Writer-selected paragraph breaks

**Requirement state: Implemented—unverified.** Local boundary generation and controller cases pass; actual selection/Undo remains open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| P01: Six-sentence paragraph; inspect all five boundaries, select beginning/middle/late positions. | N | Reading order, no default fix, all prose unchanged except boundary whitespace. Passed. | [sentence-suggestions.test.js](../tests/sentence-suggestions.test.js). Leaving selection empty produces no edit. |
| P02: Multi-sentence quotes, emphasis/link Markdown, emoji and CRLF paragraphs/document convention. | N | Protected boundaries withheld; eligible Unicode/CRLF proposals retain surrounding content. Passed. | Same file, paragraph CRLF/quote/Markdown cases. |
| P03: Choose a boundary, type before Apply, then invoke old callback; preview and apply a current choice. | U | Stale change refused; selected current paragraph previews and saves. | [analysis-portable.test.js](../tests/analysis-portable.test.js), Structure paragraph test. A browser candidate was also exercised; see [browser receipt](evidence/core-writing-2026-11-02/portable-browser.md). Final-source repeat remains open. |

### R04 — Quiet drafting and Read/Print

**Requirement state: Implemented—unverified.** Synthetic view/output checks and a 16-page browser Print output pass; native/platform accessibility gates remain incomplete.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| V01: Switch Write → Review → Read → Write with selection and scroll; reopen saved Read view. | U/P | Same textarea node/text/caret/position retained; view preference restored in synthetic tests. In the QA macOS app, Read → Write retained Cmd+Z for normally typed prose after Apply. | [workspace.test.js](../tests/workspace.test.js), [native UI observations](evidence/core-writing-2026-11-02/native-ui.md). Native selection, scroll, IME and restart were not measured. |
| V02: Populate private notes, next step, cuts, checkpoint and alternative with sentinels; invoke all ordinary outputs. | U/N/P | Read/Copy/Markdown/text/Print contain no private sentinel in fixtures; headline preference controls title. Native Read showed canonical title/body without a saved private note sentinel. | [editorial-ui.test.js](../tests/editorial-ui.test.js), output sentinel case; [article.test.js](../tests/article.test.js), [native UI observations](evidence/core-writing-2026-11-02/native-ui.md). Other native outputs remain open. |
| V03: Headings, ordered/unordered lists, code, long paragraphs and Unicode over multiple printed pages; keyboard, narrow/wide, 200% zoom, themes and screen reader. | P | Expected no clipping, reachable controls and preserved editing position. Not yet accepted for this candidate. | Actual browser print was observed for 16 pages; full accessibility, native and 200% zoom acceptance remain open. See [browser receipt](evidence/core-writing-2026-11-02/portable-browser.md). |

### R05 — Private notes and next step

**Requirement state: Implemented—unverified.** Data/model and synthetic UI cases are locally verified; actual keyboard/platform workflows remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| N01: Create selection/whole-article note and next-step text, save only metadata, reopen and switch articles. | N/U/P | Exact note text persists in article boundary; next step optional; source passage retained. An attached note and next step reopened after quitting/relaunching the QA macOS app. | [editorial.test.js](../tests/editorial.test.js), [editorial-ui.test.js](../tests/editorial-ui.test.js), [native UI observations](evidence/core-writing-2026-11-02/native-ui.md). Article switching and native private sessions remain open. |
| N02: Edit/delete notes; reject a save; leave another field unfinished; close or transition. | U | Failed save retains draft field; one action cannot discard another unfinished field; approved transition clears only approved drafts. Passed. | Desk UI tests. Actual dialog/screen-reader focus remains open. |
| N03: Delete/move/duplicate annotated text and reopen in normal/private mode. | N/U | Unambiguous attachment or visible detached record with original context; no ordinary-output leakage. Passed for curated anchors and private checkpoint/export fixtures. | Model anchor and output-isolation cases; broader native cut/paste acceptance open. |

### R06 — Explicit saved cuts

**Requirement state: Implemented—unverified.** Native capture, removal, restoration and Undo passed after repairing a reproduced modal edit failure. Restart, failure injection and cross-article restoration remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| C01: Select Markdown with overlapping attribution; save cut; reject native removal. | U | Cut captures exact prose/provenance/context first; failed removal leaves original and accurate message. Passed. | [editorial-ui.test.js](../tests/editorial-ui.test.js), failed-cut case. |
| C02: Preview restore at a changed article's selected location, with nonempty selection. | U/P | Insertion does not overwrite selection; cut remains available afterward in fixtures. On Mac v2, removal and cursor-selected insertion each used one native undoable edit. | [editorial-ui.test.js](../tests/editorial-ui.test.js), [v2 Mac observations](evidence/core-writing-2026-11-02/v2-mac-ui.md). Cross-article native restore remains open. |
| C03: Export/import notes+cut+attribution; save/recover through native backups and quota failure. | N/R/U | Saved cut and captured source survive complete copy/recovery; current material remains exportable after failure. Passed for fixtures. | Model round trip, Rust complete-backup fixture, portable quota case. Private saved-cut restart without explicit export is intentionally unavailable. |

### R07 — Durable named checkpoints

**Requirement state: Implemented—unverified.** Local ordering, failure and round-trip cases pass; an isolated QA app restart and ordinary restore passed. Native failure paths and private mode remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| K01: Capture title/body/review settings and all editorial records; export/import and restore after changing each. | N/P | Snapshot excludes checkpoints; restore retains current history and ownership; settings restored in model tests. A named checkpoint survived QA app restart; restoring it preserved a second saved checkpoint containing the newer prose. | [editorial.test.js](../tests/editorial.test.js), [native UI observations](evidence/core-writing-2026-11-02/native-ui.md). Full editorial snapshot and import/export were not verified in the native app. |
| K02: Restore with unsaved current changes; reject save before restoration and reject save after restoration. | U | Pre-save failure leaves current manuscript; post-save failure retains durable pre-restore copy. Passed. | [editorial-ui.test.js](../tests/editorial-ui.test.js), both failure cases. |
| K03: Autosave off, private mode, new checkpoint before acknowledgment and explicit deletion. | U | Restore explicitly saves current normal version without changing autosave preference; private restore is memory-only; unsaved/saved labels distinct; no automatic eviction. Passed in fixtures. | Desk/controller cases, including explicit save without persisting autosave=true and review-settings restoration. Actual native mode transitions open. |

### R08 — Keep and Preserve

**Requirement state: Implemented—unverified.** Local occurrence/isolation tests pass; independent writer use and native edits remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| D01: Keep one of two identical phrases, edit elsewhere, substantially change/delete the target, reopen. | N/U | Other occurrence remains reviewable; unaffected target shifts; changed/ambiguous target becomes detached/reviewable. Passed. | [editorial.test.js](../tests/editorial.test.js), [workspace.test.js](../tests/workspace.test.js). |
| D02: Load old ambiguous dismissal key; inspect/reverse/reattach a Keep. | U | No silent transfer to a first duplicate; inspectable detached data, explicit reversal/reattachment. | Workspace legacy dismissal test; desk implementation. Reattachment interface acceptance open. |
| D03: Preserve selected wording with reason and review an overlapping proposal. | N/U | Annotation remains private and editable; overlap warning does not disable mechanical checks. | [editorial-ui.test.js](../tests/editorial-ui.test.js) and app review-card implementation; actual writer interpretation open. |

### R09 — Focused review passes

**Requirement state: Implemented—unverified.** Source mapping and result navigation have local coverage; the final disabled-check/empty-state matrix and platform workflow remain to be accepted.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| F01: Feed spelling/grammar/repeated/placeholder, clarity and structure findings; change pass and rule exclusions. | U/N | Rules appear only in described pass; enabled checks and proofreading availability are stated. | `renderIssues` in [app.js](../src/ui/app.js), proofreader/analysis fixtures. No claim of factual or argument verification. |
| F02: More than 400 findings; inspect remaining, author-question and kept groups; undo a Keep. | U | All findings reachable through loading/navigation; prompts and retained findings remain distinguishable. Passed. | [workspace.test.js](../tests/workspace.test.js), all-findings and groups tests. |
| F03: Edit while worker/proofreader result is pending; disable checks or force analysis failure. | U | Stale proposals removed immediately, failure described without empty-success claim, prose/export remain. Passed. | [analysis-portable.test.js](../tests/analysis-portable.test.js), stale/failure fixtures. Actual pausing/review decisions need writer acceptance. |

### R10 — One author-written alternative

**Requirement state: Implemented—unverified.** Local stale/apply/retarget/retention cases pass; native Apply/Undo passed after the modal repair. IME and writer comparison remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| A01: Select prose, enter replacement, save, reopen, inspect original/paragraph/adjacent context. | N/U | One persisted experiment, exact base article/title/body, no second manuscript. Passed. | Model complete round trip and UI alternative context tests. |
| A02: Edit notes only, then canonical title/body; try Apply and retarget. | N/U | Notes do not stale; canonical changes disable Apply while preserving replacement; retarget requires a current selection. Passed. | Model staleness and UI controller title/apply tests. |
| A03: Reject saving text/closing, apply once, retain original/replacement, or keep original and close. | U/P | Failed actions retain unfinished alternative in fixtures; applied record remains. On Mac v2, author text applied in one native edit, Cmd+Z restored original prose, and the experiment retained both versions. | UI failure/retention fixtures and [v2 Mac observations](evidence/core-writing-2026-11-02/v2-mac-ui.md). Article switch, private-save failure and human comparison remain open. |

### R11 — Article save boundary

**Requirement state: Implemented—unverified.** Local failure/recovery and metadata acknowledgment cases pass. One native private-session isolation run passed; queued-save and failure transitions remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| S11a: Legacy article without editorial data; metadata-only note; late first-save acknowledgment after another note. | N/U | Defaults additive; dirty state remains for newer material. Passed. | Model legacy test and UI late-ack test. |
| S11b: Native save four versions, corrupt/delete main and successive backups; repeat portable recovery from each slot. | R/U | Complete editorial snapshots recovered, including review settings/unknown fields. Passed. | [library.rs](../src-tauri/src/library.rs) complete-backup test, UI portable-backup test. |
| S11c: Unsupported version/malformed collection/duplicate IDs; stripped replacement write; quota or disk rejection. | N/R/U | Original remains available, normal write blocked, no checkpoint pruning, complete recovery export available. Passed. | Model validation, native invalid-write/source-preservation tests, UI malformed/quota tests. |
| S11d: Enter private mode with queued save; import settings in private mode; change autosave state and restore. | U/R/P | Normal queue drained before private work; no private metadata in preferences; temporary state stays unsaved in fixtures. In the QA macOS app, temporary prose/note/checkpoint changes left the article file hash unchanged and were absent after process restart. | UI cases for queued private entry, autosave-off explicit save, atomic malformed settings import, private settings import and metadata dirtiness; [native UI observations](evidence/core-writing-2026-11-02/native-ui.md). Native queued-save, settings import and private restore remain open. |

### R12 — Conservative anchors

**Requirement state: Implemented—unverified.** Pure reconciliation cases pass; actual cut/paste, IME and native Undo/Redo acceptance remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| H01: Prefix insert, move unique passage, create/delete adjacent duplicates, replace target, Undo/Redo simulated body sequence. | N | Unaffected offsets shift; ambiguous duplicates detach; exact contextual Undo reattaches. Passed. | [editorial.test.js](../tests/editorial.test.js), dedicated anchor cases. No first-match fallback. |
| H02: Reopen with externally changed body, omit recorded source, import detached records. | N | Full context or proven source needed; detached text/context retained. Passed. | Same file, reopening/source/round-trip cases. |
| H03: UTF-16 emoji, CRLF/mixed endings and native display offsets. | N/U | Canonical ranges and unchanged bytes survive display mapping; canonical snapshots retain mixed-ending Undo/Redo. Passed in source and synthetic input-event fixtures. | [text-state.test.js](../tests/text-state.test.js), UI CRLF note/cut/alternative/Apply and mixed-newline Undo/Redo cases; actual browser/native Undo acceptance required. |

### R13 — Complete working-copy export/import

**Requirement state: Implemented—unverified.** Local both-edition round trips, version rejection and partial library imports pass; actual browser/native file dialogs and interruption acceptance remain open.

| Scenario / input and procedure | Environment | Expected and observed | Evidence / limits |
| --- | --- | --- | --- |
| X01: Complete article with notes, cut, attribution, Keep/Preserve, checkpoint and alternative; export/import both editions. | N/U | New owner ID; exact canonical/private data retained; source cut attribution unchanged; original not overwritten. Passed. | Model and UI complete-working-copy tests. |
| X02: Unsupported version, malformed records, duplicate IDs, invalid paths; legacy version-1 library backup. | N/U/R | Validate before adoption/write; reject invalid input without mutation; legacy accepted. Passed. | [article.test.js](../tests/article.test.js), model validation, Rust write tests. |
| X03: Copy/skip conflicts, out-of-order readers, interrupted multi-article import, opt-in preferences. | U | Separate copies or skips, truthful partial counts, existing articles retained. Passed. | [workspace.test.js](../tests/workspace.test.js), [transitions.test.js](../tests/transitions.test.js). |
| X04: Ordinary exports versus complete/recovery exports and storage failure. | U/N | Ordinary outputs exclude sentinels; complete outputs retain private records and remain reachable. Passed. | UI sentinel/quota/malformed cases. Older app downgrade safety is not claimed. |

## Editorial challenge set

These intended interpretations are test-design judgments recorded for review, not independent human acceptance. Two human editors must examine supported proposals for introduced meaning, grammar or quotation damage. Deliberately retaining a long sentence is a successful available choice.

| Input / case | Intended interpretation to protect | Expected system behavior |
| --- | --- | --- |
| “We reviewed the full report with our team during the morning meeting, but we still need more time to check the final results and share our findings.” | Completed review contrasts with a remaining need; both statements remain assertions. | May propose `. But `, retain connector/words; writer decides whether the new emphasis is acceptable. |
| “We have not changed the café budget of 42 dollars; we might need more time to review the next draft.” | Negation, number, object and tentative modality all matter. | May propose a full stop and capitalized second subject; no lexical deletion. |
| “We can leave the house through the noisy front door without waking the baby, and we can get back home in less than twenty minutes?” | The whole construction is a question, not two assertions. | No generated split. |
| “We assumed we could meet every promised deadline with the current team working on the project, and we could deliver the revised report to the client on Friday.” | The assumption may govern both coordinated propositions. | No generated split; do not assert delivery independently. |
| “We denied we had taken any money from the charity last year, and we had used it to pay for our family holiday in Spain.” | Denial may cover both taking and using the money. | No generated split; do not turn the second clause into an admission. |
| “I wished I could walk along the beach with my father again, and I could hear all the old stories he used to tell us.” | Hearing the stories may remain within the wish. | No generated split; do not assert an experience actually occurred. |
| “We reviewed the full report under the assumption of complete agreement, and we shared all the details with everyone in the organization.” | The qualifier's scope is uncertain. | Guidance only. |
| “We quoted ‘we would send the complete draft to the client on Monday, but we would need more time to finish the remaining work’ in the report.” | Quoted testimony must remain verbatim and attributed. | No generated split inside the quotation. |
| “We read “she said ‘we had checked all the figures; we had reviewed all the calculations’ in the report” to the team.” | Nested quotation ownership and wording must survive. | No generated split. |
| “We reviewed the full document with the team yesterday, and we completed the changes in the ‘final version.” | Unclosed quote leaves an uncertain boundary. | Abstain. |
| Supported report sentence using `everyone’s full report`. | In-word apostrophe is possession, not an opening quote. | The apostrophe alone does not block an otherwise supported proposal. |
| “It is important to note that the results were inconclusive, isn't it?” | Tag refers to the opening construction. | No opening-removal Apply. |
| “It should be noted that this number is an estimate, should it not?” | Tag depends on the deleted modal construction. | No opening-removal Apply. |
| Multi-sentence speech continuing across a paragraph boundary. | One speaker's words remain quoted across both boundaries. | No generated split/break inside the quotation. |
| Deliberately long sentence, uncommon wording or paragraph retained by its writer. | Form and emphasis can be intentional. | Keep/original remains available; unresolved advice never blocks export or leaving review. |

The automated source of the exact samples is [sentence-suggestions.test.js](../tests/sentence-suggestions.test.js). Human reviewers must record their own readings, disagreement and failures rather than simply endorsing the expected column.

## Independent code review and fixes

Agent review identified duplicate-occurrence transfer on insertion/deletion; checkpoint extension fields overriding ownership; pending writes serializing live private preferences; forced saves persisting autosave=true; private desktop import being rejected; missing Keep reattachment/context; malformed/partial review-setting handling; and non-atomic settings imports. Repairs were made during this implementation session; the focused receipt includes targeted regression checks for data ownership, private queues, settings import and autosave state. The final integrated receipt must establish the resulting state; the review report itself is not acceptance. Canonical CRLF display mapping and mixed-ending Undo were identified as a separate browser/native integration concern and received a dedicated text-state module and fixtures.

## Outstanding mandatory acceptance

| Gate | State | Required procedure and evidence |
| --- | --- | --- |
| macOS native candidate | Partially exercised | The initial QA app passed word Apply/Undo, view switching, note/checkpoint restart and private-session isolation. A v2.0 release-configuration QA app passed sentence/opening/paragraph Apply and Undo. Its first saved-cut deletion failed under the modal; the repaired build passed cut removal, restore insertion and author-alternative Apply, each with Cmd+Z. Native working-copy export/import created a separate article with intact private records, and ordinary Markdown matched the canonical prose. Mac Print rendered the manuscript layout after a native command change, but no system dialog or finished preview was visible to automation. Save rejection, exact CRLF, full accessibility and Print acceptance remain open. See [initial observations](evidence/core-writing-2026-11-02/native-ui.md) and [v2 Mac observations](evidence/core-writing-2026-11-02/v2-mac-ui.md). |
| Windows native candidate | Not started | The [Windows CI artifact](evidence/core-writing-2026-11-02/v2-windows-ci.md) built and hashed successfully from `7bdc87a`; native installation, edits, filesystem errors and dialogs remain assigned to the owner. No build or Mac result substitutes for that check. |
| Actual portable browser | Partially exercised | Reopen, complete copy round trip, injected quota failure and 16-page browser print were observed in a candidate build. Real browser IME, full keyboard/screen-reader matrix and final-source repeat remain open. See [browser observations](evidence/core-writing-2026-11-02/portable-browser.md). |
| Layout/accessibility | Not started for complete matrix | Narrow/wide layouts, light/dark, actual 200% zoom, keyboard-only operation, relevant screen-reader output and focus recovery. |
| Long-article comparison | Not started for complete matrix | Representative articles with notes/cuts/checkpoints; compare typing and navigation with baseline on the same hardware. Engine timing is diagnostic only. |
| Two independent human editors | Not started | Each reviews supported proposals and the curated challenge set; record introduced meaning/grammar/quotation damage, disagreements and failures. |
| Five independent writers | Not started | Each drafts a real article, adds a note, saves a cut/checkpoint, reviews, exports, reopens and recovers. Include unconventional wording retained and optional observations left unresolved. Record actual observations and failures. |
| Final integrated local checks | Locally verified; platform and human gates open | 239 Node tests, 17 locked Rust tests, portable/native frontend bundles, three emitted-bundle execution tests, and whitespace/source diff passed after the native print change. The Apple Silicon DMG from `7bdc87a` mounted read-only, reported version 2.0.0, passed code-signature verification, and hashed to `0b483c84cba53e8010e7f95714e45adf9b7b9494b2dbfabefd339139030695f1`. The Windows CI artifact from that source passed all workflow steps; its NSIS EXE matched SHA-256 `83e19eddd46f47bef5d6547c24ba37b0aa0a857b8b3fbd873949a84f07a5d668`. GitHub v2.0.0 release assets matched both hashes; the initial live Vercel pages and Mac DMG passed byte checks, and the superseded Windows Blob candidate matched its hash on a complete anonymous download. The owner selected Drive's public warning page for the Windows button; its corrected site deployment requires verification. The tag-triggered Mac CI build passed; tag Windows and listed platform/human acceptance remain open. See [release record](v2.0-release.md) and [evidence directory](evidence/core-writing-2026-11-02/). |

Recruitment, messages and paid sessions have not been authorized or conducted. No gate is waived. Implementation complete requires all promised behavior and required local checks plus an explicit outstanding-platform/human list. Contract complete additionally requires all mandatory actual-interface and human evidence with no unresolved text loss, private-data leakage, misattachment, stale replacement or supported-case meaning/quotation corruption. Neither state authorizes merge, release, deployment or installation over the primary application. An initial QA launch briefly created a new `prefs.json` in the real article folder; it was moved to the disposable QA folder after hash and creation-time verification. No article file was modified according to the folder mtime check; details are in [native UI observations](evidence/core-writing-2026-11-02/native-ui.md).

# Core writing implementation candidate

**Contract date:** 2 November 2026. **Baseline:** `07e95ca50955a8ec60033bb578646b420f8ca80f`, including the pre-existing uncommitted sentence work.

This document describes the current source candidate, not the published v1.2.1 application. Implementation completion and contract completion are not certified here. [The evidence ledger](core-writing-evidence.md) separates local checks, platform acceptance and independent human acceptance. Historical release receipts do not establish acceptance of these changes.

The intended users are independent writers and editors working locally on one article. The desktop library and portable single-draft edition share article-level editorial tools. Neither has accounts, synchronization, external editorial exchange, model-generated rewrites, read-aloud, rhythm scoring, automatic revision history or inferred permanent style preferences.

## Writing and reviewing

New articles begin in **Write**. Write has no stylistic highlighting, findings count, quality score or unsolicited review prompt. Optional spelling support remains available. **Read** renders the canonical manuscript. **Review** offers three independently selectable passes; there is no required sequence or completion ritual.

| Pass | Included checks |
| --- | --- |
| Proofread | Bundled English spelling and grammar, repeated-word checks and placeholders. |
| Clarity | Wordiness, optional opening changes, word choice, adverbs, intensifiers, possible passive voice, hedges and sentence observations. |
| Structure | Heading hierarchy, paragraph observations, section lengths, document-length observations and separately labelled author questions. |

Coverage reflects enabled checks and article exclusions. The proofreading status distinguishes running, unavailable and completed checks. Findings, author questions and private positive annotations have distinct presentations. All results remain reachable through navigation and incremental loading. Counts describe observations; an empty pass does not certify correctness, argument quality or readiness for publication. Writers may leave observations unresolved.

Write, Read and Review reuse the same textarea. Canonical text retains its original line endings; a separate UTF-16 source/display mapping handles the browser textarea's LF representation. Guarded edits and native Undo/Redo use canonical snapshots to recover mixed line endings that cannot be inferred from display text alone. Browser, native IME and platform Undo acceptance remain separate requirements.

## Previewable changes

Sentence splits are offered only for a narrow surface family: two explicit pronoun subjects with a curated action-verb vocabulary, each clause containing at least five words, separated by one semicolon or a comma plus **and**, **but**, **so** or **yet**. Supported finite, perfect and modal forms are defined in [sentences.js](../src/engine/rules/sentences.js). A pronoun followed by an arbitrary word ending in `-ed` is insufficient.

Questions, exclamations, reporting/thought/assumption/denial/wish language, uncertain qualifier scope, embedded clauses, shared subjects, protected Markdown and quotation uncertainty receive guidance without generated Apply. Straight and curly single/double quotation spans are protected across sentence and paragraph boundaries. In-word apostrophes are distinguished from quotation marks. The [challenge set](core-writing-evidence.md#editorial-challenge-set) records intended interpretations.

Length measurement and rewrite classification are separate: a measured finding can be deterministic while its structural proposal is heuristic. Retaining words and connectors is a mechanical check, not proof that every nuance survives. The writer sees the full affected sentence and can inspect surrounding context before choosing an edit.

Opening removal is an optional change in emphasis or directness. Only supported sentence-opening forms receive Apply. Dependent question tags, quotes, uncertain forms and protected markup abstain. Mixed-case names, protected vocabulary, all caps, Unicode and deliberately lowercase openings are handled without blindly uppercasing the first character. The preview includes the actual whitespace and punctuation change.

Long-paragraph findings offer **Choose a break**. Eligible sentence boundaries appear in reading order; none is selected or ranked automatically. The full paragraph is previewed before and after the chosen break. Quoted and protected Markdown boundaries are excluded. Apply changes only the intended boundary whitespace, using the paragraph/document line-ending convention.

Apply rechecks the active article, source and revision, uses one native undoable edit, then invalidates old proposals, reanalyzes and follows the existing save path. If native undoable editing is unavailable, the original remains. Structural changes are never applied automatically or in bulk. When the rules abstain, the writer can select prose and write an alternative.

## The private writing desk

The writing desk is available without entering Review.

- **Notes:** plain text attached to a selection or the whole article. The optional **Next step** is one article-level note, without deadlines, tags or completion requirements. Editing a saved note is explicit; unfinished panel fields are protected on close and article transitions.
- **Save this cut:** captures the exact selected Markdown, source article ID/title, time, surrounding context and overlapping note/Preserve context before trying to remove it. Ordinary deletion does not create cuts. Failed removal retains the original and the captured cut. Restoration previews insertion at a chosen cursor location and does not replace selected prose. Restoring does not delete the cut. Search is article-scoped.
- **Named checkpoints:** explicitly capture the current title, body, article review settings and editorial material. Their snapshots exclude checkpoint history. A new checkpoint remains labelled unsaved until its article save succeeds. Checkpoints remain until explicit deletion; they are not the three rotating recovery backups.
- **Keep this:** retains one finding occurrence. It does not certify correctness. Kept occurrences can be inspected, reattached or reviewed again. Vocabulary/rule exclusions remain separate explicit article controls. Ambiguous legacy paragraph-based dismissals are retained as detached records rather than applied to an arbitrary duplicate.
- **Preserve this:** records a positive annotation on selected wording, with an optional reason. It appears when a reviewed proposal overlaps it. It does not make the passage immutable or turn off mechanical checks.
- **Alternative experiment:** one selected original and one writer-authored replacement per article. The desk shows both versions, the containing paragraph and adjacent context. Title/body changes make a draft experiment stale; notes and review-setting changes do not. Retargeting is explicit. Apply is one guarded undoable edit, and the original/replacement record remains until explicitly closed. **Keep original and close** does not alter the manuscript.

Checkpoint restore is serialized through the transition guard. In a normal session it first saves a checkpoint of the current working version, even when autosave is off. If that save fails, restoration stops and the current draft remains. If saving the restored state fails, the pre-restore version is retained. Private restoration keeps a temporary current-version checkpoint in memory and performs no disk write.

## Article data and recovery

`src/writer/editorial.js` contains shared validation, anchoring, checkpoint and working-copy logic. Existing article JSON accepts the optional versioned `editorial` object:

```json
{
  "version": 1,
  "nextStep": "",
  "notes": [],
  "cuts": [],
  "keeps": [],
  "preserves": [],
  "checkpoints": [],
  "alternative": null
}
```

Missing editorial data means empty collections. Records have stable IDs and creation/update timestamps. Passage anchors retain exact text, UTF-16 source offsets, surrounding text and a detached flag. The optional `anchorBody` records the source body for conservative reconciliation. Known unaffected ranges are remapped; moved or reopened passages attach only when their identity can be established. Duplicate ambiguity detaches instead of selecting the first match. Detached records keep their captured text/context and allow explicit reattachment.

Article-level `reviewSettings` captures the active Clear/Essay profile, profile overrides, spelling/grammar switches, English dialect and quote inclusion. The existing article vocabulary and rule fields remain in the same save boundary. Presentation preferences contain interface choices; the new review settings are not stored as separate global metadata.

Editorial changes update article dirty state and share autosave, manual save, close/switch guards, private sessions, trash/restore and recovery. A late save acknowledgment cannot clear newer metadata. Private-mode transitions drain previously authorized normal saves before private editing begins; pending operations cannot adopt private changes through separate metadata storage.

Validation rejects unsupported versions, malformed records, duplicate record IDs, invalid ranges and recursive checkpoint histories. Validation does not prune notes, cuts, alternatives or checkpoints to fit storage. Native reads retain parseable unsupported editorial data for recovery; native writes refuse to replace that source with stripped or normalized metadata. The interface blocks ordinary saving and offers a complete recovery export. Quota or disk errors retain the available working material and export access.

The native library continues using independent JSON files and three recovery slots. The portable edition continues using its existing localStorage main document and recovery slots. No framework or database replacement is introduced. The original legacy files remain untouched during migration. A hypothetical legacy single-draft file containing malformed new editorial data blocks migration while preserving that file; ordinary older drafts without editorial data remain supported.

## Outputs and transfer

| Output | Contents |
| --- | --- |
| Read, Copy, Markdown, plain text, ordinary Print | Canonical manuscript and the selected headline option only. |
| Complete working copy | Canonical article, article review settings, private notes/next step, cuts, Keep/Preserve records, checkpoints and alternative. |
| Library backup | Saved articles, including trash and their editorial material, plus presentation settings. |
| Recovery export for unsupported metadata | Available current article and preserved original stored article, with the validation reason. It is not a normal validated working-copy import. |

Normal single-article working copies use `{ "app": "blunted-article", "version": 1, "article": ... }` and work in both editions. Desktop import creates a separate article. Portable import first protects the current unsaved/private working copy. Validation completes before adoption. Imported ownership is rebound, while captured cut provenance remains unchanged.

Library backups now write explicit version 2 and still accept version 1. Conflicting IDs can be copied or skipped, and interrupted imports report actual completed/skipped counts. Older applications do not support these editorial workflows; safe downgrade behavior is not claimed. Working copies and library backups contain private material and are unencrypted.

## Design basis and authority

The product interpretations are small optional assignments, permission to keep rough material, explicit recognition of strengths, and tools that reduce an observed burden. Their research context is [Anne Lamott's conversation with Tim Ferriss](https://tim.blog/2021/07/15/anne-lamott-transcript/) and [Ferriss's discussion of feedback practices](https://tim.blog/2021/10/18/how-i-built-the-tim-ferriss-show-podcast-transcript/). These are design influences, not evidence that the implementation understands meaning or that either author has reviewed the product.

Local tests and agent code review do not replace two independent human editorial reviewers or five independent writers completing the contracted workflow. Recruitment, external messages and paid participation require separate authorization. This candidate does not authorize merging, publishing, deploying, replacing the primary installed application or modifying the real writing library.

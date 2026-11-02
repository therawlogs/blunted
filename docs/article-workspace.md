# Offline article workflow

This page describes the current source candidate. The published v1.2.1 download
predates the core-writing additions. See [implementation scope](core-writing-implementation.md)
and [current evidence and acceptance gates](core-writing-evidence.md); historical
release records are not acceptance of this candidate.

## Draft, read and review

1. Desktop **Articles** contains search, New, rename, trash/restore, library backup
   and save-location controls. Portable HTML retains one browser-local draft.
2. New articles start in **Write**, without stylistic highlights, findings counts
   or quality scores. Optional spelling remains available. Markdown formatting
   is in More; Cmd/Ctrl+B and Cmd/Ctrl+I remain available.
3. **Read** renders the manuscript locally. Outline navigation works here too.
   Lists retain their numbering, images are not fetched, link destinations can
   be inspected without visiting them, and raw HTML stays literal.
4. **Review** offers **Proofread**, **Clarity** and **Structure**. The inspector
   states included/enabled checks and proofreading availability. Previous/Next,
   F2/Shift+F2 and All notes reach results; loading more never turns omitted
   findings into a claim of completeness. Author questions and kept findings
   remain separate. You may stop with optional observations unresolved.
5. More contains Copy, Markdown/plain-text export and Print. These outputs show
   only the canonical manuscript and your selected headline option. They do not
   include private editorial material.

Switching views keeps the same textarea and preserves editing state. Reopening
an article restores its saved view/position. Native Undo, IME, print pagination
and assistive-technology behavior still require the platform checks in the ledger.

## Choose changes deliberately

Supported findings show the full **Original** and **Proposed** passage. Apply
revalidates the source and revision, performs one native undoable edit, and
refreshes review. If an undoable edit is unavailable, the original remains.

Sentence splitting covers only a conservative declarative family. Questions,
reporting/thought/wish/denial scope, quotations and protected Markdown receive
guidance without a generated rewrite. Opening removal is optional and may change
emphasis. It protects names, capitalization and dependent question tags. Neither
word preservation nor a measured sentence length proves meaning preservation.

Long paragraphs offer **Choose a break**, with eligible boundaries in reading
order. No boundary is selected or described as best. Select one to preview the
whole paragraph before and after the break, or leave the paragraph intact.
No structural change happens automatically or in bulk.

**Keep this** retains one finding occurrence; **Keep this word** and rule exclusions
are separate explicit article controls. Keep is reversible and does not certify
correctness. Substantive changes or ambiguous duplicates become reviewable again.

## Keep working material

Open the writing desk from Write, Read or Review:

- Save a plain-text note on the whole article or a selected passage. **Next step**
  is one optional note for where to continue; it never blocks drafting.
- **Preserve this** marks selected wording with an optional positive reason. It
  appears when a proposed edit overlaps the passage, without locking the text.
- **Save this cut** captures the exact selection and its source/context before
  removal, including overlapping note/Preserve context. Ordinary deletion does
  not fill the drawer. Search cuts, preview insertion at a chosen cursor, and
  restore without replacing selected prose. A restored cut stays in the drawer.
- Create a named checkpoint before a substantial revision. Its snapshot includes
  title, body, article review settings and editorial material. It is labelled
  unsaved until the article save succeeds. Checkpoints remain until you delete
  them; they are distinct from rotating recovery backups.
- Start one **author-written alternative** from a prose selection. Compare the
  original/replacement and containing paragraph. Canonical title/body edits make
  it stale; its text remains and explicit retargeting provides a fresh preview.
  Notes alone do not make it stale. Apply retains both versions in the experiment
  record; **Keep original and close** leaves the manuscript unchanged.

Detached notes, Preserve annotations and Keeps retain their original text and
context. Select a new passage and reattach explicitly. Ambiguous duplicates are
not resolved by choosing the first match. Unsaved panel fields are protected
before closing or switching articles.

Restoring a checkpoint first saves a checkpoint of your current normal working
version, even with autosave off. If that save fails, your current draft stays.
If saving the restored state fails, the pre-restore copy remains available.
In a private session both versions stay temporary in memory and nothing is
written to disk.

## Saving, recovery and transfer

Article review settings, notes, cuts, decisions, checkpoints and alternatives
share the article save boundary. Appearance/navigation preferences are separate.
**Saved** acknowledges the exact current article snapshot; a delayed earlier
save cannot mark newer metadata saved. Autosave-off changes remain dirty until
saved or explicitly discarded. Switching/closing protects unsaved material.

Desktop writes stable-ID article JSON files in the chosen folder's `articles/`
directory, with three rotating backups per article. Titles do not determine
paths. Legacy drafts are copied once without removing originals. Portable HTML
uses its existing localStorage main draft and three recovery slots. Missing or
corrupt main data can recover from a valid backup with a visible notice.

If saving fails, the working material stays available for **Export complete
working copy**. Unsupported/malformed editorial data blocks lossy saving and
offers a recovery export containing the available current and preserved original
data. Restoring a missing library location and choosing Retry does not replace
the active writing. Force quitting or power loss can still lose unsaved work.

**Complete working copy** writes a version-1 `blunted-article` JSON file containing
the manuscript and all private editorial material. Both editions can import it.
Desktop imports a separate article; portable import first protects the current
unsaved/private draft. Ownership changes for the imported copy, while a cut's
captured source remains unchanged. A recovery export for unsupported data is
labelled separately and is not an ordinary validated import.

**Back up library** writes version 2 with saved articles, trash, their editorial
material and presentation settings. Version-1 library backups are still accepted.
Restore validates before writing, offers copy/skip for existing IDs, and reports
truthful partial progress if a write fails. Presentation settings are optional
on restore. Older application versions do not support the new editorial workflows;
safe downgrade behavior is not claimed.

These files are unencrypted. Ordinary manuscript exports exclude private notes;
complete copies and library backups deliberately include them. Private sessions
retain new material in memory; export explicitly before discarding it. There is
no synchronization or automatic editorial exchange.

## Acceptance

The [current evidence ledger](core-writing-evidence.md) lists local scenarios,
failed/corrected fixtures, actual-interface evidence and remaining gates for
R01–R13. Mac and Windows native acceptance, the complete browser/print/accessibility
matrix, two independent human editorial reviews and five independent writer
workflows cannot be replaced by agent opinions or unit tests. This candidate is
not certified implementation complete or contract complete by this page.

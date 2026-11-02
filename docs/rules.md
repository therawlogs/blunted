# Rules and false-positive policy

Every issue: `ruleId, category, severity (info/review/limit), confidence
(heuristic/deterministic), from/to (UTF-16, half-open), exactText,
explanation, alternatives, optional fix`. Stable keys use rule + text +
occurrence, never a raw offset across edits. One-click fixes recheck
`exactText` + revision and are single undoable edits. Bulk
apply covers safe non-empty replacements only (wordiness, simpler words,
repeated words) back-to-front with per-item rechecks; adverb removals stay
per-note and hedges are never auto-removed.

## Passive voice (`passive`, heuristic, review)

Be/get auxiliary chain + optional `not`/adverbs (≤2) + irregular participle
(curated list) or regular `-ed` candidate; stops at punctuation. Positives:
`was written`, `has been sent`, `is being reviewed`, `got delayed`.
Negatives: `has written` (active perfect), `is tired/married/bored/
interested`, `are surprising`, `is running`. Labelled **Possible** passive
voice; no auto-rewrite (the actor is unknown). Methods sections may rightly
keep it.

## Adverbs / intensifiers (`adverb`, `intensifier`, heuristic, review)

`-ly` candidates minus exceptions (family, friendly, lovely, lonely, lively,
likely, only, early, ugly, holy, silly, apply, supply, reply, July, Italy…).
Full intensifier list flagged (`very`, `really`, `extremely`, `quite`,
`highly`, …). `just/well/fast/hard` are never
blanket-flagged. "Possible adverb — check whether it adds useful detail."
Per-note fix removes the word plus one adjacent space; bulk apply skips
adverb removals (meaning-changing, review each).

## Wordiness / hedges / filler (`wordiness`, `hedge`, `filler`)

Original curated lists (`src/engine/rules/wordlists.js`): `in order to→to`,
`due to the fact that→because`, `at this point in time→now`, … Hedges
(`may`, `appears to`, `suggests`, …) are context notes — deleting them can
fabricate certainty, so they are never auto-removed. `just` has no
blanket rule. Quotes are never rewritten.

## Simpler words (`simpler`, heuristic, review + explicit fix)

Short original dictionary: utilize→use, prior to→before, commence→start,
subsequent to→after… Alternatives may change meaning; case is preserved;
statistical `significant`, technical terms, names, and quotes are out of
scope (quotes excluded by the scanner).

## Repeated words (`repeated`, deterministic, review)

Adjacent duplicate lexical words across whitespace only — not punctuation,
code, or paragraph breaks. `had had` / `that that` are flagged as review
(they can be intentional) — review before applying.
One-click/bulk fix keeps the first occurrence (`The the` → `The`).

## Placeholders (`todo`, deterministic)

TODO / FIXME / PLACEHOLDER / XXX / TBD scan, labelled as such. No
citation/coverage detection is claimed — a citation-shaped string
proves nothing.

## Sentence alternatives and editorial nudges

Sentence length remains a deterministic measurement. An attached `fix` separately
carries `kind: structural` and `confidence: heuristic`; neither measurement nor
word preservation establishes semantic equivalence. Sentence proposals replace a
single semicolon or comma plus `and`, `but`, `so`, or `yet` with a full stop. They
retain all words and connectors and capitalize the new sentence start.

The supported family is deliberately narrow: two explicit pronoun subjects,
with a curated action-verb vocabulary (review, check, complete, change, share,
send, receive, collect, measure, record, open, close, start, finish, work, walk,
wait, and need), including documented finite, perfect, and modal forms. Each
clause needs at least five words. Arbitrary `-ed` words are not clause evidence.
Questions, exclamations, reporting/thought/wish/denial language, dependencies,
embedded pronoun clauses, multiple boundaries, Markdown, and uncertain quote
scope receive guidance without a generated replacement. Straight/curly single
and double quotation spans are protected across sentence/paragraph boundaries;
in-word apostrophes remain contractions. An uncertain quote parse abstains.
Ignored rules and excluded prose ranges remain respected.

For example, “We reviewed the full report with our team during the morning
meeting, but we still need more time to check the final results and share our
findings.” can propose a full stop before “But”. Indented code, fenced code
(including unclosed fences), strike spans, and lazy list/blockquote continuations
remain guidance-only. Markdown protection considers the containing paragraph,
not only the candidate sentence.

Sentence-opening changes carry `kind: opening` and `confidence: heuristic`.
They remain optional changes of emphasis or directness. Dependent tags,
multiple clauses, quotation content, markup and unsupported sentence forms
receive no Apply. Capitalization preserves mixed-case names (eBay/iPhone),
all caps, protected vocabulary and deliberately lowercase openings; ordinary
lowercase beginnings can be capitalized, including Unicode letters.

Structure exposes `breakOptions: [{at, replacement}]` on long-paragraph notes,
in source reading order. `at` is a UTF-16 offset relative to the note's
`exactText`. It provides no default `fix`: the writer must choose a boundary
before preview and Apply become available. Boundaries inside quotes or protected
Markdown are excluded; ambiguous quotation scope abstains. The proposed change
replaces only the boundary whitespace with a paragraph break using the original
line-ending convention. The engine never identifies an idea transition or ranks
a midpoint as preferable.

All changes still use the same exact-source/revision-checked, undoable Apply
path. The author can retain the original, or write their own alternative when
the automatic rules abstain.

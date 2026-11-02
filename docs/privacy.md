# Privacy

The core-writing additions described below are a source candidate, not a claim
about the published v1.2.1 download. See [implementation](core-writing-implementation.md)
and [acceptance limits](core-writing-evidence.md).

- **Local only.** Analysis runs on your device (Web Worker or main thread).
  Export, library backup and Print are explicit user actions. No accounts, tokens, AI
  requests, telemetry, update checks, or network calls. Verify: disable
  networking, double-click `dist/index.html` — everything works.
- **Draft recovery is local convenience, not sync.** Autosave is on by
  default. Web: main save plus a
  3-slot rotating backup; on an unreadable save the newest working backup
  restores automatically with a visible "Recovered from backup" notice.
  Status distinguishes `Saved`, `Recovered from backup` and `Saving failed`.
  Entering a private session drains previously authorized normal saves before
  private editing begins; new private-session material remains in memory.
  Desktop shells ask
  once for a local folder. The desktop library writes independent, stable-ID
  article files under `articles/`, with three backups per article. Titles never
  determine file paths. Existing drafts are copied once into the library without
  removing the original. Trash is a reversible metadata flag, not deletion. The folder choice persists
  across app updates. Portable HTML continues using browser localStorage.
  No sync — carry article exports or a `blunted-library.json` backup yourself.
  Library backups include trash, article-specific review settings, private
  editorial material and presentation settings; restore keeps existing articles
  or imports conflicting IDs as copies. Presentation settings are restored only
  when explicitly selected.
- **Unencrypted.** Anyone with device access may read stored drafts. No
  vault, no account linking, no secure-storage claims.
- **Sample learning is local and user-approved.** The helper proposes
  repeated words and sentence-length preferences; it applies nothing until
  the user accepts selected suggestions.
- **Private working material.** Notes, the next-step note, saved cuts and captured
  attribution, Keep decisions, Preserve annotations, named checkpoints and the
  author-written alternative live in the article JSON. They follow the article's
  autosave, manual-save, close/switch, recovery and private-session behavior.
  They are excluded from ordinary Read, Copy, Markdown, plain-text and Print
  output. **Complete working-copy JSON and library backups include them** and
  are labelled accordingly. Share those files only when you intend to share
  private editorial material. A malformed-data recovery export includes the
  retained original data as well as the available current article.
- **No silent discard on storage failure.** Unsupported editorial versions or
  malformed stored records block ordinary saving and retain recovery-export
  access. Checkpoints are not silently evicted to fit a quota. Export explicitly
  to retain private-session material before closing/discarding; private sessions
  are not encrypted storage and do not promise recovery after process loss.
- **Rendering boundaries.** Pasted HTML is accepted as plain text; prose is never
  rendered via `innerHTML`, logged to console, or placed in URLs. External
  links (none bundled) would open only in the system browser on deliberate
  click.
- **Bundled proofreading.** Harper's WebAssembly engine and dictionary are
  embedded in the HTML. Spelling and grammar run in a dedicated Blob worker;
  it permits only the embedded WASM data-URL fetch and rejects external fetches.
  Article voice words are supplied locally, reset when the article's word list
  changes, and discarded from the worker when local data is cleared. No checking
  service, account or runtime download is used.
- **No CSP theater.** The portable file ships without remote resources or eval.
  Local Blob workers handle analysis and proofreading. The threat model and
  its limits are stated here instead of implied by headers.

Reading preview uses local text and known markup only. Raw HTML stays literal;
images are not fetched and links are shown as text. No preview network requests.

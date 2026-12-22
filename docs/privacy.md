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
- **Local spellcheck and rules.** There is no embedded WebAssembly grammar
  engine or bundled dictionary. Spelling highlights use your browser/OS
  `spellcheck="true"` support alongside local JavaScript Clarity, Voice,
  formatting (including Oxford comma), and Platform rules. No checking service,
  account or runtime download is used.
- **No CSP theater.** The portable file ships without remote resources or eval.
  A local Blob worker handles analysis. The threat model and its limits are
  stated here instead of implied by headers.

Reading preview uses local text and known markup only. Raw HTML stays literal;
images are not fetched and links are shown as text. No preview network requests.

- **Personal voice settings and platform targets.** Reusable writer identity,
  voice words, avoid words, house-style replacements, formatting preferences,
  snippets, and sample learning live under `prefs.personal` inside `prefs.json`
  (desktop) or `localStorage` (portable HTML), layered beneath per-article
  `reviewSettings`. Legacy `profiles/author-default.json` or
  `blunted.profiles.v1` data is migrated read-only once on load. Settings never
  contain API keys, tokens, or machine-local keychain references.
- **Opt-in direct publishing (desktop only).** Blunted has no Blunted servers,
  accounts, telemetry, or background polling. Outbound requests run only in Rust
  (via hardened system `curl`) when you explicitly click **Test connection** or
  **Publish** in the desktop app. The portable HTML file remains completely
  air-gapped with zero network calls.
  - **Secrets in OS Keychain / Credential Manager.** Connector credentials (Ghost
    Admin API key, X OAuth 1.0a keys, Webhook token/HMAC secret) are stored in
    macOS Keychain or Windows Credential Manager — never in `connectors.json`,
    article files, settings exports, or library backups. Password inputs clear
    immediately after saving.
  - **Structurally excluded private material.** Publish payloads (`PublishPayloadV1`)
    and dry-run previews never include `editorial` notes, cuts, keeps, preserves,
    checkpoints, or alternatives.
  - **Strict outbound & CLI policy.** HTTPS is required (plain `http://` only for
    localhost when explicitly enabled), wildcard hosts and redirects are disabled,
    and private/metadata IPs (e.g. `169.254.169.254`) are blocked post-DNS. Local
    CLI connectors run directly without a shell, require explicit user consent,
    verify the pinned SHA-256 digest before every run, and clear ambient secrets
    from the child environment.
  - **Clearing local data.** **Clear local data…** removes `articles/`, legacy
    `platforms/` and `profiles/` directories if present, `connectors.json`,
    related `localStorage` keys (portable HTML), and deletes all saved connector
    secrets from the OS Keychain / Credential Manager.


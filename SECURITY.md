# Security policy

blunted is offline-by-default with no Blunted servers, accounts, or update
channels. Opt-in direct publishing runs solely from your device to destinations
you explicitly configure (Ghost, X, HTTPS Webhook, or a SHA-256-pinned local CLI).

## What is in scope

- The engine or UI executing pasted/dropped text (must remain inert text;
  never `innerHTML`, never evaluated).
- Storage handling: corrupt JSON, full/disabled storage, schema migration must
  never destroy the last-good draft silently.
- The Tauri shell: WebView capabilities stay least-privilege (no WebView shell,
  HTTP, or raw opener permissions). Outbound requests run only in Rust on explicit
  user action with DNS-pinned SSRF/private-IP blocking, no redirects, HTTPS-only
  (unless localhost is opted in), and 2 MiB response caps.
- Publishing credentials: secrets live exclusively in OS Keychain / Windows
  Credential Manager and are rejected in article, profile, connector JSON, and
  library backup schemas.
- Local CLI connectors: direct `Command::new` (no shell), explicit consent,
  SHA-256 verified before every spawn, cleared ambient environment, bounded
  output, and timeout termination.
- External URL opening: Rust validates strict `https://` URLs with no control
  characters or shell metacharacters before delegating to the OS browser.

## What is not promised

- Drafts, profiles, and publication receipts on disk are **unencrypted local data**.
  Anyone with device access may read them (connector secrets are stored separately
  in the OS Keychain / Credential Manager).
- The unsigned dev preview shows a Gatekeeper warning on Mac and a
  SmartScreen warning on Windows. Do not disable either system-wide or run
  blanket quarantine-removal commands.

## Reporting

Report security issues privately via email (`hi@useblunted.com`) or GitHub's
private vulnerability reporting — do not open a public issue for unpatched
vulnerabilities — including: app version
(engine version from the About panel), artifact (portable HTML hash,
`.dmg` / `-setup.exe` name), OS + version, and reproduction text that
contains no personal data or secrets.

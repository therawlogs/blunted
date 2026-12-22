# Third-party notices

`dist/index.html` (the portable app) contains original blunted code (licensed
under [`MITNC-1.0`](LICENSE)) with zero production npm dependencies, no
embedded WebAssembly binary, no external fonts, and no runtime downloads.
Third-party desktop and build components retain their respective licenses.
Spell checking uses the host OS/browser `spellcheck="true"` support alongside
blunted's local Clarity, Voice, formatting, and Platform rules.

## Design references

The following projects informed the design as documented ideas and test cases.
No code or word lists were copied from them:

- btford/write-good (MIT) — switchable suggestion rules with offsets.
- btford/passive-voice (MIT) — be/get auxiliary + participle detection shape.
- amperser/proselint (BSD-3-Clause) — rule families with explanations.
- Vale (MIT) — named rules, levels, scope awareness.
- simonw/tools `writing-style.html` (Apache-2.0 repo) — single-file UI workflow reference.
- Helge Sverre, “textarea overlay” article (2026) — backdrop alignment technique.
- twitter-text (Apache-2.0) — X weighted length counting reference.

## Desktop shell and build tooling

The native desktop shell is shipped in desktop installers, but not inside
portable `dist/index.html`. It depends on pinned crates and tooling:

- Tauri v2 + `tauri-build` (MIT / Apache-2.0 dual), with zero Tauri plugins.
- `rfd` 0.16 (MIT) for native file/folder dialogs.
- `keyring` 3 (MIT / Apache-2.0 dual, macOS/Windows targets only) for OS Keychain / Credential Manager secret storage.
- Rust standard library and `serde` / `serde_json` (MIT / Apache-2.0).
- `esbuild` 0.25.12 (MIT) is the sole dev/build dependency, used to bundle the
  analysis worker and frontend script. End users do not install or run esbuild.

Outbound opt-in publishing uses a hardened system `curl` subprocess transport
(`CurlTransport`) in Rust instead of an embedded HTTP/TLS crate stack.

Verify each pinned version’s license file before release; repository-level
licenses do not clear every asset. Names and trademark rights are separate
from copyright licenses.

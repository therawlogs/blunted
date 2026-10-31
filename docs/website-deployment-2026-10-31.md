# Website deployment — 31 October 2026

PR [#4](https://github.com/therawlogs/blunted/pull/4) merged into main at `e38ee7cf858c80c74ba830ccded3e329ca9a0e33`. Both engine checks passed on approved head `522bf6b6bf28338bb7aad16fbb4a3e13e98404af`; CI gate PASS. Scoped static review found no executable scripts, credential handling, form submissions or backend changes. Earlier website browser evidence remains in website/VERIFICATION.md; formal bound review receipts unavailable. No desktop release/version bump.

Vercel project `therawlogs/blunted` is Git-connected to `therawlogs/blunted`, production branch `main`:

- Root Directory: `website`; Framework: Other.
- Install Command and Build Command: explicitly empty.
- Output Directory: `public`; outside-root source access: false.
- Ignored Build Step: `git diff --quiet HEAD^ HEAD -- .` (runs inside website). No change returns 0 and cancels the build; website changes return 1 and proceed.
- Only static HTML/icon are served. No Rust/Cargo/Tauri command runs in Vercel. Mac/Windows release workflows remain tag/manual-triggered GitHub Actions; ordinary JavaScript CI remains independent.

The merge triggered deployment `dpl_UZcnXM9iBFU62FLtimcPxYZTeK65`, which failed with `git_invalid_command`: the original root .vercelignore removed .git metadata before the change filter. Narrow follow-up `6d5c6a556671cfb326b655fa61afb6c1dec61297` removes that ignore entry and documents the setup. No desktop source changed.

Git automatically deployed the correction as [dpl_4SBPBs1iMUG4ef4xj8Gfwdoveejn](https://vercel.com/therawlogs/blunted/4SBPBs1iMUG4ef4xj8Gfwdoveejn), READY, production, exact GitHub SHA `6d5c6a556671cfb326b655fa61afb6c1dec61297`. Logs show successful Git comparison, then static `vercel build` completed in 25ms with no dependency install or Rust step. Production alias [blunted.vercel.app](https://blunted.vercel.app) resolved to this deployment. Browser verified HTTP 200, real landing-page content, 950ms load and 1440px document/viewport width; no horizontal overflow. Console-specific monitoring was not exercised in this pass. This is website deployment evidence, not new desktop acceptance.

Local comparator checks: previous desktop-documentation-only commit `dea0424` returns 0; website correction returns 1. This report is deliberately outside website/ to exercise the live skip behavior on its push. The final deployment status can be inspected with `vercel ls blunted` and `vercel inspect <deployment> --logs`.

No user writing, installed app or desktop binaries were changed. Live skip verification is reported separately after this report's commit is pushed.

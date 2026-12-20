# blunted website

Static marketing/download site. The publishable files are in `public/`, including the homepage, styles, scripts, release notes, imagery, `robots.txt`, and verified desktop installers under `public/downloads/`. It does not bundle the editor, user data, Rust, Harper/WASM, or build desktop installers. Both the Apple Silicon macOS DMG (~11.2 MB) and the Windows x64 NSIS installer (~10.8 MB, using the WebView2 download bootstrapper) are prebuilt release artifacts served directly by the website with attachment headers. Visitor downloads are served directly from the website rather than redirecting through GitHub Releases, even though the repository (https://github.com/therawlogs/blunted) is public under MITNC-1.0.

## Vercel

Recommended project Root Directory: `website`. Framework preset: **Other**. `website/vercel.json` disables dependency installation and build commands and publishes only `public`.

An existing Vercel project using the repository root also works: the root `vercel.json` disables installation/build and publishes only `website/public`. Do not select a Rust framework or run `npm run build:tauri`. No environment variables are required.

Use one of these root choices; remove stale dashboard overrides/config-file paths that point elsewhere. Redeploy the latest commit after changing Root Directory. The project settings must allow configuration from the selected root's `vercel.json`.

`.vercelignore` excludes desktop source, dependencies and local evidence from root CLI uploads. For a CLI upload containing only website source, run `vercel` from `website/`. Git deployments still check out the repository; the output directory controls which files are served. Desktop source stays in GitHub.

## Local preview

From the repository root:

```sh
python3 -m http.server 4173 --directory website/public
```

Visit http://localhost:4173. No install/build step is required. This is a static HTML site, so opening an HTML file also works if asset URLs are served from the site root.

The Write, Review and Keep descriptions live in `public/index.html`. Each experience link targets a readable section. `public/site.js` enhances those links into keyboard-operated tabs. From the repository root, `npm test` covers the HTML fallback, tab navigation and page freshness alongside the app tests.

The homepage includes an illustrative writing desk and a screenshot of the app; neither is an interactive editor. When releasing a new desktop version, update all version labels and asset URLs in `public/index.html` together and verify each asset against the published release.

## Automatic deployments

Production: https://www.useblunted.com (aliased alongside https://blunted.vercel.app). The Vercel project `therawlogs/blunted` is connected to this repository, production branch `main`, Root Directory `website`, Framework Other, Output Directory `public`, with install/build commands explicitly empty and outside-root source access disabled.

The project Ignored Build Step is `git diff --quiet HEAD^ HEAD -- .`, executed in `website`. Exit 0 skips unchanged website content; exit 1 deploys a website change. Keep `.git/` out of `.vercelignore`: the Git integration needs repository metadata for this comparison, although only `public` is served. First commits or missing comparison history require operator inspection.

Desktop Mac/Windows builds remain separate GitHub Actions workflows triggered by version tags or manual dispatch; Vercel does not run Cargo, Tauri or the root npm build. Root JavaScript CI still runs normally.

The v2.1.0 buttons serve `blunted_2.1.0_aarch64.dmg` (SHA-256 `a68500fcb8d62aebac73acb118e585d57bcc42aff1d0cf8019466db1f6cbc40b`) and `blunted_2.1.0_x64-setup.exe` (SHA-256 `f4e8eee618d7205eeeeaf75c7dd28fcfcc88abd6b97673d4e5d64b7bd00817ce`) directly as attachments. The release-status page (`/release-v2.1.html`) discloses pending native and human acceptance.

## License and crawlers

`public/index.html` and `public/release-v2.1.html` link to the public GitHub repository (https://github.com/therawlogs/blunted) and the **MIT + NO CLAUDE License (`MITNC-1.0`)** (source-available, not OSI Open Source). `public/robots.txt` disallows Anthropic crawlers (`ClaudeBot`, `Claude-Web`, `Claude-User`, `Claude-SearchBot`, and `anthropic-ai`) to align the website with `MITNC-1.0`.

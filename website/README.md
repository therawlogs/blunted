# blunted website

Static marketing/download site. The publishable files are in `public/`, including the homepage, styles, scripts, release notes, imagery, and `robots.txt`. It does not bundle the editor, user data, Rust, or desktop installers — both the Apple Silicon macOS DMG and the Windows x64 NSIS installer are hosted on GitHub Releases (`https://github.com/therawlogs/blunted/releases/latest`), and the repository (https://github.com/therawlogs/blunted) is public under MITNC-1.0.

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

The homepage pairs a minimal hero and real 2× Retina screenshot of blunted v2.2.2 Review mode (`public/blunted-sample-article.png`) with the tabbed Experience section, three core capability summaries, and direct download buttons for all five v2.2.2 release assets. When releasing a new desktop version, update all version labels, file sizes, checksums, and asset URLs in `public/index.html` and `public/release-v2.2.html` together and verify each asset against the published release.

## Automatic deployments

Production: https://www.useblunted.com (aliased alongside https://blunted.vercel.app). The Vercel project `therawlogs/blunted` is connected to this repository, production branch `main`, Root Directory `website`, Framework Other, Output Directory `public`, with install/build commands explicitly empty and outside-root source access disabled.

The project Ignored Build Step is `git diff --quiet HEAD^ HEAD -- .`, executed in `website`. Exit 0 skips unchanged website content; exit 1 deploys a website change. Keep `.git/` out of `.vercelignore`: the Git integration needs repository metadata for this comparison, although only `public` is served. First commits or missing comparison history require operator inspection.

Desktop Mac/Windows builds remain separate GitHub Actions workflows triggered by version tags or manual dispatch; Vercel does not run Cargo, Tauri or the root npm build. Root JavaScript CI still runs normally.

Both `public/index.html` and `public/release-v2.2.html` provide direct download buttons for all 5 v2.2.2 GitHub Release assets: `blunted_2.2.2_aarch64.dmg` (`1,614,886` B, SHA-256 `e684515a05bb3fae758e2c0d70b19b72ed87503ec182f78dd0c6829adafe9c8b`), `blunted_2.2.2_x64-setup.exe` (`1,233,474` B, SHA-256 `ba386a3925910e16d0f970586d74ac32cf7f1a864a4798fa068d8cea1f62b018`), portable `index.html` (`319,590` B, SHA-256 `20ac0f2be78b19c06cb3ef0127c9cd40ef9f49f9d14059f528511209dc4c6df1`), `blunted-win-x64-setup.zip` (`1,214,711` B, SHA-256 `d6fd3af1dd537170f9a2d100cdd39d9811e0b184553026cd7453ebc5e6e3e103`), and `SHA256SUMS.txt` (`355` B, SHA-256 `e08fba3e36947abb484fac0a2ee0cb7a43f0483f0baec2e5f33eb763fb7f6107`), plus pending native and human acceptance disclosures.

## License and crawlers

`public/index.html` and `public/release-v2.2.html` link to the public GitHub repository (https://github.com/therawlogs/blunted) and the **MIT + NO CLAUDE License (`MITNC-1.0`)** (source-available, not OSI Open Source). `public/robots.txt` disallows Anthropic crawlers (`ClaudeBot`, `Claude-Web`, `Claude-User`, `Claude-SearchBot`, and `anthropic-ai`) to align the website with `MITNC-1.0`.

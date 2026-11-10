# blunted website

Static marketing/download site. The publishable files are in `public/`, including the homepage, styles, scripts, release notes, imagery, and verified macOS DMGs under `public/downloads/`. It does not bundle the editor, user data, Rust, Harper/WASM, or build desktop installers. The Mac installer is a prebuilt release artifact served directly by the website. The 228 MB offline Windows installer exceeds the Vercel Hobby static-file limit, so its button links to the public Google Drive download. Google may display an executable-file warning; choose “Download anyway” to continue. Neither visitor download depends on access to the private GitHub repo.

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

Production: https://blunted.vercel.app. The Vercel project `therawlogs/blunted` is connected to this repository, production branch `main`, Root Directory `website`, Framework Other, Output Directory `public`, with install/build commands explicitly empty and outside-root source access disabled.

The project Ignored Build Step is `git diff --quiet HEAD^ HEAD -- .`, executed in `website`. Exit 0 skips unchanged website content; exit 1 deploys a website change. Keep `.git/` out of `.vercelignore`: the Git integration needs repository metadata for this comparison, although only `public` is served. First commits or missing comparison history require operator inspection.

Desktop Mac/Windows builds remain separate GitHub Actions workflows triggered by version tags or manual dispatch; Vercel does not run Cargo, Tauri or the root npm build. Root JavaScript CI still runs normally.

The v2.0 Mac button serves `blunted_2.0.0_aarch64.dmg` as an attachment. Its SHA-256 is `0b483c84cba53e8010e7f95714e45adf9b7b9494b2dbfabefd339139030695f1`. The Windows installer has a recorded CI SHA-256 of `83e19eddd46f47bef5d6547c24ba37b0aa0a857b8b3fbd873949a84f07a5d668`. The release-status page discloses pending native and human acceptance.

# blunted website

Static marketing/download site. The publishable files are `public/index.html`, `public/icon.png` and the verified macOS DMG under `public/downloads/`. It does not bundle the editor, user data, Rust, Harper/WASM, or build desktop installers. The Mac installer is a prebuilt release artifact served directly by the website; the private GitHub repo is not a visitor download dependency.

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

The preview illustration is labelled illustrative; its Apply label is not an interactive editor. When releasing a new desktop version, update all version labels and asset URLs in `public/index.html` together and verify each asset against the published release.

## Automatic deployments

Production: https://blunted.vercel.app. The Vercel project `therawlogs/blunted` is connected to this repository, production branch `main`, Root Directory `website`, Framework Other, Output Directory `public`, with install/build commands explicitly empty and outside-root source access disabled.

The project Ignored Build Step is `git diff --quiet HEAD^ HEAD -- .`, executed in `website`. Exit 0 skips unchanged website content; exit 1 deploys a website change. Keep `.git/` out of `.vercelignore`: the Git integration needs repository metadata for this comparison, although only `public` is served. First commits or missing comparison history require operator inspection.

Desktop Mac/Windows builds remain separate GitHub Actions workflows triggered by version tags or manual dispatch; Vercel does not run Cargo, Tauri or the root npm build. Root JavaScript CI still runs normally.

Current public download: macOS Apple Silicon v1.2.1 only. Windows and portable download buttons are not published. The DMG matches the recorded release SHA-256 `db30192afc7298508ca1ec4383848c40db80bf6ed598765996a1d753f46eef43`; `/downloads/*` is served as an attachment. No Blob storage is used.

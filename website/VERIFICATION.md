# Website verification — 31 October 2026

- Browser preview at 1440, 375 and 320 CSS pixels: document scroll width equals viewport width.
- Desktop/mobile screenshots inspected. Full-page screenshot stitching repeated viewport content, so viewport screenshots and DOM measurements were used for layout evidence.
- Download anchor reaches the download section; FAQ disclosure opens; icon loads.
- Internal anchor targets resolve. Both Vercel configs disable install/build and point to an output containing only `index.html` and `icon.png`.
- Mac/Windows/portable asset names match GitHub's published v1.2.1 release.
- Existing JavaScript suite: 138 passed, zero failed. No desktop source or writing changes.
- Independent static code/adversarial reviews: no remaining blockers after header wrapping and heading hierarchy fixes. Scoped documentation review passed; formal gstack bound audit receipt unavailable, not claimed.
- Initial CLI production deployment passed: https://blunted.vercel.app returned 200, matched the committed HTML SHA-256, had no horizontal overflow at 1440/375px, and download navigation/FAQ worked. Rust source and package.json returned 404.
- PR #4 merged at e38ee7cf858c80c74ba830ccded3e329ca9a0e33. Git integration triggered automatically. Its first build failed because `.vercelignore` removed `.git/` before the ignored-build comparison. The packaging fix retains Git metadata for the comparison; production confirmation is recorded separately.
- Website evidence does not establish desktop accessibility or clean-machine acceptance.

## 2026-11-01: mobile readability and freshness

- Replaced accumulated size-reduction overrides with desktop and mobile layouts. Phones/tablets use natural vertical scrolling, 16px introductory text, a 52px CTA and a keyboard/touch-scrollable single screenshot. Desktop remains one screen.
- Browser measurements: no horizontal document overflow at 320×568, 375×667, 390×844, 768×1024, 844×390, 1280×720 and 1440×900. Download visible before scrolling in each. Mobile is intentionally taller than one viewport.
- HTML and mutable assets use `no-store`; versioned installer downloads retain immutable caching. A visible open page checks for changed HTML every minute and on return/focus. Offline/errors leave the page usable.
- Existing tabs loaded before the freshness script cannot be retroactively updated by new server headers. Future navigations receive the new policy.
- `node --test website/freshness.test.mjs`: 2 passed. `npm test`: 138 passed. These are browser viewport checks, not physical iPhone/Safari device acceptance.

## 2026-11-01: aligned preview and writing directory

- Unified desktop hero/preview spacing; replaced fixed screenshot panning with a responsive text-based app preview. Article and correction panel stack below 500px; tablet/phone hero stacks below 1000px. No screenshot asset download is needed on the homepage.
- Replaced bottom account/subscription text with one Written with blunted link. Directory provides logo/home, the two requested HTTPS links, and mailto:hi@useblunted.com submission link.
- Browser screenshots visually inspected for desktop and 390px phone layout. Phone content scrolls naturally; physical device/Safari verification remains open.

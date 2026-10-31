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

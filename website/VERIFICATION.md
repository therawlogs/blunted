# Website verification — 31 October 2026

- Browser preview at 1440, 375 and 320 CSS pixels: document scroll width equals viewport width.
- Desktop/mobile screenshots inspected. Full-page screenshot stitching repeated viewport content, so viewport screenshots and DOM measurements were used for layout evidence.
- Download anchor reaches the download section; FAQ disclosure opens; icon loads.
- Internal anchor targets resolve. Both Vercel configs disable install/build and point to an output containing only `index.html` and `icon.png`.
- Mac/Windows/portable asset names match GitHub's published v1.2.1 release.
- Existing JavaScript suite: 138 passed, zero failed. No desktop source or writing changes.
- Independent static code/adversarial reviews: no remaining blockers after header wrapping and heading hierarchy fixes. Scoped documentation review passed; formal gstack bound audit receipt unavailable, not claimed.
- Live Vercel deployment is pending project creation by the user. This is local website verification, not new desktop accessibility or clean-machine acceptance.

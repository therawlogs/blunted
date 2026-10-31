# Mac accessibility manual acceptance runbook

Applies to installed `/Applications/blunted.app` v1.2.1. These steps are **pending manual execution**, not passing evidence. Record macOS version, app About version, input source, zoom, date, observed result and any exact failed announcement/key sequence. Never use Clear confirmation against the real library.

## Protect writing and prepare a fixture

1. Open Finder → Applications → blunted. In the blunted menu choose About blunted and confirm 1.2.1.
2. Choose More → New article. Title it `Manual accessibility test`. Work only in this new article; keep existing articles unchanged. Leave this test article in the library afterward rather than permanently deleting anything.
3. Enter the following body, wait for Saved, and keep a copy of it for comparison:

```markdown
# Test heading

This is teh sample sentence for an offline spelling review.

### Test subsection

This paragraph is only synthetic test writing.
```

4. Note the current system input source, VoiceOver state, keyboard-navigation state and input-menu visibility before changing them. Restore these after testing. Copy/export only this synthetic article if collecting evidence; exclude real writing and library paths.

## VoiceOver: speech, order and correction actions

1. System Settings → Accessibility → VoiceOver → turn VoiceOver on. If the welcome/tutorial opens, choose the option to use VoiceOver rather than starting training. Verify you actually hear speech. Command-F5 is an alternative; some keyboards require Fn. A switch merely reading on is insufficient evidence.
2. `VO` below means Control+Option. For visual evidence, open VoiceOver Utility with VO+Fn+F8 → Visuals → Panels and Menus → Show caption panel. Alternatively toggle the caption panel with VO+Fn+Command+F10. Read/capture only synthetic content. Confirm captions change as navigation moves, and separately confirm audible speech.
3. Return to blunted with Command+Tab. Use VO+Right/Left to traverse; VO+Space activates. If VoiceOver asks you to interact with a group/web area, use VO+Shift+Down; VO+Shift+Up exits it. Record any unexpected trap or unnamed control.
4. Traverse both skip links, Articles, Write/Review/Read, More, title, document body and word-count control. Expected: useful names and roles; selected view announced; title/body distinguishable; synthetic text readable. Activate Skip to article and confirm editor focus.
5. Activate Review. Traverse Reviewer, Options, Previous/Next note and All notes. In Clarity, find the spelling note for the fixture (if absent, record that result). Read Original, Proposed and suggestion selection. Expected: text and actions are understandable without guessing from position or color.
6. Activate Apply change on a supported spelling suggestion. Expected: only the proposed source text changes, review reanalyses and save completes. Return to the editor and Command+Z once; expected: the correction is restored exactly. Do not apply a different suggestion just to pass this step.
7. Select Structure in Reviewer. For the heading-level gap, read its original/proposed preview and available Apply action. Apply, return to editor, then Command+Z once. Expected: only heading markers change, then original Markdown returns exactly.
8. More → Settings. Traverse Close, Appearance/Review/Library and the active section controls. Confirm names, current values and saved feedback are spoken. Visit each section. At the ends, continue forward/backward; record extra document/group stops and any actionable control reached outside the dialog.
9. Library → Clear local data…: expected spoken warning includes irreversible removal; Cancel is initially focused; both actions are named. **Press Escape; never activate Clear all local data.** Expected: no writing removed; focus returns to the launcher. Repeat and activate Cancel with VO+Space.
10. Escape closes Settings. Confirm focus returns to a useful main-app control. Test Read: heading/body should be announced in reading order, with no editable-body ambiguity.
11. Set View → Zoom to 200% and repeat representative navigation, preview and Clear cancellation. Command+0 resets. Restore VoiceOver/caption and other system preferences to their original states.

Pass only if audible output and navigation were actually exercised. AX names or captions alone do not establish audible speech acceptance. Record a separate result for speech, reading order, correction actions, Undo, dialogs and zoom.

Apple references: [VoiceOver basics](https://support.apple.com/guide/voiceover/get-started-with-voiceover-vo4be8816d70/mac), [caption-panel controls](https://support.apple.com/guide/voiceover/use-the-braille-and-caption-panel-unac078/mac).

## IME: real marked text, conversion, cancellation and persistence

1. Turn VoiceOver off for this separate test if it was originally off. System Settings → Keyboard → Text Input → Edit… → Add (+) → Japanese → Japanese–Romaji → Add. This is the bundled macOS input method; no dictionary/model download is required for blunted.
2. Select Japanese–Romaji in that list. Record Live Conversion's original value, then turn it off for a predictable Space-to-convert test. Ensure Hiragana is enabled. In All Input Sources, enable Show Input menu in menu bar if needed; Done.
3. Return to the **synthetic test article** in Write. Use the menu-bar input menu to select Hiragana explicitly; verify its checkmark/あ indicator. Do not rely on Control+Space: that shortcut failed to establish composition in automation.
4. Put the caret at the body end and add a new blank line. Type `nihon` using physical keys, not paste. Expected: marked/underlined `にほん`, not Latin `nihon`. If Latin appears, stop and correct the input-source selection before counting a test.
5. Before committing, pause long enough for normal review/autosave work. Expected: no lost/duplicated characters, caret jump or unsolicited Apply. Record what is shown; an incomplete preedit is not a committed persistence result.
6. Press Space to convert; select the `日本` candidate with arrow keys/Space as offered; Return commits it. Expected: exactly one `日本`, with all preceding Markdown/body unchanged. Wait for Saved.
7. Start another `nihon` conversion. Press Escape to dismiss/revert the candidate selection; record the resulting marked text. Escape may return conversion to kana rather than delete the whole entry. Ensure no earlier committed text disappears. Remove only this additional test input and commit/cancel as needed before continuing.
8. Test Backspace during a fresh marked sequence and enter it again. Commit; confirm no duplication. Command+Z and record the native IME undo grouping and exact resulting body; do not assume uncommitted keystrokes have the same grouping as an applied proofreading correction.
9. Leave a final, clearly recorded committed line `日本`. Switch back to U.S. using the input menu. Wait for Saved, quit with Command+Q, then reopen from Applications. Expected: committed `日本` and all preceding Markdown/body match exactly. Repeat basic composition in the title field on this test article, then restore its test title and save.
10. Repeat a commit with native 200% zoom; reset with Command+0. Retain the synthetic article. Remove the temporary Japanese source if it was added only for testing; restore Live Conversion if retaining it, original input source, input-menu visibility and Globe behavior.

Record separate outcomes for marked text observed, candidate conversion, cancellation, Backspace, commit, Undo, autosave/reopen and title/body. Pasting Japanese text does not satisfy these checks.

Apple references: [Japanese input setup](https://support.apple.com/en-gb/guide/japanese-input-method/jpim10267/mac), [Japanese Input Method guide](https://support.apple.com/guide/japanese-input-method/welcome/mac).

## Remaining measured layout/accessibility sweep

1. Record actual native window width/height in macOS points using Accessibility Inspector; do not infer a 320px viewport from a screenshot. Drag the window to its minimum supported width and record that minimum. Inspect at native 100% and View → Zoom to 200%.
2. On the fixture, visit Write, Clarity preview/actions, Structure preview/actions, Read, Outline, All notes, Options, More/Format/Export and all three Settings sections including expanded disclosures. Inspect vertical scrolling, long labels, focus visibility, tooltips and any horizontal clipping. Open Articles only with private content protected; do not publish real titles.
3. Temporarily enable System Settings → Keyboard → Keyboard navigation. Use Tab and Shift+Tab through each route, Space/Return to activate and Escape to close. Confirm visible focus follows the active control; no keyboard trap; dialog background actions cannot be reached. Do not confirm Clear or change the real library. Restore the preference afterward.
4. Use Accessibility Inspector/its audit and a color contrast meter to record **rendered** text/background and focus/control-border colors, ratios, bounds and measurement units for each state in light and dark appearance. Include muted/help/error text, placeholders, selected/hover/focus/disabled controls and destructive warning. Reuse existing placeholder evidence only for that specific state; do not call it a full contrast audit.
5. Record each target's rendered bounds in CSS pixels (or the documented native-point-to-CSS conversion), spacing and whether a size/spacing exception applies. Existing source CSS or zoomed screenshot pixels alone are not measured target-size acceptance.
6. Restore original theme, zoom, window geometry and system preferences. Verify the synthetic body and existing writing remain intact. Findings are pass/fail/incomplete per control and state, rather than a blanket accessibility certification.

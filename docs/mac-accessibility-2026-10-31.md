# Installed Mac accessibility follow-up — 31 October 2026

Scope: `/Applications/blunted.app` v1.2.1, existing developer Mac, native computer-control observations. Only the existing synthetic autosave article was edited. No real article was edited and Clear was never confirmed.

| Check | Outcome and evidence |
| --- | --- |
| Native 200% Settings | Passed scoped smoke: View → Zoom to 200% enlarged the whole interface. Appearance controls including Font and Line spacing remained reachable by scrolling; Review disclosures and saved feedback remained reachable at the bottom. Library and Clear confirmation were reachable. Screenshots were inspected directly. This is not an exhaustive all-view reflow audit. |
| Settings native accessibility names | Passed scoped inspection: Appearance, Review, Library, theme/font/spacing, spelling/grammar checkboxes, English variety, reading speed, disclosures, autosave/private-session controls, import/export and Clear had native AX names/values. This does not establish spoken announcements. |
| Settings keyboard focus | Partial: Tab moved from theme to text-size slider and through remaining Appearance inputs. After the last input, focus reached the HTML content, then Settings container, then Close. System keyboard navigation was off. Follow-up with system keyboard navigation temporarily enabled: Tab reached Close, Appearance/Review toggles and all Appearance inputs; Space activated Review. Tab then reached Library, spelling/grammar checkboxes, variety/profile, reading speed (selected value 200), block-quotes checkbox and all four Review disclosures. After the last disclosure, focus reached HTML content. No actionable background control was observed, but the extra document/container stops mean complete modal-confinement acceptance remains open. Cmd+comma did not open Settings in this run; More → Settings did. |
| Clear at installed native 200% | Passed non-destructive check: AX exposed named warning and both Cancel/destructive buttons. Screenshot showed complete readable warning and visible blue Cancel focus. Escape cancelled and restored focus to Clear local data launcher. No deletion was performed. |
| Restore zoom/settings | Cmd+0 reset zoom; Escape closed Settings; synthetic article showed Saved with its exact pre-test body. |
| VoiceOver speech/read order | Blocked/incomplete: initially off; Cmd+F5 did not enable it. Accessibility → VoiceOver switch was set on and observed on. Binding the VoiceOver process timed out (~7 seconds); subsequent VO navigation produced no observable speech/caption evidence. Later Settings showed the switch off. No spoken-output or full VO traversal pass is claimed. VoiceOver was left off. |
| Genuine IME composition | Blocked/incomplete: initially only U.S. input source. Bundled Japanese–Romaji was temporarily added (Hiragana available, Live Conversion on). Ctrl+Space followed by individual physical-key inputs n/i/h/o/n produced Latin `nihon`, not observed marked text or candidates. Binding TextInputMenuAgent timed out (~254 seconds). This is not a composition pass. The suffix was removed and the original synthetic body restored and saved. |
| System cleanup | Temporary Japanese source removed; U.S. only restored; input menu visibility off and Globe action Show Emoji & Symbols restored to observed original values. System keyboard navigation was temporarily enabled for traversal, then restored off. |
| Writing preservation | All eight original article/history SHA-256 hashes rechecked after testing and unchanged. Private backup retained; no real writing or private library paths included here. App left open on synthetic article. |

## Additional installed-app checks

A second non-destructive pass verified Write and Read at native 200%, and Clarity's original/proposed preview, suggestion selector, Apply/Show passage/Dismiss all reachable by scrolling. Read exposed the test title as heading level 1 and its body as readable text. No suggestion was applied and no article content changed.

Main-view Tab traversal reached Review, Read, More, title, body, word count, both skip links and Articles; activating Skip to article moved focus to the body. Review Tab traversal from Reviewer reached Options, Previous/Next note, All notes, Suggestion, Apply change, Show passage and Dismiss. This closes those specific reachability checks, not complete screen-reader behavior or all dialogs.

A native resize attempt did not establish a reliable narrow viewport; a subsequent corner operation returned windowNotFoundAtPosition. No narrow-width/reflow pass or exact window-size claim is made. Native 100% and Write view were restored. All eight original article/history hashes were rechecked unchanged; synthetic body remained exact and Saved. No product code changed.

[Exact manual VoiceOver, IME and measured accessibility steps](mac-accessibility-manual.md) are supplied for operator completion. Their expected results are not recorded as passes.

## Still open on this Mac

Actual VoiceOver speech/read order and complete keyboard traversal; genuine IME marked-text conversion, cancellation, commit, Undo and persistence; exhaustive all-view keyboard traversal and modal-focus audit; exhaustive rendered target sizes, contrast/focus and narrow/all-view native 200% reflow. Runtime IPC denial and precise native input-to-frame timing also remain open. The native automation limitations above are not app failures or passing acceptance evidence.

## Other acceptance environments

Windows remains separate: disconnected WebView2 absent/present installation and upgrade; writing preservation; installed storage/recovery/export/IPC/Clear/Undo; Windows screen reader/IME/200% accessibility and native timing.

Clean Mac remains separate: published installer disconnected first launch and upgrade with writing/history preserved, plus clean installed storage/recovery/export/IPC/Clear/Undo. Existing-machine checks do not replace this.

Five independent writers remain separate: real participants complete writing/headings, both reviews, preview/Apply/Undo, export/reopen and restore into a separate library, with recorded findings and acceptance.

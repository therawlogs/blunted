# v2.0 Windows owner acceptance

This is a check sheet for the owner’s Windows native test. It is not a passing receipt. Open the [v2.0.0 Windows installer on Google Drive](https://drive.google.com/uc?export=download&id=1GUGB74zUEqkl5IObevm398wMUMOla8XB), then choose “Download anyway” on Google's warning page. Verify SHA-256 `83e19eddd46f47bef5d6547c24ba37b0aa0a857b8b3fbd873949a84f07a5d668`. Test against a disposable library and synthetic prose; keep the existing writing library untouched. Record the Windows version, app version, and whether Windows displayed an unsigned-app warning.

| Scenario | Expected behavior | Observed / evidence |
| --- | --- | --- |
| Install and open v2.0.0; select a disposable library. | App opens, uses only the chosen library, and reopens it after restart. | Pending owner check. |
| Type a supported long declarative sentence; Review → Clarity; inspect and Apply a split; Ctrl+Z and Ctrl+Y. | Full-sentence preview, one undoable edit, exact Undo/Redo. | Pending owner check. |
| Try a question, quoted testimony, denial, and an opening with a dependent tag question. | Unsafe generated Apply is absent; guidance does not alter prose. | Pending owner check. |
| Review → Structure; choose a nondefault paragraph boundary; Apply; Ctrl+Z. | No boundary preselected, full before/after preview, exact Undo. | Pending owner check. |
| Switch Write → Read → Review → Write with a selection and an unsaved edit. | Selection, position, content, and native Undo remain usable. | Pending owner check. |
| Add a passage note and next-step note; save a cut; create a named checkpoint; restart. | All editorial records survive; ordinary Markdown, text, Copy, Read, and Print omit them. | Pending owner check. |
| Export a full working copy, then import it as a separate article. | JSON includes private editorial material; import retains source article and creates a new article ID. | Pending owner check. |
| Exercise private session and a simulated storage failure on disposable material. | Private content stays out of disk saves; failed save leaves material available for full export. | Pending owner check. |

Please report any exact text change, lost Undo step, missing private record, failed export, or private content in an ordinary output with the smallest synthetic reproduction. The independent editor and writer sessions remain separate acceptance gates.

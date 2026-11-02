import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { harness as appHarness, article, ticks, buttons } from "./support/editorial-harness.js";

const source = readFileSync(new URL("../src/ui/editorial.js", import.meta.url), "utf8");
const shell = readFileSync(new URL("../src/ui/shell.html", import.meta.url), "utf8");

// This harness checks the panel's state transitions. Native focus, Undo, layout,
// print and screen-reader behavior require the separate real-interface gates.
function harness({ action, confirm = () => true } = {}) {
  const nodes = new Map(), calls = [];
  let closed = 0, desk;
  const document = { activeElement: null };
  class Element {
    constructor(tag = "div") {
      this.tagName = tag.toUpperCase(); this.children = []; this.listeners = {};
      this.value = ""; this.hidden = false; this.disabled = false;
      this.checked = false; this.open = false; this.isConnected = true;
      this.attributes = {}; this._text = "";
    }
    set id(value) { this._id = value; nodes.set(value, this); }
    get id() { return this._id; }
    set textContent(value) {
      this.children.forEach(child => child.detach()); this.children = [];
      this._text = String(value);
    }
    get textContent() { return this._text + this.children.map(child => child.textContent).join(""); }
    detach() {
      this.isConnected = false;
      if (this.id && nodes.get(this.id) === this) nodes.delete(this.id);
      this.children.forEach(child => child.detach());
    }
    appendChild(child) { this.children.push(child); child.isConnected = true; return child; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener(name, listener) { (this.listeners[name] ||= []).push(listener); }
    async dispatch(name, event = {}) {
      for (const listener of this.listeners[name] || []) await listener(event);
    }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const ids = [...shell.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, "the shell must not contain duplicate IDs");
  ids.forEach(id => { const element = new Element(); element.id = id; });
  document.getElementById = id => nodes.get(id) || null;
  document.createElement = tag => new Element(tag);
  const state = {
    article: { id: "a", title: "Working title", body: "Before.\r\n\r\nA selected passage. Another sentence.\r\n\r\nAfter." },
    editorial: { nextStep: "Saved next step", notes: [], preserves: [], keeps: [], cuts: [], checkpoints: [], alternative: null },
    blocked: "", busy: false, saved: false, privateSession: false, autosave: true,
    selection: { from: 11, to: 30 }, checkpointSavedIds: [], alternativeStale: false, cutPreview: null,
  };
  const window = { confirm };
  vm.runInNewContext(source, { window, document });
  desk = window.BluntedEditorialUI({
    read: () => state,
    action: async (name, payload) => { calls.push({ name, payload }); return action ? action(name, payload, state, desk) : true; },
    onClose: () => { closed += 1; },
  });
  desk.open();
  return {
    state, desk, calls, nodes, closed: () => closed,
    element: id => { assert.ok(nodes.has(id), "Expected panel control: " + id); return nodes.get(id); },
    async click(id) { const element = nodes.get(id); element.focus(); await element.dispatch("click"); await new Promise(resolve => setImmediate(resolve)); },
    async type(id, value) { const element = nodes.get(id); element.focus(); element.value = value; await element.dispatch("input"); },
  };
}

function alternative(state) {
  state.editorial.alternative = {
    id: "alt", articleId: "a", baseTitle: state.article.title, baseBody: state.article.body,
    from: 11, to: 30, original: "A selected passage.", replacement: "A different passage.", status: "draft",
  };
}

test("a rejected next-step save retains the exact unfinished text", async () => {
  const h = harness({ action: () => false });
  await h.type("deskNextStep", "  Unfinished next step 📝\r\nKeep its whitespace.  ");
  await h.click("deskNextStepSave");
  assert.equal(h.element("deskNextStep").value, "  Unfinished next step 📝\r\nKeep its whitespace.  ");
  assert.equal(h.desk.hasUnsaved(), true);
  assert.equal(h.state.editorial.nextStep, "Saved next step");
});

test("a rejected alternative save and rejected close retain the author's edits", async () => {
  const h = harness({ action: () => false }); alternative(h.state); h.desk.render();
  await h.type("deskAlternativeText", "A new experiment.\nStill unfinished.");
  await h.click("deskAlternativeSave");
  assert.equal(h.element("deskAlternativeText").value, "A new experiment.\nStill unfinished.");
  assert.equal(h.desk.hasUnsaved(), true);
  await h.click("deskAlternativeClose");
  assert.equal(h.element("deskAlternativeText").value, "A new experiment.\nStill unfinished.");
  assert.equal(h.desk.hasUnsaved(), true);
});

test("a note save does not discard another unfinished field while returning to the editor", async () => {
  const h = harness({ action: (name, payload, state, desk) => {
    if (name === "noteSave") {
      state.editorial.notes.push({ id: "n", text: payload.text, anchor: null });
      desk.close({ force: true });
    }
    return true;
  } });
  await h.type("deskNextStep", "An unfinished next step");
  await h.type("deskNoteText", "Saved note");
  await h.click("deskNoteSave");
  assert.equal(h.state.editorial.notes[0].text, "Saved note");
  assert.equal(h.element("editorialDialog").hidden, false);
  assert.equal(h.element("deskNextStep").value, "An unfinished next step");
  assert.equal(h.desk.hasUnsaved(), true);
  assert.equal(h.closed(), 0);
  assert.match(h.element("editorialStatus").textContent, /other unfinished fields/);
});

test("an approved article transition explicitly clears unfinished fields", async () => {
  const h = harness({ confirm: () => false });
  await h.type("deskNoteText", "Temporary draft");
  assert.equal(h.desk.close(), false);
  assert.equal(h.element("editorialDialog").hidden, false);
  h.state.busy = true;
  assert.equal(h.desk.close({ force: true, discard: true }), true);
  assert.equal(h.desk.hasUnsaved(), false);
  h.state.busy = false; h.state.article.id = "other"; h.desk.open();
  assert.equal(h.element("deskNoteText").value, "");
});

test("editing a note is local and requires consent before replacing an unfinished note", async () => {
  let allow = false;
  const h = harness({ confirm: () => allow });
  h.state.editorial.notes.push({ id: "n", text: "Existing note", anchor: null }); h.desk.render();
  await h.type("deskNoteText", "New unsaved note");
  await h.click("desk-note-edit-n");
  assert.equal(h.element("deskNoteText").value, "New unsaved note");
  allow = true; await h.click("desk-note-edit-n");
  assert.equal(h.element("deskNoteText").value, "Existing note");
  assert.equal(h.calls.length, 0);
});

test("stale alternatives cannot apply, and unsaved alternative edits cannot be retargeted", async () => {
  const h = harness(); alternative(h.state); h.state.alternativeStale = true; h.desk.render();
  assert.equal(h.element("deskAlternativeApply").disabled, true);
  assert.match(h.element("deskAlternativeState").textContent, /manuscript has changed/);
  await h.type("deskAlternativeText", "Keep this unfinished version");
  assert.equal(h.element("deskAlternativeRetarget").disabled, true);
  await h.click("deskAlternativeRetarget");
  assert.equal(h.calls.length, 0);
  assert.equal(h.element("deskAlternativeText").value, "Keep this unfinished version");
});

test("alternative previews show the entire containing paragraph and adjacent context", () => {
  const h = harness(); alternative(h.state); h.desk.render();
  assert.equal(h.element("deskAlternativeParagraph").textContent, "A selected passage. Another sentence.");
  assert.equal(h.element("deskAlternativePreview").textContent, "A different passage. Another sentence.");
  assert.equal(h.element("deskAlternativeContext").textContent, h.state.article.body);
  h.state.editorial.alternative.status = "applied"; h.desk.render();
  assert.equal(h.element("deskAlternativeClose").textContent, "Close experiment");
  assert.equal(h.element("deskAlternativeApply").disabled, true);
});

test("checkpoint labels distinguish unacknowledged, saved and private material", async () => {
  const h = harness();
  h.state.editorial.checkpoints.push({ id: "cp", name: "Before revision", createdAt: "2026-11-02T00:00:00Z", snapshot: { title: "Draft", body: "Body" } });
  h.desk.render(); assert.match(h.element("deskCheckpoints").textContent, /Unsaved checkpoint/);
  h.state.checkpointSavedIds = ["cp"]; h.desk.render(); assert.match(h.element("deskCheckpoints").textContent, /Saved checkpoint/);
  h.state.privateSession = true; h.desk.render(); assert.match(h.element("deskCheckpoints").textContent, /Temporary checkpoint/);
  assert.equal(h.element("desk-checkpoint-restore-cp").textContent, "Keep temporary copy and restore");
  await h.type("deskNextStep", "Not in the checkpoint yet");
  await h.click("desk-checkpoint-restore-cp");
  assert.equal(h.calls.length, 0);
  assert.match(h.element("editorialStatus").textContent, /unfinished fields before restoring/);
});

test("blocked saves preserve recovery access and busy operations block dismissal", async () => {
  const h = harness(); h.state.blocked = "Unsupported editorial data; export a working copy."; h.desk.render();
  assert.equal(h.element("deskNoteSave").disabled, true);
  assert.equal(h.element("exportWorkingCopy").disabled, false);
  await h.click("deskNextStepSave"); assert.equal(h.calls.length, 0);
  h.state.blocked = ""; h.state.busy = true; h.desk.render();
  assert.equal(h.desk.close(), false);
  let prevented = false;
  await h.element("editorialDialog").dispatch("cancel", { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(h.element("editorialDialog").open, true);
});

test("saved cuts display private attribution and dispatch only an explicit insertion preview", async () => {
  const h = harness(); h.state.editorial.cuts.push({ id: "cut", text: "<b>Exact Markdown</b>", sourceTitle: "Source title", before: "Before ", after: " after", createdAt: "2026-11-02", annotations: [{ kind: "note", text: "Attribution sentinel" }] });
  h.desk.render();
  assert.match(h.element("deskCuts").textContent, /<b>Exact Markdown<\/b>/);
  assert.match(h.element("deskCuts").textContent, /Attribution sentinel/);
  assert.equal(h.element("printDoc").textContent, "");
  assert.equal(h.element("editor").value, "");
  await h.click("desk-cut-preview-cut");
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].name, "cutRestorePreview");
  assert.equal(h.calls[0].payload.id, "cut");
  await h.type("deskCutSearch", "not in this cut");
  assert.match(h.element("deskCuts").textContent, /No saved cuts match/);
});

async function openDesk(h, from = 0, to = from) {
  h.get("editor").setSelectionRange(from, to); await h.click("openEditorial");
}
async function panelButton(h, list, prefix) {
  const control = buttons(h.get(list)).find(button => button.id?.startsWith(prefix));
  assert.ok(control, "Missing control " + prefix); await control.fire("click"); await ticks();
}
async function workingCopy(h) {
  await h.click("exportWorkingCopy");
  const content = h.files.at(-1)?.content || h.blobs.at(-1)?.parts.join("");
  assert.ok(content, "Working-copy export remains available");
  return JSON.parse(content);
}
async function createCheckpoint(h, name) {
  await openDesk(h); await h.input("deskCheckpointName", name); await h.click("deskCheckpointSave");
}

test("app: metadata-only notes save and reopen with their exact selected passage", async () => {
  const body = "A passage 🐦 with an observation.\r\n\r\nThe next paragraph.";
  const h = await appHarness({ docs: [article("one", body)] });
  await openDesk(h, 2, 12); await h.input("deskNoteText", "Private note\r\nwith spacing  "); await h.click("deskNoteSave");
  assert.equal(h.get("editor").value, body.replace(/\r\n/g, "\n"), "the textarea displays LF while canonical prose retains CRLF");
  assert.equal(h.get("editorialDialog").hidden, true);
  assert.equal(h.get("editor").selectionStart, 2); assert.equal(h.get("editor").selectionEnd, 12);
  await h.timers(1000);
  const saved = h.saved.at(-1); assert.ok(saved);
  assert.equal(saved.body, body);
  assert.equal(saved.editorial.notes[0].text, "Private note\r\nwith spacing  ");
  assert.equal(saved.editorial.notes[0].anchor.exactText, body.slice(2, 12));
  const reopened = await appHarness({ docs: [saved] }); await openDesk(reopened);
  assert.match(reopened.get("deskNotes").textContent, /Private note/);
  assert.match(reopened.get("deskNotes").textContent, /passage 🐦/);
});

test("app: a failed cut removal retains both prose and captured attribution", async () => {
  const h = await appHarness({ docs: [article("one", "First passage. Other text.")] });
  await openDesk(h, 0, 14); await h.input("deskNoteText", "Source: notebook page 3"); await h.click("deskNoteSave");
  await openDesk(h, 0, 14); await h.click("deskCutSave");
  assert.equal(h.get("editor").value, "First passage. Other text.");
  assert.match(h.get("editorialStatus").textContent, /removal failed/);
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.cuts.length, 1);
  assert.equal(exported.editorial.cuts[0].text, "First passage.");
  assert.equal(exported.editorial.cuts[0].annotations[0].text, "Source: notebook page 3");
});

test("app: cut restoration inserts at the selected location without replacing selected prose", async () => {
  const h = await appHarness({ docs: [article("one", "Saved cut. Remaining text.")], undoableEdits: true });
  await openDesk(h, 0, 10); await h.click("deskCutSave");
  assert.equal(h.get("editor").value, " Remaining text.");
  await h.input("editor", "A changed manuscript."); await openDesk(h, 2, 9);
  await panelButton(h, "deskCuts", "desk-cut-preview-");
  assert.match(h.get("deskCutAfter").textContent, /A Saved cut\.changed manuscript\./);
  await h.click("deskCutApply");
  assert.equal(h.get("editor").value, "A Saved cut.changed manuscript.");
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.cuts.length, 1);
  assert.equal(exported.editorial.cuts[0].text, "Saved cut.");
});

test("app: failed pre-restore save leaves the working manuscript and a current-version checkpoint", async () => {
  const h = await appHarness({ docs: [article("one", "Original manuscript.")] });
  await createCheckpoint(h, "Original"); await h.timers(1000); await h.click("deskClose");
  await h.input("editor", "Unsaved revised manuscript."); await openDesk(h);
  h.setFail(true); await panelButton(h, "deskCheckpoints", "desk-checkpoint-restore-");
  assert.equal(h.get("editor").value, "Unsaved revised manuscript.");
  assert.match(h.get("editorialStatus").textContent, /could not be saved/);
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.checkpoints.length, 2);
  assert.equal(exported.editorial.checkpoints[1].snapshot.body, "Unsaved revised manuscript.");
  assert.equal(Object.hasOwn(exported.editorial.checkpoints[1].snapshot.editorial, "checkpoints"), false);
});

test("app: failed restored-state save retains the durable pre-restore version", async () => {
  const h = await appHarness({ docs: [article("one", "Original manuscript.")] });
  await createCheckpoint(h, "Original"); await h.timers(1000); await h.click("deskClose");
  await h.input("editor", "Revision before restore."); await openDesk(h);
  let attempts = 0;
  const save = h.bridge.saveDoc;
  h.bridge.saveDoc = async payload => { attempts++; if (attempts === 2) throw Error("restored-state rejection"); return save(payload); };
  await panelButton(h, "deskCheckpoints", "desk-checkpoint-restore-");
  assert.equal(attempts, 2);
  assert.equal(h.get("editor").value, "Original manuscript.");
  assert.equal(h.saved.at(-1).body, "Revision before restore.");
  assert.equal(h.saved.at(-1).editorial.checkpoints[1].snapshot.body, "Revision before restore.");
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.checkpoints.length, 2);
  assert.equal(exported.editorial.checkpoints[1].snapshot.body, "Revision before restore.");
  assert.match(h.get("statusSave").textContent, /not saved|failed|unsaved|Save failed/i);
});

test("app: autosave-off checkpoint restoration explicitly saves the current version", async () => {
  const h = await appHarness({ docs: [article("one", "Original manuscript.")], savedPrefs: { autosave: false } });
  await createCheckpoint(h, "Original"); await h.timers(1000);
  assert.equal(h.saved.length, 0); await h.click("deskClose");
  await h.input("editor", "Revised while autosave was off."); await openDesk(h);
  assert.equal(buttons(h.get("deskCheckpoints")).find(button => button.id?.startsWith("desk-checkpoint-restore-")).textContent, "Save current version and restore");
  await panelButton(h, "deskCheckpoints", "desk-checkpoint-restore-");
  assert.equal(h.saved.length, 2);
  assert.equal(h.saved[0].body, "Revised while autosave was off.");
  assert.equal(h.saved[1].body, "Original manuscript.");
  assert.equal(h.get("optAutoSave").checked, false);
});

test("app: private checkpoint restoration keeps a temporary current copy without a disk write", async () => {
  const h = await appHarness({ docs: [article("one", "Original manuscript.")], savedPrefs: { privateSession: true } });
  await createCheckpoint(h, "Original"); await h.timers(1000); await h.click("deskClose");
  await h.input("editor", "Private revision."); await openDesk(h);
  await panelButton(h, "deskCheckpoints", "desk-checkpoint-restore-");
  await h.timers(1000);
  assert.equal(h.saved.length, 0);
  assert.equal(h.get("editor").value, "Original manuscript.");
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.checkpoints[1].snapshot.body, "Private revision.");
});

test("app: notes do not stale an alternative, title edits do, and applied records retain both versions", async () => {
  const h = await appHarness({ docs: [article("one", "Original selected text. Remaining context.")], undoableEdits: true });
  await openDesk(h, 0, 23); await h.click("deskAlternativeStart");
  await h.input("deskAlternativeText", "My shorter alternative."); await h.click("deskAlternativeSave");
  await h.input("deskNoteText", "A private note about this draft"); await h.click("deskNoteSave");
  await openDesk(h, 0, 23); assert.equal(h.get("deskAlternativeApply").disabled, false);
  await h.click("deskClose"); await h.input("docTitle", "Changed title"); await openDesk(h, 0, 23);
  assert.equal(h.get("deskAlternativeApply").disabled, true);
  await h.click("deskAlternativeRetarget"); assert.equal(h.get("deskAlternativeApply").disabled, false);
  await h.click("deskAlternativeApply");
  assert.equal(h.get("editor").value, "My shorter alternative. Remaining context.");
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.alternative.original, "Original selected text.");
  assert.equal(exported.editorial.alternative.replacement, "My shorter alternative.");
  assert.equal(exported.editorial.alternative.status, "applied");
});

test("app: malformed editorial data blocks lossy saves and preserves complete recovery export", async () => {
  const doc = article("one", "Canonical writing."); doc.editorial = { version: 99, futurePrivateField: "Recovery sentinel" };
  const h = await appHarness({ docs: [doc] }); await openDesk(h);
  assert.equal(h.get("deskNoteSave").disabled, true);
  await h.input("editor", "Current canonical writing."); await h.timers(1000);
  assert.equal(h.saved.length, 0);
  const recovery = await workingCopy(h);
  assert.equal(recovery.app, "blunted-article-recovery");
  assert.equal(recovery.article.body, "Current canonical writing.");
  assert.equal(recovery.article.editorial.futurePrivateField, "Recovery sentinel");
  assert.equal(recovery.originalArticle.body, "Canonical writing.");
});

test("app: ordinary Read, Copy, Markdown, text and Print exclude all private sentinel content", async () => {
  const h = await appHarness({ docs: [article("one", "Public prose only.")] });
  const copies = []; h.bridge.copyText = async text => { copies.push(text); };
  await openDesk(h, 0, 6); await h.input("deskNoteText", "PRIVATE_NOTE_SENTINEL"); await h.click("deskNoteSave");
  await openDesk(h); await h.input("deskNextStep", "PRIVATE_NEXT_STEP_SENTINEL"); await h.click("deskNextStepSave");
  await openDesk(h, 0, 6); await h.input("deskPreserveReason", "PRIVATE_PRESERVE_SENTINEL"); await h.click("deskPreserveSave");
  await createCheckpoint(h, "PRIVATE_CHECKPOINT_SENTINEL"); await h.click("deskClose");
  await openDesk(h, 0, 6); await h.click("deskAlternativeStart");
  await h.input("deskAlternativeText", "PRIVATE_ALTERNATIVE_SENTINEL"); await h.click("deskAlternativeSave"); await h.click("deskClose");
  await h.click("btnCopy"); await h.click("btnDownload"); await h.click("btnDownloadTxt"); await h.click("viewPreview");
  for (const listener of h.listeners["window:beforeprint"] || []) listener();
  const outputs = [copies[0], ...h.files.map(file => file.content), h.get("readingPreview").textContent, h.get("printDoc").textContent];
  for (const output of outputs) { assert.match(output, /Public prose only\./); assert.doesNotMatch(output, /PRIVATE_.*_SENTINEL/); }
  const complete = await workingCopy(h); assert.match(JSON.stringify(complete), /PRIVATE_NOTE_SENTINEL/); assert.match(JSON.stringify(complete), /PRIVATE_ALTERNATIVE_SENTINEL/);
});

test("app: a late save acknowledgement cannot clear dirty state for a newer note", async () => {
  const h = await appHarness({ docs: [article("one", "Canonical prose.")], deferred: true });
  await openDesk(h); await h.input("deskNoteText", "First note"); await h.click("deskNoteSave"); await h.timers(1000);
  await openDesk(h); await h.input("deskNoteText", "Newer note"); await h.click("deskNoteSave");
  h.release(); await ticks();
  assert.equal(h.saved.length, 1); assert.equal(h.saved[0].editorial.notes.length, 1);
  assert.notEqual(h.get("statusSave").textContent, "Saved");
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.notes.length, 2);
  await h.timers(1000); assert.equal(h.saved.at(-1).editorial.notes.length, 2);
  assert.equal(h.get("statusSave").textContent, "Saved");
});

test("app: portable quota failure keeps old storage and current metadata available for full export", async () => {
  const original = article("one", "Prose already on disk.");
  const h = await appHarness({ portable: true, initialStorage: [["blunted.doc.v1", JSON.stringify(original)]], storageHooks: { setItem(key) { if (key === "blunted.doc.v1") throw Error("quota exceeded"); } } });
  await openDesk(h); await h.input("deskNoteText", "Note retained despite quota"); await h.click("deskNoteSave"); await h.timers(1000);
  assert.equal(h.storage.get("blunted.doc.v1"), JSON.stringify(original));
  assert.match(h.get("statusSave").textContent, /failed/i);
  const exported = (await workingCopy(h)).article;
  assert.equal(exported.editorial.notes[0].text, "Note retained despite quota");
  assert.equal(exported.body, original.body);
});

test("app: portable backup recovery includes complete editorial material from every slot", async () => {
  for (const key of ["blunted.backup.v1a", "blunted.backup.v1b", "blunted.backup.v1c"]) {
    const doc = article("one", "Backup prose for " + key);
    doc.editorial = { version: 1, nextStep: "Recovered private next step", notes: [{ id: "note", createdAt: "t", updatedAt: "t", text: "Recovered private note", anchor: null }] };
    const h = await appHarness({ portable: true, initialStorage: [["blunted.doc.v1", "invalid JSON"], [key, JSON.stringify(doc)]] });
    assert.equal(h.get("editor").value, doc.body); await openDesk(h);
    assert.match(h.get("deskNotes").textContent, /Recovered private note/);
    assert.equal(h.get("deskNextStep").value, "Recovered private next step");
    const exported = (await workingCopy(h)).article;
    assert.equal(exported.editorial.notes[0].text, "Recovered private note");
  }
});

test("app: complete working copies round-trip through both editions as separate articles", async () => {
  const source = await appHarness({ docs: [article("source", "Source prose. Context.")] });
  await openDesk(source, 0, 13); await source.input("deskNoteText", "Source attribution"); await source.click("deskNoteSave");
  await openDesk(source, 0, 13); await source.click("deskCutSave"); await source.click("deskClose");
  await openDesk(source, 0, 13); await source.click("deskAlternativeStart"); await source.input("deskAlternativeText", "My experiment."); await source.click("deskAlternativeSave");
  await createCheckpoint(source, "All working material");
  const envelope = await workingCopy(source);
  for (const portable of [false, true]) {
    const original = article("destination", "Existing destination prose.");
    const destination = await appHarness({ portable, docs: [original], initialStorage: portable ? [["blunted.doc.v1", JSON.stringify(original)]] : [] });
    destination.get("workingCopyPick").files = [{ content: JSON.stringify(envelope) }];
    await destination.get("workingCopyPick").fire("change"); await ticks();
    assert.equal(destination.get("editor").value, "Source prose. Context.");
    const copy = (await workingCopy(destination)).article;
    assert.notEqual(copy.id, envelope.article.id);
    assert.notEqual(copy.id, original.id);
    assert.equal(copy.editorial.notes[0].text, "Source attribution");
    assert.equal(copy.editorial.cuts[0].sourceArticleId, "source");
    assert.equal(copy.editorial.alternative.articleId, copy.id);
    assert.equal(copy.editorial.checkpoints[0].snapshot.editorial.alternative.articleId, copy.id);
    assert.equal(copy.editorial.alternative.replacement, "My experiment.");
    const saved = portable ? JSON.parse(destination.storage.get("blunted.doc.v1")) : destination.saved.at(-1);
    assert.equal(saved.id, copy.id);
    assert.equal(saved.editorial.checkpoints[0].name, "All working material");
  }
});

test("app: invalid working-copy versions leave active prose and metadata intact", async () => {
  const h = await appHarness({ docs: [article("one", "Active prose remains.")] });
  await openDesk(h); await h.input("deskNextStep", "Keep this next step"); await h.click("deskNextStepSave"); await h.timers(1000);
  const invalid = { app: "blunted-article", version: 99, article: article("two", "Must not replace") };
  h.get("workingCopyPick").files = [{ content: JSON.stringify(invalid) }]; await h.get("workingCopyPick").fire("change"); await ticks();
  assert.equal(h.get("editor").value, "Active prose remains.");
  assert.match(h.get("copyNote").textContent, /Nothing changed/);
  assert.equal((await workingCopy(h)).article.editorial.nextStep, "Keep this next step");
});

async function change(h, id, value) {
  if (typeof value === "boolean") h.get(id).checked = value;
  else h.get(id).value = value;
  await h.get(id).fire("change"); await ticks();
}
async function switchTo(h, id) {
  await h.click("openArticles");
  const control = buttons(h.get("libraryList")).find(button => button.attrs["aria-label"] === "Open " + id);
  assert.ok(control, "Article " + id + " remains available"); await control.fire("click"); await ticks();
}
async function importSettings(h, data) {
  h.get("settingsPick").files = [{ content: JSON.stringify(data) }];
  await h.get("settingsPick").fire("change"); await ticks();
}
async function simulatedHistoryInput(h, display, inputType) {
  h.get("editor").value = display;
  await h.get("editor").fire("input", { inputType }); await ticks();
}

test("app: checkpoint restoration restores article review settings without persisting them as preferences", async () => {
  const h = await appHarness({ docs: [article("one", "A canonical draft.")] });
  await change(h, "optSpelling", false); await change(h, "proofreadingDialect", "british"); await change(h, "optQuotes", true);
  await createCheckpoint(h, "British review settings"); await h.timers(1000); await h.click("deskClose");
  await change(h, "optSpelling", true); await change(h, "proofreadingDialect", "american"); await change(h, "optQuotes", false);
  await openDesk(h); await panelButton(h, "deskCheckpoints", "desk-checkpoint-restore-"); await h.timers(1000);
  const current = (await workingCopy(h)).article;
  assert.equal(current.reviewSettings.spelling, false);
  assert.equal(current.reviewSettings.proofreadingDialect, "british");
  assert.equal(current.reviewSettings.includeQuotes, true);
  assert.equal(h.get("optSpelling").checked, false); assert.equal(h.get("proofreadingDialect").value, "british");
  assert.equal(current.editorial.checkpoints[1].snapshot.reviewSettings.spelling, true);
  for (const prefs of h.prefsSaved) {
    for (const key of ["activeProfile", "profiles", "spelling", "grammar", "proofreadingDialect", "includeQuotes"]) assert.equal(Object.hasOwn(prefs, key), false, key + " belongs to the article");
  }
});

test("app: ambiguous legacy Keep records stay detached and leave both current findings reachable", async () => {
  const h0 = await appHarness();
  const body = "We utilize this method.\n\nWe utilize this method.";
  const engine = h0.window.BluntedEngine;
  const issue = engine.analyze({ text: body }).issues.find(item => item.category === "simpler");
  const doc = article("one", body); doc.dismissedNotes = ["clarity:" + engine.dismissalKey(issue, body)];
  const h = await appHarness({ docs: [doc] }); await h.click("viewReview");
  assert.equal(h.get("issueCount").textContent, "(2)");
  await openDesk(h);
  assert.match(h.get("deskKeeps").textContent, /Detached passage/);
  const copy = (await workingCopy(h)).article;
  assert.equal(copy.editorial.keeps.length, 1); assert.equal(copy.editorial.keeps[0].anchor.detached, true);
  await h.click("deskClose"); await h.click("allNotes");
  assert.equal(buttons(h.get("findingsList")).length, 2);
});

test("app: switching and reopening restores each article's view, selection and scroll without recreating the editor", async () => {
  const docs = [article("one", "First article has enough text."), article("two", "Second article also has enough text.")];
  const h = await appHarness({ docs }); const editor = h.get("editor");
  editor.setSelectionRange(3, 3); editor.scrollTop = 40; await h.click("viewPreview");
  await switchTo(h, "two"); assert.equal(h.get("readingPreview").hidden, true); assert.equal(h.document.body.dataset.review, "write");
  await h.click("viewReview"); await change(h, "reviewerSel", "structure"); editor.setSelectionRange(5, 8); editor.scrollTop = 19;
  await switchTo(h, "one");
  assert.equal(h.get("editor"), editor); assert.equal(h.get("readingPreview").hidden, false); assert.equal(editor.selectionStart, 3); assert.equal(editor.scrollTop, 40);
  await switchTo(h, "two");
  assert.equal(h.get("editor"), editor); assert.equal(h.get("readingPreview").hidden, true); assert.equal(h.document.body.dataset.review, "review");
  assert.equal(editor.selectionStart, 5); assert.equal(editor.selectionEnd, 8); assert.equal(editor.scrollTop, 19); assert.equal(h.get("reviewerSel").value, "structure");
  await h.timers(200); const reopened = await appHarness({ docs, savedPrefs: h.prefsSaved.at(-1) });
  assert.equal(reopened.get("docTitle").value, "two"); assert.equal(reopened.document.body.dataset.review, "review");
  assert.equal(reopened.get("editor").selectionStart, 5); assert.equal(reopened.get("editor").selectionEnd, 8); assert.equal(reopened.get("editor").scrollTop, 19);
});

test("app: private entry drains normal queued writes and later private metadata or preferences never reach disk", async () => {
  const h = await appHarness({ docs: [article("one", "Normal prose.")], deferred: true });
  await openDesk(h); await h.input("deskNoteText", "Normal note"); await h.click("deskNoteSave"); await h.timers(1000);
  await change(h, "themeSel", "dark"); await h.timers(200);
  h.get("optPrivate").checked = true; const entering = h.get("optPrivate").fire("change"); await ticks();
  assert.equal(h.get("editor").readOnly, true, "private editing waits for already-authorized normal writes");
  h.release(); await entering; await ticks();
  assert.equal(h.get("editor").readOnly, false);
  await openDesk(h); await h.input("deskNoteText", "PRIVATE_QUEUED_NOTE"); await h.click("deskNoteSave");
  await change(h, "themeSel", "light"); await h.input("editor", "PRIVATE_PROSE"); await h.timers(1000);
  assert.equal(h.saved.length, 1);
  assert.doesNotMatch(JSON.stringify(h.saved), /PRIVATE_/); assert.doesNotMatch(JSON.stringify(h.prefsSaved), /PRIVATE_/);
  assert.equal(h.saved[0].editorial.notes[0].text, "Normal note");
  assert.match(JSON.stringify(await workingCopy(h)), /PRIVATE_QUEUED_NOTE/);
});

test("app: explicitly saving an autosave-off draft does not persist autosave as enabled", async () => {
  const h = await appHarness({ docs: [article("one", "Draft before checkpoint.")], savedPrefs: { autosave: false } });
  const preferences = [], save = h.bridge.saveDoc;
  h.bridge.saveDoc = async payload => { preferences.push(structuredClone(payload.prefs)); return save(payload); };
  await createCheckpoint(h, "Original"); await h.click("deskClose"); await h.input("editor", "Current unsaved draft."); await openDesk(h);
  await panelButton(h, "deskCheckpoints", "desk-checkpoint-restore-");
  assert.equal(preferences.length, 2);
  for (const prefs of preferences) assert.equal(prefs.autosave, false);
  assert.equal(h.get("optAutoSave").checked, false);
});

test("app: malformed settings import is atomic for article metadata and presentation", async () => {
  const h = await appHarness({ docs: [article("one", "Active manuscript.")] });
  await openDesk(h); await h.input("deskNoteText", "Retained private note"); await h.click("deskNoteSave");
  const before = (await workingCopy(h)).article, theme = h.document.body.dataset.theme;
  await importSettings(h, { app: "blunted", version: 2, prefs: { theme: "dark" }, ignoredTerms: ["new term"], reviewSettings: { spelling: "invalid" } });
  assert.match(h.get("copyNote").textContent, /nothing changed/i);
  const after = (await workingCopy(h)).article;
  assert.deepEqual(after, before); assert.equal(h.document.body.dataset.theme, theme);
});

test("app: settings import preserves private mode and keeps imported working preferences off disk", async () => {
  const h = await appHarness({ docs: [article("one", "Private working draft.")], savedPrefs: { privateSession: true, autosave: false } });
  await importSettings(h, { app: "blunted", version: 2, prefs: { privateSession: false, autosave: true, theme: "dark" }, ignoredTerms: ["PRIVATE_SETTINGS_VOCABULARY"] });
  await h.timers(1000);
  assert.equal(h.get("optPrivate").checked, true); assert.equal(h.saved.length, 0); assert.equal(h.prefsSaved.length, 0);
  assert.equal(h.document.body.dataset.theme, "dark");
  assert.ok((await workingCopy(h)).article.ignoredTerms.includes("PRIVATE_SETTINGS_VOCABULARY"));
});

test("app: successful settings import remains dirty when autosave is off", async () => {
  const h = await appHarness({ docs: [article("one"), article("two")], savedPrefs: { autosave: false } });
  await importSettings(h, { app: "blunted", version: 2, prefs: { autosave: false }, ignoredTerms: ["keep this imported choice"] });
  await h.click("openArticles");
  const pending = buttons(h.get("libraryList")).find(button => button.attrs["aria-label"] === "Open two").fire("click"); await ticks();
  assert.equal(h.get("leaveDialog").hidden, false);
  await h.click("leaveKeep"); await pending;
  assert.equal(h.get("docTitle").value, "one"); assert.equal(h.saved.length, 0);
  assert.ok((await workingCopy(h)).article.ignoredTerms.includes("keep this imported choice"));
});

test("app: passage notes after CRLF lines anchor and return focus at display offsets", async () => {
  const body = "Opening.\r\n\r\nSelected 🐦 passage.\r\nTail.";
  const h = await appHarness({ docs: [article("one", body)] });
  const display = h.get("editor").value, from = display.indexOf("Selected"), to = display.indexOf(" passage") + " passage.".length;
  await openDesk(h, from, to); await h.input("deskNoteText", "A note on the later line"); await h.click("deskNoteSave"); await h.timers(1000);
  const saved = h.saved.at(-1), anchor = saved.editorial.notes[0].anchor;
  assert.equal(saved.body, body); assert.equal(anchor.from, body.indexOf("Selected")); assert.equal(anchor.exactText, "Selected 🐦 passage.");
  assert.equal(h.get("editor").selectionStart, from); assert.equal(h.get("editor").selectionEnd, to);
});

test("app: saved cuts retain CRLF bytes through removal, insertion and simulated native Undo", async () => {
  const body = "First\r\nSecond\r\nThird";
  const h = await appHarness({ docs: [article("one", body)], undoableEdits: true });
  await openDesk(h, 6, 13); await h.click("deskCutSave");
  let copy = (await workingCopy(h)).article;
  assert.equal(copy.editorial.cuts[0].text, "Second\r\n"); assert.equal(copy.body, "First\r\nThird");
  await openDesk(h, 6, 6); await panelButton(h, "deskCuts", "desk-cut-preview-"); await h.click("deskCutApply");
  copy = (await workingCopy(h)).article; assert.equal(copy.body, body); assert.equal(copy.editorial.cuts.length, 1);
  await simulatedHistoryInput(h, "First\nThird", "historyUndo"); assert.equal((await workingCopy(h)).article.body, "First\r\nThird");
  await simulatedHistoryInput(h, "First\nSecond\nThird", "historyRedo"); assert.equal((await workingCopy(h)).article.body, body);
});

test("app: restoring a saved cut retains its exact mixed newlines in an LF destination", async () => {
  const cutText = "Saved\r\nmixed\rtext\n", body = "Target LF\nEnd.";
  const doc = article("one", body);
  doc.editorial = {
    version: 1,
    cuts: [{ id: "mixed-cut", createdAt: "2026-11-02T00:00:00Z", updatedAt: "2026-11-02T00:00:00Z", text: cutText, sourceArticleId: "source", sourceTitle: "Original source", before: "Before. ", after: "After.", annotations: [{ kind: "note", text: "Original attribution" }] }],
  };
  const h = await appHarness({ docs: [doc], undoableEdits: true });
  await openDesk(h, 0, 0); await panelButton(h, "deskCuts", "desk-cut-preview-"); await h.click("deskCutApply");
  const copy = (await workingCopy(h)).article;
  assert.equal(copy.body, cutText + body, "insertion preserves the saved cut bytes independently of the destination convention");
  assert.equal(copy.editorial.cuts[0].text, cutText);
  assert.equal(copy.editorial.cuts[0].annotations[0].text, "Original attribution");
  assert.equal(h.get("editor").value, "Saved\nmixed\ntext\n" + body);
  await simulatedHistoryInput(h, body, "historyUndo"); assert.equal((await workingCopy(h)).article.body, body);
  await simulatedHistoryInput(h, "Saved\nmixed\ntext\n" + body, "historyRedo"); assert.equal((await workingCopy(h)).article.body, cutText + body);
});

test("app: saved cut can edit when an open modal makes the textarea inert", async () => {
  const h = await appHarness({ docs: [article("one", "Keep useful words here.")], undoableEdits: true });
  const nativeEdit = h.document.execCommand.bind(h.document);
  h.document.execCommand = (...args) => h.get("editorialDialog").open ? false : nativeEdit(...args);
  await openDesk(h, 5, 11);
  await h.click("deskCutSave");
  const copy = (await workingCopy(h)).article;
  assert.equal(copy.body, "Keep  words here.");
  assert.equal(copy.editorial.cuts[0].text, "useful");
  assert.equal(h.get("editorialDialog").hidden, true);
});

test("app: writer alternative can apply when an open modal makes the textarea inert", async () => {
  const h = await appHarness({ docs: [article("one", "Keep useful words here.")], undoableEdits: true });
  const nativeEdit = h.document.execCommand.bind(h.document);
  h.document.execCommand = (...args) => h.get("editorialDialog").open ? false : nativeEdit(...args);
  await openDesk(h, 0, 4);
  await h.click("deskAlternativeStart");
  await h.input("deskAlternativeText", "Retain");
  await h.click("deskAlternativeSave");
  await h.click("deskAlternativeApply");
  const copy = (await workingCopy(h)).article;
  assert.equal(copy.body, "Retain useful words here.");
  assert.equal(copy.editorial.alternative.original, "Keep");
  assert.equal(copy.editorial.alternative.status, "applied");
});

test("app: applying a writer alternative after a CRLF maps the selection without changing surrounding newline bytes", async () => {
  const body = "First\r\nOriginal selected text.\nLast\rTail";
  const h = await appHarness({ docs: [article("one", body)], undoableEdits: true });
  const display = h.get("editor").value, from = display.indexOf("Original"), to = from + "Original selected text.".length;
  await openDesk(h, from, to); await h.click("deskAlternativeStart"); await h.input("deskAlternativeText", "My replacement."); await h.click("deskAlternativeSave"); await h.click("deskAlternativeApply");
  const copy = (await workingCopy(h)).article;
  assert.equal(copy.body, "First\r\nMy replacement.\nLast\rTail"); assert.equal(copy.editorial.alternative.original, "Original selected text.");
  await simulatedHistoryInput(h, display, "historyUndo"); assert.equal((await workingCopy(h)).article.body, body);
});

test("app: a review Apply after CRLF changes only the accepted phrase", async () => {
  const body = "Opening.\r\n\r\nWe utilize this method.\nEnding.";
  const h = await appHarness({ docs: [article("one", body)], undoableEdits: true }); await h.click("viewReview");
  const apply = buttons(h.get("issues")).find(button => button.id === "applyNote"); assert.ok(apply);
  await apply.fire("click"); await ticks();
  assert.equal((await workingCopy(h)).article.body, "Opening.\r\n\r\nWe use this method.\nEnding.");
});

test("app: mixed newline deletions and native Undo/Redo events preserve the original canonical sequence", async () => {
  const body = "First\r\nSecond\nThird\rLast";
  const h = await appHarness({ docs: [article("one", body)] });
  await h.input("editor", "First\nSecond changed\nThird\nLast");
  assert.equal((await workingCopy(h)).article.body, "First\r\nSecond changed\nThird\rLast");
  await h.input("editor", "First\nThird\nLast");
  assert.equal((await workingCopy(h)).article.body, "First\r\nThird\rLast");
  await simulatedHistoryInput(h, "First\nSecond changed\nThird\nLast", "historyUndo");
  assert.equal((await workingCopy(h)).article.body, "First\r\nSecond changed\nThird\rLast");
  await simulatedHistoryInput(h, "First\nSecond\nThird\nLast", "historyUndo");
  assert.equal((await workingCopy(h)).article.body, body);
  await simulatedHistoryInput(h, "First\nSecond changed\nThird\nLast", "historyRedo");
  assert.equal((await workingCopy(h)).article.body, "First\r\nSecond changed\nThird\rLast");
});

test("app: active IME composition blocks article transitions and preserves the current textarea", async () => {
  const h = await appHarness({ docs: [article("one", "Composing here."), article("two", "Other article.")] });
  const editor = h.get("editor"); await editor.fire("compositionstart"); await switchTo(h, "two");
  assert.equal(h.get("docTitle").value, "one"); assert.equal(h.get("editor"), editor); assert.equal(editor.value, "Composing here.");
  assert.match(h.get("copyNote").textContent, /Finish composing/);
  await editor.fire("compositionend"); await switchTo(h, "two"); assert.equal(h.get("docTitle").value, "two");
});

test("app: explicit Save persists metadata in both editions while autosave remains off", async () => {
  for (const portable of [false, true]) {
    const doc = article("one", "Unchanged canonical prose.");
    const h = await appHarness({ portable, docs: [doc], savedPrefs: { autosave: false }, initialStorage: portable ? [["blunted.doc.v1", JSON.stringify(doc)], ["blunted.prefs.v1", JSON.stringify({ autosave: false })]] : [] });
    const sentPreferences = [], save = h.bridge.saveDoc;
    h.bridge.saveDoc = async payload => { sentPreferences.push(structuredClone(payload.prefs)); return save(payload); };
    await openDesk(h); await h.input("deskNoteText", "Manually saved metadata"); await h.click("deskNoteSave"); await h.timers(1000);
    if (portable) assert.equal(h.storage.get("blunted.doc.v1"), JSON.stringify(doc));
    else assert.equal(h.saved.length, 0);
    await h.click("saveWorkingCopy");
    const saved = portable ? JSON.parse(h.storage.get("blunted.doc.v1")) : h.saved.at(-1);
    assert.equal(saved.body, doc.body); assert.equal(saved.editorial.notes[0].text, "Manually saved metadata");
    assert.equal(h.get("statusSave").textContent, "Saved"); assert.equal(h.get("optAutoSave").checked, false);
    if (portable) assert.equal(JSON.parse(h.storage.get("blunted.prefs.v1")).autosave, false);
    else assert.equal(sentPreferences.at(-1).autosave, false);
  }
});

test("app: a portable import whose save fails labels imported checkpoints as unsaved", async () => {
  const source = await appHarness({ docs: [article("source", "Imported canonical prose.")] });
  await createCheckpoint(source, "Imported checkpoint"); await source.timers(1000);
  const envelope = await workingCopy(source), original = article("destination", "Original stored draft.");
  const h = await appHarness({ portable: true, initialStorage: [["blunted.doc.v1", JSON.stringify(original)]], storageHooks: { setItem(key) { if (key === "blunted.doc.v1") throw Error("quota exceeded on import"); } } });
  h.get("workingCopyPick").files = [{ content: JSON.stringify(envelope) }]; await h.get("workingCopyPick").fire("change"); await ticks();
  assert.equal(h.get("editor").value, "Imported canonical prose."); assert.equal(h.storage.get("blunted.doc.v1"), JSON.stringify(original));
  await openDesk(h); assert.match(h.get("deskCheckpoints").textContent, /Unsaved checkpoint/); assert.doesNotMatch(h.get("deskCheckpoints").textContent, /Saved checkpoint/);
  assert.equal((await workingCopy(h)).article.editorial.checkpoints[0].name, "Imported checkpoint");
});

test("app: malformed stored review settings survive legacy migration and profile controls without a lossy save", async () => {
  const doc = article("one", "Raw original canonical prose.");
  doc.reviewSettings = null; doc.ruleOverrides = { passive: false, hedge: "off" };
  doc.editorial = { version: 1, nextStep: "Raw private recovery material" };
  const h = await appHarness({ docs: [doc] });
  let recovery = await workingCopy(h);
  assert.equal(recovery.app, "blunted-article-recovery"); assert.equal(recovery.article.reviewSettings, null); assert.deepEqual(recovery.originalArticle, doc);
  await change(h, "profileSel", "essay"); await change(h, "targetGrade", "12"); await change(h, "optSpelling", false); await h.click("btnResetMode");
  await h.input("editor", "Current prose remains exportable."); await h.timers(1000); await h.click("saveWorkingCopy");
  assert.equal(h.saved.length, 0); assert.match(h.get("statusSave").textContent, /blocked/);
  recovery = await workingCopy(h);
  assert.equal(recovery.article.body, "Current prose remains exportable."); assert.equal(recovery.article.reviewSettings, null);
  assert.deepEqual(recovery.originalArticle, doc); assert.equal(recovery.article.editorial.nextStep, "Raw private recovery material");
});

test("app: replacing an empty portable draft still asks before deleting its saved private material", async () => {
  for (const action of ["btnNew", "btnSample"]) {
    const doc = { ...article("metadata-only", ""), title: "" };
    doc.editorial = { version: 1, notes: [{ id: "private-note", createdAt: "t", updatedAt: "t", text: "Only private material remains", anchor: null }] };
    const h = await appHarness({ portable: true, initialStorage: [["blunted.doc.v1", JSON.stringify(doc)]] });
    const confirmations = []; h.window.confirm = message => { confirmations.push(message); return false; };
    await h.click(action);
    assert.equal(confirmations.length, 1); assert.match(confirmations[0], /private/);
    const retained = (await workingCopy(h)).article;
    assert.equal(retained.id, doc.id); assert.equal(retained.body, ""); assert.equal(retained.editorial.notes[0].text, "Only private material remains");
    assert.equal(h.storage.get("blunted.doc.v1"), JSON.stringify(doc));
    h.window.confirm = () => true; await h.click(action);
    const replaced = (await workingCopy(h)).article;
    assert.notEqual(replaced.id, doc.id); assert.equal(replaced.editorial.notes.length, 0);
    if (action === "btnSample") { assert.equal(replaced.title, "Sample"); assert.match(replaced.body, /The Editor’s Test/); }
    else { assert.equal(replaced.title, ""); assert.equal(replaced.body, ""); }
  }
});

test("app: Preserve overlap appears and disappears in the inspector immediately after metadata actions", async () => {
  const body = "We utilize this method.";
  const h = await appHarness({ docs: [article("one", body)] }); await h.click("viewReview");
  assert.doesNotMatch(h.get("issues").textContent, /Preserve this:/);
  await openDesk(h, 3, 10); await h.input("deskPreserveReason", "Deliberate technical usage"); await h.click("deskPreserveSave");
  assert.equal(h.get("editorialDialog").hidden, true);
  assert.match(h.get("issues").textContent, /Preserve this: utilize — Deliberate technical usage/);
  assert.equal(h.get("editor").value, body);
  await openDesk(h); await panelButton(h, "deskPreserves", "desk-preserve-delete-"); await h.click("deskClose");
  assert.doesNotMatch(h.get("issues").textContent, /Preserve this:/);
  assert.match(h.get("issues").textContent, /utilize/);
});

test("app: explicitly reattaching a detached Keep updates current counts immediately and remains reversible", async () => {
  const setup = await appHarness(), engine = setup.window.BluntedEngine;
  const body = "We utilize this method.\n\nWe utilize this method.";
  const finding = engine.analyze({ text: body }).issues.find(issue => issue.category === "simpler");
  const anchor = engine.edAnchor(body, finding.from, finding.to); anchor.detached = true; anchor.before = "\u0000Unresolved original occurrence"; anchor.after = "";
  const doc = article("one", body); doc.editorial = { version: 1, keeps: [{ id: "detached-keep", createdAt: "t", updatedAt: "t", ruleId: finding.ruleId, anchor }] };
  const h = await appHarness({ docs: [doc] }); await h.click("viewReview"); assert.equal(h.get("issueCount").textContent, "(2)");
  await openDesk(h, finding.from, finding.to); await panelButton(h, "deskKeeps", "desk-keep-attach-"); await h.click("deskClose");
  assert.equal(h.get("issueCount").textContent, "(1)", "reattachment updates the existing analysis without a text edit or timer");
  await openDesk(h); await panelButton(h, "deskKeeps", "desk-keep-delete-"); await h.click("deskClose");
  assert.equal(h.get("issueCount").textContent, "(2)"); assert.equal(h.get("editor").value, body);
});

test("app: review coverage excludes disabled and article-ignored checks", async () => {
  const doc = article("one", "We utilize this method. TODO");
  doc.reviewSettings = { activeProfile: "clear", profiles: { clear: { rules: { wordiness: false, filler: false, simpler: false, adverb: false, intensifier: false, passive: false, hedge: "off" } } }, spelling: false, grammar: false, proofreadingDialect: "american", includeQuotes: false };
  doc.ignoredRuleIds = ["repeated", "todo"];
  const h = await appHarness({ docs: [doc], proofreader: { check: async () => [], reset() {} } }); await h.click("viewReview");
  assert.match(h.get("passCoverage").textContent, /Checks enabled: sentence observations/);
  assert.doesNotMatch(h.get("passCoverage").textContent, /wordiness|word choice|adverbs|intensifiers|passive voice|hedges|optional openings/);
  await change(h, "reviewerSel", "proofread");
  assert.match(h.get("passCoverage").textContent, /No automated checks enabled in this pass/);
  assert.doesNotMatch(h.get("passCoverage").textContent, /bundled spelling|bundled grammar|repeated words|placeholders/);
  assert.equal(h.get("issueCount").textContent, "(0)");
  assert.match(h.get("issues").textContent, /No findings from the checks listed/);
});

test("app: Proofread reaches spelling, grammar, repeated-word and placeholder results while Clarity keeps word choice", async () => {
  const body = "We utilize this method. The the report says TODO. I recieve it.";
  const proofreader = { reset() {}, check: async ({ text }) => [
    { from: text.indexOf("recieve"), to: text.indexOf("recieve") + 7, exactText: "recieve", ruleId: "test:spelling", category: "spelling", explanation: "Synthetic bundled spelling result." },
    { from: text.indexOf("says"), to: text.indexOf("says") + 4, exactText: "says", ruleId: "test:grammar", category: "grammar", explanation: "Synthetic bundled grammar result." },
  ] };
  const h = await appHarness({ docs: [article("one", body)], proofreader }); await h.click("viewReview"); await change(h, "reviewerSel", "proofread");
  assert.match(h.get("passCoverage").textContent, /bundled spelling, bundled grammar, repeated words, placeholders/);
  assert.equal(h.get("issueCount").textContent, "(4)"); await h.click("allNotes");
  const labels = buttons(h.get("findingsList")).map(button => button.textContent);
  assert.equal(labels.length, 4); assert.ok(labels.includes("recieve")); assert.ok(labels.includes("says"));
  assert.ok(labels.some(label => /the/i.test(label))); assert.ok(labels.some(label => label.includes("TODO")));
  assert.equal(labels.some(label => label.includes("utilize")), false);
  await change(h, "reviewerSel", "clarity"); assert.equal(h.get("issueCount").textContent, "(1)");
  assert.match(h.get("issues").textContent, /utilize/);
});

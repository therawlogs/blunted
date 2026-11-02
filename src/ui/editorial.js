// Private article tools. The host owns mutations, saving, selections and Undo.
// This panel only renders plain text and dispatches explicit user actions.
(function () {
  "use strict";
  window.BluntedEditorialUI = function (host) {
    var $ = function (id) { return document.getElementById(id); };
    var panel = $("editorialDialog"), articleId = null, tab = "notes", pending = false;
    var editingNote = null, editingPreserve = null;
    var changed = { nextStep: false, note: false, preserve: false, alternative: false, checkpoint: false };
    var lastAlternative = null;
    var tabs = ["notes", "cuts", "checkpoints", "alternative"];

    function node(tag, text, className) {
      var el = document.createElement(tag);
      if (text !== undefined) el.textContent = text;
      if (className) el.className = className;
      return el;
    }
    function status(message) { $("editorialStatus").textContent = message || ""; }
    function selected(s) { return !!(s.selection && s.selection.to > s.selection.from); }
    function locked(s) { return !!(pending || s.busy || s.blocked); }
    function hasDraft() { return Object.keys(changed).some(function (key) { return changed[key]; }); }
    function selectTab(name, focus) {
      tab = name;
      tabs.forEach(function (value) {
        $("deskTab-" + value).setAttribute("aria-pressed", value === name ? "true" : "false");
        $("deskPanel-" + value).hidden = value !== name;
      });
      if (focus) $("deskTab-" + name).focus();
    }
    function resetForms(s) {
      editingNote = null; editingPreserve = null; lastAlternative = null;
      Object.keys(changed).forEach(function (key) { changed[key] = false; });
      $("deskNextStep").value = (s.editorial && s.editorial.nextStep) || "";
      $("deskNoteText").value = ""; $("deskPreserveReason").value = "";
      $("deskCheckpointName").value = ""; $("deskCutSearch").value = "";
      $("deskNotePassage").checked = selected(s);
      $("deskAlternativeText").value = "";
      status("");
    }
    async function perform(name, payload, draftKey) {
      var s = host.read();
      if (locked(s)) { status(s.blocked || "Finish the current operation first."); return false; }
      if (name === "alternativeRetarget" && changed.alternative) { status("Save the alternative before retargeting it."); return false; }
      if (name === "checkpointRestore" && hasDraft()) { status("Save or discard the unfinished fields before restoring a checkpoint."); return false; }
      var wasChanged = draftKey && changed[draftKey];
      if (draftKey) changed[draftKey] = false;
      pending = true; render();
      try {
        var result = await host.action(name, payload || {});
        if (result === false) {
          if (draftKey) changed[draftKey] = wasChanged;
          return false;
        }
        return true;
      } catch (error) {
        if (draftKey) changed[draftKey] = wasChanged;
        status(error && error.message ? error.message : "That change could not be completed. Your working material is retained.");
        return false;
      } finally { pending = false; render(); }
    }
    function button(parent, id, title, action, payload, disabled) {
      var b = node("button", title); b.id = id; b.type = "button"; b.disabled = !!disabled;
      if (action) b.addEventListener("click", function () { perform(action, payload); }); parent.appendChild(b); return b;
    }
    function excerpt(parent, text, label) {
      if (label) parent.appendChild(node("p", label, "desk-caption"));
      var passage = node("pre", text || "(Empty passage)", "desk-excerpt");
      passage.tabIndex = 0; parent.appendChild(passage);
    }
    function record(parent, label, text) {
      var item = node("li", undefined, "desk-record");
      item.appendChild(node("h4", label));
      if (text) item.appendChild(node("p", text, "desk-record-text"));
      parent.appendChild(item); return item;
    }
    function actions(parent) { var box = node("div", undefined, "desk-actions"); parent.appendChild(box); return box; }
    function anchorView(parent, anchor) {
      if (!anchor) { parent.appendChild(node("p", "Whole-article note", "muted")); return; }
      excerpt(parent, anchor.exactText, anchor.detached ? "Detached passage — select its new location to reattach." : "Attached passage");
      if (anchor.before || anchor.after) {
        var context = node("details"); context.appendChild(node("summary", "Captured surrounding context"));
        excerpt(context, (anchor.before || "") + anchor.exactText + (anchor.after || "")); parent.appendChild(context);
      }
    }
    function empty(parent, message) { parent.appendChild(node("li", message, "muted desk-empty")); }
    function renderNotes(s, e) {
      var busy = locked(s), list = $("deskNotes"); list.textContent = "";
      (e.notes || []).forEach(function (n) {
        var item = record(list, "Note", n.text === undefined ? n.body : n.text); anchorView(item, n.anchor);
        var controls = actions(item);
        var edit = button(controls, "desk-note-edit-" + n.id, "Edit note", "", {}, busy);
        // Editing is local until Save; it must not mutate the article as a side effect.
        edit.addEventListener("click", function () {
          if (busy || changed.note && !window.confirm("Discard the unfinished note and edit this note instead?")) return;
          editingNote = n.id; $("deskNoteText").value = n.text === undefined ? (n.body || "") : n.text;
          $("deskNotePassage").checked = !!n.anchor; changed.note = false;
          render(); $("deskNoteText").focus();
        });
        if (n.anchor) button(controls, "desk-note-attach-" + n.id, "Attach to selection", "reattach", {kind: "notes", id: n.id}, busy || !selected(s));
        button(controls, "desk-note-delete-" + n.id, "Delete note", "noteDelete", {id: n.id}, busy);
      });
      if (!(e.notes || []).length) empty(list, "Keep a thought here without interrupting the draft.");
      var preserves = $("deskPreserves"); preserves.textContent = "";
      (e.preserves || []).forEach(function (p) {
        var item = record(preserves, "Preserve this", p.reason); anchorView(item, p.anchor);
        var controls = actions(item);
        var edit = button(controls, "desk-preserve-edit-" + p.id, "Edit reason", "", {}, busy);
        edit.addEventListener("click", function () {
          if (busy || changed.preserve && !window.confirm("Discard the unfinished reason and edit this annotation instead?")) return;
          editingPreserve = p.id; $("deskPreserveReason").value = p.reason || ""; changed.preserve = false;
          render(); $("deskPreserveReason").focus();
        });
        button(controls, "desk-preserve-attach-" + p.id, "Attach to selection", "reattach", {kind: "preserves", id: p.id}, busy || !selected(s));
        button(controls, "desk-preserve-delete-" + p.id, "Remove annotation", "preserveDelete", {id: p.id}, busy);
      });
      if (!(e.preserves || []).length) empty(preserves, "Mark a selected passage whose wording, emphasis or qualification matters.");
      var keeps = $("deskKeeps"); keeps.textContent = "";
      (e.keeps || []).forEach(function (k) {
        var item = record(keeps, k.ruleId || "Kept finding"); anchorView(item, k.anchor);
        var controls = actions(item);
        button(controls, "desk-keep-attach-" + k.id, "Attach to selection", "reattach", {kind: "keeps", id: k.id}, busy || !selected(s));
        button(controls, "desk-keep-delete-" + k.id, "Review this again", "keepDelete", {id: k.id}, busy);
      });
      if (!(e.keeps || []).length) empty(keeps, "No occurrence-specific Keep decisions.");
      $("deskNoteSave").textContent = editingNote ? "Save note changes" : "Save note";
      $("deskNoteCancel").hidden = !editingNote;
      $("deskNotePassage").disabled = busy || !!editingNote || !selected(s);
      $("deskPreserveSave").textContent = editingPreserve ? "Save reason" : "Preserve selected passage";
      $("deskPreserveCancel").hidden = !editingPreserve;
      $("deskPreserveSave").disabled = busy || (!editingPreserve && !selected(s));
    }
    function renderCuts(s, e) {
      var list = $("deskCuts"), term = $("deskCutSearch").value.trim().toLowerCase(), busy = locked(s);
      list.textContent = "";
      var cuts = (e.cuts || []).filter(function (c) { return !term || ((c.text || "") + " " + (c.sourceTitle || "")).toLowerCase().includes(term); });
      cuts.forEach(function (c) {
        var item = record(list, c.sourceTitle || "Untitled article");
        excerpt(item, c.text);
        item.appendChild(node("p", "Captured " + c.createdAt, "muted"));
        if (c.before || c.after) {
          var context = node("details"); context.appendChild(node("summary", "Original context"));
          excerpt(context, (c.before || "") + c.text + (c.after || "")); item.appendChild(context);
        }
        (c.annotations || []).forEach(function (a) { item.appendChild(node("p", (a.kind === "preserve" ? "Preserve: " : "Note: ") + a.text, "desk-record-text")); });
        var controls = actions(item);
        button(controls, "desk-cut-preview-" + c.id, "Preview insertion at cursor", "cutRestorePreview", {id:c.id}, busy);
        button(controls, "desk-cut-delete-" + c.id, "Delete saved cut", "cutDelete", {id:c.id}, busy);
      });
      if (!cuts.length) empty(list, term ? "No saved cuts match this search." : "Select a passage in your article, then choose Save this cut.");
      var p = s.cutPreview; $("deskCutPreview").hidden = !p;
      if (p) {
        $("deskCutBefore").textContent = p.before || "(Empty insertion context)";
        $("deskCutAfter").textContent = p.after || "";
        $("deskCutApply").disabled = busy;
      }
      $("deskCutSave").disabled = busy || !selected(s);
    }
    function renderCheckpoints(s, e) {
      var list = $("deskCheckpoints"), busy = locked(s), saved = s.checkpointSavedIds || [];
      list.textContent = "";
      (e.checkpoints || []).forEach(function (c) {
        var item = record(list, c.name), controls;
        item.appendChild(node("p", s.privateSession ? "Temporary checkpoint — private session" : saved.includes(c.id) ? "Saved checkpoint" : "Unsaved checkpoint", "desk-checkpoint-state"));
        item.appendChild(node("p", c.createdAt, "muted"));
        var preview = node("details"); preview.appendChild(node("summary", "Read captured draft"));
        var snapshot = c.snapshot || {}; preview.appendChild(node("h4", snapshot.title || "Untitled")); excerpt(preview, snapshot.body || "");
        item.appendChild(preview); controls = actions(item);
        button(controls, "desk-checkpoint-restore-" + c.id, s.privateSession ? "Keep temporary copy and restore" : "Save current version and restore", "checkpointRestore", {id:c.id}, busy);
        button(controls, "desk-checkpoint-delete-" + c.id, "Delete checkpoint", "checkpointDelete", {id:c.id}, busy);
      });
      if (!(e.checkpoints || []).length) empty(list, "Save a named version before a substantial revision.");
      $("deskCheckpointHelp").textContent = s.privateSession
        ? "Checkpoints stay in memory during this private session. Export a working copy to keep them."
        : "A checkpoint includes the draft and its private working material. It becomes durable when the article is saved. Restoring first saves your current version.";
    }
    function renderAlternative(s, e) {
      var a = e.alternative, busy = locked(s);
      $("deskAlternativeEmpty").hidden = !!a; $("deskAlternativeActive").hidden = !a;
      $("deskAlternativeStart").disabled = busy || !selected(s);
      if (!a) { lastAlternative = null; return; }
      var identity = a.id || a.articleId + ":" + a.createdAt;
      if (!pending && (identity !== lastAlternative || !changed.alternative && document.activeElement !== $("deskAlternativeText"))) $("deskAlternativeText").value = a.replacement || "";
      lastAlternative = identity;
      $("deskAlternativeOriginal").textContent = a.original || "";
      $("deskAlternativeContext").textContent = a.baseBody || "";
      var body = a.baseBody || "", paragraphStart = 0, paragraphEnd = body.length;
      var boundaries = /(?:\r\n|\r|\n)[\t ]*(?:\r\n|\r|\n)/g, match;
      while ((match = boundaries.exec(body))) {
        if (match.index + match[0].length <= a.from) paragraphStart = match.index + match[0].length;
        else if (match.index >= a.to) { paragraphEnd = match.index; break; }
      }
      $("deskAlternativeParagraph").textContent = body.slice(paragraphStart, paragraphEnd);
      $("deskAlternativePreview").textContent = body.slice(paragraphStart, a.from) + (a.replacement || "") + body.slice(a.to, paragraphEnd);
      var applied = a.status === "applied", stale = !!s.alternativeStale;
      $("deskAlternativeState").textContent = applied
        ? "Applied to the manuscript. The original and your replacement remain here until you close this experiment."
        : stale ? "The manuscript has changed. Your alternative is retained; select a target and retarget before applying."
        : "Ordinary article exports contain the manuscript. This alternative stays private until you apply it.";
      $("deskAlternativeText").disabled = busy || applied;
      $("deskAlternativeSave").disabled = busy || applied;
      $("deskAlternativeApply").disabled = busy || applied || stale || changed.alternative;
      $("deskAlternativeRetarget").disabled = busy || !selected(s) || applied || changed.alternative;
      $("deskAlternativeRetarget").hidden = applied;
      $("deskAlternativeClose").textContent = applied ? "Close experiment" : "Keep original and close";
    }
    function render() {
      var s = host.read(), e = s.editorial || {}, currentId = s.article && s.article.id;
      if (articleId !== currentId) { articleId = currentId; resetForms(s); }
      var focus = document.activeElement, focusedId = focus && focus.id;
      $("deskArticleTitle").textContent = s.article && s.article.title || "Untitled article";
      $("deskStorageStatus").textContent = s.blocked ? String(s.blocked) : s.privateSession ? "Private session — working material is temporary." : s.saved ? "Writing and working material saved." : s.autosave === false ? "Autosave off — use Save to retain writing and working material." : "Working material has unsaved changes.";
      $("deskSelection").textContent = selected(s) ? "Selected passage: " + (s.article.body || "").slice(s.selection.from, s.selection.to) : "No passage selected. Close this panel and select prose to attach a note, save a cut or try an alternative.";
      panel.setAttribute("aria-busy", pending || s.busy ? "true" : "false");
      var busy = locked(s);
      ["deskNextStep", "deskNextStepSave", "deskNoteText", "deskNoteSave", "deskPreserveReason", "deskCheckpointName", "deskCheckpointSave", "deskAlternativeClose", "deskNoteCancel", "deskPreserveCancel"].forEach(function (id) { $(id).disabled = busy; });
      $("deskClose").disabled = !!(pending || s.busy);
      if (!pending && !changed.nextStep && document.activeElement !== $("deskNextStep")) $("deskNextStep").value = e.nextStep || "";
      renderNotes(s,e); renderCuts(s,e); renderCheckpoints(s,e); renderAlternative(s,e); selectTab(tab,false);
      // Replacing list rows should not strand keyboard focus on the document body.
      if (focusedId && focus && focus.isConnected === false && !panel.hidden) {
        var replacement = $(focusedId); if (replacement && !replacement.disabled) replacement.focus();
        else $("editorialStatus").focus();
      }
    }
    function close(options) {
      options = options || {};
      if (!options.discard && (host.read().busy || pending && !options.force)) { status("Finish the current operation before closing."); return false; }
      if (!options.discard && hasDraft()) {
        if (options.force) { status("Your change is kept in this working copy. Save or discard the other unfinished fields before closing."); return false; }
        if (!window.confirm("Close without saving the unfinished fields in this panel? Your saved working material is kept.")) return false;
      }
      if (panel.close && panel.open) panel.close(); panel.hidden = true;
      if (options.discard || options.force || hasDraft()) resetForms(host.read());
      if (host.onClose) host.onClose(); return true;
    }
    function open(name) {
      if (!editingNote && !changed.note) $("deskNotePassage").checked = selected(host.read());
      render(); if (name && tabs.includes(name)) selectTab(name,false);
      panel.hidden = false; if (panel.showModal && !panel.open) panel.showModal();
      $("deskTab-" + tab).focus();
    }
    function listen(id, event, handler) { $(id).addEventListener(event, handler); }
    tabs.forEach(function (name) { listen("deskTab-" + name,"click",function(){selectTab(name,false);}); });
    listen("deskClose","click",function(){close();});
    panel.addEventListener("cancel",function(event){event.preventDefault();close();});
    [["deskNextStep","nextStep"],["deskNoteText","note"],["deskPreserveReason","preserve"],["deskCheckpointName","checkpoint"],["deskAlternativeText","alternative"]].forEach(function (entry) {
      listen(entry[0],"input",function(){changed[entry[1]]=true;if(entry[1]==="alternative") { $("deskAlternativeApply").disabled=true; $("deskAlternativeRetarget").disabled=true; }});
    });
    listen("deskNextStepSave","click",function(){perform("nextStep",{text:$("deskNextStep").value},"nextStep");});
    listen("deskNoteSave","click",async function(){
      if (!$("deskNoteText").value.trim()) { status("Write a note before saving it."); $("deskNoteText").focus(); return; }
      if (await perform("noteSave",{id:editingNote || undefined,text:$("deskNoteText").value,passage:$("deskNotePassage").checked},"note")) { editingNote=null;$("deskNoteText").value="";render(); }
    });
    listen("deskNoteCancel","click",function(){editingNote=null;changed.note=false;$("deskNoteText").value="";render();});
    listen("deskPreserveSave","click",async function(){if(await perform("preserveSave",{id:editingPreserve || undefined,text:$("deskPreserveReason").value},"preserve")){editingPreserve=null;$("deskPreserveReason").value="";render();}});
    listen("deskPreserveCancel","click",function(){editingPreserve=null;changed.preserve=false;$("deskPreserveReason").value="";render();});
    listen("deskCutSearch","input",function(){renderCuts(host.read(),host.read().editorial || {});});
    listen("deskCutSave","click",function(){perform("cutSave",{});});
    listen("deskCutApply","click",function(){var p=host.read().cutPreview;if(p)perform("cutRestoreApply",{id:p.id});});
    listen("deskCheckpointSave","click",async function(){
      var name=$("deskCheckpointName").value.trim();if(!name){status("Name this checkpoint so you can find it later.");$("deskCheckpointName").focus();return;}
      if(await perform("checkpointSave",{name:name},"checkpoint")){ $("deskCheckpointName").value="";render(); }
    });
    listen("deskAlternativeStart","click",function(){perform("alternativeStart",{});});
    listen("deskAlternativeSave","click",function(){perform("alternativeSave",{text:$("deskAlternativeText").value},"alternative");});
    listen("deskAlternativeRetarget","click",function(){perform("alternativeRetarget",{});});
    listen("deskAlternativeApply","click",function(){perform("alternativeApply",{});});
    listen("deskAlternativeClose","click",function(){
      if(changed.alternative && !window.confirm("Close this experiment without saving your latest alternative edits?"))return;
      perform("alternativeClose",{},"alternative");
    });
    return { open:open,render:render,close:close,status:status,hasUnsaved:hasDraft };
  };
})();

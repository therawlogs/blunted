/* blunted UI — dependency-free. Expects window.BluntedEngine and
   window.BluntedWorkerSrc (both inlined by scripts/build.mjs).
   No network, no clipboard/FS access except on explicit user actions. */
(function () {
  "use strict";
  var Engine = window.BluntedEngine;
  var $ = function (id) { return document.getElementById(id); };

  var editor = $("editor"), backdrop = $("backdrop"), editorWrap = $("editorWrap");
  var issuesEl = $("issues"), issueCount = $("issueCount");
  var gradeMain = $("gradeMain"), gradeSub = $("gradeSub"), detailsList = $("detailsList");
  var statusWords = $("statusWords"), statusGrade = $("statusGrade"), statusSent = $("statusSent"),
      statusTime = $("statusTime"), statusSave = $("statusSave");
  var copyNote = $("copyNote"), srStatus = $("srStatus");
  var storageNotice = null;
  function showStorageNotice(message, kind) { storageNotice = {message:message, kind:kind}; copyNote.textContent = message; }
  function clearStorageNotice(kind) {
    if (storageNotice && storageNotice.kind === kind) {
      if (copyNote.textContent === storageNotice.message) copyNote.textContent = "";
      storageNotice = null;
    }
  }

  var MODES = Engine.MODES;
  var SINGLE_MODE = "clear";

  // Migrate legacy stored mode ids (essays/social/message/email/research)
  // to the single preset. Unknown values also fall through to "clear".
  function normalizeMode(id) {
    if (id && MODES[id]) return id;
    if (id === "essays") return "essay";
    return SINGLE_MODE;
  }

  // ---------- state ----------
  var state = {
    id: articleId(),
    title: "", modeId: SINGLE_MODE, body: "",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    ruleOverrides: {}, ignoredRuleIds: [], ignoredTerms: [], personalWords: [],
  };
  var prefs = { theme: "system", fontSize: 16, fontFamily: "serif", lineHeight: 1.8, wpm: 200, review: "write", privateSession: false, autosave: true, includeQuotes: false, includeHeader: false, exportHeadline: true, workspace: { activeId: "", positions: {} }, activeProfile: "clear", profiles: {}, proofreadingDialect: "american", spelling: true, grammar: true };
  var articles = [], libraryReady = false, loadFailed = false, transitioning = false;
  var saveQueue = Promise.resolve(), pendingRestore = null, previewOpen = false;
  var clearing = false, persistenceEpoch = 0, restoreReadRevision = 0, closePending = false, importing = false, localDataCleared = false;
  var editorialBlocked = "", editorialSources = {}, savedCheckpoints = {}, deskSelection = null, cutPreview = null, editorialDesk = null;
  var reviewer = "clarity", activeNote = null, findingsLimit = 50;
  var panelOpener = null, panelOpeners = {}, prefsTimer = null, leaveResolve = null, workspaceTimer = null;
  var dirty = false;            // unsaved changes vs storage
  var lastAnalysis = null, analysisFailureRev = -1;
  var currentRev = 0;           // text revision counter (local)
  var lastWorkerRev = 0;
  var selectedIssue = -1;
  var composing = false;
  var MAX_CANONICAL_UNDO = 200;
  var canonicalUndo = [], canonicalUndoIndex = -1, pendingCanonicalEdit = null;
  var activeCatFilter = "all";  // category summary tap-to-filter
  var lastTotalWords = 0;
  var PROFILE_RANGES = {
    targetGrade: [1, 35],
    yellowWords: [5, 100],
    redWords: [8, 150],
    yellowGrade: [1, 30],
    redGrade: [2, 35],
    minGradeWords: [5, 100],
  };

  // Register document shortcuts before wiring optional UI controls. A
  // malformed/missing control must not prevent F2 or the other shortcuts
  // from being available for the rest of the session.
  document.addEventListener("keydown", function (e) {
    var mod = e.metaKey || e.ctrlKey;
    if (e.key === "F2") {
      e.preventDefault();
      stepIssue(e.shiftKey ? -1 : 1);
      return;
    }
    if (mod && (e.key === "s" || e.key === "S")) {
      if (tauri()) return;
      e.preventDefault();
      $("saveWorkingCopy").click();
      return;
    }
    if (mod && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      if ($("findBar").hidden) openFind();
      else { $("findInput").focus(); try { $("findInput").select(); } catch (err) {} }
      return;
    }
    if (e.key === "Escape") {
      if (!$("findBar").hidden) { closeFind(); return; }
      var open = document.querySelector("details[open]");
      if (open) { open.removeAttribute("open"); var summary=open.querySelector("summary"); if(summary) summary.focus(); e.preventDefault(); }
    }
  });

  // ---------- storage adapter ----------
  // Web backups rotate across three slots (newest first). The slots are
  // READ on corrupt/missing main docs — a backup is only useful if it can
  // restore. Tauri shells keep the same 3-slot rotation in app-data files.
  var LS_DOC = "blunted.doc.v1", LS_PREFS = "blunted.prefs.v1";
  var LS_BACKUPS = ["blunted.backup.v1a", "blunted.backup.v1b", "blunted.backup.v1c"];
  var storageOK = true, storageMsg = "";

  function tauri() { return window.__BLUNTED_TAURI__ || null; }

  function parseDoc(s) {
    if (!s) return null;
    try {
      var d = JSON.parse(s);
      return (d && typeof d.body === "string") ? d : null;
    } catch (e) { return null; }
  }

  var store = {
    load: function () {
      var t = tauri();
      if (t && t.loadDoc) return t.loadDoc(); // {doc, prefs, recovered?} or null; may throw
      var prefsOut = null;
      try {
        var p = localStorage.getItem(LS_PREFS);
        prefsOut = p ? JSON.parse(p) : null;
      } catch (e) { prefsOut = null; }
      var doc = null, recovered = false;
      try {
        doc = parseDoc(localStorage.getItem(LS_DOC));
        if (!doc) {
          for (var i = 0; i < LS_BACKUPS.length; i++) {
            try { doc = parseDoc(localStorage.getItem(LS_BACKUPS[i])); } catch (e) { doc = null; }
            if (doc) { recovered = true; break; }
          }
        }
      } catch (e) { doc = null; }
      if (!doc && !prefsOut) {
        // nothing stored at all — fresh start, not a failure
        return { doc: null, prefs: null };
      }
      if (!doc) {
        storageOK = false; storageMsg = "Saved draft unreadable and no backup worked: download a copy before writing.";
        return { doc: null, prefs: prefsOut, corrupt: true };
      }
      return { doc: doc, prefs: prefsOut, recovered: recovered };
    },
    save: function (options) {
      if (clearing) return Promise.resolve(false);
      if (editorialProblem(state)) { setSaveState("Saving blocked — export the complete working copy. " + editorialProblem(state)); return Promise.resolve(false); }
      if (!prefs.autosave && !(options && options.force)) { setSaveState("Autosave off"); return Promise.resolve(false); }
      if (prefs.privateSession) { setSaveState("Private session — not saved"); return Promise.resolve(false); }
      var t = tauri();
      if (loadFailed || !libraryReady && t && t.library) { setSaveState("Storage unavailable — export your article"); return Promise.resolve(false); }
      var payload = JSON.parse(JSON.stringify({ doc: state, prefs: presentationPrefs() })), saveEpoch=persistenceEpoch;
      if (t && t.saveDoc) {
        setSaveState("Saving…");
        var snapshot = JSON.stringify(payload.doc);
        var job = saveQueue.then(function () { if(prefs.privateSession || saveEpoch!==persistenceEpoch)return {skipped:true}; return t.saveDoc(payload); }).then(function (result) {
          if(result && result.skipped)return false;
          $("libraryRecovery").hidden = true;
          var i = articles.findIndex(function (a) { return a.id === payload.doc.id; });
          if (i < 0) articles.push(payload.doc); else articles[i] = payload.doc;
          if (state.id === payload.doc.id && JSON.stringify(state) === snapshot) { setSaveState("Saved"); dirty = false; }
          acknowledgeEditorial(payload.doc);
          if (result && result.preferencesSaved === false) showStorageNotice("Your article was saved, but preferences could not be saved.", "preferences");
          else clearStorageNotice("preferences");
          if (!$("workspaceDialog").hidden && document.activeElement === editor) renderLibrary();
          return true;
        }, function (error) {
          setLibraryUnavailable(false); setSaveState("Saving failed — export your article to keep a copy.");
          var reason = typeof error === "string" ? error : error && error.message;
          if (reason) $("libraryRecoveryMessage").textContent += " Details: " + String(reason).slice(0, 350);
          return false;
        });
        saveQueue = job.then(function () {});
        return job;
      }
      try {
        // Read and validate history before any write. Main replacement is the
        // durability boundary: never rotate over a recovered backup before it.
        var previous = [];
        [LS_DOC].concat(LS_BACKUPS).forEach(function (key) {
          var raw = localStorage.getItem(key);
          if (parseDoc(raw)) previous.push(raw);
        });
        localStorage.setItem(LS_DOC, JSON.stringify(payload.doc));
        // Main is durable now. Best-effort history contains valid documents only;
        // quota failure at any rotation boundary still leaves that main copy.
        try {
          for (var slot = Math.min(previous.length, LS_BACKUPS.length) - 1; slot >= 0; slot--) {
            localStorage.setItem(LS_BACKUPS[slot], previous[slot]);
          }
        } catch (e) { /* successful main replacement remains available */ }
        setSaveState("Saved"); dirty = false; storageOK = true; storageMsg = "";
        acknowledgeEditorial(payload.doc);
        try { localStorage.setItem(LS_PREFS, JSON.stringify(presentationPrefs())); clearStorageNotice("preferences"); }
        catch (e) { showStorageNotice("Your article was saved, but preferences could not be saved.", "preferences"); }
        return Promise.resolve(true);
      } catch (e) {
        storageOK = false;
        setSaveState("Saving failed");
        storageMsg = "Saving failed (storage full or blocked): export the complete working copy from More to keep prose and private material.";
        return Promise.resolve(false);
      }
    },
    clear: function () {
      var t = tauri();
      if (t && t.clearAll) return t.clearAll();
      var removed = [], absent = [], failed = [], unknown = [];
      [LS_DOC, LS_PREFS].concat(LS_BACKUPS, ["blunted.backup.v1"]).forEach(function (key) {
        var exists;
        try { exists = localStorage.getItem(key) !== null; }
        catch (e) { unknown.push(key); failed.push(key + ": contents could not be checked; removal not attempted"); return; }
        if (!exists) { absent.push(key); return; }
        try { localStorage.removeItem(key); removed.push(key); }
        catch (e) { failed.push(key + ": " + (e.message || "removal failed")); }
      });
      return { status: failed.length ? (removed.length ? "partial" : "failed") : "complete", removed: removed, absent: absent, failed: failed, unknown: unknown };
    },
  };

  function setSaveState(s) {
    statusSave.textContent = s; statusSave.dataset.failed = /failed|unavailable|unreadable/i.test(s) ? "true" : "false";
    if(statusSave.dataset.failed === "true") showStorageNotice(s, "article");
    else if (s === "Saved") clearStorageNotice("article");
  }

  // Library availability owns a persistent surface, separate from save acknowledgements.
  function setLibraryUnavailable(blockWrites) {
    if (!tauri() || !tauri().library) return;
    if (blockWrites !== false) loadFailed = true;
    $("libraryRecovery").hidden = false;
    $("portableLibrary").hidden = true;
    $("libraryRecoveryMessage").textContent = "Library unavailable. Your writing is still here. Export a copy, or retry the original library location.";
  }
  $("exportUnavailableArticle").addEventListener("click", function () { exportWorkingCopy(); });
  $("retryLibrary").addEventListener("click", async function () {
    var button = $("retryLibrary"), t = tauri();
    if (button.disabled || !t || !t.retryLibrary || transitioning) return;
    button.disabled = true;
    var retryEpoch = persistenceEpoch;
    try {
      await saveQueue;
      var available = await t.retryLibrary();
      if (retryEpoch !== persistenceEpoch) return;
      if (available === false) throw new Error("Library unavailable");
      var restoreEditorFocus = document.activeElement === button;
      if (available && Array.isArray(available.articles)) articles = available.articles.map(cleanArticle);
      loadFailed = false; libraryReady = true;
      $("libraryRecovery").hidden = true;
      $("portableLibrary").hidden = true;
      if (available && available.location) $("saveLocation").textContent = "Saved in: " + available.location;
      $("libraryPanel").hidden = $("workspaceDialog").hidden;
      renderLibrary();
      // Availability is not evidence that this article or these preferences were saved.
      setSaveState(dirty ? "Library available — changes not yet saved" : "Library available");
      srStatus.textContent = "Library available. Your current writing is unchanged.";
      if (restoreEditorFocus) {
        var start = editor.selectionStart, end = editor.selectionEnd, scroll = editor.scrollTop;
        editor.focus(); editor.setSelectionRange(start, end); editor.scrollTop = scroll;
      }
      schedulePrefs();
      if (dirty) scheduleSave();
    } catch (e) {
      setLibraryUnavailable();
      $("libraryRecoveryMessage").textContent = "Library is still unavailable. Your writing is unchanged. Export a copy, or retry the original library location.";
    } finally { button.disabled = false; }
  });

  // ---------- worker (Blob, no external file) + main-thread fallback ----------
  var worker = null, workerOK = false;
  try {
    if (window.Worker && window.Blob && window.BluntedWorkerSrc) {
      worker = new Worker(URL.createObjectURL(new Blob([window.BluntedWorkerSrc], { type: "text/javascript" })));
      workerOK = true;
      worker.onmessage = function (e) {
        var d = e.data || {};
        if (d.rev !== lastWorkerRev || d.rev !== currentRev) return; // stale
        if (analysisFailureRev === d.rev) return;
        if (!d.ok) { failAnalysis(d.rev); return; }
        try { receiveAnalysis(d.result); } catch (err) { failAnalysis(d.rev); }
      };
      worker.onerror = function () {
        workerOK = false;
        // A delayed error for an obsolete request cannot fail newer writing.
        if (lastWorkerRev === currentRev && analysisFailureRev !== currentRev) analyzeMainThread(null, currentRev);
      };
    }
  } catch (e) { worker = null; workerOK = false; }

  var debounceTimer = null, saveTimer = null, announceTimer = null;

  function scheduleAnalysis() {
    if (composing) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runAnalysis, 150);
  }

  function runAnalysis() {
    currentRev += 1;
    var rev = currentRev;
    updateLargeDocNotice();
    var req = {
      text: editor.value, title: state.title, mode: prefs.activeProfile || SINGLE_MODE,
      overrides: buildOverrides(), ignoredTerms: state.ignoredTerms, personalWords: state.personalWords,
      ignoredRuleIds: state.ignoredRuleIds,
      textRevision: rev,
    };
    if (workerOK && worker) {
      lastWorkerRev = rev;
      try { worker.postMessage(req); } catch (e) { workerOK = false; analyzeMainThread(req, rev); }
      // safety: if worker silent for 2s, fall back (still render worker if it arrives later with newer rev)
      setTimeout(function () {
        if (rev !== currentRev || analysisFailureRev === rev || lastAnalysis && lastAnalysis.textRevision >= rev) return;
        analyzeMainThread(req, rev);
      }, 2000);
    } else {
      analyzeMainThread(req, rev);
    }
  }

  function analyzeMainThread(req, rev) {
    req = req || {
      text: editor.value, title: state.title, mode: prefs.activeProfile || SINGLE_MODE, overrides: buildOverrides(),
      ignoredTerms: state.ignoredTerms, personalWords: state.personalWords, ignoredRuleIds: state.ignoredRuleIds,
      textRevision: currentRev,
    };
    rev = rev || currentRev;
    if (rev !== currentRev || analysisFailureRev === rev) return;
    try {
      var r = Engine.analyze(req);
      if (Engine.structureReport) r.structure = Engine.structureReport(req.text, r.config.paragraphWords, !!req.title);
      if (rev !== currentRev) return;
      receiveAnalysis(r);
    } catch (e) { failAnalysis(rev); }
  }

  var proofreadingRequestRev = -1;
  function receiveAnalysis(r) {
    if (r.textRevision !== currentRev || analysisFailureRev === currentRev) return;
    if (!window.BluntedProofreader || !prefs.spelling && !prefs.grammar || r.metrics.language && r.metrics.language.englishLikely === false) {
      $("proofreadingStatus").textContent = !window.BluntedProofreader ? "Spelling and grammar are unavailable in this build." : !prefs.spelling && !prefs.grammar ? "Spelling and grammar checks are off." : "English spelling and grammar checks are paused for this text.";
      renderAnalysis(r); return;
    }
    if (proofreadingRequestRev === r.textRevision) return;
    proofreadingRequestRev = r.textRevision;
    var checkLabel = prefs.spelling && prefs.grammar ? "Spelling and grammar" : prefs.spelling ? "Spelling" : "Grammar";
    $("proofreadingStatus").textContent = "Checking " + checkLabel.toLowerCase() + " offline…";
    window.BluntedProofreader.check({text: editor.value, dialect: prefs.proofreadingDialect,
      spelling: prefs.spelling, grammar: prefs.grammar, personalWords: (state.personalWords || []).slice(),
      ignoredTerms: (state.ignoredTerms || []).slice(), ignoredRuleIds: (state.ignoredRuleIds || []).slice(), includeQuotes: prefs.includeQuotes,
    }).then(function (issues) {
      if (r.textRevision !== currentRev || analysisFailureRev === currentRev) return;
      r.issues = r.issues.filter(function (existing) { return !issues.some(function (issue) {
        return existing.from === issue.from && existing.to === issue.to && existing.fix && issue.fix && existing.fix.replacement === issue.fix.replacement;
      }); }).concat(issues).sort(function (a, b) { return a.from - b.from || a.to - b.to; });
      $("proofreadingStatus").textContent = checkLabel + " checked offline.";
      renderAnalysis(r);
    }).catch(function () {
      if (r.textRevision !== currentRev) return;
      $("proofreadingStatus").textContent = "Offline spelling and grammar could not run. Edit the article to retry, or turn these checks off in Settings.";
      failAnalysis(r.textRevision);
    });
  }

  function containsFocus(region, focused) {
    if (!region || !focused) return false;
    return region === focused || (region.contains ? region.contains(focused) : Array.prototype.some.call(region.children || [], function (child) { return containsFocus(child, focused); }));
  }

  function failAnalysis(rev) {
    if (rev !== currentRev) return;
    analysisFailureRev = rev; lastAnalysis = null; activeNote = null; selectedIssue = -1;
    clearTimeout(announceTimer);
    var outline = $("articleOutline"), focus = document.activeElement;
    var reviewFocus = containsFocus(issuesEl, focus) || containsFocus($("findingsView"), focus);
    var outlineFocus = containsFocus(outline, focus);
    issuesEl.textContent = "Review is unavailable. Your writing is unchanged. Editing again will retry.";
    issuesEl.hidden = false; issuesEl.setAttribute("aria-busy", "false");
    outline.textContent = "Outline is unavailable. Your writing is unchanged. Editing again will retry.";
    outline.setAttribute("aria-busy", "false");
    $("findingsView").hidden = true; $("findingsList").textContent = "";
    if ($("reviewCategories")) { $("reviewCategories").textContent = ""; $("reviewCategories").hidden = true; }
    $("loadMoreNotes").hidden = true; $("sectionLengths").textContent = "";
    ["gradeMain", "gradeSub", "statusGrade", "statusSent", "statusTime", "detailsList", "versionLine", "issueCount", "issuePosition"].forEach(function (id) { $(id).textContent = ""; });
    $("gradeMeter").hidden = true; $("gradeMeterLbl").hidden = true;
    ["prevIssue", "nextIssue", "allNotes"].forEach(function (id) { $(id).disabled = true; });
    backdrop.textContent = editor.value;
    if (reviewFocus) issuesEl.focus();
    else if (outlineFocus) outline.focus();
  }

  // Large-document notice: analysis runs off the keystroke path (worker),
  // but very large docs may still lag behind typing.
  function updateLargeDocNotice() {
    var n = $("docNotice");
    if (!n) return;
    if (editor.value.length > 100000) {
      n.hidden = false;
      n.textContent = "Large document: analysis may lag behind typing. Typing itself stays responsive; Copy and Download always work.";
    } else {
      n.hidden = true;
      n.textContent = "";
    }
  }

  var reviewSettingKeys=["activeProfile","profiles","spelling","grammar","proofreadingDialect","includeQuotes"];
  function presentationPrefs(value){var copy=JSON.parse(JSON.stringify(value||prefs));reviewSettingKeys.forEach(function(k){delete copy[k];});return copy;}
  function captureReviewSettings(){
    if(editorialProblem(state))return;
    state.reviewSettings={};reviewSettingKeys.forEach(function(k){state.reviewSettings[k]=JSON.parse(JSON.stringify(prefs[k]));});
    state.modeId=prefs.activeProfile;editorialChanged();
  }
  function loadReviewSettings(){
    if(editorialProblem(state)) return;
    var defaults={activeProfile:normalizeMode(state.modeId),profiles:{},spelling:true,grammar:true,proofreadingDialect:"american",includeQuotes:false};
    if(state.reviewSettings===undefined && initializing)reviewSettingKeys.forEach(function(k){defaults[k]=JSON.parse(JSON.stringify(prefs[k]));});
    state.reviewSettings=Object.assign(defaults,state.reviewSettings||{});
    reviewSettingKeys.forEach(function(k){prefs[k]=JSON.parse(JSON.stringify(state.reviewSettings[k]));});
  }
  function buildOverrides() {
    var profile = prefs.profiles && prefs.profiles[prefs.activeProfile] || {};
    var o = Object.assign({}, profile, state.ruleOverrides);
    o.readingWpm = prefs.wpm;
    if (prefs.includeQuotes) o.excludeQuotes = false;
    return o;
  }

  function activeProfileConfig() {
    var base = MODES[prefs.activeProfile] || MODES.clear;
    var ov = (prefs.profiles && prefs.profiles[prefs.activeProfile]) || {};
    return Object.assign({}, base, ov, { rules: Object.assign({}, base.rules, ov.rules || {}) });
  }
  function renderProfileControls() {
    var cfg = activeProfileConfig();
    $("profileSel").value = prefs.activeProfile;
    ["targetGrade", "yellowWords", "redWords", "yellowGrade", "redGrade", "minGradeWords"].forEach(function (k) { $(k).value = cfg[k]; });
    buildRuleToggles();
  }
  function persistProfileField(key, value) {
    if (!prefs.profiles) prefs.profiles = {};
    if (!prefs.profiles[prefs.activeProfile]) prefs.profiles[prefs.activeProfile] = {};
    prefs.profiles[prefs.activeProfile][key] = value;
    captureReviewSettings(); runAnalysis(); scheduleSave();
  }
  function migrateLegacyRuleOverrides() {
    if(editorialProblem(state))return;
    if (!state.ruleOverrides || !Object.keys(state.ruleOverrides).length) return;
    if (!prefs.profiles) prefs.profiles = {};
    var id = prefs.activeProfile === "essay" ? "essay" : "clear";
    if (!prefs.profiles[id]) prefs.profiles[id] = {};
    var rules = Object.assign({}, activeProfileConfig().rules);
    Object.keys(state.ruleOverrides).forEach(function (key) { if (key in rules) rules[key] = state.ruleOverrides[key]; });
    prefs.profiles[id].rules = rules;
    state.reviewSettings=state.reviewSettings||{};state.reviewSettings.profiles=JSON.parse(JSON.stringify(prefs.profiles));
  }

  // ---------- rendering ----------
  function esc(s) { return String(s); } // text nodes used everywhere; helper for clarity

  function renderAnalysis(r) {
    if (r.textRevision !== currentRev || analysisFailureRev === currentRev) return;
    $("allNotes").disabled = false;
    lastAnalysis = r;
    if (Engine.dismissalKey) {
      var keys=[];
      function identify(list,prefix){var counts={};list.forEach(function(i){var base=prefix+Engine.dismissalKey(i,editor.value),ordinal=counts[base]||0;counts[base]=ordinal+1;i._legacyDismissalKey=base;i._dismissalKey=base+"|"+ordinal;keys.push(base,i._dismissalKey);});}
      identify(r.issues,"clarity:");identify((r.structure && r.structure.issues)||[],"structure:");
      if(Engine.edEnsure && !editorialProblem(state)){
        var editorial=Engine.edEnsure(state),allIssues=r.issues.concat((r.structure&&r.structure.issues)||[]);
        var legacy=state.dismissedNotes||[],remainingLegacy=[];
        legacy.forEach(function(key){var matches=allIssues.filter(function(i){return i.to>i.from&&(i._legacyDismissalKey===key||i._dismissalKey===key);});
          if(!matches.length){remainingLegacy.push(key);return;}
          var a=Engine.edAnchor(state.body,sourceOffset(matches[0].from),sourceOffset(matches[0].to));
          if(matches.length!==1 || /\|[0-9]+$/.test(key)){a.detached=true;a.before="\u0000Unresolved legacy occurrence";a.after="";}
          editorial.keeps.push(newRecord({ruleId:matches[0].ruleId,anchor:a,legacyKey:key}));dirty=true;
        });state.dismissedNotes=remainingLegacy;
      }
    }
    renderOutline(r.structure);
    renderScore(r);
    renderIssues(r);
    renderBackdrop(editor.value, r);
    if (dirty) scheduleSave();
    clearTimeout(announceTimer);
    announceTimer = setTimeout(announceStatus, 800);
  }

  function renderBackdrop(text, r) {
    backdrop.textContent = "";
    if (!activeNote || prefs.review !== "review" || previewOpen) {
      backdrop.textContent = text;
      return;
    }
    var from = activeNote.from, to = activeNote.to;
    backdrop.appendChild(document.createTextNode(text.slice(0, from)));
    var mark = document.createElement("span");
    mark.className = "active-mark";
    mark.textContent = text.slice(from, to);
    backdrop.appendChild(mark);
    backdrop.appendChild(document.createTextNode(text.slice(to) + "\u200b"));
    syncScroll();
  }

  function countProseWords(text) {
    if (!text) return 0;
    var matches = String(text).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*(?:-[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*)*/gu);
    if (!matches) return 0;
    var count = 0;
    for (var i = 0; i < matches.length; i++) {
      if (/[\p{L}]/u.test(matches[i])) count++;
    }
    return count;
  }

  function updateWordCountDisplay() {
    var total = lastTotalWords;
    var start = editor.selectionStart || 0, end = editor.selectionEnd || 0;
    if (!previewOpen && end > start) {
      var selected = countProseWords((editor.value || "").slice(start, end));
      statusWords.textContent = selected + " of " + total + (total === 1 ? " word" : " words");
    } else {
      statusWords.textContent = total + (total === 1 ? " word" : " words");
    }
  }

  function renderScore(r) {
    var m = r.metrics;
    var wc = m.eligibleWords, tw = m.totalWords;
    lastTotalWords = tw;
    updateWordCountDisplay();
    statusSent.textContent = m.proseSentences === 1 ? "1 sentence" : m.proseSentences + " sentences";
    statusTime.textContent = m.readingTime + " read";
    var target = r.config.targetGrade || 8;
    var meter = $("gradeMeter"), fill = $("gradeFill"), tgt = $("gradeTarget"), mlbl = $("gradeMeterLbl");
    function paintMeter(gval) {
      if (!meter || !fill || !tgt) return;
      // scale 1..16 (College+ clamps at 16)
      var v = Math.max(1, Math.min(16, gval));
      var pct = ((v - 1) / 15) * 100;
      var tpct = ((Math.max(1, Math.min(16, target)) - 1) / 15) * 100;
      meter.hidden = false;
      fill.style.width = pct + "%";
      tgt.style.left = "calc(" + tpct + "% - 1px)";
      if (mlbl) {
        mlbl.hidden = false;
        mlbl.textContent = "Target: grade " + target + " marked ▼ · lower is simpler.";
      }
    }
    function hideMeter() {
      if (meter) meter.hidden = true;
      if (mlbl) mlbl.hidden = true;
    }
    if (m.grade) {
      var g = m.grade;
      gradeMain.textContent = g.label === "College+" ? "College+ reading level" : "Estimated reading grade: " + g.label;
      gradeMain.title = "U.S. school-grade scale (ARI" + (m.rawAri != null ? " " + m.rawAri.toFixed(1) : "") + "). An estimate — not a verdict.";
      gradeSub.textContent = "Target: grade " + target + ".";
      statusGrade.textContent = "Grade " + g.label;
      paintMeter(g.value || parseFloat(g.label) || target);
    } else if (m.provisionalGrade && wc >= 30 && m.rawAri != null) {
      // Early estimate from ~30 prose words (steady grade needs 100+/5+).
      var pg = m.provisionalGrade;
      var lbl = pg.label || String(Math.max(1, Math.ceil(m.rawAri)));
      gradeMain.textContent = lbl === "College+" ? "Early estimate: College+ (target grade " + target + ")" : "Early estimate: grade " + lbl + " (target " + target + ")";
      gradeMain.title = "Early estimate from ~30 words (ARI" + m.rawAri.toFixed(1) + "). Steady after 100+ prose words and 5+ sentences.";
      gradeSub.textContent = "Early estimate — target grade " + target + ". Steady estimate after 100+ words and 5+ sentences.";
      statusGrade.textContent = "~Grade " + lbl;
      paintMeter(pg.value || m.rawAri);
    } else {
      gradeMain.textContent = "Too little text for a steady estimate";
      gradeSub.textContent = "Keep writing — early estimate from ~30 words, steady after 100+ prose words and 5+ sentences. Target: grade " + target + ".";
      statusGrade.textContent = "—";
      hideMeter();
    }
    // details
    detailsList.textContent = "";
    var rows = [
      ["ARI (primary)", m.rawAri != null ? m.rawAri.toFixed(1) : "—"],
      ["Flesch-Kincaid", m.rawFk != null ? m.rawFk.toFixed(1) : "—"],
      ["Coleman-Liau", m.rawCl != null ? m.rawCl.toFixed(1) : "—"],
      ["SMOG", m.rawSmog != null ? (m.proseSentences >= 30 ? m.rawSmog.toFixed(1) : m.rawSmog.toFixed(1) + " (suppressed <30)") : "—"],
      ["Prose words", String(wc)],
      ["Sentences", String(m.proseSentences)],
      ["Characters", String(m.charCount)],
    ];
    for (var i = 0; i < rows.length; i++) {
      var dt = document.createElement("dt"); dt.appendChild(document.createTextNode(rows[i][0]));
      var dd = document.createElement("dd"); dd.appendChild(document.createTextNode(rows[i][1]));
      detailsList.appendChild(dt); detailsList.appendChild(dd);
    }
    var warns = r.warnings.map(function (w) { return w.message; }).join(" ");
    if (warns) {
      var dt2 = document.createElement("dt"); dt2.appendChild(document.createTextNode("Notes"));
      var dd2 = document.createElement("dd"); dd2.appendChild(document.createTextNode(warns));
      detailsList.appendChild(dt2); detailsList.appendChild(dd2);
    }
    $("versionLine").textContent = "Engine " + r.engineVersion + " · config v" + r.configVersion + (r.config.customized ? " · preset customized" : "") + ". Syllable metrics approximate.";
  }

  var CAT_LABEL = {
    spelling: "Spelling", grammar: "Grammar",
    sentence: "Sentence length", passive: "Passive voice", adverb: "Adverb",
    wordiness: "Wordiness", hedge: "Hedge", simpler: "Simpler word",
    repeated: "Repeated word", paragraph: "Paragraph", length: "Length",
    todo: "Placeholder", structure: "Structure",
  };

  var RULE_DISPLAY_LABELS = {
    passive: "Passive voice",
    adverb: "Adverbs (-ly)",
    intensifier: "Intensifiers",
    wordiness: "Wordiness",
    filler: "Filler openings",
    simpler: "Simpler words",
    repeated: "Repeated words",
    todo: "Placeholders (TODO)",
    hedge: "Hedges",
    "sentence-long-yellow": "Long sentences",
    "sentence-long-red": "Very long sentences",
    "heading-gap": "Heading hierarchy",
    "long-paragraph": "Long paragraphs",
    "paragraph-long": "Paragraph length summary",
    "message-paragraphs": "Paragraph count",
    "character-budget": "Character budget",
  };

  function ruleLabel(ruleId) {
    if (!ruleId) return "Unknown rule";
    if (RULE_DISPLAY_LABELS[ruleId]) return RULE_DISPLAY_LABELS[ruleId];
    if (ruleId.indexOf("harper:") === 0) {
      var raw = ruleId.slice(7).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
      return "Proofreading: " + raw;
    }
    return ruleId;
  }

  function restoreIgnoredRule(ruleId) {
    if (transitioning || closePending || composing || editorialProblem(state)) return;
    state.ignoredRuleIds = (state.ignoredRuleIds || []).filter(function (id) { return id !== ruleId; });
    editorialChanged();
    renderIgnoredRules();
    runAnalysis();
    srStatus.textContent = "Restored rule: " + ruleLabel(ruleId) + ".";
  }

  function renderIgnoredRules() {
    var rules = state.ignoredRuleIds || [];
    var reviewBox = $("reviewIgnoredRules"), reviewList = $("reviewIgnoredRulesList");
    var settingsList = $("settingsIgnoredRulesList"), countEl = $("ignoredRulesCount");
    if (countEl) countEl.textContent = rules.length ? "(" + rules.length + ")" : "";
    if (reviewBox) reviewBox.hidden = !rules.length;
    [reviewList, settingsList].forEach(function (listEl) {
      if (!listEl) return;
      listEl.textContent = "";
      if (!rules.length) {
        if (listEl === settingsList) {
          var empty = document.createElement("li");
          empty.className = "muted";
          empty.textContent = "No rules are ignored for this article.";
          listEl.appendChild(empty);
        }
        return;
      }
      rules.forEach(function (ruleId) {
        var li = document.createElement("li");
        var label = document.createElement("span");
        label.textContent = ruleLabel(ruleId);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Restore";
        btn.setAttribute("aria-label", "Restore rule " + ruleLabel(ruleId));
        btn.addEventListener("click", function () { restoreIgnoredRule(ruleId); });
        li.appendChild(label);
        li.appendChild(btn);
        listEl.appendChild(li);
      });
    });
  }

  function renderCategoryPills(r, unfilteredList) {
    var box = $("reviewCategories");
    if (!box) return;
    box.textContent = "";
    if (!unfilteredList.length) {
      box.hidden = true;
      return;
    }
    var counts = new Map();
    unfilteredList.forEach(function (item) {
      var cat = item.category || "structure";
      counts.set(cat, (counts.get(cat) || 0) + 1);
    });
    box.hidden = false;
    function addPill(cat, label, count) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "review-cat-pill";
      btn.dataset.category = cat;
      btn.setAttribute("aria-pressed", activeCatFilter === cat ? "true" : "false");
      btn.textContent = label + " (" + count + ")";
      btn.addEventListener("click", function () {
        if (lastAnalysis !== r || r.textRevision !== currentRev) return;
        activeCatFilter = cat;
        if ($("categoryFilter")) $("categoryFilter").value = cat;
        activeNote = null;
        renderIssues(r);
        renderBackdrop(editor.value, r);
      });
      box.appendChild(btn);
    }
    addPill("all", "All", unfilteredList.length);
    counts.forEach(function (count, cat) {
      addPill(cat, CAT_LABEL[cat] || "Structure", count);
    });
  }

  function noteKey(issue) { return issue._dismissalKey || reviewer + ":" + Engine.dismissalKey(issue, editor.value); }
  function currentNotes() { return lastAnalysis ? (lastAnalysis._uiList || []) : []; }
  function renderIssues(r) {
    var focused = document.activeElement;
    var hadReviewFocus = focused && (focused.id === "applyNote" || focused.id === "dismissNote" || focused.id === "ignoreRuleNote" || focused.id === "issues");
    var proofCategories = ["spelling", "grammar", "repeated", "todo"];
    var ignoredRules = state.ignoredRuleIds || [];
    var candidates = reviewer === "structure"
      ? ((r.structure && r.structure.issues) || []).filter(function (i) {
          return !ignoredRules.includes(i.ruleId);
        }).concat(r.issues.filter(function (i) {
          return ["paragraph", "length"].includes(i.category) && !ignoredRules.includes(i.ruleId);
        }))
      : r.issues.filter(function (i) {
          return !ignoredRules.includes(i.ruleId) && (reviewer === "proofread"
            ? proofCategories.includes(i.category)
            : !proofCategories.concat(["paragraph", "length"]).includes(i.category));
        });
    var english = !(r.metrics.language && r.metrics.language.englishLikely === false);
    var rules = r.config.rules || {};
    function enabled(rule) {
      return rules[rule] !== false && rules[rule] !== "off" && !ignoredRules.includes(rule);
    }
    var coverage = [];
    if (reviewer === "proofread") {
      if (prefs.spelling) coverage.push("bundled spelling");
      if (prefs.grammar) coverage.push("bundled grammar");
      if (english && enabled("repeated")) coverage.push("repeated words");
      if (english && enabled("todo")) coverage.push("placeholders");
    } else if (reviewer === "structure") {
      if (!ignoredRules.includes("heading-gap")) coverage.push("heading hierarchy");
      if (!ignoredRules.includes("long-paragraph") && !ignoredRules.includes("paragraph-long")) coverage.push("paragraph observations");
      coverage.push("section lengths");
      if (!ignoredRules.includes("character-budget") && !ignoredRules.includes("message-paragraphs")) coverage.push("document length observations");
      coverage.push("optional author questions (separate)");
    } else if (english) {
      [
        ["wordiness", "wordiness"],
        ["filler", "optional openings"],
        ["simpler", "word choice"],
        ["adverb", "adverbs"],
        ["intensifier", "intensifiers"],
        ["passive", "passive voice"],
        ["hedge", "hedges"]
      ].forEach(function (pair) {
        if (enabled(pair[0])) coverage.push(pair[1]);
      });
      if (!ignoredRules.includes("sentence-long-yellow") || !ignoredRules.includes("sentence-long-red")) {
        coverage.push("sentence observations");
      }
    }
    if ($("passCoverage")) {
      $("passCoverage").textContent =
        (coverage.length ? "Checks enabled: " + coverage.join(", ") + "." : "No automated checks enabled in this pass.") +
        (reviewer === "proofread" ? " " + $("proofreadingStatus").textContent : "") +
        (!english && reviewer !== "structure" ? " English heuristic checks are paused for this text." : "") +
        " Article exclusions apply.";
    }

    function isKept(i) {
      return !editorialProblem(state) && ((state.editorial || {}).keeps || []).some(function (k) {
        var a = k.anchor;
        return (
          k.ruleId === i.ruleId &&
          !a.detached &&
          a.from === sourceOffset(i.from) &&
          a.to === sourceOffset(i.to) &&
          displayText(a.exactText) === i.exactText
        );
      });
    }
    var dismissed = state.dismissedNotes || [];
    var remaining = candidates.filter(function (i) {
      return !i.prompt && !(isKept(i) || (!Engine.edEnsure && (dismissed.includes(noteKey(i)) || dismissed.includes(i._legacyDismissalKey))));
    });
    var prompts = candidates.filter(function (i) {
      return i.prompt && !(isKept(i) || (!Engine.edEnsure && (dismissed.includes(noteKey(i)) || dismissed.includes(i._legacyDismissalKey))));
    });
    r._remaining = remaining;
    r._prompts = prompts;
    r._dismissed = candidates.filter(function (i) {
      return isKept(i) || (!Engine.edEnsure && (dismissed.includes(noteKey(i)) || dismissed.includes(i._legacyDismissalKey)));
    });
    var group = $("findingGroup").value || "remaining";
    r._uiList = group === "prompts" ? prompts : group === "dismissed" ? r._dismissed : remaining;
    var unfilteredCount = r._uiList.length;
    renderCategoryPills(r, r._uiList);
    if (activeCatFilter !== "all") {
      r._uiList = r._uiList.filter(function (i) { return i.category === activeCatFilter; });
    }
    r._uiFull = r._uiList;
    var list = r._uiList;
    var position = activeNote ? activeNote.from : editor.selectionStart || 0;
    var same = activeNote && list
      .map(function (i, n) { return { i: i, n: n }; })
      .filter(function (v) { return v.i.ruleId === activeNote.ruleId && v.i.exactText === activeNote.exactText; })
      .sort(function (a, b) { return Math.abs(a.i.from - position) - Math.abs(b.i.from - position); })[0];
    selectedIssue = same ? same.n : list.findIndex(function (i) { return i.to >= position; });
    if (selectedIssue < 0 && list.length) selectedIssue = 0;
    activeNote = list[selectedIssue] || null;
    issueCount.textContent = "(" + remaining.length + ")";
    $("issuePosition").textContent = list.length ? (selectedIssue + 1) + " / " + list.length : "";
    $("prevIssue").disabled = $("nextIssue").disabled = !list.length;
    issuesEl.textContent = "";
    issuesEl.setAttribute("aria-busy", "false");
    if (!activeNote) {
      var empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent =
        activeCatFilter !== "all" && unfilteredCount
          ? "No notes in this category. Change the filter in Options."
          : group === "dismissed"
          ? "No dismissed notes."
          : group === "prompts"
          ? "No self-review prompts for this article."
          : r._dismissed.filter(function (i) { return !i.prompt; }).length
          ? "No remaining findings. Your dismissed notes are kept separately."
          : "No findings from the checks listed in this pass. This does not assess meaning or publication readiness.";
      issuesEl.appendChild(empty);
      if (prompts.length && group === "remaining") {
        var promptButton = document.createElement("button");
        promptButton.type = "button";
        promptButton.textContent = "Self-review prompts (" + prompts.length + ")";
        promptButton.addEventListener("click", function () {
          $("findingGroup").value = "prompts";
          activeNote = null;
          renderIssues(r);
          renderBackdrop(editor.value, r);
        });
        issuesEl.appendChild(promptButton);
      }
    } else {
      var issue = activeNote;
      var category = document.createElement("div");
      category.className = "note-category";
      category.textContent = issue.prompt ? "Self-review prompt" : (CAT_LABEL[issue.category] || "Structure");
      var excerpt = document.createElement("p");
      excerpt.className = "note-excerpt";
      excerpt.textContent = truncate(issue.exactText || "", 180);
      var explanation = document.createElement("p");
      explanation.className = "note-explanation";
      explanation.textContent = issue.explanation;
      issuesEl.appendChild(category);
      issuesEl.appendChild(excerpt);
      issuesEl.appendChild(explanation);
      var actions = document.createElement("div");
      actions.className = "note-actions";
      if (issue.breakOptions && issue.breakOptions.length && group !== "dismissed") {
        var breakLabel = document.createElement("label");
        breakLabel.textContent = "Choose a break ";
        var breakChoice = document.createElement("select");
        breakChoice.id = "paragraphBreakChoice";
        var none = document.createElement("option");
        none.value = "";
        none.textContent = "Leave paragraph intact";
        breakChoice.appendChild(none);
        issue.breakOptions.forEach(function (option, index) {
          var item = document.createElement("option");
          item.value = String(index);
          item.textContent = "After: " + issue.exactText.slice(Math.max(0, option.at - 70), option.at).trim();
          breakChoice.appendChild(item);
        });
        breakChoice.value = issue._breakChoice === undefined ? "" : String(issue._breakChoice);
        breakChoice.addEventListener("change", function () {
          if (lastAnalysis !== r || r.textRevision !== currentRev) return;
          if (breakChoice.value === "") {
            delete issue.fix;
            delete issue._breakChoice;
          } else {
            issue._breakChoice = Number(breakChoice.value);
            issue.fix = {
              replacement: issue.breakOptions[issue._breakChoice].replacement,
              kind: "structural",
              confidence: "heuristic"
            };
          }
          renderIssues(r);
          $("paragraphBreakChoice").focus();
        });
        breakLabel.appendChild(breakChoice);
        issuesEl.appendChild(breakLabel);
      }
      var context = document.createElement("details");
      var contextTitle = document.createElement("summary");
      var contextText = document.createElement("pre");
      contextText.tabIndex = 0;
      contextTitle.textContent = "Surrounding context";
      contextText.textContent = editor.value.slice(
        Math.max(0, editor.value.lastIndexOf("\n\n", Math.max(0, issue.from - 1))),
        Math.min(editor.value.length, issue.to + 600)
      );
      context.appendChild(contextTitle);
      context.appendChild(contextText);
      issuesEl.appendChild(context);
      if (!editorialProblem(state)) {
        ((state.editorial || {}).preserves || []).forEach(function (p) {
          if (!p.anchor.detached && p.anchor.from < sourceOffset(issue.to) && p.anchor.to > sourceOffset(issue.from)) {
            var preserved = document.createElement("p");
            preserved.className = "preserve-overlap";
            preserved.textContent = "Preserve this: " + p.anchor.exactText + (p.reason ? " — " + p.reason : "");
            issuesEl.appendChild(preserved);
          }
        });
      }
      var correction = Engine.correctionForIssue(editor.value, issue);
      if (correction && group !== "dismissed") {
        var preview = document.createElement("div");
        preview.className = "correction-preview";
        var beforeLabel = document.createElement("p");
        beforeLabel.className = "muted";
        beforeLabel.textContent = "Original";
        var before = document.createElement("pre");
        before.tabIndex = 0;
        before.textContent = correction.expectedText;
        var afterLabel = document.createElement("p");
        afterLabel.className = "muted";
        afterLabel.textContent = "Proposed";
        var after = document.createElement("pre");
        after.tabIndex = 0;
        after.textContent = correction.replacement || "(Remove this text)";
        preview.appendChild(beforeLabel);
        preview.appendChild(before);
        preview.appendChild(afterLabel);
        preview.appendChild(after);
        issuesEl.appendChild(preview);
        if (issue.fix.replacements && issue.fix.replacements.length > 1) {
          var choiceLabel = document.createElement("label");
          choiceLabel.className = "correction-choice";
          choiceLabel.textContent = "Suggestion ";
          var choice = document.createElement("select");
          choice.id = "correctionChoice";
          issue.fix.replacements.forEach(function (replacement) {
            var option = document.createElement("option");
            option.value = replacement;
            option.textContent = replacement || "Remove this text";
            choice.appendChild(option);
          });
          choice.value = issue.fix.replacement;
          choice.addEventListener("change", function () {
            if (lastAnalysis !== r || r.textRevision !== currentRev) return;
            issue.fix.replacement = choice.value;
            renderIssues(r);
            $("correctionChoice").focus();
          });
          choiceLabel.appendChild(choice);
          issuesEl.appendChild(choiceLabel);
        }
        var apply = document.createElement("button");
        apply.id = "applyNote";
        apply.type = "button";
        apply.textContent = "Apply change";
        apply.addEventListener("click", function () {
          if (lastAnalysis === r) applyFix(issue, r.textRevision);
        });
        actions.appendChild(apply);
      }
      var show = document.createElement("button");
      show.type = "button";
      show.textContent = "Show passage";
      show.addEventListener("click", function () { selectIssue(selectedIssue); });
      actions.appendChild(show);
      if (issue.category === "spelling" && /^[\p{L}]+(?:['’][\p{L}]+)*$/u.test(issue.exactText)) {
        var keepWord = document.createElement("button");
        keepWord.type = "button";
        keepWord.textContent = "Allow word throughout article";
        keepWord.addEventListener("click", function () {
          if (lastAnalysis !== r || r.textRevision !== currentRev || transitioning || closePending) return;
          if ((state.personalWords || []).length >= 300 && !state.personalWords.includes(issue.exactText)) {
            copyNote.textContent = "Your article already has 300 voice words. Edit the list in Settings → Review before adding another.";
            return;
          }
          state.personalWords = Array.from(new Set((state.personalWords || []).concat(issue.exactText)));
          $("personalWords").value = state.personalWords.join(", ");
          dirty = true;
          scheduleSave();
          runAnalysis();
          issuesEl.focus();
        });
        actions.appendChild(keepWord);
      }
      if (editorialDesk && group !== "dismissed" && issue.to > issue.from) {
        var alternativeButton = document.createElement("button");
        alternativeButton.type = "button";
        alternativeButton.textContent = "Write an alternative";
        alternativeButton.addEventListener("click", function () {
          if (lastAnalysis !== r || r.textRevision !== currentRev || composing) return;
          editor.setSelectionRange(issue.from, issue.to);
          deskSelection = deskPosition();
          editorialDesk.open("alternative");
        });
        actions.appendChild(alternativeButton);
      }
      var dismiss = document.createElement("button");
      dismiss.id = "dismissNote";
      dismiss.type = "button";
      dismiss.textContent = group === "dismissed" ? "Review again" : "Keep this";
      dismiss.addEventListener("click", function () {
        if (lastAnalysis !== r || r.textRevision !== currentRev || transitioning || closePending || editorialProblem(state)) return;
        if (Engine.edEnsure) {
          var kept = Engine.edEnsure(state);
          if (group === "dismissed") {
            kept.keeps = kept.keeps.filter(function (k) {
              return !(
                k.ruleId === issue.ruleId &&
                !k.anchor.detached &&
                k.anchor.from === sourceOffset(issue.from) &&
                k.anchor.to === sourceOffset(issue.to) &&
                displayText(k.anchor.exactText) === issue.exactText
              );
            });
          } else if (issue.to > issue.from) {
            kept.keeps.push(newRecord({
              ruleId: issue.ruleId,
              anchor: Engine.edAnchor(state.body, sourceOffset(issue.from), sourceOffset(issue.to))
            }));
          }
        }
        var key = noteKey(issue);
        var legacy = issue._legacyDismissalKey;
        var hadLegacy = (state.dismissedNotes || []).includes(legacy);
        state.dismissedNotes = (state.dismissedNotes || []).filter(function (k) {
          return k !== key && !(group === "dismissed" && k === legacy);
        });
        if (group === "dismissed" && hadLegacy) {
          candidates.filter(function (i) { return i !== issue && i._legacyDismissalKey === legacy; }).forEach(function (i) {
            if (!state.dismissedNotes.includes(noteKey(i))) state.dismissedNotes.push(noteKey(i));
          });
        }
        if (group !== "dismissed" && (!Engine.edEnsure || issue.to === issue.from)) {
          state.dismissedNotes.push(key);
        }
        dirty = true;
        activeNote = { from: issue.from, ruleId: "", exactText: "" };
        scheduleSave();
        renderIssues(r);
        renderBackdrop(editor.value, r);
        issuesEl.focus();
        srStatus.textContent = group === "dismissed" ? "Finding restored for review." : "Passage kept by your choice.";
      });
      actions.appendChild(dismiss);
      if (group !== "dismissed" && !issue.prompt && issue.ruleId) {
        var ignoreRuleBtn = document.createElement("button");
        ignoreRuleBtn.id = "ignoreRuleNote";
        ignoreRuleBtn.type = "button";
        ignoreRuleBtn.textContent = "Ignore rule in article";
        ignoreRuleBtn.addEventListener("click", function () {
          if (lastAnalysis !== r || r.textRevision !== currentRev || transitioning || closePending || composing || editorialProblem(state)) return;
          if (!(state.ignoredRuleIds || []).includes(issue.ruleId)) {
            state.ignoredRuleIds = (state.ignoredRuleIds || []).concat(issue.ruleId);
          }
          editorialChanged();
          renderIgnoredRules();
          activeNote = { from: issue.from, ruleId: "", exactText: "" };
          runAnalysis();
          issuesEl.focus();
          var label = ruleLabel(issue.ruleId);
          copyNote.textContent = "Ignored rule “" + label + "” for this article. Restore it in Options or Settings → Review.";
          srStatus.textContent = "Ignored rule " + label + " for this article.";
        });
        actions.appendChild(ignoreRuleBtn);
      }
      issuesEl.appendChild(actions);
    }
    if (!$("findingsView").hidden) renderFindings();
    if (hadReviewFocus) {
      var target = $(focused.id);
      if (target && target.id !== "issues" && !target.disabled) target.focus();
      else issuesEl.focus();
    }
  }
  function renderFindings() {
    if (analysisFailureRev === currentRev) return;
    var box = $("findingsList");
    box.textContent = "";
    var list = currentNotes();
    list.slice(0, findingsLimit).forEach(function (issue, index) {
      var li = document.createElement("li"), b = document.createElement("button");
      b.type = "button";
      b.id = "finding-" + index;
      b.textContent = (issue.prompt ? "Prompt: " : "") + truncate(issue.exactText || issue.explanation, 100);
      b.setAttribute("aria-current", index === selectedIssue ? "true" : "false");
      b.addEventListener("click", function () { closeFindings(); selectIssue(index); });
      li.appendChild(b);
      var cat = document.createElement("span");
      cat.className = "finding-cat";
      cat.textContent = issue.prompt ? "Prompt" : (CAT_LABEL[issue.category] || "Structure");
      li.appendChild(cat);
      box.appendChild(li);
    });
    $("loadMoreNotes").hidden = list.length <= findingsLimit;
    if (!list.length) box.textContent = "No notes in this group.";
  }
  function closeFindings() {
    $("findingsView").hidden = true;
    issuesEl.hidden = false;
  }

  function truncate(s, n) {
    s = String(s).replace(/\s+/g, " ");
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }

  function selectIssue(idx) {
    closePreview();
    var list = currentNotes();
    if (!list[idx]) return;
    activeNote = list[idx];
    selectedIssue = idx;
    renderIssues(lastAnalysis);
    renderBackdrop(editor.value, lastAnalysis);
    editor.focus();
    editor.setSelectionRange(activeNote.from, activeNote.to);
    scrollToOffset(activeNote.from);
    rememberWorkspace();
  }

  var offsetMirror = null, offsetMarker = null;
  function offsetY(off) {
    if (!offsetMirror) {
      offsetMirror = document.createElement("div");
      offsetMarker = document.createElement("span");
      offsetMirror.style.position = "absolute";
      offsetMirror.style.visibility = "hidden";
      offsetMirror.style.height = "auto";
      offsetMirror.style.left = "-10000px";
      offsetMirror.style.top = "0";
      offsetMirror.setAttribute("aria-hidden", "true");
    }
    var cs = getComputedStyle(editor);
    [
      "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight",
      "letterSpacing", "tabSize", "whiteSpace", "overflowWrap", "wordBreak",
      "padding", "border", "boxSizing"
    ].forEach(function (k) {
      offsetMirror.style[k] = cs[k];
    });
    offsetMirror.style.width = editor.clientWidth + "px";
    offsetMirror.textContent = "";
    offsetMirror.appendChild(document.createTextNode(editor.value.slice(0, off)));
    offsetMarker.textContent = "\u200b";
    offsetMirror.appendChild(offsetMarker);
    offsetMirror.appendChild(document.createTextNode(editor.value.slice(off)));
    document.body.appendChild(offsetMirror);
    var y = offsetMarker.getBoundingClientRect().top - offsetMirror.getBoundingClientRect().top;
    offsetMirror.remove();
    offsetMirror.textContent = "";
    return y;
  }

  function scrollToOffset(off) {
    try {
      var y = offsetY(off);
      editor.scrollTop = Math.max(0, Math.min(editor.scrollHeight - editor.clientHeight, y - editor.clientHeight * 0.35));
      syncScroll();
      function reveal() {
        var top = document.querySelector(".masthead").getBoundingClientRect().bottom + 16;
        var bottom = window.innerHeight - 20;
        var inspector = $("reviewInspector");
        if (!inspector.hidden && window.innerWidth < 1360 && !previewOpen) {
          bottom = Math.min(bottom, inspector.getBoundingClientRect().top - 20);
        }
        var line = parseFloat(getComputedStyle(editor).lineHeight) || 28;
        var point = editor.getBoundingClientRect().top + y - editor.scrollTop;
        var end = point + line;
        var mark = document.querySelector(".active-mark");
        if (mark && activeNote && activeNote.from === off) {
          var rect = mark.getClientRects()[0];
          if (rect) {
            point = rect.top;
            end = rect.bottom;
          }
        }
        if (point < top || end > bottom) {
          window.scrollBy(0, point - (top + Math.max(32, bottom - top) * 0.4));
        }
      }
      reveal();
      if (window.requestAnimationFrame) window.requestAnimationFrame(reveal);
    } catch (e) { /* Geometry is unavailable in non-layout test environments. */ }
  }
  function stepIssue(dir) {
    if(prefs.review!=="review" || previewOpen) setReview("review");
    var list=currentNotes();if(!list.length) return;
    var n=(selectedIssue+dir+list.length)%list.length;closeFindings();selectIssue(n);issuesEl.focus();
  }

  // Both reviewers use the same guarded edit, through the native undo manager.
  function applyFix(issue, revision) {
    if (transitioning || closePending || composing || editorialProblem(state)) return false;
    var correction = Engine.correctionForIssue(editor.value, issue);
    if (revision !== currentRev || !correction) {
      copyNote.textContent = "Text changed — change not applied. Review the passage again.";
      return false;
    }
    var selection = {from: editor.selectionStart, to: editor.selectionEnd, scroll: editor.scrollTop};
    editor.focus(); editor.setSelectionRange(correction.from, correction.to);
    var ok = false;
    try { ok = document.execCommand(correction.replacement ? "insertText" : "delete", false, correction.replacement); } catch (e) {}
    if (!ok) {
      // setRangeText/value assignments do not reliably participate in native
      // Undo. Retain the writing instead of promising an undoable replacement.
      editor.setSelectionRange(selection.from, selection.to); editor.scrollTop = selection.scroll;
      copyNote.textContent = "This editor could not apply an undoable change. You can edit the passage manually.";
      return false;
    }
    // Native editing normally emits input synchronously; avoid processing twice.
    if (revision === currentRev) onTextInput();
    copyNote.textContent = "Applied. Undo with " + (navigator.platform.indexOf("Mac") !== -1 ? "Cmd+Z" : "Ctrl+Z") + " if the meaning changed.";
    return true;
  }

  function highlightNote(idx) { var list=currentNotes();if(!list[idx]) return;activeNote=list[idx];renderIssues(lastAnalysis);renderBackdrop(editor.value,lastAnalysis); }

  function announceStatus() {
    if (!lastAnalysis || prefs.review!=="review" || previewOpen) return;
    var m = lastAnalysis.metrics;
    var g = m.grade ? (m.grade.label === "College+" ? "College plus" : "grade " + m.grade.label) : "no steady grade yet";
    var n = (lastAnalysis._uiList || []).length;
    srStatus.textContent = g + ", " + n + " issues, " + m.eligibleWords + " prose words.";
  }

  // ---------- find in document ----------
  // Plain case-insensitive substring search (no regex — predictable).
  // Native menu (Tauri) reaches this via the "blunted-find" window event.
  var findQuery = "", findMatches = [], findIdx = -1;
  var FIND_CAP = 1000;

  function recomputeFind() {
    findMatches = [];
    var q = findQuery;
    if (!q) { renderFindCount(); return; }
    var lower = editor.value.toLowerCase(), needle = q.toLowerCase();
    var pos = 0;
    while (findMatches.length < FIND_CAP) {
      var at = lower.indexOf(needle, pos);
      if (at === -1) break;
      findMatches.push(at);
      pos = at + Math.max(1, needle.length);
    }
    if (findIdx >= findMatches.length) findIdx = findMatches.length ? 0 : -1;
    renderFindCount();
  }

  function renderFindCount() {
    var el = $("findCount");
    if (!findQuery) { el.textContent = ""; return; }
    if (!findMatches.length) { el.textContent = "No matches"; return; }
    el.textContent = (findIdx + 1) + " of " + findMatches.length + (findMatches.length >= FIND_CAP ? "+" : "");
  }

  function showFindMatch(n, focusEditor) {
    if (!findMatches.length) return;
    findIdx = ((n % findMatches.length) + findMatches.length) % findMatches.length;
    var at = findMatches[findIdx];
    if (focusEditor && !previewOpen) editor.focus();
    try { editor.setSelectionRange(at, at + findQuery.length); } catch (e) {}
    if(previewOpen) scrollReadingTo(at); else scrollToOffset(at);
    renderFindCount();
  }

  function updateFindFromInput() {
    findQuery = $("findInput").value.replace(/[\r\n]+/g, "");
    if ($("findInput").value !== findQuery) $("findInput").value = findQuery;
    findIdx = -1;
    recomputeFind();
    if (findMatches.length) {
      // land on the match at/after the caret (caret is untouched while
      // typing in the find box, so this target is stable per keystroke)
      var caret = 0;
      try { caret = editor.selectionEnd || 0; } catch (e) {}
      var n = 0;
      while (n < findMatches.length && findMatches[n] < caret) n++;
      if (n >= findMatches.length) n = 0;
      showFindMatch(n, false);
    }
  }

  function openFind() {
    $("findBar").hidden = false;
    var inp = $("findInput");
    try {
      var s = editor.selectionStart || 0, e = editor.selectionEnd || 0;
      var sel = (s !== e) ? editor.value.slice(s, e) : "";
      if (sel && sel.length <= 80 && sel.indexOf("\n") === -1) inp.value = sel;
    } catch (err) {}
    inp.focus();
    try { inp.select(); } catch (err2) {}
    updateFindFromInput();
  }

  function closeFind() {
    $("findBar").hidden = true;
    findQuery = ""; findMatches = []; findIdx = -1;
    $("findCount").textContent = "";
    if(previewOpen) $("readingPreview").focus(); else editor.focus();
  }

  var findDeb = null;
  $("findInput").addEventListener("input", function () {
    clearTimeout(findDeb);
    findDeb = setTimeout(updateFindFromInput, 120);
  });
  $("findInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!findMatches.length) updateFindFromInput();
      else showFindMatch(findIdx + (e.shiftKey ? -1 : 1), false);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      closeFind();
    }
  });
  $("findNext").addEventListener("click", function () {
    if (!findMatches.length) updateFindFromInput();
    else showFindMatch(findIdx + 1, true);
  });
  $("findPrev").addEventListener("click", function () {
    if (!findMatches.length) updateFindFromInput();
    else showFindMatch(findIdx - 1, true);
  });
  $("findClose").addEventListener("click", closeFind);
  window.addEventListener("blunted-find", openFind);

  // ---------- input / scroll sync ----------
  function syncScroll() {
    try {
      backdrop.scrollTop = editor.scrollTop;
      backdrop.scrollLeft = editor.scrollLeft;
    } catch (e) {}
  }

  function invalidateAnalysis() {
    currentRev += 1; // invalidate in-flight worker results immediately, before debounce
    lastAnalysis = null;
    issuesEl.setAttribute("aria-busy", "true");
    var apply=$("applyNote"); if(apply) apply.disabled=true;
    var choice=$("correctionChoice"); if(choice) choice.disabled=true;
    var boundary=$("paragraphBreakChoice");if(boundary)boundary.disabled=true;
    $("proofreadingStatus").textContent = prefs.spelling || prefs.grammar ? "Review will update after this edit." : "Spelling and grammar checks are off.";
    $("articleOutline").setAttribute("aria-busy", "true");
  }
  function displayText(body) {
    return Engine.tsDisplay ? Engine.tsDisplay(body) : body;
  }
  function sourceOffset(offset) {
    return Engine.tsSourceOffset ? Engine.tsSourceOffset(state.body, offset) : offset;
  }
  function displayOffset(offset) {
    return Engine.tsDisplayOffset ? Engine.tsDisplayOffset(state.body, offset) : offset;
  }
  function pushCanonicalUndo(entry) {
    canonicalUndo.push(entry);
    while (canonicalUndo.length > MAX_CANONICAL_UNDO) {
      canonicalUndo.shift();
    }
    canonicalUndoIndex = canonicalUndo.length - 1;
  }
  function canonicalInput(event) {
    var old = state.body, next;
    if (
      pendingCanonicalEdit &&
      pendingCanonicalEdit.before === old &&
      displayText(pendingCanonicalEdit.after) === editor.value
    ) {
      next = pendingCanonicalEdit.after;
      pendingCanonicalEdit = null;
      canonicalUndo = canonicalUndoIndex < 0 ? [old] : canonicalUndo.slice(0, canonicalUndoIndex + 1);
      pushCanonicalUndo(next);
      return next;
    }
    if (canonicalUndoIndex < 0) {
      canonicalUndo = [old];
      canonicalUndoIndex = 0;
    }
    var direction = event && event.inputType === "historyUndo" ? -1 : event && event.inputType === "historyRedo" ? 1 : 0;
    if (direction) {
      for (var i = canonicalUndoIndex + direction; i >= 0 && i < canonicalUndo.length; i += direction) {
        if (displayText(canonicalUndo[i]) === editor.value) {
          next = canonicalUndo[i];
          canonicalUndoIndex = i;
          break;
        }
      }
    }
    if (next === undefined) {
      next = Engine.tsAcceptInput ? Engine.tsAcceptInput(old, editor.value) : editor.value;
      if (next !== old) {
        canonicalUndo = canonicalUndo.slice(0, canonicalUndoIndex + 1);
        pushCanonicalUndo(next);
      }
    }
    return next;
  }
  function onTextInput(event) {
    localDataCleared = false;
    invalidateAnalysis();
    backdrop.textContent = editor.value;
    var canonical=canonicalInput(event);
    if (Engine.edRemap && !editorialProblem(state)) Engine.edRemap(state, state.body, canonical);
    state.body = canonical;
    state.updatedAt = new Date().toISOString();
    dirty = true;
    setSaveState(prefs.privateSession ? "Private session — not saved" : "Editing…");
    updateSampleVisibility();
    if (!$("findBar").hidden) recomputeFind();
    scheduleAnalysis();
    scheduleSave();
  }

  // The sample loader is a first-run helper, not a feature: only offer it
  // while the document body is empty.
  function updateSampleVisibility() {
    $("btnSample").hidden = editor.value.length > 0;
  }

  editor.addEventListener("input", onTextInput);
  editor.addEventListener("scroll", syncScroll);
  editor.addEventListener("compositionstart", function () { composing = true; clearTimeout(debounceTimer); });
  editor.addEventListener("compositionend", function () { composing = false; scheduleAnalysis(); });
  ["select", "keyup", "mouseup", "blur"].forEach(function (type) {
    editor.addEventListener(type, updateWordCountDisplay);
  });
  // Click a highlight to jump to its note: the textarea sits above the
  // backdrop, so resolve the caret offset after click and mark the note
  // without moving the caret.
  editor.addEventListener("click", function () {
    setTimeout(function () {
      var list = lastAnalysis && lastAnalysis._uiList;
      if (!list || !list.length) return;
      var pos = 0;
      try { pos = editor.selectionStart; } catch (e) { return; }
      if (pos == null) return;
      // ignore clicks on empty space past end
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (it.from !== it.to && it.from <= pos && pos <= it.to) {
          // respect active filter already (list is filtered)
          highlightNote(i);
          return;
        }
      }
    }, 0);
  });
  if (window.ResizeObserver) {
    new ResizeObserver(syncScroll).observe(editor);
  }
  window.addEventListener("resize", syncScroll);

  // ---------- writing profiles ----------

  // ---------- rule toggles / settings ----------
  var RULE_LABELS = [
    ["passive", "Passive voice notes"], ["adverb", "Adverb (-ly) notes"],
    ["intensifier", "Intensifier notes"], ["wordiness", "Wordiness"],
    ["filler", "Filler openings"], ["simpler", "Simpler words"],
    ["repeated", "Repeated words"], ["todo", "Placeholder markers (TODO)"],
  ];

  function buildRuleToggles() {
    var box = $("ruleToggles");
    box.textContent = "";
    var cfg = activeProfileConfig();
    RULE_LABELS.forEach(function (pair) {
      var key = pair[0];
      if (!(key in cfg.rules)) return;
      var cur = cfg.rules[key];
      var lab = document.createElement("label");
      lab.className = "prow"; lab.appendChild(document.createTextNode(pair[1]));
      var cb = document.createElement("select"); cb.dataset.rule = key;
      [["off", "Off"], ["normal", "Normal"], ["strict", "Strict"]].forEach(function (x) { var op = document.createElement("option"); op.value=x[0]; op.textContent=x[1]; cb.appendChild(op); });
      cb.value = cur === false || cur === "off" ? "off" : cur === "strict" ? "strict" : "normal";
      cb.addEventListener("change", function () {
        var rules = Object.assign({}, activeProfileConfig().rules);
        rules[key] = cb.value === "off" ? false : cb.value;
        persistProfileField("rules", rules);
        updateCustomNote();
      });
      lab.appendChild(cb);
      box.appendChild(lab);
    });
    // hedge tri-state
    var hlab = document.createElement("label");
    hlab.appendChild(document.createTextNode("Hedges"));
    var hsel = document.createElement("select");
    [["off", "Off"], ["note", "Normal"], ["strict", "Strict"]].forEach(function (o) {
      var op = document.createElement("option");
      op.value = o[0];
      op.textContent = o[1];
      hsel.appendChild(op);
    });
    var hcur = cfg.rules.hedge;
    hsel.value = hcur === "off" ? "off" : hcur === "strict" ? "strict" : "note";
    hsel.setAttribute("aria-label", "Hedge handling");
    hsel.addEventListener("change", function () {
      var rules = Object.assign({}, activeProfileConfig().rules);
      rules.hedge = hsel.value;
      persistProfileField("rules", rules);
      updateCustomNote();
    });
    hlab.appendChild(hsel);
    box.appendChild(hlab);
  }

  function updateCustomNote() {
    var n = Object.keys((prefs.profiles && prefs.profiles[prefs.activeProfile]) || {}).length;
    $("customNote").textContent = n ? "Customized (" + n + " override" + (n > 1 ? "s" : "") + ")." : "";
  }

  function parseWordList(raw, limit) {
    var parts = String(raw || "").split(",");
    var out = [], seen = new Set(), truncated = false;
    for (var i = 0; i < parts.length; i++) {
      var word = parts[i].trim();
      if (!word) continue;
      var key = word.toLowerCase();
      if (seen.has(key)) continue;
      if (out.length >= limit) { truncated = true; break; }
      seen.add(key);
      out.push(word);
    }
    return { words: out, truncated: truncated };
  }

  [["ignoredTerms", "ignored terms"], ["personalWords", "voice words"]].forEach(function (pair) {
    var field = pair[0], label = pair[1], el = $(field);
    if (!el) return;
    function applyVocabulary(normalize) {
      if (transitioning || closePending || composing || editorialProblem(state)) return;
      var parsed = parseWordList(el.value, 300);
      state[field] = parsed.words;
      if (normalize) {
        el.value = parsed.words.join(", ");
        if (parsed.truncated) preferenceStatus("Kept the first 300 " + label + " for this article.");
      }
      editorialChanged();
      if (normalize) runAnalysis();
      else scheduleAnalysis();
    }
    el.addEventListener("input", function () { applyVocabulary(false); });
    el.addEventListener("change", function () { applyVocabulary(true); });
  });

  // merged Download menu: close the popover after picking a format
  ["btnDownload", "btnDownloadTxt"].forEach(function (id) {
    var b = $(id);
    if (b) b.addEventListener("click", function () {
      var m = $("dlMenu");
      if (m && m.open) { try { m.removeAttribute("open"); } catch (e) {} }
    });
  });
  $("profileSel").addEventListener("change", function (e) {
    prefs.activeProfile = e.target.value === "essay" ? "essay" : "clear";
    state.modeId = prefs.activeProfile;
    captureReviewSettings();
    renderProfileControls();
    updateCustomNote();
    runAnalysis();
  });
  Object.keys(PROFILE_RANGES).forEach(function (key) {
    $(key).addEventListener("change", function (e) {
      var val = Number(e.target.value);
      var range = PROFILE_RANGES[key];
      var lo = range[0], hi = range[1];
      var current = activeProfileConfig();
      var invalidPair =
        (key === "yellowWords" && val > current.redWords) ||
        (key === "redWords" && val < current.yellowWords) ||
        (key === "yellowGrade" && val > current.redGrade) ||
        (key === "redGrade" && val < current.yellowGrade);
      if (!Number.isFinite(val) || val < lo || val > hi || invalidPair) {
        renderProfileControls();
        preferenceStatus(
          invalidPair
            ? "Thresholds must stay in order (long ≤ very long; high ≤ very high)."
            : "Enter a value between " + lo + " and " + hi + ".",
          true
        );
        return;
      }
      persistProfileField(key, val);
      renderProfileControls();
    });
  });
  $("btnResetMode").addEventListener("click", function () {
    if (prefs.profiles) delete prefs.profiles[prefs.activeProfile];
    captureReviewSettings();
    renderProfileControls(); runAnalysis();
  });
  $("btnLearnSample").addEventListener("click", function () {
    var text = $("learnSample").value.trim();
    var words = (text.toLowerCase().match(/[a-z]{4,}/g) || []).filter(function (w) { return !/^(that|this|with|from|have|were|your|about|there|their|which|would|could|should|these|those|will|into|when|what|they|them|then|than|been|also|very|just|some|more|most|such|each|over|under|after|before|because|while|where|very)$/.test(w); });
    var counts = {}; words.forEach(function (w) { counts[w] = (counts[w] || 0) + 1; });
    var candidates = Object.keys(counts).filter(function (w) { return counts[w] >= 2; }).sort(function (a,b) { return counts[b]-counts[a]; }).slice(0, 12);
    var sampleWordCount = (text.match(/[a-z]+/g) || []).length;
    var sentenceCount = text.split(/[.!?]+/).filter(Boolean).length;
    var avg = sampleWordCount && sentenceCount ? Math.round(sampleWordCount / sentenceCount) : null;
    var box = $("learnSuggestions"); box.textContent = "";
    if (!text || (!candidates.length && !avg)) { box.textContent = "Add a longer sample to get useful suggestions."; return; }
    var head = document.createElement("p"); head.textContent = "Review these local suggestions before applying:"; box.appendChild(head);
    var wlabel = document.createElement("label"); var wcheck = document.createElement("input"); wcheck.type="checkbox"; wcheck.checked=true;
    wlabel.appendChild(wcheck); wlabel.appendChild(document.createTextNode(" Add repeated sample words to My voice words: " + candidates.join(", "))); box.appendChild(wlabel);
    var avgLabel = document.createElement("label"); var acheck = document.createElement("input"); acheck.type="checkbox"; acheck.checked=false;
    avgLabel.appendChild(acheck); avgLabel.appendChild(document.createTextNode(" Set yellow sentence threshold near sample average (" + avg + " words)")); box.appendChild(avgLabel);
    var accept = document.createElement("button"); accept.type="button"; accept.textContent="Apply selected suggestions"; box.appendChild(accept);
    accept.addEventListener("click", function () {
      var persisted = false;
      if (wcheck.checked) {
        state.personalWords = Array.from(new Set((state.personalWords || []).concat(candidates))).slice(0, 300);
        editorialChanged();
      }
      if (acheck.checked && avg) {
        persistProfileField("yellowWords", Math.min(activeProfileConfig().redWords, Math.max(10, Math.min(100, avg))));
        persisted = true;
      }
      $("personalWords").value = state.personalWords.join(", ");
      box.textContent = "Selected sample suggestions applied.";
      if (!persisted && wcheck.checked) runAnalysis();
    });
  });

  $("fontSize").addEventListener("input", function (e) {
    prefs.fontSize = parseInt(e.target.value, 10) || 16;
    applyPrefs(); schedulePrefs();
  });
  $("fontFamily").addEventListener("change", function (e) {
    prefs.fontFamily = e.target.value || "serif";
    applyPrefs(); schedulePrefs();
  });
  $("lineHeight").addEventListener("change", function (e) {
    var lh = parseFloat(e.target.value);
    if (lh >= 1.2 && lh <= 2.5) { prefs.lineHeight = lh; applyPrefs(); schedulePrefs(); }
    else e.target.value = String(prefs.lineHeight || 1.8);
  });
  $("optHeader").addEventListener("change", function (e) {
    prefs.exportHeadline = e.target.checked; if (previewOpen) renderReading($("readingPreview")); schedulePrefs();
  });
  $("wpm").addEventListener("change", function (e) {
    var v = parseInt(e.target.value, 10);
    if (v >= 100 && v <= 400) { prefs.wpm = v; runAnalysis(); schedulePrefs(); }
    else e.target.value = prefs.wpm;
  });
  $("optQuotes").addEventListener("change", function (e) {
    prefs.includeQuotes = e.target.checked; captureReviewSettings(); runAnalysis(); schedulePrefs();
  });
  $("optPrivate").addEventListener("change", async function (e) {
    var next=e.target.checked;
    if(transitioning||closePending){e.target.checked=prefs.privateSession;return;}
    transitioning=true;setWorkspaceBusy(true);clearTimeout(saveTimer);clearTimeout(prefsTimer);clearTimeout(workspaceTimer);
    try{
      // Finish previously authorized normal writes before private editing begins.
      await saveQueue; persistenceEpoch++; prefs.privateSession=next;
      setSaveState(next ? "Private session — not saved" : "Private session ended — saving enabled according to Autosave");
      if(!next){if(dirty)scheduleSave();schedulePrefs();}else preferenceStatus("Private session: changes are temporary and are not saved.");
    }finally{transitioning=false;setWorkspaceBusy(false);}
  });
  $("optAutoSave").addEventListener("change", function (e) {
    prefs.autosave = e.target.checked;
    if (!prefs.autosave) setSaveState("Autosave off");
    else if (dirty) scheduleSave();
    schedulePrefs();
  });
  $("themeSel").addEventListener("change", function (e) {
    prefs.theme = e.target.value; applyPrefs(); schedulePrefs();
  });
  ["spelling", "grammar"].forEach(function (key) {
    $("opt" + key.charAt(0).toUpperCase() + key.slice(1)).addEventListener("change", function (e) {
      prefs[key] = e.target.checked; captureReviewSettings(); runAnalysis(); schedulePrefs();
    });
  });
  $("proofreadingDialect").addEventListener("change", function (e) {
    if (["american", "british", "australian", "canadian", "indian"].indexOf(e.target.value) < 0) return;
    prefs.proofreadingDialect = e.target.value; captureReviewSettings(); runAnalysis(); schedulePrefs();
  });

  function applyPrefs() {
    $("optSpelling").checked = prefs.spelling; $("optGrammar").checked = prefs.grammar;
    $("proofreadingDialect").value = prefs.proofreadingDialect;
    document.body.dataset.theme = prefs.theme;
    document.body.dataset.font = prefs.fontFamily || "serif";
    document.documentElement.style.setProperty("--ed-font", prefs.fontSize + "px");
    document.documentElement.style.setProperty("--ed-lh", String(prefs.lineHeight || 1.8));
    $("fontVal").textContent = prefs.fontSize + "px";
    $("fontSize").value = prefs.fontSize;
    $("fontFamily").value = prefs.fontFamily || "serif";
    $("lineHeight").value = String(prefs.lineHeight || 1.8);
    $("wpm").value = prefs.wpm;
    $("optQuotes").checked = !!prefs.includeQuotes;
    $("optHeader").checked = prefs.exportHeadline !== false;
    $("optPrivate").checked = !!prefs.privateSession;
    $("optAutoSave").checked = prefs.autosave !== false;
    $("themeSel").value = prefs.theme;
    syncScroll();
  }

  // Write / Review
  function setReview(v, remember) {
    closePreview();prefs.review=v;document.body.dataset.review=v;
    $("viewWrite").setAttribute("aria-pressed",v==="write" ? "true":"false");$("viewReview").setAttribute("aria-pressed",v==="review" ? "true":"false");$("viewPreview").setAttribute("aria-pressed","false");
    $("reviewInspector").hidden=v!=="review";
    if(v!=="review")srStatus.textContent="";
    if(v==="review" && lastAnalysis){ renderIssues(lastAnalysis);renderBackdrop(editor.value,lastAnalysis); }
    renderBackdrop(editor.value,lastAnalysis); if(remember!==false)rememberWorkspace(); schedulePrefs();
  }
  $("viewWrite").addEventListener("click", function () { rememberWorkspace(); setReview("write"); });
  $("viewReview").addEventListener("click", function () { rememberWorkspace(); setReview("review"); if(activeNote) scrollToOffset(activeNote.from); });

  // ---------- actions ----------
  function hasWorkingMaterial() {
    var e=state.editorial;
    return !!(dirty || state.title || state.body || editorialProblem(state) || e && (e.nextStep || e.alternative || ["notes","cuts","keeps","preserves","checkpoints"].some(function(k){return e[k]&&e[k].length;})));
  }
  function confirmReplace() {
    if (!hasWorkingMaterial()) return true;
    return window.confirm("Replace this portable working copy, including its private notes, cuts, checkpoints and alternatives? Choose Cancel and export the complete working copy first to keep it.");
  }

  $("btnNew").addEventListener("click", async function () {
    if (transitioning || closePending || composing) return;
    if (tauri() && tauri().library) { await newArticle(); return; }
    if (!confirmReplace()) return;
    state = freshDoc();
    loadDocIntoUI(); setReview("write"); runAnalysis(); dirty = true; store.save();
  });

  async function importArticleContent(name, content) {
    var text = String(content || "");
    var next = freshDoc();
    next.body = text;
    next.title = (name || "").replace(/\.(txt|md|markdown)$/i, "").slice(0, 120);
    if (tauri() && tauri().library) {
      if (transitioning || closePending) {
        copyNote.textContent = "Finish the current library operation before importing.";
        return;
      }
      transitioning = true;
      setWorkspaceBusy(true);
      try {
        if (!await leaveArticle() || !await saveLibraryArticle(next)) return;
        state = next;
        loadDocIntoUI();
        setReview("write");
        runAnalysis();
        setSaveState("Saved");
      } finally {
        transitioning = false;
        setWorkspaceBusy(false);
      }
    } else {
      state = next;
      loadDocIntoUI();
      dirty = true;
      setReview("write");
      runAnalysis();
      store.save();
    }
  }

  $("btnOpen").addEventListener("click", async function () {
    if (transitioning || closePending || composing) return;
    if (tauri() && tauri().openFile) {
      if (!(tauri() && tauri().library) && !confirmReplace()) return;
      var epoch = persistenceEpoch;
      try {
        var picked = await tauri().openFile();
        if (!picked || transitioning || closePending || epoch !== persistenceEpoch) return;
        await importArticleContent(picked.name, picked.content);
      } catch (e) {
        copyNote.textContent = "Could not read that article. Current writing was kept.";
      }
      return;
    }
    $("filePick").click();
  });

  $("filePick").addEventListener("change", function (e) {
    if (transitioning || closePending || composing) return;
    var epoch = persistenceEpoch;
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!(tauri() && tauri().library) && !confirmReplace()) {
      e.target.value = "";
      return;
    }
    var rd = new FileReader();
    rd.onload = async function () {
      if (transitioning || closePending || epoch !== persistenceEpoch) return;
      await importArticleContent(f.name, rd.result);
    };
    rd.onerror = function () {
      copyNote.textContent = "Could not read that article. Current writing was kept.";
    };
    rd.readAsText(f);
    e.target.value = "";
  });

  // paste: accept plain text only
  editor.addEventListener("paste", function (e) {
    if (!e.clipboardData) return;
    e.preventDefault();
    var t = e.clipboardData.getData("text/plain");
    if (t == null) return;
    var ok = false;
    try { ok = document.execCommand("insertText", false, t); } catch (err) { ok = false; }
    if (!ok && editor.setRangeText) {
      try {
        var s0 = editor.selectionStart || 0, e0 = editor.selectionEnd || 0;
        editor.setRangeText(t, s0, e0, "end");
        ok = true;
      } catch (err2) { ok = false; }
    }
    if (!ok) {
      var s = editor.selectionStart || 0, en = editor.selectionEnd || 0;
      editor.value = editor.value.slice(0, s) + t + editor.value.slice(en);
      try { editor.setSelectionRange(s + t.length, s + t.length); } catch (err3) {}
    }
    onTextInput();
  });

  $("btnCopy").addEventListener("click", function () { copyText(exportText(false), "Article"); });

  function copyText(text, what) {
    copyNote.textContent = "";
    var done = function () { copyNote.textContent = what + " copied."; };
    var manual = function () {
      try { editor.focus(); editor.select(); } catch (e) {}
      copyNote.textContent = "Copy needs permission — text selected. Press " + (navigator.platform.indexOf("Mac") !== -1 ? "Cmd+C" : "Ctrl+C") + " to copy.";
    };
    if (tauri() && tauri().copyText) {
      try { tauri().copyText(text).then(done, manual); return; } catch (e) { manual(); return; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, manual);
    } else manual();
  }

  $("btnDownload").addEventListener("click", function () {
    var name = downloadName();
    var built = buildMarkdown();
    var blob = new Blob([built], { type: "text/markdown;charset=utf-8" });
    if (tauri() && tauri().saveFile) {
      tauri().saveFile(name + ".md", built).then(
        function (ok) {
          if (ok === false) copyNote.textContent = "Save cancelled.";
          else copyNote.textContent = "Saved " + name + ".md.";
        },
        function () { fallbackDownload(blob, name, "md", true); });
      return;
    }
    fallbackDownload(blob, name, "md", true);
  });

  $("btnDownloadTxt").addEventListener("click", function () {
    var name = downloadName();
    var blob = new Blob([exportText(false)], { type: "text/plain;charset=utf-8" });
    if (tauri() && tauri().saveFile) {
      tauri().saveFile(name + ".txt", exportText(false)).then(
        function (ok) {
          if (ok === false) copyNote.textContent = "Save cancelled.";
          else copyNote.textContent = "Saved " + name + ".txt.";
        },
        function () { fallbackDownload(blob, name, "txt", false); });
      return;
    }
    fallbackDownload(blob, name, "txt", false);
  });

  function downloadName() {
    var name = (state.title || "untitled").replace(/[\\/:*?"<>|#%&{}$!'@+`=]/g, "").trim().slice(0, 80) || "untitled";
    // Windows reserved names + trailing dots/spaces are not valid filenames.
    name = name.replace(/[. ]+$/, "") || "untitled";
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = "_" + name;
    return name;
  }

  function exportText(markdown) { return Engine.exportArticle ? Engine.exportArticle(state.title,state.body,{headline:prefs.exportHeadline!==false,markdown:markdown}) : state.body; }
  function buildMarkdown() { return exportText(true); }

  function fallbackDownload(blob, name, ext, headerAware) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name + "." + ext;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    copyNote.textContent = "Downloaded " + name + "." + ext + " (UTF-8" +
      (prefs.exportHeadline !== false ? ", with headline" : ", body only") + ").";
  }

  // ---------- settings export / import (manual file = the sync story) ----------
  $("btnExportSettings").addEventListener("click", function () {
    var data = {
      app: "blunted", version: 2,
      prefs: presentationPrefs(), reviewSettings: state.reviewSettings, ruleOverrides: state.ruleOverrides,
      ignoredTerms: state.ignoredTerms, personalWords: state.personalWords, ignoredRuleIds: state.ignoredRuleIds,
    };
    var serialized = JSON.stringify(data, null, 2);
    var blob = new Blob([serialized], { type: "application/json;charset=utf-8" });
    function downloadSettings() {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "blunted-settings.json";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      copyNote.textContent = "Downloaded blunted-settings.json. Move it to your other device yourself and Import there.";
    }
    if (tauri() && tauri().saveFile) {
      tauri().saveFile("blunted-settings.json", serialized).then(
        function (ok) {
          if (ok === false) copyNote.textContent = "Settings export cancelled.";
          else copyNote.textContent = "Saved blunted-settings.json. Move it to your other device yourself and Import there.";
        },
        downloadSettings
      );
      return;
    }
    downloadSettings();
  });

  $("btnImportSettings").addEventListener("click", function () { $("settingsPick").click(); });
  $("settingsPick").addEventListener("change", function (e) {
    if (transitioning || closePending || composing) return;
    var epoch = persistenceEpoch;
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      if (transitioning || closePending || composing || epoch !== persistenceEpoch) return;
      var candidate, candidatePrefs;
      try {
        var data = JSON.parse(String(rd.result || ""));
        if(!data || data.app!=="blunted" || !data.prefs)throw new Error("Unsupported settings");
        candidate=JSON.parse(JSON.stringify(state));candidatePrefs=sanitizePrefs(data.prefs);
        // Importing preferences never changes the active privacy boundary.
        candidatePrefs.privateSession=prefs.privateSession;
        candidate.ruleOverrides=sanitizeOverrides(data.ruleOverrides);
        for(var field of ["ignoredTerms","personalWords"]){if(data[field]!==undefined && (!Array.isArray(data[field])||data[field].some(function(v){return typeof v!=="string";})))throw new Error("Invalid vocabulary");candidate[field]=(data[field]||[]).slice();}
        if(data.ignoredRuleIds!==undefined){if(!Array.isArray(data.ignoredRuleIds)||data.ignoredRuleIds.some(function(v){return typeof v!=="string";}))throw new Error("Invalid ignored rules");candidate.ignoredRuleIds=Array.from(new Set(data.ignoredRuleIds));}
        if(data.reviewSettings!==undefined)candidate.reviewSettings=JSON.parse(JSON.stringify(data.reviewSettings));
        else {candidate.reviewSettings={};reviewSettingKeys.forEach(function(k){candidate.reviewSettings[k]=JSON.parse(JSON.stringify(candidatePrefs[k]));});}
        if(Engine.edValidateArticle)Engine.edValidateArticle(candidate);
      } catch(err){copyNote.textContent="That settings file could not be imported — nothing changed.";return;}
      state=candidate;prefs=candidatePrefs;loadReviewSettings();applyPrefs();renderProfileControls();renderIgnoredRules();
      $("ignoredTerms").value=state.ignoredTerms.join(", ");$("personalWords").value=state.personalWords.join(", ");
      setReview(prefs.review==="write"?"write":"review");editorialChanged();runAnalysis();schedulePrefs();
      copyNote.textContent="Settings imported for this article.";
    };
    try { rd.readAsText(f); } catch (err) { copyNote.textContent = "Could not read that file — nothing changed."; }
    e.target.value = "";
  });

  var KNOWN_RULES = ["passive", "adverb", "intensifier", "wordiness", "filler", "simpler", "repeated", "todo"];
  function sanitizeOverrides(o) {
    var out = {};
    if (!o || typeof o !== "object") return out;
    for (var i = 0; i < KNOWN_RULES.length; i++) {
      var k = KNOWN_RULES[i];
      if (o[k] === true || o[k] === false) out[k] = o[k];
    }
    if (o.hedge === "note" || o.hedge === "off") out.hedge = o.hedge;
    return out;
  }

  var SAMPLE = "The Editor’s Test\n\nDr. Rao measured 3.14 ml on Tuesday. It was written in the lab notebook at 9 a.m.\n\nIt is important to note that the samples were collected in order to facilitate subsequent analysis. We utilize approximately 5 ml per run, and the results were surprising.\n\nFriendly staff reply quickly. Really very good.\n\nThe the report needs tightening before Friday.";
  $("btnSample").addEventListener("click", function () {
    if (transitioning || closePending) return;
    if (hasWorkingMaterial() && !window.confirm("Load the labelled sample? This replaces the current draft and its private working material. Export the complete working copy first to retain it.")) return;
    state = freshDoc();
    state.title = "Sample";
    state.body = SAMPLE;
    loadDocIntoUI(); setReview("write"); runAnalysis(); dirty=true;store.save();
  });

  $("prevIssue").addEventListener("click", function () { stepIssue(-1); });
  $("nextIssue").addEventListener("click", function () { stepIssue(1); });

  $("docTitle").addEventListener("input", function (e) {
    localDataCleared = false;
    invalidateAnalysis();
    state.title = e.target.value; state.updatedAt = new Date().toISOString(); dirty = true; setSaveState("Editing…"); scheduleSave(); scheduleAnalysis();
  });

  var clearConfirmationOpen = false;
  function closeClearConfirmation() {
    clearConfirmationOpen = false;
    $("clearConfirmDialog").hidden = true;
    $("settingsControls").hidden = false;
    $("preferencesDialog").setAttribute("aria-labelledby", "preferencesHeading");
    $("preferencesDialog").setAttribute("aria-describedby", "preferencesIntro");
    if (!$("preferencesDialog").hidden) $("btnClearData").focus();
    else $("viewWrite").focus();
  }
  $("btnClearData").addEventListener("click", function () {
    if (transitioning || clearing || closePending || clearConfirmationOpen) return;
    clearConfirmationOpen = true;
    // Keep a single native modal alive. Switching modal dialogs can leave
    // WKWebView's accessibility tree without the confirmation controls.
    $("settingsControls").hidden = true;
    $("preferencesDialog").setAttribute("aria-labelledby", "clearConfirmHeading");
    $("preferencesDialog").setAttribute("aria-describedby", "clearConfirmMessage");
    $("clearConfirmDialog").hidden = false;
    $("clearCancel").focus();
  });
  $("clearCancel").addEventListener("click", closeClearConfirmation);
  $("clearConfirmDialog").addEventListener("cancel", function (e) { e.preventDefault(); closeClearConfirmation(); });
  $("clearConfirm").addEventListener("click", async function () {
    if (!clearConfirmationOpen) return;
    closeClearConfirmation();
    if (transitioning || clearing || closePending) return;
    transitioning = true; clearing = true; persistenceEpoch++; restoreReadRevision++;
    clearTimeout(saveTimer); clearTimeout(prefsTimer); clearTimeout(workspaceTimer);
    setWorkspaceBusy(true);
    var region = $("clearStatus"); region.textContent = "Clearing local data…"; region.setAttribute("aria-busy", "true");
    if (!$("preferencesDialog").hidden) region.focus();
    try {
      await saveQueue;
      var result = await store.clear();
      if (result && (result.status && result.status !== "complete" || result.complete === false)) {
        var removed = (result.removed || []).length, failed = (result.failed || []).length;
        region.textContent = (result.status === "partial" || removed ? "Local data was partly cleared. " : "Local data could not be cleared. ") + removed + " removals completed; " + failed + " removals failed. " + ((result.unknown || []).length ? result.unknown.length + " storage locations could not be checked; no removal was attempted there. " : "") + "Your writing is unchanged in the editor; export it to keep a copy.";
        dirty = true; return;
      }
      if (window.BluntedProofreader) window.BluntedProofreader.reset();
      articles = []; renderLibrary(); state = freshDoc(); loadDocIntoUI(); runAnalysis();
      localDataCleared = true;
      region.textContent = "Local data cleared."; setSaveState("Local data cleared");
    } catch (e) {
      region.textContent = "Local data could not be completely cleared. Your writing is unchanged in the editor; some files may have been removed. Export your article to keep a copy.";
      dirty = true;
    } finally { region.setAttribute("aria-busy", "false"); clearing = false; transitioning = false; setWorkspaceBusy(false); }
  });

  $("btnPrint").addEventListener("click", function () {
    if (tauri() && tauri().print && /Mac/.test(navigator.platform)) {
      renderReading($("printDoc"));
      tauri().print().catch(function (e) {
        copyNote.textContent = "Print could not open: " + String(e);
      });
    } else {
      window.print();
    }
  });
  window.addEventListener("beforeprint", function () {
    renderReading($("printDoc"));
  });

  function freshDoc() {
    return {
      id: articleId(), title: "", modeId: prefs.activeProfile || SINGLE_MODE,
      body: "", createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), ruleOverrides: {}, ignoredRuleIds: [], ignoredTerms: [], personalWords: [],
    };
  }

  function loadDocIntoUI() {
    if (editorialDesk) editorialDesk.close({force:true,discard:true});
    prepareEditorial();loadReviewSettings();applyPrefs();renderProfileControls();
    closePreview();
    activeNote=null;
    clearTimeout(debounceTimer); currentRev += 1; lastAnalysis = null;
    activeCatFilter = "all";$("categoryFilter").value="all";
    canonicalUndo=[state.body];canonicalUndoIndex=0;pendingCanonicalEdit=null;
    editor.value = displayText(state.body || "");
    lastTotalWords = countProseWords(editor.value);
    updateWordCountDisplay();
    $("docTitle").value = state.title || "";
    $("ignoredTerms").value = (state.ignoredTerms || []).join(", ");
    $("personalWords").value = (state.personalWords || []).join(", ");
    state.modeId = normalizeMode(state.modeId);
    delete state.subject;
    buildRuleToggles(); updateCustomNote(); renderIgnoredRules();
    updateSampleVisibility();
    dirty = false;
  }

  function scheduleSave() {
    if (clearing) return;
    var epoch = persistenceEpoch;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { if (!clearing && epoch === persistenceEpoch) store.save(); }, 800);
  }

  // Editorial data shares the article's save/transition boundary. No metadata store.
  function editorialProblem(article) {
    if (!Engine.edValidate) return "";
    try {
      var original = editorialSources[article.id];
      if (original) {
        Engine.edValidate(original.editorial);
        if (original.reviewSettings !== undefined) Engine.edValidateArticle(original);
      }
      Engine.edValidate(article.editorial);
      if (Engine.edValidateArticle && article.reviewSettings !== undefined) {
        Engine.edValidateArticle(article);
      }
      return "";
    } catch (e) {
      return e.message || "Unsupported editorial material.";
    }
  }
  function prepareEditorial() {
    editorialBlocked = editorialProblem(state);
    cutPreview = null;
    if (editorialBlocked) {
      if (!editorialSources[state.id]) editorialSources[state.id] = JSON.parse(JSON.stringify(state));
      showStorageNotice("Editorial material could not be read. Saving is blocked; export the complete working copy. " + editorialBlocked, "article");
    } else if (Engine.edReconcile) {
      Engine.edReconcile(state);
    }
  }
  function acknowledgeEditorial(article) {
    if (editorialProblem(article)) return;
    savedCheckpoints[article.id] = ((article.editorial || {}).checkpoints || []).map(function (c) { return c.id; });
    if (editorialDesk) editorialDesk.render();
  }
  function editorialChanged() {
    state.updatedAt = new Date().toISOString();
    dirty = true;
    localDataCleared = false;
    setSaveState(prefs.privateSession ? "Private session — not saved" : "Editing…");
    scheduleSave();
  }
  function deskPosition() {
    return {
      from: sourceOffset(editor.selectionStart),
      to: sourceOffset(editor.selectionEnd),
      scroll: editor.scrollTop,
      page: window.scrollY || 0,
      articleId: state.id,
      baseBody: state.body
    };
  }
  function restoreDeskPosition() {
    if (!deskSelection || deskSelection.articleId !== state.id || previewOpen) return;
    editor.focus();
    editor.setSelectionRange(
      displayOffset(Math.min(deskSelection.from, state.body.length)),
      displayOffset(Math.min(deskSelection.to, state.body.length))
    );
    editor.scrollTop = deskSelection.scroll;
    if (window.scrollTo) window.scrollTo(0, deskSelection.page);
  }
  function selectedAnchor() {
    if (!deskSelection || deskSelection.articleId !== state.id || deskSelection.baseBody !== state.body) {
      throw new Error("The passage changed. Close the desk and select it again.");
    }
    return Engine.edAnchor(state.body, deskSelection.from, deskSelection.to);
  }
  function newRecord(fields) {
    var now = new Date().toISOString();
    return Object.assign({ id: articleId(), createdAt: now, updatedAt: now }, fields);
  }
  function editCanonical(from, to, replacement, baseBody) {
    if (composing || editor.value !== displayText(baseBody) || state.body !== baseBody) {
      copyNote.textContent = "The passage changed or composition is active. Select and preview it again.";
      return false;
    }
    var previous = deskPosition(), revision = currentRev;
    // A modal dialog makes the textarea inert in native webviews. Close it only
    // for the synchronous native edit, then reopen it for the result/status UI.
    var dialog = $("editorialDialog"), suspended = !!(dialog && dialog.open);
    if (suspended) dialog.close();
    try {
      editor.focus();
      editor.setSelectionRange(displayOffset(from), displayOffset(to));
      pendingCanonicalEdit = {
        before: baseBody,
        after: baseBody.slice(0, from) + replacement + baseBody.slice(to)
      };
      var success = false;
      try {
        success = document.execCommand(replacement ? "insertText" : "delete", false, displayText(replacement));
      } catch (e) {}
      if (!success) {
        pendingCanonicalEdit = null;
        editor.setSelectionRange(displayOffset(previous.from), displayOffset(previous.to));
        editor.scrollTop = previous.scroll;
        copyNote.textContent = "An undoable edit was unavailable. The manuscript is unchanged.";
        return false;
      }
      if (revision === currentRev) onTextInput();
      pendingCanonicalEdit = null;
      deskSelection = deskPosition();
      return true;
    } finally {
      if (suspended) dialog.showModal();
    }
  }
  if ($("saveWorkingCopy")) {
    $("saveWorkingCopy").addEventListener("click", async function () {
      if (transitioning || closePending || composing) return;
      if (editorialDesk && editorialDesk.hasUnsaved()) {
        copyNote.textContent = "Save unfinished desk fields before saving the article.";
        return;
      }
      clearTimeout(saveTimer);
      await explicitArticleSave();
    });
  }
  async function explicitArticleSave() {
    return await store.save({ force: true });
  }
  async function editorialAction(name, payload) {
    if (transitioning || closePending || composing || editorialProblem(state)) return false;
    payload = payload || {};
    var ed = Engine.edEnsure(state), record, anchor, now = new Date().toISOString();
    try {
      if (name === "nextStep") {
        ed.nextStep = payload.text;
      } else if (name === "noteSave") {
        record = ed.notes.find(function (n) { return n.id === payload.id; });
        if (record) {
          record.text = payload.text;
          record.updatedAt = now;
        } else {
          ed.notes.push(newRecord({
            text: payload.text,
            anchor: payload.passage ? selectedAnchor() : null
          }));
        }
      } else if (name === "preserveSave") {
        record = ed.preserves.find(function (n) { return n.id === payload.id; });
        if (record) {
          record.reason = payload.text;
          record.updatedAt = now;
        } else {
          ed.preserves.push(newRecord({
            reason: payload.text,
            anchor: selectedAnchor()
          }));
        }
      } else if (name === "reattach") {
        if (!["notes", "preserves", "keeps"].includes(payload.kind)) return false;
        record = ed[payload.kind].find(function (n) { return n.id === payload.id; });
        if (!record) return false;
        record.anchor = selectedAnchor();
        record.updatedAt = now;
      } else if (["noteDelete", "preserveDelete", "cutDelete", "checkpointDelete", "keepDelete"].includes(name)) {
        var kind = {
          noteDelete: "notes",
          preserveDelete: "preserves",
          cutDelete: "cuts",
          checkpointDelete: "checkpoints",
          keepDelete: "keeps"
        }[name];
        ed[kind] = ed[kind].filter(function (n) { return n.id !== payload.id; });
      } else if (name === "cutSave") {
        anchor = selectedAnchor();
        record = newRecord({
          text: anchor.exactText,
          sourceArticleId: state.id,
          sourceTitle: state.title,
          before: anchor.before,
          after: anchor.after,
          annotations: []
        });
        ["notes", "preserves"].forEach(function (kind) {
          ed[kind].forEach(function (n) {
            if (n.anchor && !n.anchor.detached && n.anchor.from < anchor.to && n.anchor.to > anchor.from) {
              record.annotations.push({
                kind: kind === "notes" ? "note" : "preserve",
                text: kind === "notes" ? n.text : n.reason,
                anchor: Engine.edClone(n.anchor)
              });
            }
          });
        });
        ed.cuts.push(record);
        editorialChanged();
        // Capture before removal. A failed native edit retains both manuscript and cut.
        var removed = editCanonical(anchor.from, anchor.to, "", state.body);
        if (!removed) {
          editorialDesk.status("Cut captured, but removal failed. The original passage remains.");
          editorialDesk.render();
          return false;
        }
      } else if (name === "cutRestorePreview") {
        record = ed.cuts.find(function (n) { return n.id === payload.id; });
        if (!record) return false;
        if (!deskSelection || deskSelection.articleId !== state.id || deskSelection.baseBody !== state.body) {
          throw new Error("Close the desk and choose a fresh insertion point.");
        }
        var at = deskSelection.from;
        var left = state.body.slice(Math.max(0, at - 240), at);
        var right = state.body.slice(at, at + 240);
        cutPreview = {
          id: record.id,
          articleId: state.id,
          baseBody: state.body,
          from: at,
          to: at,
          before: left + right,
          after: left + record.text + right
        };
        editorialDesk.render();
        return true;
      } else if (name === "cutRestoreApply") {
        record = ed.cuts.find(function (n) { return n.id === payload.id; });
        if (!record || !cutPreview || cutPreview.id !== record.id || cutPreview.articleId !== state.id) {
          throw new Error("Preview an insertion first.");
        }
        if (!editCanonical(cutPreview.from, cutPreview.from, record.text, cutPreview.baseBody)) return false;
        cutPreview = null;
      } else if (name === "checkpointSave") {
        if (!payload.name || !payload.name.trim()) throw new Error("Name this checkpoint first.");
        ed.checkpoints.push(Engine.edCheckpoint(state, payload.name, articleId(), now));
      } else if (name === "checkpointRestore") {
        record = ed.checkpoints.find(function (n) { return n.id === payload.id; });
        if (!record) return false;
        transitioning = true;
        setWorkspaceBusy(true);
        clearTimeout(saveTimer);
        try {
          ed.checkpoints.push(Engine.edCheckpoint(state, "Before restoring “" + record.name + "”", articleId(), now));
          editorialChanged();
          clearTimeout(saveTimer);
          if (!prefs.privateSession && !await explicitArticleSave()) {
            editorialDesk.status("The current version could not be saved. Restoration stopped; your draft is unchanged.");
            return false;
          }
          var restored = Engine.edRestoreCheckpoint(state, record);
          restored.updatedAt = now;
          state = restored;
          loadDocIntoUI();
          dirty = true;
          runAnalysis();
          if (prefs.privateSession) {
            setSaveState("Private checkpoint restored — temporary");
          } else if (!await explicitArticleSave()) {
            showStorageNotice("Restored draft is unsaved. The saved pre-restore checkpoint is retained. Export the complete working copy.", "article");
          }
          return true;
        } finally {
          transitioning = false;
          setWorkspaceBusy(false);
          if (editorialDesk) editorialDesk.render();
        }
      } else if (name === "alternativeStart" || name === "alternativeRetarget") {
        anchor = selectedAnchor();
        var replacement = name === "alternativeRetarget" && ed.alternative ? ed.alternative.replacement : "";
        ed.alternative = newRecord({
          articleId: state.id,
          baseTitle: state.title,
          baseBody: state.body,
          from: anchor.from,
          to: anchor.to,
          original: anchor.exactText,
          replacement: replacement,
          status: "draft"
        });
      } else if (name === "alternativeSave") {
        if (!ed.alternative) return false;
        ed.alternative.replacement = payload.text;
        ed.alternative.updatedAt = now;
      } else if (name === "alternativeClose") {
        ed.alternative = null;
      } else if (name === "alternativeApply") {
        record = ed.alternative;
        if (!record || Engine.edAlternativeStale(state)) {
          throw new Error("This experiment is stale. Select a passage and retarget it before applying.");
        }
        if (!editCanonical(record.from, record.to, record.replacement, record.baseBody)) return false;
        record.status = "applied";
        record.updatedAt = now;
      } else {
        return false;
      }
      Engine.edValidate(ed);
      editorialChanged();
      if (["keepDelete", "preserveSave", "preserveDelete", "reattach"].includes(name) && lastAnalysis) {
        renderIssues(lastAnalysis);
        renderBackdrop(editor.value, lastAnalysis);
      }
      if (["noteSave", "preserveSave", "nextStep", "cutSave", "cutRestoreApply", "alternativeApply"].includes(name)) {
        editorialDesk.close({ force: true });
      } else {
        editorialDesk.render();
      }
      return true;
    } catch (e) {
      if (editorialDesk) editorialDesk.status(e.message || "The operation could not complete. Your material is retained.");
      return false;
    }
  }
  if (window.BluntedEditorialUI && Engine.edEnsure) {
    editorialDesk = window.BluntedEditorialUI({
      read: function () {
        return {
          article: state,
          editorial: editorialProblem(state) ? Engine.edEmpty() : Engine.edEnsure(state),
          blocked: editorialProblem(state),
          saved: !dirty,
          privateSession: prefs.privateSession,
          autosave: prefs.autosave,
          selection: deskSelection || { from: 0, to: 0 },
          busy: transitioning || closePending || composing,
          alternativeStale: !editorialProblem(state) && Engine.edAlternativeStale(state),
          checkpointSavedIds: savedCheckpoints[state.id] || [],
          cutPreview: cutPreview
        };
      },
      action: editorialAction,
      onClose: restoreDeskPosition
    });
    $("openEditorial").addEventListener("click", function () {
      if (transitioning || closePending || composing) return;
      deskSelection = deskPosition();
      cutPreview = null;
      $("moreMenu").open = false;
      editorialDesk.open();
    });
  }
  async function exportWorkingCopy() {
    if (!Engine.edWorkingCopy) return;
    var envelope;
    if (editorialProblem(state)) {
      envelope = {
        app: "blunted-article-recovery",
        version: 1,
        reason: editorialProblem(state),
        article: JSON.parse(JSON.stringify(state)),
        originalArticle: editorialSources[state.id] || state
      };
    } else {
      envelope = Engine.edWorkingCopy(state);
    }
    var data = JSON.stringify(envelope, null, 2);
    var name = (state.title || "Untitled").replace(/[^\p{L}\p{N}._ -]/gu, "_") + ".blunted.json";
    try {
      if (tauri() && tauri().saveFile) {
        var exported = await tauri().saveFile(name, data);
        if (exported === false) {
          copyNote.textContent = "Complete working copy export cancelled.";
          return;
        }
      } else {
        var url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
        var link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }
      copyNote.textContent = "Complete working copy export includes private notes, cuts, checkpoints, and alternatives.";
    } catch (e) {
      copyNote.textContent = "Export failed. Your working material is still here.";
    }
  }
  if ($("exportWorkingCopy")) $("exportWorkingCopy").addEventListener("click", exportWorkingCopy);
  if ($("importWorkingCopy")) {
    $("importWorkingCopy").addEventListener("click", function () {
      if (!transitioning && !closePending) $("workingCopyPick").click();
    });
  }
  if ($("workingCopyPick")) {
    $("workingCopyPick").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file || transitioning || closePending) return;
      var epoch = persistenceEpoch, reader = new FileReader();
      reader.onload = async function () {
        if (epoch !== persistenceEpoch || transitioning || closePending) return;
        var incoming;
        try {
          incoming = Engine.edImportWorkingCopy(JSON.parse(String(reader.result)), articleId());
        } catch (err) {
          copyNote.textContent = err.message + " Nothing changed.";
          return;
        }
        transitioning = true;
        setWorkspaceBusy(true);
        try {
          if (!await leaveArticle()) return;
          if (tauri() && tauri().library && !prefs.privateSession) {
            if (!await saveLibraryArticle(incoming)) return;
          }
          state = incoming;
          loadDocIntoUI();
          dirty = true;
          setReview("write");
          runAnalysis();
          if (!prefs.privateSession) {
            if (tauri() && tauri().library) {
              dirty = false;
              acknowledgeEditorial(state);
            } else {
              await explicitArticleSave();
            }
          }
          copyNote.textContent = prefs.privateSession
            ? "Working copy imported temporarily in this private session."
            : dirty
            ? "Imported working copy is unsaved. Export remains available."
            : "Working copy imported as a separate article.";
        } finally {
          transitioning = false;
          setWorkspaceBusy(false);
        }
      };
      reader.onerror = function () {
        copyNote.textContent = "Working copy could not be read. Nothing changed.";
      };
      reader.readAsText(file);
      e.target.value = "";
    });
  }

  // ---------- article workspace ----------
  function cleanArticle(doc) {
    var out = Object.assign(freshDoc(), doc);
    out.title = typeof out.title === "string" ? out.title : "";
    if (editorialProblem(out) && !editorialSources[out.id]) editorialSources[out.id] = JSON.parse(JSON.stringify(doc));
    ["ignoredTerms", "personalWords", "ignoredRuleIds", "dismissedNotes"].forEach(function (key) { out[key] = Array.isArray(out[key]) ? out[key].filter(function (v) { return typeof v === "string"; }) : []; });
    out.ruleOverrides = sanitizeOverrides(out.ruleOverrides);
    out.createdAt = typeof out.createdAt === "string" ? out.createdAt : new Date().toISOString();
    out.updatedAt = typeof out.updatedAt === "string" ? out.updatedAt : out.createdAt;
    return out;
  }
  function articleId() {
    if (window.crypto && window.crypto.randomUUID) return "article-" + window.crypto.randomUUID();
    return "article-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }
  var busyControls = [];
  function setWorkspaceBusy(busy) {
    if (busy) {
      busyControls = [];
      ["preferencesDialog", "reviewOptionsDialog", "libraryPanel"].forEach(function (id) {
        $(id).querySelectorAll("input, select, textarea, button").forEach(function (control) {
          if (control.dataset && control.dataset.close) return;
          busyControls.push({ control: control, disabled: control.disabled }); control.disabled = true;
        });
      });
    } else { busyControls.forEach(function (entry) { entry.control.disabled = entry.disabled; }); busyControls = []; }
    editor.readOnly = busy; $("docTitle").disabled = busy;
    $("libraryPanel").setAttribute("aria-busy", busy ? "true" : "false");
    ["btnNew", "btnOpen", "btnSample", "formatBold", "formatItalic", "formatHeading", "formatList", "btnClearData", "libraryNew", "libraryBackup", "libraryRestore", "libraryPick", "restoreConfirm", "restoreCancel", "restoreConflict", "restoreSettings", "btnImportSettings", "settingsPick"].forEach(function (id) { $(id).disabled = busy; });
  }
  function renderLibrary() {
    if (!libraryReady) return;
    var box = $("libraryList"); box.textContent = "";
    var query = $("librarySearch").value.toLowerCase(), trash = $("libraryTrash").checked;
    var list = articles.filter(function (a) { return !!a.trashedAt === trash && (a.title || "Untitled").toLowerCase().includes(query); })
      .sort(function (a,b) { return (b.updatedAt || "").localeCompare(a.updatedAt || ""); });
    list.forEach(function (a) {
      var li = document.createElement("li");
      var open = document.createElement("button"); open.type = "button";
      open.className="article-entry";open.setAttribute("aria-label","Open "+(a.title||"Untitled"));
      var label=document.createElement("strong");label.textContent=a.title||"Untitled";open.appendChild(label);open.disabled=!!a.trashedAt;
      open.setAttribute("aria-current", a.id === state.id ? "true" : "false");
      open.addEventListener("click", function () { switchArticle(a.id); }); li.appendChild(open);
      var date = document.createElement("span"); date.className = "muted";
      var parsed = new Date(a.updatedAt); date.textContent = " · " + (isNaN(parsed.getTime()) ? "Unknown date" : parsed.toLocaleString()); open.appendChild(date);
      var menu=document.createElement("details");menu.className="article-menu";
      var summary=document.createElement("summary");summary.textContent="Actions";summary.setAttribute("aria-label","Actions for "+(a.title||"Untitled"));menu.appendChild(summary);li.appendChild(menu);
      if (!a.trashedAt) {
        var rename = document.createElement("button"); rename.type = "button"; rename.textContent = "Rename";
        rename.setAttribute("aria-label", "Rename " + (a.title || "Untitled"));
        rename.addEventListener("click", async function () {
          if (transitioning || closePending) return;
          var title = window.prompt("Article title", a.title || ""); if (title === null) return;
          transitioning = true; setWorkspaceBusy(true);
          try {
          if (!await leaveArticle()) return;
          var next = Object.assign({}, articles.find(function (item) { return item.id === a.id; }), { title: title.slice(0,120), updatedAt: new Date().toISOString() });
          if (!await saveLibraryArticle(next)) return;
          if (state.id === next.id) { state.title = next.title; $("docTitle").value = next.title; }
          renderLibrary();
          } finally { transitioning = false; setWorkspaceBusy(false); }
        }); menu.appendChild(rename);
      }
      var toggle = document.createElement("button"); toggle.type = "button"; toggle.textContent = a.trashedAt ? "Restore" : "Move to trash";
      toggle.setAttribute("aria-label", toggle.textContent + ": " + (a.title || "Untitled"));
      toggle.addEventListener("click", async function () {
        if (transitioning || closePending) return;
        transitioning = true; setWorkspaceBusy(true);
        try {
        if (!await leaveArticle()) return;
        var next = Object.assign({}, articles.find(function (item) { return item.id === a.id; }), { trashedAt: a.trashedAt ? null : new Date().toISOString(), updatedAt: new Date().toISOString() });
        if (!await saveLibraryArticle(next)) return;
        if (next.trashedAt && state.id === next.id) {
          var other = articles.find(function (item) { return !item.trashedAt; });
          state = other ? JSON.parse(JSON.stringify(other)) : freshDoc();
          loadDocIntoUI(); setReview("write"); runAnalysis();
        }
        $("libraryStatus").textContent = next.trashedAt ? "Article moved to trash. Restore it from Show trash." : "Article restored.";
        renderLibrary(); $("libraryTrash").focus();
        } finally { transitioning = false; setWorkspaceBusy(false); }
      }); menu.appendChild(toggle); box.appendChild(li);
    });
    if (!list.length) { var empty = document.createElement("li"); empty.textContent = trash ? "Trash is empty." : "No matching articles. Create one to start writing."; box.appendChild(empty); }
  }
  async function saveLibraryArticle(doc) {
    if (!libraryReady || loadFailed || editorialProblem(doc)) return false;
    if (prefs.privateSession) { $("libraryStatus").textContent = "Leave private session before changing the saved library."; return false; }
    var payload = JSON.parse(JSON.stringify(doc)), savedPrefs=presentationPrefs(), saveEpoch=persistenceEpoch;
    var job = saveQueue.then(function () { if(prefs.privateSession || saveEpoch!==persistenceEpoch)return {skipped:true}; return tauri().saveDoc({ doc: payload, prefs: savedPrefs }); }).then(function (result) {
      if(result && result.skipped)return false;
      if (result && result.preferencesSaved === false) showStorageNotice("Your article was saved, but preferences could not be saved.", "preferences");
      else clearStorageNotice("preferences");
      acknowledgeEditorial(payload);
      var index = articles.findIndex(function (a) { return a.id === payload.id; });
      if (index < 0) articles.push(payload); else articles[index] = payload;
      return true;
    }, function () { setLibraryUnavailable(false); $("libraryStatus").textContent = "Saving failed. Existing articles have been kept; export your current writing."; return false; });
    saveQueue = job.then(function () {});
    return job;
  }
  async function leaveArticle() {
    if(composing){copyNote.textContent="Finish composing this passage before switching articles.";return false;}
    if (editorialDesk && editorialDesk.hasUnsaved() && !editorialDesk.close()) return false;
    rememberWorkspace();clearTimeout(saveTimer);await saveQueue;if(!dirty) return true;
    if(prefs.autosave && !prefs.privateSession && await store.save()){
      if(!dirty) return true;copyNote.textContent="The article changed while saving. Stay here until the latest changes are saved.";return false;
    }
    var choice=await chooseLeave(prefs.privateSession?"This private writing has not been saved. Export it from More before discarding if you want a copy.":"Your latest changes have not been saved. You can keep working, save, or discard this working copy.");
    if(choice==="save") {var saved=await explicitArticleSave();return !!saved && !dirty;}
    if(choice==="discard"){dirty=false;return true;}return false;
  }
  async function switchArticle(id) {
    if (transitioning || closePending || id === state.id) return;
    transitioning = true; setWorkspaceBusy(true);
    try {
      if (!await leaveArticle()) return;
      var next = articles.find(function (a) { return a.id === id && !a.trashedAt; });
      if (!next) return;
      state = JSON.parse(JSON.stringify(next)); acknowledgeEditorial(state); loadDocIntoUI(); setReview("write",false); restoreWorkspace(); runAnalysis(); closePanel("workspaceDialog"); if(previewOpen) $("readingPreview").focus(); else editor.focus();
      srStatus.textContent = "Opened " + (state.title || "Untitled");
    } finally { transitioning = false; setWorkspaceBusy(false); }
  }
  async function newArticle() {
    if (transitioning || closePending || !libraryReady) return;
    transitioning = true; setWorkspaceBusy(true);
    try {
      if (!await leaveArticle()) return;
      var next = freshDoc();
      if (!prefs.privateSession && !await saveLibraryArticle(next)) return;
      state = next; loadDocIntoUI(); setReview("write",false); restoreWorkspace(); runAnalysis(); renderLibrary(); closePanel("workspaceDialog"); $("docTitle").focus();
    } finally { transitioning = false; setWorkspaceBusy(false); }
  }
  $("librarySearch").addEventListener("input", renderLibrary);
  $("libraryTrash").addEventListener("change", renderLibrary);
  $("libraryNew").addEventListener("click", newArticle);
  $("libraryBackup").addEventListener("click", async function () {
    if (transitioning || closePending) return;
    $("importStatus").textContent = "";
    if (!await leaveArticle()) return;
    await saveQueue;
    var data = JSON.stringify({ app: "blunted-library", version: 2, exportedAt: new Date().toISOString(), articles: articles, settings: { prefs: presentationPrefs() } }, null, 2);
    try {
      var ok = await tauri().saveFile("blunted-library.json", data);
      $("libraryStatus").textContent = ok ? "Library backup saved, including trash and settings." : "Backup cancelled.";
    } catch (e) { $("libraryStatus").textContent = "Backup failed. Your library is still on this device."; }
  });
  $("libraryRestore").addEventListener("click", function () { if (!transitioning && !closePending) $("libraryPick").click(); });
  $("libraryPick").addEventListener("change", function (e) {
    if (transitioning || closePending) return;
    var revision = ++restoreReadRevision;
    var file = e.target.files && e.target.files[0]; if (!file) return;
    pendingRestore = null; $("restoreChoices").hidden = true; $("importStatus").textContent = "";
    var reader = new FileReader();
    reader.onload = function () {
      if (revision !== restoreReadRevision || transitioning || closePending) return;
      try {
        var backup = JSON.parse(String(reader.result)); Engine.validateLibraryBackup(backup);
        pendingRestore = backup; $("restoreChoices").hidden = false;
        var conflicts = backup.articles.filter(function (a) { return articles.some(function (b) { return a.id === b.id; }); }).length;
        $("restoreSummary").textContent = backup.articles.length + " articles, including trash. " + conflicts + " existing IDs. Settings are included; choose whether to restore them.";
        if (!$("workspaceDialog").hidden && !$("libraryPanel").hidden) $("restoreConflict").focus();
      } catch (err) { $("importStatus").textContent = err.message || "Could not read this backup. Nothing changed."; }
    };
    reader.onerror = function () { if (revision === restoreReadRevision && !transitioning) $("importStatus").textContent = "Could not read the backup. Nothing changed."; };
    try { reader.readAsText(file); } catch (e) { reader.onerror(); } e.target.value = "";
  });
  $("restoreCancel").addEventListener("click", function () { if (transitioning || closePending) return; restoreReadRevision++; pendingRestore = null; $("restoreChoices").hidden = true; $("libraryRestore").focus(); });
  $("restoreConfirm").addEventListener("click", async function () {
    if (!pendingRestore || transitioning || closePending) return;
    var backup = JSON.parse(JSON.stringify(pendingRestore));
    var conflict = $("restoreConflict").value, restoreSettings = $("restoreSettings").checked;
    restoreReadRevision++; persistenceEpoch++; importing = true; transitioning = true;
    clearTimeout(prefsTimer); clearTimeout(workspaceTimer); setWorkspaceBusy(true);
    var region = $("importStatus"), count = 0, skipped = 0;
    region.textContent = "Importing articles…"; region.setAttribute("aria-busy", "true");
    if (!$("workspaceDialog").hidden) region.focus();
    try {
      if (!await leaveArticle()) { region.textContent = "Import did not start. 0 articles imported; 0 skipped. Current preferences retained."; return; }
      for (var incoming of backup.articles) {
        var doc = cleanArticle(JSON.parse(JSON.stringify(incoming)));
        if (articles.some(function (a) { return a.id === doc.id; })) {
          if (conflict === "skip") { skipped++; continue; }
          doc = Engine.edImportWorkingCopy({app:"blunted-article",version:1,article:doc},articleId());
        }
        if (!await saveLibraryArticle(doc)) { region.textContent = "Import interrupted: " + count + " articles imported; " + skipped + " skipped. Saving failed. Existing articles were kept. Current preferences retained."; return; }
        count++;
      }
      var restoredSettings = false;
      if (restoreSettings && backup.settings && backup.settings.prefs) {
        var nextPrefs = sanitizePrefs(backup.settings.prefs);nextPrefs.privateSession=prefs.privateSession;reviewSettingKeys.forEach(function(k){nextPrefs[k]=prefs[k];});
        try { await queueNativePreferences(nextPrefs); prefs = nextPrefs; applyPrefs(); setReview(prefs.review); restoredSettings = true; }
        catch (e) { region.textContent = count + " articles imported; " + skipped + " skipped. Preferences could not be saved. Current preferences retained."; return; }
      }
      pendingRestore = null; $("restoreChoices").hidden = true;
      region.textContent = (count === 0 && skipped ? "All articles skipped. " : "Import complete. ") + count + " articles imported; " + skipped + " skipped. " + (restoredSettings ? "Writing preferences restored." : "Current preferences retained.");
    } catch (e) { region.textContent = "Import interrupted: " + count + " articles imported; " + skipped + " skipped. Current preferences retained."; }
    finally { renderLibrary(); region.setAttribute("aria-busy", "false"); importing = false; transitioning = false; setWorkspaceBusy(false); }
  });
  function renderOutline(report) {
    if (!report) return;
    var box = $("articleOutline"); box.textContent = ""; box.setAttribute("aria-busy","false");
    report.headings.forEach(function (h) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = h.text;
      b.style.marginInlineStart = ((h.level - 1) * 12) + "px";
      b.addEventListener("click", function () { closePanel("workspaceDialog"); if(previewOpen){scrollReadingTo(h.from);$("readingPreview").focus();}else{editor.focus();editor.setSelectionRange(h.from,h.to);scrollToOffset(h.from);}rememberWorkspace(); }); box.appendChild(b);
    });
    if (!report.headings.length) box.textContent = "Your headings will appear here.";
    var sections = $("sectionLengths"); sections.textContent = "";
    report.sections.forEach(function (section) { var p = document.createElement("p"); p.textContent = section.title + " · " + section.words + " words"; sections.appendChild(p); });
  }
  // Preview renders known local markup only. Link inspection never requests a URL.
  function appendInline(parent, text) {
    var pattern = /(!?\[([^\]\n]+)\]\(([^\n)]*)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?:^|(?<=[^\p{L}\p{N}_]))_([^_\n]+)_(?=$|[^\p{L}\p{N}_]))/gu;
    var last = 0, m;
    while ((m = pattern.exec(text))) {
      parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      var node;
      if (m[2]) {
        if (m[0][0] === "!") {
          node = document.createElement("span");
          node.className = "image-placeholder";
          node.textContent = "Image omitted: " + m[2] + " (" + m[3] + ")";
        } else {
          node = document.createElement("details");
          node.className = "source-link";
          var summary = document.createElement("summary");
          summary.textContent = m[2];
          summary.setAttribute("aria-label", m[2] + " — inspect link destination");
          node.appendChild(summary);
          var destination = document.createElement("span");
          destination.textContent = m[3] || "No destination";
          node.appendChild(destination);
        }
      } else {
        node = document.createElement(m[4] ? "code" : (m[5] || m[6]) ? "strong" : "em");
        node.textContent = m[4] || m[5] || m[6] || m[7] || m[8];
      }
      parent.appendChild(node);
      last = pattern.lastIndex;
    }
    parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function renderReading(target) {
    target.textContent = "";
    var blocks = Engine.articleBlocks ? Engine.articleBlocks(editor.value) : [];
    if (
      prefs.exportHeadline !== false &&
      state.title &&
      !(blocks[0] && blocks[0].type === "heading" && blocks[0].level === 1 && blocks[0].text === state.title)
    ) {
      var title = document.createElement("h1");
      title.textContent = state.title;
      title.dataset.from = "0";
      target.appendChild(title);
    }
    var list = null, listType = null, expected = null;
    blocks.forEach(function (b) {
      var node;
      if (b.type === "list" || b.type === "ordered") {
        if (!list || listType !== b.type) {
          list = document.createElement(b.type === "list" ? "ul" : "ol");
          listType = b.type;
          expected = b.number;
          if (b.type === "ordered") list.setAttribute("start", String(b.number || 1));
          target.appendChild(list);
        }
        node = document.createElement("li");
        if (b.type === "ordered" && b.number !== expected) {
          node.setAttribute("value", String(b.number));
        }
        expected = (b.number || 1) + 1;
        node.dataset.from = String(b.from);
        node.dataset.to = String(b.to);
        appendInline(node, b.text);
        list.appendChild(node);
        return;
      }
      list = null;
      if (b.type === "hr") {
        node = document.createElement("hr");
        node.dataset.from = String(b.from);
        node.dataset.to = String(b.to);
        target.appendChild(node);
        return;
      }
      node = document.createElement(
        b.type === "heading" ? "h" + b.level : b.type === "quote" ? "blockquote" : b.type === "code" ? "pre" : "p"
      );
      node.dataset.from = String(b.from);
      node.dataset.to = String(b.to);
      if (b.type === "code") node.textContent = b.text;
      else appendInline(node, b.text);
      target.appendChild(node);
    });
    if (!blocks.length && editor.value) {
      target.appendChild(document.createTextNode(editor.value));
    }
  }

  function scrollReadingTo(off) {
    var nodes = $("readingPreview").querySelectorAll("[data-from]");
    var target = null;
    for (var i = 0; i < nodes.length; i++) {
      if (Number(nodes[i].dataset.from) <= off) target = nodes[i];
      else break;
    }
    if (target && target.scrollIntoView) target.scrollIntoView({ block: "start" });
  }

  function closePreview() {
    if (!previewOpen) return;
    var anchor = readingAnchor();
    previewOpen = false;
    $("readingPreview").hidden = true;
    editorWrap.hidden = false;
    document.body.dataset.preview = "false";
    $("reviewInspector").hidden = prefs.review !== "review";
    $("viewPreview").setAttribute("aria-pressed", "false");
    $("viewWrite").setAttribute("aria-pressed", prefs.review === "write" ? "true" : "false");
    $("viewReview").setAttribute("aria-pressed", prefs.review === "review" ? "true" : "false");
    if (anchor !== readEntryAnchor) {
      editor.setSelectionRange(anchor, anchor);
      scrollToOffset(anchor);
    }
    updateWordCountDisplay();
  }

  var readEntryAnchor = 0;
  $("viewPreview").addEventListener("click", function () {
    if (previewOpen) return;
    rememberWorkspace();
    readEntryAnchor = editor.selectionStart || 0;
    renderReading($("readingPreview"));
    previewOpen = true;
    updateWordCountDisplay();
    srStatus.textContent = "";
    $("readingPreview").hidden = false;
    editorWrap.hidden = true;
    document.body.dataset.preview = "true";
    $("reviewInspector").hidden = true;
    $("viewPreview").setAttribute("aria-pressed", "true");
    $("viewWrite").setAttribute("aria-pressed", "false");
    $("viewReview").setAttribute("aria-pressed", "false");
    $("moreMenu").open = false;
    $("readingPreview").focus();
    if (readEntryAnchor) scrollReadingTo(readEntryAnchor);
    readEntryAnchor = readingAnchor();
    rememberWorkspace();
  });

  function formatMarkdown(kind) {
    $("moreMenu").open = false;
    if (transitioning || closePending) return;
    closePreview();
    var from = editor.selectionStart, to = editor.selectionEnd, text = editor.value.slice(from, to), replacement;
    if (kind === "bold" || kind === "italic") {
      var mark = kind === "bold" ? "**" : "*";
      replacement = mark + (text || "text") + mark;
    } else {
      from = editor.value.lastIndexOf("\n", from - 1) + 1;
      text = editor.value.slice(from, to);
      replacement = text.split("\n").map(function (line) {
        return (kind === "heading" ? "## " : "- ") + line;
      }).join("\n");
    }
    editor.focus();
    editor.setSelectionRange(from, to);
    var ok = false;
    try { ok = document.execCommand("insertText", false, replacement); } catch (e) {}
    if (!ok) editor.setRangeText(replacement, from, to, "end");
    onTextInput();
  }
  ["Bold", "Italic", "Heading", "List"].forEach(function (kind) {
    $("format" + kind).addEventListener("click", function () { formatMarkdown(kind.toLowerCase()); });
  });
  document.addEventListener("keydown", function (e) {
    if (document.activeElement !== editor || !(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (e.key.toLowerCase() === "b" || e.key.toLowerCase() === "i") {
      e.preventDefault();
      formatMarkdown(e.key.toLowerCase() === "b" ? "bold" : "italic");
    }
  });
  window.BluntedWorkspace = {
    prepareClose: async function () {
      if (clearConfirmationOpen) { closeClearConfirmation(); return false; }
      if (transitioning || closePending) {
        copyNote.textContent = "Please wait for the current library operation to finish.";
        return false;
      }
      closePending = true;
      try {
        if (!await leaveArticle()) return false;
        var articleSnapshot = JSON.stringify(state);
        clearTimeout(prefsTimer);
        await saveQueue;
        if (tauri() && tauri().savePrefs && !prefs.privateSession && !localDataCleared) {
          for (;;) {
            var preferenceSnapshot = JSON.stringify(prefs), discardPreferences = false;
            try {
              await queueNativePreferences(JSON.parse(preferenceSnapshot));
            } catch (e) {
              var choice = await chooseLeave(
                "Your writing is protected separately. Preferences could not be saved. Retry, keep working, or exit without saving preferences.",
                "preferences"
              );
              if (choice === "keep") return false;
              if (choice === "save") continue;
              if (choice !== "discard") return false;
              discardPreferences = true;
            }
            // A preferences-only decision never discards writing edited during this await.
            if (JSON.stringify(state) !== articleSnapshot || dirty || transitioning) return false;
            if (discardPreferences) break;
            if (JSON.stringify(prefs) !== preferenceSnapshot) continue;
            break;
          }
        }
        return !dirty && !transitioning && JSON.stringify(state) === articleSnapshot;
      } finally {
        closePending = false;
      }
    }
  };
  window.addEventListener("beforeunload", function (e) {
    if (dirty && !prefs.privateSession) {
      store.save();
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
  });

  ["btnDownload", "btnDownloadTxt", "btnCopy", "btnPrint", "btnNew", "btnOpen", "btnSample"].forEach(function (id) {
    $(id).addEventListener("click", function () { $("moreMenu").open = false; });
  });
  document.addEventListener("click", function (e) {
    if (e.target.closest && !e.target.closest("#moreMenu")) $("moreMenu").open = false;
  });

  // Panels use native dialog focus containment; their opener receives focus on close.
  function openPanel(id, focusId) {
    panelOpener = document.activeElement;
    panelOpeners[id] = panelOpener;
    $("moreMenu").open = false;
    ["workspaceDialog", "preferencesDialog", "metricsDialog", "reviewOptionsDialog"].forEach(function (other) {
      if (id !== "leaveDialog" && other !== id && !$(other).hidden) {
        if ($(other).close) $(other).close();
        $(other).hidden = true;
      }
    });
    var panel = $(id);
    panel.hidden = false;
    if (panel.showModal && !panel.open) panel.showModal();
    if (focusId) $(focusId).focus();
  }

  function closePanel(id) {
    if (id === "preferencesDialog" && clearConfirmationOpen) {
      closeClearConfirmation();
      return;
    }
    if (id === "workspaceDialog") {
      restoreReadRevision++;
      if (!transitioning) pendingRestore = null;
      $("importStatus").textContent = "";
    }
    if (id === "preferencesDialog") {
      $("clearStatus").textContent = "";
    }
    var panel = $(id);
    if (panel.close && panel.open) panel.close();
    panel.hidden = true;
    var opener = panelOpeners[id];
    if (
      opener &&
      opener.focus &&
      (!opener.checkVisibility || opener.checkVisibility()) &&
      (!opener.getClientRects || opener.getClientRects().length)
    ) {
      opener.focus();
    } else if (!initializing) {
      $("viewWrite").focus();
    }
  }

  function showNavigation(tab) {
    $("libraryPanel").hidden = tab !== "articles" || !libraryReady;
    $("portableLibrary").hidden = tab !== "articles" || !!(tauri() && tauri().library);
    $("outlinePanel").hidden = tab !== "outline";
    $("navArticles").setAttribute("aria-pressed", tab === "articles" ? "true" : "false");
    $("navOutline").setAttribute("aria-pressed", tab === "outline" ? "true" : "false");
    $("workspaceHeading").textContent = tab === "outline" ? "Article outline" : "Your articles";
    if (tab === "articles") renderLibrary();
  }
  $("openArticles").addEventListener("click", function () {
    showNavigation("articles");
    openPanel("workspaceDialog", libraryReady ? "librarySearch" : "navOutline");
  });
  $("openOutline").addEventListener("click", function () {
    showNavigation("outline");
    openPanel("workspaceDialog", "navOutline");
  });
  $("navArticles").addEventListener("click", function () { showNavigation("articles"); });
  $("navOutline").addEventListener("click", function () { showNavigation("outline"); });

  function showSettings(section) {
    ["Appearance", "Review", "Library"].forEach(function (name) {
      $("settings" + name + "Panel").hidden = name !== section;
      $("settings" + name).setAttribute("aria-pressed", name === section ? "true" : "false");
    });
  }
  ["Appearance", "Review", "Library"].forEach(function (section) {
    $("settings" + section).addEventListener("click", function () { showSettings(section); });
  });
  $("openPreferences").addEventListener("click", function () {
    showSettings("Appearance");
    openPanel("preferencesDialog", "themeSel");
  });
  $("openReviewMetrics").addEventListener("click", function () { openPanel("metricsDialog"); });
  $("categoryFilter").addEventListener("change", function () {
    activeCatFilter = $("categoryFilter").value;
    activeNote = null;
    if (lastAnalysis) {
      renderIssues(lastAnalysis);
      renderBackdrop(editor.value, lastAnalysis);
    }
  });
  $("openRules").addEventListener("click", function () {
    showSettings("Review");
    openPanel("preferencesDialog", "profileSel");
  });
  $("openMetrics").addEventListener("click", function () { openPanel("metricsDialog"); });
  $("reviewOptions").addEventListener("click", function () { openPanel("reviewOptionsDialog"); });
  document.querySelectorAll("[data-close]").forEach(function (button) {
    button.addEventListener("click", function () { closePanel(button.dataset.close); });
  });
  ["workspaceDialog", "preferencesDialog", "metricsDialog", "reviewOptionsDialog"].forEach(function (id) {
    $(id).addEventListener("cancel", function (e) { e.preventDefault(); closePanel(id); });
  });
  $("leaveDialog").addEventListener("cancel", function (e) { e.preventDefault(); finishLeave("keep"); });
  function finishLeave(choice) {
    if (!leaveResolve) return;
    var resolve = leaveResolve;
    leaveResolve = null;
    closePanel("leaveDialog");
    resolve(choice);
  }
  $("leaveKeep").addEventListener("click", function () { finishLeave("keep"); });
  $("leaveDiscard").addEventListener("click", function () { finishLeave("discard"); });
  $("leaveSave").addEventListener("click", function () { finishLeave("save"); });
  function chooseLeave(message, variant) {
    if (leaveResolve) return Promise.resolve("keep");
    var preferences = variant === "preferences";
    $("leaveHeading").textContent = preferences ? "Preferences could not be saved" : "Keep this writing?";
    $("leaveKeep").textContent = "Keep working";
    $("leaveSave").textContent = preferences ? "Retry saving preferences" : "Save to library";
    $("leaveDiscard").textContent = preferences ? "Exit without saving preferences" : "Discard unsaved changes";
    $("leaveMessage").textContent = message;
    $("leaveSave").hidden = !preferences && (prefs.privateSession || !libraryReady);
    return new Promise(function (resolve) {
      leaveResolve = resolve;
      openPanel("leaveDialog", "leaveKeep");
    });
  }
  $("allNotes").addEventListener("click", function () {
    findingsLimit = 50;
    issuesEl.hidden = true;
    $("findingsView").hidden = false;
    renderFindings();
    $("findingGroup").focus();
  });
  $("closeFindings").addEventListener("click", function () {
    closeFindings();
    issuesEl.focus();
  });
  $("findingGroup").value = "remaining";
  $("findingGroup").addEventListener("change", function () {
    findingsLimit = 50;
    activeNote = null;
    if (lastAnalysis) {
      renderIssues(lastAnalysis);
      renderBackdrop(editor.value, lastAnalysis);
    }
  });
  $("loadMoreNotes").addEventListener("click", function () {
    var first = findingsLimit;
    findingsLimit += 50;
    renderFindings();
    var next = $("finding-" + first);
    if (next) next.focus();
  });
  $("reviewerSel").addEventListener("change", function () {
    reviewer = $("reviewerSel").value;
    activeCatFilter = "all";
    $("categoryFilter").value = "all";
    activeNote = null;
    $("findingGroup").value = "remaining";
    closeFindings();
    if (lastAnalysis) {
      renderIssues(lastAnalysis);
      renderBackdrop(editor.value, lastAnalysis);
    }
    rememberWorkspace();
  });
  $("resetDismissals").addEventListener("click", function () {
    if (transitioning || closePending || editorialProblem(state)) return;
    if (!window.confirm("Reset dismissal decisions for this article? All dismissed notes will return.")) return;
    if (Engine.edEnsure) Engine.edEnsure(state).keeps = [];
    state.dismissedNotes = [];
    editorialChanged();
    if (lastAnalysis) {
      renderIssues(lastAnalysis);
      renderBackdrop(editor.value, lastAnalysis);
    }
    if (editorialDesk) editorialDesk.render();
    srStatus.textContent = "Dismissal decisions reset.";
  });

  // UI state is kept in preferences, separately from prose and modification dates.
  var initializing = true;
  function sanitizeWorkspace(value) {
    var out = { activeId: "", positions: {} };
    if (!value || typeof value !== "object") return out;
    if (typeof value.activeId === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(value.activeId)) {
      out.activeId = value.activeId;
    }
    if (value.positions && typeof value.positions === "object") {
      Object.keys(value.positions).slice(-1000).forEach(function (id) {
        if (!/^[a-zA-Z0-9-]{1,100}$/.test(id)) return;
        var p = value.positions[id];
        if (!p || typeof p !== "object") return;
        var next = {};
        ["start", "end", "scroll", "page", "anchor", "reviewFrom"].forEach(function (k) {
          if (Number.isFinite(p[k]) && p[k] >= 0) next[k] = Math.min(p[k], 100000000);
        });
        next.reading = p.reading === true;
        next.review = p.review === "review" ? "review" : "write";
        next.reviewer = ["structure", "proofread"].includes(p.reviewer) ? p.reviewer : "clarity";
        out.positions[id] = next;
      });
    }
    return out;
  }
  function queueNativePreferences(value) {
    var snapshot = presentationPrefs(value), epoch = persistenceEpoch;
    var job = saveQueue.then(function () {
      if (prefs.privateSession || epoch !== persistenceEpoch) return;
      return tauri().savePrefs(snapshot);
    });
    saveQueue = job.then(function () {}, function () {});
    return job;
  }
  var preferencesStatusRevision = 0;
  function preferenceStatus(message, failed) {
    $("preferencesStatus").textContent = message;
    $("preferencesStatus").setAttribute("data-failed", failed ? "true" : "false");
  }
  function schedulePrefs() {
    if (initializing) return;
    if (prefs.privateSession) {
      preferenceStatus("Private session: changes are temporary and are not saved.");
      return;
    }
    if (loadFailed) {
      preferenceStatus("Settings cannot be saved while the library is unavailable.", true);
      return;
    }
    if (clearing || importing || closePending) return;
    localDataCleared = false;
    var epoch = persistenceEpoch, statusRevision = ++preferencesStatusRevision;
    preferenceStatus("Saving settings…");
    function saved() {
      if (!prefs.privateSession && epoch === persistenceEpoch && statusRevision === preferencesStatusRevision) {
        preferenceStatus("Settings saved on this device.");
        clearStorageNotice("preferences");
      }
    }
    function failed() {
      if (prefs.privateSession || epoch !== persistenceEpoch || statusRevision !== preferencesStatusRevision) return;
      preferenceStatus("Settings could not be saved. Try changing a setting again. Your article is kept separately.", true);
      showStorageNotice("Preferences could not be saved. Your article is kept separately.", "preferences");
    }
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(function () {
      if (prefs.privateSession || clearing || importing || closePending || epoch !== persistenceEpoch) return;
      if (tauri() && tauri().savePrefs) {
        var job = saveQueue.then(function () {
          if (prefs.privateSession) return;
          return tauri().savePrefs(presentationPrefs());
        }).then(saved, failed);
        saveQueue = job;
      } else {
        try {
          localStorage.setItem(LS_PREFS, JSON.stringify(presentationPrefs()));
          saved();
        } catch (e) {
          failed();
        }
      }
    }, 200);
  }
  function readingAnchor() {
    var nodes = $("readingPreview").querySelectorAll("[data-from]");
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getBoundingClientRect().bottom > 88) return Number(nodes[i].dataset.from);
    }
    return editor.selectionStart || 0;
  }
  function rememberWorkspace() {
    if (initializing || !state || prefs.privateSession || clearing || importing) return;
    prefs.workspace = sanitizeWorkspace(prefs.workspace);
    prefs.workspace.activeId = state.id;
    prefs.workspace.positions[state.id] = {
      start: editor.selectionStart || 0,
      end: editor.selectionEnd || 0,
      scroll: editor.scrollTop || 0,
      page: window.scrollY || 0,
      anchor: previewOpen ? readingAnchor() : editor.selectionStart || 0,
      reading: previewOpen,
      review: prefs.review,
      reviewer: reviewer,
      reviewFrom: activeNote ? activeNote.from : editor.selectionStart || 0
    };
    schedulePrefs();
  }
  function restoreWorkspace() {
    var p = prefs.workspace && prefs.workspace.positions[state.id];
    if (p) {
      prefs.review = p.review || "write";
      document.body.dataset.review = prefs.review;
      $("reviewInspector").hidden = prefs.review !== "review";
      $("viewWrite").setAttribute("aria-pressed", prefs.review === "write" ? "true" : "false");
      $("viewReview").setAttribute("aria-pressed", prefs.review === "review" ? "true" : "false");
      editor.setSelectionRange(Math.min(p.start || 0, editor.value.length), Math.min(p.end || p.start || 0, editor.value.length));
      editor.scrollTop = p.scroll || 0;
      reviewer = p.reviewer || "clarity";
      $("reviewerSel").value = reviewer;
      activeNote = { from: p.reviewFrom || p.start || 0, ruleId: "", exactText: "" };
      if (window.scrollTo) window.scrollTo(0, p.page || 0);
    } else {
      editor.setSelectionRange(0, 0);
      editor.scrollTop = 0;
      reviewer = "clarity";
      $("reviewerSel").value = reviewer;
      activeNote = null;
    }
    prefs.workspace = sanitizeWorkspace(prefs.workspace);
    prefs.workspace.activeId = state.id;
    syncScroll();
    if (p && p.reading) {
      editor.setSelectionRange(Math.min(p.anchor || 0, editor.value.length), Math.min(p.anchor || 0, editor.value.length));
      $("viewPreview").click();
      scrollReadingTo(p.anchor || 0);
    }
  }
  ["select","keyup","mouseup","scroll","blur"].forEach(function(type){editor.addEventListener(type,function(){if(clearing) return;var epoch=persistenceEpoch;clearTimeout(workspaceTimer);workspaceTimer=setTimeout(function(){if(epoch===persistenceEpoch) rememberWorkspace();},100);});});
  window.addEventListener("scroll",function(){if(clearing) return;var epoch=persistenceEpoch;clearTimeout(workspaceTimer);workspaceTimer=setTimeout(function(){if(epoch===persistenceEpoch) rememberWorkspace();},150);});
  window.addEventListener("resize",function(){if(prefs.review==="review" && activeNote && !previewOpen) scrollToOffset(activeNote.from);});

  // ---------- init ----------
  function init() {
    editor.disabled = true; $("docTitle").disabled = true; $("btnNew").disabled = true; $("btnOpen").disabled = true;
    var loaded = null;
    try { loaded = store.load(); } catch (e) { loaded = null; }
    // Tauri loadDoc is async (IPC promise); web load is sync.
    if (loaded && typeof loaded.then === "function") {
      loaded.then(function (v) { initWith(v); }, function () { loadFailed = true; initWith(null); setLibraryUnavailable(); copyNote.textContent = "Library could not be loaded. Export any new writing or retry the original location."; setSaveState("Library unavailable — changes will not be saved"); });
    } else {
      initWith(loaded);
    }
  }

  function initWith(loaded) {
    if (tauri() && tauri().library && loaded && Array.isArray(loaded.articles)) {
      articles = loaded.articles.map(cleanArticle);
      libraryReady = true;
      var wanted=loaded.prefs && loaded.prefs.workspace && loaded.prefs.workspace.activeId;
      var active=articles.find(function(a){return a.id===wanted && !a.trashedAt;}) || articles.filter(function(a){return !a.trashedAt;}).sort(function(a,b){return b.updatedAt.localeCompare(a.updatedAt);})[0];
      loaded.doc = active || freshDoc();
      $("libraryPanel").hidden = false;
      $("portableLibrary").hidden=true;
      $("saveLocation").textContent=loaded.location ? "Saved in: "+loaded.location : "Saved on this device in the selected library folder.";
      renderLibrary();
    }
    if (loaded && loaded.needs_folder && tauri() && tauri().chooseFolder) {
      tauri().chooseFolder().then(function (path) {
        initWith(Object.assign({}, loaded, { needs_folder: false }));
        if (path) scheduleSave();
        else copyNote.textContent = "Folder not selected. Autosave will use app storage for now; choose a folder on next launch.";
      }, function () {
        initWith(Object.assign({}, loaded, { needs_folder: false }));
        copyNote.textContent = "Folder selection failed. Autosave will use app storage for now.";
      });
      return;
    }
    editor.disabled = false; $("docTitle").disabled = false; $("btnNew").disabled = false; $("btnOpen").disabled = false;
    var startupFailed = false;
    function startupStep(fn) {
      try { fn(); }
      catch (e) { startupFailed = true; }
    }
    var wasRecovered = !!(loaded && loaded.recovered);
    var wasCorrupt = !!(loaded && loaded.corrupt);
    if (loaded && loaded.prefs) {
      startupStep(function () {
        prefs = sanitizePrefs(loaded.prefs);
        delete prefs.replyMode; // removed with Email mode
      });
    }
    if (loaded && loaded.doc && typeof loaded.doc.body === "string") {
      startupStep(function () {
        state = cleanArticle(loaded.doc);
        state.modeId = normalizeMode(state.modeId);
        delete state.subject;
        if (!state.ruleOverrides || typeof state.ruleOverrides !== "object" || Array.isArray(state.ruleOverrides)) state.ruleOverrides = {};
        if (!Array.isArray(state.ignoredTerms)) state.ignoredTerms = [];
        if (!Array.isArray(state.personalWords)) state.personalWords = [];
        migrateLegacyRuleOverrides();
        if (!Array.isArray(state.ignoredRuleIds)) state.ignoredRuleIds = [];
      });
    }
    if(loaded && loaded.doc)acknowledgeEditorial(state);
    startupStep(prepareEditorial);
    startupStep(loadReviewSettings);
    startupStep(applyPrefs);
    // Keep the editor's default font available even if an unrelated
    // preference control fails while applying saved preferences.
    startupStep(function () {
      if (!document.body.dataset.font) document.body.dataset.font = prefs.fontFamily || "serif";
    });
    startupStep(function () { setReview(prefs.review === "review" ? "review" : "write"); });
    startupStep(function () {
      canonicalUndo=[state.body];canonicalUndoIndex=0;pendingCanonicalEdit=null;
      editor.value = displayText(state.body || "");
      $("docTitle").value = state.title || "";
      $("ignoredTerms").value = state.ignoredTerms.join(", ");
      $("personalWords").value = state.personalWords.join(", ");
      dirty = false;
    });
    // These controls initialize independently so a failure applying fonts
    // or restoring document fields cannot leave either rule panel empty.
    startupStep(renderProfileControls);
    startupStep(updateCustomNote);
    startupStep(renderIgnoredRules);
    startupStep(updateSampleVisibility);
    if (wasRecovered) {
      dirty = true; // re-save the recovered draft over the bad main slot
      setSaveState("Recovered from backup");
      copyNote.textContent = "Recovered your draft from a local backup — the main save was unreadable. Download a copy to be safe.";
      scheduleSave();
    } else if (wasCorrupt || !storageOK) {
      setSaveState(storageMsg || "Saved data unreadable");
      copyNote.textContent = storageMsg || "Saved data unreadable. Download a copy before writing.";
    }
    else if (prefs.privateSession) setSaveState("Private session — not saved");
    else setSaveState(loaded && loaded.doc ? "Saved" : "Ready");
    if(editorialProblem(state))setSaveState("Saving blocked — export the complete working copy. "+editorialProblem(state));
    startupStep(restoreWorkspace);
    initializing=false;
    schedulePrefs();
    startupStep(syncScroll);
    startupStep(runAnalysis);
    if (startupFailed) {
      copyNote.textContent = "Some preferences or controls could not be initialized. Keyboard shortcuts remain available.";
    }
  }

  // Prefs from storage are untrusted input: keep known keys, sane ranges.
  function sanitizePrefs(p) {
    var out = {};
    var allow = ["theme", "fontSize", "fontFamily", "lineHeight", "wpm", "review", "privateSession", "autosave", "includeQuotes", "includeHeader", "exportHeadline", "workspace", "activeProfile", "profiles", "proofreadingDialect", "spelling", "grammar"];
    for (var i = 0; i < allow.length; i++) {
      if (p[allow[i]] !== undefined) out[allow[i]] = p[allow[i]];
    }
    if (["system", "light", "dark"].indexOf(out.theme) === -1) delete out.theme;
    if (!Number.isFinite(out.fontSize) || out.fontSize < 13 || out.fontSize > 24) delete out.fontSize;
    if (["system", "serif", "mono"].indexOf(out.fontFamily) === -1) delete out.fontFamily;
    if (!Number.isFinite(out.lineHeight) || out.lineHeight < 1.2 || out.lineHeight > 2.5) delete out.lineHeight;
    if (!Number.isFinite(out.wpm) || out.wpm < 100 || out.wpm > 400) delete out.wpm;
    if (out.review !== "write" && out.review !== "review") delete out.review;
    ["autosave", "privateSession", "includeQuotes", "includeHeader", "exportHeadline", "spelling", "grammar"].forEach(function (k) { if (typeof out[k] !== "boolean") delete out[k]; });
    if (["american", "british", "australian", "canadian", "indian"].indexOf(out.proofreadingDialect) < 0) delete out.proofreadingDialect;
    if (out.activeProfile !== "clear" && out.activeProfile !== "essay") out.activeProfile = "clear";
    if (!out.profiles || typeof out.profiles !== "object" || Array.isArray(out.profiles)) out.profiles = {};
    ["clear", "essay"].forEach(function (id) {
      var p = out.profiles[id]; if (!p || typeof p !== "object" || Array.isArray(p)) { delete out.profiles[id]; return; }
      Object.keys(PROFILE_RANGES).forEach(function (k) {
        var r = PROFILE_RANGES[k];
        if (!Number.isFinite(p[k]) || p[k] < r[0] || p[k] > r[1]) delete p[k];
      });
      if (p.rules && typeof p.rules === "object" && !Array.isArray(p.rules)) {
        var clean = {}; KNOWN_RULES.concat(["hedge"]).forEach(function (k) { var v=p.rules[k]; if (v === true || v === false || v === "normal" || v === "strict" || (k === "hedge" && (v === "off" || v === "note"))) clean[k]=v; }); p.rules=clean;
      } else delete p.rules;
      if (p.yellowWords && p.redWords && p.redWords < p.yellowWords) { delete p.yellowWords; delete p.redWords; }
      if (p.yellowGrade && p.redGrade && p.redGrade < p.yellowGrade) { delete p.yellowGrade; delete p.redGrade; }
    });
    out.workspace = sanitizeWorkspace(out.workspace || prefs.workspace);
    return Object.assign({}, prefs, out);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

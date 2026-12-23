/* blunted UI — dependency-free. Expects window.BluntedDOM, window.BluntedEngine,
   and window.BluntedWorkerBoot (all inlined by scripts/build.mjs).
   No network, no clipboard/FS access except on explicit user actions. */
(() => {
  "use strict";
  var Engine = window.BluntedEngine;
  var D = window.BluntedDOM, $ = D.$, on = D.on, add = D.add;

  function defaultPersonal() {
    return {
      identity: { displayName: "", byline: "", handle: "", ghostAuthorEmail: "" },
      voice: { avoidWords: [], customReplacements: [] },
      formatting: { quoteStyle: "ignore", emDashSpacing: "ignore", listMarker: "ignore", oxfordComma: "ignore" },
      snippets: { signOffs: [], ctas: [] },
      defaultTargetId: "general",
    };
  }

  var editor = $("editor"), backdrop = $("backdrop"), editorWrap = $("editorWrap");
  var issuesEl = $("issues"), issueCount = $("issueCount");
  var gradeMain = $("gradeMain"), gradeSub = $("gradeSub"), detailsList = $("detailsList");
  var statusWords = $("statusWords"), statusGrade = $("statusGrade"), statusSent = $("statusSent"),
      statusTime = $("statusTime"), statusSave = $("statusSave");
  var copyNote = $("copyNote"), srStatus = $("srStatus");
  var storageNotice = null, noticeTimer = null;
  function showNotice(message) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
    copyNote.textContent = message;
    if (message && (!storageNotice || storageNotice.message !== message)) {
      noticeTimer = setTimeout(() => {
        noticeTimer = null;
        if (copyNote.textContent === message && (!storageNotice || storageNotice.message !== message)) {
          copyNote.textContent = "";
        }
      }, 4000);
    }
  }
  function showStorageNotice(message, kind) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
    storageNotice = {message:message, kind:kind};
    copyNote.textContent = message;
  }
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
  var prefs = { theme: "system", fontSize: 16, fontFamily: "serif", lineHeight: 1.8, wpm: 200, review: "write", privateSession: false, autosave: true, includeQuotes: false, exportHeadline: true, workspace: { activeId: "", positions: {} }, activeProfile: "clear", profiles: {}, personal: defaultPersonal(), proofreadingDialect: "american", spelling: true, grammar: true };
  var articles = [], libraryReady = false, loadFailed = false, transitioning = false;
  var saveQueue = Promise.resolve(), pendingRestore = null, previewOpen = false;
  var clearing = false, persistenceEpoch = 0, restoreReadRevision = 0, closePending = false, importing = false, localDataCleared = false;
  var editorialBlocked = "", editorialSources = {}, savedCheckpoints = {}, deskSelection = null, cutPreview = null, editorialDesk = null;
  var platformUI = null, publishUI = null, publishing = false;
  var reviewer = "clarity", activeNote = null, findingsLimit = 50;
  var panelOpener = null, panelOpeners = {}, prefsTimer = null, leaveResolve = null, workspaceTimer = null;
  var dirty = false, editSeq = 0, statusUpdatedByInput = false, lastWorkspaceKey = "";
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
  on(document, "keydown", (e) => {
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
    if (mod && e.key === ",") {
      e.preventDefault();
      var openPref = $("openPreferences");
      if (openPref && openPref.click) openPref.click();
      return;
    }
    if (mod && e.shiftKey && (e.key === "t" || e.key === "T")) {
      if (platformUI) { e.preventDefault(); platformUI.openPlatformPicker(); }
      return;
    }
    if (mod && e.shiftKey && (e.key === "p" || e.key === "P")) {
      if (publishUI) { e.preventDefault(); publishUI.openPublish("publish"); }
      return;
    }
    if (mod && e.key === "Enter") {
      if (platformUI && !platformUI.isGeneral() && platformUI.currentTarget().multipart && platformUI.currentTarget().multipart.enabled && document.activeElement === editor) {
        e.preventDefault();
        platformUI.insertThreadBreak();
      }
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
    load: () => {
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
    save: (options) => {
      if (clearing) return Promise.resolve(false);
      if (editorialProblem(state)) { setSaveState("Saving blocked — export the complete working copy. " + editorialProblem(state)); return Promise.resolve(false); }
      if (!prefs.autosave && !(options && options.force)) { setSaveState("Autosave off"); return Promise.resolve(false); }
      if (prefs.privateSession) { setSaveState("Private session — not saved"); return Promise.resolve(false); }
      var t = tauri();
      if (loadFailed || !libraryReady && t && t.library) { setSaveState("Storage unavailable — export your article"); return Promise.resolve(false); }
      var saveSeq = editSeq;
      var payload = JSON.parse(JSON.stringify({ doc: state, prefs: presentationPrefs() })), saveEpoch=persistenceEpoch;
      if (t && t.saveDoc) {
        setSaveState("Saving…");
        var job = saveQueue.then(() => { if(prefs.privateSession || saveEpoch!==persistenceEpoch)return {skipped:true}; return t.saveDoc(payload); }).then((result) => {
          if(result && result.skipped)return false;
          $("libraryRecovery").hidden = true;
          var i = articles.findIndex((a) => { return a.id === payload.doc.id; });
          if (i < 0) articles.push(payload.doc); else articles[i] = payload.doc;
          if (state.id === payload.doc.id && editSeq === saveSeq && state.body === payload.doc.body && state.title === payload.doc.title && state.updatedAt === payload.doc.updatedAt) { setSaveState("Saved"); dirty = false; }
          acknowledgeEditorial(payload.doc);
          if (result && result.preferencesSaved === false) showStorageNotice("Your article was saved, but preferences could not be saved.", "preferences");
          else clearStorageNotice("preferences");
          if (!$("workspaceDialog").hidden && document.activeElement === editor) renderLibrary();
          return true;
        }, (error) => {
          setLibraryUnavailable(false); setSaveState("Saving failed — export your article to keep a copy.");
          var reason = typeof error === "string" ? error : error && error.message;
          if (reason) $("libraryRecoveryMessage").textContent += " Details: " + String(reason).slice(0, 350);
          return false;
        });
        saveQueue = job.then(() => {});
        return job;
      }
      try {
        // Read and validate history before any write. Main replacement is the
        // durability boundary: never rotate over a recovered backup before it.
        var previous = [];
        [LS_DOC].concat(LS_BACKUPS).forEach((key) => {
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
    clear: () => {
      var t = tauri();
      if (t && t.clearAll) return t.clearAll();
      var removed = [], absent = [], failed = [], unknown = [];
      [LS_DOC, LS_PREFS].concat(LS_BACKUPS, ["blunted.backup.v1", "blunted.platforms.v1", "blunted.profiles.v1", "blunted.profiles.backup.v1"]).forEach((key) => {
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
  on($("exportUnavailableArticle"), "click", () => { exportWorkingCopy(); });
  on($("retryLibrary"), "click", async () => {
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
    var engineTag = document.getElementById("blunted-engine");
    if (window.Worker && window.Blob && window.BluntedWorkerBoot && engineTag) {
      var workerBlobUrl = URL.createObjectURL(new Blob([engineTag.textContent, "\n", window.BluntedWorkerBoot], { type: "text/javascript" }));
      worker = new Worker(workerBlobUrl);
      if (URL.revokeObjectURL) URL.revokeObjectURL(workerBlobUrl);
      workerOK = true;
      worker.onmessage = (e) => {
        var d = e.data || {};
        if (d.rev !== lastWorkerRev || d.rev !== currentRev) return; // stale
        if (analysisFailureRev === d.rev) return;
        if (!d.ok) { failAnalysis(d.rev); return; }
        try { receiveAnalysis(d.result); } catch (err) { failAnalysis(d.rev); }
      };
      worker.onerror = () => {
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

  function buildVoiceConfig() {
    var p = prefs.personal || defaultPersonal();
    var artRs = (state.reviewSettings && typeof state.reviewSettings === "object") ? state.reviewSettings : {};
    var av = (artRs.voice && typeof artRs.voice === "object") ? artRs.voice : {};
    var af = (artRs.formatting && typeof artRs.formatting === "object") ? artRs.formatting : {};
    var vc = {
      avoidWords: Array.isArray(av.avoidWords) ? av.avoidWords : ((p.voice && p.voice.avoidWords) || []),
      customReplacements: Array.isArray(av.customReplacements) ? av.customReplacements : ((p.voice && p.voice.customReplacements) || []),
      formatting: Object.assign({}, p.formatting || {}, af),
    };
    return vc;
  }

  function hasVoiceRules(vc) {
    if (!vc) return false;
    if (Array.isArray(vc.avoidWords) && vc.avoidWords.length) return true;
    if (Array.isArray(vc.customReplacements) && vc.customReplacements.length) return true;
    var fmt = vc.formatting || {};
    return (
      (fmt.quoteStyle && fmt.quoteStyle !== "ignore") ||
      (fmt.emDashSpacing && fmt.emDashSpacing !== "ignore") ||
      (fmt.listMarker && fmt.listMarker !== "ignore") ||
      (fmt.oxfordComma && fmt.oxfordComma !== "ignore")
    );
  }

  function buildAnalysisRequest(rev) {
    var pTarget = platformUI ? platformUI.currentTarget() : null;
    var isNonGen = pTarget && pTarget.id !== "general";
    var scanOpts = isNonGen ? platformUI.getScanOptions() : null;
    var overrides = buildOverrides();
    if (isNonGen && state.platform && state.platform.formatOptions && state.platform.formatOptions.applyClarityDefaults && pTarget.clarityDefaults) {
      overrides = Object.assign({}, pTarget.clarityDefaults, overrides);
    }
    var req = {
      text: editor.value, title: state.title, mode: prefs.activeProfile || SINGLE_MODE,
      overrides: overrides, ignoredTerms: state.ignoredTerms, personalWords: state.personalWords,
      ignoredRuleIds: state.ignoredRuleIds,
      textRevision: rev,
    };
    var vc = buildVoiceConfig();
    if (hasVoiceRules(vc)) req.voiceConfig = vc;
    if (isNonGen) {
      req.scanOptions = scanOpts;
      req.suppressLegacyCharBudget = Boolean(pTarget.counting && pTarget.counting.max > 0);
      req.platform = state.platform;
    }
    return req;
  }

  function runAnalysis() {
    currentRev += 1;
    var rev = currentRev;
    updateLargeDocNotice();
    var req = buildAnalysisRequest(rev);
    if (workerOK && worker) {
      lastWorkerRev = rev;
      try { worker.postMessage(req); } catch (e) { workerOK = false; analyzeMainThread(req, rev); }
      // safety: if worker silent for 2s, fall back (still render worker if it arrives later with newer rev)
      setTimeout(() => {
        if (rev !== currentRev || analysisFailureRev === rev || lastAnalysis && lastAnalysis.textRevision >= rev) return;
        analyzeMainThread(req, rev);
      }, 2000);
    } else {
      analyzeMainThread(req, rev);
    }
  }

  function analyzeMainThread(req, rev) {
    rev = rev || currentRev;
    req = req || buildAnalysisRequest(rev);
    if (rev !== currentRev || analysisFailureRev === rev) return;
    try {
      var r = Engine.analyze(req);
      if (Engine.structureReport) r.structure = Engine.structureReport(req.text, r.config.paragraphWords, !!req.title, req.scanOptions || {});
      if (req.platform && req.platform.targetId && req.platform.targetId !== "general" && Engine.evaluatePlatform) {
        var pr = Engine.evaluatePlatform({
          text: req.text || "",
          title: req.title || "",
          platform: req.platform,
          analysis: r,
          ignoredRuleIds: req.ignoredRuleIds || [],
        });
        if (pr) r.platform = pr;
      }
      if (rev !== currentRev) return;
      receiveAnalysis(r);
    } catch (e) { failAnalysis(rev); }
  }

  function receiveAnalysis(r) {
    if (r.textRevision !== currentRev || analysisFailureRev === currentRev) return;
    renderAnalysis(r);
  }

  function containsFocus(region, focused) {
    if (!region || !focused) return false;
    return region === focused || (region.contains ? region.contains(focused) : Array.prototype.some.call(region.children || [], (child) => { return containsFocus(child, focused); }));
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
    ["gradeMain", "gradeSub", "statusGrade", "statusSent", "statusTime", "detailsList", "versionLine", "issueCount", "issuePosition"].forEach((id) => { $(id).textContent = ""; });
    $("gradeMeter").hidden = true; $("gradeMeterLbl").hidden = true;
    ["prevIssue", "nextIssue", "allNotes"].forEach((id) => { $(id).disabled = true; });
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
  function presentationPrefs(value){var copy=JSON.parse(JSON.stringify(value||prefs));reviewSettingKeys.forEach((k) =>{delete copy[k];});return copy;}
  function captureReviewSettings(){
    if(editorialProblem(state))return;
    var prev=state.reviewSettings||{};
    state.reviewSettings={};reviewSettingKeys.forEach((k) =>{state.reviewSettings[k]=JSON.parse(JSON.stringify(prefs[k]));});
    ["voice","formatting"].forEach((k) =>{if(prev[k]&&typeof prev[k]==="object"&&!Array.isArray(prev[k]))state.reviewSettings[k]=JSON.parse(JSON.stringify(prev[k]));});
    state.modeId=prefs.activeProfile;editorialChanged();
  }
  function loadReviewSettings(){
    if(editorialProblem(state)) return;
    var defaults={activeProfile:normalizeMode(state.modeId),profiles:{},spelling:true,grammar:true,proofreadingDialect:"american",includeQuotes:false};
    if(state.reviewSettings===undefined && initializing)reviewSettingKeys.forEach((k) =>{defaults[k]=JSON.parse(JSON.stringify(prefs[k]));});
    state.reviewSettings=Object.assign(defaults,state.reviewSettings||{});
    reviewSettingKeys.forEach((k) =>{prefs[k]=JSON.parse(JSON.stringify(state.reviewSettings[k]));});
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
    ["targetGrade", "yellowWords", "redWords", "yellowGrade", "redGrade", "minGradeWords"].forEach((k) => { $(k).value = cfg[k]; });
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
    Object.keys(state.ruleOverrides).forEach((key) => { if (key in rules) rules[key] = state.ruleOverrides[key]; });
    prefs.profiles[id].rules = rules;
    state.reviewSettings=state.reviewSettings||{};state.reviewSettings.profiles=JSON.parse(JSON.stringify(prefs.profiles));
  }

  // ---------- rendering ----------

  function ensureDismissalKeys(r) {
    if (!r || r._dismissalIdentified || !Engine.dismissalKey) return;
    r._dismissalIdentified = true;
    var text = editor.value;
    var dismissalCache = Engine.createDismissalCache ? Engine.createDismissalCache(text) : null;
    function identify(list, prefix) {
      var counts = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        var base = prefix + Engine.dismissalKey(it, text, dismissalCache);
        var ordinal = counts[base] || 0;
        counts[base] = ordinal + 1;
        it._legacyDismissalKey = base;
        it._dismissalKey = base + "|" + ordinal;
      }
    }
    identify(r.issues, "clarity:");
    identify((r.structure && r.structure.issues) || [], "structure:");
  }

  function renderAnalysis(r) {
    if (r.textRevision !== currentRev || analysisFailureRev === currentRev) return;
    $("allNotes").disabled = false;
    lastAnalysis = r;
    if (Engine.dismissalKey && state.dismissedNotes && state.dismissedNotes.length > 0 && Engine.edEnsure && !editorialProblem(state)) {
      ensureDismissalKeys(r);
      var editorial = Engine.edEnsure(state), allIssues = r.issues.concat((r.structure && r.structure.issues) || []);
      var legacy = state.dismissedNotes, remainingLegacy = [];
      legacy.forEach((key) => {
        var matches = allIssues.filter((i) => { return i.to > i.from && (i._legacyDismissalKey === key || i._dismissalKey === key); });
        if (!matches.length) { remainingLegacy.push(key); return; }
        var a = Engine.edAnchor(state.body, sourceOffset(matches[0].from), sourceOffset(matches[0].to));
        if (matches.length !== 1 || /\|[0-9]+$/.test(key)) { a.detached = true; a.before = "\u0000Unresolved legacy occurrence"; a.after = ""; }
        editorial.keeps.push(newRecord({ ruleId: matches[0].ruleId, anchor: a, legacyKey: key }));
        dirty = true;
      });
      state.dismissedNotes = remainingLegacy;
    }
    var pOpt = $("reviewerPlatformOpt");
    if (pOpt) {
      var hasPlatform = Boolean(r.platform);
      pOpt.hidden = !hasPlatform;
      if (!hasPlatform && reviewer === "platform") {
        reviewer = "clarity";
        $("reviewerSel").value = "clarity";
      } else if (hasPlatform) {
        pOpt.textContent = "Platform (" + (r.platform.target.shortLabel || r.platform.target.name) + ")";
      }
    }
    renderOutline(r.structure);
    renderScore(r);
    renderIssues(r);
    renderBackdrop(editor.value, r);
    if (platformUI) {
      platformUI.updateContextStripCount(r);
      platformUI.updateStatusBar(r);
      platformUI.scheduleOverlay(r);
    }
    if (dirty) scheduleSave();
    clearTimeout(announceTimer);
    announceTimer = setTimeout(announceStatus, 800);
  }

  function renderBackdrop(text, r) {
    if (prefs.review !== "review" && document.body.dataset.platformOverlay !== "true") {
      if (backdrop.textContent) backdrop.textContent = "";
      return;
    }
    if (!activeNote || prefs.review !== "review" || previewOpen) {
      backdrop.textContent = text;
      return;
    }
    var from = activeNote.from, to = activeNote.to;
    var frag = document.createDocumentFragment();
    frag.appendChild(document.createTextNode(text.slice(0, from)));
    var mark = document.createElement("span");
    mark.className = "active-mark";
    mark.textContent = text.slice(from, to);
    frag.appendChild(mark);
    frag.appendChild(document.createTextNode(text.slice(to) + "\u200b"));
    backdrop.textContent = "";
    backdrop.appendChild(frag);
    syncScroll();
  }

  function countProseWords(text) {
    if (!text) return 0;
    if (Engine.countWords) return Engine.countWords(text);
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
    var next;
    if (!previewOpen && end > start) {
      var selected = countProseWords((editor.value || "").slice(start, end));
      next = selected + " of " + total + (total === 1 ? " word" : " words");
    } else {
      next = total + (total === 1 ? " word" : " words");
    }
    if (statusWords.textContent !== next) statusWords.textContent = next;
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
      add(detailsList, "dt", rows[i][0]);
      add(detailsList, "dd", rows[i][1]);
    }
    var warns = r.warnings.map((w) => { return w.message; }).join(" ");
    if (warns) {
      add(detailsList, "dt", "Notes");
      add(detailsList, "dd", warns);
    }
    $("versionLine").textContent = "Engine " + r.engineVersion + " · config v" + r.configVersion + (r.config.customized ? " · preset customized" : "") + ". Syllable metrics approximate.";
  }

  var CAT_LABEL = {
    platform: "Platform",
    voice: "Voice & formatting",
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
    "voice:avoid-word": "Avoid word (profile)",
    "voice:custom-replacement": "House-style replacement",
    "format:quote-style": "Quote style",
    "format:em-dash-spacing": "Em-dash spacing",
    "format:list-marker": "Bullet list marker",
    "format:oxford-comma": "Oxford comma",
  };

  function ruleLabel(ruleId) {
    return !ruleId ? "Unknown rule" : (RULE_DISPLAY_LABELS[ruleId] || ruleId);
  }

  function restoreIgnoredRule(ruleId) {
    if (transitioning || closePending || composing || editorialProblem(state)) return;
    state.ignoredRuleIds = (state.ignoredRuleIds || []).filter((id) => { return id !== ruleId; });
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
    [reviewList, settingsList].forEach((listEl) => {
      if (!listEl) return;
      listEl.textContent = "";
      if (!rules.length) {
        if (listEl === settingsList) add(listEl, "li", "No rules are ignored for this article.", "muted");
        return;
      }
      rules.forEach((ruleId) => {
        var li = D.el("li"), label = ruleLabel(ruleId);
        add(li, "span", label);
        D.btn(li, null, "Restore", null, () => { restoreIgnoredRule(ruleId); }).setAttribute("aria-label", "Restore rule " + label);
        listEl.appendChild(li);
      });
    });
  }

  function renderCategoryPills(r, unfilteredList) {
    var box = $("reviewCategories");
    if (!box) return;
    box.textContent = "";
    if (!unfilteredList.length) { box.hidden = true; return; }
    var counts = new Map();
    unfilteredList.forEach((item) => {
      var cat = item.category || "structure";
      counts.set(cat, (counts.get(cat) || 0) + 1);
    });
    box.hidden = false;
    function addPill(cat, label, count) {
      var b = D.btn(box, null, label + " (" + count + ")", "review-cat-pill", () => {
        if (lastAnalysis !== r || r.textRevision !== currentRev) return;
        activeCatFilter = cat;
        if ($("categoryFilter")) $("categoryFilter").value = cat;
        activeNote = null;
        renderIssues(r);
        renderBackdrop(editor.value, r);
      });
      b.dataset.category = cat;
      b.setAttribute("aria-pressed", activeCatFilter === cat ? "true" : "false");
    }
    addPill("all", "All", unfilteredList.length);
    counts.forEach((count, cat) => {
      addPill(cat, CAT_LABEL[cat] || "Structure", count);
    });
  }

  function noteKey(issue) { return issue._dismissalKey || reviewer + ":" + Engine.dismissalKey(issue, editor.value); }
  function currentNotes() { return lastAnalysis ? (lastAnalysis._uiList || []) : []; }
  function renderIssues(r) {
    var focused = document.activeElement;
    var hadReviewFocus = focused && (focused.id === "applyNote" || focused.id === "dismissNote" || focused.id === "ignoreRuleNote" || focused.id === "issues");
    var ignoredRules = new Set(state.ignoredRuleIds || []);
    var candidates = reviewer === "platform"
      ? ((r.platform && r.platform.issues) || []).filter((i) => {
          return !ignoredRules.has(i.ruleId);
        })
      : reviewer === "structure"
      ? ((r.structure && r.structure.issues) || []).filter((i) => {
          return !ignoredRules.has(i.ruleId);
        }).concat(r.issues.filter((i) => {
          return (i.category === "paragraph" || i.category === "length") && !ignoredRules.has(i.ruleId);
        }))
      : r.issues.filter((i) => {
          return !ignoredRules.has(i.ruleId) && i.category !== "paragraph" && i.category !== "length";
        });
    var english = !(r.metrics.language && r.metrics.language.englishLikely === false);
    var rules = r.config.rules || {};
    function enabled(rule) {
      return rules[rule] !== false && rules[rule] !== "off" && !ignoredRules.has(rule);
    }
    var coverage = [];
    if (reviewer === "platform") {
      if (r.platform && r.platform.target) {
        coverage.push(r.platform.target.name + " limits & constraints");
        if (r.platform.target.multipart && r.platform.target.multipart.enabled) coverage.push("thread breaks & numbering");
        if (r.platform.target.metadataFields && r.platform.target.metadataFields.length) coverage.push("metadata & SEO fields");
      }
    } else if (reviewer === "structure") {
      if (!ignoredRules.has("heading-gap")) coverage.push("heading hierarchy");
      if (!ignoredRules.has("long-paragraph") && !ignoredRules.has("paragraph-long")) coverage.push("paragraph observations");
      coverage.push("section lengths");
      if (!ignoredRules.has("message-paragraphs")) coverage.push("document length observations");
      coverage.push("optional author questions (separate)");
    } else if (english) {
      [
        ["wordiness", "wordiness"],
        ["filler", "optional openings"],
        ["simpler", "word choice"],
        ["adverb", "adverbs"],
        ["intensifier", "intensifiers"],
        ["passive", "passive voice"],
        ["hedge", "hedges"],
        ["repeated", "repeated words"],
        ["todo", "placeholders"]
      ].forEach((pair) => {
        if (enabled(pair[0])) coverage.push(pair[1]);
      });
      if (!ignoredRules.has("sentence-long-yellow") || !ignoredRules.has("sentence-long-red")) {
        coverage.push("sentence observations");
      }
    }
    if ($("passCoverage")) {
      $("passCoverage").textContent =
        (coverage.length ? "Checks enabled: " + coverage.join(", ") + "." : "No automated checks enabled in this pass.") +
        (!english && reviewer !== "structure" && reviewer !== "platform" ? " English heuristic checks are paused for this text." : "") +
        " Article exclusions apply.";
    }

    var blocked = !!editorialProblem(state);
    var keeps = blocked ? [] : ((state.editorial || {}).keeps || []);
    var keepIndex = null;
    if (keeps.length) {
      keepIndex = new Map();
      for (var ki = 0; ki < keeps.length; ki++) {
        var k = keeps[ki], a = k.anchor;
        if (a.detached) continue;
        var kKey = k.ruleId + ":" + a.from + ":" + a.to;
        var kText = displayText(a.exactText);
        var prev = keepIndex.get(kKey);
        if (prev === undefined) keepIndex.set(kKey, kText);
        else if (Array.isArray(prev)) prev.push(kText);
        else keepIndex.set(kKey, [prev, kText]);
      }
    }
    var hasEdEnsure = !!Engine.edEnsure;
    function isKept(i) {
      if (!keepIndex) return false;
      var entry = keepIndex.get(i.ruleId + ":" + sourceOffset(i.from) + ":" + sourceOffset(i.to));
      if (entry === undefined) return false;
      return Array.isArray(entry) ? entry.indexOf(i.exactText) !== -1 : entry === i.exactText;
    }
    var dismissed = hasEdEnsure ? [] : (state.dismissedNotes || []);
    var dismissedSet = dismissed.length ? new Set(dismissed) : null;
    if (dismissedSet) ensureDismissalKeys(r);
    var remaining = [], prompts = [], dismissedList = [];
    for (var ci = 0; ci < candidates.length; ci++) {
      var cand = candidates[ci];
      var hidden = isKept(cand) || (dismissedSet && (dismissedSet.has(noteKey(cand)) || dismissedSet.has(cand._legacyDismissalKey)));
      if (hidden) dismissedList.push(cand);
      else if (cand.prompt) prompts.push(cand);
      else remaining.push(cand);
    }
    r._remaining = remaining;
    r._prompts = prompts;
    r._dismissed = dismissedList;
    var group = $("findingGroup").value || "remaining";
    r._uiList = group === "prompts" ? prompts : group === "dismissed" ? r._dismissed : remaining;
    var unfilteredCount = r._uiList.length;
    renderCategoryPills(r, r._uiList);
    if (activeCatFilter !== "all") {
      r._uiList = r._uiList.filter((i) => { return i.category === activeCatFilter; });
    }
    r._uiFull = r._uiList;
    var list = r._uiList;
    var position = activeNote ? activeNote.from : editor.selectionStart || 0;
    var sameIdx = -1, bestDist = Infinity;
    if (activeNote) {
      for (var li = 0; li < list.length; li++) {
        var it = list[li];
        if (it.ruleId === activeNote.ruleId && it.exactText === activeNote.exactText) {
          var dist = Math.abs(it.from - position);
          if (dist < bestDist) {
            bestDist = dist;
            sameIdx = li;
          }
        }
      }
    }
    selectedIssue = sameIdx >= 0 ? sameIdx : list.findIndex((i) => { return i.to >= position; });
    if (selectedIssue < 0 && list.length) selectedIssue = 0;
    activeNote = list[selectedIssue] || null;
    issueCount.textContent = "(" + remaining.length + ")";
    $("issuePosition").textContent = list.length ? (selectedIssue + 1) + " / " + list.length : "";
    $("prevIssue").disabled = $("nextIssue").disabled = !list.length;
    issuesEl.textContent = "";
    issuesEl.setAttribute("aria-busy", "false");
    if (!activeNote) {
      add(issuesEl, "p",
        activeCatFilter !== "all" && unfilteredCount
          ? "No notes in this category. Change the filter in Options."
          : group === "dismissed" ? "No dismissed notes."
          : group === "prompts" ? "No self-review prompts for this article."
          : r._dismissed.filter(function (i) { return !i.prompt; }).length
          ? "No remaining findings. Your dismissed notes are kept separately."
          : "No findings from the checks listed in this pass. This does not assess meaning or publication readiness.",
        "muted"
      );
      if (prompts.length && group === "remaining") {
        D.btn(issuesEl, null, "Self-review prompts (" + prompts.length + ")", null, () => {
          $("findingGroup").value = "prompts";
          activeNote = null;
          renderIssues(r);
          renderBackdrop(editor.value, r);
        });
      }
    } else {
      var issue = activeNote;
      var category = D.el("div", issue.prompt ? "Self-review prompt" : (CAT_LABEL[issue.category] || "Structure"), "note-category");
      if (issue.category === "platform") {
        category.appendChild(document.createTextNode(" "));
        add(category, "span", issue.blocking ? "Blocker" : "Advisory", issue.blocking ? "badge-blocker" : "badge-advisory");
      }
      issuesEl.appendChild(category);
      add(issuesEl, "p", truncate(issue.exactText || "", 180), "note-excerpt");
      add(issuesEl, "p", issue.explanation, "note-explanation");
      var actions = D.el("div", null, "note-actions");
      if (issue.metadataFix && group !== "dismissed" && platformUI) {
        D.btn(actions, null, "Set " + issue.metadataFix.field + " to “" + issue.metadataFix.value + "”", null, () => {
          var ps = platformUI.ensurePlatformState(state);
          ps.metadata[issue.metadataFix.field] = issue.metadataFix.value;
          dirty = true;
          scheduleSave();
          var drawer = $("platformMetaDrawer");
          if (drawer && !drawer.hidden) platformUI.renderMetaDrawer();
          runAnalysis();
        });
      }
      if (issue.breakOptions && issue.breakOptions.length && group !== "dismissed") {
        var breakOpts = [["", "Leave paragraph intact"]].concat(issue.breakOptions.map((option, index) => {
          return [String(index), "After: " + issue.exactText.slice(Math.max(0, option.at - 70), option.at).trim()];
        }));
        var bSel = D.selectRow(issuesEl, "paragraphBreakChoice", "Choose a break ", breakOpts, issue._breakChoice === undefined ? "" : String(issue._breakChoice), (val) => {
          if (lastAnalysis !== r || r.textRevision !== currentRev) return;
          if (val === "") { delete issue.fix; delete issue._breakChoice; }
          else {
            issue._breakChoice = Number(val);
            issue.fix = { replacement: issue.breakOptions[issue._breakChoice].replacement, kind: "structural", confidence: "heuristic" };
          }
          renderIssues(r);
          $("paragraphBreakChoice").focus();
        });
        bSel.parentNode && (bSel.parentNode.className = "");
      }
      var context = D.el("details");
      add(context, "summary", "Surrounding context");
      var contextText = D.el("pre", editor.value.slice(
        Math.max(0, editor.value.lastIndexOf("\n\n", Math.max(0, issue.from - 1))),
        Math.min(editor.value.length, issue.to + 600)
      ));
      contextText.tabIndex = 0;
      context.appendChild(contextText);
      issuesEl.appendChild(context);
      if (!blocked) {
        ((state.editorial || {}).preserves || []).forEach((p) => {
          if (!p.anchor.detached && p.anchor.from < sourceOffset(issue.to) && p.anchor.to > sourceOffset(issue.from)) {
            add(issuesEl, "p", "Preserve this: " + p.anchor.exactText + (p.reason ? " — " + p.reason : ""), "preserve-overlap");
          }
        });
      }
      var correction = Engine.correctionForIssue(editor.value, issue);
      if (correction && group !== "dismissed") {
        var preview = D.el("div", null, "correction-preview");
        add(preview, "p", "Original", "muted");
        var before = D.el("pre", correction.expectedText); before.tabIndex = 0; preview.appendChild(before);
        add(preview, "p", "Proposed", "muted");
        var after = D.el("pre", correction.replacement || "(Remove this text)"); after.tabIndex = 0; preview.appendChild(after);
        issuesEl.appendChild(preview);
        if (issue.fix.replacements && issue.fix.replacements.length > 1) {
          var cSel = D.selectRow(issuesEl, "correctionChoice", "Suggestion ", issue.fix.replacements.map((rep) => {
            return [rep, rep || "Remove this text"];
          }), issue.fix.replacement, (val) => {
            if (lastAnalysis !== r || r.textRevision !== currentRev) return;
            issue.fix.replacement = val;
            renderIssues(r);
            $("correctionChoice").focus();
          });
          if (cSel.parentNode) cSel.parentNode.className = "correction-choice";
        }
        D.btn(actions, "applyNote", "Apply change", null, () => {
          if (lastAnalysis === r) applyFix(issue, r.textRevision);
        });
      }
      D.btn(actions, null, "Show passage", null, () => { selectIssue(selectedIssue); });
      if (editorialDesk && group !== "dismissed" && issue.to > issue.from) {
        D.btn(actions, null, "Write an alternative", null, () => {
          if (lastAnalysis !== r || r.textRevision !== currentRev || composing) return;
          editor.setSelectionRange(issue.from, issue.to);
          deskSelection = deskPosition();
          editorialDesk.open("alternative");
        });
      }
      D.btn(actions, "dismissNote", group === "dismissed" ? "Review again" : "Keep this", null, () => {
        if (lastAnalysis !== r || r.textRevision !== currentRev || transitioning || closePending || editorialProblem(state)) return;
        if (Engine.edEnsure) {
          var kept = Engine.edEnsure(state);
          if (group === "dismissed") {
            kept.keeps = kept.keeps.filter((k) => {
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
        if (issue.to === issue.from || !Engine.edEnsure || (state.dismissedNotes && state.dismissedNotes.length > 0)) {
          ensureDismissalKeys(r);
        }
        var key = noteKey(issue);
        var legacy = issue._legacyDismissalKey;
        var hadLegacy = (state.dismissedNotes || []).includes(legacy);
        state.dismissedNotes = (state.dismissedNotes || []).filter((k) => {
          return k !== key && !(group === "dismissed" && k === legacy);
        });
        if (group === "dismissed" && hadLegacy) {
          candidates.filter((i) => { return i !== issue && i._legacyDismissalKey === legacy; }).forEach((i) => {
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
      if (group !== "dismissed" && !issue.prompt && issue.ruleId) {
        D.btn(actions, "ignoreRuleNote", "Ignore rule in article", null, () => {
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
          showNotice("Ignored rule “" + label + "” for this article. Restore it in Options or Settings → Review.");
          srStatus.textContent = "Ignored rule " + label + " for this article.";
        });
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
    list.slice(0, findingsLimit).forEach((issue, index) => {
      var li = D.el("li");
      var b = D.btn(li, "finding-" + index, (issue.prompt ? "Prompt: " : "") + truncate(issue.exactText || issue.explanation, 100), null, () => { closeFindings(); selectIssue(index); });
      b.setAttribute("aria-current", index === selectedIssue ? "true" : "false");
      add(li, "span", issue.prompt ? "Prompt" : (CAT_LABEL[issue.category] || "Structure"), "finding-cat");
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

  var offsetMirror = null, offsetMarker = null, offsetMirrorWidth = -1;
  function offsetY(off) {
    if (!offsetMirror) {
      offsetMirror = document.createElement("div");
      offsetMarker = document.createElement("span");
      offsetMirror.style.position = "absolute";
      offsetMirror.style.visibility = "hidden";
      offsetMirror.style.pointerEvents = "none";
      offsetMirror.style.height = "auto";
      offsetMirror.style.left = "-10000px";
      offsetMirror.style.top = "0";
      offsetMirror.setAttribute("aria-hidden", "true");
    }
    if (!offsetMirror.parentNode) document.body.appendChild(offsetMirror);
    var cs = getComputedStyle(editor);
    [
      "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight",
      "letterSpacing", "tabSize", "whiteSpace", "overflowWrap", "wordBreak",
      "padding", "border", "boxSizing"
    ].forEach((k) => {
      if (offsetMirror.style[k] !== cs[k]) offsetMirror.style[k] = cs[k];
    });
    if (offsetMirrorWidth !== editor.clientWidth) {
      offsetMirrorWidth = editor.clientWidth;
      offsetMirror.style.width = offsetMirrorWidth + "px";
    }
    offsetMirror.textContent = "";
    offsetMirror.appendChild(document.createTextNode(editor.value.slice(0, off)));
    offsetMarker.textContent = "\u200b";
    offsetMirror.appendChild(offsetMarker);
    offsetMirror.appendChild(document.createTextNode(editor.value.slice(off)));
    var y = offsetMarker.getBoundingClientRect().top - offsetMirror.getBoundingClientRect().top;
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
    showNotice("Applied. Undo with " + (navigator.platform.indexOf("Mac") !== -1 ? "Cmd+Z" : "Ctrl+Z") + " if the meaning changed.");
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
  on($("findInput"), "input", () => {
    clearTimeout(findDeb);
    findDeb = setTimeout(updateFindFromInput, 120);
  });
  on($("findInput"), "keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!findMatches.length) updateFindFromInput();
      else showFindMatch(findIdx + (e.shiftKey ? -1 : 1), false);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      closeFind();
    }
  });
  on($("findNext"), "click", () => {
    if (!findMatches.length) updateFindFromInput();
    else showFindMatch(findIdx + 1, true);
  });
  on($("findPrev"), "click", () => {
    if (!findMatches.length) updateFindFromInput();
    else showFindMatch(findIdx - 1, true);
  });
  on($("findClose"), "click", closeFind);
  on(window, "blunted-find", openFind);
  on(window, "blunted-publish", () => {
    if (publishUI) publishUI.openPublish("publish");
  });

  // ---------- input / scroll sync ----------
  function syncScroll() {
    if (prefs.review !== "review" && document.body.dataset.platformOverlay !== "true") return;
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
      if (old.indexOf("\r") !== -1 || next.indexOf("\r") !== -1) {
        canonicalUndo = canonicalUndoIndex < 0 ? [old] : canonicalUndo.slice(0, canonicalUndoIndex + 1);
        pushCanonicalUndo(next);
      } else {
        canonicalUndo = []; canonicalUndoIndex = -1;
      }
      return next;
    }
    var hasCr = old.indexOf("\r") !== -1 || editor.value.indexOf("\r") !== -1;
    if (!hasCr && canonicalUndo.length === 0) {
      // Pure LF: native textarea Undo already preserves exact LF bytes with 0 extra RAM.
      return editor.value;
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
  var backdropRaf = 0;
  function scheduleBackdropText() {
    if (backdropRaf || typeof requestAnimationFrame !== "function") {
      backdrop.textContent = editor.value;
      return;
    }
    backdropRaf = requestAnimationFrame(() => {
      backdropRaf = 0;
      if (document.body.dataset.review === "review" || document.body.dataset.platformOverlay === "true") {
        backdrop.textContent = editor.value;
      }
    });
  }
  function onTextInput(event) {
    localDataCleared = false;
    invalidateAnalysis();
    if (document.body.dataset.review === "review" || document.body.dataset.platformOverlay === "true") {
      scheduleBackdropText();
    }
    var canonical=canonicalInput(event);
    if (state.editorial && Engine.edRemap && !editorialProblem(state)) Engine.edRemap(state, state.body, canonical);
    state.body = canonical;
    state.updatedAt = new Date().toISOString();
    dirty = true;
    editSeq++;
    setSaveState(prefs.privateSession ? "Private session — not saved" : "Editing…");
    updateSampleVisibility();
    if (platformUI && !platformUI.isGeneral()) {
      platformUI.updateStatusBar(lastAnalysis);
      statusUpdatedByInput = true;
    }
    if (!$("findBar").hidden) recomputeFind();
    scheduleAnalysis();
    scheduleSave();
  }

  // The sample loader is a first-run helper, not a feature: only offer it
  // while the document body is empty.
  function updateSampleVisibility() {
    $("btnSample").hidden = editor.value.length > 0;
  }

  on(editor, "input", onTextInput);
  on(editor, "scroll", syncScroll);
  on(editor, "compositionstart", () => { composing = true; clearTimeout(debounceTimer); });
  on(editor, "compositionend", () => { composing = false; scheduleAnalysis(); });
  ["select", "keyup", "mouseup", "blur"].forEach((type) => {
    on(editor, type, updateWordCountDisplay);
  });
  // Click a highlight to jump to its note: the textarea sits above the
  // backdrop, so resolve the caret offset after click and mark the note
  // without moving the caret.
  on(editor, "click", () => {
    if (prefs.review !== "review") return;
    setTimeout(() => {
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
  on(window, "resize", syncScroll);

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
    RULE_LABELS.forEach((pair) => {
      var key = pair[0];
      if (!(key in cfg.rules)) return;
      var cur = cfg.rules[key];
      var sel = D.selectRow(box, null, pair[1], [["off", "Off"], ["normal", "Normal"], ["strict", "Strict"]], cur === false || cur === "off" ? "off" : cur === "strict" ? "strict" : "normal", (val) => {
        var rules = Object.assign({}, activeProfileConfig().rules);
        rules[key] = val === "off" ? false : val;
        persistProfileField("rules", rules);
        updateCustomNote();
      });
      sel.dataset.rule = key;
    });
    var hcur = cfg.rules.hedge;
    var hsel = D.selectRow(box, null, "Hedges", [["off", "Off"], ["note", "Normal"], ["strict", "Strict"]], hcur === "off" ? "off" : hcur === "strict" ? "strict" : "note", (val) => {
      var rules = Object.assign({}, activeProfileConfig().rules);
      rules.hedge = val;
      persistProfileField("rules", rules);
      updateCustomNote();
    });
    hsel.setAttribute("aria-label", "Hedge handling");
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

  [["ignoredTerms", "ignored terms"], ["personalWords", "voice words"]].forEach((pair) => {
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
    on(el, "input", () => { applyVocabulary(false); });
    on(el, "change", () => { applyVocabulary(true); });
  });

  // merged Download menu: close the popover after picking a format
  ["btnDownload", "btnDownloadTxt"].forEach((id) => {
    var b = $(id);
    if (b) on(b, "click", () => {
      var m = $("dlMenu");
      if (m && m.open) { try { m.removeAttribute("open"); } catch (e) {} }
    });
  });
  on($("profileSel"), "change", (e) => {
    prefs.activeProfile = e.target.value === "essay" ? "essay" : "clear";
    state.modeId = prefs.activeProfile;
    captureReviewSettings();
    renderProfileControls();
    updateCustomNote();
    runAnalysis();
  });
  Object.keys(PROFILE_RANGES).forEach((key) => {
    $(key).addEventListener("change", (e) => {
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
  on($("btnResetMode"), "click", () => {
    if (prefs.profiles) delete prefs.profiles[prefs.activeProfile];
    captureReviewSettings();
    renderProfileControls(); runAnalysis();
  });

  on($("fontSize"), "input", (e) => {
    prefs.fontSize = parseInt(e.target.value, 10) || 16;
    applyPrefs(); schedulePrefs();
  });
  on($("fontFamily"), "change", (e) => {
    prefs.fontFamily = e.target.value || "serif";
    applyPrefs(); schedulePrefs();
  });
  on($("lineHeight"), "change", (e) => {
    var lh = parseFloat(e.target.value);
    if (lh >= 1.2 && lh <= 2.5) { prefs.lineHeight = lh; applyPrefs(); schedulePrefs(); }
    else e.target.value = String(prefs.lineHeight || 1.8);
  });
  on($("optHeader"), "change", (e) => {
    prefs.exportHeadline = e.target.checked; if (previewOpen) renderReading($("readingPreview")); schedulePrefs();
  });
  on($("wpm"), "change", (e) => {
    var v = parseInt(e.target.value, 10);
    if (v >= 100 && v <= 400) { prefs.wpm = v; runAnalysis(); schedulePrefs(); }
    else e.target.value = prefs.wpm;
  });
  on($("optQuotes"), "change", (e) => {
    prefs.includeQuotes = e.target.checked; captureReviewSettings(); runAnalysis(); schedulePrefs();
  });
  on($("optPrivate"), "change", async (e) => {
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
  on($("optAutoSave"), "change", (e) => {
    prefs.autosave = e.target.checked;
    if (!prefs.autosave) setSaveState("Autosave off");
    else if (dirty) scheduleSave();
    schedulePrefs();
  });
  on($("themeSel"), "change", (e) => {
    prefs.theme = e.target.value; applyPrefs(); schedulePrefs();
  });

  function applyPrefs() {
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
    var pg = $("optPlatformGuides"); if (pg) pg.checked = prefs.platformGuides !== false;
    $("themeSel").value = prefs.theme;
    syncScroll();
  }
  if ($("optPlatformGuides")) {
    on($("optPlatformGuides"), "change", (e) => {
      prefs.platformGuides = e.target.checked;
      schedulePrefs();
      if (platformUI) platformUI.scheduleOverlay(lastAnalysis);
    });
  }

  // Write / Review
  function setReview(v, remember) {
    closePreview();prefs.review=v;document.body.dataset.review=v;
    $("viewWrite").setAttribute("aria-pressed",v==="write" ? "true":"false");$("viewReview").setAttribute("aria-pressed",v==="review" ? "true":"false");$("viewPreview").setAttribute("aria-pressed","false");
    $("reviewInspector").hidden=v!=="review";
    if(v!=="review")srStatus.textContent="";
    if(v==="review" && lastAnalysis) renderIssues(lastAnalysis);
    renderBackdrop(editor.value,lastAnalysis); if(remember!==false)rememberWorkspace(); schedulePrefs();
  }
  on($("viewWrite"), "click", () => { rememberWorkspace(); setReview("write"); });
  on($("viewReview"), "click", () => { rememberWorkspace(); setReview("review"); if(activeNote) scrollToOffset(activeNote.from); });

  // ---------- actions ----------
  function hasWorkingMaterial() {
    var e=state.editorial;
    return !!(dirty || state.title || state.body || editorialProblem(state) || e && (e.nextStep || e.alternative || ["notes","cuts","keeps","preserves","checkpoints"].some((k) =>{return e[k]&&e[k].length;})));
  }
  function confirmReplace() {
    if (!hasWorkingMaterial()) return true;
    return window.confirm("Replace this portable working copy, including its private notes, cuts, checkpoints and alternatives? Choose Cancel and export the complete working copy first to keep it.");
  }

  on($("btnNew"), "click", async () => {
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

  on($("btnOpen"), "click", async () => {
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

  on($("filePick"), "change", (e) => {
    if (transitioning || closePending || composing) return;
    var epoch = persistenceEpoch;
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!(tauri() && tauri().library) && !confirmReplace()) {
      e.target.value = "";
      return;
    }
    D.readFileText(f, async (text) => {
      if (transitioning || closePending || epoch !== persistenceEpoch) return;
      await importArticleContent(f.name, text);
    }, () => {
      copyNote.textContent = "Could not read that article. Current writing was kept.";
    });
    e.target.value = "";
  });

  // paste: accept plain text only
  on(editor, "paste", (e) => {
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

  on($("btnCopy"), "click", () => { copyText(exportText(false), "Article"); });

  function copyText(text, what) {
    showNotice("");
    var manual = () => {
      try { editor.focus(); editor.select(); } catch (e) {}
      copyNote.textContent = "Copy needs permission — text selected. Press " + (navigator.platform.indexOf("Mac") !== -1 ? "Cmd+C" : "Ctrl+C") + " to copy.";
    };
    D.copyText(text, tauri(), () => { showNotice(what + " copied."); }, manual);
  }

  function saveDownload(name, content, mime, doneMsg, cancelMsg) {
    D.saveOrDownload(name, content, mime, tauri(),
      (ok) => { copyNote.textContent = ok === false ? cancelMsg : doneMsg; },
      () => {
        D.saveOrDownload(name, content, mime, null,
          () => { copyNote.textContent = doneMsg; },
          () => { copyNote.textContent = "Export failed."; }
        );
      }
    );
  }

  on($("btnDownload"), "click", () => {
    var name = downloadName() + ".md", built = buildMarkdown();
    var msg = tauri() && tauri().saveFile ? "Saved " + name + "." : "Downloaded " + name + " (UTF-8" + (prefs.exportHeadline !== false ? ", with headline" : ", body only") + ").";
    saveDownload(name, built, "text/markdown;charset=utf-8", msg, "Save cancelled.");
  });

  on($("btnDownloadTxt"), "click", () => {
    var name = downloadName() + ".txt", built = exportText(false);
    var msg = tauri() && tauri().saveFile ? "Saved " + name + "." : "Downloaded " + name + " (UTF-8" + (prefs.exportHeadline !== false ? ", with headline" : ", body only") + ").";
    saveDownload(name, built, "text/plain;charset=utf-8", msg, "Save cancelled.");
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

  // ---------- settings export / import (manual file = the sync story) ----------
  on($("btnExportSettings"), "click", () => {
    var data = {
      app: "blunted", version: 2,
      prefs: presentationPrefs(), reviewSettings: state.reviewSettings, ruleOverrides: state.ruleOverrides,
      ignoredTerms: state.ignoredTerms, personalWords: state.personalWords, ignoredRuleIds: state.ignoredRuleIds,
    };
    var prefix = tauri() && tauri().saveFile ? "Saved " : "Downloaded ";
    saveDownload("blunted-settings.json", JSON.stringify(data, null, 2), "application/json;charset=utf-8", prefix + "blunted-settings.json. Move it to your other device yourself and Import there.", "Settings export cancelled.");
  });

  on($("btnImportSettings"), "click", () => { $("settingsPick").click(); });
  on($("settingsPick"), "change", (e) => {
    if (transitioning || closePending || composing) return;
    var epoch = persistenceEpoch;
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    D.readFileText(f, (raw) => {
      if (transitioning || closePending || composing || epoch !== persistenceEpoch) return;
      var candidate, candidatePrefs;
      try {
        var data = JSON.parse(raw);
        if(!data || data.app!=="blunted" || !data.prefs)throw new Error("Unsupported settings");
        candidate=JSON.parse(JSON.stringify(state));candidatePrefs=sanitizePrefs(data.prefs);
        // Importing preferences never changes the active privacy boundary.
        candidatePrefs.privateSession=prefs.privateSession;
        candidate.ruleOverrides=sanitizeOverrides(data.ruleOverrides);
        for(var field of ["ignoredTerms","personalWords"]){if(data[field]!==undefined && (!Array.isArray(data[field])||data[field].some((v) =>{return typeof v!=="string";})))throw new Error("Invalid vocabulary");candidate[field]=(data[field]||[]).slice();}
        if(data.ignoredRuleIds!==undefined){if(!Array.isArray(data.ignoredRuleIds)||data.ignoredRuleIds.some((v) =>{return typeof v!=="string";}))throw new Error("Invalid ignored rules");candidate.ignoredRuleIds=Array.from(new Set(data.ignoredRuleIds));}
        if(data.reviewSettings!==undefined)candidate.reviewSettings=JSON.parse(JSON.stringify(data.reviewSettings));
        else {candidate.reviewSettings={};reviewSettingKeys.forEach((k) =>{candidate.reviewSettings[k]=JSON.parse(JSON.stringify(candidatePrefs[k]));});}
        if(Engine.edValidateArticle)Engine.edValidateArticle(candidate);
      } catch(err){copyNote.textContent="That settings file could not be imported — nothing changed.";return;}
      state=candidate;prefs=candidatePrefs;loadReviewSettings();applyPrefs();renderProfileControls();renderIgnoredRules();
      $("ignoredTerms").value=state.ignoredTerms.join(", ");$("personalWords").value=state.personalWords.join(", ");
      setReview(prefs.review==="write"?"write":"review");editorialChanged();runAnalysis();schedulePrefs();
      copyNote.textContent="Settings imported for this article.";
    }, () => {
      copyNote.textContent = "Could not read that file — nothing changed.";
    });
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
  on($("btnSample"), "click", () => {
    if (transitioning || closePending) return;
    if (hasWorkingMaterial() && !window.confirm("Load the labelled sample? This replaces the current draft and its private working material. Export the complete working copy first to retain it.")) return;
    state = freshDoc();
    state.title = "Sample";
    state.body = SAMPLE;
    loadDocIntoUI(); setReview("write"); runAnalysis(); dirty=true;store.save();
  });

  on($("prevIssue"), "click", () => { stepIssue(-1); });
  on($("nextIssue"), "click", () => { stepIssue(1); });

  on($("docTitle"), "input", (e) => {
    localDataCleared = false;
    invalidateAnalysis();
    state.title = e.target.value; state.updatedAt = new Date().toISOString(); dirty = true; editSeq++; setSaveState("Editing…"); scheduleSave(); scheduleAnalysis();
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
  on($("btnClearData"), "click", () => {
    if (transitioning || clearing || closePending || publishing || clearConfirmationOpen) return;
    clearConfirmationOpen = true;
    // Keep a single native modal alive. Switching modal dialogs can leave
    // WKWebView's accessibility tree without the confirmation controls.
    $("settingsControls").hidden = true;
    $("preferencesDialog").setAttribute("aria-labelledby", "clearConfirmHeading");
    $("preferencesDialog").setAttribute("aria-describedby", "clearConfirmMessage");
    $("clearConfirmDialog").hidden = false;
    $("clearCancel").focus();
  });
  on($("clearCancel"), "click", closeClearConfirmation);
  on($("clearConfirmDialog"), "cancel", (e) => { e.preventDefault(); closeClearConfirmation(); });
  on($("clearConfirm"), "click", async () => {
    if (!clearConfirmationOpen) return;
    closeClearConfirmation();
    if (transitioning || clearing || closePending || publishing) return;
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
      prefs.personal = defaultPersonal();
      if (publishUI) publishUI.onClear();
      articles = []; renderLibrary(); state = freshDoc(); loadDocIntoUI(); runAnalysis();
      renderPersonalSettings();
      localDataCleared = true;
      region.textContent = "Local data cleared."; setSaveState("Local data cleared");
    } catch (e) {
      region.textContent = "Local data could not be completely cleared. Your writing is unchanged in the editor; some files may have been removed. Export your article to keep a copy.";
      dirty = true;
    } finally { region.setAttribute("aria-busy", "false"); clearing = false; transitioning = false; setWorkspaceBusy(false); }
  });

  on($("btnPrint"), "click", () => {
    if (tauri() && tauri().print && /Mac/.test(navigator.platform)) {
      renderReading($("printDoc"));
      tauri().print().catch((e) => {
        copyNote.textContent = "Print could not open: " + String(e);
      });
    } else {
      window.print();
    }
  });
  on(window, "beforeprint", () => {
    renderReading($("printDoc"));
  });

  function freshDoc() {
    var doc = {
      id: articleId(), title: "", modeId: prefs.activeProfile || SINGLE_MODE,
      body: "", createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), ruleOverrides: {}, ignoredRuleIds: [], ignoredTerms: [], personalWords: [],
    };
    var targetId = prefs.personal && prefs.personal.defaultTargetId;
    if (targetId && targetId !== "general" && platformUI) {
      doc.platform = {
        version: 1, targetId: targetId, tier: "standard", metadata: {},
        formatOptions: { threadNumbering: "none", includeNumberOnFirst: true, customNumberingTemplate: "{n}/{total}", applyClarityDefaults: false },
      };
    }
    return doc;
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
    if (platformUI) {
      var drawer = $("platformMetaDrawer"); if (drawer) drawer.hidden = true;
      platformUI.renderContextStrip();
      platformUI.updateStatusBar(null);
      platformUI.scheduleOverlay(null);
    }
    dirty = false;
  }

  function scheduleSave() {
    if (clearing) return;
    var epoch = persistenceEpoch;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (!clearing && epoch === persistenceEpoch) store.save(); }, 800);
  }

  // Editorial data shares the article's save/transition boundary. No metadata store.
  function hasArticleExtensions(article) {
    if (!article) return false;
    return article.reviewSettings !== undefined ||
      article.authorId !== undefined ||
      article.platform !== undefined ||
      article.styleOverrides !== undefined ||
      article.publications !== undefined ||
      article.sourceLink !== undefined;
  }
  function editorialProblem(article) {
    if (!Engine.edValidate) return "";
    try {
      var original = editorialSources[article.id];
      if (original) {
        Engine.edValidate(original.editorial);
        if (hasArticleExtensions(original)) Engine.edValidateArticle(original);
      }
      Engine.edValidate(article.editorial);
      if (Engine.edValidateArticle && hasArticleExtensions(article)) {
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
    savedCheckpoints[article.id] = ((article.editorial || {}).checkpoints || []).map((c) => { return c.id; });
    if (editorialDesk) editorialDesk.render();
  }
  function editorialChanged() {
    state.updatedAt = new Date().toISOString();
    dirty = true;
    editSeq++;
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
    on($("saveWorkingCopy"), "click", async () => {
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
        record = ed.notes.find((n) => { return n.id === payload.id; });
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
        record = ed.preserves.find((n) => { return n.id === payload.id; });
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
        record = ed[payload.kind].find((n) => { return n.id === payload.id; });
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
        ed[kind] = ed[kind].filter((n) => { return n.id !== payload.id; });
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
        ["notes", "preserves"].forEach((kind) => {
          ed[kind].forEach((n) => {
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
        record = ed.cuts.find((n) => { return n.id === payload.id; });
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
        record = ed.cuts.find((n) => { return n.id === payload.id; });
        if (!record || !cutPreview || cutPreview.id !== record.id || cutPreview.articleId !== state.id) {
          throw new Error("Preview an insertion first.");
        }
        if (!editCanonical(cutPreview.from, cutPreview.from, record.text, cutPreview.baseBody)) return false;
        cutPreview = null;
      } else if (name === "checkpointSave") {
        if (!payload.name || !payload.name.trim()) throw new Error("Name this checkpoint first.");
        ed.checkpoints.push(Engine.edCheckpoint(state, payload.name, articleId(), now));
      } else if (name === "checkpointRestore") {
        record = ed.checkpoints.find((n) => { return n.id === payload.id; });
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
      read: () => {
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
          cutPreview: cutPreview,
          sourceArticle: state.sourceLink ? articles.find((a) => { return a.id === state.sourceLink.sourceArticleId; }) || null : null
        };
      },
      action: editorialAction,
      onClose: restoreDeskPosition
    });
    on($("openEditorial"), "click", () => {
      if (transitioning || closePending || composing) return;
      deskSelection = deskPosition();
      cutPreview = null;
      $("moreMenu").open = false;
      editorialDesk.open();
    });
  }
  function sanitizePersonal(raw) {
    var base = defaultPersonal();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
    if (Engine.edHasSecretKey && Engine.edHasSecretKey(raw)) return base;
    var id = (raw.identity && typeof raw.identity === "object") ? raw.identity : {};
    ["displayName", "byline", "handle", "ghostAuthorEmail"].forEach((k) => {
      if (typeof id[k] === "string") base.identity[k] = id[k].trim().slice(0, 200);
    });
    var v = (raw.voice && typeof raw.voice === "object") ? raw.voice : {};
    if (Array.isArray(v.avoidWords)) {
      base.voice.avoidWords = v.avoidWords.slice(0, 200).map((item) => {
        if (typeof item === "string") return item.trim() ? { term: item.trim().slice(0, 80), alternatives: [], reason: "", caseSensitive: false } : null;
        if (!item || typeof item !== "object" || typeof item.term !== "string" || !item.term.trim()) return null;
        return {
          term: item.term.trim().slice(0, 80),
          alternatives: Array.isArray(item.alternatives) ? item.alternatives.filter((a) => { return typeof a === "string" && a.trim(); }).map((a) => { return a.trim().slice(0, 80); }).slice(0, 6) : [],
          reason: typeof item.reason === "string" ? item.reason.trim().slice(0, 200) : "",
          caseSensitive: item.caseSensitive === true
        };
      }).filter(Boolean);
    }
    if (Array.isArray(v.customReplacements)) {
      base.voice.customReplacements = v.customReplacements.slice(0, 200).map((item) => {
        if (!item || typeof item !== "object" || typeof item.from !== "string" || !item.from.trim() || typeof item.to !== "string") return null;
        return {
          from: item.from.trim().slice(0, 80),
          to: item.to.slice(0, 120),
          reason: typeof item.reason === "string" ? item.reason.trim().slice(0, 200) : "",
          preserveCase: item.preserveCase !== false
        };
      }).filter(Boolean);
    }
    var fmt = (raw.formatting && typeof raw.formatting === "object") ? raw.formatting : {};
    if (["ignore", "curly", "straight"].indexOf(fmt.quoteStyle) >= 0) base.formatting.quoteStyle = fmt.quoteStyle;
    if (["ignore", "closed", "spaced"].indexOf(fmt.emDashSpacing) >= 0) base.formatting.emDashSpacing = fmt.emDashSpacing;
    if (["ignore", "-", "*"].indexOf(fmt.listMarker) >= 0) base.formatting.listMarker = fmt.listMarker;
    if (["ignore", "require"].indexOf(fmt.oxfordComma) >= 0) base.formatting.oxfordComma = fmt.oxfordComma;
    var sn = (raw.snippets && typeof raw.snippets === "object") ? raw.snippets : ((fmt.snippets && typeof fmt.snippets === "object") ? fmt.snippets : {});
    ["signOffs", "ctas"].forEach((k) => {
      if (!Array.isArray(sn[k])) return;
      base.snippets[k] = sn[k].slice(0, 50).map((s, i) => {
        if (!s || typeof s !== "object" || typeof s.text !== "string" || !s.text.trim()) return null;
        return {
          id: typeof s.id === "string" && s.id.trim() ? s.id.trim().slice(0, 60) : (k + "-" + i),
          label: typeof s.label === "string" && s.label.trim() ? s.label.trim().slice(0, 80) : s.text.trim().slice(0, 32),
          text: s.text.slice(0, 1000)
        };
      }).filter(Boolean);
    });
    if (typeof raw.defaultTargetId === "string" && raw.defaultTargetId) {
      base.defaultTargetId = Engine.getPlatformTarget ? Engine.getPlatformTarget(raw.defaultTargetId).id : "general";
    }
    return base;
  }
  function migrateLegacyProfile(raw) {
    if (!raw || typeof raw !== "object") return defaultPersonal();
    var fmt = (raw.formatting && typeof raw.formatting === "object") ? raw.formatting : {};
    return {
      identity: raw.identity || {},
      voice: raw.voice || {},
      formatting: fmt,
      snippets: raw.snippets || fmt.snippets || {},
      defaultTargetId: raw.defaultTargetId || (raw.platforms && raw.platforms.defaultTargetId) || "general"
    };
  }
  function refreshPlatformFilter() {
    var sel = $("libraryPlatformFilter");
    if (!sel) return;
    var prev = sel.value || "all";
    sel.textContent = "";
    sel.appendChild(Object.assign(D.el("option", "All platforms"), { value: "all" }));
    var list = Engine.listPlatformTargets ? Engine.listPlatformTargets() : [];
    list.forEach((t) => {
      var o = D.el("option", t.name || t.id);
      o.value = t.id;
      sel.appendChild(o);
    });
    var hasPrev = Array.prototype.some.call(sel.options || [], (o) => { return o.value === prev; });
    sel.value = hasPrev ? prev : "all";
  }
  function renderPersonalSettings() {
    var root = $("personalSettingsRoot");
    if (!root) return;
    root.textContent = "";
    var p = prefs.personal = sanitizePersonal(prefs.personal);
    var persist = (reanalyze) => {
      schedulePrefs();
      if (platformUI) { platformUI.renderContextStrip(); platformUI.updateStatusBar(lastAnalysis); }
      if (reanalyze) runAnalysis();
    };
    var mkDetails = (title) => {
      var det = D.el("details", null, "profile-group");
      add(det, "summary", title);
      root.appendChild(det);
      return det;
    };
    // 1. Identity
    var idDet = mkDetails("Identity");
    [["displayName", "Display name", "Your name"], ["byline", "Byline", "Short author bio"], ["handle", "X handle", "@you"], ["ghostAuthorEmail", "Ghost author email", "you@example.com"]].forEach((spec) => {
      D.textRow(idDet, "personal_" + spec[0], spec[1], p.identity[spec[0]], {
        placeholder: spec[2],
        onInput: (val) => { p.identity[spec[0]] = val.trim().slice(0, 200); persist(false); }
      });
    });
    // 2. Voice & formatting
    var vDet = mkDetails("Voice & formatting");
    var avoidText = p.voice.avoidWords.map((a) => {
      return a.alternatives && a.alternatives.length ? a.term + " => " + a.alternatives.join(", ") : a.term;
    }).join("\n");
    D.textRow(vDet, "personal_avoidWords", "Avoid words (one per line: term or term => alt1, alt2)", avoidText, {
      multiline: true, rows: 3,
      onChange: (val) => {
        p.voice.avoidWords = val.split("\n").map((line) => {
          var parts = line.split("=>");
          var term = (parts[0] || "").trim();
          if (!term) return null;
          var alts = parts[1] ? parts[1].split(",").map((s) => { return s.trim(); }).filter(Boolean) : [];
          return { term: term.slice(0, 80), alternatives: alts.slice(0, 6), reason: "", caseSensitive: false };
        }).filter(Boolean).slice(0, 200);
        persist(true);
      }
    });
    var replText = p.voice.customReplacements.map((r) => { return r.from + " => " + r.to; }).join("\n");
    D.textRow(vDet, "personal_customReplacements", "Custom replacements (one per line: from => to)", replText, {
      multiline: true, rows: 3,
      onChange: (val) => {
        p.voice.customReplacements = val.split("\n").map((line) => {
          var idx = line.indexOf("=>");
          if (idx < 0) return null;
          var from = line.slice(0, idx).trim(), to = line.slice(idx + 2).trim();
          return from ? { from: from.slice(0, 80), to: to.slice(0, 120), reason: "", preserveCase: true } : null;
        }).filter(Boolean).slice(0, 200);
        persist(true);
      }
    });
    [
      ["quoteStyle", "Quote style", [["ignore", "Ignore"], ["curly", "Curly quotes"], ["straight", "Straight quotes"]]],
      ["emDashSpacing", "Em-dash spacing", [["ignore", "Ignore"], ["closed", "Closed (word—word)"], ["spaced", "Spaced (word — word)"]]],
      ["listMarker", "Bullet list marker", [["ignore", "Ignore"], ["-", "Hyphen (-)"], ["*", "Asterisk (*)"]]],
      ["oxfordComma", "Oxford comma", [["ignore", "Ignore"], ["require", "Require serial comma"]]]
    ].forEach((spec) => {
      D.selectRow(vDet, "personal_" + spec[0], spec[1], spec[2], p.formatting[spec[0]], (val) => {
        p.formatting[spec[0]] = val;
        persist(true);
      });
    });
    // 3. Snippets
    var snDet = mkDetails("Snippets");
    [["ctas", "CTAs"], ["signOffs", "Sign-offs"]].forEach((pair) => {
      var k = pair[0], list = p.snippets[k];
      if (!list.length) return;
      add(snDet, "p", pair[1], "muted");
      list.forEach((item, idx) => {
        var row = D.el("div", null, "snippet-row");
        add(row, "span", item.label + ": " + item.text.slice(0, 60));
        D.btn(row, null, "Remove", "settings-secondary", () => {
          p.snippets[k].splice(idx, 1);
          persist(false);
          renderPersonalSettings();
        });
        snDet.appendChild(row);
      });
    });
    var snKind = D.selectRow(snDet, "personal_snKind", "Snippet type", [["ctas", "CTA"], ["signOffs", "Sign-off"]], "ctas");
    var snLabel = D.textRow(snDet, "personal_snLabel", "Label", "", { placeholder: "Newsletter CTA" });
    var snText = D.textRow(snDet, "personal_snText", "Text", "", { multiline: true, rows: 2 });
    D.btn(snDet, "personal_snAdd", "Add snippet", "settings-secondary", () => {
      var txt = (snText.value || "").trim();
      if (!txt) return;
      var k = snKind.value === "signOffs" ? "signOffs" : "ctas";
      p.snippets[k].push({ id: k + "-" + Date.now().toString(36), label: (snLabel.value || txt.slice(0, 32)).trim().slice(0, 80), text: txt.slice(0, 1000) });
      persist(false);
      renderPersonalSettings();
    });
    // 4. Learn from a sample
    var lsDet = mkDetails("Learn from a sample");
    var sampleInp = D.textRow(lsDet, "personal_sample", "Paste a sample of your writing", "", { multiline: true, rows: 4 });
    var resBox = D.el("div");
    D.btn(lsDet, "personal_analyzeSample", "Analyze sample", "settings-secondary", () => {
      resBox.textContent = "";
      if (!Engine.analyzeStyleSamples) return;
      var report = Engine.analyzeStyleSamples([sampleInp.value || ""]);
      if (!report.suggestions || !report.suggestions.length) {
        add(resBox, "p", "No consistent suggestions found. Try pasting a longer sample.", "muted");
        return;
      }
      report.suggestions.forEach((sg) => {
        var row = D.el("div", null, "sample-suggestion");
        add(row, "strong", sg.label);
        if (sg.detail) add(row, "p", sg.detail, "muted");
        D.btn(row, null, "Apply", "settings-secondary", () => {
          if (sg.kind === "voiceWords" && Array.isArray(sg.value)) {
            var seen = {};
            state.personalWords.forEach((w) => { seen[w.toLowerCase()] = true; });
            sg.value.forEach((w) => { if (!seen[w.toLowerCase()]) { state.personalWords.push(w); seen[w.toLowerCase()] = true; } });
            if ($("personalWords")) $("personalWords").value = state.personalWords.join(", ");
            dirty = true; scheduleSave(); runAnalysis();
          } else if (sg.kind === "formatting" && sg.value) {
            Object.assign(p.formatting, sg.value);
            persist(true);
            renderPersonalSettings();
          } else if (sg.kind === "styleTargets" && sg.value) {
            var id = prefs.activeProfile || "clear";
            prefs.profiles = prefs.profiles || {};
            prefs.profiles[id] = prefs.profiles[id] || {};
            Object.keys(sg.value).forEach((k) => {
              var r = PROFILE_RANGES[k];
              if (r && Number.isFinite(sg.value[k]) && sg.value[k] >= r[0] && sg.value[k] <= r[1]) prefs.profiles[id][k] = sg.value[k];
            });
            renderProfileControls(); updateCustomNote(); persist(true);
          }
          showNotice("Applied: " + sg.label);
        });
        resBox.appendChild(row);
      });
    });
    lsDet.appendChild(resBox);
  }
  async function createAdaptedArticle(targetId, opts) {
    if (!Engine.seedAdaptation || transitioning || closePending || composing) return;
    var next = Engine.seedAdaptation(state, targetId, {
      newId: articleId(),
      mode: (opts && opts.mode) || "scaffold",
      includeSourceUrl: !opts || opts.includeSourceUrl !== false,
    });
    if (tauri() && tauri().library) {
      transitioning = true;
      setWorkspaceBusy(true);
      try {
        if (!await leaveArticle() || !await saveLibraryArticle(next)) return;
        state = next;
        loadDocIntoUI();
        setReview("write");
        runAnalysis();
        setSaveState("Saved");
        showNotice("Created linked draft for " + ((platformUI && platformUI.currentTarget().name) || targetId) + ".");
      } finally {
        transitioning = false;
        setWorkspaceBusy(false);
      }
      return;
    }
    if (!confirmReplace()) return;
    state = next;
    loadDocIntoUI();
    setReview("write");
    runAnalysis();
    dirty = true;
    store.save();
  }
  if (window.BluntedPlatformUI) {
    platformUI = window.BluntedPlatformUI({
      getState: () => { return state; },
      getPrefs: () => { return prefs; },
      getEditor: () => { return editor; },
      getTauri: tauri,
      getLastAnalysis: () => { return lastAnalysis; },
      getPersonal: () => { return prefs.personal; },
      hasConnectors: () => { return publishUI ? publishUI.hasConnectors() : false; },
      findArticle: (id) => { return articles.find((a) => { return a.id === id; }) || null; },
      openPanel: openPanel,
      closePanel: closePanel,
      openOutline: () => { showNavigation("outline"); openPanel("workspaceDialog", "navOutline"); },
      openPublish: (tab) => { if (publishUI) publishUI.openPublish(tab); },
      switchArticleById: (id) => { if (tauri() && tauri().library) switchArticle(id); },
      createAdaptedArticle: createAdaptedArticle,
      recordDefaultTarget: (targetId) => {
        prefs.personal = sanitizePersonal(prefs.personal);
        prefs.personal.defaultTargetId = Engine.getPlatformTarget ? Engine.getPlatformTarget(targetId).id : "general";
        schedulePrefs();
      },
      markArticleChanged: (skipAnalysis) => {
        state.updatedAt = new Date().toISOString();
        dirty = true;
        setSaveState(prefs.privateSession ? "Private session — not saved" : "Editing…");
        scheduleSave();
        if (!skipAnalysis) runAnalysis();
        if (platformUI) platformUI.updateStatusBar(lastAnalysis);
      },
      jumpToOffset: (from, to) => {
        closePreview();
        editor.focus();
        editor.setSelectionRange(from, to != null ? to : from);
        scrollToOffset(from);
        if (platformUI) platformUI.updateStatusBar(lastAnalysis);
      },
      copyText: (text) => {
        var done = () => { showNotice("Copied."); srStatus.textContent = "Copied to clipboard."; };
        return D.copyText(text, tauri(), done, (e) => { copyNote.textContent = e ? "Copy failed: " + String(e) : "Copy failed."; });
      },
      announce: (msg) => { showNotice(msg); srStatus.textContent = msg; },
      renderProseBlocks: renderProseBlocks,
    });
    ["keyup", "mouseup", "select"].forEach((ev) => {
      on(editor, ev, () => {
        if (ev === "keyup" && statusUpdatedByInput) { statusUpdatedByInput = false; return; }
        if (platformUI && !platformUI.isGeneral()) platformUI.updateStatusBar(lastAnalysis);
      });
    });
  }
  if (window.BluntedPublishUI) {
    publishUI = window.BluntedPublishUI({
      getState: () => { return state; },
      getPrefs: () => { return prefs; },
      getTauri: tauri,
      getLastAnalysis: () => { return lastAnalysis; },
      getPersonal: () => { return prefs.personal; },
      getCurrentTarget: () => { return platformUI ? platformUI.currentTarget() : null; },
      isPublishing: () => { return publishing; },
      setPublishing: (flag) => {
        publishing = Boolean(flag);
        setWorkspaceBusy(publishing || transitioning);
      },
      onConnectorsChanged: () => {
        if (platformUI) platformUI.renderContextStrip();
      },
      recordPublishReceipt: (receipt, checkpointName) => {
        if (checkpointName && Engine.edEnsure && Engine.edCheckpoint && !editorialProblem(state)) {
          try {
            var ed = Engine.edEnsure(state);
            ed.checkpoints.push(Engine.edCheckpoint(state, checkpointName, articleId(), new Date().toISOString()));
            receipt.checkpointId = ed.checkpoints[ed.checkpoints.length - 1].id;
          } catch (e) {}
        }
        if (Engine.upsertReceipt) Engine.upsertReceipt(state, receipt);
        else {
          state.publications = Array.isArray(state.publications) ? state.publications : [];
          state.publications.push(receipt);
        }
        state.updatedAt = new Date().toISOString();
        dirty = true;
        if (!prefs.privateSession) store.save({ force: true });
        if (editorialDesk) editorialDesk.render();
        if (platformUI) platformUI.updateStatusBar(lastAnalysis);
      },
      copyText: (text) => { copyText(text, "Publish text"); },
      copyRichHtml: (html, plain) => {
        if (platformUI && platformUI.copyRichHtml) return platformUI.copyRichHtml(html, plain);
        copyText(html, "HTML");
      },
      downloadFile: (name, content, mime) => {
        saveDownload(name, content, mime || "text/plain;charset=utf-8", "Saved " + name + ".", "Export cancelled.");
      },
      openSettings: (section) => {
        showSettings(section || "Connectors");
        openPanel("preferencesDialog");
      },
      openPanel: openPanel,
      closePanel: closePanel,
      announce: (msg) => { showNotice(msg); srStatus.textContent = msg; },
    });
  }
  async function exportWorkingCopy() {
    if (!Engine.edWorkingCopy) return;
    var envelope = editorialProblem(state)
      ? { app: "blunted-article-recovery", version: 1, reason: editorialProblem(state), article: JSON.parse(JSON.stringify(state)), originalArticle: editorialSources[state.id] || state }
      : Engine.edWorkingCopy(state);
    var data = JSON.stringify(envelope, null, 2);
    var name = (state.title || "Untitled").replace(/[^\p{L}\p{N}._ -]/gu, "_") + ".blunted.json";
    var okMsg = "Complete working copy export includes private notes, cuts, checkpoints, and alternatives.";
    await D.saveOrDownload(name, data, "application/json", tauri(),
      (ok) => { copyNote.textContent = ok === false ? "Complete working copy export cancelled." : okMsg; },
      () => { copyNote.textContent = "Export failed. Your working material is still here."; }
    );
  }
  if ($("exportWorkingCopy")) on($("exportWorkingCopy"), "click", exportWorkingCopy);
  if ($("importWorkingCopy")) {
    on($("importWorkingCopy"), "click", () => {
      if (!transitioning && !closePending) $("workingCopyPick").click();
    });
  }
  if ($("workingCopyPick")) {
    on($("workingCopyPick"), "change", (e) => {
      var file = e.target.files && e.target.files[0];
      if (!file || transitioning || closePending) return;
      var epoch = persistenceEpoch;
      D.readFileText(file, async (raw) => {
        if (epoch !== persistenceEpoch || transitioning || closePending) return;
        var incoming;
        try {
          incoming = Engine.edImportWorkingCopy(JSON.parse(raw), articleId());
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
      }, () => {
        copyNote.textContent = "Working copy could not be read. Nothing changed.";
      });
      e.target.value = "";
    });
  }

  // ---------- article workspace ----------
  function cleanArticle(doc) {
    var out = Object.assign(freshDoc(), doc);
    out.title = typeof out.title === "string" ? out.title : "";
    if (editorialProblem(out) && !editorialSources[out.id]) editorialSources[out.id] = JSON.parse(JSON.stringify(doc));
    ["ignoredTerms", "personalWords", "ignoredRuleIds", "dismissedNotes"].forEach((key) => { out[key] = Array.isArray(out[key]) ? out[key].filter((v) => { return typeof v === "string"; }) : []; });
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
      ["preferencesDialog", "reviewOptionsDialog", "libraryPanel"].forEach((id) => {
        $(id).querySelectorAll("input, select, textarea, button").forEach((control) => {
          if (control.dataset && control.dataset.close) return;
          busyControls.push({ control: control, disabled: control.disabled }); control.disabled = true;
        });
      });
    } else { busyControls.forEach((entry) => { entry.control.disabled = entry.disabled; }); busyControls = []; }
    editor.readOnly = busy; $("docTitle").disabled = busy;
    $("libraryPanel").setAttribute("aria-busy", busy ? "true" : "false");
    ["btnNew", "btnOpen", "btnSample", "formatBold", "formatItalic", "formatHeading", "formatList", "btnClearData", "libraryNew", "libraryBackup", "libraryRestore", "libraryPick", "restoreConfirm", "restoreCancel", "restoreConflict", "restoreSettings", "btnImportSettings", "settingsPick"].forEach((id) => { $(id).disabled = busy; });
  }
  function renderLibrary() {
    if (!libraryReady) return;
    var box = $("libraryList"); box.textContent = "";
    var query = $("librarySearch").value.toLowerCase(), trash = $("libraryTrash").checked;
    var pf = $("libraryPlatformFilter"), targetFilter = (pf && pf.value) || "all";
    var list = articles.filter((a) => {
      if (!!a.trashedAt !== trash || !(a.title || "Untitled").toLowerCase().includes(query)) return false;
      return targetFilter === "all" || ((a.platform && a.platform.targetId) || "general") === targetFilter;
    })
      .sort((a,b) => { return (b.updatedAt || "").localeCompare(a.updatedAt || ""); });
    list.forEach((a) => {
      var li = document.createElement("li");
      var open = document.createElement("button"); open.type = "button";
      open.className="article-entry";open.setAttribute("aria-label","Open "+(a.title||"Untitled"));
      var label=document.createElement("strong");label.textContent=a.title||"Untitled";open.appendChild(label);open.disabled=!!a.trashedAt;
      open.setAttribute("aria-current", a.id === state.id ? "true" : "false");
      on(open, "click", () => { switchArticle(a.id); }); li.appendChild(open);
      var metaParts = [];
      var parsed = new Date(a.updatedAt);
      metaParts.push(isNaN(parsed.getTime()) ? "Unknown date" : parsed.toLocaleString());
      if (a.platform && a.platform.targetId && a.platform.targetId !== "general") metaParts.push(a.platform.targetId);
      var date = document.createElement("span"); date.className = "muted";
      date.textContent = " · " + metaParts.join(" · "); open.appendChild(date);
      var menu=document.createElement("details");menu.className="article-menu";
      var summary=document.createElement("summary");summary.textContent="Actions";summary.setAttribute("aria-label","Actions for "+(a.title||"Untitled"));menu.appendChild(summary);li.appendChild(menu);
      if (!a.trashedAt) {
        var rename = document.createElement("button"); rename.type = "button"; rename.textContent = "Rename";
        rename.setAttribute("aria-label", "Rename " + (a.title || "Untitled"));
        on(rename, "click", async () => {
          if (transitioning || closePending) return;
          var title = window.prompt("Article title", a.title || ""); if (title === null) return;
          transitioning = true; setWorkspaceBusy(true);
          try {
          if (!await leaveArticle()) return;
          var next = Object.assign({}, articles.find((item) => { return item.id === a.id; }), { title: title.slice(0,120), updatedAt: new Date().toISOString() });
          if (!await saveLibraryArticle(next)) return;
          if (state.id === next.id) { state.title = next.title; $("docTitle").value = next.title; }
          renderLibrary();
          } finally { transitioning = false; setWorkspaceBusy(false); }
        }); menu.appendChild(rename);
      }
      var toggle = document.createElement("button"); toggle.type = "button"; toggle.textContent = a.trashedAt ? "Restore" : "Move to trash";
      toggle.setAttribute("aria-label", toggle.textContent + ": " + (a.title || "Untitled"));
      on(toggle, "click", async () => {
        if (transitioning || closePending) return;
        transitioning = true; setWorkspaceBusy(true);
        try {
        if (!await leaveArticle()) return;
        var next = Object.assign({}, articles.find((item) => { return item.id === a.id; }), { trashedAt: a.trashedAt ? null : new Date().toISOString(), updatedAt: new Date().toISOString() });
        if (!await saveLibraryArticle(next)) return;
        if (next.trashedAt && state.id === next.id) {
          var other = articles.find((item) => { return !item.trashedAt; });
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
    var job = saveQueue.then(() => { if(prefs.privateSession || saveEpoch!==persistenceEpoch)return {skipped:true}; return tauri().saveDoc({ doc: payload, prefs: savedPrefs }); }).then((result) => {
      if(result && result.skipped)return false;
      if (result && result.preferencesSaved === false) showStorageNotice("Your article was saved, but preferences could not be saved.", "preferences");
      else clearStorageNotice("preferences");
      acknowledgeEditorial(payload);
      var index = articles.findIndex((a) => { return a.id === payload.id; });
      if (index < 0) articles.push(payload); else articles[index] = payload;
      return true;
    }, () => { setLibraryUnavailable(false); $("libraryStatus").textContent = "Saving failed. Existing articles have been kept; export your current writing."; return false; });
    saveQueue = job.then(() => {});
    return job;
  }
  async function leaveArticle() {
    if(publishing){copyNote.textContent="Wait for publishing to finish before leaving this article.";return false;}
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
    if (transitioning || closePending || publishing || id === state.id) return;
    transitioning = true; setWorkspaceBusy(true);
    try {
      if (!await leaveArticle()) return;
      var next = articles.find((a) => { return a.id === id && !a.trashedAt; });
      if (!next) return;
      state = JSON.parse(JSON.stringify(next)); acknowledgeEditorial(state); loadDocIntoUI(); setReview("write",false); restoreWorkspace(); runAnalysis(); closePanel("workspaceDialog"); if(previewOpen) $("readingPreview").focus(); else editor.focus();
      srStatus.textContent = "Opened " + (state.title || "Untitled");
    } finally { transitioning = false; setWorkspaceBusy(false); }
  }
  async function newArticle() {
    if (transitioning || closePending || publishing || !libraryReady) return;
    transitioning = true; setWorkspaceBusy(true);
    try {
      if (!await leaveArticle()) return;
      var next = freshDoc();
      if (!prefs.privateSession && !await saveLibraryArticle(next)) return;
      state = next; loadDocIntoUI(); setReview("write",false); restoreWorkspace(); runAnalysis(); renderLibrary(); closePanel("workspaceDialog"); $("docTitle").focus();
    } finally { transitioning = false; setWorkspaceBusy(false); }
  }
  on($("librarySearch"), "input", renderLibrary);
  on($("libraryTrash"), "change", renderLibrary);
  if ($("libraryPlatformFilter")) on($("libraryPlatformFilter"), "change", renderLibrary);
  on($("libraryNew"), "click", newArticle);
  on($("libraryBackup"), "click", async () => {
    if (transitioning || closePending) return;
    $("importStatus").textContent = "";
    if (!await leaveArticle()) return;
    await saveQueue;
    var backupObj = { app: "blunted-library", version: 2, exportedAt: new Date().toISOString(), articles: articles, settings: { prefs: presentationPrefs() } };
    var data = JSON.stringify(backupObj, null, 2);
    try {
      var ok = await tauri().saveFile("blunted-library.json", data);
      $("libraryStatus").textContent = ok ? "Library backup saved, including trash and settings." : "Backup cancelled.";
    } catch (e) { $("libraryStatus").textContent = "Backup failed. Your library is still on this device."; }
  });
  on($("libraryRestore"), "click", () => { if (!transitioning && !closePending) $("libraryPick").click(); });
  on($("libraryPick"), "change", (e) => {
    if (transitioning || closePending) return;
    var revision = ++restoreReadRevision;
    var file = e.target.files && e.target.files[0]; if (!file) return;
    pendingRestore = null; $("restoreChoices").hidden = true; $("importStatus").textContent = "";
    D.readFileText(file, (raw) => {
      if (revision !== restoreReadRevision || transitioning || closePending) return;
      try {
        var backup = JSON.parse(raw); Engine.validateLibraryBackup(backup);
        pendingRestore = backup; $("restoreChoices").hidden = false;
        var conflicts = backup.articles.filter((a) => { return articles.some((b) => { return a.id === b.id; }); }).length;
        $("restoreSummary").textContent = backup.articles.length + " articles, including trash. " + conflicts + " existing IDs. Settings are included; choose whether to restore them.";
        if (!$("workspaceDialog").hidden && !$("libraryPanel").hidden) $("restoreConflict").focus();
      } catch (err) { $("importStatus").textContent = err.message || "Could not read this backup. Nothing changed."; }
    }, () => {
      if (revision === restoreReadRevision && !transitioning) $("importStatus").textContent = "Could not read the backup. Nothing changed.";
    });
    e.target.value = "";
  });
  on($("restoreCancel"), "click", () => { if (transitioning || closePending) return; restoreReadRevision++; pendingRestore = null; $("restoreChoices").hidden = true; $("libraryRestore").focus(); });
  on($("restoreConfirm"), "click", async () => {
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
        if (articles.some((a) => { return a.id === doc.id; })) {
          if (conflict === "skip") { skipped++; continue; }
          doc = Engine.edImportWorkingCopy({app:"blunted-article",version:1,article:doc},articleId());
        }
        if (!await saveLibraryArticle(doc)) { region.textContent = "Import interrupted: " + count + " articles imported; " + skipped + " skipped. Saving failed. Existing articles were kept. Current preferences retained."; return; }
        count++;
      }
      var restoredSettings = false;
      if (restoreSettings && backup.settings && backup.settings.prefs) {
        var nextPrefs = sanitizePrefs(backup.settings.prefs);nextPrefs.privateSession=prefs.privateSession;reviewSettingKeys.forEach((k) =>{nextPrefs[k]=prefs[k];});
        try { await queueNativePreferences(nextPrefs); prefs = nextPrefs; applyPrefs(); setReview(prefs.review); renderPersonalSettings(); restoredSettings = true; }
        catch (e) { region.textContent = count + " articles imported; " + skipped + " skipped. Preferences could not be saved. Current preferences retained."; return; }
      }
      refreshPlatformFilter();
      pendingRestore = null; $("restoreChoices").hidden = true;
      region.textContent = (count === 0 && skipped ? "All articles skipped. " : "Import complete. ") + count + " articles imported; " + skipped + " skipped. " + (restoredSettings ? "Writing preferences restored." : "Current preferences retained.");
    } catch (e) { region.textContent = "Import interrupted: " + count + " articles imported; " + skipped + " skipped. Current preferences retained."; }
    finally { renderLibrary(); region.setAttribute("aria-busy", "false"); importing = false; transitioning = false; setWorkspaceBusy(false); }
  });
  function renderOutline(report) {
    if (!report) return;
    var box = $("articleOutline"); box.textContent = ""; box.setAttribute("aria-busy","false");
    var sections = $("sectionLengths");
    if (platformUI && platformUI.renderThreadOutline(box)) {
      sections.textContent = "";
      if (lastAnalysis && lastAnalysis.platform) {
        var pFrag = document.createDocumentFragment();
        lastAnalysis.platform.parts.forEach((part) => {
          add(pFrag, "p", "Post " + (part.index + 1) + " · " + part.counts.weighted + (part.counts.max ? "/" + part.counts.max : "") + " · " + part.wordCount + " words");
        });
        sections.appendChild(pFrag);
      }
      return;
    }
    if (report.headings.length) {
      var hFrag = document.createDocumentFragment();
      report.headings.forEach((h) => {
        var b = D.btn(hFrag, null, h.text, null, () => { closePanel("workspaceDialog"); if(previewOpen){scrollReadingTo(h.from);$("readingPreview").focus();}else{editor.focus();editor.setSelectionRange(h.from,h.to);scrollToOffset(h.from);}rememberWorkspace(); });
        b.style.marginInlineStart = ((h.level - 1) * 12) + "px";
      });
      box.appendChild(hFrag);
    } else {
      box.textContent = "Your headings will appear here.";
    }
    sections.textContent = "";
    if (report.sections.length) {
      var sFrag = document.createDocumentFragment();
      report.sections.forEach((s) => { add(sFrag, "p", s.title + " · " + s.words + " words"); });
      sections.appendChild(sFrag);
    }
  }
  // Preview renders known local markup only. Link inspection never requests a URL.
  function appendInline(parent, text) {
    if (!Engine.parseInlineMarkdown) { parent.appendChild(document.createTextNode(text)); return; }
    Engine.parseInlineMarkdown(text).forEach((tok) => {
      if (tok.type === "text") { parent.appendChild(document.createTextNode(tok.text)); return; }
      if (tok.type === "image") {
        add(parent, "span", "Image omitted: " + tok.label + " (" + tok.url + ")", "image-placeholder");
      } else if (tok.type === "link") {
        var det = D.el("details", null, "source-link");
        var sum = D.el("summary", tok.label);
        sum.setAttribute("aria-label", tok.label + " — inspect link destination");
        det.appendChild(sum);
        add(det, "span", tok.url || "No destination");
        parent.appendChild(det);
      } else {
        add(parent, tok.type, tok.text);
      }
    });
  }

  function renderProseBlocks(target, scanOptions, skipTitle) {
    var blocks = Engine.articleBlocks ? Engine.articleBlocks(editor.value, scanOptions || {}) : [];
    var frag = document.createDocumentFragment();
    if (
      !skipTitle &&
      prefs.exportHeadline !== false &&
      state.title &&
      !(blocks[0] && blocks[0].type === "heading" && blocks[0].level === 1 && blocks[0].text === state.title)
    ) {
      var title = document.createElement("h1");
      title.textContent = state.title;
      title.dataset.from = "0";
      frag.appendChild(title);
    }
    var list = null, listType = null, expected = null;
    blocks.forEach((b) => {
      var node;
      if (b.type === "list" || b.type === "ordered") {
        if (!list || listType !== b.type) {
          list = document.createElement(b.type === "list" ? "ul" : "ol");
          listType = b.type;
          expected = b.number;
          if (b.type === "ordered") list.setAttribute("start", String(b.number || 1));
          frag.appendChild(list);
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
      node = document.createElement(
        b.type === "heading" ? "h" + b.level : b.type === "quote" ? "blockquote" : b.type === "code" ? "pre" : "p"
      );
      node.dataset.from = String(b.from);
      node.dataset.to = String(b.to);
      if (b.type === "code") node.textContent = b.text;
      else appendInline(node, b.text);
      frag.appendChild(node);
    });
    if (!blocks.length && editor.value) {
      frag.appendChild(document.createTextNode(editor.value));
    }
    target.appendChild(frag);
  }

  function renderReading(target) {
    target.textContent = "";
    if (target === $("readingPreview") && platformUI && !platformUI.isGeneral() && platformUI.renderPlatformReading(target, appendInline)) {
      return;
    }
    renderProseBlocks(target, platformUI ? platformUI.getScanOptions() : {}, false);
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
  on($("viewPreview"), "click", () => {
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
      replacement = text.split("\n").map((line) => {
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
  ["Bold", "Italic", "Heading", "List"].forEach((kind) => {
    $("format" + kind).addEventListener("click", () => { formatMarkdown(kind.toLowerCase()); });
  });
  on(document, "keydown", (e) => {
    if (document.activeElement !== editor || !(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (e.key.toLowerCase() === "b" || e.key.toLowerCase() === "i") {
      e.preventDefault();
      formatMarkdown(e.key.toLowerCase() === "b" ? "bold" : "italic");
    }
  });
  window.BluntedWorkspace = {
    prepareClose: async () => {
      if (clearConfirmationOpen) { closeClearConfirmation(); return false; }
      if (transitioning || closePending || publishing) {
        copyNote.textContent = publishing ? "Please wait for publishing to finish before closing." : "Please wait for the current library operation to finish.";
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
  on(window, "beforeunload", (e) => {
    if (dirty && !prefs.privateSession) {
      store.save();
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
  });

  ["btnDownload", "btnDownloadTxt", "btnCopy", "btnPrint", "btnNew", "btnOpen", "btnSample"].forEach((id) => {
    $(id).addEventListener("click", () => { $("moreMenu").open = false; });
  });
  on(document, "click", (e) => {
    if (e.target.closest && !e.target.closest("#moreMenu")) $("moreMenu").open = false;
  });

  function dialogFocusable(panel) {
    if (!panel || !panel.querySelectorAll) return [];
    var sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    return Array.prototype.slice.call(panel.querySelectorAll(sel)).filter((el) => {
      if (el.hidden || el.closest && el.closest("[hidden]")) return false;
      if (el.checkVisibility && !el.checkVisibility()) return false;
      return !el.getClientRects || el.getClientRects().length > 0;
    });
  }
  function trapDialogFocus(panel) {
    if (!panel || panel._bluntedFocusTrap || !panel.addEventListener) return;
    panel._bluntedFocusTrap = true;
    on(panel, "keydown", (e) => {
      if (e.key !== "Tab" || panel.hidden) return;
      var items = dialogFocusable(panel);
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1], cur = document.activeElement;
      if (e.shiftKey && (cur === first || cur === panel || (panel.contains && !panel.contains(cur)))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (cur === last || (panel.contains && !panel.contains(cur)))) {
        e.preventDefault();
        first.focus();
      }
    });
  }
  // Panels use native dialog focus containment; their opener receives focus on close.
  function openPanel(id, focusId) {
    panelOpener = document.activeElement;
    panelOpeners[id] = panelOpener;
    $("moreMenu").open = false;
    ["workspaceDialog", "preferencesDialog", "metricsDialog", "reviewOptionsDialog", "contextDialog", "publishDialog"].forEach((other) => {
      var otherEl = $(other);
      if (id !== "leaveDialog" && other !== id && otherEl && !otherEl.hidden) {
        if (otherEl.close) otherEl.close();
        otherEl.hidden = true;
      }
    });
    var panel = $(id);
    if (!panel) return;
    trapDialogFocus(panel);
    panel.hidden = false;
    if (panel.showModal && !panel.open) panel.showModal();
    if (focusId && $(focusId)) $(focusId).focus();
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
    if (tab === "articles") { refreshPlatformFilter(); renderLibrary(); }
  }
  on($("openArticles"), "click", () => {
    showNavigation("articles");
    openPanel("workspaceDialog", libraryReady ? "librarySearch" : "navOutline");
  });
  on($("openOutline"), "click", () => {
    showNavigation("outline");
    openPanel("workspaceDialog", "navOutline");
  });
  on($("navArticles"), "click", () => { showNavigation("articles"); });
  on($("navOutline"), "click", () => { showNavigation("outline"); });

  function showSettings(section) {
    ["Appearance", "Review", "Connectors", "Library"].forEach((name) => {
      var p = $("settings" + name + "Panel");
      var b = $("settings" + name);
      if (p) p.hidden = name !== section;
      if (b) b.setAttribute("aria-pressed", name === section ? "true" : "false");
    });
    if (section === "Review") renderPersonalSettings();
    if (section === "Connectors" && publishUI) publishUI.renderConnectorsSettings();
  }
  ["Appearance", "Review", "Connectors", "Library"].forEach((section) => {
    var b = $("settings" + section);
    if (b) on(b, "click", () => { showSettings(section); });
  });
  on($("openPreferences"), "click", () => {
    showSettings("Appearance");
    openPanel("preferencesDialog", "themeSel");
  });
  on($("openReviewMetrics"), "click", () => { openPanel("metricsDialog"); });
  on($("categoryFilter"), "change", () => {
    activeCatFilter = $("categoryFilter").value;
    activeNote = null;
    if (lastAnalysis) {
      renderIssues(lastAnalysis);
      renderBackdrop(editor.value, lastAnalysis);
    }
  });
  on($("openRules"), "click", () => {
    showSettings("Review");
    openPanel("preferencesDialog", "profileSel");
  });
  on($("openMetrics"), "click", () => { openPanel("metricsDialog"); });
  on($("reviewOptions"), "click", () => { openPanel("reviewOptionsDialog"); });
  document.querySelectorAll("[data-close]").forEach((button) => {
    on(button, "click", () => { closePanel(button.dataset.close); });
  });
  ["workspaceDialog", "preferencesDialog", "metricsDialog", "reviewOptionsDialog", "contextDialog", "publishDialog"].forEach((id) => {
    if ($(id)) $(id).addEventListener("cancel", (e) => { e.preventDefault(); closePanel(id); });
  });
  on($("leaveDialog"), "cancel", (e) => { e.preventDefault(); finishLeave("keep"); });
  function finishLeave(choice) {
    if (!leaveResolve) return;
    var resolve = leaveResolve;
    leaveResolve = null;
    closePanel("leaveDialog");
    resolve(choice);
  }
  on($("leaveKeep"), "click", () => { finishLeave("keep"); });
  on($("leaveDiscard"), "click", () => { finishLeave("discard"); });
  on($("leaveSave"), "click", () => { finishLeave("save"); });
  function chooseLeave(message, variant) {
    if (leaveResolve) return Promise.resolve("keep");
    var preferences = variant === "preferences";
    $("leaveHeading").textContent = preferences ? "Preferences could not be saved" : "Keep this writing?";
    $("leaveKeep").textContent = "Keep working";
    $("leaveSave").textContent = preferences ? "Retry saving preferences" : "Save to library";
    $("leaveDiscard").textContent = preferences ? "Exit without saving preferences" : "Discard unsaved changes";
    $("leaveMessage").textContent = message;
    $("leaveSave").hidden = !preferences && (prefs.privateSession || !libraryReady);
    return new Promise((resolve) => {
      leaveResolve = resolve;
      openPanel("leaveDialog", "leaveKeep");
    });
  }
  on($("allNotes"), "click", () => {
    if (lastAnalysis && !lastAnalysis._uiList) renderIssues(lastAnalysis);
    findingsLimit = 50;
    issuesEl.hidden = true;
    $("findingsView").hidden = false;
    renderFindings();
    $("findingGroup").focus();
  });
  on($("closeFindings"), "click", () => {
    closeFindings();
    issuesEl.focus();
  });
  $("findingGroup").value = "remaining";
  on($("findingGroup"), "change", () => {
    findingsLimit = 50;
    activeNote = null;
    if (lastAnalysis) {
      renderIssues(lastAnalysis);
      renderBackdrop(editor.value, lastAnalysis);
    }
  });
  on($("loadMoreNotes"), "click", () => {
    var first = findingsLimit;
    findingsLimit += 50;
    renderFindings();
    var next = $("finding-" + first);
    if (next) next.focus();
  });
  on($("reviewerSel"), "change", () => {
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
  on($("resetDismissals"), "click", () => {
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
      Object.keys(value.positions).slice(-1000).forEach((id) => {
        if (!/^[a-zA-Z0-9-]{1,100}$/.test(id)) return;
        var p = value.positions[id];
        if (!p || typeof p !== "object") return;
        var next = {};
        ["start", "end", "scroll", "page", "anchor", "reviewFrom"].forEach((k) => {
          if (Number.isFinite(p[k]) && p[k] >= 0) next[k] = Math.min(p[k], 100000000);
        });
        next.reading = p.reading === true;
        next.review = p.review === "review" ? "review" : "write";
        next.reviewer = p.reviewer === "structure" ? "structure" : "clarity";
        out.positions[id] = next;
      });
    }
    return out;
  }
  function queueNativePreferences(value) {
    var snapshot = presentationPrefs(value), epoch = persistenceEpoch;
    var job = saveQueue.then(() => {
      if (prefs.privateSession || epoch !== persistenceEpoch) return;
      return tauri().savePrefs(snapshot);
    });
    saveQueue = job.then(() => {}, () => {});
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
    prefsTimer = setTimeout(() => {
      if (prefs.privateSession || clearing || importing || closePending || epoch !== persistenceEpoch) return;
      if (tauri() && tauri().savePrefs) {
        var job = saveQueue.then(() => {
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
    var pos = {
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
    var key = state.id + "|" + pos.start + "|" + pos.end + "|" + pos.scroll + "|" + pos.page + "|" + pos.anchor + "|" + pos.reading + "|" + pos.review + "|" + pos.reviewer + "|" + pos.reviewFrom;
    if (key === lastWorkspaceKey) return;
    lastWorkspaceKey = key;
    prefs.workspace.positions[state.id] = pos;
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
  ["select","keyup","mouseup","scroll"].forEach((type) =>{on(editor, type,() =>{if(clearing) return;var epoch=persistenceEpoch;clearTimeout(workspaceTimer);workspaceTimer=setTimeout(() =>{if(epoch===persistenceEpoch) rememberWorkspace();},1500);});});
  on(editor, "blur",() =>{if(clearing) return;clearTimeout(workspaceTimer);rememberWorkspace();});
  on(window, "beforeunload",() =>{if(clearing) return;clearTimeout(workspaceTimer);rememberWorkspace();});
  on(window, "scroll",() =>{if(clearing) return;var epoch=persistenceEpoch;clearTimeout(workspaceTimer);workspaceTimer=setTimeout(() =>{if(epoch===persistenceEpoch) rememberWorkspace();},1500);});
  on(window, "resize",() =>{if(prefs.review==="review" && activeNote && !previewOpen) scrollToOffset(activeNote.from);});

  // ---------- init ----------
  function init() {
    editor.disabled = true; $("docTitle").disabled = true; $("btnNew").disabled = true; $("btnOpen").disabled = true;
    var loaded = null;
    try { loaded = store.load(); } catch (e) { loaded = null; }
    // Tauri loadDoc is async (IPC promise); web load is sync.
    if (loaded && typeof loaded.then === "function") {
      loaded.then((v) => { initWith(v); }, () => { loadFailed = true; initWith(null); setLibraryUnavailable(); copyNote.textContent = "Library could not be loaded. Export any new writing or retry the original location."; setSaveState("Library unavailable — changes will not be saved"); });
    } else {
      initWith(loaded);
    }
  }

  function initWith(loaded) {
    if (tauri() && tauri().library && loaded && Array.isArray(loaded.articles)) {
      articles = loaded.articles.map(cleanArticle);
      libraryReady = true;
      var wanted=loaded.prefs && loaded.prefs.workspace && loaded.prefs.workspace.activeId;
      var active=articles.find((a) =>{return a.id===wanted && !a.trashedAt;}) || articles.filter((a) =>{return !a.trashedAt;}).sort((a,b) =>{return b.updatedAt.localeCompare(a.updatedAt);})[0];
      loaded.doc = active || freshDoc();
      $("libraryPanel").hidden = false;
      $("portableLibrary").hidden=true;
      $("saveLocation").textContent=loaded.location ? "Saved in: "+loaded.location : "Saved on this device in the selected library folder.";
      renderLibrary();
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
      startupStep(() => {
        prefs = sanitizePrefs(loaded.prefs);
        delete prefs.replyMode; // removed with Email mode
      });
    }
    if (loaded && loaded.doc && typeof loaded.doc.body === "string") {
      startupStep(() => {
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
    startupStep(() => {
      if (!document.body.dataset.font) document.body.dataset.font = prefs.fontFamily || "serif";
    });
    startupStep(() => { setReview(prefs.review === "review" ? "review" : "write"); });
    startupStep(() => {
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
    startupStep(() => {
      if (!(loaded && loaded.prefs && loaded.prefs.personal)) {
        var legacy = loaded && loaded.legacyProfile;
        if (!legacy) {
          try {
            var rawProf = localStorage.getItem("blunted.profiles.v1");
            if (rawProf) {
              var parsedProf = JSON.parse(rawProf);
              if (Array.isArray(parsedProf) && parsedProf.length) {
                legacy = parsedProf.find((p) => { return p && p.id === "author-default" && !p.archivedAt; })
                  || parsedProf.find((p) => { return p && !p.archivedAt; })
                  || parsedProf[0];
              }
            }
          } catch (e) {}
        }
        if (legacy && typeof legacy === "object") {
          prefs.personal = sanitizePersonal(migrateLegacyProfile(legacy));
        }
      }
      refreshPlatformFilter();
      renderPersonalSettings();
      if (platformUI) { platformUI.renderContextStrip(); platformUI.updateStatusBar(null); }
    });
    startupStep(() => {
      if (publishUI && tauri() && tauri().connectors && tauri().connectors.list) {
        publishUI.loadConnectors().then(() => {
          if (platformUI) platformUI.renderContextStrip();
        }).catch(() => {});
      }
    });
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
    var allow = ["theme", "fontSize", "fontFamily", "lineHeight", "wpm", "review", "privateSession", "autosave", "includeQuotes", "exportHeadline", "platformGuides", "personal", "workspace", "activeProfile", "profiles", "proofreadingDialect", "spelling", "grammar"];
    for (var i = 0; i < allow.length; i++) {
      if (p[allow[i]] !== undefined) out[allow[i]] = p[allow[i]];
    }
    if (["system", "light", "dark"].indexOf(out.theme) === -1) delete out.theme;
    if (!Number.isFinite(out.fontSize) || out.fontSize < 13 || out.fontSize > 24) delete out.fontSize;
    if (["system", "serif", "mono"].indexOf(out.fontFamily) === -1) delete out.fontFamily;
    if (!Number.isFinite(out.lineHeight) || out.lineHeight < 1.2 || out.lineHeight > 2.5) delete out.lineHeight;
    if (!Number.isFinite(out.wpm) || out.wpm < 100 || out.wpm > 400) delete out.wpm;
    if (out.review !== "write" && out.review !== "review") delete out.review;
    ["autosave", "privateSession", "includeQuotes", "exportHeadline", "platformGuides", "spelling", "grammar"].forEach((k) => { if (typeof out[k] !== "boolean") delete out[k]; });
    if (out.personal !== undefined) out.personal = sanitizePersonal(out.personal);
    if (["american", "british", "australian", "canadian", "indian"].indexOf(out.proofreadingDialect) < 0) delete out.proofreadingDialect;
    if (out.activeProfile !== "clear" && out.activeProfile !== "essay") out.activeProfile = "clear";
    if (!out.profiles || typeof out.profiles !== "object" || Array.isArray(out.profiles)) out.profiles = {};
    ["clear", "essay"].forEach((id) => {
      var p = out.profiles[id]; if (!p || typeof p !== "object" || Array.isArray(p)) { delete out.profiles[id]; return; }
      Object.keys(PROFILE_RANGES).forEach((k) => {
        var r = PROFILE_RANGES[k];
        if (!Number.isFinite(p[k]) || p[k] < r[0] || p[k] > r[1]) delete p[k];
      });
      if (p.rules && typeof p.rules === "object" && !Array.isArray(p.rules)) {
        var clean = {}; KNOWN_RULES.concat(["hedge"]).forEach((k) => { var v=p.rules[k]; if (v === true || v === false || v === "normal" || v === "strict" || (k === "hedge" && (v === "off" || v === "note"))) clean[k]=v; }); p.rules=clean;
      } else delete p.rules;
      if (p.yellowWords && p.redWords && p.redWords < p.yellowWords) { delete p.yellowWords; delete p.redWords; }
      if (p.yellowGrade && p.redGrade && p.redGrade < p.yellowGrade) { delete p.yellowGrade; delete p.redGrade; }
    });
    out.workspace = sanitizeWorkspace(out.workspace || prefs.workspace);
    return Object.assign({}, prefs, out);
  }

  if (document.readyState === "loading") on(document, "DOMContentLoaded", init);
  else init();
})();

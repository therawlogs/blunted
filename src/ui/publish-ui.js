/* Blunted Direct Publishing UI sub-controller.
   Zero innerHTML, zero fetch/XHR, single-modal rule (in-dialog confirmations),
   immediate password clearing, Ghost draft-first default, X 2-step live confirmation,
   air-gapped Portable HTML handoff. */
window.BluntedPublishUI = (host) => {
  "use strict";
  var D = window.BluntedDOM, $ = D.$, el = D.el, btn = D.btn, on = D.on, add = D.add;
  function Engine() { return window.BluntedEngine || {}; }
  function Tauri() { return host.getTauri ? host.getTauri() : null; }
  function isDesktopPublish() {
    var t = Tauri();
    return Boolean(t && t.connectors && t.publish);
  }

  var connectors = [];
  var savedSlotsById = {};
  var connectorsLoaded = false;
  var editingConnector = null;
  var confirmDeleteConnectorId = null;
  var activeTab = "publish"; // "publish" | "receipts"
  var selectedConnectorId = "";
  var selectedMode = "draft"; // "draft" | "publish"
  var updateReceiptId = "";
  var overwriteConflict = false;
  var xLiveConfirmed = false;
  var includeSnippets = true;
  var dryRunView = "rendered"; // "rendered" | "raw"
  var dryRunResult = null;
  var publishStatusMsg = "";
  var lastPartialReceipt = null;
  var chunkProgress = {}; // index -> ChunkReceipt
  var progressUnlisten = null;

  function loadConnectors() {
    if (!isDesktopPublish()) return Promise.resolve([]);
    return Tauri().connectors.list().then((res) => {
      connectors = (res && Array.isArray(res.connectors)) ? res.connectors : [];
      savedSlotsById = (res && res.savedSlotsById) || {};
      connectorsLoaded = true;
      return connectors;
    }).catch(() => {
      return connectors;
    });
  }

  function hasConnectors() {
    return connectors.length > 0;
  }

  function parseHostFromUrl(urlStr) {
    try {
      var u = new URL(urlStr);
      return u.hostname.toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function defaultConnectorDraft(kind) {
    var now = new Date().toISOString();
    var id = "conn-" + kind + "-" + Date.now().toString(36);
    if (kind === "ghost") {
      return {
        id: id, name: "Ghost Site", kind: "ghost", enabled: true,
        allowedHosts: [], allowLocalhost: false, baseUrl: "https://",
        webhookHeaders: {}, cliArgs: [], cliConsent: false, defaultMode: "draft",
        createdAt: now, updatedAt: now,
      };
    }
    if (kind === "x") {
      return {
        id: id, name: "X Account", kind: "x", enabled: true,
        allowedHosts: ["api.x.com", "api.twitter.com"], allowLocalhost: false,
        baseUrl: "https://api.x.com", webhookHeaders: {}, cliArgs: [], cliConsent: false,
        defaultMode: "publish", createdAt: now, updatedAt: now,
      };
    }
    if (kind === "webhook") {
      return {
        id: id, name: "Webhook", kind: "webhook", enabled: true,
        allowedHosts: [], allowLocalhost: false, baseUrl: "https://",
        webhookAuthMode: "hmac_sha256_header", webhookHeaderName: "X-API-Key",
        webhookHeaders: {}, webhookExtract: { idPath: "id", urlPath: "url", statusPath: "status" },
        cliArgs: [], cliConsent: false, defaultMode: "draft", createdAt: now, updatedAt: now,
      };
    }
    return {
      id: id, name: "Local CLI Pipe", kind: "cli", enabled: true,
      allowedHosts: [], allowLocalhost: false, baseUrl: null,
      webhookHeaders: {}, cliPath: "", cliArgs: [], cliSha256: "", cliConsent: false,
      cliTimeoutMs: 60000, defaultMode: "draft", createdAt: now, updatedAt: now,
    };
  }

  function renderConnectorsSettings() {
    var root = $("connectorsSettingsRoot");
    if (!root) return;
    root.textContent = "";

    if (!isDesktopPublish()) {
      var card = el("div", null, "studio-card");
      add(card, "h4", "Air-gapped Portable HTML build");
      add(card, "p", "Direct API publishing is disabled in the portable HTML file so it never makes network requests or stores secrets in browser storage. Use Publish… to copy Rich HTML, copy thread posts, or export Markdown with frontmatter. Install the desktop app (macOS/Windows) for direct Ghost, X, Webhook, and SHA-256-pinned CLI publishing.", "muted");
      root.appendChild(card);
      return;
    }

    if (!connectorsLoaded) {
      add(root, "p", "Loading configured connectors…", "muted");
      loadConnectors().then(() => { renderConnectorsSettings(); });
      return;
    }

    // In-dialog delete confirmation (WKWebView single-modal rule)
    if (confirmDeleteConnectorId) {
      var target = connectors.find((c) => { return c.id === confirmDeleteConnectorId; });
      var cBox = el("div", null, "studio-card");
      add(cBox, "h4", "Delete connector “" + ((target && target.name) || confirmDeleteConnectorId) + "”?");
      add(cBox, "p", "Removes the connector configuration and deletes its saved secrets from OS Keychain. Existing article publication receipts stay intact.", "muted");
      var cr = el("div", null, "studio-row");
      btn(cr, "connDelCancel", "Cancel", "settings-secondary", () => { confirmDeleteConnectorId = null; renderConnectorsSettings(); });
      btn(cr, "connDelConfirm", "Delete connector", "settings-secondary", () => {
        var delId = confirmDeleteConnectorId;
        confirmDeleteConnectorId = null;
        Tauri().connectors.remove(delId).then((list) => {
          connectors = Array.isArray(list) ? list : connectors.filter((c) => { return c.id !== delId; });
          delete savedSlotsById[delId];
          host.onConnectorsChanged();
          renderConnectorsSettings();
          host.announce("Connector deleted and Keychain secret purged.");
        }).catch((e) => {
          host.announce("Could not delete connector: " + String(e));
        });
      });
      cBox.appendChild(cr);
      root.appendChild(cBox);
      return;
    }

    // Add buttons
    var addRow = el("div", null, "studio-row");
    [["ghost", "+ Ghost"], ["x", "+ X (OAuth 1.0a)"], ["webhook", "+ Webhook"], ["cli", "+ Local CLI"]].forEach((pair) => {
      btn(addRow, "addConn-" + pair[0], pair[1], "settings-secondary", () => {
        editingConnector = defaultConnectorDraft(pair[0]);
        renderConnectorsSettings();
      });
    });
    root.appendChild(addRow);

    if (editingConnector) {
      renderConnectorEditor(root, editingConnector);
    }

    if (!connectors.length && !editingConnector) {
      add(root, "p", "No connectors configured yet. Blunted stays completely offline until you add one and click Test or Publish.", "muted");
      return;
    }

    connectors.forEach((c) => {
      var card = el("div", null, "studio-card");
      var head = el("div", null, "studio-row");
      add(head, "strong", c.name);
      add(head, "span", c.kind.toUpperCase(), "badge-inherited");
      var slots = savedSlotsById[c.id] || [];
      if (c.kind === "cli") {
        add(head, "span", c.cliSha256 ? "SHA-256 pinned" : "Unpinned", c.cliSha256 ? "badge-ok" : "badge-advisory");
      } else {
        add(head, "span", slots.length ? "Saved in OS Keychain (" + slots.length + ")" : "No secret saved", slots.length ? "badge-ok" : "badge-advisory");
      }
      card.appendChild(head);
      if (c.baseUrl) add(card, "p", c.baseUrl, "muted small-mono");
      if (c.cliPath) add(card, "p", c.cliPath, "muted small-mono");

      var statusLine = el("p", "", "muted");
      var actions = el("div", null, "studio-row");
      btn(actions, null, "Edit", "context-pill", () => {
        editingConnector = JSON.parse(JSON.stringify(c));
        renderConnectorsSettings();
      });
      btn(actions, null, "Test connection", "context-pill", () => {
        statusLine.textContent = "Testing…";
        Tauri().connectors.test(c.id).then((res) => {
          statusLine.textContent = res && res.message ? res.message : "Connection OK.";
          host.announce(statusLine.textContent);
        }).catch((err) => {
          statusLine.textContent = "Test failed: " + formatError(err);
        });
      });
      if (slots.length) {
        btn(actions, null, "Clear secret", "context-pill", () => {
          Tauri().connectors.clearSecret(c.id).then(() => {
            savedSlotsById[c.id] = [];
            renderConnectorsSettings();
            host.announce("Cleared saved secret from OS Keychain.");
          }).catch((e) => { statusLine.textContent = "Could not clear secret: " + String(e); });
        });
      }
      btn(actions, null, "Delete…", "context-pill", () => {
        confirmDeleteConnectorId = c.id;
        renderConnectorsSettings();
      });
      card.appendChild(actions);
      card.appendChild(statusLine);
      root.appendChild(card);
    });
  }

  function renderConnectorEditor(root, draft) {
    var box = el("div", null, "studio-card");
    add(box, "h4", "Configure " + draft.kind.toUpperCase() + " connector");
    var msg = el("p", "", "muted");
    var nameInp = D.textRow(box, "connEditName", "Name", draft.name || "");
    var urlInp = null, hostsInp = null, localChk = null, authSel = null, hdrInp = null;
    var idPathInp = null, urlPathInp = null, statusPathInp = null, argsInp = null, consentChk = null;
    var secretInputs = {};

    if (draft.kind !== "cli") {
      urlInp = D.textRow(box, "connEditUrl", draft.kind === "ghost" ? "Ghost Site URL" : draft.kind === "x" ? "X API Base URL" : "Webhook URL (HTTPS)", draft.baseUrl || "", {
        type: "url", placeholder: draft.kind === "ghost" ? "https://yourblog.com" : "https://example.com/hook",
      });
      hostsInp = D.textRow(box, "connEditHosts", "Allowed hosts (comma-separated, no *)", (draft.allowedHosts || []).join(", "));
      localChk = D.checkRow(box, "connEditLocalhost", "Allow http://localhost / 127.0.0.1 (local testing only)", draft.allowLocalhost);
    }

    var addSecretField = (slot, label, placeholder) => {
      secretInputs[slot] = D.textRow(box, "connSecret-" + slot, label, "", {
        type: "password", autocomplete: "off",
        placeholder: (savedSlotsById[draft.id] || []).includes(slot) ? "Saved in OS Keychain (leave blank to keep)" : placeholder,
      });
    };

    if (draft.kind === "ghost") {
      addSecretField("adminApiKey", "Ghost Admin API key (id:hex)", "641a...:abcd1234...");
    } else if (draft.kind === "x") {
      [["apiKey", "API Key (Consumer Key)", "Enter API key"], ["apiSecret", "API Secret", "Enter API secret"],
       ["accessToken", "Access Token", "Enter access token"], ["accessTokenSecret", "Access Token Secret", "Enter access token secret"]]
        .forEach((s) => { addSecretField(s[0], s[1], s[2]); });
    } else if (draft.kind === "webhook") {
      authSel = D.selectRow(box, null, "Auth mode", [
        ["none", "None"], ["bearer", "Bearer token"], ["api_key_header", "API key header"],
        ["hmac_sha256_header", "HMAC-SHA256 (X-Blunted-Signature-256)"],
      ], draft.webhookAuthMode || "none");
      hdrInp = D.textRow(box, null, "Auth header name (API key mode)", draft.webhookHeaderName || "X-API-Key");
      addSecretField("secret", "Secret / Bearer token", "Stored in OS Keychain only");
      var ex = draft.webhookExtract || {};
      idPathInp = D.textRow(box, null, "Response ID path (dotted JSON)", ex.idPath || "");
      urlPathInp = D.textRow(box, null, "Response URL path", ex.urlPath || "");
      statusPathInp = D.textRow(box, null, "Response status path", ex.statusPath || "");
    } else if (draft.kind === "cli") {
      var pLine = el("p", draft.cliPath ? "Executable: " + draft.cliPath : "No executable selected.", "muted small-mono");
      var shaLine = el("p", draft.cliSha256 ? "Pinned SHA-256: " + draft.cliSha256 : "SHA-256 not yet pinned.", "muted small-mono");
      btn(box, "connCliPickBtn", "Pick executable & compute SHA-256…", "settings-secondary", () => {
        if (!Tauri() || !Tauri().cli) return;
        Tauri().cli.pickAndHash().then((res) => {
          if (!res) return;
          draft.cliPath = res.path;
          draft.cliSha256 = res.sha256;
          pLine.textContent = "Executable: " + res.path;
          shaLine.textContent = "Pinned SHA-256: " + res.sha256;
        }).catch((e) => { msg.textContent = "Pick failed: " + String(e); });
      });
      box.appendChild(pLine);
      box.appendChild(shaLine);
      argsInp = D.textRow(box, null, "Arguments (space-separated)", (draft.cliArgs || []).join(" "));
      consentChk = D.checkRow(box, null, "I trust this executable and approve direct execution (no shell) when its SHA-256 matches.", draft.cliConsent);
    }

    var btns = el("div", null, "studio-row");
    btn(btns, "connSaveBtn", "Save connector", "settings-secondary", async () => {
      draft.name = nameInp.value.trim() || draft.name;
      draft.updatedAt = new Date().toISOString();
      if (draft.kind !== "cli") {
        draft.baseUrl = urlInp.value.trim();
        var hosts = hostsInp.value.split(",").map((h) => { return h.trim().toLowerCase(); }).filter(Boolean);
        if (!hosts.length && draft.baseUrl) {
          var parsed = parseHostFromUrl(draft.baseUrl);
          if (parsed) hosts = [parsed];
        }
        draft.allowedHosts = hosts;
        draft.allowLocalhost = Boolean(localChk.checked);
      }
      if (draft.kind === "webhook") {
        draft.webhookAuthMode = authSel.value;
        draft.webhookHeaderName = hdrInp.value.trim();
        draft.webhookExtract = {
          idPath: idPathInp.value.trim() || null,
          urlPath: urlPathInp.value.trim() || null,
          statusPath: statusPathInp.value.trim() || null,
        };
      }
      if (draft.kind === "cli") {
        draft.cliArgs = argsInp.value.trim() ? argsInp.value.trim().split(/\s+/) : [];
        draft.cliConsent = Boolean(consentChk.checked);
      }
      // Save secrets to OS Keychain and IMMEDIATELY clear password DOM fields
      var toStore = {};
      Object.keys(secretInputs).forEach((slot) => {
        var inp = secretInputs[slot];
        var val = inp.value;
        inp.value = ""; // clear DOM immediately regardless of outcome
        if (val && val.trim()) toStore[slot] = val.trim();
      });
      try {
        var list = await Tauri().connectors.save(draft);
        if (Object.keys(toStore).length) {
          await Tauri().connectors.setSecret(draft.id, toStore);
        }
        connectors = Array.isArray(list) ? list : connectors;
        await loadConnectors();
        editingConnector = null;
        host.onConnectorsChanged();
        renderConnectorsSettings();
        host.announce("Saved connector “" + draft.name + "”.");
      } catch (e) {
        msg.textContent = "Could not save: " + formatError(e);
      }
    });
    btn(btns, "connCancelBtn", "Cancel", "context-pill", () => {
      Object.keys(secretInputs).forEach((slot) => { secretInputs[slot].value = ""; });
      editingConnector = null;
      renderConnectorsSettings();
    });
    box.appendChild(btns);
    box.appendChild(msg);
    root.appendChild(box);
  }

  function formatError(err) { return parseErrorObj(err).message; }

  function parseErrorObj(err) {
    var raw = typeof err === "string" ? err : (err && err.message) || String(err);
    try {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.code) return parsed;
    } catch (e) {}
    return { code: "Error", message: raw };
  }

  function currentPayload(modeOverride, updateRef) {
    var E = Engine();
    if (!E.buildPublishPayload) return null;
    return E.buildPublishPayload({
      article: host.getState(),
      personal: host.getPersonal ? host.getPersonal() : null,
      platformTarget: host.getCurrentTarget ? host.getCurrentTarget() : null,
      mode: modeOverride || selectedMode,
      includeSnippets: includeSnippets,
      updateReceipt: updateRef || null,
    });
  }

  function openPublish(tab) {
    activeTab = tab === "receipts" ? "receipts" : "publish";
    dryRunResult = null;
    publishStatusMsg = "";
    xLiveConfirmed = false;
    overwriteConflict = false;
    chunkProgress = {};
    if (isDesktopPublish()) {
      loadConnectors().then(() => {
        if (!selectedConnectorId || !connectors.some((c) => c.id === selectedConnectorId)) {
          var t = host.getCurrentTarget ? host.getCurrentTarget() : null;
          var preferred = t && connectors.find((c) => c.kind === t.platformId);
          selectedConnectorId = preferred ? preferred.id : (connectors[0] ? connectors[0].id : "");
        }
        var conn = connectors.find((c) => c.id === selectedConnectorId);
        selectedMode = (conn && conn.kind === "x") ? "publish" : "draft";
        renderPublishDialog();
      });
      if (!progressUnlisten && Tauri().publish.onProgress) {
        Tauri().publish.onProgress((chunk) => {
          if (chunk && typeof chunk.index === "number") {
            chunkProgress[chunk.index] = chunk;
            if (!$("publishDialog").hidden) renderPublishDialog();
          }
        }).then((fn) => { progressUnlisten = fn; }).catch(() => {});
      }
    }
    renderPublishDialog();
    host.openPanel("publishDialog");
  }

  function renderPublishDialog() {
    var root = $("publishDialogRoot");
    if (!root) return;
    root.textContent = "";

    var tabs = add(root, "div", null, "studio-row");
    var pubCount = Array.isArray(host.getState().publications) ? host.getState().publications.length : 0;
    btn(tabs, "pubTabPublish", "Publish", "context-pill" + (activeTab === "publish" ? " is-active" : ""), () => { activeTab = "publish"; renderPublishDialog(); }).setAttribute("aria-pressed", activeTab === "publish" ? "true" : "false");
    btn(tabs, "pubTabReceipts", "Receipts (" + pubCount + ")", "context-pill" + (activeTab === "receipts" ? " is-active" : ""), () => { activeTab = "receipts"; renderPublishDialog(); }).setAttribute("aria-pressed", activeTab === "receipts" ? "true" : "false");

    if (activeTab === "receipts") { renderReceiptsTab(root); return; }

    var E = Engine(), s = host.getState(), prefs = host.getPrefs(), analysis = host.getLastAnalysis();
    var pIssues = (analysis && analysis.platform && Array.isArray(analysis.platform.issues)) ? analysis.platform.issues : [];
    var blockers = pIssues.filter((i) => i.blocking), advisories = pIssues.filter((i) => !i.blocking);

    add(root, "div", "Privacy Guarantee: Private notes, cuts, checkpoints, keeps, and alternatives are structurally excluded from every publish payload and export.", "publish-privacy-banner");
    if (prefs.privateSession) add(root, "div", "Private session is active. Publishing receipts and checkpoints will not persist after closing.", "publish-warning");
    if (blockers.length) {
      var bBox = add(root, "div", null, "publish-warning");
      add(bBox, "strong", blockers.length + " platform blocker" + (blockers.length === 1 ? "" : "s") + " must be fixed before live publishing:");
      var ul = add(bBox, "ul");
      blockers.forEach((b) => add(ul, "li", b.explanation));
    } else if (advisories.length) {
      add(root, "p", advisories.length + " advisory note" + (advisories.length === 1 ? "" : "s") + " (does not block publishing).", "muted");
    }

    D.checkRow(root, null, "Append selected CTA / sign-off snippet (never modifies manuscript)", includeSnippets, (c) => {
      includeSnippets = c; dryRunResult = null; renderPublishDialog();
    });

    if (!isDesktopPublish()) { renderPortableHandoff(root, s, E); return; }

    if (!connectors.length) {
      var empty = add(root, "div", null, "studio-card");
      add(empty, "p", "No direct publishing connectors are configured yet.", "muted");
      btn(empty, "pubOpenConnectors", "Configure connectors in Settings…", "settings-secondary", () => {
        host.closePanel("publishDialog");
        host.openSettings("Connectors");
      });
      return;
    }

    D.selectRow(root, "pubConnectorSel", "Connector", connectors.map((c) => [c.id, c.name + " (" + c.kind.toUpperCase() + ")"]), selectedConnectorId, (v) => {
      selectedConnectorId = v;
      var nc = connectors.find((x) => x.id === v);
      selectedMode = (nc && nc.kind === "x") ? "publish" : "draft";
      xLiveConfirmed = false; dryRunResult = null; updateReceiptId = ""; renderPublishDialog();
    });

    var conn = connectors.find((c) => c.id === selectedConnectorId) || connectors[0];
    if (E.findDuplicatePublishWarning && !updateReceiptId) {
      var dup = E.findDuplicatePublishWarning(s, conn.id, (s.platform && s.platform.targetId) || "general");
      if (dup) add(root, "p", "Warning: " + dup.message, "muted");
    }

    if (conn.kind !== "x") {
      D.selectRow(root, "pubModeSel", "Action", [["draft", "Save as Draft (recommended)"], ["publish", "Publish Live"]], selectedMode, (v) => {
        selectedMode = v; dryRunResult = null; renderPublishDialog();
      });
    }

    if (conn.kind === "ghost") {
      var ghostReceipts = (s.publications || []).filter((r) => r && r.connectorId === conn.id && r.externalId && !r.readOnly);
      if (ghostReceipts.length) {
        D.selectRow(root, null, "Target post", [["", "Create new Ghost post/page"]].concat(ghostReceipts.map((gr) => [gr.receiptId, "Update existing (" + gr.externalId + " · " + gr.status + ")"])), updateReceiptId, (v) => {
          updateReceiptId = v; overwriteConflict = false; dryRunResult = null; renderPublishDialog();
        });
        if (updateReceiptId) {
          D.checkRow(root, null, "Overwrite if modified remotely on Ghost", overwriteConflict, (c) => { overwriteConflict = c; });
        }
      }
    }

    if (conn.kind === "x") {
      D.checkRow(root, "pubXConfirmChk", "Confirm live post on X (X API v2 has no server-side draft mode)", xLiveConfirmed, (c) => {
        xLiveConfirmed = c; renderPublishDialog();
      });
    }

    var vRow = add(root, "div", null, "studio-row");
    btn(vRow, "pubPreviewRendered", "Rendered preview", "context-pill" + (dryRunView === "rendered" ? " is-active" : ""), () => { dryRunView = "rendered"; renderPublishDialog(); });
    btn(vRow, "pubPreviewRaw", "Dry-run HTTP preview", "context-pill" + (dryRunView === "raw" ? " is-active" : ""), () => {
      dryRunView = "raw";
      var pl = buildSelectedPayload(conn, s);
      if (pl) {
        Tauri().publish.dryRun(conn.id, pl).then((dr) => { dryRunResult = dr; renderPublishDialog(); })
          .catch((err) => { publishStatusMsg = "Dry-run failed: " + formatError(err); renderPublishDialog(); });
      }
    });

    if (dryRunView === "raw" && dryRunResult) {
      add(root, "pre", dryRunResult.summary + "\n\n" + dryRunResult.steps.map((st) => st.method + " " + st.url + "\n" + JSON.stringify(st.headers, null, 2) + "\n\n" + st.bodyPreview).join("\n---\n"), "desk-excerpt");
    } else {
      var plPrev = buildSelectedPayload(conn, s);
      add(root, "pre", plPrev ? ((plPrev.title ? plPrev.title + "\n\n" : "") + (plPrev.parts && plPrev.parts.length > 1 ? plPrev.parts.map((p) => "[" + (p.index + 1) + "/" + p.total + "] " + p.text).join("\n\n---\n\n") : plPrev.plainText)) : "(preview unavailable)", "desk-excerpt");
    }

    var progKeys = Object.keys(chunkProgress).sort((a, b) => Number(a) - Number(b));
    if (progKeys.length) {
      var pBox = add(root, "div", null, "studio-card");
      progKeys.forEach((k) => {
        var ch = chunkProgress[k];
        add(pBox, "p", "Post " + (ch.index + 1) + ": " + ch.status + (ch.externalId ? " (" + ch.externalId + ")" : ch.error ? " — " + ch.error : ""), "muted");
      });
    }

    var actionRow = add(root, "div", null, "studio-row");
    var isBlocked = blockers.length > 0 && selectedMode === "publish";
    var needsXConfirm = conn.kind === "x" && !xLiveConfirmed;
    var label = conn.kind === "x" ? "Publish live to X" : selectedMode === "publish" ? "Publish live" : "Save draft to " + conn.name;
    btn(actionRow, "pubExecuteBtn", label, "settings-secondary", () => executePublish(conn, s, null)).disabled = host.isPublishing() || isBlocked || needsXConfirm;

    if (lastPartialReceipt && lastPartialReceipt.connectorId === conn.id && lastPartialReceipt.status === "partial") {
      var okChunks = (lastPartialReceipt.chunks || []).filter((c) => c.status === "published" && c.externalId);
      if (okChunks.length) {
        var lastOk = okChunks[okChunks.length - 1];
        btn(actionRow, "pubResumeBtn", "Retry from Post " + (lastOk.index + 2), "settings-secondary", () => executePublish(conn, s, {
          receiptId: lastPartialReceipt.receiptId, resumeFromIndex: lastOk.index + 1, resumeParentId: lastOk.externalId, existingChunks: okChunks,
        }));
      }
    }

    if (publishStatusMsg) add(root, "p", publishStatusMsg, "muted");
  }

  function buildSelectedPayload(conn, article) {
    var upd = null;
    if (updateReceiptId) {
      var rec = (article.publications || []).find((r) => { return r && r.receiptId === updateReceiptId; });
      if (rec) upd = { externalId: rec.externalId, revisionToken: rec.revisionToken || null, overwriteConflict: overwriteConflict };
    }
    return currentPayload(conn && conn.kind === "x" ? "publish" : selectedMode, upd);
  }

  async function executePublish(conn, article, resumeCtx) {
    if (host.isPublishing()) return;
    var payload = buildSelectedPayload(conn, article);
    if (!payload) return;
    host.setPublishing(true);
    publishStatusMsg = resumeCtx ? "Resuming thread…" : "Publishing to " + conn.name + "…";
    if (!resumeCtx) chunkProgress = {};
    renderPublishDialog();
    try {
      var receipt = await Tauri().publish.execute(conn.id, payload, resumeCtx || null);
      lastPartialReceipt = null;
      host.recordPublishReceipt(receipt, "Published to " + conn.name + " (" + receipt.status + ")");
      publishStatusMsg = "Done (" + receipt.status + ")." + (receipt.externalUrl ? " URL: " + receipt.externalUrl : "");
      activeTab = "receipts";
      host.announce(publishStatusMsg);
    } catch (err) {
      var eo = parseErrorObj(err);
      if (eo.partialReceipt) {
        lastPartialReceipt = eo.partialReceipt;
        host.recordPublishReceipt(eo.partialReceipt, null);
      }
      publishStatusMsg = eo.message || formatError(err);
      host.announce("Publish failed: " + publishStatusMsg);
    } finally {
      host.setPublishing(false);
      renderPublishDialog();
    }
  }

  function renderPortableHandoff(root, article, E) {
    var card = el("div", null, "studio-card");
    add(card, "h4", "Air-gapped handoff (Portable HTML)");
    add(card, "p", "Copy formatted content directly into Ghost, X, or any editor with zero network access.", "muted");
    var row = el("div", null, "studio-row");
    btn(row, "pubCopyRichHtml", "Copy Rich HTML", "settings-secondary", () => {
      var pl = currentPayload("draft", null);
      if (!pl) return;
      if (host.copyRichHtml) host.copyRichHtml(pl.html, pl.plainText);
      else host.copyText(pl.html);
    });
    btn(row, "pubCopyPlain", "Copy post / thread text", "settings-secondary", () => {
      var pl = currentPayload("publish", null);
      if (!pl) return;
      var txt = pl.parts && pl.parts.length > 1 ? pl.parts.map((p) => { return p.text; }).join("\n\n---\n\n") : pl.plainText;
      host.copyText(txt);
    });
    btn(row, "pubExportFmMd", "Export Markdown + frontmatter", "settings-secondary", () => {
      var fm = E.serializeFrontmatter && article.platform && article.platform.metadata
        ? E.serializeFrontmatter({ title: article.title, ...article.platform.metadata })
        : "";
      var md = E.exportArticle ? E.exportArticle(article.title, article.body, { headline: false, markdown: true, frontmatter: fm || null }) : article.body;
      host.downloadFile((article.title || "article").replace(/[^\p{L}\p{N}._ -]/gu, "_") + ".md", md, "text/markdown;charset=utf-8");
    });
    btn(row, "pubLogHandoff", "Log manual handoff receipt", "context-pill", () => {
      var pl = currentPayload("draft", null);
      if (!pl) return;
      var now = new Date().toISOString();
      var rcpt = {
        receiptId: "rcpt-handoff-" + Date.now().toString(36),
        connectorId: "manual-handoff",
        connectorName: "Portable handoff",
        platformId: pl.platformId,
        targetId: pl.targetId,
        mode: "handoff",
        status: "handoff",
        contentHash: pl.contentHash,
        publishedAt: now,
        updatedAt: now,
        readOnly: false,
      };
      host.recordPublishReceipt(rcpt, null);
      activeTab = "receipts";
      renderPublishDialog();
    });
    card.appendChild(row);
    root.appendChild(card);
  }

  function renderReceiptsTab(root) {
    var s = host.getState();
    var E = Engine();
    var list = Array.isArray(s.publications) ? s.publications.slice().reverse() : [];
    if (!list.length) {
      add(root, "p", "No publication receipts recorded for this article yet.", "muted");
      return;
    }
    var currentPl = currentPayload(selectedMode, null);
    var curHash = currentPl ? currentPl.contentHash : "";
    list.forEach((rec) => {
      var card = el("div", null, "studio-card");
      var head = el("div", null, "studio-row");
      add(head, "strong", rec.connectorName || rec.connectorId);
      add(head, "span", rec.status, rec.status === "partial" ? "badge-advisory" : rec.status === "published" ? "badge-ok" : "badge-inherited");
      if (rec.readOnly) add(head, "span", "Imported (read-only)", "badge-inherited");
      if (E.isReceiptStale && E.isReceiptStale(rec, curHash)) {
        add(head, "span", "Draft modified since published", "badge-overridden");
      }
      card.appendChild(head);
      add(card, "p", rec.targetId + " · " + rec.publishedAt, "muted small-mono");
      if (rec.externalUrl) add(card, "p", rec.externalUrl, "muted small-mono");
      var acts = el("div", null, "studio-row");
      if (rec.externalUrl && Tauri() && Tauri().openExternal) {
        btn(acts, null, "Open published URL", "context-pill", () => {
          Tauri().openExternal(rec.externalUrl).catch((e) => { host.announce("Could not open URL: " + String(e)); });
        });
      }
      if (!rec.readOnly && rec.platformId === "ghost" && rec.externalId && isDesktopPublish()) {
        btn(acts, null, "Update existing", "context-pill", () => {
          selectedConnectorId = rec.connectorId;
          updateReceiptId = rec.receiptId;
          activeTab = "publish";
          renderPublishDialog();
        });
      }
      if (!rec.readOnly && rec.status === "partial" && isDesktopPublish()) {
        var okChunks = (rec.chunks || []).filter((c) => { return c.status === "published" && c.externalId; });
        if (okChunks.length) {
          var lastOk = okChunks[okChunks.length - 1];
          btn(acts, null, "Resume from Post " + (lastOk.index + 2), "context-pill", () => {
            var conn = connectors.find((c) => { return c.id === rec.connectorId; });
            if (!conn) return;
            executePublish(conn, s, {
              receiptId: rec.receiptId,
              resumeFromIndex: lastOk.index + 1,
              resumeParentId: lastOk.externalId,
              existingChunks: okChunks,
            });
          });
        }
      }
      if (acts.children.length) card.appendChild(acts);
      root.appendChild(card);
    });
  }

  function onClear() {
    connectors = [];
    savedSlotsById = {};
    connectorsLoaded = false;
    editingConnector = null;
    confirmDeleteConnectorId = null;
    lastPartialReceipt = null;
    dryRunResult = null;
    chunkProgress = {};
  }

  return {
    loadConnectors: loadConnectors,
    hasConnectors: hasConnectors,
    renderConnectorsSettings: renderConnectorsSettings,
    openPublish: openPublish,
    onClear: onClear,
  };
};

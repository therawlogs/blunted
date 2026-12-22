/* blunted Tauri adapter — loaded ONLY in the desktop shell (see
   scripts/bundle-tauri.mjs). Never part of dist/index.html.
   Bridges window.__BLUNTED_TAURI__ using the raw __TAURI__ IPC globals so the
   shell needs no npm dependencies. */
(function () {
  "use strict";
  var T = window.__TAURI__ || {};
  var core = T.core, ev = T.event;
  if (!core || !core.invoke) return; // not under Tauri: web app falls back

  function click(id) {
    var el = document.getElementById(id);
    if (el && el.click) el.click();
  }

  window.__BLUNTED_TAURI__ = {
    loadDoc: async function () {
      var res = await core.invoke("blunted_library_load", { allowDefault: false });
      // Folder selection must finish before migrating into that folder.
      if (res.needs_folder) {
        await core.invoke("blunted_choose_folder");
        res = await core.invoke("blunted_library_load", { allowDefault: true });
      }
      return { doc: null, prefs: res.prefs, articles: res.articles,
        location: res.location, recovered: res.recovered,
        legacyProfile: res.legacy_profile || null };
    },
    // Availability-only retry: never runs folder selection or returns a document
    // for startup adoption. The UI keeps the active writing and preferences.
    retryLibrary: async function () {
      return core.invoke("blunted_library_retry");
    },
    library: true,
    chooseFolder: function () { return core.invoke("blunted_choose_folder"); },
    openFile: function () { return core.invoke("blunted_open_file"); },
    saveDoc: function (payload) {
      return core.invoke("blunted_library_save", { doc: payload.doc, prefs: payload.prefs });
    },
    savePrefs: function (prefs) { return core.invoke("blunted_save_prefs", { prefs: prefs }); },
    clearAll: function () { return core.invoke("blunted_clear"); },
    copyText: function (text) { return core.invoke("blunted_copy", { text: text }); },
    copyHtml: function (html, text) { return core.invoke("blunted_copy_html", { html: html, text: text }); },
    connectors: {
      list: function () { return core.invoke("blunted_connector_list"); },
      save: function (connector) { return core.invoke("blunted_connector_save", { connector: connector }); },
      remove: function (id) { return core.invoke("blunted_connector_delete", { id: id }); },
      setSecret: function (id, secrets) { return core.invoke("blunted_connector_set_secret", { id: id, secrets: secrets }); },
      clearSecret: function (id) { return core.invoke("blunted_connector_clear_secret", { id: id }); },
      test: function (id) { return core.invoke("blunted_connector_test", { id: id }); },
    },
    publish: {
      dryRun: function (connectorId, payload) { return core.invoke("blunted_publish_dry_run", { connectorId: connectorId, payload: payload }); },
      execute: function (connectorId, payload, resume) { return core.invoke("blunted_publish_execute", { connectorId: connectorId, payload: payload, resume: resume || null }); },
      onProgress: function (cb) {
        if (!ev || !ev.listen) return Promise.resolve(function () {});
        return ev.listen("blunted-publish-progress", function (e) { cb(e.payload); });
      },
    },
    cli: {
      pickAndHash: function () { return core.invoke("blunted_cli_pick_and_hash"); },
    },
    openExternal: function (url) { return core.invoke("blunted_open_external", { url: url }); },
    print: function () { return core.invoke("blunted_print"); },
    saveFile: function (name, content) {
      return core.invoke("blunted_save_as", { name: name, content: content });
    },
  };

  // Native menu -> web UI actions.
  function onMenu(id) {
    switch (id) {
      case "new": click("btnNew"); break;
      case "open": click("btnOpen"); break;
      case "save": click("saveWorkingCopy"); break;
      case "save-as": click("btnDownload"); break;
      case "settings": click("openPreferences"); break;
      case "publish":
        window.dispatchEvent(new Event("blunted-publish"));
        break;
      case "find": {
        // In-page find UI (same as Cmd/Ctrl+F). Falls back to editor focus
        // if the find bar is unavailable.
        if (!window.dispatchEvent(new Event("blunted-find"))) break;
        var ta2 = document.getElementById("findInput") || document.getElementById("editor");
        if (ta2) ta2.focus();
        break;
      }
      case "view-write": click("viewWrite"); break;
      case "view-review": click("viewReview"); break;
      case "view-read": click("viewPreview"); break;
      case "view-desk": click("openEditorial"); break;
      case "view-articles": click("openArticles"); break;
      case "font-inc":
      case "font-dec": {
        var r = document.getElementById("fontSize");
        if (r) {
          r.value = String((parseInt(r.value, 10) || 16) + (id === "font-inc" ? 1 : -1));
          r.dispatchEvent(new Event("input", { bubbles: true }));
        }
        break;
      }
      case "theme-system":
      case "theme-light":
      case "theme-dark": {
        var s = document.getElementById("themeSel");
        if (s) {
          s.value = id.replace("theme-", "");
          s.dispatchEvent(new Event("change", { bubbles: true }));
        }
        break;
      }
      default: break;
    }
  }

  if (ev && ev.listen) {
    ev.listen("blunted-close", async function () {
      if (window.BluntedWorkspace && await window.BluntedWorkspace.prepareClose()) core.invoke("blunted_close");
    });
    ev.listen("blunted-menu", function (e) { onMenu(e.payload); });
  }
})();

/* Blunted Platform UI sub-controller (X, Ghost, Custom targets).
   Zero innerHTML, single-textarea invariant preserved, feature-detected by app.js. */
window.BluntedPlatformUI = (host) => {
  "use strict";
  var D = window.BluntedDOM, $ = D.$, el = D.el, btn = D.btn, on = D.on, add = D.add;
  function Engine() { return window.BluntedEngine || {}; }

  var overlayTimer = null;
  var foldExpanded = false;

  function ensurePlatformState(article) {
    if (!article.platform) {
      article.platform = {
        version: 1,
        targetId: "general",
        tier: "standard",
        metadata: {
          subtitle: "", slug: "", excerpt: "", tags: [],
          audience: "everyone", visibility: "public",
          metaTitle: "", metaDescription: "", canonicalUrl: "",
          featureImage: "", featureImageAlt: "", featureImageCaption: "", custom: {},
        },
        formatOptions: {
          threadNumbering: "none", includeNumberOnFirst: true,
          customNumberingTemplate: "{n}/{total}", applyClarityDefaults: false,
          signOffId: null, ctaId: null,
        },
      };
    }
    if (!article.platform.metadata) article.platform.metadata = {};
    if (!article.platform.formatOptions) article.platform.formatOptions = { threadNumbering: "none", includeNumberOnFirst: true, customNumberingTemplate: "{n}/{total}", applyClarityDefaults: false };
    return article.platform;
  }

  function currentTarget() {
    var s = host.getState();
    var tid = (s.platform && s.platform.targetId) || "general";
    var E = Engine();
    return E.getPlatformTarget ? E.getPlatformTarget(tid) : { id: "general", name: "General", shortLabel: "General", platformId: "general", surface: "markdown", counting: { strategy: "graphemes", max: 0 }, multipart: { enabled: false }, capabilities: { title: true, headings: true }, metadataFields: [] };
  }

  function isGeneral() {
    return currentTarget().id === "general";
  }

  function getScanOptions() {
    var E = Engine();
    return E.getPlatformScanOptions ? E.getPlatformScanOptions(currentTarget()) : {};
  }

  function browserCopyRichHtml(html, plainText) {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard && navigator.clipboard.write) {
      var item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plainText], { type: "text/plain" }),
      });
      return navigator.clipboard.write([item]).then(() => {
        host.announce("Copied rich HTML to clipboard.");
      }).catch(() => {
        return host.copyText(plainText);
      });
    }
    return host.copyText(plainText);
  }

  function copyRichHtml(html, plainText) {
    if (!html) return host.copyText(plainText);
    var t = host.getTauri();
    if (t && t.copyHtml) {
      return t.copyHtml(html, plainText).then(() => {
        host.announce("Copied rich HTML to clipboard.");
      }).catch(() => {
        return browserCopyRichHtml(html, plainText);
      });
    }
    return browserCopyRichHtml(html, plainText);
  }

  // ---- Active-post counter reusing Engine.splitParts (respects frontmatter/fences) ----
  function sliceActivePost(text, caret, separator) {
    if (!separator) return { index: 0, total: 1, text: text, from: 0, to: text.length };
    var E = Engine();
    var parts;
    if (E.splitParts) {
      var la = host.getLastAnalysis ? host.getLastAnalysis() : null;
      parts = E.splitParts(text, separator, (la && la.excludedRanges) || []);
    } else {
      var lines = text.split("\n"), offsets = [], pos = 0;
      for (var i = 0; i < lines.length; i++) {
        var step = lines[i].length + (i < lines.length - 1 ? 1 : 0);
        if (lines[i].replace(/\r$/, "").trim() === separator) offsets.push({ from: pos, to: pos + step });
        pos += step;
      }
      parts = [];
      var cur = 0;
      for (var j = 0; j <= offsets.length; j++) {
        var b = offsets[j] || null, end = b ? b.from : text.length;
        parts.push({ index: j, from: cur, to: end, rawMarkdown: text.slice(cur, end).trim() });
        if (b) cur = b.to;
      }
    }
    var active = parts[0] || { index: 0, from: 0, to: text.length, rawMarkdown: text };
    for (var k = 0; k < parts.length; k++) {
      if (caret >= parts[k].from) active = parts[k];
      else break;
    }
    return { index: active.index, total: parts.length, text: active.rawMarkdown, from: active.from, to: active.to };
  }

  var statusDom = null;
  var RING_CIRC = 2 * Math.PI * 7;
  function ensureStatusDom(slot) {
    if (statusDom && statusDom.slot === slot && statusDom.countBtn && statusDom.countBtn.parentNode === slot) {
      return statusDom;
    }
    slot.textContent = "";
    var ring = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    ring.setAttribute("viewBox", "0 0 20 20");
    ring.setAttribute("width", "14");
    ring.setAttribute("height", "14");
    ring.setAttribute("aria-hidden", "true");
    ring.classList.add("status-ring");
    var bg = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    bg.setAttribute("cx", "10"); bg.setAttribute("cy", "10"); bg.setAttribute("r", "7");
    bg.setAttribute("fill", "none"); bg.setAttribute("stroke", "currentColor"); bg.setAttribute("stroke-opacity", "0.2"); bg.setAttribute("stroke-width", "2.2");
    var fg = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    fg.setAttribute("cx", "10"); fg.setAttribute("cy", "10"); fg.setAttribute("r", "7");
    fg.setAttribute("fill", "none"); fg.setAttribute("stroke", "currentColor"); fg.setAttribute("stroke-width", "2.2");
    fg.setAttribute("stroke-dasharray", String(RING_CIRC));
    fg.setAttribute("transform", "rotate(-90 10 10)");
    ring.appendChild(bg); ring.appendChild(fg);
    slot.appendChild(ring);
    var countBtn = btn(slot, "statusPlatformCount", "", "status-platform-btn", () => {
      var cur = currentTarget();
      if (cur.multipart && cur.multipart.enabled) host.openOutline();
      else openPlatformPicker();
    });
    var addBreakBtn = btn(slot, "statusAddBreak", "+ Break", "status-platform-btn", () => {
      insertThreadBreak();
    });
    addBreakBtn.setAttribute("title", "Insert post break (Cmd/Ctrl+Enter)");
    var overJumpState = { from: 0, to: 0 };
    var overJumpBtn = btn(slot, "statusOverJump", "", "status-platform-btn is-over", () => {
      host.jumpToOffset(overJumpState.from, overJumpState.to);
    });
    var receiptsBtn = btn(slot, "statusReceipts", "", "status-platform-btn", () => {
      if (host.openPublish) host.openPublish("receipts");
    });
    statusDom = { slot: slot, ring: ring, fg: fg, countBtn: countBtn, addBreakBtn: addBreakBtn, overJumpBtn: overJumpBtn, overJumpState: overJumpState, receiptsBtn: receiptsBtn, lastOffset: "", lastClass: "", lastTitle: "" };
    return statusDom;
  }

  function updateStatusBar(analysisResult) {
    var slot = $("statusPlatform");
    var sep = $("statusPlatformSep");
    if (!slot) return;
    var target = currentTarget();
    if (target.id === "general") {
      if (slot.textContent) slot.textContent = "";
      statusDom = null;
      slot.hidden = true;
      if (sep) sep.hidden = true;
      if (document.body && document.body.dataset) delete document.body.dataset.platformOverlay;
      return;
    }
    slot.hidden = false;
    if (sep) sep.hidden = false;

    var editor = host.getEditor();
    var s = host.getState();
    var tier = (s.platform && s.platform.tier) || "standard";
    var E = Engine();
    var tierSpec = E.resolveTierSpec ? E.resolveTierSpec(target, tier) : { max: (target.counting && target.counting.max) || 0, fold: target.fold };
    var mp = target.multipart && target.multipart.enabled;
    var active = sliceActivePost(editor.value, editor.selectionStart || 0, mp ? (target.multipart.separator || "---") : null);

    var numTok = "";
    if (mp && E.formatNumberingToken && active.total > 1) {
      numTok = E.formatNumberingToken(s.platform && s.platform.formatOptions, active.index, active.total, target);
    }
    var measured = E.measureText
      ? E.measureText(active.text, target.counting || {}, { maxOverride: tierSpec.max, numberingToken: numTok })
      : { weighted: active.text.length, max: tierSpec.max, overBy: 0 };

    var dom = ensureStatusDom(slot);
    if (measured.max > 0) {
      dom.ring.hidden = false;
      var pct = Math.min(1, measured.weighted / measured.max);
      var dash = String(RING_CIRC * (1 - pct));
      if (dom.lastOffset !== dash) { dom.fg.setAttribute("stroke-dashoffset", dash); dom.lastOffset = dash; }
      dom.ring.classList.toggle("is-over", measured.overBy > 0);
      dom.ring.classList.toggle("is-warn", measured.overBy <= 0 && measured.max - measured.weighted <= 20);
    } else {
      dom.ring.hidden = true;
    }

    var textLabel;
    if (mp) {
      textLabel = "Post " + (active.index + 1) + "/" + active.total + ": " + measured.weighted + (measured.max ? " / " + measured.max : "");
      if (measured.overBy > 0) textLabel += " (over by " + measured.overBy + ")";
    } else if (measured.max > 0) {
      textLabel = measured.weighted + " / " + measured.max;
      if (measured.overBy > 0) textLabel += " (over by " + measured.overBy + ")";
    } else {
      textLabel = target.shortLabel;
    }

    if (dom.countBtn.textContent !== textLabel) dom.countBtn.textContent = textLabel;
    var nextClass = "status-platform-btn" + (measured.overBy > 0 ? " is-over" : "");
    if (dom.lastClass !== nextClass) { dom.countBtn.className = nextClass; dom.lastClass = nextClass; }
    var nextTitle = mp ? "Open thread post navigator" : "Switch platform target";
    if (dom.lastTitle !== nextTitle) { dom.countBtn.setAttribute("title", nextTitle); dom.lastTitle = nextTitle; }
    dom.addBreakBtn.hidden = !mp;

    var pReport = analysisResult && analysisResult.platform;
    var badPart = pReport && pReport.totals && pReport.totals.overLimitParts > 0 && mp
      ? pReport.parts.find((p) => { return p.counts.overBy > 0; })
      : null;
    if (badPart) {
      dom.overJumpState.from = badPart.contentFrom;
      dom.overJumpState.to = badPart.contentTo;
      var badLabel = pReport.totals.overLimitParts + " over limit";
      if (dom.overJumpBtn.textContent !== badLabel) dom.overJumpBtn.textContent = badLabel;
      dom.overJumpBtn.hidden = false;
    } else {
      dom.overJumpBtn.hidden = true;
    }

    var pubs = Array.isArray(s.publications) ? s.publications : [];
    if (pubs.length > 0 && host.openPublish) {
      var pubLabel = "Published (" + pubs.length + ")";
      if (dom.receiptsBtn.textContent !== pubLabel) dom.receiptsBtn.textContent = pubLabel;
      dom.receiptsBtn.hidden = false;
    } else {
      dom.receiptsBtn.hidden = true;
    }
  }

  function insertThreadBreak() {
    var target = currentTarget();
    if (!target.multipart || !target.multipart.enabled) return;
    var sep = target.multipart.separator || "---";
    var editor = host.getEditor();
    var before = editor.value.slice(0, editor.selectionStart);
    var prefix = before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : before.length === 0 ? "" : "\n\n";
    var snippet = prefix + sep + "\n\n";
    editor.focus();
    var usedExec = false;
    try { usedExec = document.execCommand("insertText", false, snippet); } catch (e) { usedExec = false; }
    if (!usedExec) {
      var start = editor.selectionStart, end = editor.selectionEnd;
      editor.value = editor.value.slice(0, start) + snippet + editor.value.slice(end);
      editor.setSelectionRange(start + snippet.length, start + snippet.length);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    }
    host.announce("Inserted thread post break.");
  }

  // ---- Debounced #backdrop structural overlay (Write mode medium boundaries) ----
  function scheduleOverlay(analysisResult) {
    clearTimeout(overlayTimer);
    if (document.body.dataset.review === "review") return;
    var target = currentTarget();
    var showOverlay = target.id !== "general" && host.getPrefs().platformGuides !== false &&
      ((target.multipart && target.multipart.enabled) || (target.counting && target.counting.max > 0) || target.fold);
    if (!showOverlay) {
      delete document.body.dataset.platformOverlay;
      return;
    }
    overlayTimer = setTimeout(() => {
      paintOverlay(analysisResult);
    }, 150);
  }

  function paintOverlay(analysisResult) {
    if (document.body.dataset.review === "review") return;
    var backdrop = $("backdrop");
    var editor = host.getEditor();
    var pReport = analysisResult && analysisResult.platform;
    if (!backdrop || !pReport) {
      delete document.body.dataset.platformOverlay;
      return;
    }
    document.body.dataset.platformOverlay = "true";
    var text = editor.value;
    var marks = [];
    for (var i = 0; i < pReport.parts.length; i++) {
      var part = pReport.parts[i];
      if (part.separatorRange) {
        marks.push({ from: part.separatorRange.from, to: part.separatorRange.contentTo, cls: "post-break-mark" });
      }
      if (part.counts && part.counts.overBy > 0 && part.counts.overflowOffset != null) {
        marks.push({ from: part.counts.overflowOffset, to: part.contentTo, cls: "char-overflow-mark" });
      }
      if (part.fold && part.fold.triggered && part.fold.offset != null) {
        marks.push({ from: part.fold.offset, to: Math.min(text.length, part.fold.offset + 1), cls: "fold-line-mark" });
      }
    }
    marks.sort((a, b) => { return a.from - b.from || a.to - b.to; });
    var frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
    var out = frag || backdrop;
    if (!frag) backdrop.textContent = "";
    var cursor = 0;
    for (var k = 0; k < marks.length; k++) {
      var m = marks[k];
      if (m.from < cursor || m.to <= m.from || m.from > text.length) continue;
      if (m.from > cursor) out.appendChild(document.createTextNode(text.slice(cursor, m.from)));
      var span = document.createElement("span");
      span.className = m.cls;
      span.textContent = text.slice(m.from, Math.min(text.length, m.to));
      out.appendChild(span);
      cursor = Math.min(text.length, m.to);
    }
    if (cursor < text.length) out.appendChild(document.createTextNode(text.slice(cursor)));
    if (frag) { backdrop.textContent = ""; backdrop.appendChild(frag); }
    backdrop.scrollTop = editor.scrollTop;
  }

  // ---- Context Strip & Metadata Drawer ----
  function contextPlatformLabel() {
    var target = currentTarget();
    var pLabel = target.shortLabel || target.name;
    var la = host.getLastAnalysis && host.getLastAnalysis();
    if (target.multipart && target.multipart.enabled && la && la.platform) {
      var pc = la.platform.totals.partCount;
      pLabel += " · " + pc + (pc === 1 ? " post" : " posts");
    }
    return pLabel;
  }

  function updateContextStripCount() {
    var b = $("contextPlatformBtn");
    if (!b) { renderContextStrip(); return; }
    var pLabel = contextPlatformLabel();
    if (b.textContent !== pLabel) b.textContent = pLabel;
  }

  function renderContextStrip() {
    var strip = $("contextStrip");
    if (!strip) return;
    strip.textContent = "";
    var s = host.getState();
    var target = currentTarget();
    var left = el("div", null, "context-strip-left");

    btn(left, "contextPlatformBtn", contextPlatformLabel(), "context-pill", openPlatformPicker).setAttribute("aria-haspopup", "dialog");

    // Details toggle for metadata-bearing platforms
    var hasMeta = target.metadataFields && target.metadataFields.length > 0;
    var hasMultipart = target.multipart && target.multipart.enabled;
    var hasTiers = target.counting && target.counting.tiers;
    if (hasMeta || hasMultipart || hasTiers) {
      var drawer = $("platformMetaDrawer");
      var isOpen = drawer && !drawer.hidden;
      var detBtn = btn(left, "contextMetaToggle", hasMeta ? "Details" : "Options", "context-pill", () => {
        if (!drawer) return;
        drawer.hidden = !drawer.hidden;
        detBtn.setAttribute("aria-expanded", drawer.hidden ? "false" : "true");
        if (!drawer.hidden) renderMetaDrawer();
      });
      detBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    } else if ($("platformMetaDrawer")) {
      $("platformMetaDrawer").hidden = true;
    }

    // Back-link for repurposed drafts
    if (s.sourceLink && s.sourceLink.sourceArticleId) {
      var srcLink = btn(left, "contextSourceLink", "Adapted from: " + (s.sourceLink.sourceTitle || "Source"), "context-pill context-source-pill", () => {
        host.switchArticleById(s.sourceLink.sourceArticleId);
      });
      var srcArt = host.findArticle ? host.findArticle(s.sourceLink.sourceArticleId) : null;
      if (srcArt && Engine().isSourceDrifted && Engine().isSourceDrifted(s, srcArt)) {
        srcLink.textContent += " (source updated)";
      }
    }

    strip.appendChild(left);

    var right = el("div", null, "context-strip-right");
    if (target.id !== "general") {
      btn(right, "contextAdaptBtn", "Adapt…", "context-pill", openAdaptDialog);
    }
    if (host.openPublish && (target.id !== "general" || (host.hasConnectors && host.hasConnectors()))) {
      btn(right, "contextPublishBtn", "Publish…", "context-pill context-publish-pill", () => {
        host.openPublish("publish");
      });
    }
    strip.appendChild(right);

    // Update title placeholder for headline-less targets
    var titleEl = $("docTitle");
    if (titleEl) {
      titleEl.placeholder = target.capabilities && target.capabilities.title === false
        ? "Internal draft title (not posted)"
        : "Title";
    }
  }

  function renderMetaDrawer() {
    var drawer = $("platformMetaDrawer");
    if (!drawer) return;
    drawer.textContent = "";
    var s = host.getState();
    var ps = ensurePlatformState(s);
    var target = currentTarget();
    var E = Engine();

    var head = add(drawer, "div", null, "meta-drawer-head");
    add(head, "h3", target.name + " details");
    btn(head, "metaDrawerClose", "Hide", "context-pill", () => {
      drawer.hidden = true;
      var t = $("contextMetaToggle");
      if (t) t.setAttribute("aria-expanded", "false");
    });

    var grid = add(drawer, "div", null, "meta-drawer-grid");

    if (target.counting && target.counting.tiers) {
      D.selectRow(grid, "metaTierSel", "Account tier", [["standard", "Standard (280 chars)"], ["premium", "Premium (25,000 chars, 280 fold)"]], ps.tier || "standard", (v) => {
        ps.tier = v; host.markArticleChanged();
      });
    }

    if (target.multipart && target.multipart.enabled) {
      var tpls = target.multipart.numberingTemplates || { none: "" };
      var numLabels = { none: "None (clean prose)", "suffix-slash": "End: 1/N", "prefix-slash": "Start: 1/N", "prefix-dot": "Start: 1.", "thread-emoji": "Opening 🧵" };
      D.selectRow(grid, "metaThreadNumbering", "Thread numbering", Object.keys(tpls).map((k) => [k, numLabels[k] || k]), ps.formatOptions.threadNumbering || "none", (v) => {
        ps.formatOptions.threadNumbering = v; host.markArticleChanged();
      });
      D.checkRow(grid, null, "Number opening post", ps.formatOptions.includeNumberOnFirst !== false, (c) => {
        ps.formatOptions.includeNumberOnFirst = c; host.markArticleChanged();
      });
    }

    if (target.clarityDefaults) {
      D.checkRow(grid, null, "Use tighter short-form clarity defaults", Boolean(ps.formatOptions.applyClarityDefaults), (c) => {
        ps.formatOptions.applyClarityDefaults = c; host.markArticleChanged();
      });
    }

    (target.metadataFields || []).forEach((f) => {
      if (f.source === "title") return;
      var val = ps.metadata[f.key];
      var fieldId = "metaField-" + f.key;
      var field = add(grid, "div", null, "meta-field");
      var fHead = add(field, "div", null, "meta-field-head");
      var lbl = add(fHead, "label", f.label);
      lbl.setAttribute("for", fieldId);
      var counter = f.maxLength > 0 ? (lbl.appendChild(document.createTextNode(" ")), add(lbl, "span", "", "muted meta-count")) : null;
      var input;
      if (f.type === "select") {
        input = add(field, "select", null, null, fieldId);
        (f.options || []).forEach((opt) => {
          var o = add(input, "option", opt);
          o.value = opt;
          if ((val || f.defaultValue || "") === opt) o.selected = true;
        });
      } else if (f.type === "text") {
        input = add(field, "textarea", null, null, fieldId);
        input.rows = 2;
        input.value = typeof val === "string" ? val : "";
      } else {
        input = add(field, "input", null, null, fieldId);
        input.type = "text";
        input.value = f.type === "tags" ? (Array.isArray(val) ? val.join(", ") : "") : (typeof val === "string" ? val : "");
      }
      if (counter) counter.textContent = String(input.value).length + "/" + f.maxLength;
      on(input, f.type === "select" ? "change" : "input", () => {
        ps.metadata[f.key] = f.type === "tags" ? input.value.split(",").map((t) => t.trim()).filter(Boolean) : input.value;
        if (counter) counter.textContent = String(input.value).length + "/" + f.maxLength;
        host.markArticleChanged(true);
      });
      if (f.key === "slug") {
        btn(fHead, "metaAutoSlug", "From title", "context-pill meta-inline-btn", () => {
          var slug = E.slugifyTitle ? E.slugifyTitle(s.title) : "";
          ps.metadata.slug = slug;
          input.value = slug;
          if (counter) counter.textContent = String(slug).length + "/" + f.maxLength;
          host.markArticleChanged();
        });
      }
    });

    var personal = host.getPersonal ? host.getPersonal() : null;
    var sn = (personal && personal.snippets) || (personal && personal.formatting && personal.formatting.snippets);
    if (sn) {
      [["ctas", "CTA snippet (on publish)", "ctaId"], ["signOffs", "Sign-off snippet (on publish)", "signOffId"]].forEach((sp) => {
        var arr = sn[sp[0]];
        if (!Array.isArray(arr) || !arr.length) return;
        D.selectRow(grid, null, sp[1], [["", "None"]].concat(arr.map((c) => [c.id, c.label])), ps.formatOptions[sp[2]] || "", (v) => {
          ps.formatOptions[sp[2]] = v || null; host.markArticleChanged();
        });
      });
    }

    var fm = E.parseFrontmatter ? E.parseFrontmatter(host.getEditor().value) : null;
    if (fm && fm.data) {
      var fmBar = add(drawer, "div", null, "meta-fm-bar");
      add(fmBar, "span", "YAML frontmatter detected (used as fallback).", "muted");
      btn(fmBar, "metaImportFrontmatter", "Move to details drawer", "context-pill", () => {
        if (fm.data.title && !s.title) { s.title = String(fm.data.title); $("docTitle").value = s.title; }
        ["subtitle", "slug", "excerpt", "canonicalUrl", "metaTitle", "metaDescription", "featureImage", "featureImageAlt"].forEach((k) => {
          if (fm.data[k] && !ps.metadata[k]) ps.metadata[k] = String(fm.data[k]);
        });
        if (Array.isArray(fm.data.tags) && !(ps.metadata.tags && ps.metadata.tags.length)) ps.metadata.tags = fm.data.tags.slice();
        var ed = host.getEditor();
        ed.focus();
        ed.setSelectionRange(fm.from, fm.to);
        try { document.execCommand("delete"); } catch (e) {
          ed.value = ed.value.slice(fm.to);
          ed.dispatchEvent(new Event("input", { bubbles: true }));
        }
        renderMetaDrawer();
        host.markArticleChanged();
        host.announce("Imported frontmatter into details drawer.");
      });
    }
  }

  // ---- Platform Picker & Adapt Dialog (inside shared #contextDialog) ----
  function openPlatformPicker() {
    var body = $("contextDialogBody");
    var heading = $("contextDialogHeading");
    if (!body || !heading) return;
    heading.textContent = "Writing platform";
    body.textContent = "";
    var E = Engine();
    var list = E.listPlatformTargets ? E.listPlatformTargets() : [];
    var activeId = currentTarget().id;

    var grid = el("div", null, "context-list");
    list.forEach((t) => {
      var row = el("button", null, "context-item" + (t.id === activeId ? " is-active" : ""));
      row.type = "button";
      add(row, "strong", t.name);
      var desc = t.id === "general" ? "Standard Markdown article (v2.1 default)"
        : t.multipart && t.multipart.enabled ? "Multi-post · --- breaks · " + (t.counting.max || "no limit") + " weighted chars"
        : t.counting && t.counting.max ? t.surface + " · " + t.counting.max.toLocaleString() + " limit"
        : t.surface + (t.metadataFields && t.metadataFields.length ? " · metadata & SEO" : "");
      add(row, "span", desc, "muted");
      on(row, "click", () => {
        selectTarget(t.id);
        host.closePanel("contextDialog");
      });
      grid.appendChild(row);
    });
    body.appendChild(grid);

    if (activeId !== "general") {
      var footer = el("div", null, "context-footer");
      btn(footer, "ctxAdaptBtn", "Adapt copy for another platform…", "settings-secondary", openAdaptDialog);
      body.appendChild(footer);
    }
    host.openPanel("contextDialog");
  }

  function selectTarget(targetId) {
    var s = host.getState();
    var ps = ensurePlatformState(s);
    ps.targetId = targetId;
    if (host.recordDefaultTarget) host.recordDefaultTarget(targetId);
    renderContextStrip();
    if ($("platformMetaDrawer") && !$("platformMetaDrawer").hidden) renderMetaDrawer();
    host.markArticleChanged();
    host.announce("Platform target set to " + currentTarget().name + ".");
  }

  function openAdaptDialog() {
    var body = $("contextDialogBody");
    var heading = $("contextDialogHeading");
    if (!body || !heading) return;
    heading.textContent = "Adapt for platform";
    body.textContent = "";
    var E = Engine();
    var list = (E.listPlatformTargets ? E.listPlatformTargets() : []).filter((t) => t.id !== "general" && t.id !== currentTarget().id);

    add(body, "p", "Creates a new linked article in your library without modifying this manuscript.", "muted");
    var defTarget = currentTarget().platformId === "ghost" && list.some((t) => t.id === "x:thread") ? "x:thread" : (list[0] ? list[0].id : "");
    var targetSel = D.selectRow(body, null, "Target platform", list.map((t) => [t.id, t.name]), defTarget);
    var modeSel = D.selectRow(body, null, "Starting draft", [["scaffold", "Structured scaffold (pack paragraphs / headings)"], ["full", "Full text copy"], ["blank", "Blank linked draft"]], "scaffold");
    var urlChk = D.checkRow(body, null, "Include link to published source (if receipt exists)", true);

    var actions = add(body, "div", null, "leave-actions");
    btn(actions, "adaptConfirmBtn", "Create linked draft", "settings-secondary", () => {
      host.createAdaptedArticle(targetSel.value, { mode: modeSel.value, includeSourceUrl: urlChk.checked });
      host.closePanel("contextDialog");
    });
    host.openPanel("contextDialog");
  }

  function formatPartText(part, threadNumbering) {
    var isPrefixNum = part.numberingToken && (threadNumbering === "prefix-slash" || threadNumbering === "prefix-dot");
    return isPrefixNum ? part.numberingToken + part.projectedText : part.projectedText + (part.numberingToken || "");
  }

  // ---- Read Mode Platform Cards ----
  function renderPlatformReading(targetEl, appendInlineFn) {
    var target = currentTarget();
    if (target.id === "general") return false;
    var E = Engine();
    var s = host.getState();
    var ps = ensurePlatformState(s);
    var ir = E.buildPlatformIR
      ? E.buildPlatformIR({
          text: host.getEditor().value,
          title: s.title,
          target: target,
          tier: ps.tier || "standard",
          formatOptions: ps.formatOptions || {},
          metadata: ps.metadata || {},
        })
      : null;
    if (!ir) return false;

    targetEl.textContent = "";
    var personal = host.getPersonal ? host.getPersonal() : null;
    var id = (personal && personal.identity) || {};
    var dispName = id.displayName || "Author";
    var handle = id.handle || "@you";
    var initials = dispName.slice(0, 2).toUpperCase();

    if (target.id === "x:post" || target.id === "x:thread") {
      var numMode = ps.formatOptions && ps.formatOptions.threadNumbering;
      var bar = el("div", null, "platform-read-bar");
      add(bar, "span", target.name + " · " + ir.parts.length + (ir.parts.length === 1 ? " post" : " posts"), "muted");
      if (ir.parts.length > 1) {
        btn(bar, "copyFullThreadBtn", "Copy full thread", "context-pill", () => {
          var full = ir.parts.map((p) => formatPartText(p, numMode)).join("\n\n---\n\n");
          host.copyText(full);
        });
      }
      targetEl.appendChild(bar);

      var rail = el("div", null, "x-thread-rail");
      var railFrag = document.createDocumentFragment ? document.createDocumentFragment() : null;
      var railOut = railFrag || rail;
      ir.parts.forEach((part) => {
        var card = el("section", null, "platform-card x-post-card");
        card.dataset.from = String(part.contentFrom);
        card.dataset.to = String(part.contentTo);
        var head = el("div", null, "x-card-head");
        add(head, "span", initials, "author-avatar");
        var who = el("div", null, "x-card-who");
        add(who, "strong", dispName);
        add(who, "span", " " + handle, "muted");
        head.appendChild(who);
        card.appendChild(head);

        var isPrefixNum = part.numberingToken && (numMode === "prefix-slash" || numMode === "prefix-dot");
        var bodyText = formatPartText(part, numMode);
        var bodyP = el("p", null, "x-card-body");
        if (part.fold && part.fold.triggered && !foldExpanded) {
          var foldText = typeof part.fold.previewText === "string"
            ? (isPrefixNum ? part.numberingToken + part.fold.previewText : part.fold.previewText)
            : bodyText.slice(0, Math.min(bodyText.length, Math.max(0, part.fold.offset - part.contentFrom)));
          bodyP.textContent = foldText + "…";
        } else {
          bodyP.textContent = bodyText;
        }
        card.appendChild(bodyP);

        if (part.fold && part.fold.triggered) {
          btn(card, null, foldExpanded ? "Show less" : "Show more (fold preview)", "context-pill", () => {
            foldExpanded = !foldExpanded;
            renderPlatformReading(targetEl, appendInlineFn);
          });
        }

        if (part.media && part.media.length) {
          part.media.forEach((im) => {
            add(card, "div", "Image: " + (im.alt || "missing alt text") + " (" + im.src + ")", "image-placeholder");
          });
        }

        var foot = el("div", null, "x-card-foot");
        var countText = part.counts.weighted + (part.counts.max ? " / " + part.counts.max : "");
        if (part.counts.overBy > 0) countText += " · Over by " + part.counts.overBy;
        add(foot, "span", countText, part.counts.overBy > 0 ? "meta-over" : "muted");
        var actions = el("div", null, "x-card-actions");
        btn(actions, null, ir.parts.length > 1 ? "Copy post " + (part.index + 1) : "Copy post", "context-pill", () => {
          host.copyText(bodyText);
        });
        btn(actions, null, "Edit", "context-pill", () => {
          host.jumpToOffset(part.contentFrom, part.contentTo);
        });
        foot.appendChild(actions);
        card.appendChild(foot);
        railOut.appendChild(card);
      });
      if (railFrag) rail.appendChild(railFrag);
      targetEl.appendChild(rail);
      return true;
    }

    // Ghost Post / Ghost Page / X Article rich preview card
    var header = el("div", null, "platform-read-bar");
    add(header, "span", target.name + " preview", "muted");
    btn(header, "copyRichHtmlBtn", "Copy Rich HTML", "context-pill", () => {
      var html = E.renderPublishHtml ? E.renderPublishHtml(host.getEditor().value, { title: s.title, includeTitle: false }) : "";
      copyRichHtml(html, host.getEditor().value);
    });
    targetEl.appendChild(header);

    var metaCard = el("div", null, "platform-meta-preview");
    if (ir.metadata.featureImage) {
      add(metaCard, "div", "Feature image: " + (ir.metadata.featureImageAlt || ir.metadata.featureImage), "image-placeholder");
    }
    if (ir.metadata.title) add(metaCard, "h1", ir.metadata.title);
    if (ir.metadata.excerpt) add(metaCard, "p", ir.metadata.excerpt, "muted");
    if (ir.metadata.tags && ir.metadata.tags.length) {
      var tags = el("div", null, "preview-tags");
      ir.metadata.tags.forEach((t) => { add(tags, "span", t, "tag-chip"); });
      metaCard.appendChild(tags);
    }
    if (ir.metadata.slug) add(metaCard, "p", "Slug: /" + ir.metadata.slug + "/", "muted small-mono");
    targetEl.appendChild(metaCard);

    // Let standard reading preview append prose blocks underneath
    var bodyHost = el("div");
    host.renderProseBlocks(bodyHost, getScanOptions(), true);
    targetEl.appendChild(bodyHost);
    return true;
  }

  // ---- Thread Outline Navigator ----
  function renderThreadOutline(box) {
    var r = host.getLastAnalysis();
    if (!r || !r.platform || !r.platform.target.multipart || !r.platform.target.multipart.enabled) return false;
    box.textContent = "";
    box.setAttribute("aria-busy", "false");
    var frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
    var out = frag || box;
    r.platform.parts.forEach((part) => {
      var snippet = (part.projectedText || "(empty)").replace(/\s+/g, " ").slice(0, 42);
      var suffix = part.counts.max ? " (" + part.counts.weighted + "/" + part.counts.max + (part.counts.overBy > 0 ? " · Over" : "") + ")" : "";
      var b = el("button", "Post " + (part.index + 1) + suffix + " — " + snippet, part.counts.overBy > 0 ? "outline-over" : "");
      b.type = "button";
      on(b, "click", () => {
        host.closePanel("workspaceDialog");
        host.jumpToOffset(part.contentFrom, part.contentTo);
      });
      out.appendChild(b);
    });
    if (frag) box.appendChild(frag);
    return true;
  }

  return {
    currentTarget: currentTarget,
    isGeneral: isGeneral,
    getScanOptions: getScanOptions,
    ensurePlatformState: ensurePlatformState,
    renderContextStrip: renderContextStrip,
    updateContextStripCount: updateContextStripCount,
    renderMetaDrawer: renderMetaDrawer,
    updateStatusBar: updateStatusBar,
    scheduleOverlay: scheduleOverlay,
    paintOverlay: paintOverlay,
    renderPlatformReading: renderPlatformReading,
    renderThreadOutline: renderThreadOutline,
    openPlatformPicker: openPlatformPicker,
    openAdaptDialog: openAdaptDialog,
    insertThreadBreak: insertThreadBreak,
    selectTarget: selectTarget,
    copyRichHtml: copyRichHtml,
  };
};

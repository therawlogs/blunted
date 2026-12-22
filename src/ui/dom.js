// Shared minimal DOM & file helpers for Blunted UI modules (zero innerHTML).
window.BluntedDOM = (() => {
  "use strict";
  var $ = (id) => document.getElementById(id);
  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function on(node, ev, fn) { node.addEventListener(ev, fn); return node; }
  function add(parent, tag, text, cls, id) { var n = el(tag, text, cls); if (id) n.id = id; parent.appendChild(n); return n; }
  function btn(parent, id, label, cls, onClick) {
    var b = add(parent, "button", label, cls, id);
    b.type = "button";
    if (onClick) on(b, "click", onClick);
    return b;
  }
  function selectRow(parent, id, label, options, value, onChange) {
    var row = add(parent, "label", label, "prow");
    var sel = add(row, "select", null, null, id);
    options.forEach((pair) => {
      var o = add(sel, "option", pair[1]);
      o.value = pair[0];
      if (value === pair[0]) o.selected = true;
    });
    if (options.some((pair) => pair[0] === value)) sel.value = value;
    if (onChange) on(sel, "change", () => onChange(sel.value, sel));
    return sel;
  }
  function textRow(parent, id, label, value, opts) {
    var o = opts || {};
    var row = add(parent, "label", label, "prow");
    var inp = add(row, o.multiline ? "textarea" : "input", null, null, id);
    if (o.multiline) inp.rows = o.rows || 2;
    else { inp.type = o.type || "text"; if (o.autocomplete) inp.autocomplete = o.autocomplete; }
    if (o.placeholder) inp.placeholder = o.placeholder;
    inp.value = value || "";
    if (o.onInput) on(inp, "input", () => o.onInput(inp.value, inp));
    if (o.onChange) on(inp, "change", () => o.onChange(inp.value, inp));
    return inp;
  }
  function checkRow(parent, id, label, checked, onChange) {
    var wrap = add(parent, "label", null, "check");
    var chk = add(wrap, "input", null, null, id);
    chk.type = "checkbox";
    chk.checked = Boolean(checked);
    if (onChange) on(chk, "change", () => onChange(chk.checked, chk));
    wrap.appendChild(document.createTextNode(" " + label));
    return chk;
  }
  function copyText(text, tauri, onDone, onFail) {
    if (tauri && tauri.copyText) return tauri.copyText(text).then(onDone, onFail);
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(onDone, onFail);
    if (onFail) onFail();
    return Promise.resolve();
  }
  function saveOrDownload(name, content, mime, tauri, onDone, onFail) {
    if (tauri && tauri.saveFile) {
      return tauri.saveFile(name, content).then((ok) => { if (onDone) onDone(ok); }, onFail);
    }
    try {
      var url = URL.createObjectURL(new Blob([content], { type: mime || "application/octet-stream" }));
      var a = document.createElement("a");
      a.href = url; a.download = name;
      if (document.body && document.body.appendChild) document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); if (a.remove) a.remove(); }, 500);
      if (onDone) onDone(true);
    } catch (e) { if (onFail) onFail(e); }
    return Promise.resolve();
  }
  function readFileText(file, onLoad, onError) {
    var rd = new FileReader();
    rd.onload = () => { if (onLoad) onLoad(String(rd.result == null ? "" : rd.result), rd); };
    rd.onerror = (err) => { if (onError) onError(err); };
    try { rd.readAsText(file); } catch (e) { if (onError) onError(e); }
    return rd;
  }
  return { $, el, on, add, btn, selectRow, textRow, checkRow, copyText, saveOrDownload, readFileText };
})();

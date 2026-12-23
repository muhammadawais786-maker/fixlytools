/* Edit PDF: add text, white-out, highlight, shapes, drawings and images, delete/reorder pages.
   Everything runs in the browser. pdf.js draws the pages, pdf-lib writes the result. */
(function () {
  'use strict';
  var PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  var MAX_PAGES = 150, MAX_BYTES = 60 * 1024 * 1024;
  var $ = function (id) { return document.getElementById(id); };
  var toast = function (m, t) { if (typeof showToast === 'function') showToast(m, t || 'info'); };

  var dropzone = $('dropzone'), fileInput = $('file-input'), workspace = $('workspace');
  var pagesBox = $('ep-pages'), info = $('pdf-info'), prog = $('ep-prog'), dlBtn = $('ep-dl');
  var undoBtn = $('ep-undo'), redoBtn = $('ep-redo'), delBtn = $('ep-del');
  var colorIn = $('ep-color'), sizeIn = $('ep-size'), fontSel = $('ep-font'), boldIn = $('ep-bold'), swIn = $('ep-sw');
  var imgIn = $('ep-img-input'), hint = $('ep-hint'), zoomVal = $('ep-zval');

  var pdf = null, srcBytes = null, fileName = 'document.pdf';
  var pgs = [];            // page records in original order
  var order = [];          // indices into pgs, display order
  var images = {};         // id -> {bytes, mime, url}
  var tool = 'select', sel = null, uid = 1, mult = 1, baseZoom = 1;
  var undoS = [], redoS = [], io = null, loadToken = 0, busy = false;

  var HINTS = {
    select: 'Click an item to select it. Drag to move it. Double-click text to edit it. Press Delete to remove it.',
    text: 'Click on the page where you want to type.',
    white: 'Drag a box over anything you want to hide. It is filled with white.',
    hl: 'Drag over text to highlight it.',
    rect: 'Drag to draw a rectangle outline.',
    ell: 'Drag to draw an ellipse outline.',
    ink: 'Draw freely with your mouse or finger.',
    img: 'Choose an image (logo, photo or signature). Then move and resize it on the page.'
  };
  var FONTCSS = { helv: 'Helvetica, Arial, sans-serif', times: '"Times New Roman", Times, serif', cour: '"Courier New", Courier, monospace' };

  function curPage(el) { var t = el.closest('.ep-tile'); return t ? pgs[+t.dataset.i] : null; }
  function zoom() { return baseZoom * mult; }
  function hexRgb(h) { h = (h || '#000000').replace('#', ''); return [parseInt(h.substr(0, 2), 16) / 255, parseInt(h.substr(2, 2), 16) / 255, parseInt(h.substr(4, 2), 16) / 255]; }

  /* ---------- history ---------- */
  function snap() { return JSON.stringify({ order: order, pgs: pgs.map(function (p) { return { d: p.deleted, o: p.objs }; }) }); }
  function restore(s) {
    var d = JSON.parse(s); order = d.order;
    d.pgs.forEach(function (x, i) { pgs[i].deleted = x.d; pgs[i].objs = x.o; });
    sel = null; rebuildAll(); updateUi();
  }
  function commit(before) {
    if (before === snap()) return;
    undoS.push(before); if (undoS.length > 60) undoS.shift(); redoS = []; updateUi();
  }
  function undo() { if (!undoS.length) return; redoS.push(snap()); restore(undoS.pop()); }
  function redo() { if (!redoS.length) return; undoS.push(snap()); restore(redoS.pop()); }
  function updateUi() {
    undoBtn.disabled = !undoS.length; redoBtn.disabled = !redoS.length; delBtn.disabled = !sel;
    var live = order.filter(function (i) { return !pgs[i].deleted; }).length;
    dlBtn.disabled = busy || !live;
    info.textContent = fileName + ' (' + live + ' page' + (live === 1 ? '' : 's') + ')';
  }

  /* ---------- page tiles ---------- */
  function sizeTile(p) {
    var z = zoom();
    p.page.style.width = Math.round(p.w * z) + 'px'; p.page.style.height = Math.round(p.h * z) + 'px';
  }
  function layoutObj(p, o) {
    var el = p.els[o.id]; if (!el) return; var z = zoom();
    if (o.t === 'ink') {
      var pl = el.firstChild; el.setAttribute('viewBox', '0 0 ' + p.w + ' ' + p.h);
      pl.setAttribute('points', o.pts.map(function (q) { return q[0] + ',' + q[1]; }).join(' '));
      pl.setAttribute('stroke', o.color); pl.setAttribute('stroke-width', o.sw); return;
    }
    el.style.left = o.x * z + 'px'; el.style.top = o.y * z + 'px';
    if (o.t === 'text') {
      el.style.fontSize = o.fs * z + 'px'; el.style.color = o.color;
      el.style.fontFamily = FONTCSS[o.font] || FONTCSS.helv; el.style.fontWeight = o.b ? '700' : '400';
      return;
    }
    el.style.width = o.w * z + 'px'; el.style.height = o.h * z + 'px';
    if (o.t === 'white') el.style.background = '#fff';
    if (o.t === 'hl') el.style.background = o.color;
    if (o.t === 'rect' || o.t === 'ell') { el.style.border = (o.sw * z) + 'px solid ' + o.color; el.style.borderRadius = o.t === 'ell' ? '50%' : '0'; }
  }
  function buildObj(p, o) {
    var el, ns = 'http://www.w3.org/2000/svg';
    if (o.t === 'ink') {
      el = document.createElementNS(ns, 'svg'); el.setAttribute('class', 'ep-o ep-ink');
      el.appendChild(document.createElementNS(ns, 'polyline'));
    } else {
      el = document.createElement('div'); el.className = 'ep-o';
      if (o.t === 'text') { el.classList.add('ep-t'); el.textContent = o.text; }
      if (o.t === 'hl') el.classList.add('ep-hl');
      if (o.t === 'img') { var im = document.createElement('img'); im.alt = ''; im.src = images[o.img].url; el.appendChild(im); }
      if (o.t !== 'text' && o.t !== 'ink') { var h = document.createElement('div'); h.className = 'ep-hd'; h.style.display = 'none'; el.appendChild(h); }
    }
    el.dataset.id = o.id; p.els[o.id] = el; p.over.appendChild(el); layoutObj(p, o);
    if (sel && sel.o === o) markSel(p, o, true);
    return el;
  }
  function markSel(p, o, on) {
    var el = p.els[o.id]; if (!el) return; el.classList.toggle('ep-sel', on);
    var h = el.querySelector('.ep-hd'); if (h) h.style.display = on ? 'block' : 'none';
  }
  function select(p, o) {
    if (sel) { var q = sel.p; var oo = sel.o; sel = null; markSel(q, oo, false); }
    if (p && o) { sel = { p: p, o: o }; markSel(p, o, true);
      if (o.t === 'text') { colorIn.value = o.color; sizeIn.value = Math.round(o.fs); fontSel.value = o.font; boldIn.checked = !!o.b; }
      else if (o.color) colorIn.value = o.color;
      if (o.sw) swIn.value = o.sw;
    }
    updateUi();
  }
  function rebuildAll() {
    var frag = document.createDocumentFragment();
    order.forEach(function (i) { frag.appendChild(pgs[i].tile); });
    pagesBox.appendChild(frag);
    pgs.forEach(function (p, i) {
      p.tile.style.display = p.deleted ? 'none' : '';
      p.over.innerHTML = ''; p.els = {};
      p.objs.forEach(function (o) { buildObj(p, o); });
    });
    refreshPageButtons();
  }
  function refreshPageButtons() {
    var live = order.filter(function (i) { return !pgs[i].deleted; });
    live.forEach(function (i, k) {
      var p = pgs[i]; p.label.textContent = 'Page ' + (k + 1);
      p.btnUp.disabled = k === 0; p.btnDown.disabled = k === live.length - 1; p.btnDel.disabled = live.length === 1;
    });
  }
  function setTool(t) {
    tool = t;
    document.querySelectorAll('.ep-tool[data-tool]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.tool === t ? 'true' : 'false'); });
    hint.textContent = HINTS[t] || '';
    pgs.forEach(function (p) {
      p.over.classList.toggle('ep-draw', t !== 'select' && t !== 'text' && t !== 'img');
      p.over.classList.toggle('ep-textcur', t === 'text');
    });
    if (t === 'img') imgIn.click();
  }

  /* ---------- pointer interaction ---------- */
  function pt(p, e) {
    var r = p.over.getBoundingClientRect(), z = zoom();
    return [(e.clientX - r.left) / z, (e.clientY - r.top) / z];
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function newObj(t, extra) { var o = { id: uid++, t: t }; for (var k in extra) o[k] = extra[k]; return o; }
  function addObj(p, o) { p.objs.push(o); return buildObj(p, o); }

  function onDown(p, e) {
    if (e.button && e.button !== 0) return;
    var tgt = e.target, oe = tgt.closest && tgt.closest('.ep-o');
    var isEditing = oe && oe.isContentEditable;
    if (isEditing) return;
    var xy = pt(p, e), before = snap();
    var handle = tgt.classList && tgt.classList.contains('ep-hd');
    if (oe) {
      var o = p.objs.filter(function (q) { return String(q.id) === oe.dataset.id; })[0];
      if (o && (tool === 'select' || o.t === 'text')) {
        select(p, o);
        io = { k: handle ? 'resize' : 'move', p: p, o: o, sx: xy[0], sy: xy[1], ox: o.x, oy: o.y, ow: o.w, oh: o.h, opts: o.pts ? JSON.parse(JSON.stringify(o.pts)) : null, before: before, id: e.pointerId };
        p.over.setPointerCapture(e.pointerId); e.preventDefault(); return;
      }
    }
    if (tool === 'select') { select(null); return; }
    if (tool === 'text') {
      select(null);
      var o2 = newObj('text', { x: xy[0], y: xy[1] - (+sizeIn.value || 14) * 0.6, text: '', color: colorIn.value, fs: +sizeIn.value || 14, font: fontSel.value, b: boldIn.checked });
      var el = addObj(p, o2); select(p, o2); startEdit(p, o2, el, before); e.preventDefault(); return;
    }
    if (tool === 'img' || !HINTS[tool]) return;
    select(null);
    var o3;
    if (tool === 'ink') o3 = newObj('ink', { pts: [xy], color: colorIn.value, sw: +swIn.value || 2 });
    else if (tool === 'white') o3 = newObj('white', { x: xy[0], y: xy[1], w: 0, h: 0 });
    else if (tool === 'hl') o3 = newObj('hl', { x: xy[0], y: xy[1], w: 0, h: 0, color: colorIn.value === '#000000' ? '#facc15' : colorIn.value });
    else o3 = newObj(tool, { x: xy[0], y: xy[1], w: 0, h: 0, color: colorIn.value, sw: +swIn.value || 2 });
    addObj(p, o3);
    io = { k: 'create', p: p, o: o3, sx: xy[0], sy: xy[1], before: before, id: e.pointerId };
    p.over.setPointerCapture(e.pointerId); e.preventDefault();
  }
  function onMove(p, e) {
    if (!io || io.p !== p || e.pointerId !== io.id) return;
    var xy = pt(p, e), o = io.o, dx = xy[0] - io.sx, dy = xy[1] - io.sy;
    if (io.k === 'create') {
      if (o.t === 'ink') { var l = o.pts[o.pts.length - 1]; if (Math.abs(l[0] - xy[0]) + Math.abs(l[1] - xy[1]) > 0.6) o.pts.push([xy[0], xy[1]]); }
      else { o.x = Math.min(io.sx, xy[0]); o.y = Math.min(io.sy, xy[1]); o.w = Math.abs(dx); o.h = Math.abs(dy); }
    } else if (io.k === 'move') {
      if (o.t === 'ink') o.pts = io.opts.map(function (q) { return [q[0] + dx, q[1] + dy]; });
      else { o.x = clamp(io.ox + dx, -o.w * 0.9, p.w - 4); o.y = clamp(io.oy + dy, -4, p.h - 4); }
    } else if (io.k === 'resize') {
      o.w = Math.max(6, io.ow + dx);
      o.h = o.t === 'img' ? o.w * (io.oh / io.ow) : Math.max(6, io.oh + dy);
    }
    layoutObj(p, o);
  }
  function onUp(p, e) {
    if (!io || io.p !== p || e.pointerId !== io.id) return;
    var i = io; io = null;
    if (i.k === 'create') {
      var o = i.o, tiny = o.t === 'ink' ? o.pts.length < 2 && false : (o.w < 3 && o.h < 3);
      if (tiny) { removeObj(p, o); return; }
      if (o.t === 'ink' && o.pts.length === 1) o.pts.push([o.pts[0][0] + 0.1, o.pts[0][1]]), layoutObj(p, o);
      select(p, o); setTool('select');
    }
    commit(i.before);
  }
  function removeObj(p, o) {
    var el = p.els[o.id]; if (el) el.remove(); delete p.els[o.id];
    p.objs = p.objs.filter(function (q) { return q !== o; });
    if (sel && sel.o === o) select(null);
  }
  function startEdit(p, o, el, before) {
    el.contentEditable = 'true';
    el.focus();
    setTimeout(function () { el.focus(); var r = document.createRange(); r.selectNodeContents(el); r.collapse(false); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }, 0);
    var b = before || snap();
    el.onblur = function () {
      el.contentEditable = 'false'; el.onblur = null; el.oninput = null;
      o.text = el.innerText.replace(/\n$/, '');
      if (!o.text.trim()) { removeObj(p, o); }
      commit(b); updateUi();
    };
    el.oninput = function () { o.text = el.innerText; };
    el.onkeydown = function (ev) { ev.stopPropagation(); if (ev.key === 'Escape') el.blur(); };
  }

  /* ---------- toolbar wiring ---------- */
  function applyProps() {
    if (!sel) return; var o = sel.o, b = snap();
    if (o.t === 'text') { o.color = colorIn.value; o.fs = clamp(+sizeIn.value || 14, 4, 200); o.font = fontSel.value; o.b = boldIn.checked; }
    else if (o.t === 'hl' || o.t === 'rect' || o.t === 'ell' || o.t === 'ink') { o.color = colorIn.value; if (o.sw) o.sw = +swIn.value || 2; }
    layoutObj(sel.p, o); commit(b);
  }
  [colorIn, sizeIn, fontSel, boldIn, swIn].forEach(function (c) { c.addEventListener('change', applyProps); });
  document.querySelectorAll('.ep-tool[data-tool]').forEach(function (b) { b.addEventListener('click', function () { setTool(b.dataset.tool); }); });
  undoBtn.addEventListener('click', undo); redoBtn.addEventListener('click', redo);
  function delSel() { if (!sel) return; var b = snap(); removeObj(sel.p, sel.o); commit(b); updateUi(); }
  delBtn.addEventListener('click', delSel);
  document.addEventListener('keydown', function (e) {
    if (workspace.classList.contains('hidden')) return;
    var t = e.target; if (t && (t.isContentEditable || /INPUT|SELECT|TEXTAREA/.test(t.tagName))) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (!sel) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delSel(); }
    else if (e.key.indexOf('Arrow') === 0 && sel.o.t !== 'ink') {
      e.preventDefault(); var b = snap(), s = e.shiftKey ? 5 : 1;
      if (e.key === 'ArrowLeft') sel.o.x -= s; if (e.key === 'ArrowRight') sel.o.x += s;
      if (e.key === 'ArrowUp') sel.o.y -= s; if (e.key === 'ArrowDown') sel.o.y += s;
      layoutObj(sel.p, sel.o); commit(b);
    }
  });
  function setMult(m) { mult = clamp(m, 0.5, 2.5); zoomVal.textContent = Math.round(mult * 100) + '%'; relayout(true); }
  $('ep-zin').addEventListener('click', function () { setMult(mult + 0.25); });
  $('ep-zout').addEventListener('click', function () { setMult(mult - 0.25); });

  imgIn.addEventListener('change', function () {
    var f = imgIn.files && imgIn.files[0]; imgIn.value = ''; if (!f) { setTool('select'); return; }
    if (!/^image\//.test(f.type)) { toast('Please choose an image file.', 'warning'); setTool('select'); return; }
    var url = URL.createObjectURL(f), im = new Image();
    im.onload = function () {
      var c = document.createElement('canvas'), sc = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight));
      c.width = Math.max(1, Math.round(im.naturalWidth * sc)); c.height = Math.max(1, Math.round(im.naturalHeight * sc));
      var x = c.getContext('2d'), jpg = f.type === 'image/jpeg';
      if (jpg) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
      x.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(function (bl) {
        bl.arrayBuffer().then(function (buf) {
          var id = 'i' + uid++; images[id] = { bytes: new Uint8Array(buf), mime: jpg ? 'image/jpeg' : 'image/png', url: URL.createObjectURL(bl) };
          // place on the page nearest the middle of the screen
          var best = null, mid = window.innerHeight / 2, bd = 1e9;
          order.forEach(function (i) { if (pgs[i].deleted) return; var r = pgs[i].page.getBoundingClientRect(); var d = r.top < mid && r.bottom > mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid)); if (d < bd) { bd = d; best = pgs[i]; } });
          var b = snap(), w = Math.min(best.w * 0.3, 200), h = w * c.height / c.width;
          var o = newObj('img', { img: id, x: (best.w - w) / 2, y: (best.h - h) / 2, w: w, h: h });
          addObj(best, o); select(best, o); commit(b); setTool('select');
        });
      }, jpg ? 'image/jpeg' : 'image/png', 0.92);
    };
    im.onerror = function () { URL.revokeObjectURL(url); toast('This image could not be read.', 'error'); setTool('select'); };
    im.src = url;
  });

  /* ---------- load ---------- */
  function relayout(rerender) {
    if (!pgs.length) return;
    var widest = Math.max.apply(null, pgs.map(function (p) { return p.w; }));
    var avail = Math.max(240, pagesBox.clientWidth - 24);
    baseZoom = Math.min(avail / widest, 2.2);
    pgs.forEach(function (p) {
      sizeTile(p); p.objs.forEach(function (o) { layoutObj(p, o); });
      if (rerender) { p.rendered = false; if (p.visible) renderPage(p); }
    });
  }
  var obs = null;
  function renderPage(p) {
    if (p.rendered || p.rendering) return; p.rendering = true;
    pdf.getPage(p.n).then(function (page) {
      var dpr = Math.min(window.devicePixelRatio || 1, 2), z = zoom() * dpr;
      var vp = page.getViewport({ scale: z });
      var cap = 4200 / Math.max(vp.width, vp.height); if (cap < 1) vp = page.getViewport({ scale: z * cap });
      var c = p.canvas; c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () { p.rendered = true; });
    }).catch(function () {}).then(function () { p.rendering = false; if (!p.rendered && p.visible) setTimeout(function () { renderPage(p); }, 300); });
  }

  function reset() {
    loadToken++; pdf = null; srcBytes = null; pgs = []; order = []; undoS = []; redoS = []; sel = null; io = null;
    Object.keys(images).forEach(function (k) { URL.revokeObjectURL(images[k].url); }); images = {};
    pagesBox.innerHTML = ''; if (obs) obs.disconnect(); mult = 1; zoomVal.textContent = '100%';
    workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); prog.textContent = '';
  }

  function load(file) {
    if (!file) return;
    if (!(file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) { toast('Please choose a PDF file.', 'warning'); return; }
    if (file.size > MAX_BYTES) { toast('This PDF is larger than 60 MB. Please use a smaller file.', 'warning'); return; }
    if (typeof pdfjsLib === 'undefined' || typeof PDFLib === 'undefined') { toast('The PDF libraries could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    reset(); var tok = loadToken; fileName = file.name;
    dropzone.classList.add('hidden'); workspace.classList.remove('hidden'); prog.textContent = 'Opening your PDF...';
    file.arrayBuffer().then(function (buf) {
      srcBytes = new Uint8Array(buf);
      return pdfjsLib.getDocument({ data: srcBytes.slice() }).promise;
    }).then(function (doc) {
      if (tok !== loadToken) return;
      if (doc.numPages > MAX_PAGES) { toast('This PDF has more than ' + MAX_PAGES + ' pages. Please split it first.', 'warning'); reset(); return; }
      pdf = doc; var chain = Promise.resolve();
      for (var n = 1; n <= doc.numPages; n++) (function (n) {
        chain = chain.then(function () { return doc.getPage(n); }).then(function (page) {
          var vp = page.getViewport({ scale: 1 });
          makeTile(n, vp.width, vp.height);
        });
      })(n);
      return chain;
    }).then(function () {
      if (tok !== loadToken || !pdf) return;
      obs = new IntersectionObserver(function (es) {
        es.forEach(function (en) { var p = pgs[+en.target.dataset.i]; p.visible = en.isIntersecting; if (p.visible) renderPage(p); });
      }, { rootMargin: '700px 0px' });
      pgs.forEach(function (p) { obs.observe(p.tile); });
      relayout(false); setTool('select'); refreshPageButtons(); updateUi(); prog.textContent = '';
      pgs.forEach(function (p) { if (p.visible) renderPage(p); });
      window.scrollTo({ top: workspace.getBoundingClientRect().top + window.scrollY - 80, behavior: 'smooth' });
    }).catch(function (err) {
      if (tok !== loadToken) return;
      var enc = err && /password/i.test(err.name + ' ' + err.message);
      toast(enc ? 'This PDF is password-protected. Remove the password first.' : 'This PDF could not be opened. It may be damaged.', 'error'); reset();
    });
  }

  function makeTile(n, w, h) {
    var i = pgs.length, tile = document.createElement('div'); tile.className = 'ep-tile'; tile.dataset.i = i;
    var ph = document.createElement('div'); ph.className = 'ep-ph';
    var label = document.createElement('strong'); ph.appendChild(label);
    function mk(txt, title, fn) { var b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.addEventListener('click', fn); ph.appendChild(b); return b; }
    var up = mk('↑ Up', 'Move page up', function () { movePage(i, -1); });
    var down = mk('↓ Down', 'Move page down', function () { movePage(i, 1); });
    var del = mk('Delete page', 'Delete this page', function () { deletePage(i); });
    var page = document.createElement('div'); page.className = 'ep-page';
    var canvas = document.createElement('canvas'); canvas.className = 'ep-base'; canvas.setAttribute('aria-label', 'Page ' + n);
    var over = document.createElement('div'); over.className = 'ep-over';
    page.appendChild(canvas); page.appendChild(over); tile.appendChild(ph); tile.appendChild(page);
    var p = { n: n, w: w, h: h, tile: tile, page: page, canvas: canvas, over: over, label: label, btnUp: up, btnDown: down, btnDel: del, objs: [], els: {}, deleted: false, rendered: false, visible: false };
    pgs.push(p); order.push(i); pagesBox.appendChild(tile);
    over.addEventListener('pointerdown', function (e) { onDown(p, e); });
    over.addEventListener('pointermove', function (e) { onMove(p, e); });
    over.addEventListener('pointerup', function (e) { onUp(p, e); });
    over.addEventListener('pointercancel', function (e) { onUp(p, e); });
    over.addEventListener('dblclick', function (e) {
      var oe = e.target.closest && e.target.closest('.ep-o.ep-t'); if (!oe) return;
      var o = p.objs.filter(function (q) { return String(q.id) === oe.dataset.id; })[0]; if (o) { select(p, o); startEdit(p, o, oe); }
    });
  }
  function movePage(i, dir) {
    var live = order.filter(function (k) { return !pgs[k].deleted; });
    var pos = live.indexOf(i), tgt = live[pos + dir]; if (tgt === undefined) return;
    var b = snap(); var a = order.indexOf(i), c = order.indexOf(tgt); order[a] = tgt; order[c] = i;
    rebuildAll(); commit(b); updateUi();
    pgs[i].tile.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function deletePage(i) {
    var live = order.filter(function (k) { return !pgs[k].deleted; }); if (live.length <= 1) return;
    if (!window.confirm('Delete this page from the PDF? You can undo this.')) return;
    var b = snap(); pgs[i].deleted = true; if (sel && sel.p === pgs[i]) select(null);
    rebuildAll(); commit(b); updateUi();
  }

  /* ---------- export ---------- */
  function safeText(font, s) {
    var out = '', bad = 0;
    for (var ch of s) {
      try { font.widthOfTextAtSize(ch, 10); out += ch; } catch (e) { out += '?'; bad++; }
    }
    return { text: out, bad: bad };
  }
  function exportPdf() {
    if (busy) return; busy = true; updateUi(); prog.textContent = 'Building your PDF...';
    if (sel) select(null);
    var L = PDFLib, rgbc = function (h) { var c = hexRgb(h); return L.rgb(c[0], c[1], c[2]); }, badChars = 0;
    L.PDFDocument.load(srcBytes, { updateMetadata: false }).then(function (doc) {
      var fonts = {};
      function font(f, b) {
        var key = f + (b ? 'b' : ''), S = L.StandardFonts;
        var name = { helv: b ? S.HelveticaBold : S.Helvetica, times: b ? S.TimesRomanBold : S.TimesRoman, cour: b ? S.CourierBold : S.Courier }[f] || S.Helvetica;
        return fonts[key] || (fonts[key] = doc.embedFont(name));
      }
      var src = doc.getPages(), jobs = [];
      pgs.forEach(function (p, idx) {
        if (p.deleted || !p.objs.length) return;
        jobs.push((function () {
          var page = src[idx], cb = page.getCropBox(), rot = ((page.getRotation().angle % 360) + 360) % 360;
          var W = cb.width, H = cb.height;
          // displayed point (u,v from top-left) -> user space
          function map(u, v) {
            var x, y;
            if (rot === 90) { x = v; y = u; } else if (rot === 180) { x = W - u; y = v; } else if (rot === 270) { x = W - v; y = H - u; } else { x = u; y = H - v; }
            return { x: cb.x + x, y: cb.y + y };
          }
          var rotOpt = rot ? L.degrees(rot) : undefined;
          var chain = Promise.resolve();
          p.objs.forEach(function (o) {
            chain = chain.then(function () {
              if (o.t === 'ink') {
                for (var k = 1; k < o.pts.length; k++) { var a = map(o.pts[k - 1][0], o.pts[k - 1][1]), c = map(o.pts[k][0], o.pts[k][1]); page.drawLine({ start: a, end: c, thickness: o.sw, color: rgbc(o.color), lineCap: L.LineCapStyle.Round }); }
                return;
              }
              if (o.t === 'text') {
                return font(o.font, o.b).then(function (f) {
                  var lines = o.text.replace(/\r/g, '').split('\n');
                  lines.forEach(function (ln, li) {
                    var st = safeText(f, ln); badChars += st.bad; if (!st.text) return;
                    var m = map(o.x, o.y + o.fs * (0.95 + li * 1.2));
                    page.drawText(st.text, { x: m.x, y: m.y, size: o.fs, font: f, color: rgbc(o.color), rotate: rotOpt });
                  });
                });
              }
              var bl = map(o.x, o.y + o.h), common = { x: bl.x, y: bl.y, rotate: rotOpt };
              if (o.t === 'white') page.drawRectangle(Object.assign(common, { width: o.w, height: o.h, color: L.rgb(1, 1, 1) }));
              else if (o.t === 'hl') page.drawRectangle(Object.assign(common, { width: o.w, height: o.h, color: rgbc(o.color), opacity: 0.4, blendMode: L.BlendMode ? L.BlendMode.Multiply : undefined }));
              else if (o.t === 'rect') page.drawRectangle(Object.assign(common, { width: o.w, height: o.h, borderColor: rgbc(o.color), borderWidth: o.sw }));
              else if (o.t === 'ell') {
                var cm = map(o.x + o.w / 2, o.y + o.h / 2);
                page.drawEllipse({ x: cm.x, y: cm.y, xScale: o.w / 2, yScale: o.h / 2, borderColor: rgbc(o.color), borderWidth: o.sw, rotate: rotOpt });
              } else if (o.t === 'img') {
                var im = images[o.img];
                return (im.mime === 'image/jpeg' ? doc.embedJpg(im.bytes) : doc.embedPng(im.bytes)).then(function (e) {
                  page.drawImage(e, Object.assign(common, { width: o.w, height: o.h }));
                });
              }
            });
          });
          return chain;
        })());
      });
      return Promise.all(jobs).then(function () {
        var live = order.filter(function (i) { return !pgs[i].deleted; });
        var same = live.length === order.length && live.every(function (v, k) { return v === k; });
        if (same) return doc;
        var out = null;
        return L.PDFDocument.create().then(function (d) { out = d; return out.copyPages(doc, live); }).then(function (cp) {
          cp.forEach(function (p) { out.addPage(p); });
          var t = doc.getTitle(); if (t) out.setTitle(t);
          return out;
        });
      });
    }).then(function (doc) { return doc.save(); }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/pdf' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = fileName.replace(/\.pdf$/i, '') + '-edited.pdf';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      toast(badChars ? 'Saved. ' + badChars + ' character(s) that standard PDF fonts cannot show were replaced with "?".' : 'Your edited PDF has been downloaded.', badChars ? 'warning' : 'success');
    }).catch(function (err) {
      console.error(err);
      var enc = err && /encrypt/i.test(String(err.message));
      toast(enc ? 'This PDF is password-protected. Remove the password first.' : 'Something went wrong while saving the PDF.', 'error');
    }).then(function () { busy = false; prog.textContent = ''; updateUi(); });
  }
  dlBtn.addEventListener('click', exportPdf);

  /* ---------- file input ---------- */
  dropzone.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { var f = fileInput.files[0]; fileInput.value = ''; load(f); });
  ['dragover', 'dragenter'].forEach(function (ev) { dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.add('dragover'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.remove('dragover'); }); });
  dropzone.addEventListener('drop', function (e) { load(e.dataTransfer.files[0]); });
  $('reset-btn').addEventListener('click', function () { if (undoS.length && !window.confirm('Discard your edits and choose another PDF?')) return; reset(); });
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { relayout(true); }, 200); });
  window.addEventListener('beforeunload', function (e) { if (undoS.length && !workspace.classList.contains('hidden')) { e.preventDefault(); e.returnValue = ''; } });
})();

// Fixlytools - Blur Faces - MediaPipe BlazeFace detector, runs fully in the browser. Faces are found automatically; the person can switch each one on/off and add areas by hand.
(function () {
  'use strict';
  var BASE = '/assets/vendor/mediapipe/', MAXSIDE = 3000;
  var dropzone, fileInput, workspace, info, view, vctx, statusEl, styleSel, strength, margin, fmtSel, dlBtn, resetBtn, addNote;
  var facesBox, img = null, work = null, name = 'image', boxes = [], detector = null, detectorP = null, dragging = null, busy = false;

  function setStatus(msg, kind) { statusEl.textContent = msg || ''; statusEl.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function mk(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  async function getDetector() {
    if (detector) return detector;
    if (!detectorP) detectorP = (async function () {
      var m = await import(BASE + 'vision_bundle.mjs');
      var fs = await m.FilesetResolver.forVisionTasks(BASE + 'wasm');
      return m.FaceDetector.createFromOptions(fs, { baseOptions: { modelAssetPath: BASE + 'blaze_face_short_range.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.4 });
    })();
    try { detector = await detectorP; } catch (e) { detectorP = null; throw e; }
    return detector;
  }
  function iou(a, b) {
    var x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h), i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    return i / (a.w * a.h + b.w * b.h - i || 1);
  }
  // The short-range model sees small faces badly, so it also looks at overlapping quarters of the picture (enlarged) and merges the results.
  async function findFaces(cv) {
    var d = await getDetector(), W = cv.width, H = cv.height, found = [];
    function run(sx, sy, sw, sh) {
      var c = mk(sw, sh); c.getContext('2d').drawImage(cv, sx, sy, sw, sh, 0, 0, sw, sh);
      var sc = Math.max(1, Math.min(3, 1024 / Math.max(sw, sh)));
      if (sc > 1.05) { var c2 = mk(Math.round(sw * sc), Math.round(sh * sc)); var x2 = c2.getContext('2d'); x2.imageSmoothingQuality = 'high'; x2.drawImage(c, 0, 0, c2.width, c2.height); c = c2; } else sc = 1;
      var r = d.detect(c);
      (r.detections || []).forEach(function (det) { var b = det.boundingBox; if (!b) return; found.push({ x: sx + b.originX / sc, y: sy + b.originY / sc, w: b.width / sc, h: b.height / sc, s: det.categories && det.categories[0] ? det.categories[0].score : 0.5 }); });
    }
    run(0, 0, W, H);
    if (Math.max(W, H) >= 700) {
      var qw = Math.round(W * 0.6), qh = Math.round(H * 0.6);
      [[0, 0], [W - qw, 0], [0, H - qh], [W - qw, H - qh]].forEach(function (p) { run(p[0], p[1], qw, qh); });
    }
    found.sort(function (a, b) { return b.s - a.s; });
    var keep = [];
    found.forEach(function (f) {
      if (f.w < 12 || f.h < 12) return;
      for (var i = 0; i < keep.length; i++) if (iou(f, keep[i]) > 0.3) return;
      keep.push(f);
    });
    return keep.map(function (f) { return { x: f.x, y: f.y, w: f.w, h: f.h, on: true, auto: true }; });
  }

  // ---- drawing ----
  function effect(ctx, src, b, style, str, mg) {
    var pw = b.w * mg, ph = b.h * mg, x = Math.max(0, b.x - pw), y = Math.max(0, b.y - ph), x2 = Math.min(src.width, b.x + b.w + pw), y2 = Math.min(src.height, b.y + b.h + ph), w = x2 - x, h = y2 - y;
    if (w < 2 || h < 2) return;
    if (style === 'black') { ctx.save(); ctx.fillStyle = '#000'; ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
    var n = Math.max(3, Math.round(20 - str / 100 * 17)), sw = Math.max(2, Math.round(n)), sh = Math.max(2, Math.round(n * h / w)), t = mk(sw, sh), tx = t.getContext('2d');
    tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high'; tx.drawImage(src, x, y, w, h, 0, 0, sw, sh);
    ctx.save(); ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.clip();
    ctx.imageSmoothingEnabled = style === 'blur'; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(t, 0, 0, sw, sh, x, y, w, h); ctx.restore();
  }
  function render(forExport) {
    var out = forExport ? mk(work.width, work.height) : view, ctx = out.getContext('2d');
    ctx.clearRect(0, 0, out.width, out.height); ctx.drawImage(work, 0, 0);
    var st = styleSel.value, s = +strength.value, mg = +margin.value / 100;
    boxes.forEach(function (b) { if (b.on) effect(ctx, work, b, st, s, mg); });
    if (!forExport) {
      var lw = Math.max(2, work.width / 300);
      boxes.forEach(function (b, i) {
        ctx.lineWidth = lw; ctx.strokeStyle = b.on ? '#22c55e' : '#f43f5e'; ctx.setLineDash(b.on ? [] : [lw * 3, lw * 2]); ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = b.on ? '#22c55e' : '#f43f5e'; var fs = Math.max(12, work.width / 45); ctx.font = 'bold ' + fs + 'px Arial'; ctx.fillRect(b.x, b.y - fs * 1.3, fs * 1.6, fs * 1.3); ctx.fillStyle = '#fff'; ctx.fillText(String(i + 1), b.x + fs * 0.4, b.y - fs * 0.25);
      }); ctx.setLineDash([]);
    }
    return out;
  }
  function pos(e) { var r = view.getBoundingClientRect(); return { x: (e.clientX - r.left) * view.width / r.width, y: (e.clientY - r.top) * view.height / r.height }; }
  function hit(p) { for (var i = boxes.length - 1; i >= 0; i--) { var b = boxes[i]; if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return i; } return -1; }
  function panel() {
    if (!facesBox) return; facesBox.innerHTML = '';
    if (!boxes.length) return;
    boxes.forEach(function (b, i) {
      var t = document.createElement('button'); t.type = 'button'; t.className = 'bf-face' + (b.on ? '' : ' off');
      t.textContent = (b.auto ? 'Face ' : 'Area ') + (i + 1) + ': ' + (b.on ? 'hidden \u2022 tap to show' : 'shown \u2022 tap to hide');
      t.addEventListener('click', function () { b.on = !b.on; render(false); summary(); });
      facesBox.appendChild(t);
    });
    [['Hide all', true], ['Show all', false]].forEach(function (a) {
      var t = document.createElement('button'); t.type = 'button'; t.className = 'bf-face bf-all'; t.textContent = a[0];
      t.addEventListener('click', function () { boxes.forEach(function (b) { b.on = a[1]; }); render(false); summary(); });
      facesBox.appendChild(t);
    });
  }
  function summary() { panel(); var n = boxes.filter(function (b) { return b.on; }).length; setStatus(boxes.length ? boxes.length + ' area' + (boxes.length === 1 ? '' : 's') + ' found, ' + n + ' will be hidden. Use the buttons below the picture (or tap a box) to hide or show each face. Drag on the picture to add an area the tool missed.' : 'No faces were found. Drag on the picture to mark an area by hand, or use Blur Image.', boxes.length ? 'ok' : 'error'); }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /^image\/(jpeg|png|webp)$/.test(x.type); });
    if (!f) { showToast('Please choose a JPG, PNG or WebP picture.', 'warning'); return; }
    if (busy) return; busy = true;
    try {
      var u = URL.createObjectURL(f), im = new Image(); await new Promise(function (res, rej) { im.onload = res; im.onerror = rej; im.src = u; });
      var sc = Math.min(1, MAXSIDE / Math.max(im.naturalWidth, im.naturalHeight)); work = mk(Math.round(im.naturalWidth * sc), Math.round(im.naturalHeight * sc)); work.getContext('2d').drawImage(im, 0, 0, work.width, work.height); URL.revokeObjectURL(u);
      name = baseName(f.name); view.width = work.width; view.height = work.height; boxes = [];
      info.textContent = f.name + ' (' + im.naturalWidth + ' x ' + im.naturalHeight + ' px)';
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden'); render(false);
      setStatus('Loading the face finder (first time only, about 11 MB)...');
      boxes = await findFaces(work); render(false); summary();
    } catch (e) { console.error(e); setStatus('The face finder could not run on this device. You can still drag on the picture to mark areas by hand.', 'error'); render(false); }
    busy = false;
  }

  document.addEventListener('DOMContentLoaded', function () {
    dropzone = document.getElementById('dropzone'); fileInput = document.getElementById('file-input'); workspace = document.getElementById('workspace'); info = document.getElementById('pdf-info');
    view = document.getElementById('bf-view'); facesBox = document.getElementById('bf-faces'); statusEl = document.getElementById('bf-status'); styleSel = document.getElementById('bf-style'); strength = document.getElementById('bf-strength'); margin = document.getElementById('bf-margin'); fmtSel = document.getElementById('bf-fmt'); dlBtn = document.getElementById('bf-btn'); resetBtn = document.getElementById('reset-btn');
    setupDropzone(dropzone, fileInput, handleFiles);
    [styleSel, strength, margin].forEach(function (e) { e.addEventListener('input', function () { if (work) render(false); }); });
    view.addEventListener('pointerdown', function (e) { if (!work) return; var p = pos(e), i = hit(p); dragging = { start: p, cur: p, hit: i, moved: false }; view.setPointerCapture(e.pointerId); });
    view.addEventListener('pointermove', function (e) { if (!dragging) return; dragging.cur = pos(e); if (Math.abs(dragging.cur.x - dragging.start.x) > 6 || Math.abs(dragging.cur.y - dragging.start.y) > 6) dragging.moved = true; if (dragging.moved) { render(false); var c = view.getContext('2d'), a = dragging.start, b = dragging.cur; c.strokeStyle = '#4f46e5'; c.lineWidth = Math.max(2, work.width / 300); c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); } });
    view.addEventListener('pointerup', function (e) {
      if (!dragging) return; var d = dragging; dragging = null;
      if (!d.moved) { if (d.hit >= 0) { boxes[d.hit].on = !boxes[d.hit].on; } }
      else { var a = d.start, b = d.cur, w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y); if (w > 12 && h > 12) boxes.push({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: w, h: h, on: true, auto: false }); }
      render(false); summary();
    });
    dlBtn.addEventListener('click', async function () {
      if (!work) return;
      var on = boxes.filter(function (b) { return b.on; }).length;
      if (!on) { setStatus('Nothing is selected to hide yet. Switch a box on or drag on the picture to mark an area.', 'error'); return; }
      var out = render(true), type = fmtSel.value === 'jpg' ? 'image/jpeg' : 'image/png', blob = await new Promise(function (r) { out.toBlob(r, type, 0.95); });
      downloadBlob(blob, name + '-faces-hidden-fixlytools.' + (type === 'image/jpeg' ? 'jpg' : 'png'));
      showToast('Picture saved. Nothing was uploaded.', 'success');
    });
    resetBtn.addEventListener('click', function () { work = null; boxes = []; panel(); setStatus(''); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
  });
})();

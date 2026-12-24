// Fixlytools - Image to Text (OCR). Tesseract.js runs fully in the browser; nothing is uploaded.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var DIR = '/assets/vendor/tesseract/';
  var dz = $('dropzone'), fileInput = $('file-input'), work = $('work'), errBox = $('ocr-err');
  var prev = $('ocr-prev'), out = $('ocr-out'), prog = $('ocr-prog'), bar = $('ocr-bar'), ptext = $('ocr-ptext'), meta = $('ocr-meta');
  var worker = null, workerP = null, busy = false, fileName = 'text', curUrl = null;
  var box = $('ocr-selbox'), layer = $('ocr-lines'), rub = $('ocr-rubber'), selInfo = $('ocr-sel-info');
  var lines = [], sel = {}, fullText = '', cw = 1, ch = 1;

  function show(el, on) { el.classList.toggle('hidden', !on); }
  function setProg(p, t) { show(prog, true); bar.style.width = Math.max(0, Math.min(100, p)) + '%'; if (t) ptext.textContent = t; }
  function showError(m) { errBox.textContent = m; show(errBox, true); show(prog, false); }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('Could not load the OCR engine. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
  }
  var stage = 0;
  function logger(m) {
    if (!m || typeof m.progress !== 'number') return;
    var s = m.status || '';
    if (/core/.test(s)) setProg(5 + m.progress * 15, 'Loading OCR engine...');
    else if (/language/.test(s)) setProg(20 + m.progress * 20, 'Loading English language data...');
    else if (/initializ/.test(s)) setProg(40 + m.progress * 10, 'Starting...');
    else if (/recogniz/.test(s)) setProg(50 + m.progress * 50, 'Reading text... ' + Math.round(m.progress * 100) + '%');
  }
  function getWorker() {
    if (worker) return Promise.resolve(worker);
    if (workerP) return workerP;
    setProg(3, 'Loading OCR engine... (first time only)');
    workerP = (window.Tesseract ? Promise.resolve() : loadScript(DIR + 'tesseract.min.js')).then(function () {
      return Tesseract.createWorker('eng', 1, {
        workerPath: DIR + 'worker.min.js',
        corePath: DIR,
        langPath: DIR + 'lang',
        workerBlobURL: false,
        gzip: true,
        logger: logger
      });
    }).then(function (w) {
      return w.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '1' }).then(function () { worker = w; return w; });
    });
    workerP.catch(function () { workerP = null; });
    return workerP;
  }

  function prepare(bmp) {
    var w = bmp.width, h = bmp.height, mx = Math.max(w, h), s = 1;
    if (mx > 3500) s = 3500 / mx;
    else if (mx < 1400) s = Math.min(2, 1400 / mx);
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    var x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); // transparent PNGs become white
    x.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }

  function handle(file) {
    if (busy || !file) return;
    if (!/^image\/(jpeg|png|webp|bmp|gif)$/.test(file.type)) { showError('Please choose a JPG, PNG or WebP image.'); return; }
    if (file.size > 30 * 1048576) { showError('This image is larger than 30 MB. Please use a smaller one.'); return; }
    busy = true; show(errBox, false); show(dz, false); show(work, true); out.value = ''; meta.textContent = ''; setBtns(false);
    lines = []; sel = {}; layer.innerHTML = ''; show($('ocr-selbar'), false); selInfo.textContent = ''; box.classList.remove('has-sel');
    fileName = (file.name || 'text').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'text';
    if (curUrl) URL.revokeObjectURL(curUrl);
    curUrl = URL.createObjectURL(file); prev.src = curUrl;
    setProg(1, 'Reading image...');
    var bmp;
    (window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); }) : Promise.reject(new Error('Your browser is too old for this tool.')))
      .then(function (b) { bmp = b; return getWorker(); })
      .then(function (w) { var c = prepare(bmp); cw = c.width; ch = c.height; return w.recognize(c); })
      .then(function (r) {
        var t = (r.data.text || '').replace(/\s+$/, '');
        out.value = t; fullText = t; buildLines(r.data, cw, ch);
        var words = t ? t.split(/\s+/).length : 0;
        meta.textContent = t ? words + ' words · ' + t.length + ' characters · confidence ' + Math.round(r.data.confidence) + '%' : '';
        if (!t) showError('No text was found in this image. Try a sharper, higher-resolution picture.');
        show(prog, false); setBtns(!!t);
      })
      .catch(function (e) {
        console.error(e);
        showError('Something went wrong: ' + ((e && e.message) || e));
        show(work, false); show(dz, true);
      })
      .then(function () { busy = false; if (bmp && bmp.close) bmp.close(); });
  }

  /* ----- line selection (like Google Lens) ----- */
  function buildLines(data, w, h) {
    lines = []; sel = {}; layer.innerHTML = '';
    var paras = [];
    if (data.blocks) data.blocks.forEach(function (b) { (b.paragraphs || []).forEach(function (p) { paras.push(p.lines || []); }); });
    var src = [];
    if (paras.length) paras.forEach(function (pl, pi) { pl.forEach(function (l) { src.push({ l: l, p: pi }); }); });
    else (data.lines || []).forEach(function (l) { src.push({ l: l, p: 0 }); });
    src.forEach(function (o) {
      var text = (o.l.text || '').replace(/\s+$/, '').replace(/^\s+/, ''), bb = o.l.bbox;
      if (!text || !bb) return;
      var item = { text: text, p: o.p, x0: bb.x0 / w, y0: bb.y0 / h, x1: bb.x1 / w, y1: bb.y1 / h, i: lines.length };
      var d = document.createElement('div'); d.className = 'ocr-line';
      d.style.left = item.x0 * 100 + '%'; d.style.top = item.y0 * 100 + '%';
      d.style.width = (item.x1 - item.x0) * 100 + '%'; d.style.height = (item.y1 - item.y0) * 100 + '%';
      layer.appendChild(d); item.el = d; lines.push(item);
    });
    show($('ocr-selbar'), lines.length > 0); updateSel();
  }
  function selText() {
    var out2 = [], prevP = null;
    lines.forEach(function (l) {
      if (!sel[l.i]) return;
      if (out2.length) out2.push(prevP === l.p ? '\n' : '\n\n');
      out2.push(l.text); prevP = l.p;
    });
    return out2.join('');
  }
  function updateSel() {
    var n = 0; lines.forEach(function (l) { var on = !!sel[l.i]; if (on) n++; l.el.classList.toggle('on', on); });
    box.classList.toggle('has-sel', n > 0);
    if (n) { out.value = selText(); selInfo.textContent = n + ' of ' + lines.length + ' lines selected'; }
    else { out.value = fullText; selInfo.textContent = lines.length ? 'Showing all text' : ''; }
    setBtns(!!out.value);
  }
  function pctPoint(e) {
    var r = layer.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }
  var drag = null;
  layer.addEventListener('pointerdown', function (e) {
    if (!lines.length) return;
    e.preventDefault(); try { layer.setPointerCapture(e.pointerId); } catch (x) {}
    drag = { s: pctPoint(e), cx: e.clientX, cy: e.clientY, moved: false, add: e.shiftKey || e.ctrlKey || e.metaKey };
  });
  layer.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.cx) + Math.abs(e.clientY - drag.cy) > 6) drag.moved = true;
    if (!drag.moved) return;
    var p = pctPoint(e), x0 = Math.min(drag.s.x, p.x), y0 = Math.min(drag.s.y, p.y);
    rub.style.display = 'block'; rub.style.left = x0 * 100 + '%'; rub.style.top = y0 * 100 + '%';
    rub.style.width = Math.abs(p.x - drag.s.x) * 100 + '%'; rub.style.height = Math.abs(p.y - drag.s.y) * 100 + '%';
  });
  function endDrag(e) {
    if (!drag) return;
    var d = drag; drag = null; rub.style.display = 'none';
    var p = pctPoint(e);
    if (!d.moved) {
      var hit = null;
      lines.forEach(function (l) { if (p.x >= l.x0 && p.x <= l.x1 && p.y >= l.y0 - 0.004 && p.y <= l.y1 + 0.004) hit = l; });
      if (hit) sel[hit.i] = !sel[hit.i];
    } else {
      var x0 = Math.min(d.s.x, p.x), x1 = Math.max(d.s.x, p.x), y0 = Math.min(d.s.y, p.y), y1 = Math.max(d.s.y, p.y);
      if (!d.add) sel = {};
      lines.forEach(function (l) { if (l.x0 < x1 && l.x1 > x0 && l.y0 < y1 && l.y1 > y0) sel[l.i] = true; });
    }
    updateSel();
  }
  layer.addEventListener('pointerup', endDrag);
  layer.addEventListener('pointercancel', function () { drag = null; rub.style.display = 'none'; });
  $('ocr-all').addEventListener('click', function () { lines.forEach(function (l) { sel[l.i] = true; }); updateSel(); });
  $('ocr-clear').addEventListener('click', function () { sel = {}; updateSel(); });

  function setBtns(on) { ['ocr-copy', 'ocr-txt'].forEach(function (id) { $(id).disabled = !on; }); }
  $('ocr-copy').addEventListener('click', function () {
    var b = this, t = out.value;
    var done = function () { var o = b.innerHTML; b.innerHTML = '<i class="fa-solid fa-check"></i> Copied'; setTimeout(function () { b.innerHTML = o; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { out.select(); document.execCommand('copy'); done(); });
    else { out.select(); document.execCommand('copy'); done(); }
  });
  $('ocr-txt').addEventListener('click', function () {
    var u = URL.createObjectURL(new Blob([out.value], { type: 'text/plain;charset=utf-8' })), a = document.createElement('a');
    a.href = u; a.download = fileName + '.txt'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 3000);
  });
  $('ocr-new').addEventListener('click', function () { show(work, false); show(dz, true); show(errBox, false); fileInput.value = ''; });

  dz.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { handle(fileInput.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag-active'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag-active'); }); });
  dz.addEventListener('drop', function (e) { handle(e.dataTransfer.files[0]); });
  document.addEventListener('paste', function (e) {
    if (e.target && /^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
    var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f) handle(f);
  });
})();

// Fixlytools - Background Remover (runs fully in the browser with ONNX Runtime Web + ISNet)
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MODEL_PARTS = [
    { url: '/assets/models/isnet-q8.part1.bin', size: 23000000 },
    { url: '/assets/models/isnet-q8.part2.bin', size: 21436071 }
  ];
  var MODEL_TOTAL = 44436071;
  var ORT_DIR = '/assets/vendor/ort/';
  var NET = 1024;                       // model input size
  var MAX_SIDE = (navigator.deviceMemory && navigator.deviceMemory <= 4) ? 2200 : 3000;
  var MAX_UNDO = 4;

  var dz = $('dropzone'), fileInput = $('file-input'), work = $('work'), stageWrap = $('bgr-stage');
  var view = $('bgr-view'), vctx = view.getContext('2d');
  var prog = $('bgr-prog'), progBar = $('bgr-bar'), progText = $('bgr-ptext'), progSub = $('bgr-psub');
  var errBox = $('bgr-err'), ring = $('bgr-ring'), tools = $('bgr-tools');
  var origC, cutC, maskC, W = 0, H = 0, fileName = 'image';
  var bg = 'transparent', brush = 'none', brushSize = 40, showOrig = false;
  var undo = [], session = null, ortReady = null, busy = false;

  /* ---------- helpers ---------- */
  function show(el, on) { el.classList.toggle('hidden', !on); }
  function setProg(p, text, sub) {
    show(prog, true);
    progBar.style.width = Math.max(0, Math.min(100, p)) + '%';
    if (text != null) progText.textContent = text;
    if (sub != null) progSub.textContent = sub;
  }
  function showError(msg) { errBox.textContent = msg; show(errBox, true); show(prog, false); }
  function mk(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function tick() { return new Promise(function (r) { setTimeout(r, 30); }); }

  /* ---------- load ONNX runtime + model (once) ---------- */
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  function loadOrt() {
    if (ortReady) return ortReady;
    ortReady = (window.ort ? Promise.resolve() : loadScript(ORT_DIR + 'ort.wasm.min.js')).then(function () {
      ort.env.wasm.wasmPaths = ORT_DIR;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
    });
    ortReady.catch(function () { ortReady = null; });
    return ortReady;
  }
  function fetchModel(onProgress) {
    var buf = new Uint8Array(MODEL_TOTAL), off = 0;
    function part(i) {
      if (i >= MODEL_PARTS.length) return Promise.resolve();
      return fetch(MODEL_PARTS[i].url).then(function (r) {
        if (!r.ok) throw new Error('Model download failed (' + r.status + ')');
        if (!r.body || !r.body.getReader) {
          return r.arrayBuffer().then(function (ab) { buf.set(new Uint8Array(ab), off); off += ab.byteLength; onProgress(off); });
        }
        var rd = r.body.getReader();
        return (function pump() {
          return rd.read().then(function (x) {
            if (x.done) return;
            if (off + x.value.length > MODEL_TOTAL) throw new Error('Model file is larger than expected');
            buf.set(x.value, off); off += x.value.length; onProgress(off);
            return pump();
          });
        })();
      }).then(function () { return part(i + 1); });
    }
    return part(0).then(function () {
      if (off !== MODEL_TOTAL) throw new Error('Model download incomplete. Please try again.');
      return buf;
    });
  }
  function getSession() {
    if (session) return Promise.resolve(session);
    setProg(2, 'Loading AI engine...', 'First time only. The model (44 MB) is saved in your browser after this.');
    return loadOrt().then(function () {
      return fetchModel(function (n) {
        setProg(2 + (n / MODEL_TOTAL) * 78, 'Downloading AI model... ' + Math.round(n / 1048576) + ' / 42 MB', 'Saved in your browser. Next time it opens instantly.');
      });
    }).then(function (buf) {
      setProg(82, 'Starting AI model...', 'Almost ready.');
      return tick().then(function () {
        return ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      });
    }).then(function (s) { session = s; return s; });
  }

  /* ---------- inference ---------- */
  function runModel(img) {
    var c = mk(NET, NET), x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, NET, NET);
    var d = x.getImageData(0, 0, NET, NET).data, n = NET * NET, f = new Float32Array(3 * n);
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      f[i] = (d[p] - 128) / 256;
      f[n + i] = (d[p + 1] - 128) / 256;
      f[2 * n + i] = (d[p + 2] - 128) / 256;
    }
    var t = new ort.Tensor('float32', f, [1, 3, NET, NET]);
    var feeds = {}; feeds[session.inputNames[0]] = t;
    return session.run(feeds).then(function (out) {
      var o = out[session.outputNames[0]].data, mn = Infinity, mx = -Infinity, k;
      for (k = 0; k < n; k++) { if (o[k] < mn) mn = o[k]; if (o[k] > mx) mx = o[k]; }
      var rg = (mx - mn) || 1, mc = mk(NET, NET), mctx = mc.getContext('2d'), id = mctx.createImageData(NET, NET), q = id.data;
      for (k = 0; k < n; k++) { q[k * 4 + 3] = Math.round(((o[k] - mn) / rg) * 255); }
      mctx.putImageData(id, 0, 0);
      return mc;
    });
  }

  /* ---------- compose ---------- */
  function recompose(rx, ry, rw, rh) {
    var x = cutC.getContext('2d');
    if (rx == null) { rx = 0; ry = 0; rw = W; rh = H; }
    rx = Math.max(0, Math.floor(rx)); ry = Math.max(0, Math.floor(ry));
    rw = Math.min(W - rx, Math.ceil(rw)); rh = Math.min(H - ry, Math.ceil(rh));
    if (rw <= 0 || rh <= 0) return;
    x.save();
    x.beginPath(); x.rect(rx, ry, rw, rh); x.clip();
    x.globalCompositeOperation = 'source-over';
    x.clearRect(rx, ry, rw, rh);
    x.drawImage(origC, rx, ry, rw, rh, rx, ry, rw, rh);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(maskC, rx, ry, rw, rh, rx, ry, rw, rh);
    x.restore();
  }
  function bgColor() { return bg === 'transparent' ? null : bg; }
  function paintView() {
    var w = view.width, h = view.height;
    vctx.clearRect(0, 0, w, h);
    if (showOrig) { vctx.drawImage(origC, 0, 0, w, h); return; }
    var col = bgColor();
    if (col) { vctx.fillStyle = col; vctx.fillRect(0, 0, w, h); }
    vctx.drawImage(cutC, 0, 0, w, h);
  }
  function fitView() {
    var maxW = Math.min(stageWrap.clientWidth || 600, 900), maxH = Math.max(260, Math.round(window.innerHeight * 0.68));
    var s = Math.min(maxW / W, maxH / H, 1);
    var cssW = Math.max(40, Math.round(W * s)), cssH = Math.max(40, Math.round(H * s));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.style.width = cssW + 'px'; view.style.height = cssH + 'px';
    view.width = Math.min(W, Math.round(cssW * dpr)); view.height = Math.min(H, Math.round(cssH * dpr));
    paintView();
  }
  function exportCanvas(solid) {
    var c = mk(W, H), x = c.getContext('2d');
    var col = bgColor() || (solid ? '#ffffff' : null);
    if (col) { x.fillStyle = col; x.fillRect(0, 0, W, H); }
    x.drawImage(cutC, 0, 0);
    return c;
  }

  /* ---------- brush ---------- */
  function pushUndo() {
    var d = maskC.getContext('2d').getImageData(0, 0, W, H).data, a = new Uint8Array(W * H);
    for (var i = 0, j = 3; i < a.length; i++, j += 4) a[i] = d[j];
    undo.push(a); if (undo.length > MAX_UNDO) undo.shift();
    $('bgr-undo').disabled = false;
  }
  function doUndo() {
    var a = undo.pop(); if (!a) return;
    var x = maskC.getContext('2d'), id = x.createImageData(W, H), q = id.data;
    for (var i = 0, j = 3; i < a.length; i++, j += 4) q[j] = a[i];
    x.putImageData(id, 0, 0);
    recompose(); paintView();
    $('bgr-undo').disabled = undo.length === 0;
  }
  function toImg(e) {
    var r = view.getBoundingClientRect();
    return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height, k: W / r.width };
  }
  function dab(p, restore) {
    var rad = (brushSize / 2) * p.k, x = maskC.getContext('2d');
    var g = x.createRadialGradient(p.x, p.y, rad * 0.35, p.x, p.y, rad);
    var c = restore ? '0,0,0' : '0,0,0';
    g.addColorStop(0, 'rgba(' + c + ',1)'); g.addColorStop(1, 'rgba(' + c + ',0)');
    x.save();
    x.globalCompositeOperation = restore ? 'source-over' : 'destination-out';
    x.fillStyle = g; x.beginPath(); x.arc(p.x, p.y, rad, 0, Math.PI * 2); x.fill();
    x.restore();
    recompose(p.x - rad - 1, p.y - rad - 1, rad * 2 + 2, rad * 2 + 2);
  }
  function stroke(a, b, restore) {
    var dx = b.x - a.x, dy = b.y - a.y, dist = Math.sqrt(dx * dx + dy * dy), step = Math.max(1, (brushSize * b.k) / 5), n = Math.max(1, Math.ceil(dist / step));
    for (var i = 1; i <= n; i++) dab({ x: a.x + dx * i / n, y: a.y + dy * i / n, k: b.k }, restore);
    paintView();
  }
  var drawing = false, last = null;
  function moveRing(e) {
    if (brush === 'none') { ring.style.display = 'none'; return; }
    var r = stageWrap.getBoundingClientRect();
    ring.style.display = 'block';
    ring.style.width = ring.style.height = brushSize + 'px';
    ring.style.left = (e.clientX - r.left) + 'px'; ring.style.top = (e.clientY - r.top) + 'px';
  }
  view.addEventListener('pointerdown', function (e) {
    if (brush === 'none' || busy) return;
    e.preventDefault(); view.setPointerCapture(e.pointerId);
    pushUndo(); drawing = true; last = toImg(e);
    dab(last, brush === 'restore'); paintView(); moveRing(e);
  });
  view.addEventListener('pointermove', function (e) {
    moveRing(e);
    if (!drawing) return;
    var p = toImg(e); stroke(last, p, brush === 'restore'); last = p;
  });
  function endDraw() { drawing = false; last = null; }
  view.addEventListener('pointerup', endDraw);
  view.addEventListener('pointercancel', endDraw);
  view.addEventListener('pointerleave', function () { ring.style.display = 'none'; });

  function setBrush(m) {
    brush = m;
    ['restore', 'erase'].forEach(function (k) { $('bgr-b-' + k).classList.toggle('on', m === k); });
    view.classList.toggle('brush-on', m !== 'none');
    show($('bgr-size-wrap'), m !== 'none');
    if (m === 'none') ring.style.display = 'none';
  }
  $('bgr-b-restore').addEventListener('click', function () { setBrush(brush === 'restore' ? 'none' : 'restore'); });
  $('bgr-b-erase').addEventListener('click', function () { setBrush(brush === 'erase' ? 'none' : 'erase'); });
  $('bgr-size').addEventListener('input', function () { brushSize = +this.value; });
  $('bgr-undo').addEventListener('click', doUndo);

  /* ---------- backgrounds ---------- */
  function setBg(v, btn) {
    bg = v;
    Array.prototype.forEach.call(document.querySelectorAll('.bgr-sw'), function (b) { b.classList.toggle('on', b === btn); });
    stageWrap.classList.toggle('checker', v === 'transparent');
    paintView();
  }
  Array.prototype.forEach.call(document.querySelectorAll('.bgr-sw[data-bg]'), function (b) {
    b.addEventListener('click', function () { setBg(b.getAttribute('data-bg'), b); });
  });
  $('bgr-custom').addEventListener('input', function () { setBg(this.value, $('bgr-custom-btn')); });
  var orig = $('bgr-orig');
  function holdOn(e) { e.preventDefault(); showOrig = true; paintView(); }
  function holdOff() { if (showOrig) { showOrig = false; paintView(); } }
  orig.addEventListener('pointerdown', holdOn);
  window.addEventListener('pointerup', holdOff);
  orig.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') holdOn(e); });
  orig.addEventListener('keyup', holdOff);

  /* ---------- download ---------- */
  function save(type, ext) {
    var c = exportCanvas(type === 'image/jpeg');
    c.toBlob(function (b) {
      if (!b) { showError('Could not create the file. Try a smaller image.'); return; }
      var a = document.createElement('a'), u = URL.createObjectURL(b);
      a.href = u; a.download = fileName + '-no-bg.' + ext; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
    }, type, 0.95);
  }
  $('bgr-dl-png').addEventListener('click', function () { save('image/png', 'png'); });
  $('bgr-dl-jpg').addEventListener('click', function () { save('image/jpeg', 'jpg'); });
  $('bgr-new').addEventListener('click', function () {
    show(work, false); show(dz, true); show(errBox, false); fileInput.value = '';
    origC = cutC = maskC = null; undo = []; setBrush('none');
  });

  /* ---------- main flow ---------- */
  function handle(file) {
    if (busy || !file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { show(dz, true); showError('Please choose a JPG, PNG or WebP image.'); return; }
    if (file.size > 40 * 1048576) { showError('This image is larger than 40 MB. Please use a smaller one.'); return; }
    busy = true; show(errBox, false); show(dz, false); show(work, true); show(tools, false);
    fileName = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'image';
    setProg(1, 'Reading image...', '');
    var bmpP = window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); }) : Promise.reject(new Error('Your browser is too old for this tool.'));
    var bmp;
    bmpP.then(function (b) {
      bmp = b;
      var s = Math.min(1, MAX_SIDE / Math.max(b.width, b.height));
      W = Math.max(1, Math.round(b.width * s)); H = Math.max(1, Math.round(b.height * s));
      origC = mk(W, H); var x = origC.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, W, H);
      cutC = mk(W, H); maskC = mk(W, H);
      view.width = Math.min(W, 800); view.height = Math.round(view.width * H / W);
      vctx.drawImage(origC, 0, 0, view.width, view.height);
      fitView();
      return getSession();
    }).then(function () {
      setProg(88, 'Removing background...', 'This takes a few seconds. Everything stays on your device.');
      return tick().then(function () { return runModel(origC); });
    }).then(function (mc) {
      var x = maskC.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.clearRect(0, 0, W, H); x.drawImage(mc, 0, 0, W, H);
      recompose(); undo = []; $('bgr-undo').disabled = true;
      setBg('transparent', document.querySelector('.bgr-sw[data-bg="transparent"]'));
      setBrush('none'); show(prog, false); show(tools, true); fitView();
    }).catch(function (e) {
      console.error(e);
      var m = (e && e.message) || String(e);
      if (/memory|alloc|RangeError/i.test(m)) m = 'Your device ran out of memory. Close other tabs or try a smaller image.';
      else m = 'Something went wrong: ' + m;
      showError(m);
      show(tools, false); show(work, false);
      show(dz, true);
    }).then(function () { busy = false; if (bmp && bmp.close) bmp.close(); });
  }

  dz.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { handle(fileInput.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag-active'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag-active'); }); });
  dz.addEventListener('drop', function (e) { handle(e.dataTransfer.files[0]); });
  document.addEventListener('paste', function (e) {
    var it = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0];
    if (it) handle(it);
  });
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (cutC && !busy) fitView(); }, 150); });
})();

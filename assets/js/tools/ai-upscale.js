// Fixlytools - AI Image Upscaler - Real-ESRGAN (realesr-general-x4v3) with ONNX Runtime Web. Runs fully in the browser.
(function () {
  'use strict';
  var dropzone, fileInput, workspace, info, btn, resetBtn, statusEl, scaleSel, fmtSel, bar, barWrap, prevWrap, beforeImg, afterImg;
  var MODEL = '/assets/models/realesr-general-x4v3.onnx', ORT_DIR = '/assets/vendor/ort/', MAX_PIXELS = 640000, TILE = 128, PAD = 10, S = 4;
  var BTN = '<i class="fa-solid fa-wand-magic-sparkles"></i> Upscale Image';
  var file = null, srcImg = null, session = null, ortReady = null, urls = [], running = false;

  function setStatus(msg, kind) { statusEl.textContent = msg || ''; statusEl.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function setBar(p) { barWrap.classList.toggle('hidden', p == null); if (p != null) bar.style.width = Math.max(0, Math.min(100, p)) + '%'; }
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function loadOrt() {
    if (ortReady) return ortReady;
    ortReady = new Promise(function (res, rej) {
      if (window.ort) return res();
      var s = document.createElement('script'); s.src = ORT_DIR + 'ort.wasm.min.js';
      s.onload = function () { res(); }; s.onerror = function () { rej(new Error('ort')); };
      document.head.appendChild(s);
    }).then(function () { ort.env.wasm.wasmPaths = ORT_DIR; ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; });
    return ortReady;
  }
  async function loadModel() {
    if (session) return session;
    await loadOrt();
    var resp = await fetch(MODEL), total = +resp.headers.get('content-length') || 4866396, got = 0, chunks = [], rd = resp.body.getReader();
    for (;;) { var r = await rd.read(); if (r.done) break; chunks.push(r.value); got += r.value.length; setBar(Math.min(25, got / total * 25)); setStatus('Downloading the AI model (first time only)... ' + Math.round(got / total * 100) + '%'); }
    var buf = new Uint8Array(got), o = 0; chunks.forEach(function (c) { buf.set(c, o); o += c.length; });
    session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return session;
  }
  function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  async function upscale(img, onProgress) {
    var w = img.naturalWidth, h = img.naturalHeight, sc = canvasOf(w, h), sx = sc.getContext('2d', { willReadFrequently: true });
    sx.drawImage(img, 0, 0);
    var src = sx.getImageData(0, 0, w, h).data, W = w * S, H = h * S, out = new Uint8ClampedArray(W * H * 4);
    // alpha (transparent PNG): upscale the alpha channel in a smooth way and keep it
    var hasAlpha = false; for (var i = 3; i < src.length; i += 4) if (src[i] < 255) { hasAlpha = true; break; }
    var tiles = [], tx, ty;
    for (ty = 0; ty < h; ty += TILE) for (tx = 0; tx < w; tx += TILE) tiles.push([tx, ty]);
    for (var t = 0; t < tiles.length; t++) {
      var x0 = tiles[t][0], y0 = tiles[t][1], tw = Math.min(TILE, w - x0), th = Math.min(TILE, h - y0);
      var rx0 = Math.max(0, x0 - PAD), ry0 = Math.max(0, y0 - PAD), rx1 = Math.min(w, x0 + tw + PAD), ry1 = Math.min(h, y0 + th + PAD), rw = rx1 - rx0, rh = ry1 - ry0;
      var data = new Float32Array(3 * rw * rh), plane = rw * rh;
      for (var yy = 0; yy < rh; yy++) for (var xx = 0; xx < rw; xx++) {
        var p = ((ry0 + yy) * w + (rx0 + xx)) * 4, q = yy * rw + xx;
        data[q] = src[p] / 255; data[plane + q] = src[p + 1] / 255; data[2 * plane + q] = src[p + 2] / 255;
      }
      var res = await session.run({ input: new ort.Tensor('float32', data, [1, 3, rh, rw]) }), y = res.output.data, OW = rw * S, OP = OW * rh * S;
      var offX = (x0 - rx0) * S, offY = (y0 - ry0) * S;
      for (var oy = 0; oy < th * S; oy++) for (var ox = 0; ox < tw * S; ox++) {
        var qi = (offY + oy) * OW + (offX + ox), di = ((y0 * S + oy) * W + (x0 * S + ox)) * 4, v;
        v = y[qi]; out[di] = v < 0 ? 0 : v > 1 ? 255 : v * 255 + 0.5;
        v = y[OP + qi]; out[di + 1] = v < 0 ? 0 : v > 1 ? 255 : v * 255 + 0.5;
        v = y[2 * OP + qi]; out[di + 2] = v < 0 ? 0 : v > 1 ? 255 : v * 255 + 0.5;
        out[di + 3] = 255;
      }
      onProgress((t + 1) / tiles.length);
      await tick();
    }
    var oc = canvasOf(W, H); oc.getContext('2d').putImageData(new ImageData(out, W, H), 0, 0);
    if (hasAlpha) {   // restore transparency from the original, enlarged smoothly
      var ac = canvasOf(w, h), ax = ac.getContext('2d'); ax.drawImage(img, 0, 0);
      var big = canvasOf(W, H), bx = big.getContext('2d'); bx.imageSmoothingQuality = 'high'; bx.drawImage(ac, 0, 0, W, H);
      var m = bx.getImageData(0, 0, W, H).data, od = oc.getContext('2d').getImageData(0, 0, W, H);
      for (var k = 3; k < od.data.length; k += 4) od.data[k] = m[k];
      oc.getContext('2d').putImageData(od, 0, 0);
    }
    return { canvas: oc, hasAlpha: hasAlpha };
  }

  function loadImage(f) { return new Promise(function (res, rej) { var u = URL.createObjectURL(f); urls.push(u); var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { rej(new Error('img')); }; im.src = u; }); }
  async function handleFiles(files) {
    var f = files.find(function (x) { return /^image\/(jpeg|png|webp)$/.test(x.type); });
    if (!f) { showToast('Please choose a JPG, PNG or WebP image.', 'warning'); return; }
    try {
      var im = await loadImage(f), px = im.naturalWidth * im.naturalHeight;
      file = f; srcImg = im;
      info.textContent = f.name + ' (' + im.naturalWidth + ' x ' + im.naturalHeight + ' px, ' + formatBytes(f.size) + ')';
      beforeImg.src = im.src; prevWrap.classList.add('hidden'); setBar(null);
      setStatus(px > MAX_PIXELS ? 'This picture is large (' + im.naturalWidth + ' x ' + im.naturalHeight + '). AI upscale works on pictures up to about 800 x 800 px. Please crop or reduce it first, for example with Image Resizer.' : '', px > MAX_PIXELS ? 'error' : '');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (e) { showToast('Could not open this image.', 'error'); }
  }

  document.addEventListener('DOMContentLoaded', function () {
    dropzone = document.getElementById('dropzone'); fileInput = document.getElementById('file-input'); workspace = document.getElementById('workspace');
    info = document.getElementById('pdf-info'); btn = document.getElementById('au-btn'); resetBtn = document.getElementById('reset-btn'); statusEl = document.getElementById('au-status');
    scaleSel = document.getElementById('au-scale'); fmtSel = document.getElementById('au-fmt'); bar = document.getElementById('au-bar'); barWrap = document.getElementById('au-barwrap');
    prevWrap = document.getElementById('au-prev'); beforeImg = document.getElementById('au-before'); afterImg = document.getElementById('au-after');
    setupDropzone(dropzone, fileInput, handleFiles);
    btn.addEventListener('click', async function () {
      if (!srcImg || running) return;
      if (srcImg.naturalWidth * srcImg.naturalHeight > MAX_PIXELS) { setStatus('This picture is too large for AI upscale. Please crop or reduce it first.', 'error'); return; }
      running = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Working...';
      try {
        await loadModel();
        setStatus('Enhancing your picture. This can take a minute on a phone...');
        var t0 = Date.now(), r = await upscale(srcImg, function (p) { setBar(25 + p * 75); setStatus('Enhancing your picture... ' + Math.round(p * 100) + '%'); });
        var factor = +scaleSel.value, cv = r.canvas;
        if (factor === 2) { var half = canvasOf(srcImg.naturalWidth * 2, srcImg.naturalHeight * 2), hx = half.getContext('2d'); hx.imageSmoothingQuality = 'high'; hx.drawImage(cv, 0, 0, half.width, half.height); cv = half; }
        var type = fmtSel.value === 'jpg' && !r.hasAlpha ? 'image/jpeg' : 'image/png', ext = type === 'image/jpeg' ? 'jpg' : 'png';
        var blob = await new Promise(function (res) { cv.toBlob(res, type, 0.95); });
        var u = URL.createObjectURL(blob); urls.push(u); afterImg.src = u; prevWrap.classList.remove('hidden'); setBar(100);
        offerDownload(blob, baseName(file.name) + '-upscaled-' + factor + 'x-fixlytools.' + ext);
        setStatus('Done in ' + Math.round((Date.now() - t0) / 1000) + ' s. New size: ' + cv.width + ' x ' + cv.height + ' px (' + formatBytes(blob.size) + ').' + (fmtSel.value === 'jpg' && r.hasAlpha ? ' PNG was used to keep the transparent areas.' : ''), 'ok');
        showToast('Image upscaled. Nothing was uploaded.', 'success');
      } catch (err) {
        console.error(err);
        setStatus('The AI upscaler could not run on this device. Try a smaller picture or another browser (Chrome is recommended).', 'error');
      } finally { running = false; btn.disabled = false; btn.innerHTML = BTN; }
    });
    resetBtn.addEventListener('click', function () { file = null; srcImg = null; urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; setStatus(''); setBar(null); prevWrap.classList.add('hidden'); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
  });
})();

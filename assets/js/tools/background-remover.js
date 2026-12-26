// Fixlytools - Background Remover (runs fully in the browser with ONNX Runtime Web + ISNet)
// v3: modern dock UI, crop presets + handles, smart lens placement, undo/redo, compare slider, gradients.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MODEL_PARTS = [
    { url: '/assets/models/isnet-q8.part1.bin', size: 23000000 },
    { url: '/assets/models/isnet-q8.part2.bin', size: 21436071 }
  ];
  var MODEL_TOTAL = 44436071;
  var ORT_DIR = '/assets/vendor/ort/';
  var NET = 1024;
  var touchy = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  var MAX_SIDE = (navigator.deviceMemory && navigator.deviceMemory <= 4) ? 2400 : (touchy ? 3200 : 4096);
  var MAX_ZOOM = 8, LENS = 132;

  var dz = $('dropzone'), fileInput = $('file-input'), work = $('work'), stage = $('bgr-stage');
  var scroll = $('bgr-scroll'), cwrap = $('bgr-cwrap'), view = $('bgr-view'), vctx = view.getContext('2d');
  var lens = $('bgr-lens'), lctx = lens.getContext('2d'), cropEl = $('bgr-crop');
  var prog = $('bgr-prog'), progBar = $('bgr-bar'), progText = $('bgr-ptext'), progSub = $('bgr-psub');
  var errBox = $('bgr-err'), ring = $('bgr-ring'), tools = $('bgr-tools'), info = $('bgr-info');

  var origC, cutC, maskC, W = 0, H = 0, fileName = 'image';
  var bg = 'transparent', tool = 'hand', reqTool = 'hand', brushSize = 44, soft = 60, sens = 30, magicMode = 'remove', showOrig = false;
  var cropRatio = 0, cropLabel = '', cmpOn = false, cmpPos = 0.5, lastClient = { x: 0, y: 0 };
  var zoom = 1, baseW = 0, baseH = 0;
  var undo = [], redo = [], session = null, ortReady = null, busy = false;
  var crop = null; // {x,y,w,h} in image px
  var checkerPat = null;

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
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ---------- ONNX runtime + model (loaded once) ---------- */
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
      ort.env.wasm.wasmPaths = ORT_DIR; ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false;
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
      f[i] = (d[p] - 128) / 256; f[n + i] = (d[p + 1] - 128) / 256; f[2 * n + i] = (d[p + 2] - 128) / 256;
    }
    var t = new ort.Tensor('float32', f, [1, 3, NET, NET]);
    var feeds = {}; feeds[session.inputNames[0]] = t;
    return session.run(feeds).then(function (out) {
      var o = out[session.outputNames[0]].data, mn = Infinity, mx = -Infinity, k;
      for (k = 0; k < n; k++) { if (o[k] < mn) mn = o[k]; if (o[k] > mx) mx = o[k]; }
      var rg = (mx - mn) || 1, mc = mk(NET, NET), mctx = mc.getContext('2d'), id = mctx.createImageData(NET, NET), q = id.data;
      for (k = 0; k < n; k++) q[k * 4 + 3] = Math.round(((o[k] - mn) / rg) * 255);
      mctx.putImageData(id, 0, 0);
      return mc;
    });
  }

  /* ---------- edge refinement (fast guided filter) ---------- */
  function box(src, w, h, r, dst) {
    var tmp = new Float32Array(w * h), cs = new Float64Array(Math.max(w, h) + 1), x, y;
    for (y = 0; y < h; y++) {
      var o = y * w; cs[0] = 0;
      for (x = 0; x < w; x++) cs[x + 1] = cs[x] + src[o + x];
      for (x = 0; x < w; x++) { var a = x - r < 0 ? 0 : x - r, b = x + r + 1 > w ? w : x + r + 1; tmp[o + x] = (cs[b] - cs[a]) / (b - a); }
    }
    for (x = 0; x < w; x++) {
      cs[0] = 0;
      for (y = 0; y < h; y++) cs[y + 1] = cs[y] + tmp[y * w + x];
      for (y = 0; y < h; y++) { var a2 = y - r < 0 ? 0 : y - r, b2 = y + r + 1 > h ? h : y + r + 1; dst[y * w + x] = (cs[b2] - cs[a2]) / (b2 - a2); }
    }
    return dst;
  }
  function refineMask() {
    var s = Math.max(1, Math.ceil(Math.max(W, H) / 1000)), ws = Math.max(2, Math.ceil(W / s)), hs = Math.max(2, Math.ceil(H / s)), n = ws * hs, i;
    var gc = mk(ws, hs), gx = gc.getContext('2d', { willReadFrequently: true }); gx.imageSmoothingQuality = 'high'; gx.drawImage(origC, 0, 0, ws, hs);
    var mc = mk(ws, hs), mx = mc.getContext('2d', { willReadFrequently: true }); mx.imageSmoothingQuality = 'high'; mx.drawImage(maskC, 0, 0, ws, hs);
    var gd = gx.getImageData(0, 0, ws, hs).data, md = mx.getImageData(0, 0, ws, hs).data;
    var I = new Float32Array(n), P = new Float32Array(n);
    for (i = 0; i < n; i++) { I[i] = (0.299 * gd[i * 4] + 0.587 * gd[i * 4 + 1] + 0.114 * gd[i * 4 + 2]) / 255; P[i] = md[i * 4 + 3] / 255; }
    var r = 5, eps = 0.004;
    var mI = box(I, ws, hs, r, new Float32Array(n)), mP = box(P, ws, hs, r, new Float32Array(n));
    var II = new Float32Array(n), IP = new Float32Array(n);
    for (i = 0; i < n; i++) { II[i] = I[i] * I[i]; IP[i] = I[i] * P[i]; }
    var cII = box(II, ws, hs, r, new Float32Array(n)), cIP = box(IP, ws, hs, r, new Float32Array(n));
    var A = II, B = IP; // reuse
    for (i = 0; i < n; i++) {
      var v = cII[i] - mI[i] * mI[i], cv = cIP[i] - mI[i] * mP[i], a = cv / (v + eps);
      A[i] = a; B[i] = mP[i] - a * mI[i];
    }
    var mA = box(A, ws, hs, r, new Float32Array(n)), mB = box(B, ws, hs, r, new Float32Array(n));
    I = P = mI = mP = II = IP = cII = cIP = null;
    // full resolution
    var ox = origC.getContext('2d').getImageData(0, 0, W, H).data;
    var mkx = maskC.getContext('2d'), mimg = mkx.getImageData(0, 0, W, H), mm = mimg.data;
    var x, y, p;
    for (y = 0; y < H; y++) {
      var fy = clamp((y + 0.5) / s - 0.5, 0, hs - 1), y0 = fy | 0, y1 = y0 + 1 < hs ? y0 + 1 : y0, wy = fy - y0;
      for (x = 0; x < W; x++) {
        var fx = clamp((x + 0.5) / s - 0.5, 0, ws - 1), x0 = fx | 0, x1 = x0 + 1 < ws ? x0 + 1 : x0, wx = fx - x0;
        var i00 = y0 * ws + x0, i10 = y0 * ws + x1, i01 = y1 * ws + x0, i11 = y1 * ws + x1;
        var w00 = (1 - wx) * (1 - wy), w10 = wx * (1 - wy), w01 = (1 - wx) * wy, w11 = wx * wy;
        var aa = mA[i00] * w00 + mA[i10] * w10 + mA[i01] * w01 + mA[i11] * w11;
        var bb = mB[i00] * w00 + mB[i10] * w10 + mB[i01] * w01 + mB[i11] * w11;
        p = (y * W + x) * 4;
        var lum = (0.299 * ox[p] + 0.587 * ox[p + 1] + 0.114 * ox[p + 2]) / 255;
        var q = aa * lum + bb;
        q = q < 0 ? 0 : (q > 1 ? 1 : q);
        // contrast curve: solid subject, crisp edge
        var t = (q - 0.06) / 0.88; t = t < 0 ? 0 : (t > 1 ? 1 : t);
        mm[p + 3] = Math.round(t * t * (3 - 2 * t) * 255);
      }
    }
    mkx.putImageData(mimg, 0, 0);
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
  var GRAD = { sunset: ['#ff9a5a', '#ff4f81', 1], ocean: ['#38bdf8', '#4f46e5', 1], mint: ['#a7f3d0', '#34d399', 1], night: ['#1e1b4b', '#0f172a', 1], studio: ['#f8fafc', '#cbd5e1', 0] };
  function bgStyle(ctx, w, h) {
    if (bg === 'transparent') return null;
    if (bg.indexOf('g:') === 0) {
      var g = GRAD[bg.slice(2)] || GRAD.studio, gr = ctx.createLinearGradient(0, 0, g[2] ? w : 0, h);
      gr.addColorStop(0, g[0]); gr.addColorStop(1, g[1]); return gr;
    }
    return bg;
  }
  function paintView() {
    var w = view.width, h = view.height;
    vctx.clearRect(0, 0, w, h);
    if (showOrig) { vctx.drawImage(origC, 0, 0, w, h); return; }
    var col = bgStyle(vctx, w, h);
    if (col) { vctx.fillStyle = col; vctx.fillRect(0, 0, w, h); }
    vctx.drawImage(cutC, 0, 0, w, h);
  }
  function exportCanvas(solid) {
    var c = mk(W, H), x = c.getContext('2d');
    var col = bgStyle(x, W, H) || (solid ? '#ffffff' : null);
    if (col) { x.fillStyle = col; x.fillRect(0, 0, W, H); }
    x.drawImage(cutC, 0, 0);
    return c;
  }
  function updateInfo() { info.textContent = 'Output size: ' + W + ' × ' + H + ' px (full quality)'; }

  /* ---------- view / zoom ---------- */
  function layout() {
    var cssW = Math.round(baseW * zoom), cssH = Math.round(baseH * zoom);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.style.width = cssW + 'px'; view.style.height = cssH + 'px';
    var bw = Math.min(W, Math.round(cssW * dpr), 4096);
    view.width = Math.max(1, bw); view.height = Math.max(1, Math.round(bw * H / W));
    paintView(); placeCrop(); if (cmpOn) drawCmp();
    $('bgr-zval').textContent = Math.round(zoom * 100) + '%';
    view.classList.toggle('zoomed', zoom > 1.01);
  }
  function fitBase() {
    var avail = Math.max(120, (scroll.clientWidth || 600) - 16), maxH = Math.max(240, Math.round(window.innerHeight * 0.68));
    var s = Math.min(avail / W, maxH / H, 1.5);
    baseW = Math.max(40, W * s); baseH = Math.max(40, H * s);
  }
  function fitView() { fitBase(); zoom = 1; layout(); scroll.scrollLeft = 0; scroll.scrollTop = 0; }
  function setZoom(z, cx, cy) {
    z = clamp(z, 1, MAX_ZOOM);
    if (Math.abs(z - zoom) < 0.001) return;
    var r = view.getBoundingClientRect();
    if (cx == null) { var sr = scroll.getBoundingClientRect(); cx = sr.left + sr.width / 2; cy = sr.top + sr.height / 2; }
    var fx = clamp((cx - r.left) / r.width, 0, 1), fy = clamp((cy - r.top) / r.height, 0, 1);
    zoom = z; layout();
    var r2 = view.getBoundingClientRect();
    scroll.scrollLeft += (r2.left + fx * r2.width) - cx;
    scroll.scrollTop += (r2.top + fy * r2.height) - cy;
  }
  $('bgr-zin').addEventListener('click', function () { setZoom(zoom * 1.4); });
  $('bgr-zout').addEventListener('click', function () { setZoom(zoom / 1.4); });
  $('bgr-zfit').addEventListener('click', fitView);
  scroll.addEventListener('wheel', function (e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
  }, { passive: false });

  /* ---------- lens ---------- */
  var lensRaf = 0, lensPt = null;
  function drawLens() {
    lensRaf = 0;
    if (!lensPt || !cutC) return;
    var k = lensPt.k, sw = (LENS / 3) * k; // 3x magnification of what you see
    var sx = lensPt.x - sw / 2, sy = lensPt.y - sw / 2;
    lctx.save();
    lctx.clearRect(0, 0, LENS, LENS);
    if (!checkerPat) {
      var pc = mk(16, 16), px = pc.getContext('2d'); px.fillStyle = '#fff'; px.fillRect(0, 0, 16, 16); px.fillStyle = '#cbd5e1'; px.fillRect(0, 0, 8, 8); px.fillRect(8, 8, 8, 8);
      checkerPat = lctx.createPattern(pc, 'repeat');
    }
    var col = bgStyle(lctx, LENS, LENS);
    lctx.fillStyle = col || checkerPat; lctx.fillRect(0, 0, LENS, LENS);
    lctx.imageSmoothingEnabled = k > 0.34;
    lctx.drawImage(showOrig ? origC : cutC, sx, sy, sw, sw, 0, 0, LENS, LENS);
    // brush outline
    var rr = (tool === 'wand' || tool === 'crop' || tool === 'hand') ? 4 : (brushSize / 2) * 3;
    lctx.beginPath(); lctx.arc(LENS / 2, LENS / 2, Math.min(rr, LENS / 2 - 2), 0, Math.PI * 2);
    lctx.lineWidth = 3; lctx.strokeStyle = '#0f172a'; lctx.stroke();
    lctx.lineWidth = 1.5; lctx.strokeStyle = '#fff'; lctx.stroke();
    lctx.restore();
  }
  function placeLens() {
    var sr = stage.getBoundingClientRect(), ls = lens.offsetWidth || LENS, m = 10;
    var px = lastClient.x - sr.left, py = lastClient.y - sr.top, sw = sr.width, sh = sr.height;
    var L = { l: m, r: sw - ls - m, t: m, b: sh - ls - m };
    var right = px < sw / 2;   // finger on the left -> lens on the right
    var tr = { x: right ? L.r : L.l, y: L.t }, tl = { x: right ? L.l : L.r, y: L.t };
    var br = { x: right ? L.r : L.l, y: L.b }, bl = { x: right ? L.l : L.r, y: L.b };
    var order = py < sh * 0.4 ? [br, bl, tr, tl] : [tr, tl, br, bl], pick = order[0];
    for (var i = 0; i < order.length; i++) {
      var c = order[i], dx = px - (c.x + ls / 2), dy = py - (c.y + ls / 2);
      if (Math.sqrt(dx * dx + dy * dy) > ls / 2 + 78) { pick = c; break; }
    }
    lens.style.left = pick.x + 'px'; lens.style.top = pick.y + 'px';
  }
  function updateLens(p) { lensPt = p; placeLens(); show(lens, true); if (!lensRaf) lensRaf = requestAnimationFrame(drawLens); }

  /* ---------- undo / redo ---------- */
  function snapState() {
    var d = maskC.getContext('2d').getImageData(0, 0, W, H).data, a = new Uint8Array(W * H);
    for (var i = 0, j = 3; i < a.length; i++, j += 4) a[i] = d[j];
    return { W: W, H: H, orig: origC, a: a };
  }
  function updHist() { $('bgr-undo').disabled = undo.length === 0; $('bgr-redo').disabled = redo.length === 0; }
  function pushUndo() {
    undo.push(snapState()); redo = [];
    var max = Math.max(3, Math.min(12, Math.floor(90e6 / (W * H))));
    while (undo.length > max) undo.shift();
    updHist();
  }
  function restoreState(st) {
    var changed = st.W !== W || st.H !== H || st.orig !== origC;
    origC = st.orig; W = st.W; H = st.H;
    if (changed) { maskC = mk(W, H); cutC = mk(W, H); }
    var x = maskC.getContext('2d'), id = x.createImageData(W, H), q = id.data;
    for (var i = 0, j = 3; i < st.a.length; i++, j += 4) q[j] = st.a[i];
    x.putImageData(id, 0, 0);
    recompose();
    if (changed) { crop = null; fitView(); updateInfo(); } else paintView();
    if (cmpOn) drawCmp();
    if (reqTool === 'edge') edgeEnter();
  }
  function doUndo() { if (!undo.length || busy) return; redo.push(snapState()); restoreState(undo.pop()); updHist(); }
  function doRedo() { if (!redo.length || busy) return; undo.push(snapState()); restoreState(redo.pop()); updHist(); }
  $('bgr-undo').addEventListener('click', doUndo);
  $('bgr-redo').addEventListener('click', doRedo);
  document.addEventListener('keydown', function (e) {
    if (!cutC || work.classList.contains('hidden')) return;
    var t = e.target; if (t && /INPUT|SELECT|TEXTAREA/.test(t.tagName) && t.type !== 'range') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
  });

  /* ---------- edge refinement: shrink + smooth (removes white fringes) ---------- */
  var edgeBase = null, edgeDirty = false, edgeT = 0, eLevel = 0;
  var LEVELS = [[0, 0], [1, 1], [1, 2], [2, 3], [3, 4]];
  function minFilter(a, w, h, r) {
    var tmp = new Uint8Array(a.length), dq = new Int32Array(Math.max(w, h)), i, x, y, head, tail;
    function run(src, dst, n, off, stride) {
      head = 0; tail = 0;
      for (i = 0; i < n + r; i++) {
        if (i < n) { var v = src[off + i * stride]; while (tail > head && src[off + dq[tail - 1] * stride] >= v) tail--; dq[tail++] = i; }
        var c = i - r; if (c < 0) continue;
        while (dq[head] < c - r) head++;
        dst[off + c * stride] = src[off + dq[head] * stride];
      }
    }
    for (y = 0; y < h; y++) run(a, tmp, w, y * w, 1);
    var out = new Uint8Array(a.length);
    for (x = 0; x < w; x++) run(tmp, out, h, x, w);
    return out;
  }
  function boxBlur(a, w, h, r) {
    var t = new Float32Array(a.length), o = new Uint8Array(a.length), x, y, i, sum, cnt;
    for (y = 0; y < h; y++) {
      var row = y * w; sum = 0; cnt = 0;
      for (x = 0; x <= r && x < w; x++) { sum += a[row + x]; cnt++; }
      for (x = 0; x < w; x++) {
        t[row + x] = sum / cnt;
        var add = x + r + 1, rem = x - r;
        if (add < w) { sum += a[row + add]; cnt++; }
        if (rem >= 0) { sum -= a[row + rem]; cnt--; }
      }
    }
    for (x = 0; x < w; x++) {
      sum = 0; cnt = 0;
      for (y = 0; y <= r && y < h; y++) { sum += t[y * w + x]; cnt++; }
      for (y = 0; y < h; y++) {
        o[y * w + x] = Math.round(sum / cnt);
        var ad = y + r + 1, rm = y - r;
        if (ad < h) { sum += t[ad * w + x]; cnt++; }
        if (rm >= 0) { sum -= t[rm * w + x]; cnt--; }
      }
    }
    return o;
  }
  function readAlpha() { return snapState().a; }
  function writeAlpha(a) {
    var x = maskC.getContext('2d'), id = x.createImageData(W, H), q = id.data;
    for (var i = 0, j = 3; i < a.length; i++, j += 4) q[j] = a[i];
    x.putImageData(id, 0, 0);
  }
  function edgeApply() {
    if (!edgeBase) return;
    var sh = +$('bgr-shrink').value, sm = +$('bgr-smooth').value;
    if (!edgeDirty && !sh && !sm) return;
    if (!edgeDirty) { edgeBase = readAlpha(); pushUndo(); edgeDirty = true; }
    var k = Math.max(1, Math.max(W, H) / 1000), a = edgeBase;
    var rs = Math.round(sh * k), rm = Math.round(sm * k);
    if (rs > 0) a = minFilter(a, W, H, rs);
    if (rm > 0) { a = boxBlur(a, W, H, rm); a = boxBlur(a, W, H, Math.max(1, Math.round(rm / 2))); }
    writeAlpha(a); recompose(); paintView(); if (cmpOn) drawCmp();
  }
  function edgeSchedule() { clearTimeout(edgeT); edgeT = setTimeout(edgeApply, 70); }
  function edgeEnter() { edgeBase = readAlpha(); edgeDirty = false; eLevel = 0; setEdgeUi(0, 0, 0); }
  function setEdgeUi(lv, sh, sm) {
    Array.prototype.forEach.call(document.querySelectorAll('.bgr-lv'), function (b) { b.classList.toggle('on', +b.getAttribute('data-lv') === lv); });
    $('bgr-shrink').value = sh; $('bgr-smooth').value = sm; $('bgr-shrink-v').textContent = sh; $('bgr-smooth-v').textContent = sm;
  }
  Array.prototype.forEach.call(document.querySelectorAll('.bgr-lv'), function (b) {
    b.addEventListener('click', function () { var lv = +b.getAttribute('data-lv'); setEdgeUi(lv, LEVELS[lv][0], LEVELS[lv][1]); edgeApply(); });
  });
  ['bgr-shrink', 'bgr-smooth'].forEach(function (id) {
    $(id).addEventListener('input', function () {
      $(id + '-v').textContent = this.value;
      Array.prototype.forEach.call(document.querySelectorAll('.bgr-lv'), function (b) { b.classList.remove('on'); });
      edgeSchedule();
    });
  });

  /* ---------- editing tools ---------- */
  function toImg(e) {
    var r = view.getBoundingClientRect();
    return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height, k: W / r.width };
  }
  function dab(p, restore) {
    var rad = (brushSize / 2) * p.k, x = maskC.getContext('2d');
    var g = x.createRadialGradient(p.x, p.y, rad * Math.max(0.02, 1 - (soft / 100) * 0.95), p.x, p.y, rad);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.save();
    x.globalCompositeOperation = restore ? 'source-over' : 'destination-out';
    x.fillStyle = g; x.beginPath(); x.arc(p.x, p.y, rad, 0, Math.PI * 2); x.fill();
    x.restore();
    recompose(p.x - rad - 1, p.y - rad - 1, rad * 2 + 2, rad * 2 + 2);
  }
  var ref = null;
  function sample(p) {
    var x0 = clamp(Math.round(p.x) - 2, 0, W - 5), y0 = clamp(Math.round(p.y) - 2, 0, H - 5);
    var d = origC.getContext('2d').getImageData(x0, y0, 5, 5).data, r = 0, g = 0, b = 0;
    for (var i = 0; i < 100; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    return [r / 25, g / 25, b / 25];
  }
  function cdist(r1, g1, b1, r2, g2, b2) {
    var rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db) / 1.9;
  }
  function smooth(t) { t = t < 0 ? 0 : (t > 1 ? 1 : t); return t * t * (3 - 2 * t); }
  function magicDab(p) {
    var rad = Math.max(2, (brushSize / 2) * p.k), x0 = Math.max(0, Math.floor(p.x - rad)), y0 = Math.max(0, Math.floor(p.y - rad));
    var x1 = Math.min(W, Math.ceil(p.x + rad)), y1 = Math.min(H, Math.ceil(p.y + rad)), w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    var od = origC.getContext('2d').getImageData(x0, y0, w, h).data, mx = maskC.getContext('2d'), mi = mx.getImageData(x0, y0, w, h), md = mi.data;
    var tol = sens * 2, keep = magicMode === 'keep', yy, xx;
    for (yy = 0; yy < h; yy++) for (xx = 0; xx < w; xx++) {
      var dx = x0 + xx - p.x, dy = y0 + yy - p.y, t = Math.sqrt(dx * dx + dy * dy) / rad;
      if (t >= 1) continue;
      var wgt = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4, q = (yy * w + xx) * 4;
      var dist = cdist(od[q], od[q + 1], od[q + 2], ref[0], ref[1], ref[2]);
      var sim = dist <= tol * 0.7 ? 1 : (dist >= tol * 1.3 ? 0 : 1 - smooth((dist - tol * 0.7) / (tol * 0.6)));
      var e = wgt * sim; if (e <= 0) continue;
      var a = md[q + 3];
      md[q + 3] = keep ? Math.max(a, Math.round(255 * e)) : Math.round(a * (1 - e));
    }
    mx.putImageData(mi, x0, y0);
    recompose(x0, y0, w, h);
  }
  function stroke(a, b, fn) {
    var dx = b.x - a.x, dy = b.y - a.y, dist = Math.sqrt(dx * dx + dy * dy), step = Math.max(1, (brushSize * b.k) / (tool === 'magic' ? 3 : 5)), n = Math.max(1, Math.ceil(dist / step));
    for (var i = 1; i <= n; i++) fn({ x: a.x + dx * i / n, y: a.y + dy * i / n, k: b.k });
    paintView();
  }
  function wandFill(p) {
    var sx = clamp(Math.round(p.x), 0, W - 1), sy = clamp(Math.round(p.y), 0, H - 1);
    var od = origC.getContext('2d').getImageData(0, 0, W, H).data, mx = maskC.getContext('2d'), mi = mx.getImageData(0, 0, W, H), md = mi.data;
    var si = (sy * W + sx) * 4, r0 = od[si], g0 = od[si + 1], b0 = od[si + 2], tol = sens * 2, tol2 = tol * tol, keep = magicMode === 'keep';
    var vis = new Uint8Array(W * H), stack = new Int32Array(W * H), sp = 0, cnt = 0;
    stack[sp++] = sy * W + sx; vis[sy * W + sx] = 1;
    while (sp > 0) {
      var idx = stack[--sp], x = idx % W, y = (idx - x) / W, q = idx * 4;
      md[q + 3] = keep ? 255 : 0; cnt++;
      var nb = [x > 0 ? idx - 1 : -1, x < W - 1 ? idx + 1 : -1, y > 0 ? idx - W : -1, y < H - 1 ? idx + W : -1];
      for (var k = 0; k < 4; k++) {
        var ni = nb[k]; if (ni < 0 || vis[ni]) continue;
        var nq = ni * 4, dr = od[nq] - r0, dg = od[nq + 1] - g0, db = od[nq + 2] - b0;
        if (cdist(od[nq], od[nq + 1], od[nq + 2], r0, g0, b0) <= tol) { vis[ni] = 1; stack[sp++] = ni; }
      }
    }
    mx.putImageData(mi, 0, 0);
    recompose(); paintView();
    return cnt;
  }

  /* ---------- crop ---------- */
  function cropDim() {
    var t = crop ? Math.round(crop.w) + ' × ' + Math.round(crop.h) + ' px' : '';
    $('bgr-crop-dim').textContent = (cropLabel ? cropLabel + ' · ' : '') + t;
  }
  function placeCrop() {
    if (!crop || tool !== 'crop') { show(cropEl, false); return; }
    var k = view.clientWidth / W;
    cropEl.style.left = crop.x * k + 'px'; cropEl.style.top = crop.y * k + 'px';
    cropEl.style.width = crop.w * k + 'px'; cropEl.style.height = crop.h * k + 'px';
    show(cropEl, true);
  }
  function setCrop(c) { crop = c; $('bgr-crop-ok').disabled = !c || c.w < 8 || c.h < 8; placeCrop(); cropDim(); }
  function fitRatio(cx, cy, w, h) {
    var r = cropRatio;
    if (r > 0) { if (w / h > r) w = h * r; else h = w / r; }
    return { x: clamp(cx - w / 2, 0, W - w), y: clamp(cy - h / 2, 0, H - h), w: w, h: h };
  }
  function defaultCrop() { setCrop(fitRatio(W / 2, H / 2, W * 0.9, H * 0.9)); }
  function applyCrop() {
    if (!crop || crop.w < 8 || crop.h < 8) return;
    var rx = Math.round(crop.x), ry = Math.round(crop.y), rw = Math.max(1, Math.min(W - rx, Math.round(crop.w))), rh = Math.max(1, Math.min(H - ry, Math.round(crop.h)));
    pushUndo();
    var no = mk(rw, rh), nm = mk(rw, rh);
    no.getContext('2d').drawImage(origC, rx, ry, rw, rh, 0, 0, rw, rh);
    nm.getContext('2d').drawImage(maskC, rx, ry, rw, rh, 0, 0, rw, rh);
    origC = no; maskC = nm; cutC = mk(rw, rh); W = rw; H = rh;
    recompose(); crop = null; $('bgr-crop-ok').disabled = true;
    fitView(); updateInfo(); setTool('hand');
  }
  $('bgr-crop-ok').addEventListener('click', applyCrop);
  $('bgr-crop-cancel').addEventListener('click', function () { setCrop(null); setTool('hand'); });
  Array.prototype.forEach.call(document.querySelectorAll('.bgr-chip[data-r]'), function (b) {
    b.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.bgr-chip[data-r]'), function (o) { o.classList.toggle('on', o === b); });
      cropRatio = parseFloat(b.getAttribute('data-r')) || 0;
      cropLabel = b.getAttribute('data-mm') ? b.textContent : '';
      if (!crop) defaultCrop();
      else if (cropRatio > 0) setCrop(fitRatio(crop.x + crop.w / 2, crop.y + crop.h / 2, crop.w, crop.h));
      else cropDim();
    });
  });
  function resizeCrop(h, p) {
    var x0 = crop.x, y0 = crop.y, x1 = x0 + crop.w, y1 = y0 + crop.h, r = cropRatio, MIN = Math.max(16, Math.min(W, H) * 0.03);
    var px = clamp(p.x, 0, W), py = clamp(p.y, 0, H);
    if (h.indexOf('w') >= 0) x0 = Math.min(px, x1 - MIN);
    if (h.indexOf('e') >= 0) x1 = Math.max(px, x0 + MIN);
    if (h.indexOf('n') >= 0) y0 = Math.min(py, y1 - MIN);
    if (h.indexOf('s') >= 0) y1 = Math.max(py, y0 + MIN);
    if (r > 0) {
      var vert = (h === 'n' || h === 's');
      if (vert) { var nw = (y1 - y0) * r, cx = (x0 + x1) / 2; x0 = cx - nw / 2; x1 = cx + nw / 2; }
      else {
        var nh = (x1 - x0) / r;
        if (h.indexOf('n') >= 0) y0 = y1 - nh; else if (h.indexOf('s') >= 0) y1 = y0 + nh; else { var cy = (y0 + y1) / 2; y0 = cy - nh / 2; y1 = cy + nh / 2; }
      }
      if (x0 < 0 || y0 < 0 || x1 > W || y1 > H) return;
    }
    setCrop({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  function grabCrop(e, h) {
    e.preventDefault(); e.stopPropagation();
    try { view.setPointerCapture(e.pointerId); } catch (x) {}
    var p = toImg(e);
    cropMode = h ? { h: h } : { mv: true, ox: p.x - crop.x, oy: p.y - crop.y };
  }
  Array.prototype.forEach.call(cropEl.querySelectorAll('.bgr-h'), function (el) {
    el.addEventListener('pointerdown', function (e) { grabCrop(e, el.getAttribute('data-h')); });
  });
  cropEl.addEventListener('pointerdown', function (e) { if (crop) grabCrop(e, null); });

  /* ---------- compare slider ---------- */
  var cmpC = $('bgr-cmp-c'), cmpBox = $('bgr-cmp'), cmpH = $('bgr-cmp-h');
  function drawCmp() {
    cmpC.width = view.width; cmpC.height = view.height;
    var x = cmpC.getContext('2d'); x.clearRect(0, 0, cmpC.width, cmpC.height); x.drawImage(origC, 0, 0, cmpC.width, cmpC.height);
    cmpC.style.clipPath = 'inset(0 ' + ((1 - cmpPos) * 100) + '% 0 0)';
    cmpH.style.left = (cmpPos * 100) + '%';
  }
  function setCompare(on) {
    cmpOn = on && !!cutC; show(cmpBox, cmpOn); $('bgr-cmp-btn').classList.toggle('on', cmpOn);
    if (cmpOn) { drawCmp(); }
  }
  $('bgr-cmp-btn').addEventListener('click', function () { if (!cmpOn) setTool('hand'); setCompare(!cmpOn); });
  var cmpDrag = null;
  cmpH.addEventListener('pointerdown', function (e) { e.preventDefault(); cmpDrag = e.pointerId; try { cmpH.setPointerCapture(e.pointerId); } catch (x) {} });
  cmpH.addEventListener('pointermove', function (e) {
    if (cmpDrag !== e.pointerId) return;
    var r = cwrap.getBoundingClientRect(); cmpPos = clamp((e.clientX - r.left) / r.width, 0.02, 0.98); drawCmp();
  });
  cmpH.addEventListener('pointerup', function () { cmpDrag = null; });
  cmpH.addEventListener('pointercancel', function () { cmpDrag = null; });
  cmpH.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') { cmpPos = clamp(cmpPos - 0.03, 0.02, 0.98); drawCmp(); }
    if (e.key === 'ArrowRight') { cmpPos = clamp(cmpPos + 0.03, 0.02, 0.98); drawCmp(); }
  });

  /* ---------- pointer handling ---------- */
  var drawing = false, last = null, pans = null, pointers = {}, pinch = null, cropMode = null;
  function brushTool() { return tool === 'restore' || tool === 'erase' || tool === 'magic'; }
  function moveRing(e) {
    if (!brushTool()) { ring.style.display = 'none'; return; }
    var r = stage.getBoundingClientRect();
    ring.style.display = 'block';
    ring.style.width = ring.style.height = brushSize + 'px';
    ring.style.left = (e.clientX - r.left) + 'px'; ring.style.top = (e.clientY - r.top) + 'px';
  }
  function lensOn() { return brushTool() || tool === 'wand'; }

  view.addEventListener('pointerdown', function (e) {
    if (busy || !cutC) return;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY }; lastClient.x = e.clientX; lastClient.y = e.clientY;
    var ids = Object.keys(pointers);
    if (ids.length === 2 && tool === 'hand') {
      var a = pointers[ids[0]], b = pointers[ids[1]];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom }; pans = null; return;
    }
    e.preventDefault();
    try { view.setPointerCapture(e.pointerId); } catch (x) {}
    var p = toImg(e);
    if (tool === 'hand') {
      pans = { x: e.clientX, y: e.clientY, sl: scroll.scrollLeft, st: scroll.scrollTop };
      view.classList.add('grabbing');
    } else if (tool === 'restore' || tool === 'erase') {
      pushUndo(); drawing = true; last = p; dab(p, tool === 'restore'); paintView(); moveRing(e); updateLens(p);
    } else if (tool === 'magic') {
      pushUndo(); drawing = true; last = p; ref = sample(p); magicDab(p); paintView(); moveRing(e); updateLens(p);
    } else if (tool === 'wand') {
      pushUndo(); setProg(50, 'Selecting area...', ''); var self = e;
      setTimeout(function () { wandFill(p); show(prog, false); updateLens(p); }, 20);
    } else if (tool === 'crop') {
      cropMode = { mv: false, sx: clamp(p.x, 0, W), sy: clamp(p.y, 0, H) }; setCrop({ x: cropMode.sx, y: cropMode.sy, w: 0, h: 0 });
    }
  });
  view.addEventListener('pointermove', function (e) {
    if (pointers[e.pointerId]) { pointers[e.pointerId].x = e.clientX; pointers[e.pointerId].y = e.clientY; }
    lastClient.x = e.clientX; lastClient.y = e.clientY;
    if (pinch) {
      var ids = Object.keys(pointers);
      if (ids.length >= 2) { var a = pointers[ids[0]], b = pointers[ids[1]]; setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / (pinch.d || 1), (a.x + b.x) / 2, (a.y + b.y) / 2); }
      return;
    }
    var p = toImg(e);
    moveRing(e);
    if (lensOn() && cutC) updateLens(p);
    if (pans) { scroll.scrollLeft = pans.sl - (e.clientX - pans.x); scroll.scrollTop = pans.st - (e.clientY - pans.y); return; }
    if (drawing) {
      if (tool === 'magic') stroke(last, p, magicDab); else { var rs = tool === 'restore'; stroke(last, p, function (q) { dab(q, rs); }); }
      last = p; return;
    }
    if (cropMode) {
      var r = cropRatio;
      if (cropMode.h) resizeCrop(cropMode.h, p);
      else if (cropMode.mv) setCrop({ x: clamp(p.x - cropMode.ox, 0, W - crop.w), y: clamp(p.y - cropMode.oy, 0, H - crop.h), w: crop.w, h: crop.h });
      else {
        var ex = clamp(p.x, 0, W), ey = clamp(p.y, 0, H), w = Math.abs(ex - cropMode.sx), h = Math.abs(ey - cropMode.sy);
        if (r > 0) { h = w / r; if (cropMode.sy + (ey < cropMode.sy ? -h : h) < 0 || cropMode.sy + h > H) { h = ey < cropMode.sy ? cropMode.sy : H - cropMode.sy; w = h * r; } }
        setCrop({ x: ex < cropMode.sx ? cropMode.sx - w : cropMode.sx, y: ey < cropMode.sy ? cropMode.sy - h : cropMode.sy, w: w, h: h });
      }
    }
  });
  function endPtr(e) {
    delete pointers[e.pointerId];
    if (Object.keys(pointers).length < 2) pinch = null;
    if (cropMode && crop && (crop.w < 8 || crop.h < 8)) defaultCrop();
    drawing = false; last = null; pans = null; cropMode = null; view.classList.remove('grabbing');
  }
  view.addEventListener('pointerup', endPtr);
  view.addEventListener('pointercancel', endPtr);
  view.addEventListener('pointerleave', function (e) { if (!drawing) { ring.style.display = 'none'; show(lens, false); } });
  view.addEventListener('pointerenter', function () { if (lensOn()) show(lens, true); });

  function setTool(t) {
    var prevReq = reqTool; reqTool = t;
    var nt = (t === 'bg' || t === 'edge') ? 'hand' : t;
    if (prevReq !== t) { if (t === 'edge' && cutC) edgeEnter(); else if (edgeBase) { clearTimeout(edgeT); edgeApply(); edgeBase = null; } }
    if (tool === 'crop' && nt !== 'crop') setCrop(null);
    tool = nt;
    if (t !== 'hand' && cmpOn) setCompare(false);
    Array.prototype.forEach.call(document.querySelectorAll('.bgr-d[data-tool]'), function (b) { b.classList.toggle('on', b.getAttribute('data-tool') === t); });
    view.classList.toggle('t-hand', tool === 'hand'); view.classList.toggle('t-brush', brushTool());
    view.classList.toggle('t-wand', tool === 'wand'); view.classList.toggle('t-crop', tool === 'crop');
    var pb = $('bgr-p-brush'), isB = brushTool() || tool === 'wand';
    show(pb, isB); show($('bgr-p-bg'), t === 'bg'); show($('bgr-p-edge'), t === 'edge'); show($('bgr-crop-wrap'), tool === 'crop');
    show($('bgr-size').parentNode, brushTool());
    show($('bgr-soft-wrap'), tool === 'restore' || tool === 'erase');
    show($('bgr-sens-wrap'), tool === 'magic' || tool === 'wand');
    show($('bgr-mode-wrap'), tool === 'magic' || tool === 'wand');
    if (!brushTool()) ring.style.display = 'none';
    if (!lensOn()) show(lens, false);
    if (tool === 'crop' && !crop && cutC) defaultCrop();
    placeCrop();
  }
  Array.prototype.forEach.call(document.querySelectorAll('.bgr-d[data-tool]'), function (b) {
    b.addEventListener('click', function () { setTool(b.getAttribute('data-tool')); });
  });
  $('bgr-size').addEventListener('input', function () { brushSize = +this.value; $('bgr-size-v').textContent = this.value; });
  $('bgr-soft').addEventListener('input', function () { soft = +this.value; $('bgr-soft-v').textContent = this.value; });
  $('bgr-sens').addEventListener('input', function () { sens = +this.value; $('bgr-sens-v').textContent = this.value; });
  function showTools(on) { show(tools, on); show($('bgr-dock-area'), on); }
  function setMode(m) { magicMode = m; $('bgr-m-remove').classList.toggle('on', m === 'remove'); $('bgr-m-keep').classList.toggle('on', m === 'keep'); }
  $('bgr-m-remove').addEventListener('click', function () { setMode('remove'); });
  $('bgr-m-keep').addEventListener('click', function () { setMode('keep'); });

  /* ---------- backgrounds / original ---------- */
  function setBg(v, btn) {
    bg = v;
    Array.prototype.forEach.call(document.querySelectorAll('.bgr-sw'), function (b) { b.classList.toggle('on', b === btn); });
    if (typeof cmpOn !== 'undefined' && cmpOn) drawCmp();
    cwrap.classList.toggle('checker', v === 'transparent');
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
    }, type, 0.97);
  }
  $('bgr-dl-png').addEventListener('click', function () { save('image/png', 'png'); });
  $('bgr-dl-jpg').addEventListener('click', function () { save('image/jpeg', 'jpg'); });
  $('bgr-new').addEventListener('click', function () {
    show(work, false); show(dz, true); show(errBox, false); fileInput.value = '';
    setCompare(false); origC = cutC = maskC = null; undo = []; redo = []; crop = null; setTool('hand'); show(lens, false); showTools(false);
    var nt = document.querySelector('.bgr-notice'); if (nt) nt.style.display = '';
  });

  /* ---------- main flow ---------- */
  function handle(file) {
    if (busy || !file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { show(dz, true); showError('Please choose a JPG, PNG or WebP image.'); return; }
    if (file.size > 40 * 1048576) { showError('This image is larger than 40 MB. Please use a smaller one.'); return; }
    busy = true; show(errBox, false); show(dz, false); show(work, true); showTools(false);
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
      fitBase(); zoom = 1; layout(); vctx.drawImage(origC, 0, 0, view.width, view.height);
      return getSession();
    }).then(function () {
      setProg(88, 'Removing background...', 'This takes a few seconds. Everything stays on your device.');
      return tick().then(function () { return runModel(origC); });
    }).then(function (mc) {
      var x = maskC.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.clearRect(0, 0, W, H); x.drawImage(mc, 0, 0, W, H);
      setProg(95, 'Polishing edges in HD...', '');
      return tick().then(function () { refineMask(); });
    }).then(function () {
      recompose(); undo = []; redo = []; updHist();
      setBg('transparent', document.querySelector('.bgr-sw[data-bg="transparent"]'));
      setTool('hand'); show(prog, false); showTools(true); fitView(); updateInfo();
      var nt = document.querySelector('.bgr-notice'); if (nt) nt.style.display = 'none';
    }).catch(function (e) {
      console.error(e);
      var m = (e && e.message) || String(e);
      if (/memory|alloc|RangeError/i.test(m)) m = 'Your device ran out of memory. Close other tabs or try a smaller image.';
      else m = 'Something went wrong: ' + m;
      showError(m);
      showTools(false); show(work, false);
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
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (cutC && !busy) { var z = zoom; fitBase(); zoom = z; layout(); } }, 150); });
})();

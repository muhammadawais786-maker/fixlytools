// Fixlytools - Image to Text (OCR). Tesseract.js runs fully in the browser; nothing is uploaded.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var DIR = '/assets/vendor/tesseract/';
  var dz = $('dropzone'), fileInput = $('file-input'), work = $('work'), errBox = $('ocr-err');
  var prev = $('ocr-prev'), out = $('ocr-out'), prog = $('ocr-prog'), bar = $('ocr-bar'), ptext = $('ocr-ptext'), meta = $('ocr-meta');
  var box = $('ocr-selbox'), layer = $('ocr-lines'), rub = $('ocr-rubber'), selInfo = $('ocr-sel-info');
  var h1 = $('ocr-h1'), h2 = $('ocr-h2'), fbar = $('ocr-fbar');
  var worker = null, workerP = null, busy = false, fileName = 'text', curUrl = null, curPsm = '';
  var words = [], selA = -1, selB = -1, fullText = '', cw = 1, ch = 1;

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
  function logger(m) {
    if (!m || typeof m.progress !== 'number') return;
    var s = m.status || '';
    if (/core/.test(s)) setProg(5 + m.progress * 15, 'Loading OCR engine...');
    else if (/language/.test(s)) setProg(20 + m.progress * 20, 'Loading English language data...');
    else if (/initializ/.test(s)) setProg(40 + m.progress * 10, 'Starting...');
    else if (/recogniz/.test(s)) setProg(55 + m.progress * 45, 'Reading text... ' + Math.round(m.progress * 100) + '%');
  }
  function getWorker() {
    if (worker) return Promise.resolve(worker);
    if (workerP) return workerP;
    setProg(3, 'Loading OCR engine... (first time only)');
    workerP = (window.Tesseract ? Promise.resolve() : loadScript(DIR + 'tesseract.min.js')).then(function () {
      return Tesseract.createWorker('eng', 1, { workerPath: DIR + 'worker.min.js', corePath: DIR, langPath: DIR + 'lang', workerBlobURL: false, gzip: true, logger: logger });
    }).then(function (w) { worker = w; return w; });
    workerP.catch(function () { workerP = null; });
    return workerP;
  }
  function setPsm(w, psm) {
    if (psm === curPsm) return Promise.resolve();
    return w.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' }).then(function () { curPsm = psm; });
  }

  /* ---- image clean-up: bigger, flat lighting, high contrast, table lines removed ---- */
  function prepare(bmp, invert) {
    var mx = Math.max(bmp.width, bmp.height), scale = mx > 3600 ? 3600 / mx : Math.max(1, Math.min(3, 2600 / mx));
    var w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);      // transparent PNGs become white
    x.drawImage(bmp, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h), p = d.data, n = w * h, g = new Uint8Array(n), i, xx, yy, v;
    var dk = 0;
    for (i = 0; i < n; i++) { g[i] = (p[i * 4] * 299 + p[i * 4 + 1] * 587 + p[i * 4 + 2] * 114) / 1000; if (g[i] < 110) dk++; }
    var dark = dk / n;
    if (invert) for (i = 0; i < n; i++) g[i] = 255 - g[i];
    // even out shadows: divide by a smooth estimate of the paper brightness
    if (!invert && dark < 0.2) {
    var bs = Math.max(8, Math.round(Math.max(w, h) / 60)), sw = Math.ceil(w / bs), sh = Math.ceil(h / bs);
    var sm = new Float32Array(sw * sh), cnt = new Float32Array(sw * sh), k;
    for (yy = 0; yy < h; yy++) for (xx = 0; xx < w; xx++) { k = ((yy / bs) | 0) * sw + ((xx / bs) | 0); sm[k] += g[yy * w + xx]; cnt[k]++; }
    for (i = 0; i < sm.length; i++) sm[i] /= cnt[i];
    var sm2 = new Float32Array(sm.length), by, bx, dy, dx, m, q;
    for (by = 0; by < sh; by++) for (bx = 0; bx < sw; bx++) {
      m = 0;
      for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++) { var ay = by + dy, ax = bx + dx; if (ay < 0 || ax < 0 || ay >= sh || ax >= sw) continue; q = sm[ay * sw + ax]; if (q > m) m = q; }
      sm2[by * sw + bx] = m;
    }
    for (yy = 0; yy < h; yy++) {
      var fy = Math.min(sh - 1, yy / bs), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
      for (xx = 0; xx < w; xx++) {
        var fx = Math.min(sw - 1, xx / bs), x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
        var bg = (sm2[y0 * sw + x0] * (1 - tx) + sm2[y0 * sw + x1] * tx) * (1 - ty) + (sm2[y1 * sw + x0] * (1 - tx) + sm2[y1 * sw + x1] * tx) * ty;
        v = g[yy * w + xx] / Math.max(30, bg) * 255; g[yy * w + xx] = v > 255 ? 255 : v;
      }
    }
    }
    var hist = new Array(256).fill(0); for (i = 0; i < n; i++) hist[g[i] | 0]++;
    var s = 0, lo = 0, hi = 255;
    for (v = 0; v < 256; v++) { s += hist[v]; if (s > n * 0.005) { lo = v; break; } }
    s = 0; for (v = 255; v >= 0; v--) { s += hist[v]; if (s > n * 0.2) { hi = v; break; } }
    hi = Math.max(hi, lo + 40);
    for (i = 0; i < n; i++) { q = (g[i] - lo) * 255 / (hi - lo); g[i] = q < 0 ? 0 : (q > 255 ? 255 : q); }
    // Otsu threshold, used only to find long table lines
    var h2 = new Array(256).fill(0); for (i = 0; i < n; i++) h2[g[i]]++;
    var sumAll = 0; for (v = 0; v < 256; v++) sumAll += v * h2[v];
    var wB = 0, sB = 0, best = 0, thr = 128;
    for (v = 0; v < 256; v++) {
      wB += h2[v]; if (!wB) continue; var wF = n - wB; if (!wF) break;
      sB += v * h2[v]; var mB = sB / wB, mF = (sumAll - sB) / wF, bv = wB * wF * (mB - mF) * (mB - mF);
      if (bv > best) { best = bv; thr = v; }
    }
    // a table line is thin: light pixels lie just above and below it (big letters are not lines)
    var kk = Math.max(4, Math.round(w * 0.007));
    function thinH(y, a, b) {
      if (y - kk < 0 || y + kk >= h) return true;
      var tot = 0, ok = 0, q;
      for (q = a; q < b; q += 3) { tot++; if (g[(y - kk) * w + q] >= thr && g[(y + kk) * w + q] >= thr) ok++; }
      return ok >= tot * 0.8;
    }
    function thinV(x, a, b) {
      if (x - kk < 0 || x + kk >= w) return true;
      var tot = 0, ok = 0, q;
      for (q = a; q < b; q += 3) { tot++; if (g[q * w + x - kk] >= thr && g[q * w + x + kk] >= thr) ok++; }
      return ok >= tot * 0.8;
    }
    var mark = new Uint8Array(n), minH = Math.round(w * 0.05), minV = Math.round(h * 0.05), run, t, lineCount = 0;
    for (yy = 0; yy < h; yy++) { run = 0; for (xx = 0; xx <= w; xx++) { if (xx < w && g[yy * w + xx] < thr) run++; else { if (run >= minH && thinH(yy, xx - run, xx)) for (t = xx - run; t < xx; t++) mark[yy * w + t] = 1; run = 0; } } }
    for (xx = 0; xx < w; xx++) { run = 0; for (yy = 0; yy <= h; yy++) { if (yy < h && g[yy * w + xx] < thr) run++; else { if (run >= minV && thinV(xx, yy - run, yy)) for (t = yy - run; t < yy; t++) mark[t * w + xx] = 1; run = 0; } } }
    for (i = 0; i < n; i++) if (mark[i]) lineCount++;
    var hasLines = lineCount > n * 0.002;
    if (hasLines) {
      var m2 = new Uint8Array(n), ii;
      for (yy = 1; yy < h - 1; yy++) for (xx = 1; xx < w - 1; xx++) { ii = yy * w + xx; if (mark[ii] || mark[ii - 1] || mark[ii + 1] || mark[ii - w] || mark[ii + w]) m2[ii] = 1; }
      for (i = 0; i < n; i++) if (m2[i]) g[i] = 255;
    }
    for (i = 0; i < n; i++) { p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = g[i]; p[i * 4 + 3] = 255; }
    x.putImageData(d, 0, 0);
    return { canvas: c, hasLines: hasLines, dark: dark };
  }

  function handle(file) {
    if (busy || !file) return;
    if (!/^image\/(jpeg|png|webp|bmp|gif)$/.test(file.type)) { showError('Please choose a JPG, PNG or WebP image.'); return; }
    if (file.size > 30 * 1048576) { showError('This image is larger than 30 MB. Please use a smaller one.'); return; }
    busy = true; show(errBox, false); show(dz, false); show(work, true); out.value = ''; meta.textContent = ''; setBtns(false);
    resetSel(true); setZoom(1);
    fileName = (file.name || 'text').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'text';
    if (curUrl) URL.revokeObjectURL(curUrl);
    curUrl = URL.createObjectURL(file); prev.src = curUrl;
    setProg(1, 'Reading image...');
    var bmp, pr;
    (window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); }) : Promise.reject(new Error('Your browser is too old for this tool.')))
      .then(function (b) { bmp = b; return getWorker(); })
      .then(function (w) {
        setProg(50, 'Cleaning the picture...');
        return new Promise(function (r) { setTimeout(r, 30); }).then(function () {
          pr = prepare(bmp, false); cw = pr.canvas.width; ch = pr.canvas.height;
          return setPsm(w, pr.hasLines ? '6' : '3');
        }).then(function () {
          var SF = 0.3, list = [], conf = 0;
          function shrink(cv) { var c2 = document.createElement('canvas'); c2.width = Math.max(1, Math.round(cv.width * SF)); c2.height = Math.max(1, Math.round(cv.height * SF)); var g2 = c2.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(cv, 0, 0, c2.width, c2.height); return c2; }
          function run(cv, f) { return setPsm(w, f < 1 ? '11' : (pr.hasLines ? '6' : '3')).then(function () { return w.recognize(cv); }).then(function (r) { conf = Math.max(conf, r.data.confidence); list = mergeLists(list, extract(r.data, f)); }); }
          var dark = pr.dark >= 0.2, pr2 = null;
          return run(pr.canvas, 1).then(function () {
            setProg(65, 'Reading large letters...');
            return run(shrink(pr.canvas), SF);
          }).then(function () {
            if (!dark) return;
            // lots of dark areas: also read light text on dark backgrounds
            setProg(75, 'Reading light text on dark areas...');
            pr2 = prepare(bmp, true);
            return run(pr2.canvas, 1).then(function () { return run(shrink(pr2.canvas), SF); });
          }).then(function () { return { list: list, conf: conf, two: true }; });
        });
      })
      .then(function (r) {
        if (r.two) regroup(r.list);
        var t = buildWords(r.list);
        out.value = t; fullText = t;
        var wc = t ? t.split(/\s+/).length : 0;
        meta.textContent = t ? wc + ' words · ' + t.length + ' characters' : '';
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

  /* ---------- word selection (like Google Lens) ---------- */
  function extract(data, f) {
    f = f || 1;
    var res = [], line = 0, para = 0;
    function add(wd, ln, pa) {
      var t = (wd.text || '').trim(), bb = wd.bbox;
      if (!t || !bb) return;
      if (!/[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF&+%$@#\u20AC\u00A3]/.test(t)) return;   // only marks: not text
      var bb = { x0: bb.x0 / f, y0: bb.y0 / f, x1: bb.x1 / f, y1: bb.y1 / f };
      var c = wd.confidence, bw = bb.x1 - bb.x0, bh = bb.y1 - bb.y0;
      if (f < 1 && bh < 70) return;   // small-scale pass is only for very large letters
      if (c < (t.length < 3 ? 60 : 40)) return;
      if (bw <= 0 || bh <= 0 || bw * bh > cw * ch * 0.25 || bh > bw * 4 + 12 * t.length) return;
      res.push({ text: t, conf: c, x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1, line: ln, para: pa });
    }
    var blocks = data.blocks || [];
    if (blocks.length) blocks.forEach(function (b) { (b.paragraphs || []).forEach(function (pp) { para++; (pp.lines || []).forEach(function (ln) { line++; (ln.words || []).forEach(function (wd) { add(wd, line, para); }); }); }); });
    else (data.words || []).forEach(function (wd) { add(wd, 1, 1); });
    return res;
  }
  function overlap(a, b) {
    var w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    if (w <= 0 || h <= 0) return 0;
    return w * h / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
  }
  function mergeLists(a, b) {
    var all = a.concat(b).sort(function (p, q) { return q.conf - p.conf; }), keep = [];
    all.forEach(function (w) { for (var i = 0; i < keep.length; i++) if (overlap(w, keep[i]) > 0.35) return; keep.push(w); });
    return keep;
  }
  function regroup(list) {
    // rebuild lines and paragraphs from positions (two reading passes were mixed)
    var hs = list.map(function (w) { return w.y1 - w.y0; }).sort(function (a, b) { return a - b; }), mh = hs[Math.floor(hs.length / 2)] || 10;
    list.sort(function (a, b) { return (a.y0 + a.y1) - (b.y0 + b.y1); });
    var line = 0, para = 0, cur = null, prevY = null, lines = [];
    list.forEach(function (w) {
      var yc = (w.y0 + w.y1) / 2;
      if (!cur || Math.abs(yc - cur.y) > mh * 0.6) { cur = { y: yc, w: [] }; lines.push(cur); }
      cur.w.push(w); cur.y = (cur.y * (cur.w.length - 1) + yc) / cur.w.length;
    });
    list.length = 0;
    var pit = lines.slice(1).map(function (l, i) { return l.y - lines[i].y; }).sort(function (a, b) { return a - b; }), mp = pit.length ? pit[Math.floor(pit.length / 2)] : mh * 1.5;
    lines.forEach(function (l, i) {
      line++; if (i === 0 || l.y - lines[i - 1].y > Math.max(mp * 1.7, mh * 2.4)) para++;
      l.w.sort(function (a, b) { return a.x0 - b.x0; }).forEach(function (w) { w.line = line; w.para = para; list.push(w); });
    });
  }
  function buildWords(list) {
    words = []; layer.innerHTML = ''; selA = selB = -1;
    list.forEach(function (w) {
      var it = { text: w.text, line: w.line, para: w.para, x0: w.x0 / cw, y0: w.y0 / ch, x1: w.x1 / cw, y1: w.y1 / ch, i: words.length };
      var d = document.createElement('div'); d.className = 'ocr-line';
      d.style.left = it.x0 * 100 + '%'; d.style.top = it.y0 * 100 + '%';
      d.style.width = (it.x1 - it.x0) * 100 + '%'; d.style.height = (it.y1 - it.y0) * 100 + '%';
      layer.appendChild(d); it.el = d; words.push(it);
    });
    show($('ocr-selbar'), words.length > 0);
    var t = rangeAll(); renderSel(); return t;
  }
  function rangeAll() {
    var s = [], last = null;
    words.forEach(function (w) { if (last) s.push(last.para !== w.para ? '\n\n' : (last.line !== w.line ? '\n' : ' ')); s.push(w.text); last = w; });
    return s.join('');
  }
  function rangeText(a, b) {
    var s = [], last = null;
    for (var i = a; i <= b; i++) {
      var w = words[i]; if (!w.on) continue;
      if (last) s.push(last.para !== w.para ? '\n\n' : (last.line !== w.line ? '\n' : ' '));
      s.push(w.text); last = w;
    }
    return s.join('');
  }
  function resetSel(clearDom) {
    selA = selB = -1; if (clearDom) { words = []; layer.innerHTML = ''; show($('ocr-selbar'), false); }
    show(h1, false); show(h2, false); show(fbar, false); selInfo.textContent = '';
  }
  function renderSel() {
    var n = 0, a = Math.min(selA, selB), b = Math.max(selA, selB), has = selA >= 0 && selB >= 0;
    words.forEach(function (w, i) { w.on = has ? (w.area ? w.area : (i >= a && i <= b)) : !!w.area; if (w.on) n++; w.el.classList.toggle('on', w.on); });
    var any = n > 0;
    var chip = $('ocr-seltext');
    if (any) { out.value = selText(); selInfo.textContent = n + ' of ' + words.length + ' words selected'; chip.textContent = out.value; show(chip, true); }
    else { out.value = fullText; selInfo.textContent = ''; show(chip, false); }
    setBtns(!!out.value);
    positionUi(any);
  }
  function selText() {
    var first = -1, last = -1;
    words.forEach(function (w, i) { if (w.on) { if (first < 0) first = i; last = i; } });
    return first < 0 ? '' : rangeText(first, last);
  }
  function positionUi(any) {
    if (!any) { show(h1, false); show(h2, false); show(fbar, false); return; }
    var first = -1, last = -1;
    words.forEach(function (w, i) { if (w.on) { if (first < 0) first = i; last = i; } });
    var f = words[first], l = words[last];
    h1.style.left = f.x0 * 100 + '%'; h1.style.top = f.y1 * 100 + '%';
    h2.style.left = l.x1 * 100 + '%'; h2.style.top = l.y1 * 100 + '%';
    show(h1, true); show(h2, true);
    // floating bar above the selection (below it if there is no room)
    var minY = 1, maxY = 0, midX = 0, cnt = 0;
    words.forEach(function (w) { if (w.on) { minY = Math.min(minY, w.y0); maxY = Math.max(maxY, w.y1); midX += (w.x0 + w.x1) / 2; cnt++; } });
    var bh = box.clientHeight || 1, barH = 44, top = minY * bh - barH - 10;
    if (top < 4) top = maxY * bh + 22;
    var bw = box.clientWidth, cx = Math.min(bw - 100, Math.max(100, (midX / cnt) * bw));
    fbar.style.left = cx + 'px'; fbar.style.top = top + 'px'; show(fbar, true);
  }
  function pct(e) {
    var r = layer.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, w: r.width, h: r.height };
  }
  function nearest(p, maxPx) {
    var best = -1, bd = 1e9;
    for (var i = 0; i < words.length; i++) {
      var w = words[i], dx = Math.max(w.x0 - p.x, 0, p.x - w.x1) * p.w, dy = Math.max(w.y0 - p.y, 0, p.y - w.y1) * p.h, d = Math.sqrt(dx * dx + dy * dy);
      if (d < bd) { bd = d; best = i; }
    }
    return bd <= maxPx ? best : -1;
  }
  var drag = null;
  layer.addEventListener('pointerdown', function (e) {
    if (!words.length) return;
    e.preventDefault(); try { layer.setPointerCapture(e.pointerId); } catch (x) {}
    var p = pct(e), idx = nearest(p, 22);
    words.forEach(function (w) { w.area = false; });
    drag = { id: e.pointerId, s: p, cx: e.clientX, cy: e.clientY, moved: false, anchor: idx };
    if (idx >= 0) { selA = selB = idx; renderSel(); }
  });
  layer.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientX - drag.cx) + Math.abs(e.clientY - drag.cy) > 5) drag.moved = true;
    if (!drag.moved) return;
    var p = pct(e);
    if (drag.anchor >= 0) {
      var idx = nearest(p, 400); if (idx >= 0) { selA = drag.anchor; selB = idx; renderSel(); }
    } else {
      var x0 = Math.min(drag.s.x, p.x), y0 = Math.min(drag.s.y, p.y), x1 = Math.max(drag.s.x, p.x), y1 = Math.max(drag.s.y, p.y);
      rub.style.display = 'block'; rub.style.left = x0 * 100 + '%'; rub.style.top = y0 * 100 + '%'; rub.style.width = (x1 - x0) * 100 + '%'; rub.style.height = (y1 - y0) * 100 + '%';
      selA = selB = -1;
      words.forEach(function (w) { w.area = w.x0 < x1 && w.x1 > x0 && w.y0 < y1 && w.y1 > y0; });
      renderSel();
    }
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null; rub.style.display = 'none';
    if (!d.moved && d.anchor < 0) { selA = selB = -1; words.forEach(function (w) { w.area = false; }); renderSel(); }
  }
  layer.addEventListener('pointerup', endDrag);
  layer.addEventListener('pointercancel', function () { drag = null; rub.style.display = 'none'; });
  function bindHandle(hd, which) {
    var id = null;
    hd.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); id = e.pointerId; try { hd.setPointerCapture(id); } catch (x) {} });
    hd.addEventListener('pointermove', function (e) {
      if (id !== e.pointerId) return;
      var idx = nearest(pct(e), 400); if (idx < 0) return;
      var first = -1, last = -1;
      words.forEach(function (w, i) { if (w.on) { if (first < 0) first = i; last = i; } });
      if (words.some(function (w) { return w.area; })) { words.forEach(function (w) { w.area = false; }); }
      if (which === 1) { selA = idx; selB = last; } else { selA = first; selB = idx; }
      renderSel();
    });
    var up = function () { id = null; if (selA > selB) { var t = selA; selA = selB; selB = t; renderSel(); } };
    hd.addEventListener('pointerup', up); hd.addEventListener('pointercancel', up);
  }
  bindHandle(h1, 1); bindHandle(h2, 2);
  $('ocr-all').addEventListener('click', function () { if (!words.length) return; words.forEach(function (w) { w.area = false; }); selA = 0; selB = words.length - 1; renderSel(); });
  $('ocr-clear').addEventListener('click', function () { selA = selB = -1; words.forEach(function (w) { w.area = false; }); renderSel(); });
  function flash(btn, txt) { var o = btn.textContent; btn.textContent = txt; setTimeout(function () { btn.textContent = o; }, 1300); }
  function copyText(t, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { out.select(); document.execCommand('copy'); done(); });
    else { out.select(); document.execCommand('copy'); done(); }
  }
  $('ocr-fb-copy').addEventListener('click', function () { var b = this; copyText(selText(), function () { flash(b, 'Copied'); }); });
  $('ocr-fb-tr').addEventListener('click', function () { window.open('https://translate.google.com/?sl=auto&op=translate&text=' + encodeURIComponent(selText()), '_blank', 'noopener'); });
  $('ocr-fb-se').addEventListener('click', function () { window.open('https://www.google.com/search?q=' + encodeURIComponent(selText()), '_blank', 'noopener'); });
  fbar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });

  var zoomL = 1;
  function setZoom(z) {
    zoomL = Math.max(1, Math.min(4, z));
    box.classList.toggle('zoomed', zoomL > 1); box.style.width = zoomL > 1 ? (zoomL * 100) + '%' : '';
    renderSel();
  }
  $('ocr-zin').addEventListener('click', function () { setZoom(zoomL + 0.5); });
  $('ocr-zout').addEventListener('click', function () { setZoom(zoomL - 0.5); });
  function setBtns(on) { ['ocr-copy', 'ocr-txt'].forEach(function (id) { $(id).disabled = !on; }); tblBtns(on); show($('ocr-tbl'), false); $('ocr-tbl-info').textContent = ''; }
  $('ocr-copy').addEventListener('click', function () {
    var b = this, o = b.innerHTML;
    copyText(out.value, function () { b.innerHTML = '<i class="fa-solid fa-check"></i> Copied'; setTimeout(function () { b.innerHTML = o; }, 1500); });
  });
  $('ocr-txt').addEventListener('click', function () {
    var u = URL.createObjectURL(new Blob([out.value], { type: 'text/plain;charset=utf-8' })), a = document.createElement('a');
    a.href = u; a.download = fileName + '.txt'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 3000);
  });

  /* ---------- table / Excel export ---------- */
  function tableRows() {
    var any = words.some(function (w) { return w.on; });
    var ws = words.filter(function (w) { return !any || w.on; });
    if (!ws.length) return [];
    var hs = ws.map(function (w) { return (w.y1 - w.y0) * ch; }).sort(function (a, b) { return a - b; });
    var mh = hs[Math.floor(hs.length / 2)] || 10;
    ws = ws.slice().sort(function (a, b) { return (a.y0 + a.y1) - (b.y0 + b.y1); });
    var rows = [], cur = null;
    ws.forEach(function (w) {
      var yc = (w.y0 + w.y1) / 2 * ch;
      if (!cur || Math.abs(yc - cur.y) > mh * 0.6) { cur = { y: yc, n: 0, w: [] }; rows.push(cur); }
      cur.w.push(w); cur.y = (cur.y * cur.n + yc) / (cur.n + 1); cur.n++;
    });
    // columns: vertical white-space channels shared by all rows
    var iv = ws.map(function (w) { return [w.x0 * cw, w.x1 * cw]; }).sort(function (a, b) { return a[0] - b[0]; });
    var cols = [];
    iv.forEach(function (v) {
      var l = cols[cols.length - 1];
      if (l && v[0] - l[1] < mh * 0.4) l[1] = Math.max(l[1], v[1]); else cols.push([v[0], v[1]]);
    });
    var out = rows.map(function (r) {
      var row = cols.map(function () { return ''; });
      r.w.sort(function (a, b) { return a.x0 - b.x0; });
      r.w.forEach(function (w) {
        var m = (w.x0 + w.x1) / 2 * cw, k = 0;
        for (var i = 0; i < cols.length; i++) if (m >= cols[i][0] && m <= cols[i][1]) { k = i; break; }
        row[k] = row[k] ? row[k] + ' ' + w.text : w.text;
      });
      return row;
    });
    var keep = cols.map(function (c, i) { return out.some(function (r) { return r[i] !== ''; }); });
    return out.map(function (r) { return r.filter(function (c, i) { return keep[i]; }); });
  }
  function isNum(v) { return /^-?(0|[1-9]\d{0,2}(,\d{3})+|[1-9]\d*)(\.\d+)?$|^-?0?\.\d+$/.test(v); }
  function toTSV(rows) { return rows.map(function (r) { return r.map(function (c) { return c.replace(/[\t\r\n]+/g, ' '); }).join('\t'); }).join('\n'); }
  function toCSV(rows) { return '\ufeff' + rows.map(function (r) { return r.map(function (c) { return /[",\n\r]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\r\n'); }
  var crcT = null;
  function crc32(u8) {
    if (!crcT) { crcT = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } }
    var x = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) x = crcT[(x ^ u8[i]) & 255] ^ (x >>> 8); return (x ^ 0xFFFFFFFF) >>> 0;
  }
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function xesc(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function makeXlsx(rows) {
    var enc = new TextEncoder();
    var sd = rows.map(function (r, ri) {
      return '<row r="' + (ri + 1) + '">' + r.map(function (c, ci) {
        if (c === '') return '';
        var ref = colName(ci) + (ri + 1);
        return isNum(c) ? '<c r="' + ref + '"><v>' + c.replace(/,/g, '') + '</v></c>' : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(c) + '</t></is></c>';
      }).join('') + '</row>';
    }).join('');
    var files = [
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Table" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
      ['xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + sd + '</sheetData></worksheet>']
    ];
    var parts = [], central = [], off = 0;
    function u16(n) { return [n & 255, (n >> 8) & 255]; }
    function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
    files.forEach(function (f) {
      var nm = enc.encode(f[0]), d = enc.encode(f[1]), crc = crc32(d);
      var lh = new Uint8Array([0x50, 0x4b, 3, 4].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(d.length), u32(d.length), u16(nm.length), u16(0)));
      parts.push(lh, nm, d);
      central.push(new Uint8Array([0x50, 0x4b, 1, 2].concat(u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(d.length), u32(d.length), u16(nm.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), nm);
      off += lh.length + nm.length + d.length;
    });
    var csz = 0; central.forEach(function (c) { csz += c.length; });
    var end = new Uint8Array([0x50, 0x4b, 5, 6].concat(u16(0), u16(0), u16(files.length), u16(files.length), u32(csz), u32(off), u16(0)));
    return new Blob(parts.concat(central, [end]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  function dl(blob, name) { var u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 3000); }
  function tblBtns(on) { ['ocr-tbl-prev', 'ocr-tbl-copy', 'ocr-xlsx', 'ocr-csv'].forEach(function (id) { $(id).disabled = !on; }); }
  function showTable(rows) {
    var box = $('ocr-tbl'), t = document.createElement('table');
    rows.forEach(function (r) { var tr = t.insertRow(); r.forEach(function (c) { tr.insertCell().textContent = c; }); });
    box.innerHTML = ''; box.appendChild(t); show(box, true);
    $('ocr-tbl-info').textContent = '(' + rows.length + ' rows × ' + (rows[0] ? rows[0].length : 0) + ' columns)';
  }
  $('ocr-tbl-prev').addEventListener('click', function () { var r = tableRows(); if (r.length) showTable(r); });
  $('ocr-tbl-copy').addEventListener('click', function () { var b = this, r = tableRows(); if (r.length) copyText(toTSV(r), function () { flash(b, 'Copied'); }); });
  $('ocr-csv').addEventListener('click', function () { var r = tableRows(); if (r.length) dl(new Blob([toCSV(r)], { type: 'text/csv;charset=utf-8' }), fileName + '.csv'); });
  $('ocr-xlsx').addEventListener('click', function () { var r = tableRows(); if (r.length) dl(makeXlsx(r), fileName + '.xlsx'); });
  $('ocr-new').addEventListener('click', function () { show(work, false); show(dz, true); show(errBox, false); fileInput.value = ''; resetSel(true); });

  dz.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { handle(fileInput.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag-active'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag-active'); }); });
  dz.addEventListener('drop', function (e) { handle(e.dataTransfer.files[0]); });
  window.addEventListener('resize', function () { renderSel(); });
  document.addEventListener('paste', function (e) {
    if (e.target && /^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
    var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f) handle(f);
  });
})();

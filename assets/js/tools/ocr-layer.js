// Fixlytools - shared OCR helper (global FXOcr). Reads text from a page picture with Tesseract.js (self-hosted, runs in the browser)
// and writes it into a PDF as an invisible text layer, so the page looks the same but can be searched and copied.
(function (root) {
  'use strict';
  var DIR = '/assets/vendor/tesseract/', worker = null, workerP = null, curPsm = null;

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var el = document.createElement('script'); el.src = src; el.onload = res;
      el.onerror = function () { rej(new Error('Could not load the OCR engine.')); };
      document.head.appendChild(el);
    });
  }
  function getWorker(onProgress) {
    if (worker) return Promise.resolve(worker);
    if (workerP) return workerP;
    workerP = (root.Tesseract ? Promise.resolve() : loadScript(DIR + 'tesseract.min.js')).then(function () {
      return root.Tesseract.createWorker('eng', 1, { workerPath: DIR + 'worker.min.js', corePath: DIR, langPath: DIR + 'lang', workerBlobURL: false, gzip: true });
    }).then(function (w) { worker = w; return w; });
    workerP.catch(function () { workerP = null; });
    return workerP;
  }

  // Make a clean copy for reading: white background, grey, stretched contrast. Returns a canvas (never larger than maxSide).
  function prepare(src, maxSide) {
    var sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
    var s = Math.min(1, maxSide / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high';
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h), p = d.data, n = w * h, hist = new Array(256).fill(0), i, g;
    for (i = 0; i < n; i++) { g = (p[i * 4] * 299 + p[i * 4 + 1] * 587 + p[i * 4 + 2] * 114) / 1000 | 0; p[i * 4] = g; hist[g]++; }
    var lo = 0, hi = 255, acc = 0;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.01) { lo = i; break; } }
    acc = 0; for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.08) { hi = i; break; } }
    if (hi - lo < 40) { lo = 0; hi = 255; }
    var k = 255 / (hi - lo);
    for (i = 0; i < n; i++) { g = (p[i * 4] - lo) * k; g = g < 0 ? 0 : g > 255 ? 255 : g; p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = g; p[i * 4 + 3] = 255; }
    x.putImageData(d, 0, 0);
    return c;
  }

  // Returns [{text, x0, y0, x1, y1}] in the pixel units of the canvas that was given.
  async function readWords(canvas, opt) {
    opt = opt || {};
    var w = await getWorker();
    var psm = opt.psm || '3';
    if (psm !== curPsm) { await w.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' }); curPsm = psm; }
    var res = await w.recognize(canvas, {}, { blocks: true });
    var data = res.data, out = [];
    function add(wd) {
      var t = (wd.text || '').trim(), b = wd.bbox; if (!t || !b) return;
      if (wd.confidence !== undefined && wd.confidence < 25) return;
      if (!/[A-Za-z0-9\u00C0-\u024F]/.test(t)) return;
      var bw = b.x1 - b.x0, bh = b.y1 - b.y0; if (bw <= 0 || bh <= 0) return;
      out.push({ text: t, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
    }
    if (data.blocks && data.blocks.length) data.blocks.forEach(function (b) { (b.paragraphs || []).forEach(function (pp) { (pp.lines || []).forEach(function (ln) { (ln.words || []).forEach(add); }); }); });
    else (data.words || []).forEach(add);
    return out;
  }

  // Visual point (u, v) in points from the top-left of the page as people see it -> PDF point and text angle.
  function mapPoint(u, v, W, H, rot) {
    if (rot === 90) return { x: v, y: u, a: Math.PI / 2 };
    if (rot === 180) return { x: W - u, y: v, a: Math.PI };
    if (rot === 270) return { x: W - v, y: H - u, a: -Math.PI / 2 };
    return { x: u, y: H - v, a: 0 };
  }

  // Writes the words as invisible text. area = where the picture sits on the page as people see it: {u, v, w, h} in points from top-left.
  function addTextLayer(PDFLib, pdfDoc, page, font, words, cw, ch, area) {
    if (!words.length) return 0;
    var box = page.getCropBox ? page.getCropBox() : page.getMediaBox(), W = box.width, H = box.height, ox = box.x || 0, oy = box.y || 0, rot = ((page.getRotation().angle % 360) + 360) % 360;
    var set = null; try { set = {}; font.getCharacterSet().forEach(function (c) { set[c] = 1; }); } catch (e) { set = null; }
    var key = page.node.newFontDictionary(font.name, font.ref);
    var ops = [PDFLib.pushGraphicsState(), PDFLib.beginText(), PDFLib.setTextRenderingMode(PDFLib.TextRenderingMode.Invisible)], n = 0;
    var kx = area.w / cw, ky = area.h / ch;
    words.forEach(function (wd) {
      var t = wd.text;
      if (set) t = t.split('').filter(function (c) { return set[c.charCodeAt(0)]; }).join('');
      if (!t) return;
      var bh = (wd.y1 - wd.y0) * ky, bw = (wd.x1 - wd.x0) * kx;
      var fs = Math.max(2, Math.min(200, bh * 0.85));
      var tw; try { tw = font.widthOfTextAtSize(t, fs); } catch (e) { return; }
      if (!(tw > 0)) return;
      var sx = Math.max(0.1, Math.min(8, bw / tw));
      var pt = mapPoint(area.u + wd.x0 * kx, area.v + wd.y1 * ky - bh * 0.2, W, H, rot);
      var c = Math.cos(pt.a), s = Math.sin(pt.a);
      ops.push(PDFLib.setFontAndSize(key, fs), PDFLib.setTextMatrix(sx * c, sx * s, -s, c, pt.x + ox, pt.y + oy), PDFLib.showText(font.encodeText(t)));
      n++;
    });
    ops.push(PDFLib.endText(), PDFLib.popGraphicsState());
    page.pushOperators.apply(page, ops);
    return n;
  }

  // Area that an image placed at (x, y, w, h) in PDF points (bottom-left origin, unrotated page, no /Rotate) covers, as "visual" top-left values.
  function areaFromPdfRect(pageH, x, y, w, h) { return { u: x, v: pageH - y - h, w: w, h: h }; }

  root.FXOcr = { getWorker: getWorker, prepare: prepare, readWords: readWords, addTextLayer: addTextLayer, areaFromPdfRect: areaFromPdfRect };
})(window);

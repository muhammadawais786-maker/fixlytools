// Fixlytools - Searchable PDF. Each page is drawn with pdf.js, read with Tesseract OCR (self-hosted) and the words are added to the PDF as invisible text.
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var info = document.getElementById('pdf-info'), resetBtn = document.getElementById('reset-btn'), btn = document.getElementById('sp-btn'), status = document.getElementById('sp-status');
  var resSel = document.getElementById('sp-res'), range = document.getElementById('sp-range'), skip = document.getElementById('sp-skip'), bar = document.getElementById('sp-bar'), fill = document.getElementById('sp-fill');
  var BTN = '<i class="fa-solid fa-magnifying-glass"></i> Make Searchable';
  var file = null, buf = null, pageCount = 0, busy = false;
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.js';

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function prog(f) { bar.classList.remove('hidden'); fill.style.width = Math.round(f * 100) + '%'; }
  function pages(str, max) {
    str = (str || '').trim(); var all = []; for (var i = 0; i < max; i++) all.push(i);
    if (!str) return { list: all };
    var set = {}, bad = false;
    str.split(',').forEach(function (part) {
      part = part.trim(); if (!part) return; var m;
      if ((m = /^(\d+)$/.exec(part))) { var n = +m[1]; if (n >= 1 && n <= max) set[n - 1] = 1; else bad = true; }
      else if ((m = /^(\d+)\s*-\s*(\d*)$/.exec(part))) { var a = +m[1], b = m[2] === '' ? max : +m[2]; if (a > b) { var t = a; a = b; b = t; } if (b < 1 || a > max) { bad = true; return; } for (var k = Math.max(1, a); k <= Math.min(max, b); k++) set[k - 1] = 1; }
      else bad = true;
    });
    var list = Object.keys(set).map(Number).sort(function (x, y) { return x - y; });
    return { list: list, bad: bad || !list.length };
  }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.pdf$/i.test(x.name) || x.type === 'application/pdf'; });
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (f.size > 120 * 1024 * 1024) { showToast('This PDF is too large (over 120 MB).', 'warning'); return; }
    if (typeof PDFLib === 'undefined' || typeof pdfjsLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var b = await f.arrayBuffer();
      var doc = await pdfjsLib.getDocument({ data: b.slice(0) }).promise;
      pageCount = doc.numPages; doc.destroy();
      file = f; buf = b;
      info.textContent = f.name + ' (' + formatBytes(f.size) + ', ' + pageCount + ' page' + (pageCount === 1 ? '' : 's') + ')';
      bar.classList.add('hidden'); setStatus('');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      console.error(err);
      showToast(err && err.name === 'PasswordException' ? 'This PDF is password-protected. Remove the password with Unlock PDF first.' : 'Could not read this file. It may be damaged or not a real PDF.', 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (!buf || busy) return;
    var sel = pages(range.value, pageCount);
    if (sel.bad) { setStatus('The page list is not valid. Use numbers like 1-5, 8 within 1 to ' + pageCount + '.', 'error'); return; }
    busy = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Reading pages...';
    var maxSide = parseInt(resSel.value, 10) || 3000, doneW = 0, done = 0, skipped = 0, empty = 0;
    try {
      var pdfDoc;
      try { pdfDoc = await PDFLib.PDFDocument.load(buf.slice(0)); }
      catch (e) { throw new Error(/encrypt/i.test(e && e.message || '') ? 'This PDF is protected. Remove the protection with Unlock PDF first.' : 'This PDF could not be opened for editing. Try Repair PDF first.'); }
      var jd = await pdfjsLib.getDocument({ data: buf.slice(0) }).promise;
      var font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica), outPages = pdfDoc.getPages();
      setStatus('Loading the OCR engine (first time only)...'); prog(0.02);
      await FXOcr.getWorker();
      for (var i = 0; i < sel.list.length; i++) {
        var pn = sel.list[i];
        setStatus('Reading page ' + (i + 1) + ' of ' + sel.list.length + '...'); prog(0.05 + 0.93 * i / sel.list.length);
        var pg = await jd.getPage(pn + 1);
        if (skip.checked) {
          var tc = await pg.getTextContent(), chars = 0; tc.items.forEach(function (it) { chars += (it.str || '').trim().length; });
          if (chars >= 25) { skipped++; pg.cleanup(); continue; }
        }
        var v1 = pg.getViewport({ scale: 1 }), sc = Math.max(1, Math.min(4, maxSide / Math.max(v1.width, v1.height)));
        var vp = pg.getViewport({ scale: sc }), cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        var cx = cv.getContext('2d', { willReadFrequently: true }); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await pg.render({ canvasContext: cx, viewport: vp }).promise;
        var prep = FXOcr.prepare(cv, 4000); cv.width = cv.height = 1;
        var words = await FXOcr.readWords(prep), pw = prep.width, ph = prep.height; prep.width = prep.height = 1;
        var n = FXOcr.addTextLayer(PDFLib, pdfDoc, outPages[pn], font, words, pw, ph, { u: 0, v: 0, w: v1.width, h: v1.height });
        if (n) { doneW += n; done++; } else empty++;
        pg.cleanup();
      }
      jd.destroy(); prog(1);
      if (!doneW) {
        setStatus(skipped === sel.list.length ? 'All chosen pages already have selectable text, so nothing was changed. Untick "Skip pages that already have selectable text" to read them anyway.' : 'No readable English text was found. The pages may be blurry, handwritten or in another language.', 'error');
        return;
      }
      var out = await pdfDoc.save();
      offerDownload(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-searchable-fixlytools.pdf');
      setStatus('Done. Text was added to ' + done + ' page' + (done === 1 ? '' : 's') + ' (' + doneW.toLocaleString('en-US') + ' words)' + (skipped ? ', ' + skipped + ' skipped because they already had text' : '') + (empty ? ', ' + empty + ' had no readable text' : '') + '. Open the file and try Ctrl+F on a word. OCR can make mistakes, so check important details.', 'ok');
      showToast('Searchable PDF created. Your original file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      setStatus(err && err.message && !/^(Failed|Cannot|Invalid|Unexpected)/.test(err.message) ? err.message : 'Something went wrong while reading the pages. Try the Standard quality option or a smaller page range.', 'error');
    } finally { busy = false; btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { file = null; buf = null; setStatus(''); bar.classList.add('hidden'); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
});

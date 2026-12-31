// Fixlytools - Repair PDF - pdf-lib rebuild, with a pdf.js picture rebuild as a fallback. Runs in the browser.
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), btn = document.getElementById('rp-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('rp-status');
  var modeSel = document.getElementById('rp-mode');
  var BTN = '<i class="fa-solid fa-screwdriver-wrench"></i> Repair PDF &amp; Download';
  var file = null, bytes = null;
  var PDFJS_WORKER = '/assets/vendor/pdfjs/pdf.worker.min.js';

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }

  async function handleFiles(files) {
    var f = files.find(isPdfFile);
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    var buf = new Uint8Array(await f.arrayBuffer());
    var note = '';
    try {
      var d = await PDFLib.PDFDocument.load(buf, { updateMetadata: false, throwOnInvalidObject: true });
      note = ' - opens normally, ' + d.getPageCount() + ' page' + (d.getPageCount() === 1 ? '' : 's') + '. You can still rebuild it.';
    } catch (e) { note = ' - this file has problems, which is what the tool can try to fix.'; }
    pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ')' + note;
    file = f; bytes = buf; setStatus('');
    dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  // Stage 1: copy every page that can be read into a fresh, clean PDF.
  async function rebuildClean(buf) {
    var src = await PDFLib.PDFDocument.load(buf, { updateMetadata: false, throwOnInvalidObject: false });
    var n = src.getPageCount();
    if (!n) throw new Error('no pages');
    var out = await PDFLib.PDFDocument.create(), ok = 0, bad = [];
    for (var i = 0; i < n; i++) {
      try { var cp = await out.copyPages(src, [i]); out.addPage(cp[0]); ok++; }
      catch (e) { bad.push(i + 1); }
    }
    if (!ok) throw new Error('no readable pages');
    try { var t = src.getTitle(); if (t) out.setTitle(t); } catch (e) { }
    var saved = await out.save({ useObjectStreams: false });
    return { data: saved, total: n, ok: ok, bad: bad };
  }

  // Stage 2: let pdf.js read the damaged file and draw each page as a picture.
  async function rebuildPictures(buf, onProgress) {
    if (typeof pdfjsLib === 'undefined') throw new Error('pdfjs missing');
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    var pdf = await pdfjsLib.getDocument({ data: buf.slice() }).promise;
    var n = pdf.numPages, out = await PDFLib.PDFDocument.create(), ok = 0, bad = [];
    if (n > 150) n = 150;
    for (var p = 1; p <= n; p++) {
      onProgress(p, n);
      try {
        var page = await pdf.getPage(p), vp0 = page.getViewport({ scale: 1 });
        var sc = Math.min(2.5, Math.max(1, 1800 / Math.max(vp0.width, vp0.height))), vp = page.getViewport({ scale: sc });
        var cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: cx, viewport: vp }).promise;
        var blob = await new Promise(function (r) { cv.toBlob(r, 'image/jpeg', 0.88); });
        var img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        var pg = out.addPage([vp0.width, vp0.height]); pg.drawImage(img, { x: 0, y: 0, width: vp0.width, height: vp0.height });
        cv.width = cv.height = 1; ok++;
      } catch (e) { bad.push(p); }
    }
    if (!ok) throw new Error('no pages drawn');
    return { data: await out.save(), total: n, ok: ok, bad: bad };
  }

  function pagesText(r) { return r.ok + ' of ' + r.total + ' page' + (r.total === 1 ? '' : 's'); }

  btn.addEventListener('click', async function () {
    if (!bytes) return;
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Repairing...';
    setStatus('Reading the file and rebuilding it...');
    var mode = modeSel.value, res = null, how = '';
    try {
      if (mode === 'auto') {
        try { res = await rebuildClean(bytes); how = 'clean'; } catch (e) { res = null; }
      }
      if (!res || mode === 'pictures') {
        setStatus('Rebuilding the pages as pictures...');
        res = await rebuildPictures(bytes, function (p, n) { setStatus('Rebuilding page ' + p + ' of ' + n + '...'); });
        how = 'pictures';
      }
      downloadBlob(new Blob([res.data], { type: 'application/pdf' }), baseName(file.name) + '-repaired-fixlytools.pdf');
      var msg = 'Done. Recovered ' + pagesText(res) + '.';
      if (how === 'pictures') msg += ' The pages were rebuilt as pictures, so the text can no longer be selected or searched.';
      else msg += ' Text, pictures and links were kept.';
      if (res.bad.length) msg += ' Pages that could not be recovered: ' + res.bad.join(', ') + '.';
      setStatus(msg, res.bad.length ? 'error' : 'ok');
      showToast(res.bad.length ? 'Repaired with some pages missing.' : 'PDF repaired. Your original file was not changed.', res.bad.length ? 'warning' : 'success');
    } catch (err) {
      console.error(err);
      setStatus('This file could not be repaired. It may be badly damaged, not really a PDF, or protected with a password. If it asks for a password, use Unlock PDF first.', 'error');
    } finally {
      btn.disabled = false; btn.innerHTML = BTN;
    }
  });

  resetBtn.addEventListener('click', function () {
    file = null; bytes = null; setStatus('');
    workspace.classList.add('hidden'); dropzone.classList.remove('hidden');
  });
});

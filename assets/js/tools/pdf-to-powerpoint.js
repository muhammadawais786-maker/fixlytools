// Fixlytools - PDF to PowerPoint (pdf.js + office-core.js, runs in the browser)
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), rangeInput = document.getElementById('ptp-range'), ocrBox = document.getElementById('ptp-ocr'), modeSel = document.getElementById('ptp-mode');
  var btn = document.getElementById('ptp-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('ptp-status');
  var BTN = '<i class="fa-solid fa-file-powerpoint"></i> Convert to PowerPoint &amp; Download';
  var WORKER = '/assets/vendor/pdfjs/pdf.worker.min.js';
  var file = null, pdf = null, total = 0;

  function parseRange(str, max) {
    var out = [], seen = {}, bad = [];
    String(str || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (p) {
      var m;
      if ((m = /^(\d+)$/.exec(p))) { var n = +m[1]; if (n >= 1 && n <= max) { if (!seen[n]) { seen[n] = 1; out.push(n); } } else bad.push(p); }
      else if ((m = /^(\d+)\s*-\s*(\d*)$/.exec(p))) {
        var a = +m[1], b = m[2] === '' ? max : +m[2];
        if (a < 1 || b < a || b > max) { bad.push(p); return; }
        for (var i = a; i <= b; i++) if (!seen[i]) { seen[i] = 1; out.push(i); }
      } else bad.push(p);
    });
    return { pages: out, bad: bad };
  }
  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }

  async function handleFiles(files) {
    var f = files.find(isPdfFile);
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (typeof pdfjsLib === 'undefined') { showToast('The PDF reader could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER;
    try {
      var data = new Uint8Array(await f.arrayBuffer());
      pdf = await pdfjsLib.getDocument({ data: data }).promise;
      file = f; total = pdf.numPages;
      pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ', ' + total + ' page' + (total === 1 ? '' : 's') + ')';
      rangeInput.value = ''; rangeInput.placeholder = 'All ' + total + ' pages (or e.g. 1-3, 5)';
      setStatus('');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      pdf = null;
      var msg = err && err.name === 'PasswordException' ? 'This PDF is password-protected. Remove the password first, then try again.' : 'Could not read this PDF. It may be damaged or not a valid PDF file.';
      showToast(msg, 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (!pdf) return;
    var pages = null;
    if (rangeInput.value.trim()) {
      var r = parseRange(rangeInput.value, total);
      if (r.bad.length || !r.pages.length) { setStatus('This PDF has ' + total + ' page' + (total === 1 ? '' : 's') + '. Cannot use: ' + (r.bad.join(', ') || rangeInput.value), 'error'); return; }
      pages = r.pages;
    }
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Converting...';
    try {
      var blob, count;
      if (modeSel.value === 'pictures') {
        var list = pages || Array.from({ length: total }, function (_, i) { return i + 1; });
        if (list.length > 120) { setStatus('Please convert at most 120 pages at a time. Type a page range such as 1-100.', 'error'); return; }
        var images = [];
        for (var i = 0; i < list.length; i++) {
          setStatus('Drawing page ' + list[i] + ' (' + (i + 1) + ' of ' + list.length + ')...');
          images.push(await FXOffice.renderJpeg(await pdf.getPage(list[i]), 1800));
        }
        setStatus('Building the PowerPoint file...');
        blob = FXOffice.buildPptxPictures(images); count = images.length;
      } else {
        var ex = await FXOffice.extractPdf(pdf, { pages: pages, ocr: ocrBox.checked, onProgress: function (i, n, m) { setStatus(m + ' (' + (i + 1) + ' of ' + n + ')...'); } });
        var chars = 0; ex.pages.forEach(function (p) { p.lines.forEach(function (l) { chars += l.text.length; }); });
        if (!chars) { setStatus('No text was found in this PDF. Choose "Picture slides", or tick the OCR option if it is a scan.', 'error'); return; }
        setStatus('Building the PowerPoint file...');
        blob = FXOffice.buildPptxText(FXOffice.layout(ex.pages)); count = ex.pages.length;
      }
      downloadBlob(blob, baseName(file.name) + '-fixlytools.pptx');
      setStatus('Done. Your PowerPoint file has downloaded (' + count + ' slide' + (count === 1 ? '' : 's') + ').', 'ok');
      showToast('PowerPoint file ready. Your original PDF was not changed.', 'success');
    } catch (err) {
      console.error(err);
      setStatus('Something went wrong while converting. The PDF may be damaged.', 'error');
    } finally {
      btn.disabled = false; btn.innerHTML = BTN;
    }
  });

  resetBtn.addEventListener('click', function () {
    file = null; pdf = null; rangeInput.value = ''; setStatus('');
    workspace.classList.add('hidden'); dropzone.classList.remove('hidden');
  });
});

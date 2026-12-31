// Fixlytools - PDF to Excel (pdf.js + office-core.js, runs in the browser)
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), rangeInput = document.getElementById('pte-range'), ocrBox = document.getElementById('pte-ocr'), modeSel = document.getElementById('pte-mode');
  var btn = document.getElementById('pte-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('pte-status');
  var BTN = '<i class="fa-solid fa-file-excel"></i> Convert to Excel &amp; Download';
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
      var ex = await FXOffice.extractPdf(pdf, { pages: pages, ocr: ocrBox.checked, onProgress: function (i, n, m) { setStatus(m + ' (' + (i + 1) + ' of ' + n + ')...'); } });
      var chars = 0; ex.pages.forEach(function (p) { p.lines.forEach(function (l) { chars += l.text.length; }); });
      if (!chars) { setStatus('No text was found in this PDF. If it is a scan, tick the OCR option and try again.', 'error'); return; }
      setStatus('Building the Excel file...');
      var lay = FXOffice.layout(ex.pages);
      var sheets = FXOffice.layoutToSheets(lay, modeSel.value);
      if (!sheets.length) { setStatus(modeSel.value === 'tables' ? 'No tables were found in this PDF. Choose "Tables and text" to get all the text instead.' : 'Nothing could be read from this PDF.', 'error'); return; }
      var rowsTotal = sheets.reduce(function (n, s) { return n + s.rows.length; }, 0);
      downloadBlob(FXOffice.buildXlsx(sheets), baseName(file.name) + '-fixlytools.xlsx');
      var note = ex.ocrUsed ? ' ' + ex.ocrUsed + ' scanned page' + (ex.ocrUsed === 1 ? ' was' : 's were') + ' read with OCR, so please check the text.' : '';
      setStatus('Done. Your Excel file has downloaded (' + sheets.length + ' sheet' + (sheets.length === 1 ? '' : 's') + ', ' + rowsTotal + ' rows).' + note, 'ok');
      showToast('Excel file ready. Your original PDF was not changed.', 'success');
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

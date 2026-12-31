// Fixlytools - Excel to PDF - office-pdf.js engine + pdf-lib, runs in the browser
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), btn = document.getElementById('xp-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('xp-status'), fit = document.getElementById('xp-fit'), modeSel = document.getElementById('xp-mode');
  var BTN = '<i class="fa-solid fa-file-pdf"></i> Convert to PDF &amp; Download';
  var file = null, buf = null;
  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.xlsx$/i.test(x.name); });
    if (!f) { showToast(files.some(function (x) { return /\.(xls|csv)$/i.test(x.name); }) ? 'Only .xlsx files are supported. Open the file in Excel and save it as .xlsx first.' : 'Please choose an Excel file (.xlsx).', 'warning'); return; }
    if (typeof PDFLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var b = await f.arrayBuffer(), W = await FXOfficePdf.loadXlsx(b), vis = W.sheets.filter(function (s) { return s.state !== 'hidden' && s.state !== 'veryHidden'; }).length;
      file = f; buf = b;
      pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ', ' + vis + ' sheet' + (vis === 1 ? '' : 's') + ')';
      var txt = await FXOfficePdf.xlsxText(W);
      setStatus(/[^\u0000-\u00ff\u2018\u2019\u201c\u201d\u2013\u2014\u2022\u2026\u20ac\u2122]/.test(txt) ? 'This workbook has letters outside English (for example Urdu or Arabic). It will be converted in picture mode, so the text in the PDF will not be selectable.' : '');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      console.error(err);
      showToast('Could not read this file. It may be damaged, password-protected or not a real .xlsx file.', 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (!buf) return;
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Converting...';
    setStatus('Building your PDF...');
    try {
      var W = await FXOfficePdf.loadXlsx(buf), txt = await FXOfficePdf.xlsxText(W), mode = modeSel.value;
      var nonLatin = /[^\u0000-\u00ff\u2018\u2019\u201c\u201d\u2013\u2014\u2022\u2026\u20ac\u2122]/.test(txt);
      var pic = mode === 'picture' || (mode === 'auto' && nonLatin);
      var dev = pic ? await FXOfficePdf.makePictureDevice(PDFLib) : await FXOfficePdf.makePdfDevice(PDFLib);
      var pages = await FXOfficePdf.xlsxToPdf(W, dev, { fit: fit.checked, onProgress: function (i, n, name) { setStatus('Building your PDF... sheet ' + (i + 1) + ' of ' + n); } });
      if (!pages) throw new Error('empty');
      var out = await dev.finish();
      downloadBlob(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-fixlytools.pdf');
      setStatus('Done. Your PDF has ' + pages + ' page' + (pages === 1 ? '' : 's') + (pic ? '. It was made in picture mode, so the text cannot be selected.' : ' and the text can be selected and searched.') + ' Please look through it before you share it.', 'ok');
      showToast('PDF created. Your Excel file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      setStatus(/too many pages/.test(err && err.message || '') ? 'This workbook makes more than 400 pages. Please convert fewer sheets or split the file.' : err && err.message === 'empty' ? 'There is nothing to print in this workbook.' : 'Something went wrong while building the PDF. The file may use features this tool cannot read.', 'error');
    } finally { btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { file = null; buf = null; setStatus(''); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
});

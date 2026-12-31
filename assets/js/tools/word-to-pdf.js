// Fixlytools - Word to PDF - office-pdf.js engine + pdf-lib, runs in the browser
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), btn = document.getElementById('wp-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('wp-status'), modeSel = document.getElementById('wp-mode');
  var BTN = '<i class="fa-solid fa-file-pdf"></i> Convert to PDF &amp; Download';
  var file = null, buf = null, doc = null;
  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function isDocx(f) { return /\.docx$/i.test(f.name); }

  async function handleFiles(files) {
    var f = files.find(isDocx);
    if (!f) { showToast(files.some(function (x) { return /\.doc$/i.test(x.name); }) ? 'Old .doc files are not supported. Open the file in Word and save it as .docx first.' : 'Please choose a Word file (.docx).', 'warning'); return; }
    if (typeof PDFLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var b = await f.arrayBuffer(), d = await FXOfficePdf.loadDocx(b);
      file = f; buf = b; doc = d;
      pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ')';
      setStatus(FXOfficePdf.docHasNonLatin(d) ? 'This document has letters outside English (for example Urdu or Arabic). It will be converted in picture mode, so the text in the PDF will not be selectable.' : '');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      console.error(err);
      showToast('Could not read this file. It may be damaged, password-protected or not a real .docx file.', 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (!buf) return;
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Converting...';
    setStatus('Building your PDF...');
    try {
      var d = await FXOfficePdf.loadDocx(buf), mode = modeSel.value;
      var pic = mode === 'picture' || (mode === 'auto' && FXOfficePdf.docHasNonLatin(d));
      var dev = pic ? await FXOfficePdf.makePictureDevice(PDFLib) : await FXOfficePdf.makePdfDevice(PDFLib);
      var pages = await FXOfficePdf.docxToPdf(d, dev, { onProgress: function (i, n) { setStatus('Building your PDF... ' + Math.round(i / n * 100) + '%'); } });
      var out = await dev.finish();
      downloadBlob(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-fixlytools.pdf');
      setStatus('Done. Your PDF has ' + pages + ' page' + (pages === 1 ? '' : 's') + (pic ? '. It was made in picture mode, so the text cannot be selected.' : ' and the text can be selected and searched.') + ' Please look through it, because complex layouts can differ from Word.', 'ok');
      showToast('PDF created. Your Word file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      setStatus(/too many pages/.test(err && err.message || '') ? 'This document is too long for the browser converter (over 300 pages). Please split it into parts.' : 'Something went wrong while building the PDF. The file may use features this tool cannot read.', 'error');
    } finally { btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { file = null; buf = null; doc = null; setStatus(''); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
});

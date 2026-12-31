// Fixlytools - Unlock PDF (remove password) - pdf-lib + pdf-crypto.js, runs in the browser
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), pw = document.getElementById('up-pw'), show = document.getElementById('up-show'), pwBox = document.getElementById('up-pwbox');
  var btn = document.getElementById('up-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('up-status'), hint = document.getElementById('up-hint');
  var BTN = '<i class="fa-solid fa-lock-open"></i> Unlock PDF &amp; Download';
  var file = null, bytes = null;

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }

  async function handleFiles(files) {
    var f = files.find(isPdfFile);
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (typeof PDFLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var buf = new Uint8Array(await f.arrayBuffer());
      var doc = await FXPdfCrypto.loadPdf(buf);
      var encrypted = !!doc.context.trailerInfo.Encrypt;
      file = f; bytes = buf; pw.value = ''; setStatus('');
      pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ')';
      hint.textContent = encrypted ? 'This PDF is protected. Type its password below. If it opens without a password and only limits printing or copying, leave the box empty.' : 'This PDF does not seem to be password-protected. You can still run it, but nothing will change.';
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      console.error(err);
      showToast('Could not read this PDF. It may be damaged or not a valid PDF file.', 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);
  show.addEventListener('change', function () { pw.type = show.checked ? 'text' : 'password'; });

  btn.addEventListener('click', async function () {
    if (!bytes) return;
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Unlocking...';
    setStatus('Unlocking your PDF...');
    try {
      var doc = await FXPdfCrypto.loadPdf(bytes);
      var res = await FXPdfCrypto.decryptDocument(doc, pw.value);
      if (!res.ok) { setStatus(pw.value ? 'That password is not correct. Please check it and try again.' : 'This PDF needs a password to open. Type it in the box and try again.', 'error'); pw.focus(); return; }
      var out = await doc.save({ useObjectStreams: false });
      downloadBlob(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-unlocked-fixlytools.pdf');
      setStatus(res.notEncrypted ? 'This PDF was not protected, so a clean copy was saved.' : 'Done. Your unlocked PDF has downloaded. It opens without a password.', 'ok');
      showToast('PDF ready. Your original file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      var m = String(err && err.message || '');
      setStatus(/unsupported-handler/.test(m) ? 'This PDF uses a special protection that this tool cannot open (for example a certificate or DRM).' : 'Something went wrong while unlocking the PDF. The file may be damaged or use an unsupported protection.', 'error');
    } finally {
      btn.disabled = false; btn.innerHTML = BTN;
    }
  });

  resetBtn.addEventListener('click', function () {
    file = null; bytes = null; pw.value = ''; setStatus('');
    workspace.classList.add('hidden'); dropzone.classList.remove('hidden');
  });
});

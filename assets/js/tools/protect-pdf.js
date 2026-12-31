// Fixlytools - Protect PDF (password) - pdf-lib + pdf-crypto.js, runs in the browser
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), pw1 = document.getElementById('pp-pw'), pw2 = document.getElementById('pp-pw2'), owner = document.getElementById('pp-owner');
  var allowPrint = document.getElementById('pp-print'), allowCopy = document.getElementById('pp-copy'), allowEdit = document.getElementById('pp-edit');
  var show = document.getElementById('pp-show'), btn = document.getElementById('pp-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('pp-status');
  var BTN = '<i class="fa-solid fa-lock"></i> Protect PDF &amp; Download';
  var file = null, bytes = null;

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function isLatin(s) { for (var i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) return false; return true; }

  async function handleFiles(files) {
    var f = files.find(isPdfFile);
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (typeof PDFLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var buf = new Uint8Array(await f.arrayBuffer());
      var doc = await PDFLib.PDFDocument.load(buf, { updateMetadata: false });
      pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ', ' + doc.getPageCount() + ' page' + (doc.getPageCount() === 1 ? '' : 's') + ')';
      file = f; bytes = buf; setStatus('');
      pw1.value = pw2.value = owner.value = '';
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      var msg = /encrypt/i.test(err && err.message || '') ? 'This PDF is already password-protected. Use Unlock PDF first if you want to change its password.' : 'Could not read this PDF. It may be damaged or not a valid PDF file.';
      showToast(msg, 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  show.addEventListener('change', function () { var t = show.checked ? 'text' : 'password'; pw1.type = t; pw2.type = t; owner.type = t; });

  btn.addEventListener('click', async function () {
    if (!bytes) return;
    if (!pw1.value) { setStatus('Type the password you want to set.', 'error'); pw1.focus(); return; }
    if (pw1.value !== pw2.value) { setStatus('The two passwords are not the same. Please type them again.', 'error'); pw2.focus(); return; }
    if (!isLatin(pw1.value) || !isLatin(owner.value)) { setStatus('Please use English letters, numbers and common symbols in the password. Other alphabets are not supported by older PDF readers.', 'error'); return; }
    if (pw1.value.length < 4) { setStatus('Please use a password with at least 4 characters. A longer password is safer.', 'error'); return; }
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Protecting...';
    setStatus('Locking your PDF...');
    try {
      var doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
      await FXPdfCrypto.encryptDocument(doc, { userPassword: pw1.value, ownerPassword: owner.value, allowPrint: allowPrint.checked, allowCopy: allowCopy.checked, allowEdit: allowEdit.checked });
      var out = await doc.save({ useObjectStreams: false });
      downloadBlob(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-protected-fixlytools.pdf');
      setStatus('Done. Your protected PDF has downloaded. Keep the password safe: we cannot recover it for you.', 'ok');
      showToast('PDF protected. Your original file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      setStatus('Something went wrong while protecting the PDF. The file may be damaged.', 'error');
    } finally {
      btn.disabled = false; btn.innerHTML = BTN;
    }
  });

  resetBtn.addEventListener('click', function () {
    file = null; bytes = null; pw1.value = pw2.value = owner.value = ''; setStatus('');
    workspace.classList.add('hidden'); dropzone.classList.remove('hidden');
  });
});

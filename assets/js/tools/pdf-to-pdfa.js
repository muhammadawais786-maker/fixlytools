// Fixlytools - PDF to PDF/A. Ghostscript (WebAssembly, runs in a worker in the browser) rewrites the PDF to the PDF/A archive standard.
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var info = document.getElementById('pdf-info'), resetBtn = document.getElementById('reset-btn'), btn = document.getElementById('pa-btn'), status = document.getElementById('pa-status'), levelSel = document.getElementById('pa-level');
  var BTN = '<i class="fa-solid fa-box-archive"></i> Convert to PDF/A';
  var file = null, buf = null, busy = false, worker = null;
  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.pdf$/i.test(x.name) || x.type === 'application/pdf'; });
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (f.size > 80 * 1024 * 1024) { showToast('This PDF is too large for the browser (over 80 MB).', 'warning'); return; }
    try {
      var b = await f.arrayBuffer(), head = new Uint8Array(b.slice(0, 1024)), s = '';
      for (var i = 0; i < head.length; i++) s += String.fromCharCode(head[i]);
      if (s.indexOf('%PDF-') < 0) throw new Error('not pdf');
      file = f; buf = b;
      info.textContent = f.name + ' (' + formatBytes(f.size) + ')';
      setStatus(''); dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) { showToast('Could not read this file. It may be damaged or not a real PDF.', 'error'); }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  function run(level) {
    return new Promise(function (resolve, reject) {
      if (worker) worker.terminate();
      try { worker = new Worker('/assets/js/tools/pdfa-worker.js', { type: 'module' }); } catch (e) { reject(new Error('This browser cannot run the converter. Please update your browser.')); return; }
      worker.onmessage = function (e) {
        var m = e.data;
        if (m.type === 'status') setStatus(m.text);
        else if (m.type === 'done') { resolve(m.buf); worker.terminate(); worker = null; }
        else if (m.type === 'error') { reject(new Error(m.text)); worker.terminate(); worker = null; }
      };
      worker.onerror = function () { reject(new Error('The converter could not start. Please reload the page and try again.')); };
      var copy = buf.slice(0);
      worker.postMessage({ buf: copy, level: level }, [copy]);
    });
  }

  btn.addEventListener('click', async function () {
    if (!buf || busy) return;
    busy = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Converting...';
    setStatus('Starting...');
    try {
      var out = await run(levelSel.value);
      var u8 = new Uint8Array(out, 0, 5), head = String.fromCharCode.apply(null, u8);
      if (head.indexOf('%PDF') !== 0) throw new Error('The result is not a valid PDF.');
      offerDownload(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-pdfa-fixlytools.pdf');
      setStatus('Done. The PDF was rewritten to the PDF/A-' + levelSel.value + 'b standard (' + formatBytes(out.byteLength) + '). Fonts are embedded and an sRGB colour profile is added. Not an official certificate: if an office or court requires a validated file, check it with the free veraPDF tool.', 'ok');
      showToast('PDF/A created. Your original file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      var t = String(err && err.message || '');
      setStatus(/password|encrypt|permission/i.test(t) ? 'This PDF is protected. Remove the protection with Unlock PDF first.' : ('Could not convert this PDF. ' + (t && t.length < 200 ? t : 'The file may be damaged. Try Repair PDF first.')), 'error');
    } finally { busy = false; btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { file = null; buf = null; if (worker) { worker.terminate(); worker = null; } setStatus(''); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
});

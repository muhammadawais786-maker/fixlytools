// Fixlytools - PowerPoint to PDF. FXPptx draws each slide on a canvas in the browser; the pictures become PDF pages and the text is added as hidden, selectable text.
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var info = document.getElementById('pdf-info'), resetBtn = document.getElementById('reset-btn'), btn = document.getElementById('pp-btn'), status = document.getElementById('pp-status');
  var qSel = document.getElementById('pp-quality'), hid = document.getElementById('pp-hidden'), bar = document.getElementById('pp-bar'), fill = document.getElementById('pp-fill');
  var BTN = '<i class="fa-solid fa-file-pdf"></i> Convert to PDF';
  var file = null, buf = null, busy = false;
  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function prog(f) { bar.classList.remove('hidden'); fill.style.width = Math.round(f * 100) + '%'; }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.pptx$/i.test(x.name); });
    if (!f) { showToast(files.some(function (x) { return /\.ppt$/i.test(x.name); }) ? 'Old .ppt files are not supported. Open the file in PowerPoint and save it as .pptx first.' : 'Please choose a PowerPoint file (.pptx).', 'warning'); return; }
    if (f.size > 150 * 1024 * 1024) { showToast('This file is too large (over 150 MB).', 'warning'); return; }
    if (typeof PDFLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var b = await f.arrayBuffer(), P = await FXPptx.load(b);
      file = f; buf = b;
      info.textContent = f.name + ' (' + formatBytes(f.size) + ', ' + P.slides.length + ' slide' + (P.slides.length === 1 ? '' : 's') + ')';
      bar.classList.add('hidden'); setStatus('');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      console.error(err);
      showToast('Could not read this file. It may be damaged, password-protected or not a real .pptx file.', 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (!buf || busy) return;
    busy = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Converting...';
    var width = parseInt(qSel.value, 10) || 1600;
    try {
      var P = await FXPptx.load(buf.slice(0)), doc = await PDFLib.PDFDocument.create(), font = await doc.embedFont(PDFLib.StandardFonts.Helvetica), n = 0, hiddenSkipped = 0, textWords = 0;
      for (var i = 0; i < P.slides.length; i++) {
        setStatus('Drawing slide ' + (i + 1) + ' of ' + P.slides.length + '...'); prog(i / P.slides.length);
        if (!hid.checked) { var sd = await P.text(P.slides[i]); if (sd && sd.documentElement.getAttribute('show') === '0') { hiddenSkipped++; continue; } }
        var r = await FXPptx.renderSlide(P, i, width);
        var blob = await new Promise(function (res) { r.canvas.toBlob(res, 'image/jpeg', 0.9); });
        var img = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        var page = doc.addPage([P.W, P.H]); page.drawImage(img, { x: 0, y: 0, width: P.W, height: P.H });
        if (r.words.length) textWords += FXOcr.addTextLayer(PDFLib, doc, page, font, r.words, r.canvas.width, r.canvas.height, { u: 0, v: 0, w: P.W, h: P.H });
        r.canvas.width = r.canvas.height = 1; n++;
        await new Promise(function (res) { setTimeout(res, 0); });
      }
      prog(1);
      if (!n) { setStatus('There were no slides to convert.', 'error'); return; }
      var out = await doc.save(), u = P.unsupported, miss = [];
      if (u.chart) miss.push(u.chart + ' chart' + (u.chart > 1 ? 's' : '')); if (u.smartart) miss.push(u.smartart + ' SmartArt graphic' + (u.smartart > 1 ? 's' : '')); if (u.media) miss.push(u.media + ' video, audio or other object' + (u.media > 1 ? 's' : '')); if (u.ole) miss.push(u.ole + ' embedded object' + (u.ole > 1 ? 's' : '')); if (u.image) miss.push(u.image + ' picture' + (u.image > 1 ? 's' : '') + ' in a format the browser cannot show');
      offerDownload(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-fixlytools.pdf');
      setStatus('Done. Your PDF has ' + n + ' page' + (n === 1 ? '' : 's') + '.' + (hiddenSkipped ? ' ' + hiddenSkipped + ' hidden slide' + (hiddenSkipped > 1 ? 's were' : ' was') + ' left out.' : '') + (miss.length ? ' Not drawn: ' + miss.join(', ') + '.' : '') + ' Each slide is saved as a picture, so please look through the file: fonts, spacing and special effects can differ from PowerPoint.', miss.length ? 'error' : 'ok');
      showToast('PDF created. Your PowerPoint file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      setStatus('Something went wrong while drawing the slides. The file may use features this tool cannot read.', 'error');
    } finally { busy = false; btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { file = null; buf = null; setStatus(''); bar.classList.add('hidden'); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); });
});

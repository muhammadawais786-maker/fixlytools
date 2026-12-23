// Fixlytools - Image to Text (OCR). Tesseract.js runs fully in the browser; nothing is uploaded.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var DIR = '/assets/vendor/tesseract/';
  var dz = $('dropzone'), fileInput = $('file-input'), work = $('work'), errBox = $('ocr-err');
  var prev = $('ocr-prev'), out = $('ocr-out'), prog = $('ocr-prog'), bar = $('ocr-bar'), ptext = $('ocr-ptext'), meta = $('ocr-meta');
  var worker = null, workerP = null, busy = false, fileName = 'text', curUrl = null;

  function show(el, on) { el.classList.toggle('hidden', !on); }
  function setProg(p, t) { show(prog, true); bar.style.width = Math.max(0, Math.min(100, p)) + '%'; if (t) ptext.textContent = t; }
  function showError(m) { errBox.textContent = m; show(errBox, true); show(prog, false); }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('Could not load the OCR engine. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
  }
  var stage = 0;
  function logger(m) {
    if (!m || typeof m.progress !== 'number') return;
    var s = m.status || '';
    if (/core/.test(s)) setProg(5 + m.progress * 15, 'Loading OCR engine...');
    else if (/language/.test(s)) setProg(20 + m.progress * 20, 'Loading English language data...');
    else if (/initializ/.test(s)) setProg(40 + m.progress * 10, 'Starting...');
    else if (/recogniz/.test(s)) setProg(50 + m.progress * 50, 'Reading text... ' + Math.round(m.progress * 100) + '%');
  }
  function getWorker() {
    if (worker) return Promise.resolve(worker);
    if (workerP) return workerP;
    setProg(3, 'Loading OCR engine... (first time only)');
    workerP = (window.Tesseract ? Promise.resolve() : loadScript(DIR + 'tesseract.min.js')).then(function () {
      return Tesseract.createWorker('eng', 1, {
        workerPath: DIR + 'worker.min.js',
        corePath: DIR,
        langPath: DIR + 'lang',
        workerBlobURL: false,
        gzip: true,
        logger: logger
      });
    }).then(function (w) {
      return w.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '1' }).then(function () { worker = w; return w; });
    });
    workerP.catch(function () { workerP = null; });
    return workerP;
  }

  function prepare(bmp) {
    var w = bmp.width, h = bmp.height, mx = Math.max(w, h), s = 1;
    if (mx > 3500) s = 3500 / mx;
    else if (mx < 1400) s = Math.min(2, 1400 / mx);
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    var x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); // transparent PNGs become white
    x.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }

  function handle(file) {
    if (busy || !file) return;
    if (!/^image\/(jpeg|png|webp|bmp|gif)$/.test(file.type)) { showError('Please choose a JPG, PNG or WebP image.'); return; }
    if (file.size > 30 * 1048576) { showError('This image is larger than 30 MB. Please use a smaller one.'); return; }
    busy = true; show(errBox, false); show(dz, false); show(work, true); out.value = ''; meta.textContent = ''; setBtns(false);
    fileName = (file.name || 'text').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'text';
    if (curUrl) URL.revokeObjectURL(curUrl);
    curUrl = URL.createObjectURL(file); prev.src = curUrl;
    setProg(1, 'Reading image...');
    var bmp;
    (window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); }) : Promise.reject(new Error('Your browser is too old for this tool.')))
      .then(function (b) { bmp = b; return getWorker(); })
      .then(function (w) { var c = prepare(bmp); return w.recognize(c); })
      .then(function (r) {
        var t = (r.data.text || '').replace(/\s+$/, '');
        out.value = t;
        var words = t ? t.split(/\s+/).length : 0;
        meta.textContent = t ? words + ' words · ' + t.length + ' characters · confidence ' + Math.round(r.data.confidence) + '%' : '';
        if (!t) showError('No text was found in this image. Try a sharper, higher-resolution picture.');
        show(prog, false); setBtns(!!t);
      })
      .catch(function (e) {
        console.error(e);
        showError('Something went wrong: ' + ((e && e.message) || e));
        show(work, false); show(dz, true);
      })
      .then(function () { busy = false; if (bmp && bmp.close) bmp.close(); });
  }

  function setBtns(on) { ['ocr-copy', 'ocr-txt'].forEach(function (id) { $(id).disabled = !on; }); }
  $('ocr-copy').addEventListener('click', function () {
    var b = this, t = out.value;
    var done = function () { var o = b.innerHTML; b.innerHTML = '<i class="fa-solid fa-check"></i> Copied'; setTimeout(function () { b.innerHTML = o; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { out.select(); document.execCommand('copy'); done(); });
    else { out.select(); document.execCommand('copy'); done(); }
  });
  $('ocr-txt').addEventListener('click', function () {
    var u = URL.createObjectURL(new Blob([out.value], { type: 'text/plain;charset=utf-8' })), a = document.createElement('a');
    a.href = u; a.download = fileName + '.txt'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 3000);
  });
  $('ocr-new').addEventListener('click', function () { show(work, false); show(dz, true); show(errBox, false); fileInput.value = ''; });

  dz.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { handle(fileInput.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag-active'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag-active'); }); });
  dz.addEventListener('drop', function (e) { handle(e.dataTransfer.files[0]); });
  document.addEventListener('paste', function (e) {
    if (e.target && /^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
    var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f) handle(f);
  });
})();

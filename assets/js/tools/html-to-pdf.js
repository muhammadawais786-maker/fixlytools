// Fixlytools - HTML to PDF / Image - sanitizes the HTML, draws it with an SVG image on a canvas, then saves PDF, PNG or JPG. Runs in the browser.
document.addEventListener('DOMContentLoaded', function () {
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), btn = document.getElementById('hp-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('hp-status');
  var code = document.getElementById('hp-code'), outSel = document.getElementById('hp-out'), widthSel = document.getElementById('hp-width'), pageSel = document.getElementById('hp-page'), pasteBtn = document.getElementById('hp-paste'), sampleBtn = document.getElementById('hp-sample'), prev = document.getElementById('hp-prev');
  var BTN = '<i class="fa-solid fa-file-export"></i> Convert &amp; Download';
  var NS = 'http://www.w3.org/1999/xhtml', fname = 'page', prevUrl = null;
  var SAMPLE = '<style>\n  h1 { color: #4f46e5; }\n  table { border-collapse: collapse; }\n  td, th { border: 1px solid #94a3b8; padding: 6px 12px; }\n</style>\n<h1>Invoice #1024</h1>\n<p>Thank you for your order. Details are below.</p>\n<table>\n  <tr><th>Item</th><th>Qty</th><th>Price</th></tr>\n  <tr><td>Notebook</td><td>2</td><td>$6.00</td></tr>\n  <tr><td>Pen set</td><td>1</td><td>$4.50</td></tr>\n</table>\n<p><strong>Total: $10.50</strong></p>';

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function showWork(name) { fname = name || 'page'; pdfInfo.textContent = name ? name + ' loaded' : 'HTML code'; dropzone.classList.add('hidden'); pasteBtn.parentNode.classList.add('hidden'); workspace.classList.remove('hidden'); }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.html?$/i.test(x.name) || x.type === 'text/html'; });
    if (!f) { showToast('Please choose an HTML file (.html or .htm).', 'warning'); return; }
    if (f.size > 5 * 1024 * 1024) { showToast('This file is larger than 5 MB. Please use a smaller HTML file.', 'warning'); return; }
    code.value = await f.text(); setStatus(''); showWork(baseName(f.name));
  }
  setupDropzone(dropzone, fileInput, handleFiles);
  pasteBtn.addEventListener('click', function () { code.value = ''; setStatus(''); showWork(''); code.focus(); });
  sampleBtn.addEventListener('click', function () { code.value = SAMPLE; code.focus(); });

  // Remove everything that could run code or load things from other sites, then return the style text and the body markup
  function clean(html) {
    var d = new DOMParser().parseFromString(html, 'text/html');
    d.querySelectorAll('script,iframe,frame,object,embed,link,meta,base,noscript,audio,video,source,form').forEach(function (e) { e.remove(); });
    d.querySelectorAll('*').forEach(function (e) {
      Array.prototype.slice.call(e.attributes).forEach(function (a) {
        var n = a.name.toLowerCase(), v = (a.value || '').trim().toLowerCase();
        if (n.indexOf('on') === 0 || ((n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action') && /^(javascript|vbscript):/.test(v))) e.removeAttribute(a.name);
      });
      if (e.tagName === 'A') e.removeAttribute('href');
    });
    var css = '';
    d.querySelectorAll('style').forEach(function (s) { css += s.textContent + '\n'; s.remove(); });
    // @import and url() to other websites cannot load inside the picture, and external addresses would only break the layout
    css = css.replace(/@import[^;]*;/gi, '').replace(/(^|[\s,{}>+~])(body|html)(?![\w-])/gi, '$1.fx-root');
    return { css: css, body: d.body, hasExternal: !!d.querySelector('img[src^="http"],img[src^="//"]') };
  }
  function baseCss(w) { return '.fx-root{box-sizing:border-box;width:' + w + 'px;padding:16px;background:#fff;color:#111;font:16px/1.45 Arial,Helvetica,sans-serif;display:flow-root;overflow:hidden}.fx-root *{box-sizing:border-box}.fx-root img{max-width:100%}'; }

  async function measure(c, w) {
    var host = document.createElement('div'); host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + w + 'px;visibility:hidden;pointer-events:none';
    var sh = host.attachShadow({ mode: 'open' }), st = document.createElement('style'); st.textContent = baseCss(w) + c.css; sh.appendChild(st);
    var root = document.createElement('div'); root.className = 'fx-root';
    Array.prototype.slice.call(c.body.childNodes).forEach(function (n) { root.appendChild(document.importNode(n, true)); });
    sh.appendChild(root); document.body.appendChild(host);
    var imgs = Array.prototype.slice.call(root.querySelectorAll('img'));
    await Promise.all(imgs.map(function (im) { return im.complete ? 0 : new Promise(function (r) { im.onload = im.onerror = r; setTimeout(r, 3000); }); }));
    var h = Math.ceil(root.getBoundingClientRect().height); host.remove();
    return Math.max(h, 40);
  }
  async function draw(c, w, h, scale) {
    var root = document.createElementNS(NS, 'div'); root.setAttribute('class', 'fx-root');
    var st = document.createElementNS(NS, 'style'); st.textContent = baseCss(w) + c.css; root.appendChild(st);
    Array.prototype.slice.call(c.body.childNodes).forEach(function (n) { root.appendChild(document.importNode(n, true)); });
    var inner = new XMLSerializer().serializeToString(root);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject x="0" y="0" width="100%" height="100%">' + inner + '</foreignObject></svg>';
    var img = new Image();
    await new Promise(function (res, rej) { img.onload = res; img.onerror = function () { rej(new Error('render')); }; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    var cv = document.createElement('canvas'); cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
    var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
    return cv;
  }
  function toBlob(cv, type, q) { return new Promise(function (r) { cv.toBlob(r, type, q); }); }

  btn.addEventListener('click', async function () {
    var html = code.value;
    if (!html.trim()) { setStatus('Paste some HTML code or choose an HTML file first.', 'error'); code.focus(); return; }
    if (typeof PDFLib === 'undefined' && outSel.value === 'pdf') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Converting...';
    setStatus('Drawing your page...');
    try {
      var w = +widthSel.value, c = clean(html), h = await measure(c, w);
      if (h > 20000) { h = 20000; }
      var scale = Math.max(0.5, Math.min(2, Math.sqrt(100e6 / (w * h)), 30000 / h)), cv = await draw(c, w, h, scale), out = outSel.value, blob, name;
      if (out === 'png' || out === 'jpg') {
        blob = await toBlob(cv, out === 'png' ? 'image/png' : 'image/jpeg', 0.92); name = fname + '-fixlytools.' + out;
      } else {
        var doc = await PDFLib.PDFDocument.create(), ps = pageSel.value, PW = ps === 'letter' ? 612 : 595.3, PH = ps === 'letter' ? 792 : 841.9, k = PW / cv.width;
        if (ps === 'long') { var lh = Math.min(14400, cv.height * k); var im = await doc.embedJpg(new Uint8Array(await (await toBlob(cv, 'image/jpeg', 0.92)).arrayBuffer())); doc.addPage([PW, lh]).drawImage(im, { x: 0, y: 0, width: PW, height: cv.height * k > 14400 ? 14400 : cv.height * k }); }
        else {
          var slice = Math.floor(PH / k), pages = Math.ceil(cv.height / slice);
          for (var p = 0; p < pages; p++) {
            var sh = Math.min(slice, cv.height - p * slice), sc = document.createElement('canvas'); sc.width = cv.width; sc.height = sh;
            var sx = sc.getContext('2d'); sx.fillStyle = '#fff'; sx.fillRect(0, 0, sc.width, sh); sx.drawImage(cv, 0, p * slice, cv.width, sh, 0, 0, cv.width, sh);
            var jim = await doc.embedJpg(new Uint8Array(await (await toBlob(sc, 'image/jpeg', 0.92)).arrayBuffer()));
            doc.addPage([PW, PH]).drawImage(jim, { x: 0, y: PH - sh * k, width: PW, height: sh * k }); sc.width = sc.height = 1;
          }
        }
        blob = new Blob([await doc.save()], { type: 'application/pdf' }); name = fname + '-fixlytools.pdf';
      }
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      var pb = await toBlob(cv, 'image/png'); prevUrl = URL.createObjectURL(pb); prev.src = prevUrl; prev.classList.remove('hidden');
      downloadBlob(blob, name);
      setStatus('Done. Your ' + (out === 'pdf' ? 'PDF' : out.toUpperCase() + ' image') + ' has downloaded.' + (out === 'pdf' ? ' The pages are pictures, so the text cannot be selected.' : '') + (c.hasExternal ? ' Pictures that load from other websites cannot be included; use pictures embedded in the code (data: addresses).' : ''), 'ok');
      showToast('File created. Nothing was uploaded.', 'success');
    } catch (err) {
      console.error(err);
      setStatus('The page could not be drawn. Please check that the HTML code is complete and not too large.', 'error');
    } finally { btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { code.value = ''; setStatus(''); prev.classList.add('hidden'); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); pasteBtn.parentNode.classList.remove('hidden'); });
});

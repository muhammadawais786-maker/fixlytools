// Fixlytools - AI Summarizer. Reads a PDF in the browser (or pasted text) and summarizes it with Workers AI through /api/ai.
document.addEventListener('DOMContentLoaded', function () {
  var MAX_CHARS = 30000, PART = 5000, SINGLE = 6000;
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var info = document.getElementById('pdf-info'), resetBtn = document.getElementById('reset-btn'), pasteBtn = document.getElementById('as-paste');
  var txt = document.getElementById('as-text'), count = document.getElementById('as-count'), btn = document.getElementById('as-btn'), status = document.getElementById('as-status');
  var selLen = document.getElementById('as-length'), selFmt = document.getElementById('as-format'), selLang = document.getElementById('as-lang');
  var outWrap = document.getElementById('as-outwrap'), out = document.getElementById('as-out'), copyBtn = document.getElementById('as-copy'), dlBtn = document.getElementById('as-dl');
  var BTN = '<i class="fa-solid fa-wand-magic-sparkles"></i> Summarize';
  var fname = 'summary', busy = false;

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function updateCount() {
    var n = txt.value.length;
    count.textContent = n.toLocaleString('en-US') + ' characters' + (n > MAX_CHARS ? ' - only the first ' + MAX_CHARS.toLocaleString('en-US') + ' will be summarized' : '');
  }
  function show() { dropzone.classList.add('hidden'); workspace.classList.remove('hidden'); }
  txt.addEventListener('input', updateCount);

  pasteBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    fname = 'summary'; info.textContent = 'Pasted text'; txt.value = ''; updateCount(); outWrap.classList.add('hidden'); setStatus('');
    show(); txt.focus();
  });

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.pdf$/i.test(x.name) || x.type === 'application/pdf'; });
    if (!f) { showToast('Please choose a PDF file, or paste your text instead.', 'warning'); return; }
    if (f.size > 60 * 1024 * 1024) { showToast('This PDF is too large (over 60 MB).', 'warning'); return; }
    show(); outWrap.classList.add('hidden'); txt.value = ''; updateCount();
    info.textContent = f.name + ' (' + formatBytes(f.size) + ')'; fname = baseName(f.name);
    btn.disabled = true;
    try {
      var r = await FXAI.pdfText(f, function (p, n) { setStatus('Reading page ' + p + ' of ' + n + '...'); });
      if (r.empty) { setStatus('This PDF has no selectable text. It is probably a scan. Run it through "PDF to Text (OCR)" first, then paste the text here.', 'error'); return; }
      txt.value = r.text; updateCount();
      setStatus(r.pages + ' page' + (r.pages === 1 ? '' : 's') + ' read. You can edit or shorten the text below before summarizing.' + (r.text.length > MAX_CHARS ? ' The document is long, so only the first ' + MAX_CHARS.toLocaleString('en-US') + ' characters will be used.' : ''), r.text.length > MAX_CHARS ? '' : 'ok');
    } catch (err) {
      console.error(err);
      setStatus('Could not read this PDF. It may be damaged or password-protected.', 'error');
    } finally { btn.disabled = false; }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (busy) return;
    var text = txt.value.replace(/\r/g, '').trim().slice(0, MAX_CHARS);
    if (text.length < 80) { setStatus('Please add at least a few sentences of text (80 characters or more).', 'error'); return; }
    busy = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Summarizing...';
    outWrap.classList.add('hidden');
    var opts = { length: selLen.value, format: selFmt.value, lang: selLang.value };
    try {
      var result;
      if (text.length <= SINGLE) {
        setStatus('Summarizing...');
        var r = await FXAI.postRetry('/api/ai', { task: 'summarize', text: text, length: opts.length, format: opts.format, lang: opts.lang });
        if (!r.ok) throw r;
        result = r.data.result;
      } else {
        var parts = FXAI.chunk(text, PART), partial = [];
        for (var i = 0; i < parts.length; i++) {
          setStatus('Reading part ' + (i + 1) + ' of ' + parts.length + '...');
          var pr = await FXAI.postRetry('/api/ai', { task: 'summarize', text: parts[i], length: 'medium', format: 'paragraph', lang: 'same' });
          if (!pr.ok) throw pr;
          partial.push(pr.data.result);
        }
        setStatus('Combining the parts into one summary...');
        var joined = partial.join('\n\n');
        if (joined.length > 9000) joined = joined.slice(0, 9000);
        var cr = await FXAI.postRetry('/api/ai', { task: 'summarize_combine', text: joined, length: opts.length, format: opts.format, lang: opts.lang });
        if (!cr.ok) throw cr;
        result = cr.data.result;
      }
      out.value = result; outWrap.classList.remove('hidden');
      setStatus('Done. AI summaries can contain mistakes, so please check important facts against the original.', 'ok');
    } catch (e) {
      console.error(e);
      setStatus(FXAI.errorMessage(e && e.error), 'error');
    } finally { busy = false; btn.disabled = false; btn.innerHTML = BTN; }
  });

  copyBtn.addEventListener('click', async function () {
    try { await navigator.clipboard.writeText(out.value); showToast('Summary copied.', 'success'); }
    catch (e) { out.select(); try { document.execCommand('copy'); showToast('Summary copied.', 'success'); } catch (e2) { showToast('Could not copy. Please select the text and copy it.', 'warning'); } }
  });
  dlBtn.addEventListener('click', function () { downloadBlob(new Blob([out.value], { type: 'text/plain;charset=utf-8' }), fname + '-summary-fixlytools.txt'); });
  resetBtn.addEventListener('click', function () { txt.value = ''; updateCount(); outWrap.classList.add('hidden'); setStatus(''); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); fileInput.value = ''; });
  updateCount();
});

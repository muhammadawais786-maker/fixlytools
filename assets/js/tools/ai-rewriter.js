// Fixlytools - AI Rewriter. Pasted text is rewritten with Workers AI through /api/ai.
document.addEventListener('DOMContentLoaded', function () {
  var MAX_CHARS = 10000, PART = 3000;
  var txt = document.getElementById('rw-text'), count = document.getElementById('rw-count'), mode = document.getElementById('rw-mode');
  var btn = document.getElementById('rw-btn'), status = document.getElementById('rw-status'), outWrap = document.getElementById('rw-outwrap'), out = document.getElementById('rw-out');
  var copyBtn = document.getElementById('rw-copy'), dlBtn = document.getElementById('rw-dl'), againBtn = document.getElementById('rw-again'), clearBtn = document.getElementById('rw-clear');
  var BTN = '<i class="fa-solid fa-pen-nib"></i> Rewrite Text';
  var busy = false;
  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function updateCount() {
    var n = txt.value.length;
    count.textContent = n.toLocaleString('en-US') + ' / ' + MAX_CHARS.toLocaleString('en-US') + ' characters' + (n > MAX_CHARS ? ' - the text is too long, only the first part will be rewritten' : '');
  }
  txt.addEventListener('input', updateCount);

  btn.addEventListener('click', async function () {
    if (busy) return;
    var text = txt.value.replace(/\r/g, '').trim().slice(0, MAX_CHARS);
    if (text.length < 20) { setStatus('Please paste or type some text first (at least 20 characters).', 'error'); return; }
    busy = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Rewriting...';
    outWrap.classList.add('hidden');
    try {
      var parts = FXAI.chunk(text, PART), res = [];
      for (var i = 0; i < parts.length; i++) {
        setStatus(parts.length > 1 ? 'Rewriting part ' + (i + 1) + ' of ' + parts.length + '...' : 'Rewriting...');
        var r = await FXAI.postRetry('/api/ai', { task: 'rewrite', text: parts[i], mode: mode.value });
        if (!r.ok) throw r;
        res.push(r.data.result);
      }
      out.value = res.join('\n\n'); outWrap.classList.remove('hidden');
      setStatus('Done. Please read the result and check that the meaning is still right before you use it.', 'ok');
    } catch (e) {
      console.error(e);
      setStatus(FXAI.errorMessage(e && e.error), 'error');
    } finally { busy = false; btn.disabled = false; btn.innerHTML = BTN; }
  });
  copyBtn.addEventListener('click', async function () {
    try { await navigator.clipboard.writeText(out.value); showToast('Text copied.', 'success'); }
    catch (e) { out.select(); try { document.execCommand('copy'); showToast('Text copied.', 'success'); } catch (e2) { showToast('Could not copy. Please select the text and copy it.', 'warning'); } }
  });
  dlBtn.addEventListener('click', function () { downloadBlob(new Blob([out.value], { type: 'text/plain;charset=utf-8' }), 'rewritten-text-fixlytools.txt'); });
  againBtn.addEventListener('click', function () { txt.value = out.value; updateCount(); outWrap.classList.add('hidden'); setStatus('The result was moved to the input box. Pick a style and rewrite again.'); txt.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  clearBtn.addEventListener('click', function () { txt.value = ''; updateCount(); outWrap.classList.add('hidden'); setStatus(''); txt.focus(); });
  updateCount();
});

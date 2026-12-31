// Fixlytools - shared helpers for the AI text tools (PDF text reading, text chunks, calls to /api/ai and /api/translate)
(function (W) {
  'use strict';
  var PDF_WORKER = '/assets/vendor/pdfjs/pdf.worker.min.js';

  // Reads the selectable text of a PDF. Returns { text, pages, empty }.
  async function pdfText(file, onProgress) {
    if (typeof pdfjsLib === 'undefined') throw new Error('nopdfjs');
    if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
    var pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    var out = [];
    for (var p = 1; p <= pdf.numPages; p++) {
      if (onProgress) onProgress(p, pdf.numPages);
      var page = await pdf.getPage(p), tc = await page.getTextContent();
      var lines = [], cur = null;
      tc.items.forEach(function (it) {
        if (typeof it.str !== 'string') return;
        var y = it.transform ? it.transform[5] : 0, h = Math.abs(it.height || (it.transform && it.transform[3]) || 10) || 10;
        if (!cur || Math.abs(cur.y - y) > h * 0.5) { cur = { y: y, h: h, s: '' }; lines.push(cur); }
        cur.s += it.str + (it.hasEOL ? ' ' : '');
      });
      var txt = '', prev = null;
      lines.forEach(function (l) {
        var s = l.s.replace(/\s+/g, ' ').trim();
        if (!s) return;
        if (prev === null) txt = s;
        else {
          var gap = Math.abs(prev.y - l.y);
          if (gap > prev.h * 1.9) txt += '\n\n' + s;
          else if (/[-\u00AD]$/.test(txt) && /^[a-z]/.test(s)) txt = txt.replace(/[-\u00AD]$/, '') + s;
          else txt += ' ' + s;
        }
        prev = l;
      });
      out.push(txt);
      page.cleanup();
    }
    pdf.destroy && pdf.destroy();
    var all = out.join('\n\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { text: all, pages: out.length, empty: all.replace(/\s/g, '').length < 20 };
  }

  // Splits text into chunks of at most max characters, preferring paragraph, then sentence, then word boundaries.
  function chunk(text, max) {
    var paras = text.split(/\n{2,}/), chunks = [], cur = '';
    function push() { if (cur.trim()) chunks.push(cur.trim()); cur = ''; }
    function pieces(par) {
      if (par.length <= max) return [par];
      var parts = par.split(/(?<=[.!?\u061F\u06D4\u3002])\s+/), res = [], c = '';
      parts.forEach(function (s) {
        while (s.length > max) { var cut = s.lastIndexOf(' ', max); if (cut < max * 0.4) cut = max; if (c) { res.push(c); c = ''; } res.push(s.slice(0, cut)); s = s.slice(cut).trim(); }
        if ((c + ' ' + s).length > max) { if (c) res.push(c); c = s; } else c = c ? c + ' ' + s : s;
      });
      if (c) res.push(c);
      return res;
    }
    paras.forEach(function (par) {
      par = par.replace(/\s*\n\s*/g, ' ').trim();
      if (!par) return;
      pieces(par).forEach(function (pc) {
        if (cur && (cur.length + pc.length + 2) > max) push();
        cur += (cur ? '\n\n' : '') + pc;
      });
    });
    push();
    return chunks;
  }

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // POST json to an /api path. Returns { ok, data, error } where error is a short code.
  async function post(url, body) {
    var res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { return { ok: false, error: 'network' }; }
    var data = null;
    try { data = await res.json(); } catch (e) { /* not json */ }
    if (res.ok && data) return { ok: true, data: data };
    var code = data && data.error ? data.error : (res.status === 404 ? 'not_configured' : (res.status === 429 ? 'daily_limit' : 'upstream'));
    return { ok: false, error: code, status: res.status };
  }

  // Same, with up to 2 retries for temporary errors (not for the daily limit).
  async function postRetry(url, body) {
    var r;
    for (var i = 0; i < 3; i++) {
      r = await post(url, body);
      if (r.ok || r.error === 'daily_limit' || r.error === 'busy' || r.error === 'not_configured' || r.error === 'bad_text' || r.error === 'forbidden') return r;
      await sleep(900 * (i + 1));
    }
    return r;
  }

  function errorMessage(code) {
    switch (code) {
      case 'daily_limit': return 'The free daily AI limit of Fixlytools has been reached. It resets every day at 00:00 UTC (05:00 in Pakistan, 00:00 in London). Please try again later.';
      case 'busy': return 'Too many requests from your connection today. Please try again tomorrow.';
      case 'network': return 'Could not reach the server. Please check your internet connection and try again.';
      case 'not_configured': return 'The AI service is not available right now. Please try again later.';
      default: return 'The AI service did not answer. Please wait a moment and try again.';
    }
  }

  W.FXAI = { pdfText: pdfText, chunk: chunk, post: post, postRetry: postRetry, errorMessage: errorMessage, sleep: sleep };
})(window);

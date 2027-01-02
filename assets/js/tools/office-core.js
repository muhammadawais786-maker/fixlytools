// Fixlytools - shared helpers for the "PDF to Word / Excel / PowerPoint" tools.
// Reads a PDF with pdf.js in the browser and writes .docx / .xlsx / .pptx files by hand (no server).
(function (root) {
  'use strict';
  var enc = new TextEncoder();

  // ---------- zip writer (stored, no compression) ----------
  var crcT = null;
  function crc32(u8) {
    if (!crcT) { crcT = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } }
    var x = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) x = crcT[(x ^ u8[i]) & 255] ^ (x >>> 8); return (x ^ 0xFFFFFFFF) >>> 0;
  }
  function u16(n) { return [n & 255, (n >> 8) & 255]; }
  function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
  // files: [{ name, data: string | Uint8Array }]
  function makeZip(files, mime) {
    var parts = [], central = [], off = 0;
    files.forEach(function (f) {
      var nm = enc.encode(f.name), d = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(d);
      var lh = new Uint8Array([0x50, 0x4b, 3, 4].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(d.length), u32(d.length), u16(nm.length), u16(0)));
      parts.push(lh, nm, d);
      central.push(new Uint8Array([0x50, 0x4b, 1, 2].concat(u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(d.length), u32(d.length), u16(nm.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), nm);
      off += lh.length + nm.length + d.length;
    });
    var csz = 0; central.forEach(function (c) { csz += c.length; });
    var end = new Uint8Array([0x50, 0x4b, 5, 6].concat(u16(0), u16(0), u16(files.length), u16(files.length), u32(csz), u32(off), u16(0)));
    return new Blob(parts.concat(central, [end]), { type: mime });
  }
  function xesc(t) { return String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // ---------- PDF reading ----------
  var OCR_DIR = '/assets/vendor/tesseract/', ocrWorker = null;
  function loadScript(src) {
    return new Promise(function (res, rej) { var el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = function () { rej(new Error('Could not load the OCR engine.')); }; document.head.appendChild(el); });
  }
  async function getOcr() {
    if (ocrWorker) return ocrWorker;
    if (!root.Tesseract) await loadScript(OCR_DIR + 'tesseract.min.js');
    var w = await root.Tesseract.createWorker('eng', 1, { workerPath: OCR_DIR + 'worker.min.js', corePath: OCR_DIR, langPath: OCR_DIR + 'lang', workerBlobURL: false, gzip: true });
    await w.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '1' });
    ocrWorker = w; return w;
  }
  async function ocrLines(page, vp0) {
    var S = 2, vp = page.getViewport({ scale: S });
    var cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: cx, viewport: vp }).promise;
    var w = await getOcr(), res = await w.recognize(cv), out = [];
    var lines = res.data.lines || (res.data.blocks ? res.data.blocks.flatMap(function (b) { return b.paragraphs.flatMap(function (p) { return p.lines; }); }) : []);
    lines.forEach(function (l) {
      var text = (l.text || '').replace(/\s+/g, ' ').trim(); if (!text) return;
      var h = (l.bbox.y1 - l.bbox.y0) / S, size = Math.max(4, Math.round(h * 0.75 * 2) / 2);
      out.push({ text: text, x: l.bbox.x0 / S, x2: l.bbox.x1 / S, y: (cv.height - l.bbox.y1) / S, size: size, runs: [{ text: text, bold: false, italic: false, size: size }], cells: [{ text: text, x: l.bbox.x0 / S, x2: l.bbox.x1 / S }] });
    });
    cv.width = cv.height = 1; return out;
  }

  async function fontFlags(page, items) {
    var flags = {}, ids = {};
    items.forEach(function (it) { if (it && it.fontName) ids[it.fontName] = 1; });
    try { await page.getOperatorList(); } catch (e) { /* ignore */ }
    Object.keys(ids).forEach(function (id) {
      try {
        var f = page.commonObjs.get(id); if (!f || !f.name) return;
        flags[id] = { bold: !!f.bold || /bold|black|heavy|semibold|demi/i.test(f.name), italic: !!f.italic || /italic|oblique/i.test(f.name) };
      } catch (e) { /* font not ready */ }
    });
    return flags;
  }

  // text items -> lines: [{text,x,x2,y,size,runs:[{text,bold,italic,size}],cells:[{text,x,x2}]}]
  function itemsToLines(items, flags) {
    var list = [];
    items.forEach(function (raw) {
      if (!raw || typeof raw.str !== 'string' || !raw.str.trim().length || !Array.isArray(raw.transform)) return;
      var size = Math.abs(raw.transform[3]) || Math.abs(raw.height) || 10;
      var fl = flags[raw.fontName] || {};
      list.push({ str: raw.str, x: raw.transform[4], y: raw.transform[5], w: Math.abs(raw.width) || 0, size: size, bold: !!fl.bold, italic: !!fl.italic });
    });
    list.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    var groups = [], cur = null;
    list.forEach(function (it) {
      var tol = Math.max(1.5, 0.45 * it.size);
      if (cur && Math.abs(it.y - cur.y) <= tol) cur.items.push(it); else { cur = { y: it.y, items: [it] }; groups.push(cur); }
    });
    var out = [];
    groups.forEach(function (g) {
      g.items.sort(function (a, b) { return a.x - b.x; });
      var runs = [], cells = [], text = '', prevEnd = null, cell = null, bySize = {};
      g.items.forEach(function (it) {
        var gap = prevEnd === null ? 0 : it.x - prevEnd;
        // an index column ("1", "10", "25") sits closer to its text than normal columns do, so use a lower limit right after it
        var afterIndex = cells.length === 1 && /^\d{1,3}$/.test(cells[0].text.trim());
        var newCell = prevEnd !== null && gap > it.size * (afterIndex ? 0.9 : 1.9);
        var sp = prevEnd !== null && !newCell && gap > it.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(it.str);
        if (newCell || !cell) { cell = { text: '', x: it.x, x2: it.x + it.w }; cells.push(cell); }
        var add = (sp ? ' ' : '') + it.str;
        cell.text += add; cell.x2 = it.x + it.w;
        if (newCell) text += '\t'; text += add;
        var last = runs[runs.length - 1], sz = Math.round(it.size * 2) / 2;
        if (newCell) { runs.push({ text: '\t', bold: false, italic: false, size: sz }); last = null; }
        if (last && last.bold === it.bold && last.italic === it.italic && last.size === sz && last.text !== '\t') last.text += add;
        else runs.push({ text: add, bold: it.bold, italic: it.italic, size: sz });
        bySize[sz] = (bySize[sz] || 0) + it.str.trim().length;
        prevEnd = it.x + it.w;
      });
      cells.forEach(function (c) { c.text = c.text.replace(/\s+/g, ' ').trim(); });
      var t = text.replace(/[ ]+/g, ' ').trim(); if (!t) return;
      runs[0].text = runs[0].text.replace(/^\s+/, '');
      var size = 0, best = -1; Object.keys(bySize).forEach(function (s) { if (bySize[s] > best) { best = bySize[s]; size = +s; } });
      out.push({ text: t.replace(/\t/g, ' '), x: g.items[0].x, x2: prevEnd, y: g.y, size: size, runs: runs, cells: cells.filter(function (c) { return c.text; }) });
    });
    return out;
  }

  // pdf: pdf.js document. opts: {pages:[1..n], ocr:true, onProgress(i,n,msg)}
  async function extractPdf(pdf, opts) {
    opts = opts || {};
    var nums = opts.pages && opts.pages.length ? opts.pages : Array.from({ length: pdf.numPages }, function (_, i) { return i + 1; });
    var pages = [], ocrUsed = 0;
    for (var k = 0; k < nums.length; k++) {
      if (opts.onProgress) opts.onProgress(k, nums.length, 'Reading page ' + nums[k]);
      var page = await pdf.getPage(nums[k]), vp = page.getViewport({ scale: 1 });
      var tc = await page.getTextContent(), flags = await fontFlags(page, tc.items);
      var lines = itemsToLines(tc.items, flags), chars = lines.reduce(function (n, l) { return n + l.text.length; }, 0);
      var scanned = false;
      if (chars < 12 && opts.ocr !== false) {
        if (opts.onProgress) opts.onProgress(k, nums.length, 'Page ' + nums[k] + ' looks scanned - reading it with OCR');
        try { lines = await ocrLines(page, vp); scanned = true; ocrUsed++; } catch (e) { console.error(e); }
      }
      pages.push({ num: nums[k], w: vp.width, h: vp.height, lines: lines, scanned: scanned, page: page });
    }
    return { pages: pages, ocrUsed: ocrUsed };
  }

  // ---------- layout: lines -> blocks (headings, paragraphs, lists, tables) ----------
  var BULLET = /^\s*[\u2022\u25CF\u25AA\u25E6\u2023\u2219\u00B7\u25AB\u25A0\u25A1\u2013\u2014*\-\uE000-\uF8FF\u2756\u27A2\u25BA\u25B6]\s*/;
  var NUMBERED = /^\s*(\d{1,3}[.)]|[a-z][.)])\s+/i;
  function median(a) { if (!a.length) return 0; var s = a.slice().sort(function (x, y) { return x - y; }); return s[s.length >> 1]; }
  function bodyInfo(pages) {
    var counts = {}, gaps = [];
    pages.forEach(function (p) {
      p.lines.forEach(function (l, i) {
        counts[l.size] = (counts[l.size] || 0) + l.text.length;
      });
    });
    var body = 10, best = -1; Object.keys(counts).forEach(function (s) { if (counts[s] > best) { best = counts[s]; body = +s; } });
    pages.forEach(function (p) {
      for (var i = 1; i < p.lines.length; i++) { var a = p.lines[i - 1], b = p.lines[i]; if (a.size === body && b.size === body) { var g = a.y - b.y; if (g > 0 && g < body * 3) gaps.push(g); } }
    });
    var sizes = Object.keys(counts).map(Number).filter(function (s) { return s >= body * 1.15; }).sort(function (a, b) { return b - a; });
    var levels = {}; sizes.slice(0, 3).forEach(function (s, i) { levels[s] = i + 1; });
    return { body: body, gap: median(gaps) || body * 1.25, levels: levels };
  }
  function isTabular(l) { return l.cells.length >= 2; }
  function buildTable(rowsLines) {
    // cluster cell start positions into columns
    var xs = []; rowsLines.forEach(function (l) { l.cells.forEach(function (c) { xs.push(c.x); }); });
    xs.sort(function (a, b) { return a - b; });
    var cols = []; xs.forEach(function (x) { var c = cols[cols.length - 1]; if (c && x - c.max <= 7) { c.max = x; c.sum += x; c.n++; } else cols.push({ min: x, max: x, sum: x, n: 1 }); });
    var starts = cols.map(function (c) { return c.min - 3; });
    var rows = rowsLines.map(function (l) {
      var row = starts.map(function () { return ''; });
      l.cells.forEach(function (c) {
        var ci = 0; for (var i = 0; i < starts.length; i++) if (c.x >= starts[i]) ci = i;
        row[ci] = row[ci] ? row[ci] + ' ' + c.text : c.text;
      });
      return row;
    });
    // drop empty columns
    var keep = starts.map(function (_, i) { return rows.some(function (r) { return r[i]; }); });
    return rows.map(function (r) { return r.filter(function (_, i) { return keep[i]; }); });
  }
  function layout(pages) {
    var info = bodyInfo(pages), out = [];
    pages.forEach(function (p) {
      var blocks = [], cur = null, prev = null, i = 0, L = p.lines;
      var minX = Math.min.apply(null, L.map(function (l) { return l.x; }).concat([p.w])), maxX = Math.max.apply(null, L.map(function (l) { return l.x2 || l.x; }).concat([0]));
      while (i < L.length) {
        var l = L[i];
        // table: 2+ consecutive tabular lines with a similar column count
        if (isTabular(l) && i + 1 < L.length && isTabular(L[i + 1])) {
          var j = i, run = [];
          while (j < L.length && isTabular(L[j]) && (j === i || (L[j - 1].y - L[j].y) < info.gap * 3.2)) { run.push(L[j]); j++; }
          // a footer line far below the last row is not part of the table
          if (run.length >= 3) {
            var sp = []; for (var k = 1; k < run.length; k++) sp.push(run[k - 1].y - run[k].y);
            var m = median(sp);
            var mx = median(run.map(function (r) { return r.x; })), ms = median(run.map(function (r) { return r.size; }));
            while (run.length > 2 && ((run[run.length - 2].y - run[run.length - 1].y) > m * 1.25 + 1 || Math.abs(run[run.length - 1].x - mx) > 25 || Math.abs(run[run.length - 1].size - ms) > ms * 0.12)) { run.pop(); j--; }
          }
          if (run.length >= 2) { blocks.push({ type: 'table', rows: buildTable(run) }); cur = null; prev = L[j - 1]; i = j; continue; }
        }
        var gap = prev ? prev.y - l.y : 0, level = info.levels[l.size];
        var heading = !!level && l.text.length <= 160 && !/[,;]$/.test(l.text);
        var bullet = !heading && BULLET.test(l.text) && (/^\s*[\uE000-\uF8FF\u2022\u25CF\u25AA\u25E6\u2023\u2219\u00B7\u25AB\u25A0\u25A1\u2756\u27A2\u25BA\u25B6]/.test(l.text) || /^\s*[\u2013\u2014*\-]\s+\S/.test(l.text)), numbered = !heading && !bullet && NUMBERED.test(l.text);
        var tight = prev && gap <= info.gap * 1.55;
        var capsBold = l.runs.length && l.runs.every(function (r) { return r.bold || !/[A-Za-z]/.test(r.text); }) && /[A-Z]{3}/.test(l.text) && l.text === l.text.toUpperCase() && l.text.length <= 70;
        var capsLine = !capsBold && /[A-Z]{3}/.test(l.text) && l.text === l.text.toUpperCase() && l.text.length <= 60 && prev && !(prev.text === prev.text.toUpperCase() && /[A-Z]{3}/.test(prev.text));
        if ((capsBold || capsLine) && !heading) tight = false;
        var width = (l.x2 || l.x) - l.x, mid = (l.x + (l.x2 || l.x)) / 2;
        var centered = Math.abs(mid - p.w / 2) < p.w * 0.04 && (l.x - minX) > p.w * 0.06 && (maxX - (l.x2 || l.x)) > p.w * 0.06 && width < p.w * 0.8;
        var righted = !centered && l.x > p.w * 0.55 && Math.abs((l.x2 || l.x) - maxX) < 6 && width < p.w * 0.4;
        var align = centered ? 'center' : righted ? 'right' : 'left';
        if (heading) {
          if (cur && cur.type === 'h' && cur.level === level && prev && gap <= l.size * 1.7) cur.runs.push({ text: ' ', size: l.size }), cur.runs = cur.runs.concat(l.runs);
          else { cur = { type: 'h', level: level, align: align, runs: l.runs.slice(), x: l.x }; blocks.push(cur); }
        } else if (bullet || numbered) {
          var lr = l.runs.map(function (r) { return Object.assign({}, r); }); if (bullet) { lr[0].text = lr[0].text.replace(BULLET, ''); if (!lr[0].text && lr.length > 1) lr.shift(); } cur = { type: 'li', x: l.x, align: 'left', runs: lr, mark: bullet }; blocks.push(cur);
        } else if (cur && cur.type === 'li' && tight && l.x >= cur.x - 1 && !centered) {
          cur.runs.push({ text: ' ', size: l.size }); cur.runs = cur.runs.concat(l.runs);
        } else if (cur && cur.type === 'p' && tight && align === cur.align && Math.abs(l.x - cur.lastX) < Math.max(18, l.size * 2.2) + (cur.first ? 0 : 0)) {
          var lastRun = cur.runs[cur.runs.length - 1];
          if (lastRun && /[A-Za-z]-$/.test(lastRun.text) && /^[a-z]/.test(l.runs[0].text)) lastRun.text = lastRun.text.slice(0, -1); else cur.runs.push({ text: ' ', size: l.size });
          cur.runs = cur.runs.concat(l.runs); cur.lastX = l.x;
        } else {
          cur = { type: 'p', align: align, x: l.x, lastX: l.x, runs: l.runs.slice(), indent: Math.max(0, l.x - minX), before: gap > info.gap * 1.55 ? Math.min(gap - info.gap, 24) : 0, size: l.size }; blocks.push(cur);
        }
        prev = l; i++;
      }
      out.push({ num: p.num, w: p.w, h: p.h, minX: minX, blocks: blocks, scanned: p.scanned });
    });
    return { pages: out, info: info };
  }

  // ---------- DOCX ----------
  function runXml(r, force) {
    if (r.text === '\t') return '<w:r><w:tab/></w:r>';
    var pr = '';
    if (r.bold || force.bold) pr += '<w:b/>'; if (r.italic) pr += '<w:i/>';
    if (r.size && !force.noSize) pr += '<w:sz w:val="' + Math.max(8, Math.round(r.size * 2)) + '"/>';
    return '<w:r>' + (pr ? '<w:rPr>' + pr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xesc(r.text) + '</w:t></w:r>';
  }
  function paraXml(b, lay) {
    var ppr = '';
    if (b.type === 'h') ppr += '<w:pStyle w:val="Heading' + b.level + '"/>';
    if (b.type === 'li') ppr += '<w:ind w:left="' + Math.round((Math.min(Math.max(b.x - lay.minX, 0), 150) + 18) * 20) + '" w:hanging="360"/>';
    else if (b.type === 'p' && b.indent > 4) ppr += '<w:ind w:left="' + Math.round(Math.min(b.indent, 200) * 20) + '"/>';
    if (b.type === 'p' && b.before > 1) ppr += '<w:spacing w:before="' + Math.round(b.before * 20) + '"/>';
    if (b.align && b.align !== 'left') ppr += '<w:jc w:val="' + b.align + '"/>';
    var runs = (b.type === 'li' && b.mark ? '<w:r><w:t>\u2022</w:t></w:r><w:r><w:tab/></w:r>' : '') + b.runs.map(function (r) { return runXml(r, { noSize: b.type === 'h' }); }).join('');
    return '<w:p>' + (ppr ? '<w:pPr>' + ppr + '</w:pPr>' : '') + runs + '</w:p>';
  }
  function tableXml(rows) {
    var nc = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    // column widths follow the text length of each column (a narrow "No." column stays narrow)
    var lens = []; for (var c0 = 0; c0 < nc; c0++) lens.push(Math.max(4, Math.min(60, rows.reduce(function (m, r) { return Math.max(m, (r[c0] || '').length); }, 0))));
    var tot = lens.reduce(function (a, b) { return a + b; }, 0), pct = lens.map(function (n) { return Math.max(5, Math.round(n / tot * 100)); });
    var grid = pct.map(function (p) { return '<w:gridCol w:w="' + Math.round(9000 * p / 100) + '"/>'; }).join('');
    var bd = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(function (s) { return '<w:' + s + ' w:val="single" w:sz="4" w:space="0" w:color="999999"/>'; }).join('') + '</w:tblBorders>';
    return '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/>' + bd + '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' + grid + '</w:tblGrid>' +
      rows.map(function (r) {
        var cells = ''; for (var c = 0; c < nc; c++) cells += '<w:tc><w:tcPr><w:tcW w:w="' + Math.round(9000 * pct[c] / 100) + '" w:type="dxa"/></w:tcPr><w:p><w:r><w:t xml:space="preserve">' + xesc(r[c] || '') + '</w:t></w:r></w:p></w:tc>';
        return '<w:tr>' + cells + '</w:tr>';
      }).join('') + '</w:tbl><w:p/>';
  }
  function buildDocx(lay, title) {
    var first = lay.pages[0] || { w: 595, h: 842 };
    var body = '';
    lay.pages.forEach(function (p, pi) {
      if (pi > 0) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      p.blocks.forEach(function (b) { body += b.type === 'table' ? tableXml(b.rows) : paraXml(b, p); });
      if (!p.blocks.length) body += '<w:p/>';
    });
    var W = Math.round(first.w * 20), H = Math.round(first.h * 20), M = Math.round(Math.min(1440, W * 0.1));
    var bodyPt = Math.round(lay.info.body * 2);
    var ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + ns + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="' + W + '" w:h="' + H + '"/><w:pgMar w:top="' + M + '" w:right="' + M + '" w:bottom="' + M + '" w:left="' + M + '" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
    var hs = [0, 40, 32, 28];
    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + ns + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="' + bodyPt + '"/><w:szCs w:val="' + bodyPt + '"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      [1, 2, 3].map(function (n) { return '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:sz w:val="' + Math.max(bodyPt + 4, Math.round(hs[n] * bodyPt / 22 * 1.0)) + '"/></w:rPr></w:style>'; }).join('') + '</w:styles>';
    return makeZip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
      { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'word/document.xml', data: doc },
      { name: 'word/styles.xml', data: styles },
      { name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + xesc(title || 'Document') + '</dc:title><dc:creator>Fixlytools</dc:creator></cp:coreProperties>' }
    ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  }

  // ---------- XLSX ----------
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function isNum(v) { return /^-?(0|[1-9]\d{0,2}(,\d{3})+|[1-9]\d*)(\.\d+)?$|^-?0?\.\d+$/.test(v); }
  // sheets: [{ name, rows: [[string]] }]
  function buildXlsx(sheets) {
    var used = {};
    sheets = sheets.map(function (sh, i) {
      var n = String(sh.name || 'Sheet' + (i + 1)).replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 28) || 'Sheet' + (i + 1);
      var base = n, k = 2; while (used[n.toLowerCase()]) n = base.slice(0, 25) + ' ' + k++;
      used[n.toLowerCase()] = 1; return { name: n, rows: sh.rows };
    });
    var files = [], ct = '', wb = '', rels = '';
    sheets.forEach(function (sh, i) {
      var maxCols = sh.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0), widths = [];
      sh.rows.forEach(function (r) { r.forEach(function (c, ci) { widths[ci] = Math.max(widths[ci] || 8, Math.min(60, String(c).length + 2)); }); });
      var cols = widths.length ? '<cols>' + widths.map(function (w, ci) { return '<col min="' + (ci + 1) + '" max="' + (ci + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>' : '';
      var sd = sh.rows.map(function (r, ri) {
        return '<row r="' + (ri + 1) + '">' + r.map(function (c, ci) {
          if (c === '' || c == null) return '';
          var ref = colName(ci) + (ri + 1); c = String(c);
          return isNum(c) ? '<c r="' + ref + '"><v>' + c.replace(/,/g, '') + '</v></c>' : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(c) + '</t></is></c>';
        }).join('') + '</row>';
      }).join('');
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + cols + '<sheetData>' + sd + '</sheetData></worksheet>' });
      ct += '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      wb += '<sheet name="' + xesc(sh.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
      rels += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
    });
    files.unshift(
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + ct + '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + wb + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels + '</Relationships>' }
    );
    return makeZip(files, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  function blockText(b) { return b.runs.map(function (r) { return r.text === '\t' ? ' ' : r.text; }).join('').replace(/\s+/g, ' ').trim(); }
  // lay: output of layout(); mode: 'both' | 'tables' | 'one'
  function layoutToSheets(lay, mode) {
    var sheets = [], all = [];
    lay.pages.forEach(function (p) {
      var rows = [];
      p.blocks.forEach(function (b) {
        if (b.type === 'table') { if (rows.length && mode !== 'tables') rows.push([]); b.rows.forEach(function (r) { rows.push(r); }); if (mode !== 'tables') rows.push([]); else rows.push([]); }
        else if (mode !== 'tables') { var t = blockText(b); if (t) rows.push([t]); }
      });
      while (rows.length && !rows[rows.length - 1].length) rows.pop();
      if (mode === 'one') { if (rows.length) { if (all.length) all.push([]); all.push(['Page ' + p.num]); rows.forEach(function (r) { all.push(r); }); } }
      else if (rows.length) sheets.push({ name: 'Page ' + p.num, rows: rows });
    });
    if (mode === 'one' && all.length) sheets = [{ name: 'PDF data', rows: all }];
    return sheets;
  }

  // ---------- PPTX ----------
  var PNS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  var XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  function pptxBase(slideCount, cx, cy) {
    var files = [], ct = '', pres = '', prel = '';
    for (var i = 1; i <= slideCount; i++) {
      ct += '<Override PartName="/ppt/slides/slide' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>';
      pres += '<p:sldId id="' + (255 + i) + '" r:id="rId' + (i + 10) + '"/>';
      prel += '<Relationship Id="rId' + (i + 10) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + i + '.xml"/>';
    }
    files.push({ name: '[Content_Types].xml', data: XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' + ct + '</Types>' });
    files.push({ name: '_rels/.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>' });
    files.push({ name: 'ppt/presentation.xml', data: XH + '<p:presentation ' + PNS + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' + pres + '</p:sldIdLst><p:sldSz cx="' + cx + '" cy="' + cy + '"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>' });
    files.push({ name: 'ppt/_rels/presentation.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>' + prel + '</Relationships>' });
    var grp = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
    files.push({ name: 'ppt/slideMasters/slideMaster1.xml', data: XH + '<p:sldMaster ' + PNS + '><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>' + grp + '</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>' });
    files.push({ name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>' });
    files.push({ name: 'ppt/slideLayouts/slideLayout1.xml', data: XH + '<p:sldLayout ' + PNS + ' type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>' + grp + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>' });
    files.push({ name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>' });
    var clr = function (n, v) { return '<a:' + n + '><a:srgbClr val="' + v + '"/></a:' + n + '>'; };
    files.push({ name: 'ppt/theme/theme1.xml', data: XH + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Fixlytools"><a:themeElements><a:clrScheme name="Fixlytools"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' + clr('dk2', '1F2937') + clr('lt2', 'F1F5F9') + clr('accent1', '2563EB') + clr('accent2', '7C3AED') + clr('accent3', '059669') + clr('accent4', 'D97706') + clr('accent5', 'DC2626') + clr('accent6', '0891B2') + clr('hlink', '2563EB') + clr('folHlink', '7C3AED') + '</a:clrScheme><a:fontScheme name="Fixlytools"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Fixlytools"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>' });
    return files;
  }
  var SLIDE_HEAD = XH + '<p:sld ' + PNS + '><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  var SLIDE_TAIL = '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
  var PPT_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  // images: [{ jpg: Uint8Array, w, h }] (w,h = PDF points)
  function buildPptxPictures(images) {
    var first = images[0], k = 12700, cx = Math.round(first.w * k), cy = Math.round(first.h * k);
    var big = Math.max(cx, cy), f = big > 12192000 ? 12192000 / big : 1; cx = Math.round(cx * f); cy = Math.round(cy * f);
    var files = pptxBase(images.length, cx, cy);
    images.forEach(function (im, i) {
      var n = i + 1;
      files.push({ name: 'ppt/media/image' + n + '.jpg', data: im.jpg });
      files.push({ name: 'ppt/slides/slide' + n + '.xml', data: SLIDE_HEAD + '<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ' + n + '" descr="PDF page ' + n + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>' + SLIDE_TAIL });
      files.push({ name: 'ppt/slides/_rels/slide' + n + '.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image' + n + '.jpg"/></Relationships>' });
    });
    return makeZip(files, PPT_MIME);
  }
  function tRuns(runs, sz, bold) {
    return runs.map(function (r) {
      if (r.text === '\t') return '<a:r><a:rPr lang="en-US" sz="' + sz + '"/><a:t>    </a:t></a:r>';
      return '<a:r><a:rPr lang="en-US" sz="' + sz + '"' + ((r.bold || bold) ? ' b="1"' : '') + (r.italic ? ' i="1"' : '') + ' dirty="0"/><a:t>' + xesc(r.text) + '</a:t></a:r>';
    }).join('');
  }
  // editable slides: one slide per PDF page (16:9): title + text + tables
  function buildPptxText(lay) {
    var cx = 12192000, cy = 6858000, files, slides = [];
    lay.pages.forEach(function (p) {
      var blocks = p.blocks.slice(), title = null;
      if (blocks.length && blocks[0].type === 'h') title = blocks.shift();
      else if (blocks.length && blocks[0].type === 'p' && blockText(blocks[0]).length <= 90) title = blocks.shift();
      var x = 500000, w = cx - 1000000, y = 300000, sp = '', id = 2;
      if (title) {
        sp += '<p:sp><p:nvSpPr><p:cNvPr id="' + (id++) + '" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + w + '" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p>' + tRuns(title.runs.map(function (r) { return { text: r.text, italic: r.italic }; }), 3200, true) + '</a:p></p:txBody></p:sp>';
        y += 1000000;
      }
      var paras = '', table = null;
      var area = cy - y - 300000, chars = 0;
      blocks.forEach(function (b) { if (b.type !== 'table') chars += blockText(b).length; });
      var sz = chars > 1800 ? 1000 : chars > 1200 ? 1200 : chars > 700 ? 1400 : chars > 350 ? 1600 : 1800;
      blocks.forEach(function (b) {
        if (b.type === 'table') { if (!table) table = b; return; }
        var bullet = b.type === 'li' && b.mark, ppr = bullet ? '<a:pPr marL="285750" indent="-285750"><a:spcBef><a:spcPts val="300"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/></a:pPr>' : '<a:pPr><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buNone/></a:pPr>';
        if (b.type === 'h') ppr = '<a:pPr><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buNone/></a:pPr>';
        paras += '<a:p>' + ppr + tRuns(b.runs.map(function (r) { return { text: r.text, bold: r.bold, italic: r.italic }; }), b.type === 'h' ? sz + 200 : sz, b.type === 'h') + '</a:p>';
      });
      var tableH = 0;
      if (table) {
        var nc = table.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0), rh = 340000, th = Math.min(table.rows.length * rh, area);
        tableH = th + 150000;
        var tx = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + (id++) + '" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="' + x + '" y="' + (cy - 300000 - th) + '"/><a:ext cx="' + w + '" cy="' + th + '"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>';
        for (var c = 0; c < nc; c++) tx += '<a:gridCol w="' + Math.floor(w / nc) + '"/>';
        tx += '</a:tblGrid>' + table.rows.map(function (r, ri) {
          var cells = ''; for (var c2 = 0; c2 < nc; c2++) cells += '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1200"' + (ri === 0 ? ' b="1"' : '') + '/><a:t>' + xesc(r[c2] || '') + '</a:t></a:r></a:p></a:txBody><a:tcPr><a:lnL w="6350"><a:solidFill><a:srgbClr val="999999"/></a:solidFill></a:lnL><a:lnR w="6350"><a:solidFill><a:srgbClr val="999999"/></a:solidFill></a:lnR><a:lnT w="6350"><a:solidFill><a:srgbClr val="999999"/></a:solidFill></a:lnT><a:lnB w="6350"><a:solidFill><a:srgbClr val="999999"/></a:solidFill></a:lnB></a:tcPr></a:tc>';
          return '<a:tr h="' + rh + '">' + cells + '</a:tr>';
        }).join('') + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
        sp += tx;
      }
      if (paras) sp += '<p:sp><p:nvSpPr><p:cNvPr id="' + (id++) + '" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + w + '" cy="' + (area - tableH) + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>' + paras + '</p:txBody></p:sp>';
      slides.push(sp);
    });
    files = pptxBase(slides.length, cx, cy);
    slides.forEach(function (sp, i) {
      var n = i + 1;
      files.push({ name: 'ppt/slides/slide' + n + '.xml', data: SLIDE_HEAD + sp + SLIDE_TAIL });
      files.push({ name: 'ppt/slides/_rels/slide' + n + '.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>' });
    });
    return makeZip(files, PPT_MIME);
  }
  async function renderJpeg(page, longSide) {
    var vp0 = page.getViewport({ scale: 1 }), sc = Math.min(3, Math.max(1, longSide / Math.max(vp0.width, vp0.height)));
    var vp = page.getViewport({ scale: sc }), cv = document.createElement('canvas');
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: cx, viewport: vp }).promise;
    var blob = await new Promise(function (res) { cv.toBlob(res, 'image/jpeg', 0.86); });
    var buf = new Uint8Array(await blob.arrayBuffer()); cv.width = cv.height = 1;
    return { jpg: buf, w: vp0.width, h: vp0.height };
  }

  root.FXOffice = { buildXlsx: buildXlsx, layoutToSheets: layoutToSheets, buildPptxPictures: buildPptxPictures, buildPptxText: buildPptxText, renderJpeg: renderJpeg, blockText: blockText, crc32: crc32, makeZip: makeZip, xesc: xesc, extractPdf: extractPdf, layout: layout, buildDocx: buildDocx, itemsToLines: itemsToLines, buildTable: buildTable };
  if (typeof module !== 'undefined') module.exports = root.FXOffice;
})(typeof window !== 'undefined' ? window : globalThis);

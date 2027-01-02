// Fixlytools - Word / Excel to PDF engine (global FXOfficePdf). Reads .docx/.xlsx in the browser and draws pages with pdf-lib.
(function (root) {
  'use strict';
  var WN = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  // ---------- zip reader ----------
  async function inflateRaw(u8) {
    var ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter();
    w.write(u8); w.close();
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }
  async function readZip(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), i = u8.length - 22;
    while (i >= 0 && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error('not a zip');
    var n = dv.getUint16(i + 10, true), p = dv.getUint32(i + 16, true), map = {};
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      var name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
      map[name] = { method: method, csize: csize, off: off };
      p += 46 + nl + el + cl;
    }
    return {
      has: function (nm) { return !!map[nm]; },
      names: function () { return Object.keys(map); },
      read: async function (nm) {
        var e = map[nm]; if (!e) return null;
        var lnl = dv.getUint16(e.off + 26, true), lel = dv.getUint16(e.off + 28, true), s = e.off + 30 + lnl + lel, raw = u8.subarray(s, s + e.csize);
        return e.method === 0 ? raw : await inflateRaw(raw);
      },
      text: async function (nm) { var d = await this.read(nm); return d ? new TextDecoder('utf-8').decode(d) : null; }
    };
  }
  function xml(str) {
    var d = new DOMParser().parseFromString(str, 'application/xml');
    if (d.getElementsByTagName('parsererror').length) throw new Error('bad xml');
    return d;
  }
  function kids(el, name) { var r = [], c = el ? el.childNodes : []; for (var i = 0; i < c.length; i++) if (c[i].nodeType === 1 && (!name || c[i].localName === name)) r.push(c[i]); return r; }
  function kid(el, name) { var k = kids(el, name); return k[0] || null; }
  function wattr(el, name) { return el ? (el.getAttributeNS(WN, name) || el.getAttribute('w:' + name) || el.getAttribute(name)) : null; }
  function hexColor(h) { if (!h || h === 'auto' || h.length !== 6) return [0, 0, 0]; return [parseInt(h.substr(0, 2), 16) / 255, parseInt(h.substr(2, 2), 16) / 255, parseInt(h.substr(4, 2), 16) / 255]; }
  var RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

  // ---------- output devices (units: points, y measured from the top of the page) ----------
  function fontKey(f) { return (f.fam || 'h') + (f.b ? 'b' : '') + (f.i ? 'i' : ''); }
  async function makePdfDevice(PDFLib) {
    var doc = await PDFLib.PDFDocument.create(), S = PDFLib.StandardFonts, fonts = {}, page = null, H = 0, cache = {};
    var table = { h: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'], t: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'], c: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'] };
    for (var fam in table) for (var bi = 0; bi < 4; bi++) fonts[fam + (bi & 1 ? 'b' : '') + (bi & 2 ? 'i' : '')] = await doc.embedFont(S[table[fam][bi]]);
    function clean(t, f) {
      var fo = fonts[fontKey(f)], o = '';
      for (var i = 0; i < t.length; i++) {
        var ch = t[i], k = fontKey(f) + ch;
        if (cache[k] === undefined) { try { fo.encodeText(ch); cache[k] = ch; } catch (e) { cache[k] = (ch === '\u00a0' || ch === '\u202f') ? ' ' : '?'; } }
        o += cache[k];
      }
      return o;
    }
    return {
      kind: 'text',
      newPage: function (w, h) { page = doc.addPage([w, h]); H = h; },
      measure: function (t, f) { return fonts[fontKey(f)].widthOfTextAtSize(clean(t, f), f.size); },
      text: function (t, x, base, f, col, ul) {
        var c = clean(t, f); if (!c.trim()) return;
        page.drawText(c, { x: x, y: H - base, size: f.size, font: fonts[fontKey(f)], color: PDFLib.rgb(col[0], col[1], col[2]) });
        if (ul) { var w = fonts[fontKey(f)].widthOfTextAtSize(c, f.size); page.drawLine({ start: { x: x, y: H - base - f.size * 0.12 }, end: { x: x + w, y: H - base - f.size * 0.12 }, thickness: Math.max(0.4, f.size / 22), color: PDFLib.rgb(col[0], col[1], col[2]) }); }
      },
      rect: function (x, y, w, h, o) { var a = { x: x, y: H - y - h, width: w, height: h }; if (o.fill) a.color = PDFLib.rgb(o.fill[0], o.fill[1], o.fill[2]); if (o.stroke) { a.borderColor = PDFLib.rgb(o.stroke[0], o.stroke[1], o.stroke[2]); a.borderWidth = o.lw || 0.5; } page.drawRectangle(a); },
      line: function (x1, y1, x2, y2, lw, col) { page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness: lw, color: PDFLib.rgb(col[0], col[1], col[2]) }); },
      prepareImage: async function (bytes, mime) {
        try {
          var im = /png/.test(mime) ? await doc.embedPng(bytes) : /jpe?g/.test(mime) ? await doc.embedJpg(bytes) : null;
          return im ? { o: im, w: im.width, h: im.height } : null;
        } catch (e) { return null; }
      },
      image: function (h, x, y, w, hh) { page.drawImage(h.o, { x: x, y: H - y - hh, width: w, height: hh }); },
      finish: async function () { return await doc.save(); }
    };
  }
  async function makePictureDevice(PDFLib) {
    var doc = await PDFLib.PDFDocument.create(), SC = 2, cv = null, cx = null, pw = 0, ph = 0;
    var FAM = { h: 'Arial, "Segoe UI", "Noto Sans", "Noto Naskh Arabic", "Noto Nastaliq Urdu", Tahoma, sans-serif', t: '"Times New Roman", "Noto Serif", "Noto Naskh Arabic", serif', c: '"Courier New", monospace' };
    async function flush() {
      if (!cv) return;
      var blob = await new Promise(function (r) { cv.toBlob(r, 'image/jpeg', 0.9); });
      var im = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      var p = doc.addPage([pw, ph]); p.drawImage(im, { x: 0, y: 0, width: pw, height: ph });
      cv.width = cv.height = 1; cv = null;
    }
    var mcx = document.createElement('canvas').getContext('2d');
    function setFont(f, c) { c = c || cx; c.font = (f.i ? 'italic ' : '') + (f.b ? 'bold ' : '') + (f.size * SC) + 'px ' + (FAM[f.fam] || FAM.h); }
    function css(c) { return 'rgb(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ')'; }
    return {
      kind: 'picture', pendingFlush: null,
      newPage: async function (w, h) { await flush(); pw = w; ph = h; cv = document.createElement('canvas'); cv.width = Math.round(w * SC); cv.height = Math.round(h * SC); cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.textBaseline = 'alphabetic'; },
      measure: function (t, f) { setFont(f, mcx); return mcx.measureText(t).width / SC; },
      text: function (t, x, base, f, col, ul, rtl) {
        if (!t.trim()) return; setFont(f); cx.direction = rtl ? 'rtl' : 'ltr'; cx.textAlign = rtl ? 'right' : 'left'; cx.fillStyle = css(col);
        var w = cx.measureText(t).width; cx.fillText(t, (rtl ? x + w / SC : x) * SC, base * SC);
        if (ul) { cx.fillRect(x * SC, (base + f.size * 0.12) * SC, w, Math.max(1, f.size / 22 * SC)); }
      },
      rect: function (x, y, w, h, o) { if (o.fill) { cx.fillStyle = css(o.fill); cx.fillRect(x * SC, y * SC, w * SC, h * SC); } if (o.stroke) { cx.strokeStyle = css(o.stroke); cx.lineWidth = (o.lw || 0.5) * SC; cx.strokeRect(x * SC, y * SC, w * SC, h * SC); } },
      line: function (x1, y1, x2, y2, lw, col) { cx.strokeStyle = css(col); cx.lineWidth = lw * SC; cx.beginPath(); cx.moveTo(x1 * SC, y1 * SC); cx.lineTo(x2 * SC, y2 * SC); cx.stroke(); },
      prepareImage: async function (bytes, mime) { try { var bm = await createImageBitmap(new Blob([bytes], { type: mime })); return { o: bm, w: bm.width, h: bm.height }; } catch (e) { return null; } },
      image: function (h, x, y, w, hh) { cx.drawImage(h.o, x * SC, y * SC, w * SC, hh * SC); },
      finish: async function () { await flush(); return await doc.save(); }
    };
  }
  // In the picture device newPage is async, so every caller awaits it.

  // ---------- DOCX ----------
  function famOf(name) { name = (name || '').toLowerCase(); if (/times|georgia|cambria|garamond|book|palatino|serif/.test(name) && !/sans/.test(name)) return 't'; if (/courier|consolas|mono|lucida console/.test(name)) return 'c'; return 'h'; }

  async function loadDocx(buf) {
    var z = await readZip(buf);
    if (!z.has('word/document.xml')) throw new Error('not docx');
    var d = { z: z, doc: xml(await z.text('word/document.xml')), styles: {}, defaults: { size: 11, spaceAfter: 0, line: 1 }, nums: {}, rels: {}, media: {}, text: '' };
    if (z.has('word/styles.xml')) {
      var sx = xml(await z.text('word/styles.xml')), dd = kid(sx.documentElement, 'docDefaults');
      if (dd) {
        var rp = kid(kid(dd, 'rPrDefault'), 'rPr'), pp = kid(kid(dd, 'pPrDefault'), 'pPr');
        if (rp) { var sz = wattr(kid(rp, 'sz'), 'val'); if (sz) d.defaults.size = +sz / 2; var rf = kid(rp, 'rFonts'); if (rf) d.defaults.fam = famOf(wattr(rf, 'ascii')); }
        if (pp) { var sp = kid(pp, 'spacing'); if (sp) { if (wattr(sp, 'after')) d.defaults.spaceAfter = +wattr(sp, 'after') / 20; if (wattr(sp, 'line')) d.defaults.line = +wattr(sp, 'line') / 240; } }
      }
      kids(sx.documentElement, 'style').forEach(function (s) {
        var id = wattr(s, 'styleId'), nm = wattr(kid(s, 'name'), 'val') || '', o = { name: nm, based: wattr(kid(s, 'basedOn'), 'val') };
        var rp2 = kid(s, 'rPr'), pp2 = kid(s, 'pPr');
        if (rp2) { o.b = on(rp2, 'b'); o.i = on(rp2, 'i'); var z2 = wattr(kid(rp2, 'sz'), 'val'); if (z2) o.size = +z2 / 2; var c2 = wattr(kid(rp2, 'color'), 'val'); if (c2) o.color = c2; var rf2 = kid(rp2, 'rFonts'); if (rf2 && wattr(rf2, 'ascii')) o.fam = famOf(wattr(rf2, 'ascii')); }
        if (pp2) { var s2 = kid(pp2, 'spacing'); if (s2) { if (wattr(s2, 'after')) o.after = +wattr(s2, 'after') / 20; if (wattr(s2, 'before')) o.before = +wattr(s2, 'before') / 20; if (wattr(s2, 'line')) o.line = +wattr(s2, 'line') / 240; } var j = wattr(kid(pp2, 'jc'), 'val'); if (j) o.jc = j; var np2 = kid(pp2, 'numPr'); if (np2 && wattr(kid(np2, 'numId'), 'val')) o.num = { id: wattr(kid(np2, 'numId'), 'val'), lvl: wattr(kid(np2, 'ilvl'), 'val') || '0' }; var in2 = kid(pp2, 'ind'); if (in2) { o.left = (+(wattr(in2, 'left') || wattr(in2, 'start')) || 0) / 20; o.hang = (+wattr(in2, 'hanging') || 0) / 20; } }
        d.styles[id] = o;
      });
    }
    function on(rp, n) { var e = kid(rp, n); if (!e) return undefined; var v = wattr(e, 'val'); return !(v === '0' || v === 'false' || v === 'none'); }
    d.on = on;
    if (z.has('word/numbering.xml')) {
      var nx = xml(await z.text('word/numbering.xml')), abs = {};
      kids(nx.documentElement, 'abstractNum').forEach(function (a) { var lv = {}; kids(a, 'lvl').forEach(function (l) { lv[wattr(l, 'ilvl')] = { fmt: wattr(kid(l, 'numFmt'), 'val'), txt: wattr(kid(l, 'lvlText'), 'val') }; }); abs[wattr(a, 'abstractNumId')] = lv; });
      kids(nx.documentElement, 'num').forEach(function (n) { d.nums[wattr(n, 'numId')] = abs[wattr(kid(n, 'abstractNumId'), 'val')] || {}; });
    }
    if (z.has('word/_rels/document.xml.rels')) {
      var rx = xml(await z.text('word/_rels/document.xml.rels'));
      kids(rx.documentElement, 'Relationship').forEach(function (r) { d.rels[r.getAttribute('Id')] = { target: r.getAttribute('Target'), type: r.getAttribute('Type') }; });
    }
    return d;
  }
  function styleProps(d, id) {
    var out = {}, chain = [], g = 0;
    while (id && d.styles[id] && g++ < 12) { chain.unshift(d.styles[id]); id = d.styles[id].based; }
    chain.forEach(function (s) { for (var k in s) if (s[k] !== undefined && k !== 'based') out[k] = s[k]; });
    return out;
  }
  function docHasNonLatin(d) {
    var t = (d.doc.documentElement.textContent || '');
    return /[^\u0000-\u00ff\u2018\u2019\u201c\u201d\u2013\u2014\u2022\u2026\u20ac\u2122\u2020\u2021\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2030\u2039\u203a]/.test(t);
  }

  async function docxToPdf(d, dev, opt) {
    var body = kid(d.doc.documentElement, 'body'), sect = null, last = kids(body, 'sectPr');
    sect = last.length ? last[last.length - 1] : null;
    var PW = 595.3, PH = 841.9, ML = 72, MR = 72, MT = 72, MB = 72;
    if (sect) {
      var pg = kid(sect, 'pgSz'), pm = kid(sect, 'pgMar');
      if (pg && wattr(pg, 'w')) { PW = +wattr(pg, 'w') / 20; PH = +wattr(pg, 'h') / 20; if (wattr(pg, 'orient') === 'landscape' && PW < PH) { var t = PW; PW = PH; PH = t; } }
      if (pm) { ML = (+wattr(pm, 'left') || 1440) / 20; MR = (+wattr(pm, 'right') || 1440) / 20; MT = (+wattr(pm, 'top') || 1440) / 20; MB = (+wattr(pm, 'bottom') || 1440) / 20; }
    }
    var inCell = false, CW = PW - ML - MR, y = MT, started = false, counters = {}, imgs = {}, pageCount = 0, MAXP = 300;
    // preload pictures
    var blips = d.doc.getElementsByTagName('a:blip');
    for (var bi = 0; bi < blips.length; bi++) {
      var rid = blips[bi].getAttribute('r:embed'); if (!rid || imgs[rid] !== undefined) continue;
      var rel = d.rels[rid]; imgs[rid] = null; if (!rel) continue;
      var path = 'word/' + rel.target.replace(/^\//, '').replace(/^word\//, ''), bytes = await d.z.read(path);
      if (bytes) { var ext = (path.split('.').pop() || '').toLowerCase(); imgs[rid] = await dev.prepareImage(bytes, ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/' + ext); }
    }
    async function newPage() { if (++pageCount > MAXP) throw new Error('too many pages'); await dev.newPage(PW, PH); y = MT; started = true; }
    await newPage();

    function runFont(rp, base, ps) {
      var f = { size: base.size, b: base.b, i: base.i, fam: base.fam }, col = base.color, ul = false, st = false;
      var rs = kid(rp, 'rStyle'); if (rs) { var sp = styleProps(d, wattr(rs, 'val')); if (sp.size) f.size = sp.size; if (sp.b !== undefined) f.b = sp.b; if (sp.i !== undefined) f.i = sp.i; if (sp.color) col = sp.color; }
      if (rp) {
        var b = d.on(rp, 'b'), i = d.on(rp, 'i'), z = wattr(kid(rp, 'sz'), 'val'), c = wattr(kid(rp, 'color'), 'val'), u = wattr(kid(rp, 'u'), 'val'), rf = kid(rp, 'rFonts');
        if (b !== undefined) f.b = b; if (i !== undefined) f.i = i; if (z) f.size = +z / 2; if (c) col = c; if (u && u !== 'none') ul = true; if (rf && wattr(rf, 'ascii')) f.fam = famOf(wattr(rf, 'ascii'));
        var caps = d.on(rp, 'caps'); if (caps) f.caps = true;
        var va = wattr(kid(rp, 'vertAlign'), 'val'); if (va === 'superscript' || va === 'subscript') f.size = f.size * 0.7;
      }
      return { f: f, col: hexColor(col), ul: ul };
    }
    function collect(p, base) {
      var toks = [];
      (function walk(node, link) {
        kids(node).forEach(function (n) {
          var ln = n.localName;
          if (ln === 'r') {
            var rf = runFont(kid(n, 'rPr'), base), col = rf.col, ul = rf.ul;
            if (link) { col = [0.02, 0.35, 0.8]; ul = true; }
            kids(n).forEach(function (c) {
              var cn = c.localName;
              if (cn === 't' || cn === 'instrText' && false) {
                var txt = c.textContent; if (rf.f.caps) txt = txt.toUpperCase();
                txt.split(/(\s+)/).forEach(function (w) { if (w !== '') toks.push({ t: w, f: rf.f, col: col, ul: ul, sp: /^\s+$/.test(w) }); });
              } else if (cn === 'tab') toks.push({ tab: true, f: rf.f });
              else if (cn === 'br') toks.push({ br: wattr(c, 'type') === 'page' ? 'page' : 'line', f: rf.f });
              else if (cn === 'drawing' || cn === 'pict') {
                var bl = c.getElementsByTagName('a:blip')[0], ex = c.getElementsByTagName('wp:extent')[0];
                if (bl && ex) { var im = imgs[bl.getAttribute('r:embed')]; if (im) toks.push({ img: im, w: +ex.getAttribute('cx') / 12700, h: +ex.getAttribute('cy') / 12700, f: rf.f }); }
              }
            });
          } else if (ln === 'hyperlink') walk(n, true);
          else if (ln === 'ins' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'fldSimple') walk(n, link);
        });
      })(p, false);
      return toks;
    }
    function firstStrongRtl(toks) {
      for (var i = 0; i < toks.length; i++) { var t = toks[i].t || ''; for (var k = 0; k < t.length; k++) { if (RTL_RE.test(t[k])) return true; if (/[A-Za-z]/.test(t[k])) return false; } }
      return false;
    }
    function paraInfo(p) {
      var pp = kid(p, 'pPr'), sid = pp && wattr(kid(pp, 'pStyle'), 'val'), sp = styleProps(d, sid), nm = (sp.name || '').toLowerCase();
      var base = { size: sp.size || d.defaults.size, b: !!sp.b, i: !!sp.i, fam: sp.fam || d.defaults.fam || 'h', color: sp.color };
      var h = /^heading (\d)/.exec(nm), title = nm === 'title';
      if (h && !sp.size) base.size = [0, 20, 16, 14, 12.5, 11.5, 11][+h[1]] || 11;
      if (title && !sp.size) base.size = 26;
      if ((h || title) && sp.b === undefined) base.b = true;
      var info = { base: base, jc: sp.jc || 'left', before: sp.before || 0, after: sp.after !== undefined ? sp.after : d.defaults.spaceAfter, line: sp.line || d.defaults.line, left: sp.left || 0, hang: sp.hang || 0, num: sp.num || null, rtl: false, pb: false, keep: !!(h || title) };
      if ((h || title) && sp.before === undefined) info.before = 10;
      if (h && sp.after === undefined) info.after = 4;
      if (pp) {
        var jc = wattr(kid(pp, 'jc'), 'val'); if (jc) info.jc = jc;
        var s = kid(pp, 'spacing'); if (s) { if (wattr(s, 'before')) info.before = +wattr(s, 'before') / 20; if (wattr(s, 'after')) info.after = +wattr(s, 'after') / 20; if (wattr(s, 'line') && (wattr(s, 'lineRule') || 'auto') === 'auto') info.line = +wattr(s, 'line') / 240; }
        var ind = kid(pp, 'ind'); if (ind) { info.left = (+(wattr(ind, 'left') || wattr(ind, 'start')) || 0) / 20; info.hang = (+wattr(ind, 'hanging') || 0) / 20; if (wattr(ind, 'firstLine')) info.first = +wattr(ind, 'firstLine') / 20; }
        if (kid(pp, 'bidi') && d.on(pp, 'bidi') !== false) info.rtl = true;
        if (d.on(pp, 'pageBreakBefore')) info.pb = true;
        var np = kid(pp, 'numPr'); if (np) { var nid = wattr(kid(np, 'numId'), 'val'), il = wattr(kid(np, 'ilvl'), 'val') || '0'; if (nid && nid !== '0') info.num = { id: nid, lvl: il }; }
      }
      if (info.jc === 'start') info.jc = info.rtl ? 'right' : 'left'; if (info.jc === 'end') info.jc = info.rtl ? 'left' : 'right';
      return info;
    }
    function numLabel(info) {
      if (!info.num) return '';
      var lv = (d.nums[info.num.id] || {})[info.num.lvl] || { fmt: 'bullet' };
      if (lv.fmt === 'bullet' || lv.fmt === 'none') return '\u2022';
      var key = info.num.id + ':' + info.num.lvl; counters[key] = (counters[key] || 0) + 1;
      for (var k in counters) { if (k.indexOf(info.num.id + ':') === 0 && +k.split(':')[1] > +info.num.lvl) counters[k] = 0; }
      var n = counters[key];
      if (lv.fmt === 'lowerLetter') return String.fromCharCode(96 + ((n - 1) % 26 + 1)) + '.';
      if (lv.fmt === 'upperLetter') return String.fromCharCode(64 + ((n - 1) % 26 + 1)) + '.';
      if (lv.fmt === 'lowerRoman' || lv.fmt === 'upperRoman') { var r = roman(n); return (lv.fmt === 'lowerRoman' ? r.toLowerCase() : r) + '.'; }
      return n + '.';
    }
    function roman(n) { var m = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']], s = ''; m.forEach(function (a) { while (n >= a[0]) { s += a[1]; n -= a[0]; } }); return s; }

    // break tokens into lines for a given width
    function breakLines(toks, width, first, tabW) {
      var lines = [], cur = { items: [], w: 0, h: 0 }, avail = width - (first || 0);
      function push(forced) { lines.push(cur); cur = { items: [], w: 0, h: 0 }; avail = width; }
      toks.forEach(function (t) {
        if (t.br) { if (t.br === 'page') { cur.pageBreak = true; } push(); return; }
        var w;
        if (t.tab) { w = tabW - (cur.w % tabW || 0); if (w < 4) w += tabW; t.w = w; cur.items.push(t); cur.w += w; return; }
        if (t.img) { var sc = Math.min(1, width / t.w, 620 / t.h); t.dw = t.w * sc; t.dh = t.h * sc; w = t.dw; if (cur.w + w > avail && cur.items.length) push(); cur.items.push(t); cur.w += w; cur.h = Math.max(cur.h, t.dh); return; }
        w = dev.measure(t.t, t.f); t.w = w;
        if (t.sp) { if (!cur.items.length) return; cur.items.push(t); cur.w += w; return; }
        if (cur.w + w > avail && cur.items.length) { while (cur.items.length && cur.items[cur.items.length - 1].sp) { cur.w -= cur.items.pop().w; } push(); }
        // a single very long word is cut so it never leaves the page
        while (t.w > avail && t.t.length > 1) {
          var n = Math.max(1, Math.floor(t.t.length * avail / t.w)), part = { t: t.t.slice(0, n), f: t.f, col: t.col, ul: t.ul }; part.w = dev.measure(part.t, part.f);
          while (part.w > avail && part.t.length > 1) { part.t = part.t.slice(0, -1); part.w = dev.measure(part.t, part.f); }
          cur.items.push(part); cur.w += part.w; push(); t = { t: t.t.slice(part.t.length), f: t.f, col: t.col, ul: t.ul }; t.w = dev.measure(t.t, t.f);
        }
        cur.items.push(t); cur.w += t.w;
      });
      if (cur.items.length || !lines.length) lines.push(cur);
      lines.forEach(function (l) { while (l.items.length && l.items[l.items.length - 1].sp) l.w -= l.items.pop().w; l.fs = 0; l.items.forEach(function (it) { if (it.f) l.fs = Math.max(l.fs, it.f.size); }); });
      return lines;
    }
    function visual(items, rtlPara) {
      var runs = [], last = null;
      items.forEach(function (it) {
        var dir = it.img || it.tab ? 'N' : RTL_RE.test(it.t) ? 'R' : /[A-Za-z0-9\u00c0-\u024f]/.test(it.t) ? 'L' : 'N';
        it._d = dir;
      });
      var base = rtlPara ? 'R' : 'L';
      items.forEach(function (it, i) {
        var d = it._d;
        if (d === 'N') { var prev = i > 0 ? items[i - 1]._d : base, j = i + 1, nxt = base; while (j < items.length && items[j]._d === 'N') j++; if (j < items.length) nxt = items[j]._d; d = prev === nxt && prev !== 'N' ? prev : base; if (it.sp && (prev === 'N')) d = base; }
        if (!last || last.d !== d) { last = { d: d, a: [] }; runs.push(last); }
        last.a.push(it);
      });
      var out = [];
      (rtlPara ? runs.slice().reverse() : runs).forEach(function (r) { (r.d === 'R' ? r.a.slice().reverse() : r.a).forEach(function (x) { out.push(x); }); });
      return out;
    }
    // draw (or just measure) a paragraph into a box; returns height
    async function para(p, x, w, draw, infoOverride) {
      var info = infoOverride || paraInfo(p), toks = collect(p, info.base), label = numLabel(info), hang = info.hang, left = info.left, h = 0;
      if (label && !left) { left = 18; hang = 18; }
      var first = info.first || 0, tabW = 36, rtl = info.rtl || (dev.kind === 'picture' && firstStrongRtl(toks));
      var lines = breakLines(toks, w - left, first && !hang ? first : 0, tabW);
      if (rtl && info.jc === 'left') info.jc = 'right';
      var lh0 = info.base.size * 1.2 * info.line;
      if (!draw) { lines.forEach(function (l) { h += Math.max(lh0, (l.fs || info.base.size) * 1.2 * info.line, l.h); }); return h + info.before + info.after; }
      y += info.before;
      for (var li = 0; li < lines.length; li++) {
        var l = lines[li], lh = Math.max(lh0, (l.fs || info.base.size) * 1.2 * info.line, l.h);
        if (!inCell && y + lh > PH - MB && y > MT + 1) await newPage();
        if (li === 0 && label) { var lf = { size: info.base.size, b: false, i: false, fam: info.base.fam }; dev.text(label, rtl ? x + w - dev.measure(label, lf) : x + left - hang, y + lh * 0.8, lf, [0, 0, 0], false, false); }
        var avail = w - left - (li === 0 && !hang ? first : 0), ox = (rtl ? 0 : left) + (li === 0 && !hang && !rtl ? first : 0), sx = x + ox;
        if (info.jc === 'center') sx = x + ox + (avail - l.w) / 2; else if (info.jc === 'right' || rtl) sx = x + ox + (avail - l.w);
        var cxp = sx, seq = dev.kind === 'picture' ? visual(l.items, rtl) : l.items;
        seq.forEach(function (it) {
          if (it.img) { dev.image(it.img, cxp, y + lh - it.dh, it.dw, it.dh); cxp += it.dw; return; }
          if (!it.tab && (!it.sp || it.ul)) dev.text(it.t, cxp, y + lh * 0.8, it.f, it.col, it.ul, false);
          cxp += it.w;
        });
        y += lh;
        if (l.pageBreak && li < lines.length - 1) await newPage();
        else if (l.pageBreak) { y = PH; }
      }
      y += info.after; return h;
    }

    async function table(tbl) {
      var grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map(function (g) { return +wattr(g, 'w') / 20; });
      var rows = kids(tbl, 'tr');
      if (!grid.length && rows.length) { var nc = kids(rows[0], 'tc').length || 1; for (var q = 0; q < nc; q++) grid.push(CW / nc); }
      var tot = grid.reduce(function (a, b) { return a + b; }, 0); if (tot > CW) grid = grid.map(function (g) { return g * CW / tot; });
      var PAD = 4;
      for (var ri = 0; ri < rows.length; ri++) {
        var cells = [], col = 0;
        kids(rows[ri], 'tc').forEach(function (tc) {
          var pr = kid(tc, 'tcPr'), span = pr && kid(pr, 'gridSpan') ? +wattr(kid(pr, 'gridSpan'), 'val') : 1, w = 0;
          for (var s = 0; s < span; s++) w += grid[col + s] || 0;
          var shd = pr && kid(pr, 'shd'), fill = shd && wattr(shd, 'fill') && wattr(shd, 'fill') !== 'auto' ? hexColor(wattr(shd, 'fill')) : null;
          cells.push({ tc: tc, x: grid.slice(0, col).reduce(function (a, b) { return a + b; }, 0), w: w || grid[col] || 50, fill: fill }); col += span;
        });
        var rh = 0;
        for (var c = 0; c < cells.length; c++) {
          var h2 = 0, ps = kids(cells[c].tc, 'p');
          for (var pi = 0; pi < ps.length; pi++) h2 += await para(ps[pi], 0, cells[c].w - 2 * PAD, false);
          cells[c].h = h2; rh = Math.max(rh, h2);
        }
        rh = Math.max(rh + 2 * PAD - 2, 16);
        if (y + rh > PH - MB && y > MT + 1) await newPage();
        var top = y;
        for (var c2 = 0; c2 < cells.length; c2++) {
          var cl = cells[c2]; dev.rect(ML + cl.x, top, cl.w, rh, { fill: cl.fill, stroke: [0.55, 0.55, 0.55], lw: 0.5 });
          y = top + PAD - 1; var ps2 = kids(cl.tc, 'p');
          for (var pj = 0; pj < ps2.length; pj++) {
            inCell = true; await para(ps2[pj], ML + cl.x + PAD, cl.w - 2 * PAD, true); inCell = false;
            if (y > top + rh) y = top + rh;
          }
        }
        y = top + rh;
      }
      y += 8;
    }

    var blocks = kids(body);
    for (var bi2 = 0; bi2 < blocks.length; bi2++) {
      var b = blocks[bi2], ln = b.localName;
      if (opt && opt.onProgress && bi2 % 20 === 0) opt.onProgress(bi2, blocks.length);
      if (ln === 'p') {
        var info = paraInfo(b);
        if (info.pb && y > MT + 1) await newPage();
        if (info.keep && y + info.base.size * 4 > PH - MB) await newPage();
        await para(b, ML, CW, true, info);
      } else if (ln === 'tbl') await table(b);
      else if (ln === 'sdt') { kids(kid(b, 'sdtContent')).forEach(function (n) { blocks.splice(bi2 + 1, 0, n); }); }
    }
    return pageCount;
  }

  // ---------- XLSX ----------
  function colIndex(ref) { var m = /^([A-Z]+)/.exec(ref), n = 0; for (var i = 0; i < m[1].length; i++) n = n * 26 + m[1].charCodeAt(i) - 64; return n - 1; }
  var BUILTIN_FMT = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%' };
  function isDateFmt(id, code) {
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
    if (!code) return false; var c = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
    return /[ymdhs]/i.test(c) && !/[0#]/.test(c.replace(/[ymdhs:\/\-\. ,apm]/gi, '') ) ;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(v, code) {
    var ms = Math.round((v - 25569) * 86400000), dt = new Date(ms), hasD = !code || /[dmy]/i.test(code.replace(/"[^"]*"/g, '')), hasT = code && /h|s/i.test(code.replace(/"[^"]*"/g, ''));
    var ds = dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate()), ts = pad(dt.getUTCHours()) + ':' + pad(dt.getUTCMinutes());
    if (code && /^\s*h/i.test(code) && !/[dy]/i.test(code)) return ts;
    return hasT && hasD && (v % 1) ? ds + ' ' + ts : ds;
  }
  function fmtNum(v, code, id) {
    code = code || BUILTIN_FMT[id] || 'General';
    if (/^general$/i.test(code) || code === '@') { if (Math.abs(v) >= 1e11 || (Math.abs(v) < 1e-6 && v !== 0)) return String(v); return String(+v.toPrecision(12)); }
    var sec = code.split(';')[0].replace(/"([^"]*)"/g, '$1').replace(/\[[^\]]*\]/g, '').replace(/\\/g, '').replace(/_./g, ''), pct = /%/.test(sec), x = pct ? v * 100 : v;
    var m = /0?\.([0#]+)/.exec(sec), dec = m ? m[1].length : 0, comma = /#,##|0,0/.test(sec);
    var s = Math.abs(x).toFixed(dec); if (m) { var minDec = (m[1].match(/0/g) || []).length; if (minDec < dec) s = s.replace(new RegExp('(\\.\\d{' + minDec + '}\\d*?)0+$'), '$1').replace(/\.$/, ''); }
    if (comma) { var pr = s.split('.'); pr[0] = pr[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); s = pr.join('.'); }
    var pre = (/^[^0#\.,]+/.exec(sec) || [''])[0].replace(/%/g, ''), post = (/[^0#\.,%]+$/.exec(sec) || [''])[0];
    return (x < 0 ? '-' : '') + pre + s + (pct ? '%' : '') + post;
  }

  async function loadXlsx(buf) {
    var z = await readZip(buf);
    if (!z.has('xl/workbook.xml')) throw new Error('not xlsx');
    var wb = xml(await z.text('xl/workbook.xml')), rels = {}, ss = [], fm = {}, xfs = [], fonts = [];
    var rx = xml(await z.text('xl/_rels/workbook.xml.rels'));
    kids(rx.documentElement, 'Relationship').forEach(function (r) { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
    if (z.has('xl/sharedStrings.xml')) {
      var sx = xml(await z.text('xl/sharedStrings.xml'));
      kids(sx.documentElement, 'si').forEach(function (si) { var t = ''; var ts = si.getElementsByTagName('t'); for (var i = 0; i < ts.length; i++) { if (ts[i].parentNode.localName === 'rPh') continue; t += ts[i].textContent; } ss.push(t); });
    }
    if (z.has('xl/styles.xml')) {
      var st = xml(await z.text('xl/styles.xml')), nf = kid(st.documentElement, 'numFmts');
      kids(nf, 'numFmt').forEach(function (n) { fm[n.getAttribute('numFmtId')] = n.getAttribute('formatCode'); });
      kids(kid(st.documentElement, 'fonts'), 'font').forEach(function (f) { fonts.push({ b: !!kid(f, 'b') }); });
      kids(kid(st.documentElement, 'cellXfs'), 'xf').forEach(function (x) { var id = +x.getAttribute('numFmtId') || 0, fo = fonts[+x.getAttribute('fontId') || 0] || {}; xfs.push({ id: id, code: fm[id], date: isDateFmt(id, fm[id]), b: fo.b, right: (kid(x, 'alignment') && wattr0(kid(x, 'alignment'), 'horizontal')) || '' }); });
    }
    function wattr0(e, n) { return e.getAttribute(n); }
    var sheets = [];
    kids(kid(wb.documentElement, 'sheets'), 'sheet').forEach(function (s) {
      var rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id'), t = rels[rid] || '';
      sheets.push({ name: s.getAttribute('name'), path: 'xl/' + t.replace(/^\//, '').replace(/^xl\//, ''), state: s.getAttribute('state') });
    });
    return { z: z, ss: ss, xfs: xfs, sheets: sheets };
  }
  function cellText(c, W) {
    var t = c.getAttribute('t'), s = +c.getAttribute('s') || 0, xf = W.xfs[s] || {}, v = kid(c, 'v'), val = v ? v.textContent : '';
    if (t === 's') return { v: W.ss[+val] || '', xf: xf, num: false };
    if (t === 'inlineStr') { var is = kid(c, 'is'); return { v: is ? is.textContent : '', xf: xf, num: false }; }
    if (t === 'str') return { v: val, xf: xf, num: false };
    if (t === 'b') return { v: val === '1' ? 'TRUE' : 'FALSE', xf: xf, num: false };
    if (t === 'e') return { v: val, xf: xf, num: false };
    if (val === '') return { v: '', xf: xf, num: false };
    var n = parseFloat(val); if (isNaN(n)) return { v: val, xf: xf, num: false };
    return { v: xf.date ? fmtDate(n, xf.code) : fmtNum(n, xf.code, xf.id), xf: xf, num: true };
  }

  async function xlsxToPdf(W, dev, opt) {
    var total = 0, FS = 9, RH = 15, pages = 0, MAXROWS = 6000;
    for (var si = 0; si < W.sheets.length; si++) {
      var sh = W.sheets[si]; if (sh.state === 'hidden' || sh.state === 'veryHidden') continue;
      if (!W.z.has(sh.path)) continue;
      if (opt.onProgress) opt.onProgress(si, W.sheets.length, sh.name);
      var sx = xml(await W.z.text(sh.path)), cols = {}, defW = 8.43, sfp = kid(sx.documentElement, 'sheetFormatPr');
      if (sfp && sfp.getAttribute('defaultColWidth')) defW = +sfp.getAttribute('defaultColWidth');
      kids(kid(sx.documentElement, 'cols'), 'col').forEach(function (c) { for (var k = +c.getAttribute('min'); k <= +c.getAttribute('max') && k < 300; k++) cols[k - 1] = { w: +c.getAttribute('width'), hidden: c.getAttribute('hidden') === '1' }; });
      var rows = [], maxC = 0, merges = {};
      kids(kid(sx.documentElement, 'mergeCells'), 'mergeCell').forEach(function (m) { var p = m.getAttribute('ref').split(':'); if (p.length === 2) { var a = /([A-Z]+)(\d+)/.exec(p[0]), b = /([A-Z]+)(\d+)/.exec(p[1]); merges[(+a[2]) + ':' + colIndex(a[1])] = { c2: colIndex(b[1]), r2: +b[2] }; } });
      kids(kid(sx.documentElement, 'sheetData'), 'row').forEach(function (r) {
        if (rows.length >= MAXROWS) return; if (r.getAttribute('hidden') === '1') return;
        var rn = +r.getAttribute('r'), cells = {}, any = false;
        kids(r, 'c').forEach(function (c) { var ci = colIndex(c.getAttribute('r')), ct = cellText(c, W); if (ct.v !== '') { any = true; cells[ci] = ct; if (ci > maxC) maxC = ci; } });
        rows.push({ n: rn, cells: cells, any: any, h: r.getAttribute('ht') ? +r.getAttribute('ht') * 0.75 * 0 + +r.getAttribute('ht') : RH });
      });
      while (rows.length && !rows[rows.length - 1].any) rows.pop();
      var ncol = maxC + 1, cw = [];
      for (var c = 0; c < ncol; c++) { var ci = cols[c]; cw.push(ci && ci.hidden ? 0 : Math.max(14, ((ci ? ci.w : defW) * 5.4 + 4))); }
      // numbers and dates must never show as ####, so widen those columns to fit
      rows.forEach(function (r) { for (var cc0 in r.cells) { var ce = r.cells[cc0]; if (ce.num) { var need = dev.measure(ce.v, ce.xf.b ? { size: FS, b: true, i: false, fam: 'h' } : { size: FS, b: false, i: false, fam: 'h' }) + 6; if (cw[cc0] && need > cw[cc0]) cw[cc0] = Math.min(need, 160); } } });
      var totalW = cw.reduce(function (a, b) { return a + b; }, 0);
      var landscape = totalW > 520, PW = landscape ? 841.9 : 595.3, PH = landscape ? 595.3 : 841.9, M = 28, avail = PW - 2 * M, scale = 1;
      if (opt.fit && totalW > avail) scale = Math.max(0.6, avail / totalW);
      var f = { size: FS * scale, b: false, i: false, fam: 'h' }, fb = { size: FS * scale, b: true, i: false, fam: 'h' };
      // split columns into page strips
      var strips = [], cur = [], w0 = 0;
      for (var c3 = 0; c3 < ncol; c3++) { var wc = cw[c3] * scale; if (w0 + wc > avail && cur.length) { strips.push(cur); cur = []; w0 = 0; } cur.push(c3); w0 += wc; }
      if (cur.length) strips.push(cur);
      if (!rows.length) { await dev.newPage(PW, PH); pages++; dev.text(sh.name + ' (empty sheet)', M, M + 12, f, [0.4, 0.4, 0.4], false); continue; }
      for (var sp = 0; sp < strips.length; sp++) {
        var strip = strips[sp], y = M, top = true, ri = 0;
        while (ri < rows.length) {
          if (pages > 400) throw new Error('too many pages');
          await dev.newPage(PW, PH); pages++; y = M;
          dev.text(sh.name + (strips.length > 1 ? '  (columns part ' + (sp + 1) + ' of ' + strips.length + ')' : ''), M, y + 8, { size: 8, b: true, i: false, fam: 'h' }, [0.4, 0.4, 0.4], false); y += 16;
          while (ri < rows.length) {
            var row = rows[ri], rh = Math.max(row.h, 12) * scale; if (y + rh > PH - M) break;
            var x = M;
            for (var k = 0; k < strip.length; k++) {
              var cc = strip[k], wcell = cw[cc] * scale; if (!wcell) continue;
              var cell = row.cells[cc], span = merges[row.n + ':' + cc];
              if (span) { for (var q = cc + 1; q <= span.c2; q++) if (strip.indexOf(q) > -1) wcell += cw[q] * scale; }
              dev.rect(x, y, wcell, rh, { stroke: [0.78, 0.78, 0.78], lw: 0.4 });
              if (cell && cell.v !== '') {
                var ff = cell.xf.b ? fb : f, txt = cell.v.replace(/\s*[\r\n]+\s*/g, ' '), tw = dev.measure(txt, ff), maxw = wcell - 4;
                if (tw > maxw) { if (cell.num) txt = '#'.repeat(Math.max(1, Math.floor(maxw / dev.measure('#', ff)))); else { while (txt.length > 1 && dev.measure(txt, ff) > maxw) txt = txt.slice(0, -1); } tw = dev.measure(txt, ff); }
                var rtl = dev.kind === 'picture' && RTL_RE.test(txt), tx = (cell.num || cell.xf.right === 'right' || rtl) ? x + wcell - tw - 2 : cell.xf.right === 'center' ? x + (wcell - tw) / 2 : x + 2;
                dev.text(txt, tx, y + rh * 0.72, ff, [0, 0, 0], false, rtl);
              }
              x += wcell;
            }
            y += rh; ri++;
          }
        }
      }
    }
    return pages;
  }
  function xlsxHasNonLatin(W, texts) { return /[^\u0000-\u00ff\u2018\u2019\u201c\u201d\u2013\u2014\u2022\u2026\u20ac\u2122]/.test(texts); }

  root.FXOfficePdf = {
    readZip: readZip, makePdfDevice: makePdfDevice, makePictureDevice: makePictureDevice,
    loadDocx: loadDocx, docxToPdf: docxToPdf, docHasNonLatin: docHasNonLatin,
    loadXlsx: loadXlsx, xlsxToPdf: xlsxToPdf, xlsxText: async function (W) { return W.ss.join(' '); }
  };
})(window);

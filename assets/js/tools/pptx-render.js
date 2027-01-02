// Fixlytools - PowerPoint (.pptx) slide renderer (global FXPptx). Reads the file in the browser and draws every slide on a canvas.
// It handles text, pictures, simple shapes, tables, groups, themes, masters and layouts. Charts, SmartArt, videos and animations are not drawn.
(function (root) {
  'use strict';
  var EMU = 12700; // EMU per point
  function xml(s) { var d = new DOMParser().parseFromString(s, 'application/xml'); if (d.getElementsByTagName('parsererror').length) throw new Error('bad xml'); return d; }
  function kids(el, n) { var r = [], c = el ? el.childNodes : []; for (var i = 0; i < c.length; i++) if (c[i].nodeType === 1 && (!n || c[i].localName === n)) r.push(c[i]); return r; }
  function kid(el, n) { return kids(el, n)[0] || null; }
  function path(el, p) { var cur = el, parts = p.split('/'); for (var i = 0; i < parts.length && cur; i++) cur = kid(cur, parts[i]); return cur; }
  function at(el, n) { return el ? el.getAttribute(n) : null; }
  function num(el, n, d) { var v = at(el, n); return v === null || v === '' || isNaN(+v) ? d : +v; }
  function rid(el) { return at(el, 'r:embed') || at(el, 'r:id') || at(el, 'r:link'); }
  function dirname(p) { var i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
  function resolve(base, target) {
    if (target.charAt(0) === '/') return target.slice(1);
    var parts = dirname(base).split('/').filter(Boolean);
    target.split('/').forEach(function (s) { if (s === '..') parts.pop(); else if (s !== '.' && s) parts.push(s); });
    return parts.join('/');
  }

  // ---------- colours ----------
  function rgb2hsl(r, g, b) { r /= 255; g /= 255; b /= 255; var mx = Math.max(r, g, b), mn = Math.min(r, g, b), h = 0, s = 0, l = (mx + mn) / 2; if (mx !== mn) { var d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; } return [h, s, l]; }
  function hsl2rgb(h, s, l) { function f(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; } if (!s) { var v = Math.round(l * 255); return [v, v, v]; } var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [Math.round(f(p, q, h + 1 / 3) * 255), Math.round(f(p, q, h) * 255), Math.round(f(p, q, h - 1 / 3) * 255)]; }
  function hex(h) { h = (h || '000000').replace('#', ''); if (h.length !== 6) h = '000000'; return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)]; }
  var PRST = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080', orange: 'FFA500', purple: '800080', cyan: '00FFFF', magenta: 'FF00FF', ltGray: 'D3D3D3', dkGray: 'A9A9A9', dkBlue: '00008B', dkRed: '8B0000', dkGreen: '006400' };

  // ---------- loading ----------
  async function load(buf) {
    var zip = await FXOfficePdf.readZip(buf);
    if (!zip.has('ppt/presentation.xml')) throw new Error('not a pptx');
    var P = { zip: zip, cache: {}, rels: {}, unsupported: { chart: 0, smartart: 0, media: 0, ole: 0, image: 0 } };
    P.text = async function (p) { if (P.cache[p] === undefined) { var t = await zip.text(p); P.cache[p] = t ? xml(t) : null; } return P.cache[p]; };
    P.relsOf = async function (p) {
      if (P.rels[p]) return P.rels[p];
      var rp = dirname(p) + '/_rels/' + p.slice(p.lastIndexOf('/') + 1) + '.rels', d = await P.text(rp), m = {};
      if (d) kids(d.documentElement, 'Relationship').forEach(function (r) { m[at(r, 'Id')] = { target: at(r, 'Target'), type: at(r, 'Type'), mode: at(r, 'TargetMode'), path: resolve(p, at(r, 'Target') || '') }; });
      return (P.rels[p] = m);
    };
    var pres = await P.text('ppt/presentation.xml'), prel = await P.relsOf('ppt/presentation.xml'), sz = path(pres.documentElement, 'sldSz');
    P.W = num(sz, 'cx', 9144000) / EMU; P.H = num(sz, 'cy', 5143500) / EMU;
    P.defStyle = path(pres.documentElement, 'defaultTextStyle');
    P.slides = [];
    kids(path(pres.documentElement, 'sldIdLst'), 'sldId').forEach(function (s) { var r = prel[at(s, 'r:id')]; if (r) P.slides.push(r.path); });
    if (!P.slides.length) throw new Error('no slides');
    P.images = {};
    return P;
  }

  // master / layout / theme for one slide
  async function context(P, slidePath) {
    var sdoc = await P.text(slidePath), srel = await P.relsOf(slidePath), layoutPath = null;
    Object.keys(srel).forEach(function (k) { if (/slideLayout$/.test(srel[k].type)) layoutPath = srel[k].path; });
    var ldoc = layoutPath ? await P.text(layoutPath) : null, lrel = layoutPath ? await P.relsOf(layoutPath) : {}, masterPath = null;
    Object.keys(lrel).forEach(function (k) { if (/slideMaster$/.test(lrel[k].type)) masterPath = lrel[k].path; });
    var mdoc = masterPath ? await P.text(masterPath) : null, mrel = masterPath ? await P.relsOf(masterPath) : {}, themePath = null;
    Object.keys(mrel).forEach(function (k) { if (/theme$/.test(mrel[k].type)) themePath = mrel[k].path; });
    var tdoc = themePath ? await P.text(themePath) : null, theme = { colors: {}, major: 'Calibri', minor: 'Calibri' };
    if (tdoc) {
      var cs = path(tdoc.documentElement, 'themeElements/clrScheme');
      kids(cs).forEach(function (c) { var v = kid(c); if (v) theme.colors[c.localName] = v.localName === 'sysClr' ? (at(v, 'lastClr') || '000000') : at(v, 'val'); });
      var fs = path(tdoc.documentElement, 'themeElements/fontScheme');
      var mj = path(fs, 'majorFont/latin'), mn = path(fs, 'minorFont/latin'); if (mj) theme.major = at(mj, 'typeface'); if (mn) theme.minor = at(mn, 'typeface');
    }
    var cm = mdoc ? kid(mdoc.documentElement, 'clrMap') : null, map = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
    if (cm) ['bg1', 'tx1', 'bg2', 'tx2'].forEach(function (k) { if (at(cm, k)) map[k] = at(cm, k); });
    var lov = ldoc && kid(ldoc.documentElement, 'clrMapOvr'); var ov = lov && kid(lov, 'overrideClrMapping');
    if (ov) ['bg1', 'tx1', 'bg2', 'tx2'].forEach(function (k) { if (at(ov, k)) map[k] = at(ov, k); });
    return { sdoc: sdoc, ldoc: ldoc, mdoc: mdoc, srel: srel, lrel: lrel, mrel: mrel, slidePath: slidePath, layoutPath: layoutPath, masterPath: masterPath, theme: theme, cmap: map };
  }

  function colorOf(C, el) { // el: element that contains a colour child
    var c = el && (kid(el, 'srgbClr') || kid(el, 'schemeClr') || kid(el, 'sysClr') || kid(el, 'prstClr') || kid(el, 'hslClr') || kid(el, 'scrgbClr'));
    if (!c) return null;
    var rgb, n = c.localName, v = at(c, 'val');
    if (n === 'srgbClr') rgb = hex(v);
    else if (n === 'sysClr') rgb = hex(at(c, 'lastClr'));
    else if (n === 'prstClr') rgb = hex(PRST[v] || '000000');
    else if (n === 'schemeClr') { var key = C.cmap[v] || v; if (v === 'phClr') return C.ph || [0, 0, 0, 1]; rgb = hex(C.theme.colors[key] || C.theme.colors[v] || '000000'); }
    else rgb = [0, 0, 0];
    var a = 1, hsl = null;
    kids(c).forEach(function (m) {
      var val = num(m, 'val', 100000) / 100000, k = m.localName;
      if (k === 'alpha') a = val;
      else if (k === 'lumMod' || k === 'lumOff' || k === 'tint' || k === 'shade' || k === 'satMod') {
        hsl = hsl || rgb2hsl(rgb[0], rgb[1], rgb[2]);
        if (k === 'tint' || k === 'shade') {
          rgb = rgb.map(function (ch) { var l = Math.pow(ch / 255, 2.2); l = k === 'tint' ? l * val + (1 - val) : l * val; return Math.round(Math.pow(Math.max(0, Math.min(1, l)), 1 / 2.2) * 255); }); hsl = null; return;
        }
        if (k === 'lumMod') hsl[2] = Math.min(1, hsl[2] * val); else if (k === 'lumOff') hsl[2] = Math.min(1, hsl[2] + val);
        else if (k === 'satMod') hsl[1] = Math.min(1, hsl[1] * val);
        rgb = hsl2rgb(hsl[0], hsl[1], hsl[2]); hsl = null;
      }
    });
    return [rgb[0], rgb[1], rgb[2], a];
  }
  function css(c) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (c[3] === undefined ? 1 : c[3]) + ')'; }

  // ---------- text styles ----------
  function lvlProps(el, lvl) { return el ? kid(el, 'lvl' + (lvl + 1) + 'pPr') : null; }
  function phOf(sp) { return path(sp, 'nvSpPr/nvPr/ph'); }
  function findPh(doc, ph) {
    if (!doc || !ph) return null;
    var tree = path(doc.documentElement, 'cSld/spTree'), found = null, idx = at(ph, 'idx'), type = at(ph, 'type') || 'body';
    function norm(t) { return t === 'ctrTitle' ? 'title' : (t === 'subTitle' || t === 'obj' || !t) ? 'body' : t; }
    kids(tree, 'sp').forEach(function (s) {
      var p = phOf(s); if (!p || found) return;
      if (idx !== null && at(p, 'idx') === idx && idx !== '0') found = s;
    });
    if (!found) kids(tree, 'sp').forEach(function (s) { var p = phOf(s); if (!p || found) return; if (norm(at(p, 'type')) === norm(type) && !(idx && idx !== '0' && at(p, 'idx') && doc.__strict)) found = s; });
    return found;
  }
  function xfrmOf(sp) { var x = path(sp, 'spPr/xfrm') || path(sp, 'grpSpPr/xfrm') || kid(sp, 'xfrm'); return x; }
  function readXfrm(x) {
    if (!x) return null; var off = kid(x, 'off'), ext = kid(x, 'ext');
    if (!off || !ext) return null;
    return { x: num(off, 'x', 0) / EMU, y: num(off, 'y', 0) / EMU, w: num(ext, 'cx', 0) / EMU, h: num(ext, 'cy', 0) / EMU, rot: num(x, 'rot', 0) / 60000, fh: at(x, 'flipH') === '1', fv: at(x, 'flipV') === '1' };
  }

  // merged property bag for paragraph/run at level lvl
  function styleChain(C, ph, sp, layoutSp, masterSp, kind) {
    var list = []; // lowest priority first
    if (C.P.defStyle) list.push(C.P.defStyle);
    if (C.mdoc) {
      var tx = path(C.mdoc.documentElement, 'txStyles'), which = null;
      if (ph) { var t = at(ph, 'type'); which = (t === 'title' || t === 'ctrTitle') ? 'titleStyle' : (t === 'dt' || t === 'ftr' || t === 'sldNum') ? 'otherStyle' : 'bodyStyle'; }
      if (tx && which) list.push(kid(tx, which));
    }
    [masterSp, layoutSp].forEach(function (s) { if (s) { var ls = path(s, 'txBody/lstStyle'); if (ls) list.push(ls); } });
    var own = path(sp, 'txBody/lstStyle'); if (own) list.push(own);
    return list;
  }
  function merged(list, lvl) {
    var pp = {}, rp = {};
    list.forEach(function (ls) {
      var p = lvlProps(ls, lvl); if (!p) return;
      ['algn', 'marL', 'indent', 'rtl'].forEach(function (a) { if (at(p, a) !== null) pp[a] = at(p, a); });
      kids(p).forEach(function (c) {
        var k = c.localName;
        if (k === 'lnSpc' || k === 'spcBef' || k === 'spcAft' || k === 'buNone' || k === 'buChar' || k === 'buAutoNum' || k === 'buClr' || k === 'buSzPct' || k === 'buFont') { if (/^bu(None|Char|AutoNum)$/.test(k)) { delete pp.buNone; delete pp.buChar; delete pp.buAutoNum; } pp[k] = c; }
        if (k === 'defRPr') mergeR(rp, c);
      });
    });
    return { p: pp, r: rp };
  }
  function mergeR(rp, el) {
    if (!el) return;
    ['sz', 'b', 'i', 'u', 'strike', 'baseline', 'cap'].forEach(function (a) { if (at(el, a) !== null) rp[a] = at(el, a); });
    kids(el).forEach(function (c) {
      var k = c.localName;
      if (k === 'solidFill') rp.fill = c; else if (k === 'latin') rp.latin = at(c, 'typeface'); else if (k === 'ea' && !rp.latin) rp.ea = at(c, 'typeface'); else if (k === 'cs') rp.cs = at(c, 'typeface');
    });
  }

  function famOf(C, name) {
    if (!name || name === '+mn-lt' || name === '+mn-ea') name = C.theme.minor; else if (name === '+mj-lt' || name === '+mj-ea') name = C.theme.major;
    var l = (name || '').toLowerCase(), base;
    if (/consolas|courier|mono|menlo/.test(l)) base = 'monospace'; else if (/times|georgia|cambria|garamond|palatino|book antiqua|serif|minion/.test(l) && !/sans/.test(l)) base = 'serif'; else base = 'sans-serif';
    var alt = base === 'serif' ? '"Times New Roman","Liberation Serif",' : base === 'monospace' ? '"Courier New","Liberation Mono",' : (/calibri/.test(l) ? 'Carlito,' : '') + 'Arial,"Liberation Sans",Helvetica,';
    return '"' + String(name || 'Arial').replace(/"/g, '') + '",' + alt + base;
  }

  // ---------- drawing ----------
  async function getImage(P, path) {
    if (P.images[path] !== undefined) return P.images[path];
    var bytes = await P.zip.read(path), bm = null;
    if (bytes) {
      var mime = /\.png$/i.test(path) ? 'image/png' : /\.gif$/i.test(path) ? 'image/gif' : /\.(jpe?g)$/i.test(path) ? 'image/jpeg' : /\.webp$/i.test(path) ? 'image/webp' : /\.bmp$/i.test(path) ? 'image/bmp' : /\.svg$/i.test(path) ? 'image/svg+xml' : 'application/octet-stream';
      try { bm = await createImageBitmap(new Blob([bytes], { type: mime })); } catch (e) { bm = null; }
    }
    return (P.images[path] = bm);
  }

  function shapePath(ctx, g, x, y, w, h, adj) {
    ctx.beginPath();
    if (g === 'ellipse') { ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); return; }
    if (g === 'roundRect') { var r = Math.min(w, h) * (adj === undefined ? 0.16667 : adj / 100000); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); return; }
    if (g === 'triangle') { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); return; }
    if (g === 'rtTriangle') { ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); return; }
    if (g === 'diamond') { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w / 2, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath(); return; }
    if (g === 'rightArrow') { var hh = h * 0.5, hx = x + w - Math.min(h * 0.5, w * 0.5); ctx.moveTo(x, y + (h - hh) / 2); ctx.lineTo(hx, y + (h - hh) / 2); ctx.lineTo(hx, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(hx, y + h); ctx.lineTo(hx, y + (h + hh) / 2); ctx.lineTo(x, y + (h + hh) / 2); ctx.closePath(); return; }
    ctx.rect(x, y, w, h);
  }

  // Renders slide i. Returns { canvas, words, skipped }.
  async function renderSlide(P, i, widthPx) {
    var C = await context(P, P.slides[i]); C.P = P;
    var SC = widthPx / P.W, cv = document.createElement('canvas'); cv.width = Math.round(P.W * SC); cv.height = Math.round(P.H * SC);
    var ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    var words = [], notes = { chart: 0, smartart: 0, media: 0, ole: 0, image: 0 };
    ctx.scale(SC, SC);

    // background: slide -> layout -> master
    async function bgOf(doc, rel) {
      var bg = doc && path(doc.documentElement, 'cSld/bg'); if (!bg) return false;
      var pr = kid(bg, 'bgPr'), ref = kid(bg, 'bgRef'), f = null;
      if (pr) {
        var sf = kid(pr, 'solidFill'), gf = kid(pr, 'gradFill'), bf = kid(pr, 'blipFill');
        if (sf) f = colorOf(C, sf); else if (gf) { var gs = path(gf, 'gsLst'); f = gs && kids(gs, 'gs')[0] ? colorOf(C, kids(gs, 'gs')[0]) : null; }
        else if (bf) { var r = rel[rid(kid(bf, 'blip'))]; var im = r && await getImage(P, r.path); if (im) { ctx.drawImage(im, 0, 0, P.W, P.H); return true; } }
      } else if (ref) f = colorOf(C, ref);
      if (f) { ctx.fillStyle = css(f); ctx.fillRect(0, 0, P.W, P.H); return true; }
      return false;
    }
    (await bgOf(C.sdoc, C.srel)) || (await bgOf(C.ldoc, C.lrel)) || (await bgOf(C.mdoc, C.mrel));

    function fillFor(sp, spPr) {
      if (spPr) {
        if (kid(spPr, 'noFill')) return null;
        var sf = kid(spPr, 'solidFill'); if (sf) return colorOf(C, sf);
        var gf = kid(spPr, 'gradFill'); if (gf) { var gl = kids(path(gf, 'gsLst'), 'gs'); if (gl.length) { var a = colorOf(C, gl[0]), b = colorOf(C, gl[gl.length - 1]); return a && b ? [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2), Math.round((a[2] + b[2]) / 2), 1] : a; } }
      }
      var st = path(sp, 'style/fillRef'); if (st && num(st, 'idx', 0) > 0) return colorOf(C, st);
      return undefined;
    }
    function lineFor(sp, spPr) {
      var ln = spPr && kid(spPr, 'ln'), res = { w: 0, c: null };
      if (ln) {
        if (kid(ln, 'noFill')) return res;
        var sf = kid(ln, 'solidFill'); if (sf) { res.c = colorOf(C, sf); res.w = num(ln, 'w', 12700) / EMU; }
        else if (at(ln, 'w')) res.w = num(ln, 'w', 12700) / EMU;
        if (res.c) return res;
      }
      var st = path(sp, 'style/lnRef'); if (st && num(st, 'idx', 0) > 0 && !(ln && kid(ln, 'noFill'))) { res.c = colorOf(C, st); if (!res.w) res.w = (num(ln, 'w', 0) || 9525) / EMU; }
      return res;
    }

    async function drawTree(tree, doc, rel, T, isLayer, sourceRel) {
      var list = kids(tree);
      for (var k = 0; k < list.length; k++) {
        var el = list[k], n = el.localName;
        if (n === 'sp' || n === 'cxnSp') { if (isLayer && phOf(el)) continue; await drawSp(el, T, rel, doc); }
        else if (n === 'pic') await drawPic(el, T, rel);
        else if (n === 'grpSp') {
          var gx = path(el, 'grpSpPr/xfrm'), off = kid(gx, 'off'), ext = kid(gx, 'ext'), co = kid(gx, 'chOff'), ce = kid(gx, 'chExt');
          var T2 = T;
          if (off && ext && co && ce) {
            var sx = num(ext, 'cx', 1) / Math.max(1, num(ce, 'cx', 1)), sy = num(ext, 'cy', 1) / Math.max(1, num(ce, 'cy', 1));
            T2 = { ox: T.ox + (num(off, 'x', 0) - num(co, 'x', 0) * sx) / EMU * T.sx, oy: T.oy + (num(off, 'y', 0) - num(co, 'y', 0) * sy) / EMU * T.sy, sx: T.sx * sx, sy: T.sy * sy, raw: true };
            // children are given in child EMU units: position = T2.ox + x_emu/EMU * T2.sx
          }
          await drawTree(el, doc, rel, T2, isLayer);
        } else if (n === 'graphicFrame') await drawFrame(el, T, rel);
        else if (n === 'AlternateContent') { var ch = kid(el, 'Choice') || kid(el, 'Fallback'); if (ch) await drawTree(ch, doc, rel, T, isLayer); }
      }
    }
    function box(x, T) { return { x: T.ox + x.x * T.sx, y: T.oy + x.y * T.sy, w: x.w * T.sx, h: x.h * T.sy, rot: x.rot, fh: x.fh, fv: x.fv }; }
    function place(x, T) { return box(x, T); }
    function applyRot(b) { if (b.rot || b.fh || b.fv) { var cx = b.x + b.w / 2, cy = b.y + b.h / 2; ctx.translate(cx, cy); if (b.rot) ctx.rotate(b.rot * Math.PI / 180); ctx.scale(b.fh ? -1 : 1, b.fv ? -1 : 1); ctx.translate(-cx, -cy); } }

    async function drawPic(el, T, rel) {
      var x = readXfrm(path(el, 'spPr/xfrm')); if (!x) return;
      var b = place(x, T), blip = path(el, 'blipFill/blip'), r = blip && rel[rid(blip)];
      var im = r && await getImage(P, r.path);
      if (!im) { notes.image++; return; }
      ctx.save(); applyRot(b);
      var g = path(el, 'spPr/prstGeom'); if (g && at(g, 'prst') === 'ellipse') { shapePath(ctx, 'ellipse', b.x, b.y, b.w, b.h); ctx.clip(); }
      var sr = path(el, 'blipFill/srcRect'), l = num(sr, 'l', 0) / 100000, t = num(sr, 't', 0) / 100000, rr = num(sr, 'r', 0) / 100000, bb = num(sr, 'b', 0) / 100000;
      var sw = im.width * (1 - l - rr), sh = im.height * (1 - t - bb);
      if (sw > 0 && sh > 0) ctx.drawImage(im, im.width * l, im.height * t, sw, sh, b.x, b.y, b.w, b.h);
      ctx.restore();
    }

    async function drawSp(sp, T, rel, doc) {
      var spPr = kid(sp, 'spPr'), ph = phOf(sp), lsp = null, msp = null;
      if (ph) { lsp = findPh(C.ldoc, ph); msp = findPh(C.mdoc, ph); }
      var x = readXfrm(spPr && kid(spPr, 'xfrm')) || (lsp && readXfrm(path(lsp, 'spPr/xfrm'))) || (msp && readXfrm(path(msp, 'spPr/xfrm')));
      if (!x) return;
      var b = place(x, T), geom = spPr && path(spPr, 'prstGeom'), g = geom ? at(geom, 'prst') : 'rect';
      if (spPr && kid(spPr, 'custGeom')) g = 'rect';
      if (sp.localName === 'cxnSp' || g === 'line' || g === 'straightConnector1') {
        var ln = lineFor(sp, spPr); if (!ln.c) return;
        ctx.save(); applyRot(b); ctx.strokeStyle = css(ln.c); ctx.lineWidth = Math.max(0.25, ln.w || 1); ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x + b.w, b.y + b.h); ctx.stroke(); ctx.restore(); return;
      }
      var fill = fillFor(sp, spPr), ln2 = lineFor(sp, spPr);
      if (fill === undefined && ph && (lsp || msp)) { var inh = fillFor(lsp || msp, kid(lsp || msp, 'spPr')); if (inh) fill = inh; }
      var bf = spPr && kid(spPr, 'blipFill'); var fr = path(sp, 'style/fontRef'); C.defCol = fr ? colorOf(C, fr) : null;
      ctx.save(); applyRot(b);
      var av = geom && path(geom, 'avLst/gd'); var adj = av ? num({ getAttribute: function () { return (at(av, 'fmla') || '').replace('val ', ''); } }, 'x', undefined) : undefined;
      if (bf) { var rb = rel[rid(kid(bf, 'blip'))], bi = rb && await getImage(P, rb.path); if (bi) { shapePath(ctx, g, b.x, b.y, b.w, b.h, adj); ctx.save(); ctx.clip(); ctx.drawImage(bi, b.x, b.y, b.w, b.h); ctx.restore(); } }
      else if (fill) { shapePath(ctx, g, b.x, b.y, b.w, b.h, adj); ctx.fillStyle = css(fill); ctx.fill(); }
      if (ln2.c && ln2.w) { shapePath(ctx, g, b.x, b.y, b.w, b.h, adj); ctx.strokeStyle = css(ln2.c); ctx.lineWidth = ln2.w; ctx.stroke(); }
      var tb = kid(sp, 'txBody');
      if (tb && (!rot90(x))) await drawText(sp, tb, b, ph, lsp, msp, T, !x.rot);
      else if (tb) await drawText(sp, tb, b, ph, lsp, msp, T, false);
      ctx.restore();
    }
    function rot90(x) { return false; }

    async function drawText(sp, tb, b, ph, lsp, msp, T, collect) {
      var bp = kid(tb, 'bodyPr'), lbp = lsp && path(lsp, 'txBody/bodyPr'), mbp = msp && path(msp, 'txBody/bodyPr');
      function pick(a, d) { var v = at(bp, a); if (v === null && lbp) v = at(lbp, a); if (v === null && mbp) v = at(mbp, a); return v === null ? d : v; }
      var L = +pick('lIns', 91440) / EMU * T.sx, R = +pick('rIns', 91440) / EMU * T.sx, Tp = +pick('tIns', 45720) / EMU * T.sy, Bt = +pick('bIns', 45720) / EMU * T.sy;
      var anchor = pick('anchor', 't'), wrap = pick('wrap', 'square') !== 'none', vert = pick('vert', 'horz');
      if (vert !== 'horz') return;
      var af = bp && kid(bp, 'normAutofit') || (lbp && kid(lbp, 'normAutofit')), fontScale = af ? num(af, 'fontScale', 100000) / 100000 : 1, autoShrink = !!af;
      var iw = b.w - L - R, ih = b.h - Tp - Bt, chain = styleChain(C, ph, sp, lsp, msp);
      var paras = kids(tb, 'p');

      function build(scale) {
        var out = [], counters = {}, totalH = 0;
        paras.forEach(function (p) {
          var ppr = kid(p, 'pPr'), lvl = num(ppr, 'lvl', 0), m = merged(chain, lvl), pp = m.p, rp0 = m.r; if (C.defCol && !ph) delete rp0.fill;
          if (ppr) { ['algn', 'marL', 'indent', 'rtl'].forEach(function (a) { if (at(ppr, a) !== null) pp[a] = at(ppr, a); }); kids(ppr).forEach(function (c) { var k = c.localName; if (/^(lnSpc|spcBef|spcAft|buClr|buSzPct|buFont)$/.test(k)) pp[k] = c; if (/^bu(None|Char|AutoNum)$/.test(k)) { delete pp.buNone; delete pp.buChar; delete pp.buAutoNum; pp[k] = c; } }); mergeR(rp0, kid(ppr, 'defRPr')); }
          var toks = [], base = Object.assign({}, rp0), lastSize = 18;
          function runFont(rPr) { var r = Object.assign({}, base); mergeR(r, rPr); var size = (r.sz ? +r.sz / 100 : 18) * scale * Math.min(T.sx, T.sy); lastSize = size; var col = r.fill ? colorOf(C, r.fill) : null; return { size: size, b: r.b === '1', i: r.i === '1', u: r.u && r.u !== 'none', strike: r.strike && r.strike !== 'noStrike', fam: famOf(C, r.latin), col: col || C.defCol || [0, 0, 0, 1], sup: r.baseline && +r.baseline > 0, sub: r.baseline && +r.baseline < 0, caps: r.cap === 'all' }; }
          kids(p).forEach(function (c) {
            var k = c.localName, f;
            if (k === 'r' || k === 'fld') {
              var rPr = kid(c, 'rPr'), t = (kid(c, 't') || {}).textContent || ''; f = runFont(rPr);
              if (k === 'fld' && at(c, 'type') === 'slidenum') t = String(i + 1);
              if (f.caps) t = t.toUpperCase();
              t.split(/(\s+)/).forEach(function (w) { if (w !== '') toks.push({ t: w, f: f, sp: /^\s+$/.test(w) }); });
            } else if (k === 'br') { f = runFont(kid(c, 'rPr')); toks.push({ br: true, f: f }); }
          });
          var endF = runFont(kid(p, 'endParaRPr')); var empty = !toks.length;
          // bullet
          var bullet = null, rtl = pp.rtl === '1';
          var marL = +(pp.marL || 0) / EMU * T.sx, ind = +(pp.indent || 0) / EMU * T.sx;
          if (!pp.buNone && !empty) {
            var bf = toks.find(function (q) { return q.f; }).f;
            if (pp.buChar) { var ch = at(pp.buChar, 'char') || '\u2022', bfont = pp.buFont ? at(pp.buFont, 'typeface') : ''; if (/wingdings|symbol/i.test(bfont)) ch = { '\u00A7': '\u25AA', '\u00D8': '\u27A2', 'v': '\u2756', '\u00FC': '\u2713', 'l': '\u25CF', 'n': '\u25A0', 'q': '\u274D', '\u00A8': '\u25A1' }[ch] || '\u2022'; bullet = ch; }
            else if (pp.buAutoNum) { counters[lvl] = (counters[lvl] || 0) + 1; var kind = at(pp.buAutoNum, 'type') || 'arabicPeriod', nn = counters[lvl]; bullet = (/alpha(Lc|Uc)/.test(kind) ? String.fromCharCode((/Uc/.test(kind) ? 64 : 96) + ((nn - 1) % 26 + 1)) : /roman/i.test(kind) ? nn + '' : nn + '') + (/ParenBoth/.test(kind) ? ')' : /ParenR/.test(kind) ? ')' : '.'); }
            // reset deeper counters
            Object.keys(counters).forEach(function (q) { if (+q > lvl) delete counters[q]; });
            if (bullet) bullet = { ch: bullet, f: Object.assign({}, bf, { b: false, i: false, u: false }), col: pp.buClr ? colorOf(C, pp.buClr) : null };
          } else if (!bullet) { Object.keys(counters).forEach(function (q) { if (+q >= lvl) delete counters[q]; }); }
          var spc = function (el, sz) { if (!el) return 0; var pts = kid(el, 'spcPts'), pct = kid(el, 'spcPct'); if (pts) return num(pts, 'val', 0) / 100 * Math.min(T.sx, T.sy) * scale; if (pct) return num(pct, 'val', 0) / 100000 * sz * 1.2; return 0; };
          var ln = pp.lnSpc, lnPct = ln && kid(ln, 'spcPct') ? num(kid(ln, 'spcPct'), 'val', 100000) / 100000 : 1, lnPts = ln && kid(ln, 'spcPts') ? num(kid(ln, 'spcPts'), 'val', 0) / 100 * Math.min(T.sx, T.sy) : 0;
          var firstX = marL + (ind < 0 ? ind : 0) + (ind > 0 ? ind : 0), textX = marL + (ind > 0 ? 0 : 0);
          var left = marL + ind, avail = Math.max(10, iw - marL - (wrap ? 0 : -1e6));
          // wrap
          var lines = [], cur = { toks: [], w: 0 }, startIndent = marL + (bullet ? Math.max(0, ind) : ind);
          if (bullet) startIndent = marL + ind; // first line starts at marL+indent, bullet drawn there
          var bw0 = 0; if (bullet) { ctx.font = bullet.f.size + 'px ' + bullet.f.fam; bw0 = ctx.measureText(bullet.ch + ' ').width; }
          var firstStart = bullet ? (ind < 0 ? marL : marL + ind + bw0) : marL + ind;
          var firstLineAvail = iw - firstStart, otherAvail = iw - marL;
          function measure(tk) { ctx.font = (tk.f.i ? 'italic ' : '') + (tk.f.b ? 'bold ' : '') + tk.f.size + 'px ' + tk.f.fam; return ctx.measureText(tk.t).width; }
          var bw = 0; if (bullet) { ctx.font = bullet.f.size + 'px ' + bullet.f.fam; bw = ctx.measureText(bullet.ch + ' ').width; }
          function limit() { return (lines.length === 0 ? firstLineAvail : otherAvail) - (lines.length === 0 && bullet ? 0 : 0); }
          toks.forEach(function (tk) {
            if (tk.br) { lines.push(cur); cur = { toks: [], w: 0, brk: true }; return; }
            tk.w = measure(tk);
            var lim = wrap ? limit() : 1e9;
            if (!tk.sp && cur.toks.length && cur.w + tk.w > lim) { while (cur.toks.length && cur.toks[cur.toks.length - 1].sp) { cur.w -= cur.toks[cur.toks.length - 1].w; cur.toks.pop(); } lines.push(cur); cur = { toks: [], w: 0 }; }
            if (tk.sp && !cur.toks.length && lines.length) return;
            cur.toks.push(tk); cur.w += tk.w;
          });
          lines.push(cur);
          var szMax = Math.max(endF.size, 1); toks.forEach(function (q) { if (q.f) szMax = Math.max(szMax, q.f.size); });
          var before = spc(pp.spcBef, szMax), after = spc(pp.spcAft, szMax);
          var lh = lnPts ? lnPts * scale : szMax * 1.2 * lnPct;
          var ph2 = before + lines.length * lh + after;
          out.push({ lines: lines, algn: pp.algn || 'l', rtl: rtl, marL: marL, ind: ind, bullet: bullet, bw: bw, firstStart: firstStart, lh: lh, before: before, after: after, h: ph2, size: szMax, empty: empty });
          totalH += ph2;
        });
        return { paras: out, h: totalH };
      }
      var lay = build(fontScale);
      if (autoShrink || true) { var sc = fontScale, guard = 0; if (autoShrink) while (lay.h > ih + 1 && sc > 0.4 && guard++ < 12) { sc *= 0.92; lay = build(sc); } }
      var y0 = b.y + Tp + (anchor === 'ctr' ? (ih - lay.h) / 2 : anchor === 'b' ? ih - lay.h : 0);
      if (lay.h > ih && anchor !== 't') y0 = Math.max(b.y, y0);
      var y = y0;
      lay.paras.forEach(function (pa) {
        y += pa.before;
        pa.lines.forEach(function (ln, li) {
          var maxSize = 0; ln.toks.forEach(function (q) { maxSize = Math.max(maxSize, q.f.size); }); if (!maxSize) maxSize = pa.size;
          var base = y + pa.lh * 0.8 + (pa.lh - maxSize * 1.2) / 2 * 0 ;
          var avail = iw - pa.marL - (li === 0 ? Math.max(0, pa.ind) * 0 : 0);
          var startX, rtl = pa.rtl, a = pa.algn;
          var off0 = li === 0 ? pa.firstStart : pa.marL, lineLeft = b.x + L + off0, lineW = iw - off0;
          var textW = ln.w;
          if (rtl) { var rightEdge = b.x + L + iw - (li === 0 && !pa.bullet ? pa.marL + pa.ind : pa.marL); startX = (a === 'l' && !pa.rtlExplicit) ? rightEdge - textW : a === 'ctr' ? lineLeft + (lineW - textW) / 2 : a === 'r' ? rightEdge - textW : rightEdge - textW; if (a === 'l') startX = lineLeft; }
          else startX = a === 'ctr' ? lineLeft + (lineW - textW) / 2 : a === 'r' ? lineLeft + lineW - textW : lineLeft;
          if (li === 0 && pa.bullet) { ctx.font = pa.bullet.f.size + 'px ' + pa.bullet.f.fam; ctx.fillStyle = css(pa.bullet.col || (ln.toks[0] ? ln.toks[0].f.col : [0, 0, 0, 1])); ctx.textBaseline = 'alphabetic'; ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = 'left'; ctx.fillText(pa.bullet.ch, rtl ? b.x + L + iw - pa.marL - Math.max(0, -pa.ind) : b.x + L + pa.marL + pa.ind, base); }
          var cx = startX;
          var lineText = ln.toks.map(function (q) { return q.t; }).join('');
          if (/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(lineText)) {
            var q0 = ln.toks.find(function (q) { return !q.sp; }); if (q0) {
              var f0 = q0.f; ctx.font = (f0.i ? 'italic ' : '') + (f0.b ? 'bold ' : '') + f0.size + 'px ' + f0.fam; ctx.fillStyle = css(f0.col); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.direction = rtl ? 'rtl' : 'ltr';
              var tw2 = ctx.measureText(lineText).width; if (a === 'ctr') startX = lineLeft + (lineW - tw2) / 2; else if (a === 'r' || (rtl && a === 'l' && false)) startX = lineLeft + lineW - tw2; else if (rtl && a !== 'l') startX = lineLeft + lineW - tw2;
              if (rtl && a === 'l') startX = lineLeft + lineW - tw2;
              ctx.fillText(lineText, startX, base);
            }
            y += pa.lh; return;
          }
          ln.toks.forEach(function (q) {
            var f = q.f; ctx.font = (f.i ? 'italic ' : '') + (f.b ? 'bold ' : '') + f.size * (f.sup || f.sub ? 0.66 : 1) + 'px ' + f.fam; ctx.fillStyle = css(f.col); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.direction = rtl ? 'rtl' : 'ltr';
            var yy = base + (f.sup ? -f.size * 0.33 : f.sub ? f.size * 0.15 : 0);
            if (!q.sp) { ctx.fillText(q.t, cx, yy); if (f.u) { ctx.fillRect(cx, yy + f.size * 0.1, q.w, Math.max(0.5, f.size / 15)); } if (f.strike) ctx.fillRect(cx, yy - f.size * 0.3, q.w, Math.max(0.5, f.size / 15)); if (collect) words.push({ text: q.t, x0: cx * SC, x1: (cx + q.w) * SC, y0: (yy - f.size * 0.8) * SC, y1: (yy + f.size * 0.2) * SC }); }
            cx += q.w;
          });
          y += pa.lh;
        });
        y += pa.after;
      });
    }

    async function drawFrame(el, T, rel) {
      var x = readXfrm(kid(el, 'xfrm')); if (!x) return;
      var b = place(x, T), gd = path(el, 'graphic/graphicData'), uri = at(gd, 'uri') || '';
      var tbl = gd && kid(gd, 'tbl');
      if (!tbl) { if (/chart/i.test(uri)) notes.chart++; else if (/diagram/i.test(uri)) notes.smartart++; else if (/ole|object/i.test(uri)) notes.ole++; else notes.media++; return; }
      var cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map(function (c) { return num(c, 'w', 914400) / EMU * T.sx; }), rows = kids(tbl, 'tr'), y = b.y, first = kid(kid(tbl, 'tblPr') || tbl, 'tableStyleId');
      var hdr = at(kid(tbl, 'tblPr'), 'firstRow') === '1', band = at(kid(tbl, 'tblPr'), 'bandRow') === '1';
      var accent = hex(C.theme.colors.accent1 || '4472C4');
      for (var r = 0; r < rows.length; r++) {
        var rh = Math.max(num(rows[r], 'h', 370840) / EMU, 22) * T.sy, cx = b.x, cells = kids(rows[r], 'tc'), grid = 0;
        for (var c = 0; c < cells.length; c++) {
          var tc = cells[c], span = num(tc, 'gridSpan', 1), w = 0; for (var s = 0; s < span; s++) w += cols[grid + s] || 0; grid += span;
          if (at(tc, 'hMerge') === '1' || at(tc, 'vMerge') === '1') { cx += w; continue; }
          var tcPr = kid(tc, 'tcPr'), f = tcPr && kid(tcPr, 'solidFill') ? colorOf(C, kid(tcPr, 'solidFill')) : null, isHdr = hdr && r === 0;
          if (!f && first) f = isHdr ? [accent[0], accent[1], accent[2], 1] : (band && r % 2 === 1 ? [accent[0], accent[1], accent[2], 0.2] : (band ? [accent[0], accent[1], accent[2], 0.08] : null));
          if (f) { ctx.fillStyle = css(f); ctx.fillRect(cx, y, w, rh); }
          ctx.strokeStyle = 'rgba(120,120,120,0.55)'; ctx.lineWidth = 0.5; ctx.strokeRect(cx, y, w, rh);
          var txb = kid(tc, 'txBody');
          if (txb) {
            var fake = { localName: 'sp', _t: txb };
            await drawCell(txb, cx, y, w, rh, T, isHdr && !kid(tcPr || txb, 'solidFill') && first);
          }
          cx += w;
        }
        y += rh;
      }
    }
    async function drawCell(tb, x, y, w, h, T, whiteText) {
      var fakeSp = { }, paras = kids(tb, 'p'), yy = y + 3 * T.sy, size0 = 14 * Math.min(T.sx, T.sy);
      for (var i2 = 0; i2 < paras.length; i2++) {
        var p = paras[i2], toks = [], mx = 0;
        kids(p).forEach(function (c) { if (c.localName === 'r' || c.localName === 'fld') { var rPr = kid(c, 'rPr'), t = (kid(c, 't') || {}).textContent || '', r = {}; mergeR(r, rPr); var sz = (r.sz ? +r.sz / 100 : 14) * Math.min(T.sx, T.sy); toks.push({ t: t, size: sz, b: r.b === '1', i: r.i === '1', col: r.fill ? colorOf(C, r.fill) : (whiteText ? [255, 255, 255, 1] : [0, 0, 0, 1]), fam: famOf(C, r.latin) }); mx = Math.max(mx, sz); } });
        if (!toks.length) { yy += size0 * 1.2; continue; }
        var text = toks.map(function (q) { return q.t; }).join(''), f = toks[0]; ctx.font = (f.i ? 'italic ' : '') + (f.b ? 'bold ' : '') + mx + 'px ' + f.fam; ctx.fillStyle = css(f.col); ctx.textBaseline = 'alphabetic';
        var ppr = kid(p, 'pPr'), al = at(ppr, 'algn') || 'l', avail = w - 8 * T.sx;
        var ws = text.split(/(\s+)/), line = '', ly = yy + mx;
        function flush() { var tw = ctx.measureText(line).width, px = al === 'ctr' ? x + (w - tw) / 2 : al === 'r' ? x + w - tw - 4 * T.sx : x + 4 * T.sx; ctx.fillText(line, px, ly); if (root.__pptxCollect !== false) words.push({ text: line, x0: px * SC, x1: (px + tw) * SC, y0: (ly - mx * 0.8) * SC, y1: (ly + mx * 0.2) * SC, line: true }); ly += mx * 1.2; line = ''; }
        ws.forEach(function (wd) { if (line && ctx.measureText(line + wd).width > avail && wd.trim()) flush(); line += wd; });
        if (line.trim()) flush();
        yy = ly - mx + mx * 0.2;
      }
    }

    var T0 = { ox: 0, oy: 0, sx: 1, sy: 1 };
    function toPts(T) { return T; }
    // layers: master shapes, layout shapes, slide shapes (positions are in EMU in the XML, so drawTree works with point transform)
    async function layer(doc, rel, isLayer) {
      if (!doc) return; var tree = path(doc.documentElement, 'cSld/spTree'); if (!tree) return;
      await drawTreeEmu(tree, doc, rel, isLayer);
    }
    // group transform above expects EMU inputs; convert by using a point-based T and EMU-aware readXfrm (already divides by EMU).
    // Group children carry child-space EMU coordinates, so we pre-scale them through ox/oy/sx/sy computed in EMU space.
    async function drawTreeEmu(tree, doc, rel, isLayer) {
      // Fix group handling: compute in points directly
      async function walk(node, T) {
        var list = kids(node);
        for (var k = 0; k < list.length; k++) {
          var el = list[k], n = el.localName;
          if (n === 'sp' || n === 'cxnSp') { if (isLayer && phOf(el)) continue; await drawSp(el, T, rel, doc); }
          else if (n === 'pic') await drawPic(el, T, rel);
          else if (n === 'graphicFrame') await drawFrame(el, T, rel);
          else if (n === 'grpSp') {
            var gx = path(el, 'grpSpPr/xfrm'), off = kid(gx, 'off'), ext = kid(gx, 'ext'), co = kid(gx, 'chOff'), ce = kid(gx, 'chExt'), T2 = T;
            if (off && ext && co && ce) {
              var ex = num(ext, 'cx', 1), ey = num(ext, 'cy', 1), cex = Math.max(1, num(ce, 'cx', 1)), cey = Math.max(1, num(ce, 'cy', 1));
              var sx = ex / cex, sy = ey / cey;
              // child point p (points) -> ((p*EMU - chOff)*sx + off)/EMU mapped through T
              T2 = { ox: T.ox + (num(off, 'x', 0) / EMU - num(co, 'x', 0) / EMU * sx) * T.sx, oy: T.oy + (num(off, 'y', 0) / EMU - num(co, 'y', 0) / EMU * sy) * T.sy, sx: T.sx * sx, sy: T.sy * sy };
            }
            await walk(el, T2);
          } else if (n === 'AlternateContent') { var ch = kid(el, 'Choice') || kid(el, 'Fallback'); if (ch) await walk(ch, T); }
        }
      }
      await walk(tree, T0);
    }
    var showMaster = at(C.sdoc.documentElement, 'showMasterSp') !== '0', lshow = C.ldoc ? at(C.ldoc.documentElement, 'showMasterSp') !== '0' : true;
    if (showMaster && lshow) await layer(C.mdoc, C.mrel, true);
    if (showMaster) await layer(C.ldoc, C.lrel, true);
    await layer(C.sdoc, C.srel, false);
    Object.keys(notes).forEach(function (k) { P.unsupported[k] += notes[k]; });
    return { canvas: cv, words: words, SC: SC };
  }

  root.FXPptx = { load: load, renderSlide: renderSlide };
})(window);

// Fixlytools - PDF password protection (encrypt / decrypt) in the browser.
// Implements the PDF standard security handler: RC4 40/128, AES-128 (V4) and AES-256 (V5, R5/R6).
// Works on a pdf-lib PDFDocument. Nothing is uploaded.
(function (root) {
  'use strict';
  var subtle = (root.crypto && root.crypto.subtle) || null;
  var PAD = new Uint8Array([0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A]);

  // ---------- helpers ----------
  function cat() {
    var n = 0, i; for (i = 0; i < arguments.length; i++) n += arguments[i].length;
    var out = new Uint8Array(n), o = 0; for (i = 0; i < arguments.length; i++) { out.set(arguments[i], o); o += arguments[i].length; } return out;
  }
  function utf8(s) { return new TextEncoder().encode(s); }
  function latin1(s) { var u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; }
  function toHex(u) { var s = ''; for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16); return s; }
  function eq(a, b, n) { n = n || Math.max(a.length, b.length); for (var i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; }
  function randomBytes(n) { var u = new Uint8Array(n); root.crypto.getRandomValues(u); return u; }
  function le32(n) { return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]); }

  // ---------- MD5 ----------
  function md5(data) {
    var K = [], S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21], i;
    for (i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    var len = data.length, padLen = ((len + 8) >> 6 << 6) + 64, buf = new Uint8Array(padLen);
    buf.set(data); buf[len] = 0x80;
    var bits = len * 8; buf[padLen - 8] = bits & 255; buf[padLen - 7] = (bits >>> 8) & 255; buf[padLen - 6] = (bits >>> 16) & 255; buf[padLen - 5] = (bits >>> 24) & 255;
    buf[padLen - 4] = Math.floor(bits / 4294967296) & 255;
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476, M = new Array(16);
    for (var off = 0; off < padLen; off += 64) {
      for (i = 0; i < 16; i++) M[i] = (buf[off + i * 4] | (buf[off + i * 4 + 1] << 8) | (buf[off + i * 4 + 2] << 16) | (buf[off + i * 4 + 3] << 24)) >>> 0;
      var A = a0, B = b0, C = c0, D = d0, F, g;
      for (i = 0; i < 64; i++) {
        if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        F = (F + A + K[i] + M[g]) >>> 0; A = D; D = C; C = B;
        B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    var out = new Uint8Array(16);
    [a0, b0, c0, d0].forEach(function (v, j) { out[j * 4] = v & 255; out[j * 4 + 1] = (v >>> 8) & 255; out[j * 4 + 2] = (v >>> 16) & 255; out[j * 4 + 3] = (v >>> 24) & 255; });
    return out;
  }
  // ---------- RC4 ----------
  function rc4(key, data) {
    var s = new Uint8Array(256), i, j = 0, t;
    for (i = 0; i < 256; i++) s[i] = i;
    for (i = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; t = s[i]; s[i] = s[j]; s[j] = t; }
    var out = new Uint8Array(data.length), a = 0, b = 0;
    for (i = 0; i < data.length; i++) { a = (a + 1) & 255; b = (b + s[a]) & 255; t = s[a]; s[a] = s[b]; s[b] = t; out[i] = data[i] ^ s[(s[a] + s[b]) & 255]; }
    return out;
  }
  // ---------- AES (WebCrypto) ----------
  async function aesEnc(key, iv, data, pad) {
    var k = await subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt']);
    var r = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: iv }, k, data));
    return pad === false ? r.slice(0, data.length) : r;
  }
  async function aesDec(key, iv, data) {
    var k = await subtle.importKey('raw', key, 'AES-CBC', false, ['decrypt']);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: iv }, k, data));
  }
  async function aesDecNoPad(key, iv, ct) {
    var last = ct.slice(ct.length - 16), padBlock = (await aesEnc(key, last, new Uint8Array(16).fill(16), true)).slice(0, 16);
    var r = await aesDec(key, iv, cat(ct, padBlock)); return r;
  }
  async function sha(bits, data) { return new Uint8Array(await subtle.digest('SHA-' + bits, data)); }

  function padPwd(pw) { var p = pw.slice(0, 32); return cat(p, PAD.slice(0, 32 - p.length)); }
  function pwBytesLegacy(s) { return latin1(s || ''); }

  // Algorithm 2 (R2-R4): file key
  function fileKeyLegacy(pwd, O, P, id0, R, n, encMeta) {
    var h = md5(cat(padPwd(pwd), O.slice(0, 32), le32(P), id0, (R >= 4 && !encMeta) ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)));
    if (R >= 3) for (var i = 0; i < 50; i++) h = md5(h.slice(0, n));
    return h.slice(0, n);
  }
  function computeU(key, id0, R) {
    if (R === 2) return rc4(key, PAD);
    var x = rc4(key, md5(cat(PAD, id0)));
    for (var i = 1; i <= 19; i++) x = rc4(key.map(function (b) { return b ^ i; }), x);
    return cat(x, randomBytes(16));
  }
  function computeO(ownerPwd, userPwd, R, n) {
    var h = md5(padPwd(ownerPwd.length ? ownerPwd : userPwd));
    if (R >= 3) for (var i = 0; i < 50; i++) h = md5(h);
    var key = h.slice(0, n), x = rc4(key, padPwd(userPwd));
    if (R >= 3) for (var j = 1; j <= 19; j++) x = rc4(key.map(function (b) { return b ^ j; }), x);
    return x;
  }
  function userPwdFromOwner(ownerPwd, O, R, n) {
    var h = md5(padPwd(ownerPwd));
    if (R >= 3) for (var i = 0; i < 50; i++) h = md5(h);
    var key = h.slice(0, n), x = O.slice(0, 32);
    if (R === 2) return rc4(key, x);
    for (var j = 19; j >= 0; j--) x = rc4(key.map(function (b) { return b ^ j; }), x);
    return x; // padded user password
  }
  // Algorithm 2.B (R6) / 2.A hash (R5)
  async function hashR56(R, pwd, salt, udata) {
    var K = await sha(256, cat(pwd, salt, udata));
    if (R === 5) return K;
    var i = 0, E;
    while (i < 64 || E[E.length - 1] > i - 32) {
      var K1 = cat(pwd, K, udata), rep = new Uint8Array(K1.length * 64);
      for (var r = 0; r < 64; r++) rep.set(K1, r * K1.length);
      E = await aesEnc(K.slice(0, 16), K.slice(16, 32), rep, false);
      var mod = 0; for (var q = 0; q < 16; q++) mod += E[q];
      K = await sha([256, 384, 512][mod % 3], E);
      i++;
    }
    return K.slice(0, 32);
  }

  // ---------- object walking ----------
  function api() { return root.PDFLib; }
  async function mapObject(obj, fnStr, fnStream) {
    var L = api();
    if (obj instanceof L.PDFString || obj instanceof L.PDFHexString) {
      var out = await fnStr(obj.asBytes()); return L.PDFHexString.of(toHex(out));
    }
    if (obj instanceof L.PDFArray) {
      for (var i = 0; i < obj.size(); i++) { var v = obj.get(i); var nv = await mapObject(v, fnStr, fnStream); if (nv !== v) obj.set(i, nv); }
      return obj;
    }
    if (obj instanceof L.PDFStream) {
      await mapDict(obj.dict, fnStr, fnStream);
      if (fnStream) await fnStream(obj);
      return obj;
    }
    if (obj instanceof L.PDFDict) { await mapDict(obj, fnStr, fnStream); return obj; }
    return obj;
  }
  async function mapDict(dict, fnStr, fnStream) {
    var entries = Array.from(dict.entries());
    for (var i = 0; i < entries.length; i++) {
      var k = entries[i][0], v = entries[i][1], nv = await mapObject(v, fnStr, fnStream);
      if (nv !== v) dict.set(k, nv);
    }
  }
  function streamBytes(s) {
    var L = api();
    if (s instanceof L.PDFRawStream) return s.contents;
    if (typeof s.getContents === 'function') return s.getContents();
    throw new Error('Unsupported stream type');
  }
  function setStreamBytes(s, bytes) {
    var L = api();
    if (s instanceof L.PDFRawStream) { s.contents = bytes; s.dict.set(L.PDFName.of('Length'), L.PDFNumber.of(bytes.length)); }
    else throw new Error('Unsupported stream type');
  }
  function nameOf(v) { return v && typeof v.decodeText === 'function' ? v.decodeText() : (v && v.asString ? String(v.asString()).replace(/^\//, '') : ''); }
  function isXRefStream(s) { var t = s.dict.get(api().PDFName.of('Type')); return t && String(t) === '/XRef'; }

  function objKey(fileKey, num, gen, aes) {
    var base = cat(fileKey, new Uint8Array([num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255]), aes ? latin1('sAlT') : new Uint8Array(0));
    return md5(base).slice(0, Math.min(fileKey.length + 5, 16));
  }

  // ---------- ENCRYPT (AES-128, V4 R4) ----------
  // opts: { userPassword, ownerPassword, allowPrint, allowCopy, allowEdit }
  async function encryptDocument(pdfDoc, opts) {
    var L = api(), ctx = pdfDoc.context;
    if (!subtle) throw new Error('This browser does not support the secure functions needed.');
    var userPw = pwBytesLegacy(opts.userPassword), ownerPw = pwBytesLegacy(opts.ownerPassword || '');
    if (!ownerPw.length) ownerPw = randomBytes(16);
    var P = 0xFFFFF0C0 | 0; // reserved bits set
    if (opts.allowPrint !== false) P |= (4 | 2048);
    if (opts.allowEdit) P |= (8 | 32 | 256 | 1024);
    if (opts.allowCopy) P |= (16 | 512);
    else P |= 512; // screen readers
    P = P | 0;
    var id0 = randomBytes(16), id1 = id0, n = 16, R = 4;
    var O = computeO(ownerPw, userPw, R, n);
    var key = fileKeyLegacy(userPw, O, P, id0, R, n, true);
    var U = computeU(key, id0, R);
    // encrypt every object
    var objs = ctx.enumerateIndirectObjects();
    for (var i = 0; i < objs.length; i++) {
      var ref = objs[i][0], obj = objs[i][1], num = ref.objectNumber, gen = ref.generationNumber;
      var okey = objKey(key, num, gen, true);
      var encStr = async function (bytes) { var iv = randomBytes(16); return cat(iv, await aesEnc(okey, iv, bytes, true)); };
      var encStream = async function (s) {
        if (isXRefStream(s)) return;
        setStreamBytes(s, await encStr(streamBytes(s)));
      };
      await mapObject(obj, encStr, encStream);
    }
    var cf = ctx.obj({ StdCF: { AuthEvent: 'DocOpen', CFM: 'AESV2', Length: 16 } });
    var enc = ctx.obj({ Filter: 'Standard', V: 4, R: 4, Length: 128, CF: cf, StmF: 'StdCF', StrF: 'StdCF', O: L.PDFHexString.of(toHex(O)), U: L.PDFHexString.of(toHex(U)), P: P, EncryptMetadata: true });
    var encRef = ctx.register(enc);
    ctx.trailerInfo.Encrypt = encRef;
    ctx.trailerInfo.ID = ctx.obj([L.PDFHexString.of(toHex(id0)), L.PDFHexString.of(toHex(id1))]);
    return pdfDoc;
  }

  // ---------- LOAD (encrypted files may hide objects inside encrypted object streams) ----------
  // Loads a possibly encrypted PDF. Object streams are kept aside until the file key is known.
  async function loadPdf(bytes) {
    var L = api(), P = L.PDFObjectStreamParser, PP = L.PDFParser.prototype, orig = P.forStream, origHdr = PP.parseIndirectObjectHeader, deferred = [], lastRef = null;
    PP.parseIndirectObjectHeader = function () { lastRef = origHdr.apply(this, arguments); return lastRef; };
    P.forStream = function (stream) { var ref = lastRef; return { parseIntoContext: function () { deferred.push({ stream: stream, ref: ref }); return Promise.resolve(); } }; };
    var doc;
    try { doc = await L.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }); }
    finally { P.forStream = orig; PP.parseIndirectObjectHeader = origHdr; }
    doc.__fxDeferred = deferred; doc.__fxOrigForStream = orig;
    return doc;
  }
  async function flushDeferred(doc, decryptStreamFn) {
    var ctx = doc.context, list = doc.__fxDeferred || [];
    for (var i = 0; i < list.length; i++) {
      if (decryptStreamFn && list[i].ref) await decryptStreamFn(list[i].ref, list[i].stream);
      await doc.__fxOrigForStream(list[i].stream).parseIntoContext();
    }
    doc.__fxDeferred = [];
  }

  // ---------- DECRYPT ----------
  function getBytes(v) { return v ? v.asBytes() : new Uint8Array(0); }
  function num(v, d) { return v && typeof v.asNumber === 'function' ? v.asNumber() : d; }
  // returns { ok, needPassword } ; on ok the document objects are decrypted in place
  async function decryptDocument(pdfDoc, password) {
    var L = api(), ctx = pdfDoc.context, encRef = ctx.trailerInfo.Encrypt;
    if (!encRef) { if (pdfDoc.__fxDeferred) await flushDeferred(pdfDoc, null); return { ok: true, notEncrypted: true }; }
    if (!subtle) throw new Error('This browser does not support the secure functions needed.');
    var enc = ctx.lookup(encRef, L.PDFDict), N = function (s) { return L.PDFName.of(s); };
    var filter = nameOf(enc.get(N('Filter')));
    if (filter && filter !== 'Standard') throw new Error('unsupported-handler');
    var V = num(enc.get(N('V')), 0), R = num(enc.get(N('R')), 2), lenBits = num(enc.get(N('Length')), 40);
    var O = getBytes(enc.lookup ? enc.lookup(N('O')) : enc.get(N('O'))), U = getBytes(enc.lookup ? enc.lookup(N('U')) : enc.get(N('U')));
    var P = num(enc.get(N('P')), 0) | 0;
    var emv = enc.get(N('EncryptMetadata')), encMeta = !(emv && String(emv) === 'false');
    var idArr = ctx.trailerInfo.ID && (ctx.lookup(ctx.trailerInfo.ID, L.PDFArray)), id0 = idArr && idArr.size() ? idArr.lookup(0).asBytes() : new Uint8Array(0);
    var method = 'RC4'; // for V4/V5 look at crypt filters
    if (V >= 4) {
      var cf = enc.lookup(N('CF'), L.PDFDict), stm = nameOf(enc.get(N('StmF'))) || 'Identity';
      if (stm === 'Identity') method = 'None';
      else {
        var f = cf && cf.lookup(N(stm), L.PDFDict), cfm = f ? nameOf(f.get(N('CFM'))) : 'None';
        method = cfm === 'AESV2' ? 'AES128' : cfm === 'AESV3' ? 'AES256' : cfm === 'V2' ? 'RC4' : 'None';
        if (V === 4 && f) { var l = num(f.get(N('Length')), 16); lenBits = l > 40 ? l : l * 8; }
      }
      if (V === 4) lenBits = Math.max(lenBits, 128);
    }
    if (V === 1) lenBits = 40;
    if (method === 'None') return { ok: true, notEncrypted: true };
    var pwUtf = utf8(password || ''), fileKey = null;
    if (R >= 5) {
      var uVal = U.slice(0, 32), uVS = U.slice(32, 40), uKS = U.slice(40, 48), oVal = O.slice(0, 32), oVS = O.slice(32, 40), oKS = O.slice(40, 48), U48 = U.slice(0, 48);
      var pw = pwUtf.slice(0, 127), zero = new Uint8Array(16);
      if (eq(await hashR56(R, pw, uVS, new Uint8Array(0)), uVal, 32)) {
        var ik = await hashR56(R, pw, uKS, new Uint8Array(0));
        fileKey = await aesDecNoPad(ik, zero, getBytes(enc.lookup(N('UE'))).slice(0, 32));
      } else if (eq(await hashR56(R, pw, oVS, U48), oVal, 32)) {
        var ik2 = await hashR56(R, pw, oKS, U48);
        fileKey = await aesDecNoPad(ik2, zero, getBytes(enc.lookup(N('OE'))).slice(0, 32));
      }
    } else {
      var n = Math.floor(lenBits / 8); if (R === 2) n = 5; n = Math.min(Math.max(n, 5), 16);
      var tryUser = function (pad) {
        var k = fileKeyLegacy(pad, O, P, id0, R, n, encMeta), u = computeU(k, id0, R);
        return eq(u.slice(0, R === 2 ? 32 : 16), U.slice(0, R === 2 ? 32 : 16), R === 2 ? 32 : 16) ? k : null;
      };
      var pwb = pwBytesLegacy(password || '');
      fileKey = tryUser(pwb);
      if (!fileKey) { var up = userPwdFromOwner(pwb, O, R, n); fileKey = tryUser(up); }
    }
    if (!fileKey) return { ok: false, needPassword: true };
    var aes = method === 'AES128', aes256 = method === 'AES256';
    var objs = ctx.enumerateIndirectObjects();
    var mkDec = function (ref) {
      var okey = aes256 ? fileKey : objKey(fileKey, ref.objectNumber, ref.generationNumber, aes);
      return async function (bytes) {
        if (aes || aes256) { if (bytes.length < 32) return new Uint8Array(0); return aesDec(okey, bytes.slice(0, 16), bytes.slice(16)); }
        return rc4(okey, bytes);
      };
    };
    for (var i = 0; i < objs.length; i++) {
      var ref = objs[i][0], obj = objs[i][1];
      if (ref === encRef || (ref.objectNumber === encRef.objectNumber)) continue;
      var okey = aes256 ? fileKey : objKey(fileKey, ref.objectNumber, ref.generationNumber, aes);
      var dec = async function (bytes) {
        if (aes || aes256) { if (bytes.length < 32) return new Uint8Array(0); return aesDec(okey, bytes.slice(0, 16), bytes.slice(16)); }
        return rc4(okey, bytes);
      };
      var decStream = async function (s) {
        if (isXRefStream(s)) return;
        var t = s.dict.get(N('Type'));
        if (!encMeta && t && String(t) === '/Metadata') return;
        setStreamBytes(s, await dec(streamBytes(s)));
      };
      try { await mapObject(obj, dec, decStream); } catch (e) { throw new Error((e && e.message || 'error') + ' [object ' + ref.objectNumber + ' ' + obj.constructor.name + ']'); }
    }
    await flushDeferred(pdfDoc, async function (ref, st) { setStreamBytes(st, await mkDec(ref)(streamBytes(st))); });
    ctx.trailerInfo.Encrypt = undefined;
    ctx.assign(encRef, ctx.obj({}));
    return { ok: true, permissions: P, method: method, R: R };
  }

  root.FXPdfCrypto = { loadPdf: loadPdf, md5: md5, rc4: rc4, encryptDocument: encryptDocument, decryptDocument: decryptDocument };
  if (typeof module !== 'undefined') module.exports = root.FXPdfCrypto;
})(typeof window !== 'undefined' ? window : globalThis);

// Fixlytools - Translate PDF. Text is read from the PDF in the browser, translated in small parts through /api/translate, and saved as TXT, Word or PDF.
document.addEventListener('DOMContentLoaded', function () {
  var MAX_CHARS = 15000, PART = 1700;
  var RTL = ['ar', 'ur', 'fa', 'he', 'ps', 'sd'];
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var info = document.getElementById('pdf-info'), resetBtn = document.getElementById('reset-btn');
  var src = document.getElementById('tp-source'), dst = document.getElementById('tp-target'), fmt = document.getElementById('tp-format');
  var btn = document.getElementById('tp-btn'), status = document.getElementById('tp-status'), bar = document.getElementById('tp-bar'), barWrap = document.getElementById('tp-barwrap');
  var prevWrap = document.getElementById('tp-prevwrap'), prev = document.getElementById('tp-prev');
  var BTN = '<i class="fa-solid fa-language"></i> Translate &amp; Download';
  var LANGS = [['en', 'English'], ['ur', 'Urdu'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['fa', 'Persian'], ['pa', 'Punjabi'], ['ps', 'Pashto'], ['sd', 'Sindhi'], ['bn', 'Bengali'], ['ta', 'Tamil'], ['te', 'Telugu'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['ne', 'Nepali'], ['tr', 'Turkish'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['pl', 'Polish'], ['nl', 'Dutch'], ['sv', 'Swedish'], ['el', 'Greek'], ['he', 'Hebrew'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['id', 'Indonesian'], ['ms', 'Malay'], ['th', 'Thai'], ['vi', 'Vietnamese'], ['sw', 'Swahili'], ['ro', 'Romanian'], ['cs', 'Czech'], ['hu', 'Hungarian'], ['da', 'Danish'], ['fi', 'Finnish']];
  var NAME = {}; LANGS.forEach(function (l) { NAME[l[0]] = l[1]; });
  [src, dst].forEach(function (s) { s.innerHTML = LANGS.map(function (l) { return '<option value="' + l[0] + '">' + l[1] + '</option>'; }).join(''); });
  src.value = 'en'; dst.value = 'ur';
  var file = null, text = '', busy = false;

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function guessLang(t) {
    var s = t.slice(0, 3000), n = function (re) { return (s.match(re) || []).length; };
    var ar = n(/[\u0600-\u06FF]/g), dev = n(/[\u0900-\u097F]/g), cjk = n(/[\u4E00-\u9FFF]/g), kana = n(/[\u3040-\u30FF]/g), hang = n(/[\uAC00-\uD7AF]/g), cyr = n(/[\u0400-\u04FF]/g), el = n(/[\u0370-\u03FF]/g), heb = n(/[\u0590-\u05FF]/g);
    var m = Math.max(ar, dev, cjk, kana, hang, cyr, el, heb);
    if (m < 20) return 'en';
    if (m === ar) return (n(/[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/g) > 3) ? 'ur' : 'ar';
    if (m === dev) return 'hi'; if (m === kana) return 'ja'; if (m === hang) return 'ko'; if (m === cjk) return 'zh'; if (m === cyr) return 'ru'; if (m === el) return 'el'; return 'he';
  }
  function show() { dropzone.classList.add('hidden'); workspace.classList.remove('hidden'); }
  function progress(f) { barWrap.classList.remove('hidden'); bar.style.width = Math.round(f * 100) + '%'; }

  async function handleFiles(files) {
    var f = files.find(function (x) { return /\.pdf$/i.test(x.name) || x.type === 'application/pdf'; });
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (f.size > 60 * 1024 * 1024) { showToast('This PDF is too large (over 60 MB).', 'warning'); return; }
    show(); prevWrap.classList.add('hidden'); barWrap.classList.add('hidden'); btn.disabled = true;
    info.textContent = f.name + ' (' + formatBytes(f.size) + ')'; file = f; text = '';
    try {
      var r = await FXAI.pdfText(f, function (p, n) { setStatus('Reading page ' + p + ' of ' + n + '...'); });
      if (r.empty) { setStatus('This PDF has no selectable text. It is probably a scan. Run it through "PDF to Text (OCR)" first, then translate the text with the Translate tool.', 'error'); return; }
      text = r.text; src.value = guessLang(text); if (dst.value === src.value) dst.value = src.value === 'en' ? 'ur' : 'en';
      var cut = text.length > MAX_CHARS;
      setStatus(r.pages + ' page' + (r.pages === 1 ? '' : 's') + ' read, ' + text.length.toLocaleString('en-US') + ' characters. Check the languages below.' + (cut ? ' The document is long, so only the first ' + MAX_CHARS.toLocaleString('en-US') + ' characters (about ' + Math.max(1, Math.round(MAX_CHARS / (text.length / r.pages))) + ' pages) will be translated.' : ''), cut ? '' : 'ok');
      btn.disabled = false;
    } catch (err) {
      console.error(err);
      setStatus('Could not read this PDF. It may be damaged or password-protected.', 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  function xesc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); }
  function buildDocx(paras, rtl) {
    var body = paras.map(function (p) {
      var lines = p.split('\n').map(function (l) { return '<w:r>' + (rtl ? '<w:rPr><w:rtl/></w:rPr>' : '') + '<w:t xml:space="preserve">' + xesc(l) + '</w:t></w:r>'; }).join('<w:r><w:br/></w:r>');
      return '<w:p><w:pPr>' + (rtl ? '<w:bidi/>' : '') + '<w:spacing w:after="160"/></w:pPr>' + lines + '</w:p>';
    }).join('');
    var ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    return FXOffice.makeZip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'word/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + ns + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>' },
      { name: 'word/document.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + ns + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>' }
    ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  }

  btn.addEventListener('click', async function () {
    if (busy || !text) return;
    if (src.value === dst.value) { setStatus('Please choose two different languages.', 'error'); return; }
    busy = true; btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Translating...';
    prevWrap.classList.add('hidden'); progress(0);
    var rtl = RTL.indexOf(dst.value) >= 0, format = fmt.value;
    try {
      var parts = FXAI.chunk(text.slice(0, MAX_CHARS), PART), done = [];
      for (var i = 0; i < parts.length; i++) {
        setStatus('Translating part ' + (i + 1) + ' of ' + parts.length + '...'); progress(i / parts.length);
        var r = await FXAI.postRetry('/api/translate', { text: parts[i], source: src.value, target: dst.value });
        if (!r.ok) {
          if (r.error === 'daily_limit' || r.error === 'not_configured' || r.error === 'network') throw r;
          done.push('[This part could not be translated]'); continue;
        }
        done.push(r.data.translation || '');
      }
      progress(1);
      var failed = done.filter(function (d) { return d === '[This part could not be translated]'; }).length;
      var paras = done.join('\n\n').split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
      prev.value = paras.join('\n\n'); prev.dir = rtl ? 'rtl' : 'ltr'; prevWrap.classList.remove('hidden');
      var name = baseName(file.name) + '-' + dst.value + '-fixlytools';
      if (format === 'txt') {
        downloadBlob(new Blob([paras.join('\n\n')], { type: 'text/plain;charset=utf-8' }), name + '.txt');
      } else {
        var docx = buildDocx(paras, rtl);
        if (format === 'docx') downloadBlob(docx, name + '.docx');
        else {
          if (typeof PDFLib === 'undefined') throw { error: 'pdflib' };
          setStatus('Building the PDF...');
          var d = await FXOfficePdf.loadDocx(await docx.arrayBuffer());
          var pic = FXOfficePdf.docHasNonLatin(d);
          var dev = pic ? await FXOfficePdf.makePictureDevice(PDFLib) : await FXOfficePdf.makePdfDevice(PDFLib);
          await FXOfficePdf.docxToPdf(d, dev, {});
          downloadBlob(new Blob([await dev.finish()], { type: 'application/pdf' }), name + '.pdf');
        }
      }
      setStatus('Done. ' + (failed ? failed + ' part' + (failed === 1 ? '' : 's') + ' could not be translated and ' + (failed === 1 ? 'is' : 'are') + ' marked in the file. ' : '') + 'Machine translation can contain mistakes, so please have important documents checked by a person. The layout, tables and pictures of the original PDF are not kept.', failed ? 'error' : 'ok');
      showToast('Translation saved.', 'success');
    } catch (e) {
      console.error(e);
      barWrap.classList.add('hidden');
      setStatus(e && e.error === 'pdflib' ? 'The PDF library could not be loaded. Please reload the page.' : (e && e.error ? FXAI.errorMessage(e.error) : 'Something went wrong while creating the file. Please try again or choose another output format.'), 'error');
    } finally { busy = false; btn.disabled = false; btn.innerHTML = BTN; }
  });
  resetBtn.addEventListener('click', function () { file = null; text = ''; setStatus(''); prevWrap.classList.add('hidden'); barWrap.classList.add('hidden'); workspace.classList.add('hidden'); dropzone.classList.remove('hidden'); fileInput.value = ''; });
});

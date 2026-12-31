// Fixlytools - Fill PDF Form - pdf-lib AcroForm, runs in the browser
document.addEventListener('DOMContentLoaded', function () {
  // constructor.name is shortened in the minified library, so test with instanceof
  function kind(f) { var L = PDFLib; return f instanceof L.PDFTextField ? 'PDFTextField' : f instanceof L.PDFCheckBox ? 'PDFCheckBox' : f instanceof L.PDFRadioGroup ? 'PDFRadioGroup' : f instanceof L.PDFDropdown ? 'PDFDropdown' : f instanceof L.PDFOptionList ? 'PDFOptionList' : ''; }
  var dropzone = document.getElementById('dropzone'), fileInput = document.getElementById('file-input'), workspace = document.getElementById('workspace');
  var pdfInfo = document.getElementById('pdf-info'), btn = document.getElementById('ff-btn'), resetBtn = document.getElementById('reset-btn'), status = document.getElementById('ff-status');
  var list = document.getElementById('ff-fields'), flat = document.getElementById('ff-flatten');
  var BTN = '<i class="fa-solid fa-file-pen"></i> Save Filled PDF &amp; Download';
  var file = null, bytes = null, items = [];

  function setStatus(msg, kind) { status.textContent = msg || ''; status.className = 'rmpg-summary' + (kind ? ' rmpg-' + kind : ''); }
  function mk(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }

  function buildUi(form) {
    list.innerHTML = ''; items = [];
    form.getFields().forEach(function (f, idx) {
      var T = kind(f), name = f.getName(), id = 'ff-f' + idx, row = mk('div', 'ff-row'), get = null, label = mk('label', 'ff-label', name);
      label.setAttribute('for', id);
      if (T === 'PDFTextField') {
        var multi = f.isMultiline(), el = mk(multi ? 'textarea' : 'input', 'rmpg-input'); el.id = id; if (multi) el.rows = 3; else el.type = 'text';
        el.value = f.getText() || ''; var ml = f.getMaxLength(); if (ml) el.maxLength = ml;
        row.appendChild(label); row.appendChild(el);
        get = function () { f.setText(el.value || undefined); };
      } else if (T === 'PDFCheckBox') {
        var cb = mk('input'); cb.type = 'checkbox'; cb.id = id; cb.checked = f.isChecked();
        row.className = 'ff-row rmpg-check'; row.appendChild(cb); label.className = ''; row.appendChild(label);
        get = function () { if (cb.checked) f.check(); else f.uncheck(); };
      } else if (T === 'PDFRadioGroup' || T === 'PDFDropdown') {
        var sel = mk('select', 'rmpg-select'); sel.id = id; var opts = f.getOptions(), cur = T === 'PDFRadioGroup' ? f.getSelected() : (f.getSelected()[0] || '');
        var o0 = mk('option', '', '(none)'); o0.value = ''; sel.appendChild(o0);
        opts.forEach(function (o) { var op = mk('option', '', o); op.value = o; if (o === cur) op.selected = true; sel.appendChild(op); });
        row.appendChild(label); row.appendChild(sel);
        get = function () { if (T === 'PDFRadioGroup') { if (sel.value) f.select(sel.value); else f.clear(); } else { if (sel.value) f.select(sel.value); else f.clear(); } };
      } else if (T === 'PDFOptionList') {
        var ol = mk('select', 'rmpg-select'); ol.id = id; ol.multiple = true; var cs = f.getSelected();
        f.getOptions().forEach(function (o) { var op = mk('option', '', o); op.value = o; if (cs.indexOf(o) > -1) op.selected = true; ol.appendChild(op); });
        row.appendChild(label); row.appendChild(ol);
        get = function () { var v = Array.prototype.filter.call(ol.options, function (x) { return x.selected; }).map(function (x) { return x.value; }); if (v.length) f.select(v); else f.clear(); };
      } else { return; }
      list.appendChild(row); items.push(get);
    });
    return items.length;
  }

  async function handleFiles(files) {
    var f = files.find(isPdfFile);
    if (!f) { showToast('Please choose a PDF file.', 'warning'); return; }
    if (typeof PDFLib === 'undefined') { showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error'); return; }
    try {
      var buf = new Uint8Array(await f.arrayBuffer());
      var doc = await PDFLib.PDFDocument.load(buf, { updateMetadata: false });
      var n = buildUi(doc.getForm());
      if (!n) { showToast('This PDF has no fillable form fields. Use Edit PDF to type text on top of the page instead.', 'warning'); return; }
      pdfInfo.textContent = f.name + ' (' + formatBytes(f.size) + ', ' + doc.getPageCount() + ' page' + (doc.getPageCount() === 1 ? '' : 's') + ', ' + n + ' fillable field' + (n === 1 ? '' : 's') + ')';
      file = f; bytes = buf; setStatus('');
      dropzone.classList.add('hidden'); workspace.classList.remove('hidden');
    } catch (err) {
      var msg = /encrypt/i.test(err && err.message || '') ? 'This PDF is password-protected. Use Unlock PDF first.' : 'Could not read this PDF. It may be damaged. Try Repair PDF first.';
      showToast(msg, 'error');
    }
  }
  setupDropzone(dropzone, fileInput, handleFiles);

  btn.addEventListener('click', async function () {
    if (!bytes) return;
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    setStatus('Writing your answers into the form...');
    try {
      var doc2 = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
      var form2 = doc2.getForm(), fields = form2.getFields();
      fields.forEach(function (f, idx) {
        var el = document.getElementById('ff-f' + idx); if (!el) return;
        var T = kind(f);
        if (T === 'PDFTextField') f.setText(el.value || undefined);
        else if (T === 'PDFCheckBox') { if (el.checked) f.check(); else f.uncheck(); }
        else if (T === 'PDFRadioGroup' || T === 'PDFDropdown') { if (el.value) f.select(el.value); else f.clear(); }
        else if (T === 'PDFOptionList') { var v = Array.prototype.filter.call(el.options, function (x) { return x.selected; }).map(function (x) { return x.value; }); if (v.length) f.select(v); else f.clear(); }
      });
      var font = await doc2.embedFont(PDFLib.StandardFonts.Helvetica);
      form2.updateFieldAppearances(font);
      if (flat.checked) {
        form2.flatten();
        // flattening can leave links to removed field widgets in the page notes list, so drop the dead ones
        doc2.getPages().forEach(function (pg) {
          var an = pg.node.Annots(); if (!an) return;
          for (var i = an.size() - 1; i >= 0; i--) { var r = an.get(i); if (r instanceof PDFLib.PDFRef && !doc2.context.lookup(r)) an.remove(i); }
        });
      }
      var out = await doc2.save({ useObjectStreams: false });
      downloadBlob(new Blob([out], { type: 'application/pdf' }), baseName(file.name) + '-filled-fixlytools.pdf');
      setStatus('Done. Your filled PDF has downloaded.' + (flat.checked ? ' The answers are now part of the page and can no longer be edited.' : ' You can still edit the answers in a PDF program.'), 'ok');
      showToast('Form saved. Your original file was not changed.', 'success');
    } catch (err) {
      console.error(err);
      var m = /WinAnsi|encode/i.test(err && err.message || '');
      setStatus(m ? 'One of the answers has letters that this PDF font cannot show (for example Urdu or Arabic). Please use English letters, numbers and common symbols, or use Edit PDF to place such text on the page.' : 'Something went wrong while saving the form. The file may be damaged or use an unsupported form type.', 'error');
    } finally {
      btn.disabled = false; btn.innerHTML = BTN;
    }
  });

  resetBtn.addEventListener('click', function () {
    file = null; bytes = null; items = []; list.innerHTML = ''; setStatus('');
    workspace.classList.add('hidden'); dropzone.classList.remove('hidden');
  });
});

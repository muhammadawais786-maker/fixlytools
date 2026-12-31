// Fixlytools - PDF Compressor
// "light"  : lossless re-pack of the PDF structure with pdf-lib.
// others   : every page is rendered with pdf.js and re-built as a JPEG page (like most online compressors), which shrinks
//            scans and photo-heavy PDFs a lot but turns text into an image.
// It never returns a file that is larger than the original.
const PC_LEVELS = {
  medium:  { dpi: 150, quality: 0.72 },
  strong:  { dpi: 110, quality: 0.58 },
  extreme: { dpi: 80,  quality: 0.45 }
};
// Custom slider: 1 (smallest) ... 100 (best quality) -> resolution and JPEG quality
function pcLevelFromSlider(v) {
  const t = Math.min(100, Math.max(1, Number(v) || 50)) / 100;
  return { dpi: Math.round(50 + t * 150), quality: Math.round((0.25 + t * 0.6) * 100) / 100 };
}
const PC_MAX_SIDE = 4000;   // pixels, keeps one page canvas small enough for phones

function pcScaleFor(dpi, widthPt, heightPt) {
  const scale = dpi / 72;
  const side = Math.max(widthPt, heightPt) * scale;
  return side > PC_MAX_SIDE ? PC_MAX_SIDE / Math.max(widthPt, heightPt) : scale;
}

function pcLoadPdfJs() {
  return new Promise((resolve, reject) => {
    if (typeof pdfjsLib !== 'undefined') { resolve(); return; }
    const sc = document.createElement('script');
    sc.src = '/assets/vendor/pdfjs/pdf.min.js';
    sc.onload = () => (typeof pdfjsLib !== 'undefined' ? resolve() : reject(new Error('pdfjs missing')));
    sc.onerror = () => reject(new Error('pdfjs failed to load'));
    document.head.appendChild(sc);
  });
}

// Estimates the compressed size by rendering a few sample pages (first, middle, last) at the given level.
async function pcEstimate(arrayBuffer, level) {
  await pcLoadPdfJs();
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.js';
  const src = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
  const n = src.numPages;
  const picks = Array.from(new Set([1, Math.ceil(n / 2), n]));
  let total = 0;
  for (const i of picks) {
    const page = await src.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: pcScaleFor(level.dpi, base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob = await canvasToBlob(canvas, 'image/jpeg', level.quality);
    total += blob ? blob.size : 0;
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
  await src.destroy();
  return Math.round((total / picks.length) * n * 1.02);
}

// Re-builds the PDF with every page as a JPEG. onProgress(done, total) is called after each page.
async function pcRasterCompress(arrayBuffer, level, onProgress) {
  await pcLoadPdfJs();
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.js';
  const src = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  const out = await PDFLib.PDFDocument.create();
  for (let i = 1; i <= src.numPages; i++) {
    const page = await src.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: pcScaleFor(level.dpi, base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob = await canvasToBlob(canvas, 'image/jpeg', level.quality);
    canvas.width = canvas.height = 0;
    page.cleanup();
    if (!blob) throw new Error('JPEG encoding failed');
    const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const outPage = out.addPage([base.width, base.height]);   // keep the original page size
    outPage.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
    if (onProgress) onProgress(i, src.numPages);
  }
  return out.save({ useObjectStreams: true });
}

// Finds the best slider setting that fits under a target size: a quick search with sample-page estimates,
// then real compressions that are checked against the target (up to 4 tries).
async function pcFitTarget(arrayBuffer, targetBytes, onStatus) {
  let lo = 1, hi = 100, best = 1;
  for (let i = 0; i < 6; i++) {
    const mid = Math.round((lo + hi) / 2);
    onStatus('Finding the best quality for your size...');
    const est = await pcEstimate(arrayBuffer, pcLevelFromSlider(mid));
    if (est <= targetBytes * 0.92) { best = mid; lo = mid + 1; } else { hi = mid - 1; }
    if (lo > hi) break;
  }
  let v = best, smallest = null, tries = 0;
  while (tries < 4) {
    tries++;
    onStatus('Compressing (try ' + tries + ')...');
    const bytes = await pcRasterCompress(arrayBuffer, pcLevelFromSlider(v), null);
    if (!smallest || bytes.length < smallest.length) smallest = bytes;
    if (bytes.length <= targetBytes) return { bytes: bytes, reached: true };
    if (v <= 1) break;
    v = Math.max(1, Math.floor(v * Math.max(0.3, Math.min(0.85, targetBytes / bytes.length))));
  }
  return { bytes: smallest, reached: smallest.length <= targetBytes };
}

if (typeof module !== 'undefined') {
  module.exports = { PC_LEVELS, pcScaleFor, pcLevelFromSlider, pcFitTarget };
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('file-input');
    const workspace = document.getElementById('workspace');
    const originalSizeText = document.getElementById('original-size');
    const compressedSizeText = document.getElementById('compressed-size');
    const savingsText = document.getElementById('savings-percentage');
    const compressBtn = document.getElementById('compress-btn');
    const downloadBtn = document.getElementById('download-btn');
    const resetBtn = document.getElementById('reset-btn');
    const resultCard = document.getElementById('result-card');
    const levelSelect = document.getElementById('level-select');

    let currentFile = null;
    let resultBlob = null;

    // ---- custom size slider ----
    const customPanel = document.getElementById('custom-panel');
    const customSlider = document.getElementById('custom-slider');
    const customEst = document.getElementById('custom-est');
    const customMin = document.getElementById('custom-min');
    let estTimer = null;
    let estRun = 0;
    function currentLevel() {
      return levelSelect.value === 'custom' ? pcLevelFromSlider(customSlider.value) : PC_LEVELS[levelSelect.value];
    }
    async function updateEstimate() {
      if (levelSelect.value !== 'custom' || !currentFile) return;
      const my = ++estRun;
      customEst.textContent = 'Estimating size...';
      try {
        const buf = await currentFile.arrayBuffer();
        const bytes = await pcEstimate(buf, pcLevelFromSlider(customSlider.value));
        if (my !== estRun) return;
        const note = bytes >= currentFile.size ? ' (not smaller than the original: move the slider left)' : '';
        customEst.textContent = 'Estimated size: about ' + formatBytes(bytes) + ' (original ' + formatBytes(currentFile.size) + ')' + note;
      } catch (err) {
        if (my === estRun) customEst.textContent = 'Could not estimate. The result will be shown after compressing.';
      }
    }
    function scheduleEstimate() { clearTimeout(estTimer); estTimer = setTimeout(updateEstimate, 450); }
    const targetPanel = document.getElementById('target-panel');
    const targetValue = document.getElementById('target-value');
    const targetUnit = document.getElementById('target-unit');
    function targetBytes() {
      const n = parseFloat(targetValue.value);
      return n > 0 ? Math.round(n * (targetUnit.value === 'mb' ? 1048576 : 1024)) : 0;
    }
    targetPanel.querySelectorAll('.kb-chip').forEach((b) => b.addEventListener('click', () => {
      const kb = +b.dataset.kb;
      if (kb >= 1024) { targetUnit.value = 'mb'; targetValue.value = kb / 1024; } else { targetUnit.value = 'kb'; targetValue.value = kb; }
    }));
    levelSelect.addEventListener('change', () => {
      targetPanel.classList.toggle('hidden', levelSelect.value !== 'target');
      customPanel.classList.toggle('hidden', levelSelect.value !== 'custom');
      if (levelSelect.value === 'custom') scheduleEstimate();
    });
    customSlider.addEventListener('input', () => { customEst.textContent = 'Move the slider and wait a moment...'; scheduleEstimate(); });
    customMin.addEventListener('click', () => { customSlider.value = 1; scheduleEstimate(); });

    function handleFiles(files) {
      const file = files.find(isPdfFile);
      if (!file) {
        showToast('Please choose a PDF file.', 'warning');
        return;
      }
      currentFile = file;
      resultBlob = null;
      originalSizeText.textContent = formatBytes(file.size);
      dropzone.classList.add('hidden');
      workspace.classList.remove('hidden');
      resultCard.classList.add('hidden');
      downloadBtn.classList.add('hidden');
      compressBtn.classList.remove('hidden');
      if (levelSelect.value === 'custom') scheduleEstimate();
    }

    setupDropzone(dropzone, fileInput, handleFiles);

    compressBtn.addEventListener('click', async () => {
      if (!currentFile) return;
      if (typeof PDFLib === 'undefined') {
        showToast('The PDF library could not be loaded. Please check your internet connection and reload.', 'error');
        return;
      }

      compressBtn.disabled = true;
      compressBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Working...';

      try {
        const arrayBuffer = await currentFile.arrayBuffer();
        const pdfDoc = await PDFLib.PDFDocument.load(arrayBuffer);   // fails (as it should) for password-protected files
        let optimizedBytes;
        const level = levelSelect.value === 'target' ? { target: true } : currentLevel();
        let targetNote = '';
        if (level && level.target) {
          const tb = targetBytes();
          if (!tb) { showToast('Please type the size you want, for example 200 KB.', 'warning'); return; }
          if (currentFile.size <= tb) { showToast('Your PDF is already smaller than ' + formatBytes(tb) + '.', 'warning'); return; }
          const r = await pcFitTarget(arrayBuffer, tb, (m) => { compressBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> ' + m; });
          optimizedBytes = r.bytes;
          targetNote = r.reached ? 'Done: the PDF is under ' + formatBytes(tb) + '.' : 'The smallest result is ' + formatBytes(r.bytes.length) + ', which is above your target of ' + formatBytes(tb) + '. This PDF cannot be made that small with this tool.';
        } else if (level) {
          optimizedBytes = await pcRasterCompress(arrayBuffer, level, (done, total) => {
            compressBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Compressing page ${done} of ${total}...`;
          });
        } else {
          optimizedBytes = await pdfDoc.save({ useObjectStreams: true });
        }

        let message;
        if (optimizedBytes.length < currentFile.size) {
          resultBlob = new Blob([optimizedBytes], { type: 'application/pdf' });
          const pct = Math.round(((currentFile.size - resultBlob.size) / currentFile.size) * 100);
          savingsText.textContent = pct > 0 ? `-${pct}% Saved` : 'Slightly smaller';
          message = targetNote ? targetNote + ' Text is now part of the page image.' : (level ? 'PDF compressed. Note: text in this version is part of the page image.' : 'PDF optimized successfully!');
        } else {
          // the re-packed file would be bigger: give the original back untouched
          resultBlob = currentFile;
          savingsText.textContent = 'Already optimized';
          message = level ? 'This PDF could not be made smaller at this level, so your original is returned.' : 'This PDF is already well optimized. Try a stronger compression level to reduce it further.';
        }

        compressedSizeText.textContent = formatBytes(resultBlob.size);
        resultCard.classList.remove('hidden');
        downloadBtn.classList.remove('hidden');
        compressBtn.classList.add('hidden');
        showToast(message, 'success');
      } catch (err) {
        console.error(err);
        showToast('Could not process this PDF. It may be password-protected, damaged or too large for this device.', 'error');
      } finally {
        compressBtn.disabled = false;
        compressBtn.innerHTML = '<i class="fa-solid fa-compress"></i> Compress PDF Now';
      }
    });

    downloadBtn.addEventListener('click', () => {
      if (!resultBlob) return;
      downloadBlob(resultBlob, `${baseName(currentFile.name)}-compressed-fixlytools.pdf`);
      showToast('PDF downloaded!', 'success');
    });

    resetBtn.addEventListener('click', () => {
      currentFile = null;
      resultBlob = null;
      workspace.classList.add('hidden');
      dropzone.classList.remove('hidden');
    });
  });
}

// Fixlytools - PDF/A worker. Runs Ghostscript (WebAssembly) off the main thread: PDF in, PDF/A out.
var gsP = null;
function getGs() {
  if (!gsP) gsP = import('/assets/vendor/ghostscript/gs.js').then(function (m) { return m.default; });
  return gsP;
}
self.onmessage = async function (e) {
  var d = e.data;
  try {
    var Module = await getGs(), log = [];
    self.postMessage({ type: 'status', text: 'Loading the converter (first time only)...' });
    var res = await Promise.all([fetch('/assets/vendor/ghostscript/sRGB.icc'), fetch('/assets/vendor/ghostscript/PDFA_def.ps')]);
    if (!res[0].ok || !res[1].ok) throw new Error('missing files');
    var icc = new Uint8Array(await res[0].arrayBuffer()), def = new Uint8Array(await res[1].arrayBuffer());
    var gs = await Module({ print: function (s) { if (log.length < 300) log.push(s); }, printErr: function (s) { if (log.length < 300) log.push(s); }, noExitRuntime: true });
    gs.FS.writeFile('/in.pdf', new Uint8Array(d.buf));
    gs.FS.writeFile('/sRGB.icc', icc); gs.FS.writeFile('/PDFA_def.ps', def);
    self.postMessage({ type: 'status', text: 'Converting...' });
    var code = gs.callMain(['-dBATCH', '-dNOPAUSE', '-dNOSAFER', '-sDEVICE=pdfwrite', '-dPDFA=' + d.level, '-dPDFACompatibilityPolicy=1',
      '-sColorConversionStrategy=RGB', '-sProcessColorModel=DeviceRGB', '-sOutputFile=/out.pdf', '/PDFA_def.ps', '/in.pdf']);
    var all = log.join(' ');
    if (/requires a password/i.test(all)) { self.postMessage({ type: 'error', text: 'password protected' }); return; }
    if (/unable to proceed|Couldn't initialise file|Unrecoverable error/i.test(all)) { self.postMessage({ type: 'error', text: 'The PDF is damaged and could not be read.' }); return; }
    var out = null; try { out = gs.FS.readFile('/out.pdf'); } catch (err) { out = null; }
    if (code !== 0 || !out || out.length < 200) { self.postMessage({ type: 'error', text: log.slice(-3).join(' ').slice(0, 300) || 'The converter could not process this file.' }); return; }
    var buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    self.postMessage({ type: 'done', buf: buf }, [buf]);
  } catch (err) {
    self.postMessage({ type: 'error', text: String(err && err.message || err) });
  }
};

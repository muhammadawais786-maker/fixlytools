/* Home hero: faint grid lit under the mouse (drifts alone on touch) + two columns of live tool demo cards (desktop only). */
(function () {
  var hero = document.querySelector('.hero-sec');
  if (!hero) return;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var g = document.createElement('div'); g.className = 'hero-grid';
  var sp = document.createElement('div'); sp.className = 'hero-spot';
  hero.insertBefore(sp, hero.firstChild); hero.insertBefore(g, hero.firstChild);
  var moved = false, vis = true, raf = 0;
  hero.addEventListener('pointermove', function (e) { moved = true; var r = hero.getBoundingClientRect(); hero.style.setProperty('--mx', (e.clientX - r.left) + 'px'); hero.style.setProperty('--my', (e.clientY - r.top) + 'px'); });
  hero.addEventListener('pointerleave', function () { moved = false; });
  function drift(t) { raf = 0; if (!vis) return; if (!moved) { var W = hero.clientWidth, H = hero.clientHeight; hero.style.setProperty('--mx', (W / 2 + Math.cos(t / 1800) * W * .32) + 'px'); hero.style.setProperty('--my', (H / 2 + Math.sin(t / 1300) * H * .25) + 'px'); } if (!reduce) raf = requestAnimationFrame(drift); }
  if ('IntersectionObserver' in window) new IntersectionObserver(function (en) { vis = en[0].isIntersecting && !document.hidden; if (vis && !raf) raf = requestAnimationFrame(drift); }).observe(hero);
  document.addEventListener('visibilitychange', function () { vis = !document.hidden; if (vis && !raf) raf = requestAnimationFrame(drift); });
  raf = requestAnimationFrame(drift);
  if (reduce || window.innerWidth < 1280 || !document.getElementById('pill-row') || !document.getElementById('tool-search') || !/^\/(index\.html)?$/.test(location.pathname)) return;

  var W = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var $ = function (b, c) { return b.querySelector(c); };
  function bar(b, pct) { $(b, '.bar i').style.width = pct + '%'; }
  function shrink(name, from, to, unit, sub) { return async function (b) {
    b.innerHTML = '<div class="mut">' + name + '</div><div class="big">' + from + '</div><div class="bar"><i></i></div><div class="mut">' + sub + '</div>';
    var n = $(b, '.big'); for (var i = 0; i <= 24; i++) { var e = i / 24, v = parseFloat(from) + (to - parseFloat(from)) * e; n.textContent = (unit === 'KB' && v < 1 ? Math.round(v * 1000) + ' KB' : v.toFixed(1) + ' MB'); bar(b, 100 - 90 * e); await W(55); }
    n.textContent = '✔ ' + (unit === 'KB' ? Math.round(to * 1000) + ' KB' : to + ' MB'); n.className = 'big ok'; await W(900); }; }
  function typer(a, bText, lang) { return async function (b) {
    b.innerHTML = '<div class="t1"></div><div class="mut">↓ ' + lang + '</div><div class="t2"></div>'; var x = $(b, '.t1'), y = $(b, '.t2');
    for (var i = 1; i <= a.length; i++) { x.textContent = a.slice(0, i); await W(50); } await W(250);
    for (var j = 1; j <= bText.length; j++) { y.textContent = bText.slice(0, j); await W(60); } await W(1000); }; }
  function pages(label, mode) { return async function (b) {
    var html = '<div class="mut">' + label + '</div><div class="row">'; for (var i = 1; i <= 3; i++) html += '<span class="pg" style="opacity:' + (mode === 'out' ? 0 : 1) + '">' + (mode === 'img' ? 'PDF' : 'P' + i) + '</span>'; html += '</div><div class="big" style="font-size:24px"></div>'; b.innerHTML = html;
    var pg = b.querySelectorAll('.pg'), big = $(b, '.big');
    for (var k = 0; k < pg.length; k++) { await W(350); if (mode === 'out') pg[k].style.opacity = 1; else if (mode === 'img') { pg[k].textContent = 'JPG'; pg[k].style.background = 'rgba(37,99,235,.28)'; } else pg[k].style.transform = 'translateY(-6px)'; }
    await W(400); big.textContent = mode === 'merge' ? '✔ 1 PDF' : mode === 'img' ? '✔ 3 images' : '✔ Done'; big.className = 'big ok'; await W(900); }; }
  function counter(lines, resultFn) { return async function (b) {
    b.innerHTML = '<div class="t1" style="font-size:15px"></div><div class="big" style="font-size:30px"></div>'; var x = $(b, '.t1'), y = $(b, '.big');
    for (var i = 1; i <= lines.length; i++) { x.textContent = lines.slice(0, i); y.textContent = resultFn(lines.slice(0, i)); await W(70); } y.className = 'big ok'; await W(1200); }; }
  function fixed(top, mid, bottom, big) { return async function (b) {
    b.innerHTML = '<div class="mut">' + top + '</div><div class="t1">' + mid + '</div><div class="big" style="font-size:30px"></div><div class="mut">' + bottom + '</div>'; var y = $(b, '.big'); await W(700);
    for (var i = 0; i < big.length; i++) { y.textContent = big.slice(0, i + 1); await W(90); } y.className = 'big ok'; await W(1300); }; }

  var left = [
    ['Image Compressor', 'image-compressor', shrink('photo.jpg', '4.2 MB', 0.09, 'KB', 'Quality kept')],
    ['QR Code Generator', 'qr-code-generator', async function (b) {
      b.innerHTML = '<div class="qr"></div><div class="mut">fixlytools.com</div>'; var q = $(b, '.qr'), c = [], i;
      for (i = 0; i < 121; i++) { var s = document.createElement('s'); q.appendChild(s); c.push(s); }
      var f = function (i) { var r = Math.floor(i / 11), k = i % 11; return (r < 3 && k < 3) || (r < 3 && k > 7) || (r > 7 && k < 3); };
      var o = c.map(function (_, i) { return i; }).sort(function () { return Math.random() - .5; });
      for (var j = 0; j < o.length; j++) { if (f(o[j]) || Math.random() < .5) c[o[j]].classList.add('on'); if (j % 6 === 0) await W(35); } await W(1300); }],
    ['Translate', 'translate', typer('Hello, how are you?', 'ہیلو، آپ کیسے ہیں؟', 'Urdu')],
    ['Scan to PDF', 'scan-to-pdf', pages('Camera → PDF', 'img')],
    ['Merge PDF', 'merge-pdf', pages('3 files', 'merge')],
    ['Word Counter', 'word-counter', counter('Fast and free online tools for everyone', function (t) { return t.trim().split(/\s+/).length + ' words'; })],
    ['Password Generator', 'password-generator', async function (b) {
      b.innerHTML = '<div class="mut">Strong password</div><div class="mono" style="font-size:15px;text-align:center"></div><div class="bar"><i style="width:0"></i></div><div class="mut"></div>';
      var m = $(b, '.mono'), ch = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%'; for (var k = 0; k < 14; k++) { var s = ''; for (var i = 0; i < 14; i++) s += ch[Math.floor(Math.random() * ch.length)]; m.textContent = s; bar(b, Math.min(100, k * 8)); await W(110); } b.lastChild.textContent = '✔ Very strong'; await W(1200); }],
    ['Image Resizer', 'image-resizer', fixed('photo.jpg', '4000 × 3000', 'Resize in one click', '1280 × 960')],
    ['Speech to Text', 'speech-to-text', async function (b) {
      b.innerHTML = '<div class="big" style="font-size:34px">🎙</div><div class="t1" style="font-size:15px;min-height:46px"></div><div class="mut">Listening…</div>'; var t = $(b, '.t1'), w = 'Please send the report by Monday morning'.split(' '); for (var i = 1; i <= w.length; i++) { t.textContent = w.slice(0, i).join(' '); await W(260); } await W(1000); }],
    ['Scientific Calculator', 'scientific-calculator', fixed('sin(30°) + √16', '= ?', 'Casio style', '4.5')]
  ];
  var right = [
    ['PDF to JPG', 'pdf-to-jpg', pages('PDF → images', 'img')],
    ['PDF Compressor', 'pdf-compressor', shrink('report.pdf', '20 MB', 3.1, 'MB', 'Text stays sharp')],
    ['Text to Speech', 'text-to-speech', async function (b) {
      b.innerHTML = '<div class="t1" style="font-size:15px">Welcome to Fixlytools</div><div class="row" style="gap:4px;height:60px"></div><div class="mut">Reading aloud…</div>'; var r = $(b, '.row'), bars = []; for (var i = 0; i < 14; i++) { var d = document.createElement('i'); d.style.cssText = 'width:6px;border-radius:3px;background:#2563eb;height:10px;transition:height .12s'; r.appendChild(d); bars.push(d); }
      for (var k = 0; k < 24; k++) { bars.forEach(function (d) { d.style.height = (8 + Math.random() * 46) + 'px'; }); await W(130); } await W(400); }],
    ['Percentage Calculator', 'percentage-calculator', fixed('15% of 2,400', '= ?', 'Instant answer', '360')],
    ['JSON Formatter', 'json-formatter', async function (b) {
      b.innerHTML = '<div class="mono"></div>'; var m = $(b, '.mono'), a = '{"name":"Ali","age":25}', f = '{\n  "name": "Ali",\n  "age": 25\n}';
      for (var i = 1; i <= a.length; i++) { m.textContent = a.slice(0, i); await W(45); } await W(500); m.textContent = f; m.style.color = '#16a34a'; await W(1400); }],
    ['Color Picker', 'color-picker', async function (b) {
      b.innerHTML = '<div class="sw"></div><div class="big" style="font-size:22px"></div>'; var s = $(b, '.sw'), t = $(b, '.big'), cs = ['#2563eb', '#16a34a', '#f59e0b', '#db2777', '#7c3aed']; for (var i = 0; i < cs.length; i++) { s.style.background = cs[i]; t.textContent = cs[i]; await W(650); } await W(300); }],
    ['Stopwatch & Timer', 'stopwatch-timer', async function (b) {
      b.innerHTML = '<div class="big" style="font-variant-numeric:tabular-nums">00:00.0</div><div class="mut">Start · Lap · Reset</div>'; var n = $(b, '.big'), t0 = Date.now(); for (var i = 0; i < 40; i++) { var ms = Date.now() - t0; n.textContent = '00:' + String(Math.floor(ms / 1000)).padStart(2, '0') + '.' + Math.floor(ms % 1000 / 100); await W(80); } await W(300); }],
    ['Age Calculator', 'age-calculator', fixed('Born 14 Aug 2000', 'Today', 'Years, months, days', '26 years')],
    ['Case Converter', 'case-converter', typer('make this uppercase', 'MAKE THIS UPPERCASE', 'UPPER')],
    ['Unit Converter', 'unit-converter', fixed('5 km', '= ? miles', 'Hundreds of units', '3.11 mi')]
  ];

  var cards = [];
  function place() {
    var h1 = hero.querySelector('.hero-h1'), pr = document.getElementById('pill-row'); if (!h1 || !pr || !cards.length) return;
    var hr = hero.getBoundingClientRect(), nat = cards[0].offsetHeight || 270, kids = pr.children;
    var pl = kids.length ? kids[0].getBoundingClientRect().left : 0, prr = kids.length ? kids[kids.length - 1].getBoundingClientRect().right : 0;
    var minTop = h1.getBoundingClientRect().bottom - hr.top + 14, prTop = pr.getBoundingClientRect().top - hr.top;
    var s = Math.min(1, window.innerWidth >= 1700 ? 1 : window.innerWidth >= 1440 ? .7 : .62);
    function fit(sc) { var w = 270 * sc, side = (cards[0].getBoundingClientRect().left) + w; return side + 24 <= pl && (window.innerWidth - (cards[1] ? window.innerWidth - cards[1].getBoundingClientRect().right : 14) - w) >= 0; }
    var clear = cards[0].getBoundingClientRect().left + 270 * s + 24 <= pl;
    var limit = clear ? hr.height - 26 : prTop - 10, avail = limit - minTop;
    s = Math.max(.5, Math.min(s, avail / nat));
    cards.forEach(function (c) { c.style.transform = 'scale(' + s.toFixed(3) + ')'; c.style.top = Math.round(minTop) + 'px'; });
  }
  window.addEventListener('resize', place);
  function column(list, cls, delay) {
    var a = document.createElement('a'); a.className = 'hdemo ' + cls; a.setAttribute('aria-label', 'Try a tool');
    a.innerHTML = '<div class="hd"><i></i><span class="tt"></span></div><div class="bd"></div><span class="go">Try it free →</span>';
    hero.appendChild(a); cards.push(a); var tt = $(a, '.tt'), bd = $(a, '.bd'), idx = cls === 'l' ? 0 : 0, tok = { c: false };
    (async function loop() {
      if (delay) await W(delay);
      for (;;) {
        if (!vis) { await W(500); continue; }
        var d = list[idx % list.length]; idx++; a.href = '/tools/' + d[1]; tt.textContent = d[0]; bd.style.opacity = 1;
        try { await d[2](bd); } catch (e) {}
        bd.style.opacity = 0; await W(300);
      }
    })();
  }
  column(left, 'l', 0); column(right, 'r', 1800); place(); setTimeout(place, 600); window.addEventListener('load', place);
})();

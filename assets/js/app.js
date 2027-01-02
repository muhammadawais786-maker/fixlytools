// Fixlytools Core Application Script
// Set to true after AdSense approval: shows the reserved ad slots (below tools only).
const ADS_ON = false;
if (ADS_ON) {
  document.documentElement.classList.add('ads-on');
  document.addEventListener('DOMContentLoaded', () => {
    if (document.body.classList.contains('sc-page')) return;
    const a = document.createElement('div'); a.className = 'ad-anchor'; a.setAttribute('aria-hidden', 'true'); document.body.appendChild(a);
  });
}
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initMobileMenu();
  initSearchAndFilter();
  initRecentTracking();
  initAccessibility();
  initGlobalDropGuard();
  initServiceWorker();
});

// 1. Theme Management (Dark / Light Mode)
function initTheme() {
  // Three modes: light (default for new visitors), dark, and system (follows the device setting).
  const KEY = 'fixlytools_theme';
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const ORDER = ['light', 'dark', 'system'];
  const LABEL = { light: 'Light', dark: 'Dark', system: 'System' };
  const ICON = { light: 'fa-sun', dark: 'fa-moon', system: 'fa-circle-half-stroke' };
  const read = () => { try { const t = localStorage.getItem(KEY); return ORDER.indexOf(t) >= 0 ? t : 'light'; } catch (e) { return 'light'; } };
  let mode = read();

  function apply() {
    const dark = mode === 'dark' || (mode === 'system' && mq.matches);
    document.documentElement.classList.toggle('dark', dark);
    const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      btn.innerHTML = '<i class="fa-solid ' + ICON[mode] + (mode === 'light' ? ' text-amber-500' : mode === 'dark' ? ' text-blue-300' : '') + '"></i><span class="theme-label">' + LABEL[mode] + '</span>';
      btn.setAttribute('title', 'Theme: ' + LABEL[mode] + ' (click for ' + LABEL[next] + ')');
      btn.setAttribute('aria-label', 'Theme: ' + LABEL[mode] + '. Click to switch to ' + LABEL[next]);
    });
  }

  document.querySelectorAll('.theme-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      mode = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
      try { localStorage.setItem(KEY, mode); } catch (e) { /* storage unavailable */ }
      apply();
    });
  });
  const onChange = () => { if (mode === 'system') apply(); };
  if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  apply();
}

// 2. Mobile Menu Navigation
function initMobileMenu() {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const mobileMenu = document.getElementById('mobile-menu');

  if (menuBtn && mobileMenu) {
    menuBtn.addEventListener('click', () => {
      const nowHidden = mobileMenu.classList.toggle('hidden');
      menuBtn.setAttribute('aria-expanded', nowHidden ? 'false' : 'true');
    });
  }
}

// 3. Favorites, Recent, Tool Search & Category Filter
const FT_FAV_KEY = 'fixlytools_favs_v1';
const FT_RECENT_KEY = 'fixlytools_recent_v1';
const FT_DEFAULT_FAVS = ['image-compressor', 'pdf-compressor', 'scan-to-pdf', 'translate', 'speech-to-text'];
function ftRead(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : fallback; } catch (e) { return fallback; }
}
function ftWrite(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* private mode */ } }
function ftFavs() { return ftRead(FT_FAV_KEY, FT_DEFAULT_FAVS.slice()); }
function ftSlug(href) { const m = (href || '').match(/\/tools\/([a-z0-9-]+)/); return m ? m[1] : ''; }

// Record the tool being used (Recent list, newest first, max 8)
function initRecentTracking() {
  const slug = ftSlug(location.pathname);
  if (!slug) return;
  const list = ftRead(FT_RECENT_KEY, []).filter(x => x !== slug);
  list.unshift(slug);
  ftWrite(FT_RECENT_KEY, list.slice(0, 8));
}

function initSearchAndFilter() {
  const searchInput = document.getElementById('tool-search');
  const categoryButtons = document.querySelectorAll('button.category-btn');
  const toolCards = document.querySelectorAll('.tool-card');
  const noResults = document.getElementById('no-results');
  const listEmpty = document.getElementById('list-empty');

  // star buttons on every card
  toolCards.forEach(card => {
    const slug = ftSlug(card.getAttribute('href'));
    if (!slug || card.querySelector('.fav-star')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fav-star';
    b.innerHTML = '<i class="fa-solid fa-star"></i>';
    const paint = () => {
      const on = ftFavs().includes(slug);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', (on ? 'Remove from favorites: ' : 'Add to favorites: ') + (card.querySelector('.tool-title')?.textContent || slug));
      b.title = on ? 'Remove from favorites' : 'Add to favorites';
    };
    b.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      let f = ftFavs();
      f = f.includes(slug) ? f.filter(x => x !== slug) : f.concat(slug);
      ftWrite(FT_FAV_KEY, f);
      document.querySelectorAll('.fav-star').forEach(x => x.dispatchEvent(new Event('ft-paint')));
      if (currentCategory === 'fav') filterTools();
    });
    b.addEventListener('ft-paint', paint);
    paint();
    card.appendChild(b);
  });

  if (!searchInput && categoryButtons.length === 0) return;

  let currentCategory = 'all';
  let currentSearch = '';

  function filterTools() {
    let visibleCount = 0;
    const query = currentSearch.toLowerCase().trim();
    const favs = ftFavs();
    const recent = ftRead(FT_RECENT_KEY, []);

    toolCards.forEach(card => {
      const cardCategory = card.dataset.category || 'all';
      const slug = ftSlug(card.getAttribute('href'));
      const title = (card.querySelector('.tool-title')?.textContent || '').toLowerCase();
      const desc = (card.querySelector('.tool-desc')?.textContent || '').toLowerCase();
      const keywords = (card.dataset.keywords || '').toLowerCase();

      let matchesCat = true;
      card.style.order = '';
      if (currentCategory === 'fav') matchesCat = favs.includes(slug);
      else if (currentCategory === 'recent') { matchesCat = recent.includes(slug); card.style.order = String(recent.indexOf(slug)); }
      else if (currentCategory !== 'all') matchesCat = cardCategory === currentCategory;
      const matchesSearch = !query || title.includes(query) || desc.includes(query) || keywords.includes(query);

      if (matchesCat && matchesSearch) {
        card.style.display = 'flex';
        visibleCount++;
      } else {
        card.style.display = 'none';
      }
    });

    const special = (currentCategory === 'fav' || currentCategory === 'recent') && !query;
    if (listEmpty) {
      if (special && visibleCount === 0) {
        document.getElementById('list-empty-title').textContent = currentCategory === 'fav' ? 'No favorites yet' : 'Nothing opened recently';
        document.getElementById('list-empty-text').textContent = currentCategory === 'fav'
          ? 'Tap the star on any tool card to keep it here.' : 'Tools you open will show up here.';
        listEmpty.classList.remove('hidden');
      } else listEmpty.classList.add('hidden');
    }
    if (noResults) {
      if (visibleCount === 0 && !(special)) noResults.classList.remove('hidden');
      else noResults.classList.add('hidden');
    }
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      currentSearch = e.target.value;
      filterTools();
    });
  }

  function setActive(btn) {
    categoryButtons.forEach(b => {
      b.classList.remove('bg-blue-600', 'text-white', 'shadow-sm');
      b.classList.add('bg-slate-100', 'text-slate-700', 'dark:bg-slate-800', 'dark:text-slate-300');
    });
    btn.classList.add('bg-blue-600', 'text-white');
    btn.classList.remove('bg-slate-100', 'text-slate-700', 'dark:bg-slate-800', 'dark:text-slate-300');
  }
  categoryButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      setActive(btn);
      currentCategory = btn.dataset.category || 'all';
      filterTools();
    });
  });

  // #favorites / #recent deep links from other pages
  const h = (location.hash || '').replace('#', '');
  if (h === 'favorites' || h === 'recent') {
    const key = h === 'favorites' ? 'fav' : 'recent';
    const btn = Array.from(categoryButtons).find(b => b.dataset.category === key);
    if (btn) { setActive(btn); currentCategory = key; filterTools(); }
  }
}

// 4. Global Toast Notification
function showToast(message, type = 'info') {
  let toastContainer = document.getElementById('toast-container');
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.id = 'toast-container';
    toastContainer.className = 'fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm';
    document.body.appendChild(toastContainer);
  }

  const toast = document.createElement('div');
  const bgColors = {
    success: 'bg-emerald-600 text-white',
    error: 'bg-rose-600 text-white',
    info: 'bg-blue-600 text-white',
    warning: 'bg-amber-600 text-white'
  };

  toast.className = `${bgColors[type] || bgColors.info} px-4 py-3 rounded-lg shadow-lg text-sm font-medium flex items-center justify-between gap-3 transform transition-all duration-300 translate-y-4 opacity-0`;
  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  const closeX = document.createElement('button');
  closeX.className = 'text-white hover:opacity-75 focus:outline-none';
  closeX.setAttribute('aria-label', 'Close notification');
  closeX.innerHTML = '&times;';
  toast.setAttribute('role', 'status');
  toast.appendChild(msgSpan);
  toast.appendChild(closeX);

  toastContainer.appendChild(toast);

  // Trigger animation
  requestAnimationFrame(() => {
    toast.classList.remove('translate-y-4', 'opacity-0');
  });

  const closeBtn = closeX;
  const removeToast = () => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 300);
  };

  closeBtn.addEventListener('click', removeToast);
  setTimeout(removeToast, 4000);
}

// 5. Utility: Format Bytes
function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes < 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[Math.min(i, sizes.length - 1)];
}


// 6. Utility: escape text before putting it into innerHTML
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// 7. Utility: download a Blob and free the temporary URL afterwards
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Shows a result card with a Download button below the main button, so nothing downloads by itself
function offerDownload(blob, filename) {
  const ws = document.getElementById('workspace') || document.body;
  const old = document.getElementById('fx-result');
  if (old) old.remove();
  const card = document.createElement('div');
  card.id = 'fx-result';
  card.className = 'fx-result';
  card.setAttribute('role', 'status');
  const info = document.createElement('div');
  info.className = 'fx-result-info';
  const ic = document.createElement('i');
  ic.className = 'fa-solid fa-circle-check';
  const box = document.createElement('div');
  const nm = document.createElement('strong');
  nm.className = 'fx-result-name';
  nm.textContent = filename;
  const sz = document.createElement('span');
  sz.className = 'fx-result-size';
  sz.textContent = 'Ready - ' + formatBytes(blob.size);
  box.appendChild(nm); box.appendChild(sz); info.appendChild(ic); info.appendChild(box);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fx-result-btn';
  btn.innerHTML = '<i class="fa-solid fa-download"></i> Download';
  btn.addEventListener('click', function () { downloadBlob(blob, filename); btn.innerHTML = '<i class="fa-solid fa-download"></i> Download again'; });
  card.appendChild(info); card.appendChild(btn);
  const main = ws.querySelector('button[id$="-btn"]:not(#reset-btn)');
  if (main && main.parentNode) main.insertAdjacentElement('afterend', card); else ws.appendChild(card);
  const reset = document.getElementById('reset-btn');
  if (reset && !reset._fxBound) { reset._fxBound = true; reset.addEventListener('click', function () { const c = document.getElementById('fx-result'); if (c) c.remove(); }); }
  try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
}

// 8. Utility: file helpers
function isPdfFile(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}
function baseName(name) {
  return name.replace(/\.[^/.]+$/, '') || 'file';
}

// 9. Utility: copy text with a fallback for browsers/contexts without the Clipboard API
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy') ? resolve() : reject(new Error('copy failed'));
    } catch (err) {
      reject(err);
    } finally {
      document.body.removeChild(ta);
    }
  });
}

// 10. Accessibility: give unlabeled controls an accessible name
function initAccessibility() {
  document.querySelectorAll('.theme-toggle').forEach(btn => {
    if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', 'Toggle dark mode');
  });
  const menuBtn = document.getElementById('mobile-menu-btn');
  if (menuBtn) {
    if (!menuBtn.getAttribute('aria-label')) menuBtn.setAttribute('aria-label', 'Open menu');
    menuBtn.setAttribute('aria-expanded', 'false');
  }
  document.querySelectorAll('input, textarea, select').forEach(el => {
    if (el.type === 'hidden' || el.type === 'checkbox' && el.name === 'botcheck') return;
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return;
    if (el.id && document.querySelector('label[for="' + el.id + '"]')) return;
    if (el.closest('label')) return;
    const name = el.getAttribute('placeholder') || el.getAttribute('title') || (el.id || '').replace(/-/g, ' ');
    if (name) el.setAttribute('aria-label', name);
  });
}

// 11. If a file is dropped outside the drop area, do not let the browser navigate away from the tool
function initGlobalDropGuard() {
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
}

// 12. Shared drag & drop + click-to-browse wiring for the file tools.
// onFiles receives every dropped/selected file as an array; each tool filters and reports invalid ones.
function setupDropzone(dropzone, fileInput, onFiles) {
  ['dragenter', 'dragover'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-active');
    });
  });
  ['dragleave', 'drop'].forEach(name => {
    dropzone.addEventListener(name, (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-active');
    });
  });
  dropzone.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) onFiles(files);
  });
  dropzone.addEventListener('click', (e) => {
    if (e.target === fileInput) return;
    fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = ''; // allows choosing the same file again
    if (files.length > 0) onFiles(files);
  });
}

// 13. Utility: load an image File into an HTMLImageElement (rejects if the browser cannot decode it)
function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot read image: ' + file.name)); };
    img.src = url;
  });
}

// 14. Utility: canvas -> Blob as a Promise
function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}


// 10. Offline support: register the service worker (needs HTTPS or localhost)
function initServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!secure) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* offline mode is optional */ });
  });
}


// Back button returns to the same tool card on the category page; footer "Feedback" link
(function () {
  const LISTING = /^\/(index(\.html)?|image-tools|pdf-tools|text-tools|math-calculators|generator-tools)?\/?$/;
  // 1. listing pages: give every card an anchor and scroll to it when asked
  document.querySelectorAll('.tool-card[href^="/tools/"]').forEach((a) => { a.id = 'card-' + a.getAttribute('href').split('/').pop(); });
  if (/^#card-/.test(location.hash)) {
    const t = document.getElementById(location.hash.slice(1));
    if (t) setTimeout(() => t.scrollIntoView({ block: 'center' }), 150);
  }
  // 2. tool pages: smart Back
  document.querySelectorAll('a[data-ft-back]').forEach((back) => {
    const slug = location.pathname.split('/').pop().replace(/\.html$/, '');
    const base = back.getAttribute('href').split('#')[0];
    back.setAttribute('href', base + '#card-' + slug);
    back.addEventListener('click', (e) => {
      try {
        if (document.referrer) {
          const r = new URL(document.referrer);
          if (r.origin === location.origin && LISTING.test(r.pathname) && history.length > 1) { e.preventDefault(); history.back(); }
        }
      } catch (err) { /* normal link */ }
    });
  });
  // 3. feedback link in the footer
  const f = document.querySelector('footer .flex-wrap');
  if (f && !f.querySelector('[data-feedback]')) {
    const m = document.createElement('a');
    m.setAttribute('data-feedback', '');
    m.className = 'hover:text-blue-600';
    m.textContent = 'Feedback';
    m.href = 'mailto:support@fixlytools.com?subject=' + encodeURIComponent('Fixlytools feedback: ' + document.title) + '&body=' + encodeURIComponent('Page: ' + location.href + '\n\nWhat happened or what would you like to see?\n');
    f.appendChild(m);
  }
})();


// Install-app button: Chrome/Edge/Android fire "beforeinstallprompt" (we show our own button), iPhone Safari needs a short how-to.
(function () {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (standalone) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem('fixlytools_install_hidden') === '1'; } catch (e) { /* ignore */ }
  if (dismissed) return;
  let deferred = null, box = null;
  function build(text, withBtn) {
    if (box) return;
    box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:60;max-width:420px;margin:0 auto;background:#1e3a8a;color:#fff;border-radius:16px;padding:12px 14px;display:flex;align-items:center;gap:10px;box-shadow:0 10px 30px rgba(0,0,0,.35);font-size:14px;line-height:1.35';
    const t = document.createElement('div'); t.style.flex = '1'; t.textContent = text;
    box.appendChild(t);
    if (withBtn) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Install';
      b.style.cssText = 'background:#fff;color:#1e3a8a;font-weight:700;border:0;border-radius:10px;padding:8px 14px;cursor:pointer';
      b.addEventListener('click', async () => {
        if (!deferred) return;
        deferred.prompt();
        try { await deferred.userChoice; } catch (e) { /* ignore */ }
        deferred = null; close(false);
      });
      box.appendChild(b);
    }
    const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '×';
    x.style.cssText = 'background:transparent;color:#fff;border:0;font-size:24px;line-height:1;cursor:pointer;padding:0 4px';
    x.addEventListener('click', () => close(true));
    box.appendChild(x);
    document.body.appendChild(box);
  }
  function close(remember) {
    if (box) { box.remove(); box = null; }
    if (remember) { try { localStorage.setItem('fixlytools_install_hidden', '1'); } catch (e) { /* ignore */ } }
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); deferred = e;
    setTimeout(() => build('Install Fixlytools as an app: faster to open and works offline.', true), 2500);
  });
  window.addEventListener('appinstalled', () => close(false));
  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  if (iOS && safari) setTimeout(() => build('To install: tap the Share button, then "Add to Home Screen".', false), 4000);
})();

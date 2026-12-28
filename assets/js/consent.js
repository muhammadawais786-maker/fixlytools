/* Cookie notice: remembers the visitor's choice in localStorage (key fixlytools_consent: "all" or "essential"). */
(function () {
  var KEY = 'fixlytools_consent', saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  window.ftConsent = saved || null;
  if (saved === 'all' || saved === 'essential') return;
  function build() {
    var box = document.createElement('div');
    box.className = 'ft-consent'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Cookie notice');
    var p = document.createElement('p');
    p.appendChild(document.createTextNode('Fixlytools stores your settings (such as dark mode) on your device. We and our advertising partners may also use cookies to show and measure ads. Choose whether to allow these. '));
    var a = document.createElement('a'); a.href = '/privacy-policy'; a.textContent = 'Privacy Policy'; p.appendChild(a); p.appendChild(document.createTextNode('.'));
    var row = document.createElement('div'); row.className = 'ft-consent-btns';
    function btn(label, val, cls) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = cls;
      b.addEventListener('click', function () {
        try { localStorage.setItem(KEY, val); } catch (e) {}
        window.ftConsent = val; box.remove();
        try { document.dispatchEvent(new CustomEvent('ft-consent', { detail: val })); } catch (e) {}
      });
      return b;
    }
    row.appendChild(btn('Essential only', 'essential', 'ft-c-sec'));
    row.appendChild(btn('Accept all', 'all', 'ft-c-pri'));
    box.appendChild(p); box.appendChild(row); document.body.appendChild(box);
  }
  if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
})();

/* Click-to-play YouTube tutorial: the iframe is created only after a click, so nothing from YouTube loads with the page. */
(function () {
  var links = document.querySelectorAll('.tv-play[data-vid]');
  for (var i = 0; i < links.length; i++) {
    links[i].addEventListener('click', function (e) {
      var a = this, id = a.getAttribute('data-vid');
      if (!/^[A-Za-z0-9_-]{6,20}$/.test(id) || e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
      e.preventDefault();
      var f = document.createElement('iframe');
      f.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0';
      f.title = a.getAttribute('aria-label') || 'Video tutorial';
      f.allow = 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';
      f.setAttribute('allowfullscreen', '');
      f.referrerPolicy = 'strict-origin-when-cross-origin';
      a.parentNode.replaceChild(f, a);
    });
  }
})();

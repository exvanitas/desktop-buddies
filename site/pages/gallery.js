/* The gallery and each buddy's page: one stage over the whole page, whose windows are the cards. On
   /gallery/ it starts empty, and "Let her out" brings that buddy onto the page; on her own page she's out
   from the start. A download is counted as a file_download when the site counts visits. */
(function () {
  document.querySelectorAll('a[data-download]').forEach(function (a) {
    a.addEventListener('click', function () {
      if (!window.dataLayer) return;
      (function () { window.dataLayer.push(arguments); })('event', 'file_download', { file_name: a.getAttribute('data-download'), link_url: a.href });
    });
  });
  var root = document.getElementById('stage');
  if (!root || !window.BuddyStage) return;
  var first = root.getAttribute('data-buddy') || undefined;
  window.BuddyStage.start({ root: root, surfaces: '[data-surface]', buddy: first, size: innerWidth < 700 ? 104 : 140, copies: 1, max: 6 }).then(function (s) {
    if (!s) return;
    var calls = document.querySelectorAll('[data-call]'), home = document.getElementById('home'), tip = document.querySelector('.g-try');
    /* Buttons are never disabled or hidden while they have focus, so a keyboard keeps its place: one that
       can't act says so with aria-disabled, and Send them home hands focus to the first Let her out
       before it goes. */
    var full = function () { return s.count() >= s.max; };
    var update = function () {
      calls.forEach(function (b) { b.setAttribute('aria-disabled', String(full())); });
      if (!home) return;
      if (!s.count() && document.activeElement === home && calls[0]) calls[0].focus();
      home.hidden = !s.count();
    };
    var busy = false;
    calls.forEach(function (b) {
      b.hidden = false;
      b.addEventListener('click', function () {
        if (busy || full()) return;
        busy = true;
        s.bring(b.getAttribute('data-call')).then(function () { busy = false; update(); });
      });
    });
    if (tip) tip.hidden = false;
    if (home) home.addEventListener('click', function () { s.home(); update(); });
    update();
  });
}());

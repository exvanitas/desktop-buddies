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
    var update = function () {
      if (home) home.hidden = !s.count();
      calls.forEach(function (b) { b.disabled = s.count() >= s.max; });
    };
    calls.forEach(function (b) {
      b.hidden = false;
      b.addEventListener('click', function () {
        b.disabled = true;
        s.bring(b.getAttribute('data-call')).then(update);
      });
    });
    if (tip) tip.hidden = false;
    if (home) home.addEventListener('click', function () { s.home(); update(); });
    update();
  });
}());

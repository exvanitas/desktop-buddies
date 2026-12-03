/* Every page: the taskbar's clock, and on a phone the taskbar steps aside while you read down the page and
   comes back when you scroll up (the CSS moves it only on narrow screens). */
(function () {
  var clock = document.getElementById('clock');
  function tick() { if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  tick(); setInterval(tick, 30000);
  var bar = document.querySelector('.taskbar'), last = scrollY;
  if (!bar) return;
  addEventListener('scroll', function () {
    var y = scrollY;
    if (Math.abs(y - last) < 12) return;
    bar.classList.toggle('away', y > last && y > 80);
    last = y;
  }, { passive: true });
}());

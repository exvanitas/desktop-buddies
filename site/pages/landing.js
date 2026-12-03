/* The landing page: Rumi on the whole page, and on a wide screen with a mouse the windows drag by their title
   bars, with a grip to say so. A double-click on a title bar puts its window back. */
(function () {
  var root = document.getElementById('stage');
  var buddy = root && root.getAttribute('data-buddy');
  if (!buddy || !window.BuddyStage) return;
  window.BuddyStage.start({ root: root, surfaces: '[data-surface]', buddy: buddy, size: innerWidth < 700 ? 104 : 140, copies: 1, max: 4 }).then(function (s) {
    if (!s) return;
    var call = document.getElementById('call'), tip = document.getElementById('tip');
    call.hidden = false; tip.hidden = false;
    call.addEventListener('click', function () { if (!s.call() || s.count() >= s.max) call.disabled = true; });
    if (!matchMedia('(min-width: 901px) and (pointer: fine)').matches) { tip.textContent = "That's Rumi. Pick her up and throw her."; return; }
    document.querySelectorAll('.win').forEach(function (win) {
      var bar = win.querySelector('.tb'), from = null, at = { x: 0, y: 0 };
      var place = function (x, y) { at = { x: x, y: y }; win.style.translate = x || y ? x + 'px ' + y + 'px' : ''; s.moved(); };
      win.classList.add('draggable');
      bar.title = 'Drag to move. Double-click to put it back.';
      bar.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        from = { x: e.clientX - at.x, y: e.clientY - at.y };
        bar.setPointerCapture(e.pointerId); win.classList.add('lift');
      });
      bar.addEventListener('pointermove', function (e) { if (from) place(e.clientX - from.x, e.clientY - from.y); });
      var end = function () { from = null; win.classList.remove('lift'); };
      bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
      bar.addEventListener('dblclick', function () { place(0, 0); });
    });
  });
}());

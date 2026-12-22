(function () {
  'use strict';
  var search = document.getElementById('search');
  var islands = Array.from(document.querySelectorAll('.island'));
  function simplify(text) {
    return text.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function filter() {
    var query = simplify(search.value);
    var count = 0;
    islands.forEach(function (island) {
      var before = count;
      island.querySelectorAll('li').forEach(function (row) {
        var label = row.querySelector('b').textContent + ' ' + row.querySelector('span').textContent;
        row.hidden = !simplify(label + ' ' + row.dataset.districts).includes(query);
        if (!row.hidden) count++;
      });
      island.hidden = count === before;
    });
    document.getElementById('results').textContent = !query ? '' : count ?
      count + (count === 1 ? ' edition found' : ' editions found') :
      'No matches. Try your council or district name, or clear the search to see all regions.';
  }
  document.getElementById('find').hidden = false;
  search.addEventListener('input', filter);
  window.addEventListener('pageshow', filter);
  filter();

  // Keep the ordinary MP4 link usable without JavaScript or dialog support.
  var cinema = document.getElementById('cinema');
  if (!cinema || !cinema.showModal) return;
  var watch = document.querySelector('.watch');
  var movie = cinema.querySelector('video');
  if (!movie.canPlayType('video/mp4; codecs="avc1.64001f"')) return;
  watch.addEventListener('click', function (event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    cinema.showModal();
    movie.src = watch.href;
    movie.play().catch(function () { /* Native controls allow manual play. */ });
  });
  var choose = cinema.querySelector('.film-region');
  if (choose) choose.addEventListener('click', function () {
    cinema.close();
    document.getElementById('regions').focus({ preventScroll: true });
  });
  cinema.addEventListener('close', function () {
    movie.pause();
    movie.removeAttribute('src');
    movie.load();
  });
})();

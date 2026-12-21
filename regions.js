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
})();

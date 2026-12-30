/* popup.js — toolbar popup: quick stats + recent visits. */
(function () {
  'use strict';
  var C = window.TMCore;
  var idb = window.TM.idb;
  var all = [];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function relTime(ts) {
    var diff = Date.now() - ts;
    var m = Math.round(diff / 60000);
    if (m < 1) { return 'now'; }
    if (m < 60) { return m + 'm'; }
    var h = Math.round(m / 60);
    if (h < 24) { return h + 'h'; }
    var d = Math.round(h / 24);
    return d + 'd';
  }

  function render(filter) {
    var q = (filter || '').trim().toLowerCase();
    var list = document.getElementById('pList');
    var empty = document.getElementById('pEmpty');
    var items = all.slice().sort(function (a, b) { return b.time - a.time; });
    if (q) {
      items = items.filter(function (v) {
        return ((v.title || '') + ' ' + v.url + ' ' + (v.domain || '')).toLowerCase().indexOf(q) !== -1;
      });
    }
    var recent = items.slice(0, 15);
    empty.hidden = recent.length > 0;
    list.innerHTML = recent.map(function (v) {
      var domain = v.domain || C.getDomain(v.url);
      var color = C.colorForDomain(domain);
      var fav = v.faviconUrl
        ? '<span class="p-fav" style="background:' + color + '"><img src="' + esc(v.faviconUrl) + '" alt="" data-fav="1"></span>'
        : '<span class="p-fav" style="background:' + color + '">' + esc(C.initialsForDomain(domain)) + '</span>';
      var n = v.count || 1;
      return '<li class="p-item" data-url="' + esc(v.url) + '">' +
        fav +
        '<span class="p-main"><span class="p-title">' + esc(v.title || v.url) + '</span>' +
        '<span class="p-sub">' + esc(domain) + ' · ×' + n + '</span></span>' +
        '<span class="p-time">' + relTime(v.time) + '</span>' +
      '</li>';
    }).join('');
    // MV3 CSP blocks inline onerror attributes — bind via JS instead.
    var favImgs = list.querySelectorAll('img[data-fav]');
    for (var i = 0; i < favImgs.length; i++) {
      favImgs[i].onerror = function () { this.remove(); };
    }
  }

  function stats() {
    var todayKey = C.dayKey(Date.now());
    var sites = new Set();
    var today = 0;
    var total = 0;
    all.forEach(function (v) {
      var n = v.count || 1;
      sites.add(v.domain || C.getDomain(v.url));
      total += n;
      if (C.dayKey(v.time) === todayKey) { today += n; }
    });
    document.getElementById('pToday').textContent = today;
    document.getElementById('pSites').textContent = sites.size;
    document.getElementById('pTotal').textContent = total;
  }

  document.getElementById('pList').addEventListener('click', function (e) {
    var li = e.target.closest('.p-item');
    if (!li) { return; }
    chrome.tabs.create({ url: li.getAttribute('data-url') });
  });

  document.getElementById('pSearch').addEventListener('input', function () {
    render(this.value);
  });

  document.getElementById('openArchive').addEventListener('click', function () {
    chrome.runtime.openOptionsPage();
  });

  Promise.all([idb.getAllVisits(), idb.getAllMeta()]).then(function (r) {
    all = r[0] || [];
    stats();
    render('');
  }).catch(function () {
    document.getElementById('pEmpty').hidden = false;
    document.getElementById('pEmpty').textContent = 'Could not load data.';
  });
})();
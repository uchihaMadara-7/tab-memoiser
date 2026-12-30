/* archive.js — logic for the Tab Memoiser archive page. */
(function () {
  'use strict';

  var C = window.TMCore;
  var idb = window.TM.idb;

  /* ---------- state ---------- */
  var state = {
    visits: [],
    meta: new Map(),      // url -> meta
    labels: [],           // [{id,name,color}]
    labelsById: {},       // id -> label
    view: 'timeline',
    query: '',
    domain: '',
    labelId: '',
    dateFrom: null,
    dateTo: null,
    pinnedOnly: false,
    openSites: new Set()
  };

  var $ = function (sel) { return document.querySelector(sel); };
  var content = $('#content');

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function getMeta(url) {
    return state.meta.get(url) || { url: url, labels: [], notes: '', pinned: false };
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, 2200);
  }

  function faviconHTML(v, meta) {
    var src = (meta && meta.faviconUrl) || v.faviconUrl || '';
    var domain = v.domain || C.getDomain(v.url);
    var color = C.colorForDomain(domain);
    var initials = C.initialsForDomain(domain);
    if (src) {
      return '<span class="fav" style="background:' + color + '">' +
        '<img src="' + esc(src) + '" alt="" loading="lazy" data-fav="1">' +
        '</span>';
    }
    return '<span class="fav" style="background:' + color + '">' + esc(initials) + '</span>';
  }

  // MV3 CSP blocks inline onerror attributes — bind via JS instead.
  function bindFaviconErrors(root) {
    var imgs = root.querySelectorAll('img[data-fav]');
    for (var i = 0; i < imgs.length; i++) {
      imgs[i].onerror = function () { this.remove(); };
    }
  }

  function chipsHTML(meta) {
    if (!meta || !meta.labels || !meta.labels.length) { return ''; }
    var out = '<span class="chips">';
    meta.labels.forEach(function (id) {
      var l = state.labelsById[id];
      if (!l) { return; }
      out += '<span class="chip" style="background:' + esc(l.color) + '">' + esc(l.name) + '</span>';
    });
    return out + '</span>';
  }

  /* ---------- data ---------- */
  function loadData() {
    return Promise.all([idb.getAllVisits(), idb.getAllMeta(), idb.getAllLabels()])
      .then(function (r) {
        state.visits = r[0] || [];
        state.meta = new Map((r[1] || []).map(function (m) { return [m.url, m]; }));
        state.labels = r[2] || [];
        state.labelsById = {};
        state.labels.forEach(function (l) { state.labelsById[l.id] = l; });
      });
  }

  function currentFilter() {
    return {
      query: state.query,
      domain: state.domain,
      labelIds: state.labelId ? [Number(state.labelId)] : [],
      dateFrom: state.dateFrom,
      dateTo: state.dateTo,
      pinnedOnly: state.pinnedOnly
    };
  }

  function filteredVisits() {
    return C.filterVisits(state.visits, state.meta, state.labelsById, currentFilter());
  }

  /* ---------- render ---------- */
  function render() {
    var filtered = filteredVisits();
    $('#resultCount').textContent = filtered.length + ' visit' + (filtered.length === 1 ? '' : 's');
    renderStats(filtered);
    renderLabelFilter();

    var hasData = state.visits.length > 0;
    $('#emptyState').hidden = hasData;
    if (!hasData) {
      $('#timeline').innerHTML = '';
      $('#sites').innerHTML = '';
      return;
    }

    if (state.view === 'timeline') {
      $('#sites').hidden = true;
      $('#timeline').hidden = false;
      renderTimeline(filtered);
    } else {
      $('#timeline').hidden = true;
      $('#sites').hidden = false;
      renderSites(filtered);
    }
  }

  function renderStats(filtered) {
    var siteSet = new Set();
    filtered.forEach(function (v) { siteSet.add(v.domain || C.getDomain(v.url)); });
    var todayKey = C.dayKey(Date.now());
    var todayCount = 0;
    var totalVisits = 0;
    filtered.forEach(function (v) {
      var n = v.count || 1;
      totalVisits += n;
      if (C.dayKey(v.time) === todayKey) { todayCount += n; }
    });
    var top = C.groupBySite(filtered)[0];

    $('#statSites').textContent = siteSet.size;
    $('#statVisits').textContent = totalVisits;
    $('#statToday').textContent = todayCount;
    $('#statTop').textContent = top ? top.domain : '—';

    drawSpark(C.visitsPerDay(filtered, 14));
  }

  function drawSpark(points) {
    var canvas = $('#spark');
    if (!canvas) { return; }
    var ctx = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    var max = Math.max(1, Math.max.apply(null, points.map(function (p) { return p.count; })));
    var n = points.length;
    var bw = w / n;

    // bars + line use the theme's accent color so they adapt to dark/light
    var accent = '#6c8cff';
    try {
      var accentVar = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
      if (accentVar) { accent = accentVar; }
    } catch (e) { /* keep default */ }

    // bars
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = accent;
    points.forEach(function (p, i) {
      var bh = Math.round((p.count / max) * (h - 6));
      ctx.fillRect(i * bw + 1, h - bh, bw - 2, bh);
    });
    ctx.globalAlpha = 1;
    // line
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    points.forEach(function (p, i) {
      var x = i * bw + bw / 2;
      var y = h - 3 - (p.count / max) * (h - 8);
      if (i === 0) { ctx.moveTo(x, y); } else { ctx.lineTo(x, y); }
    });
    ctx.stroke();
  }

  function renderLabelFilter() {
    var sel = $('#labelFilter');
    var current = sel.value;
    var opts = '<option value="">All labels</option>';
    state.labels.forEach(function (l) {
      opts += '<option value="' + l.id + '">' + esc(l.name) + '</option>';
    });
    sel.innerHTML = opts;
    sel.value = current && state.labelsById[current] ? current : '';
  }

  function rowHTML(v, opts) {
    opts = opts || {};
    var meta = getMeta(v.url);
    var title = v.title || v.url;
    var domain = v.domain || C.getDomain(v.url);
    var timeStr = opts.showDate
      ? new Date(v.time || v.last).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : C.formatTime(v.time);
    var count = opts.count || v.count || 1;
    var noteDot = meta.notes ? '<span class="note-dot" title="Has note">✎</span>' : '';

    return '' +
      '<div class="row' + (meta.pinned ? ' pinned' : '') + '" data-url="' + esc(v.url) + '">' +
        faviconHTML(v, meta) +
        '<div class="row-main">' +
          '<a class="row-title" href="#" data-action="open" data-url="' + esc(v.url) + '" title="' + esc(v.url) + '">' + esc(title) + '</a>' +
          '<div class="row-sub">' +
            '<span>' + esc(domain) + '</span><span>·</span><span>' + timeStr + '</span>' +
            '<span class="badge-count" title="' + count + ' recorded visit' + (count === 1 ? '' : 's') + '">×' + count + '</span>' +
            noteDot + chipsHTML(meta) +
          '</div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button class="icon-btn" data-action="pin" data-url="' + esc(v.url) + '" title="' + (meta.pinned ? 'Unpin' : 'Pin') + '">' + (meta.pinned ? '★' : '☆') + '</button>' +
          '<button class="icon-btn" data-action="label" data-url="' + esc(v.url) + '" title="Labels">🏷</button>' +
          '<button class="icon-btn" data-action="note" data-url="' + esc(v.url) + '" title="Notes">✎</button>' +
          '<button class="icon-btn" data-action="open" data-url="' + esc(v.url) + '" title="Reopen">↗</button>' +
          (opts.mode === 'site'
            ? '<button class="icon-btn del" data-action="delete-url" data-url="' + esc(v.url) + '" title="Delete all visits to this URL">🗑</button>'
            : '<button class="icon-btn del" data-action="delete-visit" data-id="' + v.id + '" title="Delete this visit">🗑</button>') +
        '</div>' +
      '</div>';
  }

  function renderTimeline(filtered) {
    var days = C.groupByDay(filtered);
    var html = '';
    days.forEach(function (d) {
      var dayCount = d.visits.reduce(function (s, v) { return s + (v.count || 1); }, 0);
      html += '<section class="day"><div class="day-head"><h2>' + esc(d.label) + '</h2>' +
        '<span class="count">' + dayCount + ' visit' + (dayCount === 1 ? '' : 's') + '</span></div>';
      d.visits.forEach(function (v) { html += rowHTML(v, {}); });
      html += '</section>';
    });
    $('#timeline').innerHTML = html || '<p class="empty">No matches for these filters.</p>';
    bindFaviconErrors($('#timeline'));
  }

  function renderSites(filtered) {
    var groups = C.groupBySite(filtered);
    var html = '';
    groups.forEach(function (g) {
      var open = state.openSites.has(g.domain);
      html += '<div class="site-group' + (open ? ' open' : '') + '" data-domain="' + esc(g.domain) + '">';
      html += '<div class="site-head-wrap">' +
        '<button class="site-head" data-action="toggle-site" data-domain="' + esc(g.domain) + '">' +
          '<span class="caret">▶</span>' +
          faviconHTML({ url: '', domain: g.domain, faviconUrl: '' }, getMeta(g.urlList[0] ? g.urlList[0].url : '')) +
          '<span class="site-name">' + esc(g.domain) + '</span>' +
          '<span class="site-meta">' + g.urlList.length + ' page' + (g.urlList.length === 1 ? '' : 's') + '</span>' +
        '</button>' +
        '<button class="icon-btn site-del" data-action="delete-site" data-domain="' + esc(g.domain) + '" title="Delete all visits from ' + esc(g.domain) + '">🗑</button>' +
      '</div>';
      html += '<div class="site-urls">';
      g.urlList.forEach(function (u) {
        html += rowHTML({ url: u.url, domain: g.domain, title: u.title, time: u.last, faviconUrl: u.faviconUrl }, { count: u.visits, showDate: true, mode: 'site' });
      });
      html += '</div></div>';
    });
    $('#sites').innerHTML = html || '<p class="empty">No matches for these filters.</p>';
    bindFaviconErrors($('#sites'));
  }

  /* ---------- event delegation ---------- */
  content.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) { return; }
    var action = el.getAttribute('data-action');
    var url = el.getAttribute('data-url');
    if (action === 'open') {
      e.preventDefault();
      chrome.tabs.create({ url: url });
    } else if (action === 'pin') {
      idb.setUrlPinned(url, !getMeta(url).pinned).then(function () { return loadData(); }).then(render);
    } else if (action === 'label') {
      openLabelModal(url);
    } else if (action === 'note') {
      openNoteModal(url);
    } else if (action === 'toggle-site') {
      var domain = el.getAttribute('data-domain');
      if (state.openSites.has(domain)) { state.openSites.delete(domain); }
      else { state.openSites.add(domain); }
      render();
    } else if (action === 'delete-visit') {
      var vid = Number(el.getAttribute('data-id'));
      var visit = state.visits.find(function (x) { return x.id === vid; });
      askConfirm('Delete this visit?', visit ? visit.url : 'This visit record.').then(function (ok) {
        if (!ok) { return; }
        idb.deleteVisit(vid).then(function () { return afterLocalChange(); }).then(function () {
          toast('Visit deleted');
        }).catch(function (e) { toast(e.message || 'Delete failed'); });
      });
    } else if (action === 'delete-url') {
      askConfirm('Delete all visits to this URL?', url).then(function (ok) {
        if (!ok) { return; }
        idb.deleteVisitsByUrl(url).then(function () { return afterLocalChange(); }).then(function () {
          toast('Visits to this URL deleted');
        }).catch(function (e) { toast(e.message || 'Delete failed'); });
      });
    } else if (action === 'delete-site') {
      var delDomain = el.getAttribute('data-domain');
      var n = state.visits.filter(function (x) { return x.domain === delDomain; }).length;
      askConfirm('Delete all visits from ' + delDomain + '?',
        n + ' visit' + (n === 1 ? '' : 's') + ' will be permanently removed.').then(function (ok) {
        if (!ok) { return; }
        state.openSites.delete(delDomain);
        idb.deleteSite(delDomain).then(function () { return afterLocalChange(); }).then(function () {
          toast('Deleted all visits from ' + delDomain);
        }).catch(function (e) { toast(e.message || 'Delete failed'); });
      });
    }
  });

  /* ---------- search & filters ---------- */
  var searchInput = $('#search');
  var debounce;
  searchInput.addEventListener('input', function () {
    clearTimeout(debounce);
    debounce = setTimeout(function () {
      state.query = searchInput.value;
      render();
    }, 140);
  });
  $('#clearSearch').addEventListener('click', function () {
    searchInput.value = ''; state.query = ''; render(); searchInput.focus();
  });

  $('#domainFilter').addEventListener('input', function () {
    state.domain = this.value; render();
  });
  $('#labelFilter').addEventListener('change', function () {
    state.labelId = this.value; render();
  });
  $('#dateFrom').addEventListener('change', function () {
    state.dateFrom = this.value ? new Date(this.value + 'T00:00:00').getTime() : null; render();
  });
  $('#dateTo').addEventListener('change', function () {
    state.dateTo = this.value ? new Date(this.value + 'T23:59:59').getTime() : null; render();
  });
  $('#pinnedOnly').addEventListener('change', function () {
    state.pinnedOnly = this.checked; render();
  });
  $('#clearFilters').addEventListener('click', function () {
    state.domain = ''; state.labelId = ''; state.dateFrom = null; state.dateTo = null; state.pinnedOnly = false;
    $('#domainFilter').value = ''; $('#labelFilter').value = ''; $('#dateFrom').value = ''; $('#dateTo').value = ''; $('#pinnedOnly').checked = false;
    render();
  });

  /* view toggle */
  function setView(v) {
    state.view = v;
    $('#viewTimeline').classList.toggle('active', v === 'timeline');
    $('#viewSites').classList.toggle('active', v === 'sites');
    render();
  }
  $('#viewTimeline').addEventListener('click', function () { setView('timeline'); });
  $('#viewSites').addEventListener('click', function () { setView('sites'); });

  /* ---------- modal plumbing ---------- */
  function openOverlay(id) { $('#' + id).hidden = false; }
  function closeOverlay(id) { $('#' + id).hidden = true; }
  document.addEventListener('click', function (e) {
    var closer = e.target.closest('[data-close]');
    if (closer) { closeOverlay(closer.getAttribute('data-close')); }
    if (e.target.classList && e.target.classList.contains('overlay')) { e.target.hidden = true; }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      ['labelOverlay', 'noteOverlay', 'labelsOverlay', 'settingsOverlay'].forEach(closeOverlay);
    }
  });

  /* ---------- label modal (per URL) ---------- */
  var labelModalUrl = null;
  function openLabelModal(url) {
    labelModalUrl = url;
    $('#labelModalUrl').textContent = url;
    renderLabelModalList();
    openOverlay('labelOverlay');
  }
  function renderLabelModalList() {
    var meta = getMeta(labelModalUrl);
    var selected = new Set(meta.labels || []);
    var html = '';
    if (!state.labels.length) { html = '<p class="hint" style="color:var(--muted)">No labels yet — create one below.</p>'; }
    state.labels.forEach(function (l) {
      html += '<label class="label-option"><input type="checkbox" data-label-id="' + l.id + '"' + (selected.has(l.id) ? ' checked' : '') + '>' +
        '<span class="chip" style="background:' + esc(l.color) + '">' + esc(l.name) + '</span></label>';
    });
    $('#labelModalList').innerHTML = html;
    $('#labelModalList').querySelectorAll('input[type=checkbox]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var id = Number(cb.getAttribute('data-label-id'));
        var m = getMeta(labelModalUrl);
        var set = new Set(m.labels || []);
        if (cb.checked) { set.add(id); } else { set.delete(id); }
        idb.setUrlLabels(labelModalUrl, Array.from(set)).then(function () { return loadData(); }).then(function () {
          renderLabelModalList(); render();
        });
      });
    });
  }
  $('#addLabelFromModal').addEventListener('click', function () {
    var name = $('#newLabelName').value.trim();
    if (!name) { return; }
    idb.addLabel(name, $('#newLabelColor').value).then(function () { return loadData(); }).then(function () {
      $('#newLabelName').value = '';
      renderLabelModalList(); render();
    }).catch(function (e) { toast(e.message || 'Could not add label'); });
  });

  /* ---------- note modal ---------- */
  var noteModalUrl = null;
  function openNoteModal(url) {
    noteModalUrl = url;
    $('#noteModalUrl').textContent = url;
    $('#noteText').value = getMeta(url).notes || '';
    openOverlay('noteOverlay');
    $('#noteText').focus();
  }
  $('#saveNote').addEventListener('click', function () {
    idb.setUrlNotes(noteModalUrl, $('#noteText').value).then(function () {
      return loadData();
    }).then(function () {
      closeOverlay('noteOverlay'); render(); toast('Note saved');
    });
  });

  /* ---------- label manager ---------- */
  $('#openLabels').addEventListener('click', function () {
    renderLabelManager(); openOverlay('labelsOverlay');
  });
  function renderLabelManager() {
    var html = '';
    if (!state.labels.length) { html = '<p style="color:var(--muted)">No labels yet.</p>'; }
    state.labels.forEach(function (l) {
      html += '<div class="manage-row" data-id="' + l.id + '">' +
        '<input type="color" value="' + esc(l.color) + '" data-field="color">' +
        '<input type="text" value="' + esc(l.name) + '" data-field="name" maxlength="40">' +
        '<button class="btn" data-act="save">Save</button>' +
        '<button class="btn danger" data-act="del">Delete</button>' +
      '</div>';
    });
    $('#labelManageList').innerHTML = html;
    $('#labelManageList').querySelectorAll('.manage-row').forEach(function (row) {
      var id = Number(row.getAttribute('data-id'));
      row.querySelector('[data-act=save]').addEventListener('click', function () {
        var name = row.querySelector('[data-field=name]').value;
        var color = row.querySelector('[data-field=color]').value;
        idb.renameLabel(id, name, color).then(function () { return loadData(); }).then(function () {
          renderLabelManager(); render(); toast('Label updated');
        });
      });
      row.querySelector('[data-act=del]').addEventListener('click', function () {
        askConfirm('Delete this label?', 'It will be removed from all pages.').then(function (ok) {
          if (!ok) { return; }
          idb.deleteLabel(id).then(function () { return loadData(); }).then(function () {
            renderLabelManager(); render(); toast('Label deleted');
          });
        });
      });
    });
  }
  $('#addManagedLabel').addEventListener('click', function () {
    var name = $('#manageNewLabel').value.trim();
    if (!name) { return; }
    idb.addLabel(name, $('#manageNewColor').value).then(function () { return loadData(); }).then(function () {
      $('#manageNewLabel').value = '';
      renderLabelManager(); render();
    }).catch(function (e) { toast(e.message || 'Could not add label'); });
  });

  /* ---------- data / settings ---------- */
  $('#openSettings').addEventListener('click', function () {
    chrome.storage.local.get(['retentionDays']).then(function (s) {
      $('#retentionDays').value = (s && s.retentionDays) || 0;
    });
    openOverlay('settingsOverlay');
    renderBackupInfo();
    renderExceptions();
  });
  $('#saveRetention').addEventListener('click', function () {
    var days = Math.max(0, parseInt($('#retentionDays').value, 10) || 0);
    chrome.storage.local.set({ retentionDays: days }).then(function () {
      toast(days > 0 ? 'Auto-cleanup set to ' + days + ' days' : 'Keeping history forever');
    });
  });

  $('#exportBtn').addEventListener('click', function () {
    idb.exportAll().then(function (data) {
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      var d = new Date();
      a.href = URL.createObjectURL(blob);
      a.download = 'tab-memoiser-backup-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast('Backup exported');
    });
  });

  $('#importBtn').addEventListener('click', function () { $('#importFile').click(); });
  $('#importFile').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) { return; }
    var mode = $('#importMode').value;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        idb.importAll(data, mode).then(function () {
          return afterLocalChange();
        }).then(function () {
          closeOverlay('settingsOverlay'); toast('Import complete');
        }).catch(function (e) { toast('Import failed: ' + (e.message || e)); });
      } catch (e) {
        toast('Not a valid backup file');
      }
    };
    reader.readAsText(file);
    this.value = '';
  });

  $('#clearAllBtn').addEventListener('click', function () {
    askConfirm('Delete ALL data?', 'Every recorded visit, label and note will be permanently removed. This cannot be undone.').then(function (ok) {
      if (!ok) { return; }
      idb.clearAll().then(function () {
        return afterLocalChange();
      }).then(function () {
        closeOverlay('settingsOverlay'); toast('All data cleared');
      });
    });
  });

  /* ---------- delete confirmation ---------- */
  function askConfirm(title, detail) {
    return new Promise(function (resolve) {
      var overlay = $('#confirmOverlay');
      $('#confirmTitle').textContent = title;
      $('#confirmMsg').textContent = detail || '';
      overlay.hidden = false;
      var settled = false;
      function onKey(e) { if (e.key === 'Escape') { done(false); } }
      function done(val) {
        if (settled) { return; }
        settled = true;
        overlay.hidden = true;
        document.removeEventListener('keydown', onKey);
        resolve(val);
      }
      $('#confirmOk').onclick = function () { done(true); };
      $('#confirmCancel').onclick = function () { done(false); };
      $('#confirmX').onclick = function () { done(false); };
      overlay.onclick = function (e) { if (e.target === overlay) { done(false); } };
      document.addEventListener('keydown', onKey);
    });
  }

  /* ---------- backup & exception sites (Data modal) ---------- */

  var backup = window.TM.backup || null;

  function fmtWhen(ts) {
    if (!ts) { return 'never'; }
    try {
      return new Date(ts).toLocaleString(undefined, {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) { return String(ts); }
  }

  function renderBackupInfo() {
    var info = $('#backupInfo');
    if (!info) { return; }
    idb.getBackupState('dirName').then(function (dirRec) {
      return idb.getBackupState('lastExport').then(function (lastRec) {
        var dir = dirRec && dirRec.v;
        if (!dir) {
          info.textContent = 'No backup folder chosen yet.';
          return;
        }
        var last = lastRec && lastRec.v;
        if (!last) {
          info.textContent = 'Folder: ' + dir + ' — never exported yet.';
          return;
        }
        info.textContent = 'Folder: ' + dir + ' · last export ' + fmtWhen(last.at) +
          ' (' + (last.visits || 0) + ' visits)';
      });
    }).catch(function () { info.textContent = 'Backup status unavailable.'; });
  }

  function bindBackupButtons() {
    var pick = $('#pickBackupDir');
    var now = $('#exportNowBtn');
    if (!pick || !now) { return; }
    if (!backup) {
      pick.disabled = true;
      now.disabled = true;
      pick.title = 'Folder backups need Chromium (File System Access API)';
      return;
    }
    pick.addEventListener('click', function () {
      backup.pickDir().then(function (r) {
        toast('Backup folder set — exporting now');
        return backup.exportNow();
      }).then(function (r) {
        if (r) { toast(exportMessage(r)); }
        renderBackupInfo();
      }).catch(function (e) {
        toast(/not available|denied/i.test(e.message) ? e.message : 'Backup failed: ' + e.message);
      });
    });
    now.addEventListener('click', function () {
      backup.exportNow().then(function (r) {
        toast(exportMessage(r));
        renderBackupInfo();
      }).catch(function (e) {
        if (e && e.code === 'permission') {
          toast('Folder access expired — choose the folder again');
        } else {
          toast('Backup failed: ' + e.message);
        }
      });
    });
  }

  function exportMessage(r) {
    if (!r) { return 'Backup finished'; }
    if (r.skipped === 'unchanged') { return 'Backup already up to date'; }
    if (r.skipped === 'busy') { return 'A backup is already running'; }
    var msg = 'Backed up: ' + (r.added || 0) + ' new, ' + (r.updated || 0) + ' updated';
    if (!r.downloads) { msg += ' (Downloads copy failed)'; }
    return msg;
  }

  function renderExceptions() {
    var ul = $('#exceptionList');
    if (!ul) { return; }
    idb.getExceptions().then(function (list) {
      ul.innerHTML = '';
      if (!list.length) {
        var empty = document.createElement('li');
        empty.className = 'exception-empty';
        empty.textContent = 'No exception sites yet.';
        ul.appendChild(empty);
        return;
      }
      list.forEach(function (entry) {
        var li = document.createElement('li');
        li.className = 'exception-item';
        var code = document.createElement('code');
        code.textContent = entry;
        var btn = document.createElement('button');
        btn.className = 'icon-btn exception-remove';
        btn.type = 'button';
        btn.title = 'Remove exception';
        btn.setAttribute('aria-label', 'Remove exception');
        btn.textContent = '×';
        btn.addEventListener('click', function () {
          askConfirm('Remove exception?', '"' + entry + '" will be recorded again.').then(function (ok) {
            if (!ok) { return; }
            return idb.removeException(entry).then(function () {
              toast('Exception removed');
              renderExceptions();
            });
          });
        });
        li.appendChild(code);
        li.appendChild(btn);
        ul.appendChild(li);
      });
    }).catch(function () { /* transient */ });
  }

  function bindExceptionForm() {
    var form = $('#exceptionForm');
    if (!form) { return; }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = $('#exceptionInput');
      var val = input.value.trim();
      if (!val) { return; }
      idb.getExceptions().then(function (before) {
        return idb.addException(val).then(function (after) {
          if (after.length === before.length) {
            toast('Already an exception');
          } else {
            toast('Exception added: ' + val);
            input.value = '';
          }
          renderExceptions();
        });
      }).catch(function (e2) { toast('Could not add: ' + e2.message); });
    });
  }

  /* ---------- live updates ----------
   * The archive refreshes itself when the visit log changes: the service
   * worker messages open pages (instant), and a light signature poll plus a
   * visibility refresh are the safety net. */
  var lastSig = null;
  function signatureKey() {
    return idb.getDataSignature().then(function (sig) { return sig.count + ':' + sig.maxId; });
  }
  function afterLocalChange() {
    return loadData().then(function () {
      render();
      return signatureKey().then(function (s) { lastSig = s; });
    });
  }
  function refreshIfChanged() {
    return signatureKey().then(function (s) {
      if (s === lastSig) { return; }
      lastSig = s;
      return loadData().then(render);
    }).catch(function () { /* transient IDB error; next tick retries */ });
  }

  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg && msg.type === 'tm-data-changed') { refreshIfChanged(); }
  });
  setInterval(refreshIfChanged, 4000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { refreshIfChanged(); }
  });

  /* ---------- theme (dark/light) ---------- */
  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function syncThemeButton() {
    var btn = $('#themeToggle');
    if (!btn) { return; }
    var light = currentTheme() === 'light';
    btn.textContent = light ? '🌙' : '☀️';
    var label = light ? 'Switch to dark mode' : 'Switch to light mode';
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }

  $('#themeToggle').addEventListener('click', function () {
    var next = currentTheme() === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('tmTheme', next); } catch (e) { /* storage unavailable */ }
    chrome.storage.local.set({ tmTheme: next });
    syncThemeButton();
    // redraw the sparkline so its colors follow the new accent
    drawSpark(C.visitsPerDay(filteredVisits(), 14));
  });

  // Keep the icon in sync when the theme changes in another tab/window
  // (theme.js applies the attribute; we just refresh the button after).
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes.tmTheme) { setTimeout(syncThemeButton, 0); }
  });

  /* ---------- boot ---------- */
  syncThemeButton();
  bindBackupButtons();
  bindExceptionForm();
  loadData().then(function () {
    render();
    return signatureKey().then(function (s) { lastSig = s; });
  }).catch(function (e) {
    $('#content').innerHTML = '<p class="empty">Failed to load data: ' + esc(e.message) + '</p>';
  });
  // Retry a backup the service worker could not finish (e.g. folder permission
  // expired while the browser was closed).
  if (backup) { backup.maybePendingExport(); }
})();
/* core.js — pure, dependency-free logic for Tab Memoiser.
 * Loaded by the archive page and the service worker; also importable in Node for tests.
 * Everything here is side-effect free so it can be unit tested. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (root) { root.TMCore = api; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RECORDABLE = /^https?:\/\//i;
  var SKIP = /^(chrome|chrome-extension|moz-extension|edge|about|view-source|devtools|file|data|javascript|blob|resource|mirrorer):/i;

  /** Only http(s) pages are worth remembering. */
  function isRecordableUrl(url) {
    if (!url || typeof url !== 'string') { return false; }
    if (SKIP.test(url)) { return false; }
    return RECORDABLE.test(url);
  }

  /** Lowercase hostname without a leading "www.". */
  function getDomain(url) {
    try {
      var u = new URL(url);
      var h = u.hostname.toLowerCase();
      if (h.indexOf('www.') === 0) { h = h.slice(4); }
      return h;
    } catch (e) {
      return '';
    }
  }

  /** Grouping key: origin + path, fragment removed, trailing slash trimmed, lowercased. */
  function urlKey(url) {
    try {
      var u = new URL(url);
      var key = u.origin + u.pathname;
      if (key.charAt(key.length - 1) === '/' && key.length > u.origin.length + 1) {
        key = key.slice(0, -1);
      }
      return key.toLowerCase();
    } catch (e) {
      return String(url).toLowerCase();
    }
  }

  /** Local YYYY-MM-DD for a timestamp. */
  function dayKey(ts) {
    var d = new Date(ts);
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (m.length < 2) { m = '0' + m; }
    if (day.length < 2) { day = '0' + day; }
    return d.getFullYear() + '-' + m + '-' + day;
  }

  /** Human label for a day key: Today / Yesterday / Mon, 3 Jan 2026. */
  function dayLabel(key) {
    var today = dayKey(Date.now());
    if (key === today) { return 'Today'; }
    var yest = new Date();
    yest.setHours(0, 0, 0, 0);
    yest = new Date(yest.getTime() - 86400000);
    if (key === dayKey(yest.getTime())) { return 'Yesterday'; }
    var p = key.split('-');
    var date = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    try {
      return date.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
    } catch (e) {
      return key;
    }
  }

  /** Deterministic accent colour for a domain (used by the letter avatar fallback). */
  function colorForDomain(domain) {
    var h = 0;
    for (var i = 0; i < (domain || '').length; i++) {
      h = (h * 31 + domain.charCodeAt(i)) >>> 0;
    }
    return 'hsl(' + (h % 360) + ', 60%, 45%)';
  }

  /** Up-to-two-letter monogram for a domain, skipping common TLD noise. */
  function initialsForDomain(domain) {
    if (!domain) { return '?'; }
    var parts = domain.split('.').filter(function (p) {
      return p && !/^(www|com|org|net|io|co|gov|edu)$/.test(p);
    });
    var base = parts[0] || domain;
    return base.slice(0, 2).toUpperCase();
  }

  /** Aggregate the raw visit log into per-URL stats (count, first/last seen, latest title). */
  function computeUrlStats(visits) {
    var map = new Map();
    for (var i = 0; i < visits.length; i++) {
      var v = visits[i];
      var k = urlKey(v.url);
      var s = map.get(k);
      if (!s) {
        s = { key: k, url: v.url, domain: v.domain, count: 0, visits: 0, first: v.time, last: v.time, title: v.title, faviconUrl: v.faviconUrl };
        map.set(k, s);
      }
      s.count++;
      s.visits += (v.count || 1);
      if (v.time < s.first) { s.first = v.time; }
      if (v.time > s.last) {
        s.last = v.time;
        s.url = v.url;
        if (v.title) { s.title = v.title; }
        if (v.faviconUrl) { s.faviconUrl = v.faviconUrl; }
      }
    }
    return map;
  }

  /**
   * Filter the visit log.
   * opts: { query, domain, labelIds:[..], dateFrom, dateTo, pinnedOnly }
   * metaByUri: Map url -> meta record { labels:[], notes, pinned }
   * labelsById: object id -> { name, color }
   */
  function filterVisits(visits, metaByUri, labelsById, opts) {
    opts = opts || {};
    var q = (opts.query || '').trim().toLowerCase();
    var domainFilter = (opts.domain || '').trim().toLowerCase();
    var labelSet = opts.labelIds && opts.labelIds.length ? new Set(opts.labelIds) : null;
    var from = opts.dateFrom || null;
    var to = opts.dateTo || null;
    var pinnedOnly = !!opts.pinnedOnly;
    var out = [];
    for (var i = 0; i < visits.length; i++) {
      var v = visits[i];
      if (domainFilter && String(v.domain || '').toLowerCase().indexOf(domainFilter) === -1) { continue; }
      if (from && v.time < from) { continue; }
      if (to && v.time > to) { continue; }
      var meta = metaByUri ? metaByUri.get(v.url) : null;
      if (pinnedOnly && !(meta && meta.pinned)) { continue; }
      if (labelSet) {
        var labs = (meta && meta.labels) || [];
        var ok = false;
        for (var j = 0; j < labs.length; j++) { if (labelSet.has(labs[j])) { ok = true; break; } }
        if (!ok) { continue; }
      }
      if (q) {
        var labelNames = '';
        if (meta && meta.labels && labelsById) {
          labelNames = meta.labels.map(function (id) { return labelsById[id] ? labelsById[id].name : ''; }).join(' ');
        }
        var hay = [v.url, v.title, v.domain, (meta && meta.notes) || '', labelNames].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) { continue; }
      }
      out.push(v);
    }
    return out;
  }

  /** Group filtered visits into day buckets, newest day first. */
  function groupByDay(visits) {
    var byDay = new Map();
    for (var i = 0; i < visits.length; i++) {
      var k = dayKey(visits[i].time);
      var arr = byDay.get(k);
      if (!arr) { arr = []; byDay.set(k, arr); }
      arr.push(visits[i]);
    }
    var days = Array.from(byDay.keys()).sort(function (a, b) { return b.localeCompare(a); });
    return days.map(function (k) {
      return {
        key: k,
        label: dayLabel(k),
        visits: byDay.get(k).sort(function (a, b) { return b.time - a.time; })
      };
    });
  }

  /** Group filtered visits by site/domain, each with its deduped URL list. */
  function groupBySite(visits) {
    var byDomain = new Map();
    for (var i = 0; i < visits.length; i++) {
      var v = visits[i];
      var d = v.domain || getDomain(v.url) || 'other';
      var g = byDomain.get(d);
      if (!g) { g = { domain: d, count: 0, last: 0, urls: new Map() }; byDomain.set(d, g); }
      g.count++;
      if (v.time > g.last) { g.last = v.time; }
      var k = urlKey(v.url);
      var u = g.urls.get(k);
      if (!u) { u = { key: k, url: v.url, title: v.title, faviconUrl: v.faviconUrl, count: 0, visits: 0, last: 0 }; g.urls.set(k, u); }
      u.count++;
      u.visits += (v.count || 1);
      if (v.time > u.last) { u.last = v.time; u.url = v.url; if (v.title) { u.title = v.title; } if (v.faviconUrl) { u.faviconUrl = v.faviconUrl; } }
    }
    var groups = Array.from(byDomain.values());
    groups.forEach(function (g) {
      g.urlList = Array.from(g.urls.values()).sort(function (a, b) { return b.last - a.last; });
    });
    groups.sort(function (a, b) { return b.last - a.last; });
    return groups;
  }

  /** Visits per day for the last `days` days (oldest -> newest), for the sparkline. */
  function visitsPerDay(visits, days) {
    var map = new Map();
    for (var i = 0; i < visits.length; i++) {
      var k = dayKey(visits[i].time);
      map.set(k, (map.get(k) || 0) + (visits[i].count || 1));
    }
    var out = [];
    var now = new Date();
    now.setHours(0, 0, 0, 0);
    var n = days || 14;
    for (var j = n - 1; j >= 0; j--) {
      var d = new Date(now.getTime() - j * 86400000);
      var key = dayKey(d.getTime());
      out.push({ key: key, label: dayLabel(key), count: map.get(key) || 0 });
    }
    return out;
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  /**
   * True when a URL matches an exception ("never record") entry. An entry is
   * either a bare domain — "example.com", which also matches all subdomains —
   * or a URL/path prefix such as "example.com/private" or
   * "https://example.com/private" (protocol-insensitive).
   */
  function isExcepted(url, domain, exceptions) {
    if (!exceptions || !exceptions.length || !url) { return false; }
    var lowerUrl = String(url).toLowerCase();
    var bareUrl = lowerUrl.replace(/^https?:\/\//, '');
    var lowerDomain = domain ? String(domain).toLowerCase() : '';
    for (var i = 0; i < exceptions.length; i++) {
      var e = String(exceptions[i] || '').trim().toLowerCase();
      if (!e) { continue; }
      if (lowerDomain && (lowerDomain === e || lowerDomain.slice(-(e.length + 1)) === '.' + e)) { return true; }
      if (e.indexOf('://') !== -1 || e.indexOf('/') !== -1) {
        if (lowerUrl.indexOf(e) === 0 || bareUrl.indexOf(e) === 0) { return true; }
        var eBare = e.replace(/^https?:\/\//, '');
        if (eBare !== e && bareUrl.indexOf(eBare) === 0) { return true; }
      }
    }
    return false;
  }

  function metaSame(a, b) {
    return (a.notes || '') === (b.notes || '') &&
      !!a.pinned === !!b.pinned &&
      (a.title || '') === (b.title || '') &&
      (a.faviconUrl || '') === (b.faviconUrl || '') &&
      JSON.stringify(a.labels || []) === JSON.stringify(b.labels || []);
  }

  /**
   * Merge a previously exported backup with current data.
   * - visits: union by URL — previous entries are kept; new/changed rows win.
   *   Every mutation moves a row's timestamp forward, so `rowsToApply` may be
   *   the incremental slice newer than the previous export's newest visit.
   * - urlMeta / labels: current DB wins per URL / label id; entries that only
   *   exist in the previous export are kept.
   * Returns { changed, added, updated, data } — changed:false means the export
   * file is already up to date and need not be rewritten.
   */
  function mergeBackupData(prev, rowsToApply, dbMeta, dbLabels) {
    function normVisit(v) {
      return { url: v.url, domain: v.domain || '', title: v.title || '', faviconUrl: v.faviconUrl || '', time: v.time || 0, count: v.count || 1 };
    }
    var byUrl = new Map();
    ((prev && prev.visits) || []).forEach(function (v) { if (v && v.url) { byUrl.set(v.url, normVisit(v)); } });
    var added = 0, updated = 0;
    (rowsToApply || []).forEach(function (v) {
      if (!v || !v.url) { return; }
      var ex = byUrl.get(v.url);
      var nv = normVisit(v);
      if (!ex) { added++; }
      else if (nv.time > ex.time || nv.count > ex.count) { updated++; }
      byUrl.set(v.url, nv);
    });
    var metaByUrl = new Map();
    ((prev && prev.urlMeta) || []).forEach(function (m) { if (m && m.url) { metaByUrl.set(m.url, m); } });
    var metaChanged = false;
    (dbMeta || []).forEach(function (m) {
      if (!m || !m.url) { return; }
      var ex = metaByUrl.get(m.url);
      if (!ex || !metaSame(ex, m)) { metaChanged = true; }
      metaByUrl.set(m.url, m);
    });
    var labById = new Map();
    ((prev && prev.labels) || []).forEach(function (l) { if (l && l.id != null) { labById.set(l.id, l); } });
    var labelsChanged = false;
    (dbLabels || []).forEach(function (l) {
      if (!l || l.id == null) { return; }
      var ex = labById.get(l.id);
      if (!ex || ex.name !== l.name || ex.color !== l.color) { labelsChanged = true; }
      labById.set(l.id, l);
    });
    var visits = Array.from(byUrl.values()).sort(function (a, b) { return b.time - a.time; });
    return {
      changed: !prev || !(prev.visits || []).length || added > 0 || updated > 0 || metaChanged || labelsChanged,
      added: added,
      updated: updated,
      data: {
        format: 'tab-memoiser-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        visits: visits,
        urlMeta: Array.from(metaByUrl.values()),
        labels: Array.from(labById.values())
      }
    };
  }

  return {
    isRecordableUrl: isRecordableUrl,
    getDomain: getDomain,
    urlKey: urlKey,
    dayKey: dayKey,
    dayLabel: dayLabel,
    colorForDomain: colorForDomain,
    initialsForDomain: initialsForDomain,
    computeUrlStats: computeUrlStats,
    filterVisits: filterVisits,
    groupByDay: groupByDay,
    groupBySite: groupBySite,
    visitsPerDay: visitsPerDay,
    formatTime: formatTime,
    isExcepted: isExcepted,
    mergeBackupData: mergeBackupData
  };
});
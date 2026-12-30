/* idb.js — IndexedDB storage layer for Tab Memoiser.
 * Shared by the service worker (background.js) and the extension pages.
 * Exposes everything under the global `TM.idb`. */
(function (root) {
  'use strict';

  var DB_NAME = 'tabMemoiserDB';
  var DB_VERSION = 2;
  var dbPromise = null;

  function openDB() {
    if (dbPromise) { return dbPromise; }
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('visits')) {
          var s = db.createObjectStore('visits', { keyPath: 'id', autoIncrement: true });
          s.createIndex('time', 'time');
          s.createIndex('url', 'url');
          s.createIndex('domain', 'domain');
        }
        if (!db.objectStoreNames.contains('urlMeta')) {
          db.createObjectStore('urlMeta', { keyPath: 'url' });
        }
        if (!db.objectStoreNames.contains('labels')) {
          var l = db.createObjectStore('labels', { keyPath: 'id', autoIncrement: true });
          l.createIndex('name', 'name', { unique: true });
        }
        if (!db.objectStoreNames.contains('backupState')) {
          // holds the backup folder handle, last-export info, pending flag
          db.createObjectStore('backupState', { keyPath: 'k' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }

  function run(storeNames, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(storeNames, mode);
        var result;
        t.oncomplete = function () { resolve(result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('transaction aborted')); };
        try {
          var r = fn(t);
          if (r && typeof r.then === 'function') {
            r.then(function (v) { result = v; }).catch(function (e) { try { t.abort(); } catch (_) {} reject(e); });
          } else {
            result = r;
          }
        } catch (e) {
          try { t.abort(); } catch (_) {}
          reject(e);
        }
      });
    });
  }

  function reqValue(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function emptyMeta(url) {
    return { url: url, labels: [], notes: '', pinned: false, title: '', faviconUrl: '' };
  }

  function storageSet(obj) {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.set(obj, function () { void chrome.runtime.lastError; resolve(); });
      } catch (e) { resolve(); }
    });
  }

  var idb = {
    openDB: openDB,

    /* ---- visits ---- */

    /**
     * Record a visit — but only if this exact URL is not already in the log
     * and the site is not on the exception list. One row per URL: revisits
     * never create duplicates. Instead the existing row is refreshed — its
     * date moves to the latest visit (so it shows under the new day in the
     * timeline), its visit counter goes up, and empty title/favicon are
     * backfilled.
     */
    recordVisit: function (visit) {
      var time = visit.time || Date.now();
      return idb.getExceptions().then(function (exceptions) {
        var Core = root.TMCore;
        if (Core && Core.isExcepted && Core.isExcepted(visit.url, visit.domain, exceptions)) {
          return { skipped: 'exception' };
        }
        return run(['visits', 'urlMeta'], 'readwrite', function (t) {
          var vs = t.objectStore('visits');
          var ms = t.objectStore('urlMeta');
          var req = vs.index('url').getAll(visit.url);
          req.onsuccess = function () {
            var existing = req.result || [];
            if (!existing.length) {
              vs.add({
                url: visit.url,
                domain: visit.domain,
                title: visit.title || '',
                faviconUrl: visit.faviconUrl || '',
                time: time,
                count: 1
              });
            } else {
              // URL already cached: keep the single row, but move its date to this
              // visit, bump the visit counter and backfill any empty title/favicon.
              var row = existing[existing.length - 1];
              row.time = time;
              row.count = (row.count || 1) + 1;
              if (!row.title && visit.title) { row.title = visit.title; }
              if (!row.faviconUrl && visit.faviconUrl) { row.faviconUrl = visit.faviconUrl; }
              vs.put(row);
            }
            var g = ms.get(visit.url);
            g.onsuccess = function () {
              var meta = g.result || emptyMeta(visit.url);
              if (visit.title) { meta.title = visit.title; }
              if (visit.faviconUrl) { meta.faviconUrl = visit.faviconUrl; }
              meta.lastSeen = time;
              ms.put(meta);
            };
          };
        });
      });
    },

    /** Refresh title/favicon on the most recent visit row for a URL (no new row). */
    updateVisitTitle: function (url, title, faviconUrl) {
      return idb.getExceptions().then(function (exceptions) {
        var Core = root.TMCore;
        if (Core && Core.isExcepted && Core.isExcepted(url, Core.getDomain ? Core.getDomain(url) : null, exceptions)) { return; }
        return run(['visits', 'urlMeta'], 'readwrite', function (t) {
          var vs = t.objectStore('visits');
          var ms = t.objectStore('urlMeta');
          var req = vs.index('url').getAll(url);
          req.onsuccess = function () {
            var rows = req.result || [];
            if (rows.length) {
              rows.sort(function (a, b) { return a.time - b.time; });
              var last = rows[rows.length - 1];
              if (title) { last.title = title; }
              if (faviconUrl) { last.faviconUrl = faviconUrl; }
              vs.put(last);
            }
            var g = ms.get(url);
            g.onsuccess = function () {
              var meta = g.result || emptyMeta(url);
              if (title) { meta.title = title; }
              if (faviconUrl) { meta.faviconUrl = faviconUrl; }
              ms.put(meta);
            };
          };
        });
      });
    },

    getAllVisits: function () {
      return run(['visits'], 'readonly', function (t) {
        return reqValue(t.objectStore('visits').getAll());
      });
    },

    /** Delete every visit older than cutoff (ms). Resolves with the number removed. */
    deleteOlderThan: function (cutoff) {
      return openDB().then(function (db) {
        return new Promise(function (resolve, reject) {
          var t = db.transaction(['visits'], 'readwrite');
          var vs = t.objectStore('visits');
          var range = IDBKeyRange.upperBound(cutoff, true); // time < cutoff
          var removed = 0;
          var req = vs.index('time').openCursor(range);
          req.onsuccess = function () {
            var cursor = req.result;
            if (cursor) {
              cursor.delete();
              removed++;
              cursor.continue();
            }
          };
          req.onerror = function () { reject(req.error); };
          t.oncomplete = function () { resolve(removed); };
          t.onerror = function () { reject(t.error); };
          t.onabort = function () { reject(t.error || new Error('aborted')); };
        });
      });
    },

    /** Delete a single visit row by id. */
    deleteVisit: function (id) {
      return run(['visits'], 'readwrite', function (t) {
        t.objectStore('visits').delete(id);
      });
    },

    /** Delete every visit to one URL (the per-URL rows in the site view). */
    deleteVisitsByUrl: function (url) {
      return run(['visits'], 'readwrite', function (t) {
        var req = t.objectStore('visits').index('url').openCursor(url);
        req.onsuccess = function () {
          var cursor = req.result;
          if (cursor) { cursor.delete(); cursor.continue(); }
        };
        req.onerror = function () { /* surfaced via transaction onerror */ };
      });
    },

    /** Delete an entire site: all visits for a domain plus their URL meta. */
    deleteSite: function (domain) {
      return run(['visits', 'urlMeta'], 'readwrite', function (t) {
        var vs = t.objectStore('visits');
        var ms = t.objectStore('urlMeta');
        var req = vs.index('domain').openCursor(domain);
        req.onsuccess = function () {
          var cursor = req.result;
          if (cursor) {
            ms.delete(cursor.value.url);
            cursor.delete();
            cursor.continue();
          }
        };
        req.onerror = function () { /* surfaced via transaction onerror */ };
      });
    },

    /**
     * Housekeeping for databases written by older versions: collapse duplicate
     * rows sharing the same URL down to one (the newest), backfilling an empty
     * title/favicon from an older row. Resolves with the number of rows removed.
     */
    dedupeVisits: function () {
      return openDB().then(function (db) {
        return new Promise(function (resolve, reject) {
          var t = db.transaction(['visits'], 'readwrite');
          var vs = t.objectStore('visits');
          var removed = 0;
          var req = vs.getAll();
          req.onsuccess = function () {
            var byUrl = new Map();
            (req.result || []).forEach(function (v) {
              var list = byUrl.get(v.url);
              if (!list) { list = []; byUrl.set(v.url, list); }
              list.push(v);
            });
            byUrl.forEach(function (list) {
              if (list.length < 2) { return; }
              list.sort(function (a, b) { return (a.time - b.time) || (a.id - b.id); });
              var keep = list[list.length - 1]; // newest row wins
              // merged rows represent that many recorded visits
              keep.count = list.reduce(function (s, v) { return s + (v.count || 1); }, 0);
              if (!keep.title) {
                for (var i = 0; i < list.length - 1; i++) {
                  if (list[i].title) { keep.title = list[i].title; break; }
                }
              }
              if (!keep.faviconUrl) {
                for (var j = 0; j < list.length - 1; j++) {
                  if (list[j].faviconUrl) { keep.faviconUrl = list[j].faviconUrl; break; }
                }
              }
              vs.put(keep);
              for (var k = 0; k < list.length - 1; k++) { vs.delete(list[k].id); removed++; }
            });
          };
          req.onerror = function () { reject(req.error); };
          t.oncomplete = function () { resolve(removed); };
          t.onerror = function () { reject(t.error); };
          t.onabort = function () { reject(t.error || new Error('aborted')); };
        });
      });
    },

    /** Cheap change signature {count, maxId} used for live-update polling. */
    getDataSignature: function () {
      return openDB().then(function (db) {
        return new Promise(function (resolve, reject) {
          var t = db.transaction(['visits'], 'readonly');
          var vs = t.objectStore('visits');
          var count = 0, maxId = 0;
          var creq = vs.count();
          creq.onsuccess = function () { count = creq.result; };
          var mreq = vs.openCursor(null, 'prev');
          mreq.onsuccess = function () { maxId = mreq.result ? mreq.result.key : 0; };
          t.oncomplete = function () { resolve({ count: count, maxId: maxId }); };
          t.onerror = function () { reject(t.error); };
        });
      });
    },

    /* ---- url meta ---- */

    getAllMeta: function () {
      return run(['urlMeta'], 'readonly', function (t) {
        return reqValue(t.objectStore('urlMeta').getAll());
      });
    },

    setUrlField: function (url, field, value) {
      return run(['urlMeta'], 'readwrite', function (t) {
        var ms = t.objectStore('urlMeta');
        var g = ms.get(url);
        g.onsuccess = function () {
          var meta = g.result || emptyMeta(url);
          meta[field] = value;
          ms.put(meta);
        };
      });
    },

    setUrlLabels: function (url, labelIds) {
      return idb.setUrlField(url, 'labels', labelIds);
    },

    setUrlNotes: function (url, notes) {
      return idb.setUrlField(url, 'notes', notes);
    },

    setUrlPinned: function (url, pinned) {
      return idb.setUrlField(url, 'pinned', !!pinned);
    },

    /* ---- labels ---- */

    getAllLabels: function () {
      return run(['labels'], 'readonly', function (t) {
        return reqValue(t.objectStore('labels').getAll());
      });
    },

    addLabel: function (name, color) {
      name = String(name || '').trim();
      if (!name) { return Promise.reject(new Error('Label name required')); }
      return run(['labels'], 'readwrite', function (t) {
        var ls = t.objectStore('labels');
        var g = ls.index('name').get(name);
        g.onsuccess = function () {
          if (g.result) { return; } // already exists; keep it
          ls.add({ name: name, color: color || '#6c8cff' });
        };
      });
    },

    renameLabel: function (id, name, color) {
      return run(['labels'], 'readwrite', function (t) {
        var ls = t.objectStore('labels');
        var g = ls.get(id);
        g.onsuccess = function () {
          var lab = g.result;
          if (!lab) { return; }
          lab.name = String(name || '').trim() || lab.name;
          if (color) { lab.color = color; }
          ls.put(lab);
        };
      });
    },

    /** Delete a label and strip its id from every URL's label list. */
    deleteLabel: function (id) {
      return run(['labels', 'urlMeta'], 'readwrite', function (t) {
        var ls = t.objectStore('labels');
        var ms = t.objectStore('urlMeta');
        ls.delete(id);
        var req = ms.getAll();
        req.onsuccess = function () {
          (req.result || []).forEach(function (meta) {
            if (meta.labels && meta.labels.indexOf(id) !== -1) {
              meta.labels = meta.labels.filter(function (x) { return x !== id; });
              ms.put(meta);
            }
          });
        };
      });
    },

    /* ---- exception sites (never recorded) ---- */

    getExceptions: function () {
      return new Promise(function (resolve) {
        try {
          chrome.storage.local.get(['tmExceptions'], function (r) {
            resolve((r && r.tmExceptions) || []);
          });
        } catch (e) { resolve([]); }
      });
    },

    addException: function (entry) {
      entry = String(entry || '').trim();
      if (!entry) { return Promise.reject(new Error('Entry required')); }
      return idb.getExceptions().then(function (list) {
        var lower = entry.toLowerCase();
        var exists = list.some(function (x) { return String(x).toLowerCase() === lower; });
        if (exists) { return list; }
        list.push(entry);
        return storageSet({ tmExceptions: list }).then(function () { return list; });
      });
    },

    removeException: function (entry) {
      var lower = String(entry || '').trim().toLowerCase();
      return idb.getExceptions().then(function (list) {
        var next = list.filter(function (x) { return String(x).toLowerCase() !== lower; });
        return storageSet({ tmExceptions: next }).then(function () { return next; });
      });
    },

    /* ---- backup state (folder handle, last export, pending flag) ---- */

    getBackupState: function (k) {
      return run(['backupState'], 'readonly', function (t) {
        return reqValue(t.objectStore('backupState').get(k));
      });
    },

    setBackupState: function (k, v) {
      return run(['backupState'], 'readwrite', function (t) {
        t.objectStore('backupState').put({ k: k, v: v });
      });
    },

    /* ---- backup ---- */

    exportAll: function () {
      return Promise.all([idb.getAllVisits(), idb.getAllMeta(), idb.getAllLabels()]).then(function (r) {
        return {
          format: 'tab-memoiser-backup',
          version: 1,
          exportedAt: new Date().toISOString(),
          visits: r[0],
          urlMeta: r[1],
          labels: r[2]
        };
      });
    },

    /**
     * Import a backup. mode 'replace' wipes existing data first;
     * mode 'merge' keeps existing rows and adds anything new.
     */
    importAll: function (data, mode) {
      if (!data || !Array.isArray(data.visits)) { return Promise.reject(new Error('Not a Tab Memoiser backup')); }
      return run(['visits', 'urlMeta', 'labels'], 'readwrite', function (t) {
        var vs = t.objectStore('visits');
        var ms = t.objectStore('urlMeta');
        var ls = t.objectStore('labels');
        if (mode === 'replace') {
          vs.clear(); ms.clear(); ls.clear();
        }
        // Labels first (by name, so ids stay consistent within this import).
        var labelIdMap = new Map(); // old id -> new id
        var pendingLabels = Promise.resolve();
        (data.labels || []).forEach(function (lab) {
          pendingLabels = pendingLabels.then(function () {
            return new Promise(function (resolve) {
              var g = ls.index('name').get(lab.name);
              g.onsuccess = function () {
                if (g.result) {
                  labelIdMap.set(lab.id, g.result.id);
                  resolve();
                } else {
                  var a = ls.add({ name: lab.name, color: lab.color });
                  a.onsuccess = function () { labelIdMap.set(lab.id, a.result); resolve(); };
                  a.onerror = function () { resolve(); };
                }
              };
              g.onerror = function () { resolve(); };
            });
          });
        });
        // URL meta (remap label ids).
        (data.urlMeta || []).forEach(function (meta) {
          var m = {
            url: meta.url,
            labels: (meta.labels || []).map(function (id) { return labelIdMap.get(id); }).filter(function (x) { return x != null; }),
            notes: meta.notes || '',
            pinned: !!meta.pinned,
            title: meta.title || '',
            faviconUrl: meta.faviconUrl || ''
          };
          ms.put(m);
        });
        // Visits — one row per URL: when merging, skip any URL already in the
        // log (or already added earlier in this same import).
        var seenUrls = new Set();
        var visitsReq = vs.getAll();
        visitsReq.onsuccess = function () {
          if (mode === 'merge') {
            (visitsReq.result || []).forEach(function (v) { seenUrls.add(v.url); });
          }
          (data.visits || []).forEach(function (v) {
            if (seenUrls.has(v.url)) { return; }
            seenUrls.add(v.url);
            vs.add({ url: v.url, domain: v.domain, title: v.title || '', faviconUrl: v.faviconUrl || '', time: v.time, count: v.count || 1 });
          });
        };
        return pendingLabels;
      });
    },

    /** Wipe everything (used by the "clear all data" setting). */
    clearAll: function () {
      return run(['visits', 'urlMeta', 'labels'], 'readwrite', function (t) {
        t.objectStore('visits').clear();
        t.objectStore('urlMeta').clear();
        t.objectStore('labels').clear();
      });
    }
  };

  root.TM = root.TM || {};
  root.TM.idb = idb;
  if (typeof module !== 'undefined' && module.exports) { module.exports = idb; }
})(typeof self !== 'undefined' ? self : this);
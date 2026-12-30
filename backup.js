/* backup.js — automatic JSON backups for Tab Memoiser.
 * Exports the whole log into a user-chosen folder (e.g. Documents\Tab Memoiser),
 * merging with the previous export so only new or changed entries are added,
 * and drops a copy into the browser's Downloads folder.
 * Shared by the service worker (background.js) and the archive page. */
(function (root) {
  'use strict';

  var BACKUP_FILE = 'tab-memoiser.json';
  var DOWNLOADS_FILE = 'tab-memoiser-backup.json';
  var exporting = false;

  function idb() { return root.TM.idb; }

  function getDirHandle() {
    return idb().getBackupState('dir').then(function (rec) { return (rec && rec.v) || null; })
      .catch(function () { return null; });
  }

  /** Ask the user to pick (or create) the backup folder — archive page only. */
  function pickDir() {
    if (typeof root.showDirectoryPicker !== 'function') {
      return Promise.reject(new Error('Folder picker not available here — use the archive page'));
    }
    return root.showDirectoryPicker({ mode: 'readwrite', id: 'tabmemoiser' }).then(function (handle) {
      return Promise.resolve(handle.queryPermission({ mode: 'readwrite' })).catch(function () { return 'prompt'; }).then(function (perm) {
        if (perm === 'granted') { return persistDir(handle); }
        return Promise.resolve(handle.requestPermission({ mode: 'readwrite' })).then(function (p2) {
          if (p2 !== 'granted') { throw new Error('Write permission for the folder was denied'); }
          return persistDir(handle);
        });
      });
    });
  }

  function persistDir(handle) {
    return idb().setBackupState('dir', handle)
      .then(function () { return idb().setBackupState('dirName', handle.name); })
      .then(function () { return { ok: true, dir: handle.name }; });
  }

  function clearDir() {
    return idb().setBackupState('dir', null)
      .then(function () { return idb().setBackupState('dirName', null); });
  }

  function readPrevExport(handle) {
    if (!handle) { return Promise.resolve(null); }
    return Promise.resolve().then(function () {
      return handle.getFileHandle(BACKUP_FILE);
    }).then(function (fh) { return fh.getFile(); }).then(function (f) { return f.text(); })
      .then(function (txt) { try { return JSON.parse(txt); } catch (e) { return null; } })
      .catch(function () { return null; });
  }

  function queryDirPermission(handle) {
    return Promise.resolve().then(function () {
      return handle.queryPermission({ mode: 'readwrite' });
    }).catch(function () { return 'denied'; });
  }

  /** Copy into the browser's Downloads folder (chrome.downloads, data URL). */
  function downloadBackup(json) {
    return new Promise(function (resolve) {
      try {
        var url = 'data:application/json;charset=utf-8,' + encodeURIComponent(json);
        chrome.downloads.download({
          url: url,
          filename: DOWNLOADS_FILE,
          conflictAction: 'overwrite',
          saveAs: false
        }, function () { void chrome.runtime.lastError; resolve(); });
      } catch (e) { resolve(); }
    });
  }

  /**
   * Full backup run:
   *  1. merge current data into the previous export (timestamp-incremental:
   *     only rows newer than the file's newest visit can be new or changed),
   *  2. write the merged file into the chosen folder (if one is set),
   *  3. drop a copy into Downloads,
   *  4. remember when the last export happened.
   * Resolves { ok, added, updated, visits, skipped?, downloads? } —
   * skipped:'unchanged' means the folder file was already up to date.
   */
  function exportNow() {
    if (exporting) { return Promise.resolve({ ok: true, skipped: 'busy' }); }
    exporting = true;
    function settle(p) {
      return p.then(function (r) { exporting = false; return r; },
                    function (e) { exporting = false; throw e; });
    }

    return settle(getDirHandle().then(function (handle) {
      var checks = [
        idb().getAllVisits(),
        idb().getAllMeta(),
        idb().getAllLabels(),
        handle ? queryDirPermission(handle) : Promise.resolve('none')
      ];
      return Promise.all(checks).then(function (r) {
        var dbVisits = r[0], dbMeta = r[1], dbLabels = r[2], perm = r[3];
        if (handle && perm !== 'granted') {
          // Folder access must be re-granted (e.g. after a browser restart):
          // flag it so the archive page can retry from a user gesture.
          return idb().setBackupState('pendingExport', true).then(function () {
            var err = new Error('Backup folder access needs to be re-granted');
            err.code = 'permission';
            throw err;
          });
        }
        return readPrevExport(handle).then(function (prev) {
          var maxPrev = 0;
          ((prev && prev.visits) || []).forEach(function (v) { if ((v.time || 0) > maxPrev) { maxPrev = v.time || 0; } });
          var rowsToApply = prev ? dbVisits.filter(function (v) { return (v.time || 0) > maxPrev; }) : dbVisits;
          var merged = root.TMCore.mergeBackupData(prev, rowsToApply, dbMeta, dbLabels);
          if (prev && !merged.changed) { return { ok: true, skipped: 'unchanged', visits: merged.data.visits.length }; }
          var json = JSON.stringify(merged.data, null, 2);
          var chain = Promise.resolve();
          if (handle) {
            chain = chain.then(function () {
              return handle.getFileHandle(BACKUP_FILE, { create: true });
            }).then(function (fh) { return fh.createWritable(); }).then(function (w) {
              return Promise.resolve(w.write(json)).then(function () { return w.close(); });
            });
          }
          return chain.then(function () { return downloadBackup(json); }).then(function () {
            return idb().setBackupState('lastExport', { at: Date.now(), visits: merged.data.visits.length, dir: handle ? handle.name : null });
          }).then(function () { return idb().setBackupState('pendingExport', false); }).then(function () {
            return { ok: true, added: merged.added, updated: merged.updated, visits: merged.data.visits.length, downloads: true };
          });
        });
      });
    }));
  }

  /** Browser-start hook (service worker): only runs when a folder is set. */
  function autoExport() {
    return getDirHandle().then(function (handle) {
      if (!handle) { return { skipped: 'no-folder' }; }
      return exportNow().catch(function (e) {
        if (e && e.code === 'permission') { return { skipped: 'permission' }; }
        return idb().setBackupState('pendingExport', true).catch(function () {}).then(function () {
          try { console.warn('[TabMemoiser] auto backup failed', e); } catch (_) { /* noop */ }
          return { skipped: 'error' };
        });
      });
    });
  }

  /** Archive-page hook: retry an export the service worker could not finish. */
  function maybePendingExport() {
    return idb().getBackupState('pendingExport').then(function (rec) {
      if (!rec || !rec.v) { return null; }
      return exportNow().catch(function () { return { skipped: 'permission' }; });
    }).catch(function () { return null; });
  }

  root.TM = root.TM || {};
  root.TM.backup = {
    BACKUP_FILE: BACKUP_FILE,
    DOWNLOADS_FILE: DOWNLOADS_FILE,
    getDirHandle: getDirHandle,
    pickDir: pickDir,
    clearDir: clearDir,
    exportNow: exportNow,
    autoExport: autoExport,
    maybePendingExport: maybePendingExport
  };
})(typeof self !== 'undefined' ? self : this);
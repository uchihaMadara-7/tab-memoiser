/* background.js — MV3 service worker.
 * Listens to tab lifecycle events and appends each navigation to the visit log.
 * Incognito tabs are never seen here unless the user explicitly allows the
 * extension in incognito, so private browsing stays private by default. */
importScripts('core.js', 'idb.js', 'backup.js');

/* tabId -> { url } of the last URL we recorded for that tab, so we only add a
 * new log row when the address actually changes (not on every status tick). */
var tabState = new Map();

/* Tell open extension pages (the archive) that the visit log changed,
 * so they can refresh live instead of waiting for a manual reload. */
function notifyDataChanged() {
  try {
    chrome.runtime.sendMessage({ type: 'tm-data-changed' }, function () {
      void chrome.runtime.lastError; // "no receiving end" is fine
    });
  } catch (e) { /* ignore */ }
}

function recordTab(tab) {
  if (!tab || !TMCore.isRecordableUrl(tab.url)) { return; }
  TM.idb.recordVisit({
    url: tab.url,
    domain: TMCore.getDomain(tab.url),
    title: tab.title || '',
    faviconUrl: tab.favIconUrl || '',
    time: Date.now()
  }).then(function (res) {
    if (res && res.skipped === 'exception') { return; } // never record exception sites
    notifyDataChanged();
  })
    .catch(function (e) { console.warn('[TabMemoiser] recordVisit failed', e); });
}

chrome.tabs.onCreated.addListener(function (tab) {
  if (tab.id == null) { return; }
  if (TMCore.isRecordableUrl(tab.url)) {
    tabState.set(tab.id, { url: tab.url });
    recordTab(tab);
  }
});

chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
  if (tab.id == null) { return; }
  var prev = tabState.get(tabId);

  // A navigation happened: log a new visit only if the address changed.
  if (changeInfo.url) {
    if (TMCore.isRecordableUrl(tab.url)) {
      if (!prev || prev.url !== tab.url) {
        tabState.set(tabId, { url: tab.url });
        recordTab(tab);
      }
    }
    return;
  }

  // Title / favicon arrived or changed: refresh the existing record, no new row.
  if ((changeInfo.title !== undefined || changeInfo.favIconUrl !== undefined) && TMCore.isRecordableUrl(tab.url)) {
    if (!prev) { tabState.set(tabId, { url: tab.url }); }
    TM.idb.updateVisitTitle(tab.url, tab.title || '', tab.favIconUrl || '')
      .then(notifyDataChanged)
      .catch(function (e) { console.warn('[TabMemoiser] updateVisitTitle failed', e); });
  }
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  tabState.delete(tabId);
});

/* ---- retention / auto-cleanup ---- */

function applyRetention() {
  try {
    chrome.storage.local.get(['retentionDays']).then(function (settings) {
      var days = settings && settings.retentionDays;
      if (days && days > 0) {
        var cutoff = Date.now() - days * 86400000;
        TM.idb.deleteOlderThan(cutoff).then(function (removed) {
          if (removed > 0) { console.log('[TabMemoiser] retention removed', removed, 'old visits'); }
        }).catch(function () {});
      }
    }).catch(function () {});
  } catch (e) { /* ignore */ }
}

/* Databases written by older versions can hold several rows for the same URL.
 * Collapse them so the log keeps exactly one row per URL. recordVisit() itself
 * already refuses to add duplicates; this cleans up whatever is already there. */
function dedupeByUrl() {
  TM.idb.dedupeVisits().then(function (removed) {
    if (removed > 0) {
      console.log('[TabMemoiser] collapsed', removed, 'duplicate rows for the same URL');
      notifyDataChanged();
    }
  }).catch(function () {});
}

/* Automatic backup on browser start: merges the log into the chosen folder's
 * JSON file (only new/changed entries) and drops a copy into Downloads.
 * Does nothing until the user picks a folder on the archive page. */
function autoBackup() {
  TM.backup.autoExport().then(function (r) {
    if (r && r.skipped) {
      if (r.skipped === 'permission') {
        console.log('[TabMemoiser] backup skipped: folder permission needs re-granting');
      }
      return;
    }
    if (r && r.ok) {
      console.log('[TabMemoiser] auto backup done:', r.added, 'new,', r.updated, 'updated');
    }
  }).catch(function () { /* backup is best-effort */ });
}

function onStartup() { applyRetention(); dedupeByUrl(); autoBackup(); }
chrome.runtime.onStartup.addListener(onStartup);
chrome.runtime.onInstalled.addListener(function () { applyRetention(); dedupeByUrl(); });
// Best-effort on every service-worker cold start too.
applyRetention();
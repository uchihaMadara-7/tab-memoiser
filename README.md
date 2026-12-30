# Tab Memoiser

A privacy-first browser extension (Manifest V3) that quietly remembers every tab you visit — a searchable, labelled, self-backing-up archive of your browsing history that lives **entirely on your machine**.

No cloud. No analytics. No tracking. Your data never leaves your computer unless *you* export it.

## Features

### 📝 Automatic visit logging
- Every tab you open is recorded with its title, favicon, domain, and timestamp.
- **URL-level deduplication**: the same exact URL is stored once. Revisiting bumps a **visit counter** (shown as a `×N` badge) and moves the row to the latest date, so your timeline always reflects when you last saw a page.
- Close-group and duplicate-tab events are filtered out so the archive stays clean.

### 🔍 Archive & search
- Grouped by site, searchable by URL / title / domain / note / label.
- Date filters: Today, Last 7 days, Last 30 days, or All time.
- Rows **pin** to the top when you interact with them and auto-refresh live — no page reload needed.

### 🏷️ Labels, notes & pins
- Add custom labels (chips) to any visit — `reading`, `work`, `reference`, or anything you invent.
- Attach a private note to a visit; notes are searchable.
- Pin important visits so they stay at the top of the list.

### 🗑️ Careful deletion
- Delete a single visit, every visit of a URL, or a whole site group.
- Every delete asks for confirmation — no accidental data loss.

### 🌙 Dark / light theme
- The archive page has a **theme toggle** (☀️ / 🌙 button in the top bar).
- On first visit it follows your system preference (`prefers-color-scheme`); your manual choice is remembered and kept in sync across open archive tabs.
- Accent colors — including the 14-day sparkline — adapt to the active theme.

### 💾 Automatic backup (yours, not ours)
- Pick a folder once (e.g. `Documents\Tab Memoiser`) and the extension exports a merged `tab-memoiser.json` there **on every browser start**.
- Exports are **incremental**: existing backups are read back and merged by URL (newest visit wins, counts preserved), and the file is only rewritten when something actually changed.
- A second copy `tab-memoiser-backup.json` is dropped into your **Downloads** folder after each export.
- The chosen folder, last-export time, and any failed export are tracked, and failed exports are retried automatically the next time you open the archive.
- Full **export / import** (merge) also available manually from the Data tab — import de-duplicates per URL, so merging backups is safe.

### 🚫 Exception sites
- Add domains (or URL/path prefixes) to an exception list and those pages are **never recorded at all** — blocked at the write chokepoint, so nothing is cached, not even temporarily.
- A bare domain also covers its subdomains; entries with `/` or `://` match as case-insensitive URL prefixes.
- Manage the list from the Data tab; removing an entry resumes recording immediately.

## Installation

The extension is not published in a store — you load it unpacked:

1. **Download** this repository (Code → Download ZIP) or `git clone` it.
2. Open your browser's extensions page:
   - Brave: `brave://extensions`
   - Chrome: `chrome://extensions`
3. Enable **Developer mode** (toggle, usually top-right).
4. Click **Load unpacked** and select the folder containing `manifest.json`.
5. Pin the icon to your toolbar. Done — browsing is recorded from then on.

> **Updating?** After pulling new changes, hit the ↻ reload button on the extension's card in `brave://extensions`.

## Usage

| Where | What |
|---|---|
| **Popup** (toolbar icon) | Quick stats, recent visits, jump to the archive |
| **Archive** (full page) | Search, filter by date, group by site, label/note/pin, delete, dark/light toggle |
| **Archive → Data tab** | Choose backup folder, export now, import/merge, clear all, manage exception sites |

### Data location
Visits, labels, notes, and pins are stored in a local **IndexedDB** database (`tabMemoiserDB`) inside your browser profile — per browser, per profile. Nothing is synced or sent anywhere. The JSON backup in your chosen folder is the portable copy; use **Import** to restore it into a fresh profile or browser.

## Development

Plain JavaScript, no build step, no dependencies:

```
manifest.json   MV3 manifest (permissions: tabs, storage, unlimitedStorage, downloads)
background.js   Service worker — tab listeners, retention, dedupe migration, startup auto-backup
core.js         Pure logic: dedupe keys, exception matching, backup merge, export shaping (unit-tested)
idb.js          IndexedDB layer: visits/urlMeta/labels/backupState stores, recordVisit chokepoint
backup.js       Backup orchestration: folder handle, permission checks, incremental merge, Downloads copy
popup.*         Toolbar popup UI
archive.*       Full archive page UI (search, labels, notes, pins, Data tab)
theme.js        Early dark/light theme application for the archive (avoids a flash of the wrong theme)
icons/          16/48/128 px icons
```

### Testing
- **Unit tests** (`core.js` logic): run `node test/core.test.js` from the repo root — 40 checks, no dependencies.
- **Smoke test**: a Puppeteer-driven suite launches real Brave with the extension loaded against a local fixture server and asserts end-to-end behaviour (recording, dedupe, counts, exceptions, backup export, theme toggle). 35 checks, zero console errors required.

## FAQ

**Does this replace my browser history?**
No — it complements it. Tab Memoiser keeps its own archive with labels, notes, and counts that browser history doesn't have, and it survives clearing browser history (unless you clear it too).

**What happens when I uninstall the extension?**
Browsers delete an extension's IndexedDB on uninstall, and MV3 offers no uninstall hook — so proactive backup is the only reliable strategy. That's why the auto-export exists: if you've chosen a backup folder, your data is already safely on disk.

**Can I use it in multiple browsers/profiles?**
Yes — each profile keeps its own database. Merge them by exporting JSON from one and importing it into the other (import merges and de-duplicates by URL).

## License

Released under the **MIT License** — see [LICENSE](LICENSE).
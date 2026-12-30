// Node tests for tab-memoiser core.js (no framework, plain asserts)
// Run from the repo root: node test/core.test.js
const path = require("path");
const TM = require(path.join(__dirname, "..", "core.js"));

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; }
  catch (e) { failed++; console.error("FAIL:", name, "-", e.message); }
}
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b))
    throw new Error((msg ? msg + ": " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
}

// ---- isRecordableUrl ----
t("http urls recordable", () => eq(TM.isRecordableUrl("http://example.com"), true));
t("https urls recordable", () => eq(TM.isRecordableUrl("https://example.com/a?b=1#c"), true));
t("chrome:// skipped", () => eq(TM.isRecordableUrl("chrome://settings"), false));
t("chrome-extension skipped", () => eq(TM.isRecordableUrl("chrome-extension://abc/x.html"), false));
t("moz-extension skipped", () => eq(TM.isRecordableUrl("moz-extension://x/y"), false));
t("edge skipped", () => eq(TM.isRecordableUrl("edge://newtab"), false));
t("about skipped", () => eq(TM.isRecordableUrl("about:blank"), false));
t("view-source skipped", () => eq(TM.isRecordableUrl("view-source:https://x.com"), false));
t("devtools skipped", () => eq(TM.isRecordableUrl("devtools://devtools/x"), false));
t("file skipped", () => eq(TM.isRecordableUrl("file:///C:/x.html"), false));
t("data skipped", () => eq(TM.isRecordableUrl("data:text/html,hi"), false));
t("javascript skipped", () => eq(TM.isRecordableUrl("javascript:void(0)"), false));
t("blob skipped", () => eq(TM.isRecordableUrl("blob:https://x.com/abc"), false));
t("empty/null safe", () => { TM.isRecordableUrl(""); TM.isRecordableUrl(null); TM.isRecordableUrl(undefined); });

// ---- getDomain ----
t("domain simple", () => eq(TM.getDomain("https://example.com/a"), "example.com"));
t("domain strips www", () => eq(TM.getDomain("https://www.example.com/a"), "example.com"));
t("domain subdomain kept", () => eq(TM.getDomain("https://docs.example.com/a"), "docs.example.com"));
t("domain lowercase", () => eq(TM.getDomain("https://WWW.Example.COM/A"), "example.com"));
t("domain ignores port (site grouping)", () => eq(TM.getDomain("http://localhost:8080/x"), "localhost"));
t("domain with query", () => eq(TM.getDomain("https://google.com/search?q=x"), "google.com"));
t("domain invalid safe", () => { TM.getDomain(""); TM.getDomain(null); TM.getDomain("not a url"); });

// ---- day helpers (if present) ----
if (typeof TM.dayKey === "function") {
  t("dayKey stable per day", () => {
    const a = TM.dayKey(new Date(2026, 11, 30, 9, 0).getTime());
    const b = TM.dayKey(new Date(2026, 11, 30, 23, 59).getTime());
    eq(a, b);
  });
  t("dayKey differs across days", () => {
    const a = TM.dayKey(new Date(2026, 11, 30, 9, 0).getTime());
    const b = TM.dayKey(new Date(2026, 11, 29, 9, 0).getTime());
    if (a === b) throw new Error("expected different day keys");
  });
}
if (typeof TM.groupByDay === "function") {
  t("groupByDay buckets correctly", () => {
    const d1 = new Date(2026, 11, 30, 10).getTime();
    const d2 = new Date(2026, 11, 30, 11).getTime();
    const d3 = new Date(2026, 11, 29, 10).getTime();
    const g = TM.groupByDay([{ time: d1 }, { time: d2 }, { time: d3 }]);
    eq(Object.keys(g).length, 2);
  });
}

if (typeof TM.groupBySite === "function") {
  t("groupBySite sums per-row visit counts", () => {
    const g = TM.groupBySite([
      { url: "https://a.com/x", domain: "a.com", time: 100, count: 3 },
      { url: "https://a.com/y", domain: "a.com", time: 200 }
    ]);
    eq(g[0].urlList.find(u => u.url === "https://a.com/x").visits, 3);
    eq(g[0].urlList.find(u => u.url === "https://a.com/y").visits, 1);
  });
}
if (typeof TM.visitsPerDay === "function") {
  t("visitsPerDay sums per-row counts", () => {
    const pts = TM.visitsPerDay([{ time: Date.now(), count: 2 }, { time: Date.now() }], 1);
    eq(pts[0].count, 3);
  });
}

// ---- isExcepted ----
if (typeof TM.isExcepted === "function") {
  const EX = ["private.example.com", "bank.com", "example.com/secret"];
  t("exception: bare domain matches", () => eq(TM.isExcepted("https://bank.com/x", "bank.com", EX), true));
  t("exception: subdomain of bare domain matches", () => eq(TM.isExcepted("https://a.private.example.com/", "a.private.example.com", ["private.example.com"]), true));
  t("exception: unrelated domain does not match", () => eq(TM.isExcepted("https://example.org/", "example.org", EX), false));
  t("exception: path prefix matches", () => eq(TM.isExcepted("https://example.com/secret/page", "example.com", EX), true));
  t("exception: path prefix is not a suffix match", () => eq(TM.isExcepted("https://other.com/example.com/secret", "other.com", EX), false));
  t("exception: protocol-insensitive entry", () => eq(TM.isExcepted("http://example.com/secret", "example.com", ["https://example.com/secret"]), true));
  t("exception: empty list never matches", () => eq(TM.isExcepted("https://x.com/", "x.com", []), false));
  t("exception: null list safe", () => eq(TM.isExcepted("https://x.com/", "x.com", null), false));
}

// ---- mergeBackupData ----
if (typeof TM.mergeBackupData === "function") {
  t("merge: first export marks changed and keeps all rows", () => {
    const m = TM.mergeBackupData(null, [{ url: "https://a.com/", domain: "a.com", time: 100, count: 1 }], [], []);
    eq(m.changed, true);
    eq(m.added, 1);
    eq(m.data.visits.length, 1);
    eq(m.data.format, "tab-memoiser-backup");
  });
  t("merge: identical re-export reports unchanged", () => {
    const prev = { visits: [{ url: "https://a.com/", domain: "a.com", time: 100, count: 2 }], urlMeta: [], labels: [] };
    const m = TM.mergeBackupData(prev, [{ url: "https://a.com/", domain: "a.com", time: 100, count: 2 }], [], []);
    eq(m.changed, false);
    eq(m.added, 0);
    eq(m.updated, 0);
  });
  t("merge: newer row counts as updated, keeps single row per url", () => {
    const prev = { visits: [{ url: "https://a.com/", domain: "a.com", time: 100, count: 1 }], urlMeta: [], labels: [] };
    const m = TM.mergeBackupData(prev, [{ url: "https://a.com/", domain: "a.com", time: 200, count: 3 }], [], []);
    eq(m.changed, true);
    eq(m.updated, 1);
    eq(m.added, 0);
    eq(m.data.visits.length, 1);
    eq(m.data.visits[0].count, 3);
  });
  t("merge: unknown url counts as added", () => {
    const prev = { visits: [{ url: "https://a.com/", domain: "a.com", time: 100 }], urlMeta: [], labels: [] };
    const m = TM.mergeBackupData(prev, [{ url: "https://b.com/", domain: "b.com", time: 150 }], [], []);
    eq(m.added, 1);
    eq(m.data.visits.length, 2);
    eq(m.data.visits[0].url, "https://b.com/"); // sorted newest first
  });
  t("merge: meta change flags changed", () => {
    const prev = { visits: [], urlMeta: [{ url: "https://a.com/", notes: "old", pinned: false, labels: [] }], labels: [] };
    const m = TM.mergeBackupData(prev, [], [{ url: "https://a.com/", notes: "new", pinned: false, labels: [] }], []);
    eq(m.changed, true);
    eq(m.data.urlMeta[0].notes, "new");
  });
  t("merge: prev-only entries are kept", () => {
    const prev = { visits: [{ url: "https://old.com/", domain: "old.com", time: 50 }], urlMeta: [], labels: [{ id: 7, name: "keep", color: "#fff" }] };
    const m = TM.mergeBackupData(prev, [], [], []);
    eq(m.data.visits.length, 1);
    eq(m.data.labels.length, 1);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
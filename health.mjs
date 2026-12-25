// Checks the logs themselves, after every stock reading, and writes what's wrong to health.json (small; the hub reads it and
// shows one banner). Made after Dec 17-24, when the stock log dropped 9 of 10 readings for a week before anyone noticed.
//   stock: how much of the last day has no readings; a country that stopped updating; a feed that stopped answering;
//          runs that didn't happen or didn't save; the daily archive; how far off restock predictions were yesterday
//   war:   stopped, can't read, or too few checks during a war
// A problem must show in 3 runs in a row (about 30 minutes) before it's listed, so a single hiccup stays quiet.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { return d; } };
const nowS = Math.round(Number(process.env.NOW) || Date.now() / 1000), nowM = nowS / 60, DAY = 1440;
const h = read("history.json", { up: {}, s: {} }), w = read("war.json", null), old = read("health.json", { v: 1 });
const NAME = { mex: "Mexico", cay: "Cayman", can: "Canada", haw: "Hawaii", uni: "UK", arg: "Argentina", swi: "Switzerland", jap: "Japan", chi: "China", uae: "UAE", sou: "South Africa" };
const med = a => { if (!a.length) return null; a = a.slice().sort((x, y) => x - y); return a[a.length >> 1]; };
const hm = min => min >= 120 ? `${Math.round(min / 60)} h` : `${Math.round(min)} min`;
const found = {}; // id -> text

// ---------- stock ----------
const upM = Object.values(h.up || {}), newest = upM.length ? Math.max(...upM) : 0;
// Items still sold (in their country's newest readings); Torn moves items between countries, those just stop.
const live = Object.entries(h.s || {}).filter(([k, a]) => a.length >= 4 && (h.up[k.split(":")[0]] || 0) - a[a.length - 2] < 90);
let miss = 0, tot = 0;
for (const [, a] of live) {
  const lo = Math.max(nowM - DAY, a[0]), end = a[a.length - 2]; if (end <= lo) continue;
  tot += end - lo;
  for (let i = 2; i < a.length; i += 2) if (a[i] > lo && a[i] - a[i - 2] > 75) miss += a[i] - Math.max(lo, a[i - 2]); // even flat stock gets a point hourly
}
const missing = tot ? miss / tot : 0;
if (tot && missing > 0.1) found.gaps = `Stock log: ${Math.round(missing * 100)}% of the last day has no readings`;
const quiet = Object.entries(h.up || {}).filter(([, t]) => newest - t > 180).map(([c, t]) => `${NAME[c] || c} (${hm(newest - t)})`);
if (!live.length) found.stale = "Stock log: it's empty or can't be read";
else if (nowM - newest > 180) found.stale = `Stock log: both stock feeds have had nothing new for ${hm(nowM - newest)}`;
else if (quiet.length) found.quiet = `Stock log: no new stock for ${quiet.join(", ")}`;
const FEED = { yata: "YATA", prom: "Prombot" };
for (const [k, t] of Object.entries(h.fd || {})) if (nowS - t > 12 * 3600) {
  const gone = Object.values(h.s || {}).filter(a => a.length && Math.abs(a[a.length - 2] - t / 60) < 90 && nowM - a[a.length - 2] > 600).length;
  found["feed-" + k] = `The ${FEED[k] || k} stock feed has been down for ${hm((nowS - t) / 60)}${gone ? `; ${gone} items only it lists are missing` : ""}. The other feed carries on`;
}
// Runs that saved. A run that failed to save isn't in the list, so this counts those too.
const runs = (old.runs || []).filter(t => nowS - t < 86400 && t < nowS - 60).concat(nowS), since = old.since || nowS;
if (nowS - since > 86400 && runs.length < 110) found.runs = `Stock log: only ${runs.length} of about 144 runs saved in the last day`;
// The archive: yesterday's summary is written 12 hours after the day ends.
const ds = d => new Date(d * 86400e3).toISOString().slice(0, 10), due = ds(Math.floor((nowM - 15 * 60) / DAY) - 1);
if (existsSync("archive")) { const m = read(`archive/${due.slice(0, 7)}.json`, null); if (!m || !m.days || !m.days[due]) found.archive = `Stock log: the daily summary of ${due} is missing`; }

// Once a day: how far off "sold out + its usual wait" was for yesterday's restocks, against the days before.
const today = ds(Math.floor(nowM / DAY)); let pred = old.pred || [];
if (!pred.length || pred[pred.length - 1][0] !== today) {
  const lo = Math.floor(nowM / DAY) * DAY - DAY, hi = lo + DAY, errs = []; let seen = 0;
  for (const [, a] of live) {
    const W = []; let z = null, cap = 0;
    for (let i = 1; i < a.length; i += 2) cap = Math.max(cap, a[i]);
    for (let i = 2; i < a.length && a[i] < hi; i += 2) {
      const gap = a[i] - a[i - 2], q0 = a[i - 1], q1 = a[i + 1], mid = (a[i] + a[i - 2]) / 2;
      if (gap > 75) { z = null; continue; }
      if (q0 > 0 && q1 === 0) z = mid;
      else if (q0 === 0 && q1 >= Math.max(1, Math.min(25, cap * 0.4))) { if (z != null) { if (mid >= lo) { seen++; if (W.length >= 4) errs.push(Math.abs(mid - z - med(W))); } W.push(mid - z); } z = null; }
    }
  }
  pred = pred.concat([[today, errs.length ? Math.round(med(errs)) : null, seen]]).slice(-15);
}
{ const L = pred[pred.length - 1], bef = pred.slice(0, -1).slice(-7).filter(x => x[2]);
  if (bef.length >= 3) { const n0 = med(bef.map(x => x[2])), e0 = med(bef.map(x => x[1] || 0));
    if (L[2] < n0 * 0.5) found.seen = `Stock log: only ${L[2]} restocks seen yesterday, usually about ${n0}`;
    else if (L[1] != null && L[1] > Math.max(20, e0 * 2)) found.pred = `Restock times were off by ${L[1]} min yesterday, usually about ${e0}`; } }

// ---------- war ----------
let warSeen = (old.warSeen || []).filter(x => nowS - x[0] < 6 * 3600);
if (w) {
  if (nowS - (w.ts || 0) > 2 * 3600) found.war = `War log: nothing saved for ${hm((nowS - (w.ts || 0)) / 60)}`;
  else if (w.badKey) found.war = "War log: Torn rejected its key. Make a new Public Only key and update the TORN_PUBLIC_KEY secret";
  else if (w.err) found.warerr = `War log: ${String(w.err).slice(0, 90)}`;
  const on = w.war && w.war.start && w.war.start < nowS - 3600 && !(w.war.end && w.war.end < nowS) && w.act;
  if (on) { warSeen = warSeen.filter(x => x[1] === w.war.id).concat([[nowS, w.war.id, w.act.polls]]);
    const a = warSeen[0], b = warSeen[warSeen.length - 1], hrs = (b[0] - a[0]) / 3600, n = b[2] - a[2]; // about 30 checks an hour
    if (hrs >= 2 && n < hrs * 12) found.warfew = `War log: only ${Math.max(0, n)} checks in the last ${Math.round(hrs)} h of war, should be about ${Math.round(hrs * 30)}`; }
  else warSeen = [];
}

// ---------- 3 runs in a row, and since when ----------
// One that went away less than a day ago keeps its start time, so a banner you closed doesn't come back for it.
const was = old.seen || {}, seen = {};
for (const [id, x] of Object.entries(was)) if (!found[id] && nowS - x.last < 86400) seen[id] = Object.assign({}, x, { n: 0 });
for (const [id, txt] of Object.entries(found)) seen[id] = { n: ((was[id] || {}).n || 0) + 1, since: (was[id] || {}).since || nowS, last: nowS, txt };
const issues = Object.entries(seen).filter(([, x]) => x.n >= 3).map(([id, x]) => ({ id, since: x.since, txt: x.txt }));
writeFileSync("health.json", JSON.stringify({ v: 1, ts: nowS, issues, missing: Math.round(missing * 1000) / 10, items: live.length, saved: runs.length, seen, pred, warSeen, since, runs }));
console.log(`health: ${issues.length ? issues.map(i => i.txt).join(" | ") : "ok"}${Object.values(seen).some(x => x.n && x.n < 3) ? " (watching " + Object.keys(seen).filter(k => seen[k].n && seen[k].n < 3).join(", ") + ")" : ""}; ${(missing * 100).toFixed(1)}% of the last day missing`);

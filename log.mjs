// Torn abroad stock logger. Runs on GitHub Actions every 10 minutes: reads the public YATA and Prombot
// stock feeds and keeps a 10-day history of each item's stock. No Torn API key is used.
// With STOCK_EVERY=120 and STOCK_FOR=480 (set by the workflow) it reads the feeds every 2 minutes for 8 minutes, 5 reads a run:
// Xanax in Japan sells out within minutes, and with reads every 5 minutes (Dec 20-27) most restocks were seen only once or
// not at all. The feeds themselves update about every minute. (STOCK_AGAIN=300 alone: one more read 5 minutes later.)
// Files: history.json (10 days) and recent.json (last 36 hours, small, what the planner downloads often), plus
// archive/YYYY-MM.json: one summary per UTC day, kept for good (see the end of this file).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const FEEDS = { yata: "https://yata.yt/api/v1/travel/export/", prom: "https://api.prombot.co.uk/api/travel" };
const COUNTRIES = ["mex", "cay", "can", "haw", "uni", "arg", "swi", "jap", "chi", "uae", "sou"];
const KEEP_MIN = 10 * 24 * 60, RECENT_MIN = 36 * 60;
// A restock, not a reading that wobbles up a little: a rise of 40% of the most this item has been stocked (cap; at least 2,
// at most 25), or 25% of what was there. Weapons and armor restock 25 or fewer at a time.
const rise = (a, b, cap) => b - a >= Math.max(cap > 0 ? Math.min(25, Math.max(2, cap * 0.4)) : 25, a * 0.25);
const capOf = a => { let m = 0; for (let i = 1; i < a.length; i += 2) if (a[i] > m) m = a[i]; return m; };
const secs = v => { let n = typeof v === "string" && !/^\d+(\.\d+)?$/.test(v.trim()) ? Date.parse(v) / 1000 : Number(v); if (n > 1e11) n /= 1000; return isFinite(n) && n > 0 ? n : 0; };

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": "torn-stock-log (GitHub Actions, every 2 min)" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(url + " " + r.status);
  return r.json();
}

const h = existsSync("history.json") ? JSON.parse(readFileSync("history.json", "utf8")) : { v: 1, up: {}, s: {} };
const started = Date.now();
async function readFeeds() {
  const got = {};
  for (const [k, url] of Object.entries(FEEDS)) { try { got[k] = await get(url); } catch (e) { console.log("feed failed:", e.message); } }
  return got;
}
let changed = 0;
take(await readFeeds());
// Read again every EVERY seconds until FOR seconds after the start, then save once. The last read starts at least a minute
// before the next run is due (cron-job.org starts one every 10 minutes, on the 10s), so a run that started late can't hold
// up the next one.
const EVERY = Number(process.env.STOCK_EVERY) || Number(process.env.STOCK_AGAIN) || 0, FOR = Number(process.env.STOCK_FOR) || EVERY;
if (EVERY > 0) {
  const due = Math.ceil((started + 120e3) / 600e3) * 600e3, stopBy = Math.min(started + FOR * 1000, due - 60e3);
  for (let k = 1; started + k * EVERY * 1000 <= stopBy; k++) {
    const wait = started + k * EVERY * 1000 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    take(await readFeeds());
  }
}

function take(got) {
  const nowS = Date.now() / 1000;
  // When each feed last had something new (for health.mjs): the newest country time in it, or, not seen yet, from now on.
  h.fd = h.fd || {};
  for (const k of Object.keys(FEEDS)) {
    const up = Object.values((got[k] && got[k].stocks) || {}).map(c => secs(c && c.update)).filter(t => t && t < nowS + 600);
    h.fd[k] = Math.round(up.length ? Math.max(h.fd[k] || 0, ...up) : h.fd[k] || nowS);
  }
  for (const code of COUNTRIES) {
    // Newest feed for this country, with items it left out filled in from the other feed (at that feed's own time, so a feed
    // that froze can't keep adding "still the same" readings).
    let best = null; const all = [];
    for (const d of Object.values(got)) {
      const c = d && d.stocks && d.stocks[code];
      if (!c || !Array.isArray(c.stocks)) continue;
      const update = secs(c.update);
      if (!update || update > nowS + 600) continue;
      const list = c.stocks.map(it => ({ id: Number(it.id), q: Math.max(0, Math.round(Number(it.quantity) || 0)), t: Math.round(update / 60) })).filter(it => it.id > 0);
      all.push({ update, list });
      if (!best || update > best.update) best = { update, list };
    }
    if (!best) continue;
    all.forEach(o => { if (o !== best && o.update > nowS - 24 * 3600) o.list.forEach(it => { if (!best.list.some(b => b.id === it.id)) best.list.push(it); }); });
    const t0 = Math.round(best.update / 60); // epoch minutes
    if (h.up[code] != null && t0 <= h.up[code]) continue;
    h.up[code] = t0; changed++;
    for (const it of best.list) {
      const k = code + ":" + it.id, q = it.q, t = it.t, a = h.s[k] || (h.s[k] = []), n = a.length;
      if (!n) { a.push(t, q); continue; }
      if (it.t <= a[n - 2]) continue;
      const lt = a[n - 2], lq = a[n - 1], pq = n >= 4 ? a[n - 3] : null, cap = Math.max(q, capOf(a));
      const lastSig = pq == null || (lq === 0) !== (pq === 0) || rise(pq, lq, cap);
      if (n >= 4 && lq === q && pq === q && t - a[n - 4] < 60) a[n - 2] = t;           // extend a flat run (a point at least hourly)
      // Too soon: replace the last point, so points stay about 10 minutes apart. Measured from the point before it: with a
      // reading every 5 minutes, measuring from the last point replaced it every time and nothing in between was kept (Dec 17-24).
      else if (t - a[n - 4] <= 12 && t - lt < 10 && (q === 0) === (lq === 0) && !rise(lq, q, cap) && !lastSig) { a[n - 2] = t; a[n - 1] = q; }
      else a.push(t, q);
    }
  }
}

const nowS = Date.now() / 1000, nowM = Math.round(nowS / 60);
const cut = (src, keep) => {
  const s = {};
  for (const [k, a] of Object.entries(src)) {
    let i = 0; while (i + 2 < a.length && a[i + 2] < nowM - keep) i += 2;
    const b = a.slice(i); if (b.length && b[b.length - 2] >= nowM - keep) s[k] = b;
  }
  return s;
};
h.s = cut(h.s, KEEP_MIN);
h.ts = Math.round(nowS);
writeFileSync("history.json", JSON.stringify(h));
writeFileSync("recent.json", JSON.stringify({ v: 1, ts: h.ts, up: h.up, s: cut(h.s, RECENT_MIN) }));
console.log(`countries updated: ${changed}, items: ${Object.keys(h.s).length}`);

// ===== Long-term archive: one summary per UTC day in archive/YYYY-MM.json, never pruned =====
// A day is written 12 h after it ends (so most of its restocks have sold out by then), and any day the job missed is
// filled in later while it's still in the 10-day history. Days already in an archive file are left alone, so if the files
// ever fail to save, the next run simply writes them again.
const GAP = 75; // minutes between two points of one item that mean the log had no data (flat stock still gets a point hourly)
const DAY = 1440, dayStr = d => new Date(d * DAY * 60000).toISOString().slice(0, 10);
const ABOUT = "One entry per UTC day. cov: minutes the log had data, per country. s: per country:itemId, [minutes in stock "
  + "(while there was data), restocks], each restock [minute of the day (UTC), size, minutes since it sold out (null if unknown), "
  + "minutes until it sold out again (null if unknown; negative = still in stock that many minutes later when the day was written)].";
function archive() {
  const keys = Object.keys(h.s); if (!keys.length) return 0;
  const first = Math.floor(Math.min(...keys.map(k => h.s[k][0])) / DAY), ready = Math.floor((nowM - 12 * 60) / DAY) - 1;
  let d = first;
  if (d > ready) return 0;
  // Each country's covered time: the union of its items' points, split where nothing came in for over GAP minutes.
  const ranges = {};
  const pts = {}; for (const k of keys) { const c = k.split(":")[0], a = h.s[k]; (pts[c] = pts[c] || []); for (let i = 0; i < a.length; i += 2) pts[c].push(a[i]); }
  for (const [c, ts] of Object.entries(pts)) { ts.sort((x, y) => x - y); const r = []; for (const t of ts) { const l = r[r.length - 1]; if (l && t - l[1] <= GAP) l[1] = Math.max(l[1], t); else r.push([t, t]); } ranges[c] = r; }
  const covered = (c, a, b) => (ranges[c] || []).reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
  const files = {}, dirty = new Set();
  const file = ds => { const m = ds.slice(0, 7); if (!files[m]) { const f = `archive/${m}.json`; files[m] = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { v: 1, about: ABOUT, days: {} }; } return files[m]; };
  let wrote = 0;
  for (; d <= ready; d++) {
    const had = file(dayStr(d)).days[dayStr(d)];
    if (had && (had.r === 2 || d <= first)) continue; // written with the old restock rule: redo it once while the history still covers the whole day
    const a0 = d * DAY, a1 = a0 + DAY, out = { cov: {}, s: {}, r: 2 };
    for (const c of Object.keys(ranges)) { const m = covered(c, a0, a1); if (m) out.cov[c] = m; }
    for (const k of keys) {
      const a = h.s[k], ev = [], cap = capOf(a); let inS = 0, seen = false, zeroAt = null;
      for (let i = 0; i < a.length; i += 2) {
        const t = a[i], q = a[i + 1], tp = i ? a[i - 2] : null, pq = i ? a[i - 1] : null, hole = tp != null && t - tp > GAP;
        if (hole) zeroAt = null; // a restock and sell-out could hide in the hole
        if (tp != null && !hole && pq > 0) inS += Math.max(0, Math.min(a1, t) - Math.max(a0, tp)); // stock pq held from tp to t
        if (t >= a0 && t < a1) seen = true;
        if (tp != null && rise(pq, q, cap)) {
          if (t >= a0 && t < a1) {
            let lasted = null, j = i + 2;
            for (; j < a.length; j += 2) { if (a[j] - a[j - 2] > GAP) break; if (a[j + 1] === 0) { lasted = a[j] - t; break; } }
            if (j >= a.length) lasted = -(a[a.length - 2] - t);
            ev.push([t - a0, q - pq, pq === 0 && zeroAt != null && !hole ? t - zeroAt : null, lasted]);
          }
          zeroAt = null;
        }
        if (q === 0 && pq > 0) zeroAt = hole ? null : t; // seen sold out (the first point of a series doesn't say when)
        if (t >= a1) break;
      }
      if (seen || inS || ev.length) out.s[k] = ev.length ? [Math.round(inS), ev] : [Math.round(inS)];
    }
    file(dayStr(d)).days[dayStr(d)] = out; dirty.add(dayStr(d).slice(0, 7)); wrote++;
  }
  if (!wrote) return 0;
  mkdirSync("archive", { recursive: true });
  for (const m of dirty) writeFileSync(`archive/${m}.json`, JSON.stringify(files[m]));
  return wrote;
}
try { const n = archive(); if (n) console.log(`archived ${n} day(s) to archive/`); }
catch (e) { console.log("archive failed:", e.message); } // never stop the 10-minute log over the archive

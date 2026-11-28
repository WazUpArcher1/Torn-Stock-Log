// Torn abroad stock logger. Runs on GitHub Actions every 10 minutes: reads the public YATA and Prombot
// stock feeds and keeps a 10-day history of each item's stock. No Torn API key is used.
// Files: history.json (10 days) and recent.json (last 36 hours, small, what the planner downloads often).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const FEEDS = { yata: "https://yata.yt/api/v1/travel/export/", prom: "https://api.prombot.co.uk/api/travel" };
const COUNTRIES = ["mex", "cay", "can", "haw", "uni", "arg", "swi", "jap", "chi", "uae", "sou"];
const KEEP_MIN = 10 * 24 * 60, RECENT_MIN = 36 * 60;
const rise = (a, b) => b > a + Math.max(25, a * 0.25); // a restock, not players selling a few back
const secs = v => { let n = typeof v === "string" && !/^\d+(\.\d+)?$/.test(v.trim()) ? Date.parse(v) / 1000 : Number(v); if (n > 1e11) n /= 1000; return isFinite(n) && n > 0 ? n : 0; };

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": "torn-stock-log (GitHub Actions, every 10 min)" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(url + " " + r.status);
  return r.json();
}

const h = existsSync("history.json") ? JSON.parse(readFileSync("history.json", "utf8")) : { v: 1, up: {}, s: {} };
const got = {};
for (const [k, url] of Object.entries(FEEDS)) { try { got[k] = await get(url); } catch (e) { console.log("feed failed:", e.message); } }

const nowS = Date.now() / 1000;
let changed = 0;
for (const code of COUNTRIES) {
  // Newest feed for this country, with items it left out filled in from the other feed.
  let best = null; const all = [];
  for (const d of Object.values(got)) {
    const c = d && d.stocks && d.stocks[code];
    if (!c || !Array.isArray(c.stocks)) continue;
    const update = secs(c.update);
    if (!update || update > nowS + 600) continue;
    const list = c.stocks.map(it => ({ id: Number(it.id), q: Math.max(0, Math.round(Number(it.quantity) || 0)) })).filter(it => it.id > 0);
    all.push({ update, list });
    if (!best || update > best.update) best = { update, list };
  }
  if (!best) continue;
  all.forEach(o => { if (o !== best && o.update > nowS - 24 * 3600) o.list.forEach(it => { if (!best.list.some(b => b.id === it.id)) best.list.push(it); }); });
  const t = Math.round(best.update / 60); // epoch minutes
  if (h.up[code] != null && t <= h.up[code]) continue;
  h.up[code] = t; changed++;
  for (const it of best.list) {
    const k = code + ":" + it.id, q = it.q, a = h.s[k] || (h.s[k] = []), n = a.length;
    if (!n) { a.push(t, q); continue; }
    const lt = a[n - 2], lq = a[n - 1], pq = n >= 4 ? a[n - 3] : null;
    const lastSig = pq == null || (lq === 0) !== (pq === 0) || rise(pq, lq);
    if (n >= 4 && lq === q && pq === q && t - a[n - 4] < 60) a[n - 2] = t;           // extend a flat run (a point at least hourly)
    else if (t - lt < 10 && (q === 0) === (lq === 0) && !rise(lq, q) && !lastSig) { a[n - 2] = t; a[n - 1] = q; }
    else a.push(t, q);
  }
}

const nowM = Math.round(nowS / 60);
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

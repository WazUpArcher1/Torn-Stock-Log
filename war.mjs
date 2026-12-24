// Always-on war log for Torn War Radar: both factions' online hours. Runs after the stock log on GitHub Actions, which
// cron-job.org starts every 10 minutes; each run checks both factions every 2 minutes (5 checks, about 8 minutes).
// Key: a Public Only Torn API key saved as the repository secret TORN_PUBLIC_KEY (encrypted by GitHub, never in the repo
// files or logs). Without that secret this script does nothing.
// Your faction: the key owner's. The enemy: your faction's current or upcoming war (ranked first, then raids and
// territory) from v2/faction/wars, which Torn lists as public. If the key can't see it, or to override, set the
// repository variable ENEMY_FACTION to the enemy faction's ID: it's used until you change or delete it.
// Writes war.json (public, like the stock log), after every check:
//   act / us   the enemy's / your faction's log in War Radar's shape: per member and UTC day, [hours active, hours seen]
//              as 24-bit masks, kept 14 days
//   ser / serUs  members online at each check (any action in the last 6 minutes), in hospital and away (traveling or
//                abroad): [minute, online, hospital, away]; every check for the
//              last 2 days, one per 10 minutes before that, 14 days
//   score      ranked war score at each check: { key: "enemy:start", p: [[minute, ours, theirs, target]] }
//   meds       the enemy's early hospital exits (meds or revives): { fid, m: { id: [minute, ...] } }, 14 days
// When a war ends, its log is kept for good in wars/<date>-<enemy>.json with Torn's ranked war report (members' hits and
// war score, fetched once it's out), and listed in wars/index.json; the next war starts a fresh log.
// A war that ended while an older war.mjs was running is found in your faction's ranked wars and kept the same way.
// Calls: 1 per run for your faction, then 3 per check (the war and both factions): about 1.6 a minute.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

const KEY = String(process.env.TORN_PUBLIC_KEY || "").trim();
const TYPED = Number(String(process.env.ENEMY_FACTION || "").trim()) || 0;
const DAYS = 14, CHECKS = Math.max(1, Math.min(5, Number(process.env.WAR_CHECKS) || 5)), GAP = Number(process.env.WAR_GAP_MS) || 120e3, BUDGET = 8.5 * 60e3;
if (!KEY) { console.log("war log: no TORN_PUBLIC_KEY secret, skipped"); process.exit(0); }
const hide = s => String(s).split(KEY).join("***");
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(path) {
  const url = `https://api.torn.com/${path}${path.includes("?") ? "&" : "?"}key=${encodeURIComponent(KEY)}&comment=WarLog`;
  let d;
  try { d = await (await fetch(url, { signal: AbortSignal.timeout(20000) })).json(); }
  catch (e) { throw new Error("couldn't reach api.torn.com"); }
  if (d && d.error) throw Object.assign(new Error(`Torn API error ${d.error.code}: ${d.error.error}`), { code: d.error.code });
  return d;
}

const KEYERR = [2, 13, 18]; // Torn rejected the key: wrong, disabled, paused
const start = Date.now(), nowS = () => Math.floor(Date.now() / 1000);
const W = existsSync("war.json") ? JSON.parse(readFileSync("war.json", "utf8")) : { v: 1 };
// A key Torn rejected (wrong 2, disabled 13, paused 18) isn't used again until the secret holds a different key.
const FP = createHash("sha256").update(KEY).digest("hex").slice(0, 12); // a fingerprint, not the key
if (W.badKey && W.badKey.fp === FP) { console.log(`war log: skipped, Torn rejected this key (${W.badKey.err}); put a new key in the TORN_PUBLIC_KEY secret`); process.exit(0); }
delete W.badKey;
const save = () => writeFileSync("war.json", JSON.stringify(W));

// One faction's members into a log (masks) and its online series.
function logFaction(L, S, arr, t) {
  // Same rules as War Radar: "active" = their last action (or being online) fell in that hour; "seen" also covers every
  // whole hour between their last action and this check, when they can't have been active.
  const mark = (id, ts, on) => {
    const day = Math.floor(ts / 86400), h = Math.floor(ts % 86400 / 3600);
    const r = L.m[id] || (L.m[id] = {}), x = r[day] || (r[day] = [0, 0]);
    if (on) x[0] |= 1 << h;
    x[1] |= 1 << h;
  };
  const ids = new Set();
  let online = 0;
  arr.forEach(m => {
    const id = String(m.id), la = Number(m.last_action && m.last_action.timestamp) || 0;
    ids.add(id); L.n[id] = m.name;
    if (!la || la > t + 120) return;
    if (t - la <= 360) online++;
    mark(id, la, true);
    if (m.last_action.status === "Online") mark(id, t, true);
    for (let h = Math.max(Math.ceil(la / 3600), Math.ceil((t - 86400) / 3600)) * 3600; h + 3600 <= t; h += 3600) mark(id, h, false);
  });
  const oldest = Math.floor(t / 86400) - DAYS;
  Object.keys(L.m).forEach(id => {
    if (!ids.has(id)) { delete L.m[id]; delete L.n[id]; return; } // left the faction
    Object.keys(L.m[id]).forEach(day => { if (Number(day) < oldest) delete L.m[id][day]; });
  });
  L.polls++; L.first = L.first || t; L.last = t;
  // Online counts: every check for 2 days, then one per 10 minutes, 14 days.
  const tm = Math.round(t / 60);
  const st0 = m => (m.status && m.status.state) || "";
  S.p.push([tm, online, arr.filter(m => st0(m) === "Hospital").length, arr.filter(m => /^(Traveling|Abroad)$/.test(st0(m))).length]); // online, in hospital, away
  const out = [];
  S.p.forEach(p => { if (p[0] < tm - DAYS * 1440) return; const l = out[out.length - 1]; if (l && p[0] < tm - 2 * 1440 && p[0] - l[0] < 10) return; out.push(p); });
  S.p = out;
}
// The enemy's early hospital exits: out of hospital with time still left, between two checks at most 6 minutes apart.
function noteMeds(arr, t) {
  const prev = W.hosp || {}, gap = t - (W.hospAt || 0), now = {};
  if (!W.meds || W.meds.fid !== (W.act && W.act.fid)) W.meds = { fid: W.act && W.act.fid, m: {} };
  arr.forEach(m => {
    const id = String(m.id), st = m.status || {}, until = Number(st.until) || 0;
    if (st.state === "Hospital" && until > t) now[id] = until;
    if (gap > 0 && gap <= 360 && prev[id] && prev[id] - t > 15 && st.state !== "Hospital") (W.meds.m[id] = W.meds.m[id] || []).push(Math.round(t / 60));
  });
  const old = Math.round(t / 60) - DAYS * 1440;
  Object.keys(W.meds.m).forEach(id => { W.meds.m[id] = W.meds.m[id].filter(x => x >= old); if (!W.meds.m[id].length) delete W.meds.m[id]; });
  W.hosp = now; W.hospAt = t;
}
// The war we're on: ranked first, then raids and territory.
async function findWar(mine, t) {
  const w = (await api("v2/faction/wars")).wars || {};
  W.wars = "ok";
  const live = x => x && Array.isArray(x.factions) && (!x.end || x.end > t);
  const pick = [["ranked", w.ranked], ...(w.raids || []).map(x => ["raid", x]), ...(w.territory || []).map(x => ["territory", x])].find(([, x]) => live(x));
  if (!pick) return { enemy: null, ranked: w.ranked };
  const [kind, x] = pick, us = x.factions.find(f => Number(f.id) === mine) || {}, them = x.factions.find(f => Number(f.id) !== mine) || {};
  return { enemy: them.id ? { id: Number(them.id), name: them.name || "", kind, wid: Number(x.war_id || x.id) || 0, start: Number(x.start) || 0, end: Number(x.end) || 0, target: Number(x.target) || 0, src: "api" } : null,
    score: [Number(us.score) || 0, Number(them.score) || 0, Number(x.target) || 0], ranked: w.ranked };
}
function noteScore(enemy, sc, t) {
  if (!enemy || enemy.kind !== "ranked" || !enemy.start || enemy.start > t || !sc) return;
  const key = enemy.id + ":" + enemy.start;
  if (!W.score || W.score.key !== key) W.score = { key, p: [] };
  W.score.p.push([Math.round(t / 60), sc[0], sc[1], sc[2]]);
}
// Your faction's recent ranked wars, newest first: [{ wid, start, end, target, winner, f: { id: { name, score } } }]
function normRW(d) {
  const R = d && d.rankedwars; if (!R) return [];
  const L = Array.isArray(R) ? R : Object.entries(R).map(([id, x]) => Object.assign({ id: Number(id) }, x));
  return L.map(x => {
    const w = x.war || x, F = {}, fs = Array.isArray(x.factions) ? x.factions : Object.entries(x.factions || {}).map(([id, f]) => Object.assign({ id: Number(id) }, f));
    fs.forEach(f => { F[Number(f.id)] = { name: f.name || "", score: Number(f.score) || 0 }; });
    const win = w.winner && typeof w.winner === "object" ? Number(w.winner.id) : Number(w.winner) || 0;
    return { wid: Number(x.id || x.war_id) || 0, start: Number(w.start) || 0, end: Number(w.end) || 0, target: Number(w.target) || 0, winner: win, f: F };
  }).filter(x => x.wid && x.start).sort((a, b) => b.start - a.start);
}
async function rankedWars() {
  try { const L = normRW(await api("v2/faction/rankedwars")); if (L.length) return L; } catch (e) { console.log("ranked wars (v2):", hide(e.message)); }
  try { return normRW(await api("faction/?selections=rankedwars")); } catch (e) { console.log("ranked wars (v1):", hide(e.message)); return []; }
}
const readIdx = () => existsSync("wars/index.json") ? JSON.parse(readFileSync("wars/index.json", "utf8")) : [];
// A war that ended while an older war.mjs was running (it kept the log but didn't save the war): find it in your
// faction's ranked wars and keep it for good. Tried at most once an hour.
async function catchUp(mine, t) {
  if (!W.act || !W.act.fid || (W.war && W.war.id === W.act.fid)) return;
  if (W.catchUp && W.catchUp.fid === W.act.fid && t - W.catchUp.at < 3600) return;
  W.catchUp = { fid: W.act.fid, at: t };
  const rw = (await rankedWars()).find(x => x.f[W.act.fid] && x.end && x.end <= t);
  if (!rw) { console.log(`war log: no finished ranked war found for the logged enemy ${W.act.fid}`); return; }
  archive({ id: W.act.fid, name: rw.f[W.act.fid].name, kind: "ranked", wid: rw.wid, start: rw.start, end: rw.end, target: rw.target, winner: rw.winner,
    score: { me: (rw.f[mine] || {}).score || 0, them: rw.f[W.act.fid].score }, src: "api" }, rw.end);
  delete W.catchUp;
}
// Two logs of the same war (it was filed away early, then logged again) put together.
function joinWar(a, b) {
  const acts = (x, y) => { if (!x || !y || x.fid !== y.fid) return y || x || null; const o = JSON.parse(JSON.stringify(x));
    Object.entries(y.m || {}).forEach(([id, days]) => { const m = o.m[id] || (o.m[id] = {}); Object.entries(days).forEach(([d, v]) => { const c = m[d] || (m[d] = [0, 0]); c[0] |= v[0]; c[1] |= v[1]; }); });
    Object.assign(o.n, y.n); o.polls += y.polls; o.first = Math.min(o.first || Infinity, y.first || Infinity); if (!isFinite(o.first)) o.first = 0; o.last = Math.max(o.last, y.last); return o; };
  const pts = (x, y) => { if (!x || !y || (x.fid || x.key) !== (y.fid || y.key)) return y || x || null;
    const by = new Map(); x.p.concat(y.p).forEach(p => by.set(p[0], p)); return Object.assign({}, x, { p: [...by.values()].sort((p, q) => p[0] - q[0]) }); };
  const meds = (x, y) => { if (!x || !y || x.fid !== y.fid) return y || x || null; const m = Object.assign({}, x.m);
    Object.entries(y.m || {}).forEach(([id, a2]) => { m[id] = [...new Set((m[id] || []).concat(a2))].sort((p, q) => p - q); }); return { fid: x.fid, m }; };
  return { v: 1, war: b.war, act: acts(a.act, b.act), us: acts(a.us, b.us), ser: pts(a.ser, b.ser), serUs: pts(a.serUs, b.serUs), score: pts(a.score, b.score), meds: meds(a.meds, b.meds), report: b.report || a.report || null };
}
// Keep a finished war for good, and start fresh.
function archive(old, ended) {
  if (!old || old.src !== "api" || !W.act || W.act.fid !== old.id) return;
  const fresh = () => ["act", "us", "ser", "serUs", "score", "meds", "hosp", "hospAt"].forEach(k => delete W[k]);
  if (old.start && old.start > nowS()) { fresh(); console.log(`war log: the war vs ${old.id} was called off before it started`); return; }
  const end = ended || nowS(), day = new Date((old.start || end) * 1000).toISOString().slice(0, 10);
  const file = `${day}-${old.id}.json`, key = old.id + ":" + (old.start || 0);
  const idx = readIdx(), had = idx.find(x => x.key === key);
  let F = { v: 1, war: Object.assign({}, old, { end }), act: W.act, us: W.us, ser: W.ser, serUs: W.serUs, score: W.score, meds: W.meds, report: null };
  mkdirSync("wars", { recursive: true });
  if (had && existsSync(`wars/${had.file}`)) F = joinWar(JSON.parse(readFileSync(`wars/${had.file}`, "utf8")), F);
  writeFileSync(`wars/${had ? had.file : file}`, JSON.stringify(F));
  if (had) Object.assign(had, { end, wid: had.wid || old.wid || 0, report: false }); // fetched again now that it's over
  else idx.unshift({ file, key, date: day, enemy: old.id, name: old.name, kind: old.kind, wid: old.wid || 0, start: old.start, end, report: false });
  writeFileSync("wars/index.json", JSON.stringify(idx));
  fresh();
  console.log(`war log: archived the war vs ${old.id} to wars/${file}`);
}
// Torn's ranked war report for finished wars that don't have it yet (it comes out shortly after the end).
async function fillReports() {
  if (!existsSync("wars/index.json")) return;
  const idx = JSON.parse(readFileSync("wars/index.json", "utf8"));
  for (const x of idx.filter(x => !x.report && x.wid && nowS() - x.end < 3 * 86400).slice(0, 2)) {
    try {
      // The report is v2 faction/{war id}/rankedwarreport (public); torn/… and v1 as fallbacks.
      let d = null;
      for (const path of [`v2/faction/${x.wid}/rankedwarreport`, `v2/torn/${x.wid}/rankedwarreport`, `torn/${x.wid}?selections=rankedwarreport`]) {
        try { const r = await api(path); if (r && r.rankedwarreport && r.rankedwarreport.factions) { d = r; break; } } catch (e) { console.log(`war report (${path.split("?")[0].replace(/\d+/, "id")}):`, hide(e.message)); }
      }
      if (!d) continue;
      const F = JSON.parse(readFileSync(`wars/${x.file}`, "utf8")); F.report = d.rankedwarreport;
      writeFileSync(`wars/${x.file}`, JSON.stringify(F)); x.report = true;
    } catch (e) { console.log("war report not ready:", hide(e.message)); }
  }
  writeFileSync("wars/index.json", JSON.stringify(idx));
}
async function members(fid) {
  const d = await api(`v2/faction/${fid}/members`);
  return Array.isArray(d.members) ? d.members : Object.entries(d.members || {}).map(([k, v]) => Object.assign({ id: Number(k) }, v));
}

W.v = 1; W.ts = nowS(); W.err = "";
let checks = 0;
try {
  const me = await api("user/?selections=profile");
  const mine = Number(me.faction && me.faction.faction_id) || 0;
  if (!mine) { W.wars = "not in a faction"; W.war = null; }
  else await catchUp(mine, nowS());
  // A check every 2 minutes, as many as fit in about 8 minutes (the next run starts 10 minutes after this one).
  for (let i = 0; mine && i < CHECKS; i++) {
    if (i) { const wait = start + i * GAP - Date.now(); if (wait > 0) await sleep(wait); if (Date.now() - start > BUDGET) break; }
    const t = nowS(); W.err = "";
    let found = null;
    try { found = await findWar(mine, t); W.warsAt = t; } catch (e) { if (KEYERR.includes(e.code)) throw e; W.wars = hide(e.message); }
    // Torn didn't answer about the war: carry on with the one we're logging (for up to 6 hours), don't take it as over.
    const old = W.war;
    if (!found) found = { enemy: old && old.src === "api" && t - (W.warsAt || t) < 6 * 3600 ? old : null };
    let enemy = found.enemy;
    if (!enemy && TYPED && TYPED !== mine) {
      const same = W.war && W.war.id === TYPED && W.war.name;
      let name = same ? W.war.name : "";
      if (!name) { try { const b = await api(`v2/faction/${TYPED}/basic`); name = (b.basic && b.basic.name) || ""; } catch (e) { /* the log still works without a name */ } }
      enemy = { id: TYPED, name, kind: "typed", start: 0, end: 0, src: "typed" };
    }
    // The war we were logging is over (or a new one started): keep it for good.
    const moved = old && enemy && enemy.id === old.id && old.start > t; // same enemy, the start was changed before the war began
    if (old && old.src === "api" && !moved && (!enemy || enemy.id !== old.id || enemy.start !== old.start)) {
      const r = found.ranked, ended = r && Number(r.end) && Array.isArray(r.factions) && r.factions.some(f => Number(f.id) === old.id) ? Number(r.end) : 0;
      if (r && !old.wid && Array.isArray(r.factions) && r.factions.some(f => Number(f.id) === old.id)) old.wid = Number(r.war_id || r.id) || 0;
      archive(old, ended);
    }
    W.war = enemy;
    if (!enemy) break;
    if (!W.act || W.act.fid !== enemy.id) W.act = { fid: enemy.id, polls: 0, first: 0, last: 0, n: {}, m: {} };
    if (!W.ser || W.ser.fid !== enemy.id) W.ser = { fid: enemy.id, p: [] };
    if (!W.us || W.us.fid !== mine) W.us = { fid: mine, polls: 0, first: 0, last: 0, n: {}, m: {} };
    if (!W.serUs || W.serUs.fid !== mine) W.serUs = { fid: mine, p: [] };
    noteScore(enemy, found.score, t);
    // One failed call costs that check, not the rest of the run (unless Torn rejected the key).
    try { const them = await members(enemy.id); logFaction(W.act, W.ser, them, nowS()); noteMeds(them, nowS()); } catch (e) { if (KEYERR.includes(e.code)) throw e; W.err = hide(e.message); }
    try { logFaction(W.us, W.serUs, await members(mine), nowS()); } catch (e) { if (KEYERR.includes(e.code)) throw e; W.err = hide(e.message); }
    W.ts = nowS(); checks++; save();
  }
  await fillReports();
} catch (e) { W.err = hide(e.message); if (KEYERR.includes(e.code)) W.badKey = { fp: FP, err: W.err, at: nowS() }; }
save();
console.log(`war log: ${W.err ? "error: " + W.err : W.war ? `${W.war.kind} vs ${W.war.id} (${W.war.src}), ${checks} checks this run, ${W.act ? W.act.polls : 0} in all` : "no war"}; wars visible: ${W.wars || "?"}`);

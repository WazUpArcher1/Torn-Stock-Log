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
//   ser / serUs  members online at each check (any action in the last 6 minutes): [minute, count]; every check for the
//              last 2 days, one per 10 minutes before that, 14 days
// Calls: 2 per run to find the war, then 2 per check (one per faction): about 1.2 a minute.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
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
  S.p.push([tm, online]);
  const out = [];
  S.p.forEach(p => { if (p[0] < tm - DAYS * 1440) return; const l = out[out.length - 1]; if (l && p[0] < tm - 2 * 1440 && p[0] - l[0] < 10) return; out.push(p); });
  S.p = out;
}
async function members(fid) {
  const d = await api(`v2/faction/${fid}/members`);
  return Array.isArray(d.members) ? d.members : Object.entries(d.members || {}).map(([k, v]) => Object.assign({ id: Number(k) }, v));
}

W.v = 1; W.ts = nowS(); W.err = "";
let checks = 0;
try {
  const t = nowS();
  const me = await api("user/?selections=profile");
  const mine = Number(me.faction && me.faction.faction_id) || 0;
  let enemy = null;
  if (!mine) W.wars = "not in a faction";
  else {
    try {
      const w = (await api("v2/faction/wars")).wars || {};
      W.wars = "ok";
      const live = x => x && Array.isArray(x.factions) && (!x.end || x.end > t);
      const pick = [["ranked", w.ranked], ...(w.raids || []).map(x => ["raid", x]), ...(w.territory || []).map(x => ["territory", x])].find(([, x]) => live(x));
      if (pick) {
        const [kind, x] = pick, them = x.factions.find(f => Number(f.id) !== mine) || {};
        if (them.id) enemy = { id: Number(them.id), name: them.name || "", kind, start: Number(x.start) || 0, end: Number(x.end) || 0, src: "api" };
      }
    } catch (e) { W.wars = hide(e.message); }
  }
  if (!enemy && TYPED && TYPED !== mine) {
    const same = W.war && W.war.id === TYPED && W.war.name;
    let name = same ? W.war.name : "";
    if (!name) { try { const b = await api(`v2/faction/${TYPED}/basic`); name = (b.basic && b.basic.name) || ""; } catch (e) { /* the log still works without a name */ } }
    enemy = { id: TYPED, name, kind: "typed", start: 0, end: 0, src: "typed" };
  }
  W.war = enemy;
  if (enemy) {
    if (!W.act || W.act.fid !== enemy.id) W.act = { fid: enemy.id, polls: 0, first: 0, last: 0, n: {}, m: {} };
    if (!W.ser || W.ser.fid !== enemy.id) W.ser = { fid: enemy.id, p: [] };
    if (!W.us || W.us.fid !== mine) W.us = { fid: mine, polls: 0, first: 0, last: 0, n: {}, m: {} };
    if (!W.serUs || W.serUs.fid !== mine) W.serUs = { fid: mine, p: [] };
    // A check every 2 minutes, as many as fit in about 8 minutes (the next run starts 10 minutes after this one).
    for (let i = 0; i < CHECKS; i++) {
      if (i) { const wait = start + i * GAP - Date.now(); if (wait > 0) await sleep(wait); if (Date.now() - start > BUDGET) break; }
      const them = await members(enemy.id);
      logFaction(W.act, W.ser, them, nowS());
      try { logFaction(W.us, W.serUs, await members(mine), nowS()); } catch (e) { W.err = hide(e.message); }
      W.ts = nowS(); checks++; save();
    }
  }
} catch (e) { W.err = hide(e.message); if ([2, 13, 18].includes(e.code)) W.badKey = { fp: FP, err: W.err, at: nowS() }; }
save();
console.log(`war log: ${W.err ? "error: " + W.err : W.war ? `${W.war.kind} vs ${W.war.id} (${W.war.src}), ${checks} checks this run, ${W.act ? W.act.polls : 0} in all` : "no war"}; wars visible: ${W.wars || "?"}`);

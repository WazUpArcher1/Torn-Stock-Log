// Always-on enemy online-hours log for Torn War Radar. Runs right after the stock log, every 10 minutes, on GitHub Actions.
// Key: a Public Only Torn API key saved as the repository secret TORN_PUBLIC_KEY (encrypted by GitHub, never in the repo
// files or logs). Without that secret this script does nothing.
// Your faction: the key owner's. The enemy: your faction's current or upcoming war (ranked first, then raids and
// territory) from v2/faction/wars, which Torn lists as public. If the key can't see it, or to override, set the
// repository variable ENEMY_FACTION to the enemy faction's ID: it's used until you change or delete it.
// Writes war.json (public, like the stock log): the enemy, whether the key could see your wars, and the log in the same
// shape as War Radar's own: per member and UTC day, [hours active, hours seen] as 24-bit masks, kept 14 days.
// Your own faction isn't written to the file.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const KEY = String(process.env.TORN_PUBLIC_KEY || "").trim();
const TYPED = Number(String(process.env.ENEMY_FACTION || "").trim()) || 0;
const DAYS = 14;
if (!KEY) { console.log("war log: no TORN_PUBLIC_KEY secret, skipped"); process.exit(0); }
const hide = s => String(s).split(KEY).join("***");

async function api(path) {
  const url = `https://api.torn.com/${path}${path.includes("?") ? "&" : "?"}key=${encodeURIComponent(KEY)}&comment=WarLog`;
  let d;
  try { d = await (await fetch(url, { signal: AbortSignal.timeout(20000) })).json(); }
  catch (e) { throw new Error("couldn't reach api.torn.com"); }
  if (d && d.error) throw Object.assign(new Error(`Torn API error ${d.error.code}: ${d.error.error}`), { code: d.error.code });
  return d;
}

const t = Math.floor(Date.now() / 1000);
const W = existsSync("war.json") ? JSON.parse(readFileSync("war.json", "utf8")) : { v: 1 };
W.v = 1; W.ts = t; W.err = "";
try {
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
    const d = await api(`v2/faction/${enemy.id}/members`);
    const arr = Array.isArray(d.members) ? d.members : Object.entries(d.members || {}).map(([k, v]) => Object.assign({ id: Number(k) }, v));
    if (!W.act || W.act.fid !== enemy.id) W.act = { fid: enemy.id, polls: 0, first: 0, last: 0, n: {}, m: {} };
    const A = W.act;
    // Same rules as War Radar: "active" = their last action (or being online) fell in that hour; "seen" also covers every
    // whole hour between their last action and this check, when they can't have been active.
    const mark = (id, ts, on) => {
      const day = Math.floor(ts / 86400), h = Math.floor(ts % 86400 / 3600);
      const r = A.m[id] || (A.m[id] = {}), x = r[day] || (r[day] = [0, 0]);
      if (on) x[0] |= 1 << h;
      x[1] |= 1 << h;
    };
    const ids = new Set();
    arr.forEach(m => {
      const id = String(m.id), la = Number(m.last_action && m.last_action.timestamp) || 0;
      ids.add(id); A.n[id] = m.name;
      if (!la || la > t + 120) return;
      mark(id, la, true);
      if (m.last_action.status === "Online") mark(id, t, true);
      for (let h = Math.max(Math.ceil(la / 3600), Math.ceil((t - 86400) / 3600)) * 3600; h + 3600 <= t; h += 3600) mark(id, h, false);
    });
    const oldest = Math.floor(t / 86400) - DAYS;
    Object.keys(A.m).forEach(id => {
      if (!ids.has(id)) { delete A.m[id]; delete A.n[id]; return; } // left the faction
      Object.keys(A.m[id]).forEach(day => { if (Number(day) < oldest) delete A.m[id][day]; });
    });
    A.polls++; A.first = A.first || t; A.last = t;
  }
} catch (e) { W.err = hide(e.message); }
writeFileSync("war.json", JSON.stringify(W));
console.log(`war log: ${W.err ? "error: " + W.err : W.war ? `${W.war.kind} vs ${W.war.id} (${W.war.src}), ${W.act ? W.act.polls : 0} checks` : "no war"}; wars visible: ${W.wars || "?"}`);

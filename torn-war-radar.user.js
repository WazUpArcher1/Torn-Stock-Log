// ==UserScript==
// @name         Torn War Radar
// @namespace    alan.torn.warradar
// @version      1.14.1
// @description  Shows each enemy's hospital timer and whereabouts right on Torn's war, faction and profile pages, with a ☆ to watch a target and an alert just before they leave hospital.
// @author       Alan (with Claude)
// @match        https://www.torn.com/*
// @connect      api.torn.com
// @connect      raw.githubusercontent.com
// @connect      ffscouter.com
// @run-at       document-end
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/torn-war-radar.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/torn-war-radar.user.js
// ==/UserScript==
/*
  What it shows, next to each enemy's name:
  It covers Torn's own Status cell on each enemy row, so nothing else on the row moves:
    4:32        in hospital, live countdown (red in the last minute)
    🇲🇽 18:02    flying to Mexico, lands in 18:02 · ↩ 1h12 flying home, lands in 1h12 · 🇯🇵 in Japan · J 3:10 in jail
                Landing times are estimates: the radar has to see them take off, then adds the flight time
                (airstrip time if they live on a Private Island, otherwise a standard ticket). If they took off while
                Torn was closed, their last action (usually the take-off) is used instead, shown with a ~.
    ready      out and attackable
  Player profiles get a line with the same, plus "may leave early" and "revivable".
    T / E      on your Targets / Enemies list in Torn (read every 30 minutes; also in the Hit list, with your note)
    ☆ / ★      at the left edge of each row: tap to watch that enemy.
               Green ★ = starred automatically because they're online; it goes again when they go offline.
               Tap a green ★ to keep it (turns gold), tap a gold ★ to remove it.
  Alerts (while "Alerts on"): a banner with sound on any Torn page when someone is about to leave hospital,
  is about to land back in Torn, or meds (or gets revived) out of hospital early. Each can be set in ⚙ to
  Off, ★ watched only, or Everyone.
  Your own faction gets the same Status column (no ☆, no alerts) on the war page and your faction page,
  and the top bar counts both sides: ready, in hospital, away and online.
  Enemy online hours: as soon as your faction has a war (or one is coming up), the radar checks the enemy every
  10 minutes on any Torn page and logs when each member is active, from their "last action" time. The Hours
  button shows when they're usually online and offline, for the whole faction and each member.
  Always-on log (optional): a GitHub job of yours (war.mjs, next to the stock log) checks the enemy every 10 minutes
  around the clock and saves war.json in your repo; the radar reads it every 15 minutes and adds those hours to its own.
  Where: your faction's war page, your faction page, any faction's profile page (its member list), and player profiles.
  Radar mode (⚙, or the 🎯 row in the Torn Addons menu): "Wars only" (default) keeps it asleep until your faction
  has a war or one is coming up: no bar, no overlays, no alerts, just one war check every 30 minutes. It wakes up
  by itself when a war is found and goes back to sleep after it ends. "Always" = on every time. "Off" = no calls at all.

  API use (Torn API terms): your key is only sent to api.torn.com, and nothing is stored anywhere else. The always-on
  log is a public file read from raw.githubusercontent.com; your key isn't sent there.
  One call fetches a whole faction's members. While a war or faction page is open, or the radar is on,
  that is one call per faction every 30 seconds (15 minimum). It shares the Torn Addons call budget, so
  the two scripts together stay under Torn's limit.

  Rules: it never attacks for you. It shows information and links you tap yourself.
*/
(function () {
  "use strict";
  if (window.__twrLoaded) return;
  window.__twrLoaded = true;
  document.documentElement.dataset.twr = "1.14.1"; // lets the Torn Addons menu show the radar's switch (never a button)

  // ---------- Storage, key, API ----------
  const PDA_KEY = "###PDA-APIKEY###";
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    // Storage full: clear out old wars and factions (tidy), then try once more.
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { if (!LS.busy) { LS.busy = true; try { tidy(true); localStorage.setItem(k, JSON.stringify(v)); } catch (e2) { LS.full = Date.now(); } LS.busy = false; } } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
  // Same key storage as Torn Addons, so a key entered there works here too.
  const getKey = () => isPda() ? PDA_KEY : (LS.get("tah_key", "") || LS.get("tmt_key", "") || LS.get("ttp_key", ""));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // Calls in the last minute are counted in localStorage under the same name Torn Addons uses,
  // so both scripts in every open tab share one budget.
  let pausedUntil = 0;
  async function slot() {
    for (let guard = 0; guard < 400; guard++) {
      const now = Date.now();
      if (pausedUntil > now) { await sleep(Math.min(5000, pausedUntil - now)); continue; }
      const ts = LS.get("tah_calls", []).filter(t => now - t < 60000);
      if (ts.length < 90) { ts.push(now); LS.set("tah_calls", ts); return; }
      await sleep(Math.max(300, 60000 - (now - ts[0]) + 50));
    }
  }
  async function api(path) {
    const key = getKey();
    if (!key) throw Object.assign(new Error("Add your API key in the War radar settings (⚙)."), { code: -1 });
    await slot();
    const url = "https://api.torn.com/" + path + (path.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key) + "&comment=WarRadar";
    let d;
    try { d = await (await fetch(url)).json(); }
    catch (e) {
      if (typeof window.PDA_httpGet === "function") { const r = await window.PDA_httpGet(url); d = JSON.parse(r.responseText); }
      else throw new Error("Couldn't reach api.torn.com.");
    }
    if (d && d.error) {
      const c = d.error.code;
      if ((c === 2 || c === 13) && !isPda()) LS.del("tah_key");
      if (c === 5) pausedUntil = Date.now() + 60e3;
      throw Object.assign(new Error("Torn API error " + c + ": " + d.error.error), { code: c });
    }
    return d;
  }

  // ---------- Helpers ----------
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const now = () => Date.now() / 1000;
  const dur = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${String(m).padStart(2, "0")}m` : m ? `${m}m ${String(x).padStart(2, "0")}s` : `${x}s`; };
  // Cell-sized countdown: "14:02" under an hour, "2h41" over.
  const short = s => { s = Math.max(0, Math.round(s)); return s >= 3600 ? Math.floor(s / 3600) + "h" + String(Math.floor(s % 3600 / 60)).padStart(2, "0") : mmss(s); };
  const mmss = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
  const SHORT = { "united kingdom": "UK", "cayman islands": "Cayman", "south africa": "S. Africa", "switzerland": "Switz.", "united arab emirates": "UAE" };
  const CODE = { mexico: "MEX", "cayman islands": "CAY", canada: "CAN", hawaii: "HAW", "united kingdom": "UK", argentina: "ARG", switzerland: "SWI", japan: "JPN", china: "CHN", "united arab emirates": "UAE", uae: "UAE", "south africa": "SA", torn: "Torn" };
  // Where a traveling/abroad player is, from Torn's wording ("Traveling from Torn to Mexico",
  // "Traveling from Mexico to Torn", "Returning to Torn from Mexico", "In Japan"): { dir: "to"|"home"|"in", at }.
  function trip(desc) {
    const d = String(desc || "").trim(); let m;
    if ((m = /^Traveling from (.+?) to (.+)$/i.exec(d))) return /^torn$/i.test(m[2].trim()) ? { dir: "home", at: m[1].trim() } : { dir: "to", at: m[2].trim() };
    if ((m = /^Returning to Torn from (.+)$/i.exec(d))) return { dir: "home", at: m[1].trim() };
    if ((m = /^Traveling to (.+)$/i.exec(d))) return { dir: "to", at: m[1].trim() };
    if ((m = /^In (.+)$/i.exec(d))) return { dir: "in", at: m[1].trim() };
    return { dir: "", at: d };
  }
  const FLAG = { mexico: "🇲🇽", "cayman islands": "🇰🇾", canada: "🇨🇦", hawaii: "🌺", "united kingdom": "🇬🇧", argentina: "🇦🇷", switzerland: "🇨🇭", japan: "🇯🇵", china: "🇨🇳", "united arab emirates": "🇦🇪", uae: "🇦🇪", "south africa": "🇿🇦" };
  // Standard one-way flight minutes (same table as the Travel planner). Airstrip = 70% of these.
  const FLY = { mexico: 25, "cayman islands": 33, canada: 39, hawaii: 127, "united kingdom": 151, argentina: 158, switzerland: 166, japan: 213, china: 229, "united arab emirates": 257, uae: 257, "south africa": 281 };
  const flagOf = at => FLAG[String(at).toLowerCase()] || "";
  const code3 = at => CODE[String(at).toLowerCase()] || String(at).slice(0, 3).toUpperCase();
  const place = desc => { const p = trip(desc).at; return SHORT[p.toLowerCase()] || p; };
  const clock = ts => new Date(ts * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const attackUrl = id => "https://www.torn.com/loader.php?sid=attack&user2ID=" + id;
  const qp = (name, src) => { const m = new RegExp("[?&#]" + name + "=(\\d+)", "i").exec(src || location.href); return m ? Number(m[1]) : 0; };

  // ---------- Settings ----------
  const old = LS.get("tah_war", {}); // carry over watched targets and settings from the Torn Addons war radar
  const st = Object.assign({ on: false, offAt: 0, fid: old.fid || "", alertSec: old.alertSec || 20, every: old.every || 30, stars: old.stars || [],
    aHosp: "star", aLand: "star", aMed: "star", autoOn: true, mode: "war", auto: [], noauto: [], logRepo: "WazUpArcher1/torn-stock-log", hrsSort: "stats" }, LS.get("twr_cfg", {}));
  if (!st.sortV2) { if (st.hrsSort === "level") st.hrsSort = "stats"; st.sortV2 = 1; }
  const save = () => LS.set("twr_cfg", st);
  if (st.on && st.offAt && Date.now() > st.offAt) { st.on = false; save(); }

  // ---------- Data ----------
  // facs[fid] = { at (s), name, members: { id: { id, name, level, state, desc, until, rev, early } } }
  const facs = LS.get("twr_facs", {});
  let war = LS.get("twr_war", null), mine = LS.get("twr_mine", null), err = "";
  const people = LS.get("twr_people", {}); // single profiles (players not in a known faction list), 30 s cache
  // trips[id] = { key: "to:Mexico", dep (s, 0 = took off before we were watching) }
  const trips = LS.get("twr_trips", {});
  // props[id] = { pi: lives on a Private Island, at (s) }. Checked once a week, only for people who fly.
  const props = LS.get("twr_props", {});
  const tripKey = desc => { const tp = trip(desc); return tp.dir + ":" + tp.at; };
  // When a traveling player lands: take-off time + flight time (airstrip time if they live on a PI). null = unknown.
  function landAt(id, m) {
    const tr = trips[id]; if (!tr || !tr.dep || !m || m.state !== "Traveling") return null;
    const tp = trip(m.desc), min = FLY[String(tp.at).toLowerCase()]; if (!min) return null;
    const pi = props[id] && props[id].pi;
    return tr.dep + Math.max(1, Math.round(min * (pi ? 0.7 : 1))) * 60;
  }

  async function myFaction() {
    if (mine && Date.now() - mine.ts < 6 * 36e5) return mine.fid;
    const d = await api("user/?selections=profile");
    mine = { fid: (d.faction && d.faction.faction_id) || 0, name: d.faction && d.faction.faction_name, ts: Date.now() };
    LS.set("twr_mine", mine);
    return mine.fid;
  }
  // Your faction's active war: ranked first, then raids and territory wars.
  async function loadWar(force, maxAge = 5 * 60e3) {
    if (!force && war && Date.now() - war.ts < maxAge) return war;
    const fid = await myFaction();
    if (!fid) { war = { ts: Date.now(), none: "You're not in a faction. Enter an enemy faction ID in ⚙." }; LS.set("twr_war", war); return war; }
    const d = await api("v2/faction/wars");
    const w = d.wars || {}, t = now();
    const live = x => x && Array.isArray(x.factions) && (!x.end || x.end > t);
    const pick = [["ranked", w.ranked], ...(w.raids || []).map(x => ["raid", x]), ...(w.territory || []).map(x => ["territory", x])].find(([, x]) => live(x));
    if (pick) {
      const [kind, x] = pick, me = x.factions.find(f => f.id === fid) || {}, them = x.factions.find(f => f.id !== fid) || {};
      war = { ts: Date.now(), kind, wid: Number(x.war_id || x.id) || 0, enemy: { id: them.id, name: them.name }, score: { me: me.score, them: them.score }, target: x.target, start: Number(x.start) || 0, end: Number(x.end) || 0 };
    } else war = { ts: Date.now(), none: "Your faction has no war right now." };
    // A war that just ended (or the enemy changed): kept as the last war, for its Summary.
    const prev = LS.get("twr_war", null);
    if (prev && prev.enemy && prev.start && prev.start <= now() && !(war.enemy && war.enemy.id === prev.enemy.id && war.start === prev.start))
      LS.set("twr_lastwar", Object.assign({}, prev, { end: prev.end && prev.end <= now() ? prev.end : Math.round(now()) }));
    LS.set("twr_war", war);
    recordScore();
    return war;
  }
  // ---------- Score over time (ranked wars) ----------
  const warLive = () => !!(atWar() && war.start && war.start <= now());
  const keyOf = w => w && w.enemy ? w.enemy.id + ":" + (w.start || 0) : "";
  const wkey = () => keyOf(war);
  const scoreFor = k => LS.get("twr_score_" + k, []);
  let scoreV = 0;
  function recordScore() {
    if (!war || war.none || !war.enemy || war.kind !== "ranked" || !war.start || war.start > now()) return;
    const k = wkey(), S = scoreFor(k), tm = Math.round(now() / 60), l = S[S.length - 1];
    const row = [tm, Number(war.score && war.score.me) || 0, Number(war.score && war.score.them) || 0, Number(war.target) || 0];
    if (l && tm - l[0] < 1) S[S.length - 1] = row; else S.push(row);
    LS.set("twr_score_" + k, S.slice(-6000)); scoreV++;
  }
  function mergeScore(k, pts) {
    const all = scoreFor(k).concat(pts.filter(p => Array.isArray(p) && p.length >= 3)).sort((a, b) => a[0] - b[0]), out = [];
    all.forEach(p => { const l = out[out.length - 1]; if (!l || p[0] - l[0] >= 1) out.push(p); });
    LS.set("twr_score_" + k, out.slice(-6000)); scoreV++;
  }
  // ---------- Early hospital exits (meds or revives), per faction: { id: [minute, ...] } ----------
  let medV = 0;
  const medsOf = fid => LS.get("twr_meds_" + fid, {});
  function noteMed(fid, id, t, M) {
    const own = !M; M = M || medsOf(fid);
    const tm = Math.round(t / 60), a = M[id] || (M[id] = []);
    if (!a.some(x => Math.abs(x - tm) < 5)) { a.push(tm); a.sort((x, y) => x - y); }
    if (own) { const old = tm - 14 * 1440; Object.keys(M).forEach(k => { M[k] = M[k].filter(x => x >= old); if (!M[k].length) delete M[k]; }); LS.set("twr_meds_" + fid, M); medV++; }
  }
  const medN = (fid, id) => ((medsOf(fid)[id]) || []).length;
  const medTag = (fid, id) => { const n = medN(fid, id); return n ? `<span class="md" title="Left hospital early ${n}×">💊${n}</span>` : ""; };

  // ---------- #162 Your Targets and Enemies lists (user → playerlists, added to Torn's API Dec 15 2026) ----------
  // Its format wasn't published yet, so the reader accepts the likely shapes. Read every 30 minutes while the radar is
  // awake (10 after a failure); kept only on this device.
  let lists = LS.get("twr_lists", null), listsBusy = false, listV = 0; // { at, t: { id: note }, e: { id: note }, err }
  function parseLists(d, c0) {
    const out = { t: {}, e: {} }, cat = x => /target/i.test(x) ? "t" : /enem/i.test(x) ? "e" : /friend|ignor/i.test(x) ? "x" : "";
    const walk = (n, c, depth) => {
      if (!n || typeof n !== "object" || depth > 6) return;
      if (Array.isArray(n)) { n.forEach(x => walk(x, c, depth + 1)); return; }
      const own = cat(String(n.list || n.list_type || n.type || n.category || n.cat || "")), id = Number(n.id || n.user_id || n.player_id), k = own || c;
      if (id > 0 && k && (own || n.name != null || n.level != null || n.description != null || n.status != null)) {
        if (k === "t" || k === "e") out[k][id] = String(n.description || n.note || n.reason || "").replace(/<[^>]*>/g, "").trim().slice(0, 60);
        return;
      }
      Object.entries(n).forEach(([key, v]) => { if (key[0] !== "_" && key !== "links") walk(v, cat(key) || k, depth + 1); });
    };
    walk(d && (d.playerlists || d.player_lists || d.lists || d.list || d), c0 || "", 0);
    return out;
  }
  async function loadLists(force) {
    if (listsBusy || (!force && lists && Date.now() - lists.at < (lists.err ? 10 : 30) * 60e3)) return;
    listsBusy = true;
    const next = d => { const n = d && d._metadata && d._metadata.links && d._metadata.links.next, m = typeof n === "string" && /api\.torn\.com\/(v2\/[^#]*)$/.exec(n);
      return m ? m[1].replace(/([?&])key=[^&]*&?/, "$1").replace(/[?&]$/, "") : ""; };
    const read = async (path, c0) => {
      const R = { t: {}, e: {} }; let pth = path;
      for (let pg = 0; pth && pg < 10; pg++) { const d = await api(pth), o = parseLists(d, c0); Object.assign(R.t, o.t); Object.assign(R.e, o.e); const nx = next(d); pth = nx && nx !== pth ? nx : ""; }
      return R;
    };
    const n = R => R ? Object.keys(R.t).length + Object.keys(R.e).length : 0;
    let R = null, err = "";
    try { R = await read("v2/user/playerlists", ""); } catch (e) { err = e.message; }
    if (!n(R)) { // maybe it wants one list at a time
      try { const a = await read("v2/user/playerlists?cat=targets", "t"), b = await read("v2/user/playerlists?cat=enemies", "e"); R = { t: a.t, e: b.e }; err = ""; }
      catch (e) { if (!R) err = e.message; }
    }
    lists = R && !err ? { at: Date.now(), t: R.t, e: R.e } : { at: Date.now(), t: (lists && lists.t) || {}, e: (lists && lists.e) || {}, err: err || "nothing found" };
    LS.set("twr_lists", lists); listsBusy = false; listV++;
  }
  const listMark = id => {
    const t = !!(lists && lists.t && lists.t[id] != null), e = !!(lists && lists.e && lists.e[id] != null); if (!t && !e) return "";
    const note = (t && lists.t[id]) || (e && lists.e[id]) || "";
    return `<span class="twr-lm" title="On your ${t ? "Targets" : "Enemies"} list${note ? ": " + esc(note) : ""}">${t ? "<b>T</b>" : ""}${e ? '<b class="e">E</b>' : ""}</span>`;
  };
  const listNote = id => { const x = lists && ((lists.t && lists.t[id]) || (lists.e && lists.e[id])); return x ? `<br><span class="m">${esc(x)}</span>` : ""; };
  const enemyId = () => Number(st.fid) || (war && war.enemy && war.enemy.id) || 0;
  // Radar mode: "war" = only while your faction has a war (or one is coming up), "always", or "off".
  const mode = () => ["war", "always", "off"].includes(st.mode) ? st.mode : "war";
  const atWar = () => !!(war && !war.none && war.enemy && war.enemy.id && (!war.end || war.end > now()));
  const active = () => mode() === "always" || (mode() === "war" && atWar());
  // Next out pop-up: only once a war has started; closing it lasts for that war.
  const nxKey = () => mode() !== "off" && atWar() && !st.fid && war.start && war.start <= now() ? war.enemy.id + ":" + war.start : "";
  const nxOpen = () => { const k = nxKey(); return !!k && st.nxClosed !== k; };
  const myFid = () => (mine && mine.fid) || 0;
  // Someone in your own faction: shown, but never starred or alerted.
  const isMine = id => { const f = facs[myFid()]; return !!(f && f.members[id]); };
  const isEnemy = id => { const f = facs[enemyId()]; return !!(f && f.members[id]); };

  async function pollFaction(fid) {
    const d = await api(`v2/faction/${fid}/members`);
    const arr = Array.isArray(d.members) ? d.members : Object.entries(d.members || {}).map(([k, v]) => Object.assign({ id: +k }, v));
    const members = {}, prev = facs[fid], t = now();
    arr.forEach(m => { members[m.id] = { id: m.id, name: m.name, level: m.level, state: (m.status && m.status.state) || "", desc: (m.status && m.status.description) || "",
      until: (m.status && Number(m.status.until)) || 0, det: String((m.status && m.status.details) || "").replace(/<[^>]*>/g, "").slice(0, 60), rev: !!m.is_revivable, early: !!m.has_early_discharge, on: (m.last_action && m.last_action.status) || "", la: Number(m.last_action && m.last_action.timestamp) || 0 }; });
    // Catch take-offs: someone who wasn't on this flight at the last check (30 s ago) took off in between.
    Object.values(members).forEach(m => {
      const pm = prev && prev.members[m.id], gap = prev ? t - prev.at : Infinity;
      // Changes since the last check, for the alerts: out of hospital with time still left (meds or a revive),
      // and landed back in Torn.
      if (pm && gap <= 150 && fid !== myFid()) {
        if (pm.state === "Hospital" && pm.until - t > 15 && m.state !== "Hospital") { events.push({ type: "med", id: m.id, m, at: t }); noteMed(fid, String(m.id), t); }
        if (pm.state === "Traveling" && trip(pm.desc).dir === "home" && m.state !== "Traveling") events.push({ type: "landed", id: m.id, m, at: t, dep: trips[m.id] && trips[m.id].dep });
      }
      if (m.state !== "Traveling") { delete trips[m.id]; return; }
      const key = tripKey(m.desc), old = trips[m.id];
      if (old && old.key === key && (old.dep || old.tried)) return;
      const same = pm && pm.state === "Traveling" && tripKey(pm.desc) === key;
      let dep = 0, est = false;
      if ((!old || old.key !== key) && pm && gap <= 150 && !same) dep = (prev.at + t) / 2;
      // Took off while the radar wasn't watching (Torn closed): the take-off is an action, so if they haven't
      // been online since, their last action is about when they left. Marked ~ as an estimate.
      if (!dep && m.la && m.la <= t && m.on !== "Online") {
        const min = FLY[String(trip(m.desc).at).toLowerCase()];
        if (min && t - m.la < min * 60 && (!pm || same || m.la >= prev.at - 60)) { dep = m.la; est = true; }
      }
      trips[m.id] = { key, dep, est, tried: true };
    });
    Object.keys(trips).forEach(id => { if (!Object.values(facs).some(f => f.members[id]) && !members[id]) delete trips[id]; });
    LS.set("twr_trips", trips);
    facs[fid] = { at: t, members };
    if (fid === enemyId() && fid !== myFid()) { autoStar(members); logActivity(fid, arr, t); }
    else if (fid === myFid()) logActivity(fid, arr, t); // your own faction, for the War planner (kept on this phone only)
    // Keep the 6 most recently checked factions.
    Object.keys(facs).sort((a, b) => facs[b].at - facs[a].at).slice(6).forEach(k => delete facs[k]);
    LS.set("twr_facs", facs);
    LS.set("twr_last_" + fid, Date.now());
  }
  // Auto ★: war enemies who are online get starred; those stars (and only those) go when they go offline.
  // Stars you set yourself are never touched. If you remove an auto star, it isn't re-added until they've
  // been offline once.
  function autoStar(members) {
    if (!st.autoOn) return;
    const has = (list, id) => list.includes(id), drop = (list, id) => list.filter(x => x !== id);
    Object.values(members).forEach(m => {
      const id = Number(m.id);
      if (m.on === "Offline") {
        st.noauto = drop(st.noauto, id);
        if (has(st.auto, id)) { st.auto = drop(st.auto, id); st.stars = drop(st.stars, id); }
      } else if (m.on === "Online" && !has(st.stars, id) && !has(st.noauto, id)) { st.stars.push(id); st.auto.push(id); }
    });
    // No longer in the enemy faction (or a new war): drop their auto stars too.
    st.auto.filter(id => !members[id]).forEach(id => { st.auto = drop(st.auto, id); st.stars = drop(st.stars, id); });
    save();
  }
  // ---------- Enemy online hours ----------
  // For each enemy member and day: two 24-bit masks of UTC hours, [active, seen]. "Active" = their last action
  // (or being online) fell in that hour. "Seen" also covers every whole hour between their last action and the
  // check, when they can't have been active. Hours nobody could see stay unknown, never "offline".
  const ACT_DAYS = 14;
  let acts = {}; // per faction
  function actFor(fid) {
    if (!acts[fid]) acts[fid] = LS.get("twr_act_" + fid, null) || { fid, polls: 0, first: 0, last: 0, n: {}, m: {} };
    return acts[fid];
  }
  // Members online at each check (any action in the last 6 minutes): a point every 2 minutes for the last 2 days,
  // one per 10 minutes before that, 14 days.
  const SER_DAYS = 14;
  const serFor = fid => LS.get("twr_ser_" + fid, []);
  const thinSer = (P, tm) => { const out = []; P.forEach(p => { if (p[0] < tm - SER_DAYS * 1440) return; const l = out[out.length - 1];
    if (l && (p[0] - l[0] < 1 || (p[0] < tm - 2 * 1440 && p[0] - l[0] < 10))) return; out.push(p); }); return out; };
  function logSeries(fid, arr, t) {
    const S = serFor(fid), tm = Math.round(t / 60), last = S[S.length - 1];
    if (last && tm - last[0] < 2) return;
    const n = arr.filter(m => { const la = Number(m.last_action && m.last_action.timestamp) || 0; return la && la <= t + 120 && t - la <= 360; }).length;
    const st0 = m => (m.status && m.status.state) || "";
    S.push([tm, n, arr.filter(m => st0(m) === "Hospital").length, arr.filter(m => /^(Traveling|Abroad)$/.test(st0(m))).length]); // online, in hospital, away
    LS.set("twr_ser_" + fid, S.length % 50 ? S.filter(p => p[0] >= tm - SER_DAYS * 1440) : thinSer(S, tm));
  }
  function mergeSeries(fid, pts) {
    const all = serFor(fid).concat(pts.filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).map(p => [Math.round(p[0]), Number(p[1])].concat(p.length > 3 ? [Number(p[2]) || 0, Number(p[3]) || 0] : []))).sort((a, b) => a[0] - b[0]);
    LS.set("twr_ser_" + fid, thinSer(all, Math.round(now() / 60)));
  }
  function logActivity(fid, arr, t) {
    const A = actFor(fid);
    const mark = (id, ts, on) => {
      const day = Math.floor(ts / 86400), h = Math.floor(ts % 86400 / 3600);
      const r = A.m[id] || (A.m[id] = {}), d = r[day] || (r[day] = [0, 0]);
      if (on) d[0] |= 1 << h;
      d[1] |= 1 << h;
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
    const oldest = Math.floor(t / 86400) - ACT_DAYS;
    Object.keys(A.m).forEach(id => {
      if (!ids.has(id)) { delete A.m[id]; delete A.n[id]; return; } // left the faction
      Object.keys(A.m[id]).forEach(day => { if (Number(day) < oldest) delete A.m[id][day]; });
    });
    A.polls++; A.first = A.first || t; A.last = t;
    LS.set("twr_act_" + fid, A);
    logSeries(fid, arr, t);
  }
  // ---------- Battle stat estimates (FF Scouter) ----------
  // From FF Scouter's own cache on this device (no key, no calls), or with your FFScouter key from ffscouter.com.
  let ffs = LS.get("twr_ffs", {}), ffsV = 0, ffErr = "", ffCacheAt = 0; // ffs: { id: { bs, ff, t (FFScouter's update, s) } }
  const ffKey = () => String(LS.get("twr_ffkey", "") || "");
  const bsTxt = n => !n ? "" : n >= 1e12 ? (n / 1e12).toFixed(n < 1e13 ? 1 : 0) + "t" : n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0) + "b"
    : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + "m" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(Math.round(n));
  function keepFF(r) {
    const id = String((r && r.player_id) || ""), bs = Number(r && r.bs_estimate) || 0; if (!id || !bs) return false;
    const t = Number(r.last_updated) || 0, o = ffs[id];
    if (o && o.t >= t && o.bs === bs) return false;
    ffs[id] = { bs, ff: Number(r.fair_fight) || 0, t }; return true;
  }
  function saveFF() {
    const ids = Object.keys(ffs); if (ids.length > 600) ids.sort((a, b) => ffs[a].t - ffs[b].t).slice(0, ids.length - 600).forEach(k => delete ffs[k]);
    LS.set("twr_ffs", ffs); ffsV++;
  }
  async function readFFCache(ids) {
    if (!ids.length || !window.indexedDB || Date.now() - ffCacheAt < 2 * 60e3) return; ffCacheAt = Date.now();
    try { if (indexedDB.databases) { const l = await indexedDB.databases(); if (!l.some(d => d.name === "FFSV3-cache")) return; } } catch (e) {}
    const db = await new Promise(res => {
      let r; try { r = indexedDB.open("FFSV3-cache"); } catch (e) { return res(null); }
      r.onupgradeneeded = () => { try { r.transaction.abort(); } catch (e) {} }; // not there: never create it
      r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
    });
    if (!db) return;
    try {
      if (!db.objectStoreNames.contains("cache")) return;
      const store = db.transaction("cache", "readonly").objectStore("cache");
      const one = k => new Promise(res => { try { const q = store.get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } });
      let n = 0;
      for (const id of ids) { const r = (await one(Number(id))) || (await one(String(id))); if (r && keepFF(r)) n++; }
      if (n) saveFF();
    } catch (e) {} finally { db.close(); }
  }
  async function loadFF(fid) {
    const f = facs[fid]; if (!f) return;
    const ids = Object.keys(f.members);
    await readFFCache(ids).catch(() => {});
    const key = ffKey(); if (!/^[A-Za-z0-9]{16}$/.test(key)) return;
    const at = "twr_ffat_" + fid; if (Date.now() - LS.get(at, 0) < 6 * 36e5) return;
    const need = ids.filter(id => !ffs[id] || Date.now() / 1000 - ffs[id].t > 3 * 86400).slice(0, 200);
    LS.set(at, Date.now()); if (!need.length) return;
    try {   // your FFScouter key goes to ffscouter.com only
      const txt = await getText(`https://ffscouter.com/api/v1/get-stats?key=${encodeURIComponent(key)}&targets=${need.join(",")}`);
      const d = txt ? JSON.parse(txt) : null;
      if (!d || d.error) { ffErr = d ? `FFScouter: ${d.error}` : "FFScouter didn't answer"; LS.set(at, Date.now() - 6 * 36e5 + 10 * 60e3); return; }
      (Array.isArray(d) ? d : Object.values(d)).forEach(keepFF); ffErr = ""; saveFF();
    } catch (e) { ffErr = "Couldn't reach ffscouter.com"; LS.set(at, Date.now() - 6 * 36e5 + 10 * 60e3); }
  }
  // ---------- Always-on log (optional) ----------
  // war.json from your GitHub repo: the same per-member, per-day hour masks, logged every 10 minutes by the GitHub job
  // even while Torn is closed. Read every 15 minutes and OR-ed into the radar's own log for that faction.
  let remote = LS.get("twr_remote", null); // { repo, got (ms), ts (s, the job's last run), war, wars, err }
  const logRepo = () => String(st.logRepo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$|\/+$/g, "");
  async function getText(url) {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.status === 404) return null; if (!r.ok) throw new Error("HTTP " + r.status); return await r.text(); }
    catch (e) {
      if (typeof window.PDA_httpGet !== "function") throw e;
      const r = await window.PDA_httpGet(url); if (Number(r.status) === 404) return null; return r.responseText;
    }
  }
  async function loadRemote() {
    const repo = logRepo(); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
    remote = LS.get("twr_remote", remote);
    if (remote && remote.repo === repo && Date.now() - remote.got < 3 * 60e3) return;
    let d = null, bad = "";
    try { const txt = await getText(`https://raw.githubusercontent.com/${repo}/main/war.json?t=${Math.floor(Date.now() / 60e3)}`); if (txt == null) bad = "none"; else d = JSON.parse(txt); }
    catch (e) { bad = "not reached"; }
    remote = { repo, got: Date.now(), ts: d ? Number(d.ts) || 0 : 0, war: (d && d.war) || null, wars: (d && d.wars) || "", err: bad || (d && d.err) || "" };
    LS.set("twr_remote", remote);
    [d && d.act, d && d.us].forEach(a => { if (a && a.fid && a.m) mergeAct(a); });
    [d && d.ser, d && d.serUs].forEach(rs => { if (rs && rs.fid && Array.isArray(rs.p)) mergeSeries(rs.fid, rs.p); });
    if (d && d.score && d.score.key && Array.isArray(d.score.p)) mergeScore(d.score.key, d.score.p);
    if (d && d.meds && d.meds.fid && d.meds.m) { const M = medsOf(d.meds.fid); Object.entries(d.meds.m).forEach(([id, a]) => (a || []).forEach(tm => noteMed(d.meds.fid, id, tm * 60, M)));
      LS.set("twr_meds_" + d.meds.fid, M); medV++; }
    acts = {};
  }
  // Adds a faction's log from the always-on log (war.json) to this phone's.
  function mergeAct(a) {
    const key = "twr_act_" + a.fid, A = LS.get(key, null) || { fid: a.fid, polls: 0, first: 0, last: 0, n: {}, m: {} };
    Object.entries(a.m).forEach(([id, days]) => {
      const r = A.m[id] || (A.m[id] = {});
      Object.entries(days).forEach(([day, v]) => { const c = r[day] || (r[day] = [0, 0]); c[0] |= Number(v[0]) || 0; c[1] |= Number(v[1]) || 0; });
      if (a.n && a.n[id]) A.n[id] = a.n[id];
    });
    const oldest = Math.floor(now() / 86400) - ACT_DAYS;
    Object.values(A.m).forEach(r => Object.keys(r).forEach(day => { if (Number(day) < oldest) delete r[day]; }));
    A.rpolls = Number(a.polls) || 0; A.rlast = Number(a.last) || 0;
    const f = Math.min(A.first || Infinity, Number(a.first) || Infinity); A.first = isFinite(f) ? f : 0;
    A.last = Math.max(A.last || 0, Number(a.last) || 0);
    LS.set(key, A);
  }
  function remoteLine(A) {
    const R = remote; if (!logRepo() || !R) return "";
    if (R.err === "none") return `<div class="m">Always-on log: not set up yet (no war.json in ${esc(R.repo)}).</div>`;
    if (R.err === "not reached") return `<div class="m">Always-on log: couldn't reach GitHub; trying again in 3 minutes.</div>`;
    const e = enemyId(), w = R.war;
    return `<div class="m">Always-on log (GitHub, checks every 2 min, saves every 10): ${R.ts ? `last check ${dur(now() - R.ts)} ago${now() - R.ts > 3600 ? " ⚠ the job hasn't run for over an hour" : ""}` : "no checks yet"}`
      + `${A && A.rpolls ? ` · ${A.rpolls} checks` : ""} · ${w ? `logging ${esc(w.name || w.id)}${w.src === "typed" ? " (from ENEMY_FACTION)" : ""}` : "no war found"}.`
      + `${R.wars && R.wars !== "ok" ? ` Its key can't see your faction's wars (${esc(R.wars)}), so give it the enemy once: on GitHub, Settings → Secrets and variables → Actions → Variables → New repository variable ENEMY_FACTION = the enemy faction's ID.` : ""}`
      + `${w && e && w.id !== e ? ` That isn't the radar's enemy (${e}), so its hours aren't shown here.` : ""}${R.err ? ` Error: ${esc(R.err)}` : ""}</div>`;
  }
  // Local hour (your phone's time zone) for a UTC hour.
  const tzShift = () => Math.round(-new Date().getTimezoneOffset() / 60);
  const hr12 = h => (h % 12 || 12) + (h < 12 ? "a" : "p");
  // Times in TCT (Torn time, UTC) or your phone's time: one switch for the whole planner.
  const tct = () => st.tz !== "local";
  const hShort = h => tct() ? String(h).padStart(2, "0") : hr12(h);
  const hLong = h => tct() ? String(h).padStart(2, "0") + ":00" : hr12(h);
  const nowHour = () => tct() ? new Date().getUTCHours() : new Date().getHours();
  // One member's [active days, seen days] for each hour 0–23 (TCT or your time).
  function hoursOf(A, id) {
    const out = Array.from({ length: 24 }, () => [0, 0]), sh = tct() ? 0 : tzShift();
    Object.values(A.m[id] || {}).forEach(([a, o]) => { for (let h = 0; h < 24; h++) if (o >> h & 1) { const L = ((h + sh) % 24 + 24) % 24; out[L][1]++; if (a >> h & 1) out[L][0]++; } });
    return out;
  }
  // Longest run of hours (wrapping past midnight) when they were seen but almost never active: { start, len } or null.
  function quietRun(loc) {
    const q = loc.map(([a, o]) => o >= 1 && a / o <= 0.2);
    if (q.every(Boolean)) return null;
    let best = null;
    for (let s0 = 0; s0 < 24; s0++) {
      if (!q[s0] || q[(s0 + 23) % 24]) continue;
      let len = 0; while (len < 24 && q[(s0 + len) % 24]) len++;
      if (!best || len > best.len) best = { start: s0, len };
    }
    return best && best.len >= 3 ? best : null;
  }
  const runText = r => r ? `${hShort(r.start)}–${hShort((r.start + r.len) % 24)}` : "";
  function quietFor(id) { const e = enemyId(); if (!e) return null; const A = actFor(e); return A.m[id] ? quietRun(hoursOf(A, id)) : null; }
  const f1 = v => v == null ? "–" : (Math.round(v * 10) / 10).toFixed(1);
  const fname = fid => fid === myFid() ? (mine && mine.name) || "Us" : (war && war.enemy && war.enemy.id === fid && war.enemy.name) || (remote && remote.war && remote.war.id === fid && remote.war.name) || "Them";
  // Members usually active in each hour: each member's share of logged days active in that hour, added up.
  function hourly(A) {
    const ids = Object.keys(A.m), per = ids.map(id => hoursOf(A, id)), out = [];
    for (let h = 0; h < 24; h++) {
      let sum = 0, n = 0; per.forEach(l => { if (l[h][1]) { sum += l[h][0] / l[h][1]; n++; } });
      out.push(ids.length && n >= Math.max(3, ids.length * 0.3) ? sum / n * ids.length : null);
    }
    return out;
  }
  const daysOf = A => A && A.last ? Math.max(0.1, Math.round((A.last - A.first) / 86400 * 10) / 10) : 0;
  // 3-hour window with the biggest (push) or smallest (turtle) lead of ours over theirs.
  function window3(U, T, best) {
    let pick = null;
    for (let h = 0; h < 24; h++) {
      const ks = [0, 1, 2].map(k => (h + k) % 24); if (ks.some(k => U[k] == null || T[k] == null)) continue;
      const u = ks.reduce((x, k) => x + U[k], 0) / 3, t = ks.reduce((x, k) => x + T[k], 0) / 3;
      if (!pick || (best ? u - t > pick.u - pick.t : u - t < pick.u - pick.t)) pick = { h, u, t };
    }
    return pick;
  }
  const tabBtn = (k, v, x, cur) => `<button type="button" data-twr="${k}" data-v="${v}"${cur === v ? ' class="on"' : ""}>${x}</button>`;
  const need = x => `<div class="m">${x}</div>`;

  // Members active in each past hour (UTC hours), from the hourly log: [minute (mid-hour), members], scaled up to the whole
  // faction when only some members were seen that hour (at least 30%).
  function hourSeries(A) {
    const ids = Object.keys(A.m), n = ids.length, cnt = {};
    ids.forEach(id => Object.entries(A.m[id]).forEach(([day, v]) => { const a = Number(v[0]) || 0, o = Number(v[1]) || 0;
      for (let h = 0; h < 24; h++) if (o >> h & 1) { const k = Number(day) * 24 + h, c = cnt[k] || (cnt[k] = [0, 0]); c[1]++; if (a >> h & 1) c[0]++; } }));
    return Object.keys(cnt).map(Number).sort((x, y) => x - y).filter(k => cnt[k][1] >= Math.max(2, n * 0.3)).map(k => [k * 60 + 30, cnt[k][0] / cnt[k][1] * n]);
  }
  function warTab(e, me) {
    const act = st.wMetric === "active", tm = Math.round(now() / 60);
    // #144 In hospital / Away: the 3rd and 4th numbers of each check (checks before 1.13.0 don't have them)
    const col = st.wMetric === "hosp" ? 2 : st.wMetric === "away" ? 3 : 1, pick = P => col === 1 ? P : P.filter(p => p.length > col).map(p => [p[0], p[col]]);
    const S = [[me, me && (act ? hourSeries(actFor(me)) : pick(serFor(me))), "#ffa726"], [e, act ? hourSeries(actFor(e)) : pick(serFor(e)), "#ef6f6c"]].filter(x => x[0]);
    const first = Math.min(...S.map(x => x[1].length ? x[1][0][0] : tm));
    const all = st.wRange === "all", from = all ? Math.min(first, tm - 60) : tm - 1440;
    const W = 336, L = 18, H = 96, top = 6;
    // 30-minute average: each point the mean of the points within 15 minutes of it.
    const smooth = P => { if (act || st.wAvg === "raw") return P; const out = []; let i = 0, j = 0, sum = 0;
      P.forEach(([t]) => { while (j < P.length && P[j][0] <= t + 15) sum += P[j++][1]; while (P[i][0] < t - 15) sum -= P[i++][1]; out.push([t, sum / (j - i)]); }); return out; };
    const lines = S.map(([fid, P, c]) => [fid, smooth(P.filter(p => p[0] >= from - 15)).filter(p => p[0] >= from), c]);
    const ymax = Math.max(2, ...lines.flatMap(x => x[1].map(p => p[1])));
    const X = t => L + (t - from) / Math.max(1, tm - from) * (W - L - 4), Y = v => top + (1 - v / ymax) * H;
    let svg = "";
    const step = ymax <= 6 ? 1 : ymax <= 12 ? 2 : 5;
    for (let v = 0; v <= ymax; v += step) svg += `<line x1="${L}" x2="${W - 4}" y1="${Y(v)}" y2="${Y(v)}" stroke="#2e343c"/><text x="${L - 4}" y="${Y(v) + 3}" fill="#9aa4b2" font-size="8" text-anchor="end">${v}</text>`;
    const sh = tct() ? 0 : tzShift() * 60, every = all && tm - from > 3 * 1440 ? 1440 : 360;
    for (let t = Math.ceil((from + sh) / every) * every - sh; t <= tm; t += every) {
      const hh = ((Math.round((t + sh) / 60) % 24) + 24) % 24, d = new Date((t + sh) * 60e3);
      svg += `<line x1="${X(t)}" x2="${X(t)}" y1="${top}" y2="${top + H}" stroke="#2a2f37"/><text x="${X(t)}" y="${top + H + 11}" fill="#9aa4b2" font-size="8" text-anchor="middle">${every === 1440 ? `${d.getUTCMonth() + 1}/${d.getUTCDate()}` : hLong(hh)}</text>`;
    }
    lines.forEach(([fid, P, c], k) => {
      let seg = [], segs = [];
      P.forEach((p, i) => { if (i && p[0] - P[i - 1][0] > (act ? 90 : 40)) { segs.push(seg); seg = []; } seg.push(`${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`); }); segs.push(seg);
      segs.filter(x => x.length).forEach(x => { svg += x.length === 1 ? `<circle cx="${x[0].split(",")[0]}" cy="${x[0].split(",")[1]}" r="1.5" fill="${c}"/>` : `<polyline points="${x.join(" ")}" fill="none" stroke="${c}" stroke-width="${k ? 1.4 : 1.8}" stroke-linejoin="round"/>`; });
    });
    const avg = P => P.length ? P.reduce((x, p) => x + p[1], 0) / P.length : null;
    const raw = S.map(([fid, P]) => P.filter(p => p[0] >= from));
    const has = raw.some(P => P.length);
    const wm = ["active", "hosp", "away"].includes(st.wMetric) ? st.wMetric : "online";
    return `<div class="hs">${tabBtn("wm", "online", "Online now", wm)}${tabBtn("wm", "active", "Active per hour", wm)}${tabBtn("wm", "hosp", "In hospital", wm)}${tabBtn("wm", "away", "Away", wm)}</div>
      <div class="hs">${tabBtn("wr", "24h", "24h", all ? "all" : "24h")}${tabBtn("wr", "all", "Everything logged", all ? "all" : "24h")}${act ? "" : `<span style="width:6px"></span>${tabBtn("wa", "avg", "30-min avg", st.wAvg === "raw" ? "raw" : "avg")}${tabBtn("wa", "raw", "Every check", st.wAvg === "raw" ? "raw" : "avg")}`}</div>
      <div class="lg">${S.map(([fid, , c]) => `<span><i style="background:${c}"></i>${esc(fname(fid))}</span>`).join("")}</div>
      ${has ? `<div class="m">${act ? "Members active in each hour (from the hourly log)" : col === 2 ? "Members in hospital at each check" : col === 3 ? "Members traveling or abroad at each check" : "Members online (any action in the last 6 minutes)"}${S.length > 1 ? ` · average ${all ? "over everything logged" : "last 24h"}: <b>${f1(avg(raw[0]))}</b> v <b>${f1(avg(raw[1]))}</b>` : ""}</div>
      <svg viewBox="0 0 ${W} ${top + H + 15}" width="100%" style="max-width:${W}px;display:block;margin:4px 0">${svg}</svg>`
        : need(col > 1 ? "No counts yet: hospital and away counts are taken from this version on, every 2 minutes during a war." : "No online counts yet: they're taken every 2 minutes during a war, here while Torn is open and around the clock by the always-on log.")}
      ${remoteLine(actFor(e))}`;
  }

  function planTab(e, me) {
    const A = actFor(me), B = actFor(e), U = hourly(A), T = hourly(B);
    if (!U.some(v => v != null) || !T.some(v => v != null))
      return need(`Needs a few checks of both factions (every 2 minutes during a war). So far: ${esc(fname(me))} ${daysOf(A)} days, ${esc(fname(e))} ${daysOf(B)} days logged.`);
    const win = (V, hi) => V.map((v, h) => [h, v]).filter(x => x[1] != null).sort((a, b) => hi ? b[1] - a[1] : a[1] - b[1]).slice(0, 3).map(([h, v]) => `${hLong(h)} <span class="m">(${f1(v)})</span>`).join(", ");
    const card = (fid, V, D, c) => `<div class="pc"><b style="color:${c}">${esc(fname(fid))}</b> <span class="m">· ${Object.keys(D.m).length} members · ${daysOf(D)} days logged</span>
      <div><b>Most active:</b> ${win(V, true)}</div><div><b>Least active:</b> ${win(V, false)}</div></div>`;
    const push = window3(U, T, true), turt = window3(U, T, false), nh = nowHour();
    const inWin = (w, h) => w && ((h - w.h + 24) % 24) < 3;
    const wcard = (w, label, c) => w ? `<div class="pc"><b>${label}</b> <b style="color:${c};font-size:15px">${hLong(w.h)}–${hLong((w.h + 3) % 24)}</b>
      <div>Usually <b style="color:#ffa726">${f1(w.u)}</b> of ours v <b style="color:#ef6f6c">${f1(w.t)}</b> of theirs active</div></div>` : "";
    const hrs = Array.from({ length: 12 }, (_, k) => (nh + k) % 24), max = Math.max(1, ...U.concat(T).filter(v => v != null));
    const cell = (v, c, w) => `<td style="background:${v == null ? "#2a2f37" : `rgba(${c},${(0.2 + 0.8 * v / max).toFixed(2)})`}${w ? `;box-shadow:inset 0 0 0 1.5px ${w}` : ""}">${v == null ? "" : f1(v)}</td>`;
    const ring = h => inWin(push, h) ? "#ffa726" : inWin(turt, h) ? "#64b5f6" : "";
    const grid = `<table class="hb"><tr><td></td>${hrs.map((h, k) => `<th${k ? "" : ' class="now"'}>${k ? hShort(h) : "now"}</th>`).join("")}</tr>
      <tr><td></td>${hrs.map((h, k) => { const st0 = w => inWin(w, h) && (!k || !inWin(w, hrs[k - 1]));
        return `<td class="tag">${st0(push) ? '<span class="pu">PUSH</span>' : st0(turt) ? '<span class="tu">TURTLE</span>' : ""}</td>`; }).join("")}</tr>
      <tr><th class="rl">Us</th>${hrs.map(h => cell(U[h], "255,167,38", ring(h))).join("")}</tr>
      <tr><th class="rl">Them</th>${hrs.map(h => cell(T[h], "239,111,108", ring(h))).join("")}</tr></table>`;
    return `<div class="m">Members usually active in each hour (${tct() ? "TCT" : "your time"}).</div>
      ${card(me, U, A, "#ffa726")}${card(e, T, B, "#ef6f6c")}
      ${wcard(push, "Best push time", "#ffa726")}${wcard(turt, "Best turtle time", "#64b5f6")}
      <div class="pc"><b>Hour by hour</b> <span class="m">· the next 12 hours</span>${grid}</div>`;
  }

  // Member rows: name, stat estimate / level, 24 hour cells, usual offline hours.
  function memberRows(A, fid, by, ours) {
    const nh = nowHour(), rate = ([a, o]) => o ? a / o : null;
    const per = Object.keys(A.m).map(id => ({ id, name: A.n[id] || id, loc: hoursOf(A, id) }));
    const lv = id => { let l = 0; Object.values(facs).forEach(f => { const m = f.members && f.members[id]; if (m && Number(m.level) > l) l = Number(m.level); }); return l; };
    per.forEach(p => { p.lv = lv(p.id); p.bs = (ffs[p.id] && ffs[p.id].bs) || 0; p.cur = rate(p.loc[nh]); });
    const name = (a, b) => String(a.name).localeCompare(String(b.name));
    const cur = p => p.cur == null ? (ours ? -1 : 2) : p.cur;
    per.sort(by === "stats" ? (a, b) => b.bs - a.bs || b.lv - a.lv || name(a, b) : by === "level" ? (a, b) => b.lv - a.lv || name(a, b)
      : by === "now" ? (a, b) => cur(b) - cur(a) || name(a, b) : (a, b) => cur(a) - cur(b));
    const col = ours ? "100,181,246" : "255,138,101";
    return `<div class="mem">` + per.map(p => {
      const cells = p.loc.map(([a, o], h) => `<i style="background:${o ? `rgba(${col},${(0.12 + 0.88 * a / o).toFixed(2)})` : "#2a2f37"}${h === nh ? ";outline:1px solid #fff" : ""}"></i>`).join("");
      const q = quietRun(p.loc);
      return `<div class="mr"><span class="nm">${esc(p.name)}${ours ? "" : medTag(fid, p.id)}</span><span class="lv">${!ours && p.bs && by !== "level" ? bsTxt(p.bs) : p.lv ? `<span class="lvl">L${p.lv}</span>` : ""}</span><span class="cells">${cells}</span><span class="q">${q ? "off " + runText(q) : ""}</span></div>`;
    }).join("") + `</div><div class="m">Brighter = more often active in that hour (${tct() ? "TCT" : "your time"}); off = their usual offline hours.</div>`;
  }

  function enemyTab(e) {
    const A = actFor(e);
    if (!A.polls && !A.rpolls) return need("Logging starts with the next check of the enemy.") + remoteLine(A);
    const T = hourly(A), nh = nowHour(), W = 336, bw = 14, H = 56, n = Object.keys(A.m).length;
    const bars = T.map((v, h) => { const y = v == null ? 0 : Math.max(2, Math.round(v / Math.max(1, n) * H));
      return `<rect x="${h * bw}" y="${H - y}" width="${bw - 2}" height="${y}" rx="2" fill="${v == null ? "#4a525e" : "#ff8a65"}"${h === nh ? ' stroke="#fff" stroke-width="1.5"' : ""}><title>${hLong(h)}: ${v == null ? "no data" : f1(v) + " active"}</title></rect>`; }).join("");
    const labels = [0, 3, 6, 9, 12, 15, 18, 21].map(h => `<text x="${h * bw + 6}" y="${H + 12}" fill="#9aa4b2" font-size="9" text-anchor="middle">${hShort(h)}</text>`).join("");
    const by = ["stats", "level", "off"].includes(st.hrsSort) ? st.hrsSort : "stats", known = Object.keys(A.m).filter(id => ffs[id] && ffs[id].bs).length;
    return `<div class="m">${esc(fname(e))} · members active by hour · ${daysOf(A)} days logged · ${A.polls + (A.rpolls || 0)} checks</div>
      <svg viewBox="0 0 ${W} ${H + 15}" width="100%" style="max-width:${W}px;display:block;margin:4px 0">${bars}${labels}</svg>
      ${remoteLine(A)}
      <div class="hs"><span class="m">Sort:</span>${tabBtn("hsort", "stats", "Stats", by)}${tabBtn("hsort", "level", "Level", by)}${tabBtn("hsort", "off", "Offline now", by)}</div>
      <div class="m">${known ? `Stats: ${known} of ${n} estimated by FF Scouter` : "No stat estimates yet: open the enemy's faction page with FF Scouter on, or add your FFScouter key in ⚙"}${ffErr ? ` · ${esc(ffErr)}` : ""}</div>
      ${memberRows(A, e, by, false)}`;
  }

  // #115 Revive list: your members in hospital with revives turned on, soonest out first (from the last check of your
  // faction). Each links to their profile, where you press Revive yourself.
  function reviveCard(me) {
    const f = facs[me]; if (!f) return "";
    const t = now(), H0 = Object.values(f.members).filter(m => m.state === "Hospital" && m.until > t), R = H0.filter(m => m.rev).sort((a, b) => a.until - b.until);
    const ago = Math.max(0, Math.round((t - f.at) / 60));
    const rows = R.map(m => `<tr><td>${esc(m.name)} [${m.level}]</td><td>${short(m.until - t)}</td><td class="m">${esc(String(m.det || "").slice(0, 40))}</td><td><a href="https://www.torn.com/profiles.php?XID=${m.id}">Profile</a></td></tr>`).join("");
    return `<div class="pc"><b>Revive list</b> <span class="m">· ${R.length} of ${H0.length} in hospital can be revived · checked ${ago < 1 ? "just now" : ago + " min ago"}</span>
      ${R.length ? `<table class="st"><tr><th>Member</th><th>Out in</th><th>Why</th><th></th></tr>${rows}</table>` : `<div class="m">Nobody to revive right now.</div>`}</div>`;
  }
  function oursTab(me) {
    const A = actFor(me); if (!A.polls && !A.rpolls) return reviveCard(me) + need("Your faction is checked every 2 minutes during a war (or while one is coming), here while Torn is open and around the clock by the always-on log. Its hours fill in from there.");
    const by = st.ourSort === "level" ? "level" : "now";
    return `${reviveCard(me)}<div class="m">${esc(fname(me))} · ${Object.keys(A.m).length} members · ${daysOf(A)} days logged · ${A.polls + (A.rpolls || 0)} checks</div>
      <div class="hs"><span class="m">Sort:</span>${tabBtn("osort", "now", "Active now", by)}${tabBtn("osort", "level", "Level", by)}</div>
      ${memberRows(A, me, by, true)}`;
  }

  function covTab(e, me) {
    const A = actFor(me), U = hourly(A), T = hourly(actFor(e));
    if (!U.some(v => v != null)) return need("Needs a few checks of your own faction (every 2 minutes during a war).");
    const W = 336, bw = 14, H = 60, max = Math.max(1, ...U.concat(T).filter(v => v != null)), nh = nowHour();
    let bars = "";
    U.forEach((u, h) => { const t = T[h], yu = u == null ? 0 : Math.max(1, u / max * H), yt = t == null ? 0 : Math.max(1, t / max * H);
      bars += `<rect x="${h * bw}" y="${H - yu}" width="6" height="${yu}" rx="1" fill="#ffa726"><title>${hLong(h)}: us ${f1(u)}</title></rect><rect x="${h * bw + 6}" y="${H - yt}" width="6" height="${yt}" rx="1" fill="#ef6f6c"><title>${hLong(h)}: them ${f1(t)}</title></rect>`
        + (h === nh ? `<rect x="${h * bw - 1}" y="0" width="${bw}" height="${H}" fill="none" stroke="#fff" stroke-width="1"/>` : ""); });
    const labels = [0, 3, 6, 9, 12, 15, 18, 21].map(h => `<text x="${h * bw + 6}" y="${H + 12}" fill="#9aa4b2" font-size="9" text-anchor="middle">${hShort(h)}</text>`).join("");
    const ids = Object.keys(A.m), loc = {}; ids.forEach(id => { loc[id] = hoursOf(A, id); });
    const who = h => ids.map(id => [id, loc[id][h]]).filter(([, x]) => x[1] && x[0] / x[1] >= 0.3).sort((a, b) => b[1][0] / b[1][1] - a[1][0] / a[1][1]).slice(0, 4)
      .map(([id, x]) => `${esc(A.n[id] || id)} <span class="m">${Math.round(x[0] / x[1] * 100)}%</span>`).join(", ") || '<span class="m">nobody regularly</span>';
    const thin = U.map((v, h) => [h, v]).filter(x => x[1] != null).sort((a, b) => a[1] - b[1]).slice(0, 3);
    const push = window3(U, T, true);
    return `<div class="lg"><span><i style="background:#ffa726"></i>${esc(fname(me))}</span><span><i style="background:#ef6f6c"></i>${esc(fname(e))}</span></div>
      <svg viewBox="0 0 ${W} ${H + 15}" width="100%" style="max-width:${W}px;display:block;margin:4px 0">${bars}${labels}</svg>
      <div class="pc"><b>Fewest of us on</b>${thin.map(([h, v]) => `<div>${hLong(h)} <span class="m">(${f1(v)} v ${f1(T[h])})</span> · usually on: ${who(h)}</div>`).join("")}</div>
      ${push ? `<div class="pc"><b>Push window ${hLong(push.h)}–${hLong((push.h + 3) % 24)}</b>${[0, 1, 2].map(k => (push.h + k) % 24).map(h => `<div>${hLong(h)} · usually on: ${who(h)}</div>`).join("")}</div>` : ""}
      <div class="m">% = share of logged days they were active in that hour.</div>`;
  }

  // ---------- Score tab ----------
  const fmtN = n => Math.round(n).toLocaleString();
  const when = tm => { const d = new Date(tm * 60e3); const h = tct() ? d.getUTCHours() : d.getHours(), mi = tct() ? d.getUTCMinutes() : d.getMinutes();
    const day = (tct() ? d.getUTCDate() : d.getDate()) !== (tct() ? new Date().getUTCDate() : new Date().getDate()) ? ` ${(tct() ? d.getUTCMonth() : d.getMonth()) + 1}/${tct() ? d.getUTCDate() : d.getDate()}` : "";
    return (tct() ? `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}` : new Date(tm * 60e3).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) + day; };
  function scoreTab() {
    if (!war || war.none || !war.enemy) return need("No war right now.");
    if (war.kind !== "ranked") return need("Score and pace are for ranked wars.");
    if (!war.start || war.start > now()) return need(`The war starts in ${dur(war.start - now())}; the score shows from then.`);
    const tm = Math.round(now() / 60), S = scoreFor(wkey()).slice(), cur = [tm, Number(war.score.me) || 0, Number(war.score.them) || 0, Number(war.target) || 0];
    if (!S.length || S[S.length - 1][0] < tm - 1) S.push(cur);
    const T0 = Math.max(Number(war.target) || 0, ...S.map(p => Number(p[3]) || 0)), sm = Math.round(war.start / 60);
    const req = t => { const h = (t - sm) / 60; return h <= 24 ? T0 : Math.max(0, T0 * (1 - 0.01 * Math.floor(h - 24))); };
    const L = S[S.length - 1], lead = L[1] - L[2];
    const back = S.slice().reverse().find(p => p[0] <= tm - 180) || S[0], hrs = Math.max(0.25, (L[0] - back[0]) / 60);
    const rU = (L[1] - back[1]) / hrs, rT = (L[2] - back[2]) / hrs, rL = rU - rT;
    let endAt = null, win = 0;
    for (let t = tm; t <= sm + 123 * 60; t += 10) { const l = lead + rL * (t - tm) / 60; if (T0 && Math.abs(l) >= req(t)) { endAt = t; win = Math.sign(l) || Math.sign(lead); break; } }
    // Chart: the lead, and the lead needed (either way), from the start to now (and the projection, up to 12 hours ahead).
    const x1 = Math.max(tm + 60, Math.min(endAt || tm + 720, tm + 720)), W = 336, LM = 30, H = 110, top = 6;
    const ymax = Math.max(10, T0, ...S.map(p => Math.abs(p[1] - p[2])));
    const X = t => LM + (t - sm) / Math.max(1, x1 - sm) * (W - LM - 4), Y = v => top + (1 - (v + ymax) / (2 * ymax)) * H;
    let svg = `<line x1="${LM}" x2="${W - 4}" y1="${Y(0)}" y2="${Y(0)}" stroke="#4a525e"/>`;
    [ymax, ymax / 2, -ymax / 2, -ymax].forEach(v => { svg += `<text x="${LM - 4}" y="${Y(v) + 3}" fill="#9aa4b2" font-size="8" text-anchor="end">${v > 0 ? "+" : ""}${fmtN(v)}</text>`; });
    const reqPts = []; for (let t = sm; t <= x1; t += 30) reqPts.push([t, req(t)]);
    svg += `<polyline points="${reqPts.map(([t, v]) => `${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="#7ddc8f" stroke-dasharray="4 3" stroke-width="1.2"/>`
      + `<polyline points="${reqPts.map(([t, v]) => `${X(t).toFixed(1)},${Y(-v).toFixed(1)}`).join(" ")}" fill="none" stroke="#ef6f6c" stroke-dasharray="4 3" stroke-width="1.2"/>`;
    svg += `<polyline points="${S.map(p => `${X(p[0]).toFixed(1)},${Y(p[1] - p[2]).toFixed(1)}`).join(" ")}" fill="none" stroke="#ffa726" stroke-width="1.8"/>`;
    svg += `<line x1="${X(tm)}" x2="${X(x1)}" y1="${Y(lead)}" y2="${Y(lead + rL * (x1 - tm) / 60)}" stroke="#ffa726" stroke-dasharray="2 3" stroke-width="1.2"/>`;
    for (let t = Math.ceil(sm / 360) * 360; t <= x1; t += 360) svg += `<text x="${X(t)}" y="${top + H + 11}" fill="#9aa4b2" font-size="8" text-anchor="middle">${hLong(((tct() ? Math.round(t / 60) : Math.round(t / 60) + tzShift()) % 24 + 24) % 24)}</text>`;
    const needNow = req(tm), drop = (tm - sm) / 60 > 24 ? `drops ${fmtN(T0 * 0.01)} an hour` : `drops ${fmtN(T0 * 0.01)} an hour from ${when(sm + 24 * 60)}`;
    const verdict = endAt ? `${win > 0 ? "<b style=\"color:#7ddc8f\">You win</b>" : "<b style=\"color:#ef6f6c\">They win</b>"} in about ${dur((endAt - tm) * 60)} (around ${when(endAt)})`
      : "No end in sight at this pace";
    return `<div class="pc"><b>Score</b> <b style="color:#ffa726">${fmtN(L[1])}</b> – <b style="color:#ef6f6c">${fmtN(L[2])}</b> · lead <b>${lead >= 0 ? "+" : ""}${fmtN(lead)}</b>
        <div>Lead needed now: <b>${fmtN(needNow)}</b> <span class="m">(started at ${fmtN(T0)}; ${drop})</span></div>
        <div>Last ${hrs < 2.9 ? dur(hrs * 3600) : "3h"}: you <b>+${fmtN(rU)}</b>/h · them <b>+${fmtN(rT)}</b>/h · lead ${rL >= 0 ? "+" : ""}${fmtN(rL)}/h</div>
        <div>At this pace: ${verdict}</div></div>
      <div class="lg"><span><i style="background:#ffa726"></i>Lead (yours +)</span><span><i style="background:#7ddc8f"></i>You win</span><span><i style="background:#ef6f6c"></i>They win</span></div>
      <svg viewBox="0 0 ${W} ${top + H + 15}" width="100%" style="max-width:${W}px;display:block;margin:4px 0">${svg}</svg>
      <div class="m">Dashed lines: the lead needed (it drops 1% of the starting target each hour after 24 hours). Dotted: this pace ahead.</div>`;
  }

  // ---------- Hit list tab ----------
  function hitTab(e) {
    const f = facs[e]; if (!f) return need("Waiting for the first check of the enemy.");
    const A = actFor(e), nh = nowHour(), rate = x => x && x[1] ? x[0] / x[1] : null, by = st.hitSort === "ff" ? "ff" : "soon";
    const list = Object.values(f.members).filter(m => m.state === "Okay").map(m => {
      const id = String(m.id), loc = A.m[id] ? hoursOf(A, id) : null, r = k => loc ? rate(loc[(nh + k) % 24]) : null;
      const soon = loc ? Math.max(0.5 * (r(0) || 0), r(1) || 0, r(2) || 0) : 0, next = loc ? [1, 2, 3, 4, 5, 6].find(k => (r(k) || 0) >= 0.4) : null;
      return { m, id, soon, next, on: m.on === "Online", ff: (ffs[id] && ffs[id].ff) || 0, bs: (ffs[id] && ffs[id].bs) || 0 };
    });
    if (!list.length) return need("Nobody on their side is in Torn and attackable right now.");
    list.sort(by === "ff" ? (a, b) => a.on - b.on || b.ff - a.ff || b.soon - a.soon : (a, b) => a.on - b.on || b.soon - a.soon || b.ff - a.ff);
    return `<div class="hs"><span class="m">Order:</span>${tabBtn("hsrt", "soon", "Coming online", by)}${tabBtn("hsrt", "ff", "Fair fight", by)}</div>
      <div class="m">In Torn and attackable now. ${by === "soon" ? "Most likely to come online in the next 2 hours first: hit them now and they come online in hospital." : "Highest fair fight first (more respect per hit)."} Online ones last.</div>
      <table class="st"><tr><th>Name</th><th>Stats</th><th>FF</th><th>Next 2h</th><th></th></tr>${list.map(x => `<tr${x.on ? ' class="dim"' : ""}>
        <td class="nm">${esc(x.m.name)}${listMark(x.id)}${medTag(e, x.id)}${listNote(x.id)}</td><td>${x.bs ? bsTxt(x.bs) : `<span class="m">L${x.m.level || "?"}</span>`}</td><td>${x.ff ? x.ff.toFixed(2) : "–"}</td>
        <td>${x.on ? "online" : `${Math.round(x.soon * 100)}%${x.next ? ` <span class="m">~${hLong((nh + x.next) % 24)}</span>` : ""}`}</td><td><a href="${attackUrl(x.m.id)}">Attack</a></td></tr>`).join("")}</table>
      <div class="m">Next 2h = share of logged days they were active then; ~ = the next hour they're usually on. 💊 = times they left hospital early.</div>`;
  }

  // ---------- Summary tab ----------
  let arch = { at: 0, idx: null, files: {}, busy: false };
  async function loadArch() {
    const repo = logRepo(); if (!repo || arch.busy || Date.now() - arch.at < 30 * 60e3) return;
    arch.busy = true; arch.at = Date.now();
    try { const t = await getText(`https://raw.githubusercontent.com/${repo}/main/wars/index.json?t=${Math.floor(Date.now() / 60e3)}`); arch.idx = t ? JSON.parse(t) : []; } catch (e) { arch.idx = []; }
    arch.busy = false; arch.v = (arch.v || 0) + 1;
  }
  async function loadArchFile(f) {
    const repo = logRepo(); if (!repo || arch.files[f] !== undefined) return; arch.files[f] = null;
    try { const t = await getText(`https://raw.githubusercontent.com/${repo}/main/wars/${f}`); arch.files[f] = t ? JSON.parse(t) : false; } catch (e) { arch.files[f] = false; }
    arch.v = (arch.v || 0) + 1;
  }
  // Your faction's recent ranked wars from Torn, newest first: [{ wid, start, end, target, winner, f: { id: { name, score } } }]
  function normRW(d) {
    const R = d && d.rankedwars; if (!R) return [];
    const L = Array.isArray(R) ? R : Object.entries(R).map(([id, x]) => Object.assign({ id: Number(id) }, x));
    return L.map(x => {
      const w = x.war || x, F = {}, fs = Array.isArray(x.factions) ? x.factions : Object.entries(x.factions || {}).map(([id, f]) => Object.assign({ id: Number(id) }, f));
      fs.forEach(f => { F[Number(f.id)] = { name: f.name || "", score: Number(f.score) || 0 }; });
      const win = w.winner && typeof w.winner === "object" ? Number(w.winner.id) : Number(w.winner) || 0;
      return { wid: Number(x.id || x.war_id) || 0, start: Number(w.start) || 0, end: Number(w.end) || 0, target: Number(w.target) || 0, winner: win, f: F };
    }).filter(x => x.wid && x.start).sort((a, b) => b.start - a.start).slice(0, 10);
  }
  let rwsBusy = false;
  async function loadRws() {
    const c = LS.get("twr_rws", null); if (rwsBusy || (c && Date.now() - c.at < 30 * 60e3)) return;
    rwsBusy = true; let L = [];
    try { L = normRW(await api("v2/faction/rankedwars")); } catch (e) {}
    if (!L.length) try { L = normRW(await api("faction/?selections=rankedwars")); } catch (e) {}
    LS.set("twr_rws", { at: Date.now(), L }); rwsBusy = false; arch.v = (arch.v || 0) + 1;
  }
  const rwWar = x => { const me = myFid(), eid = Number(Object.keys(x.f).find(id => Number(id) !== me)) || 0;
    return { kind: "ranked", wid: x.wid, enemy: { id: eid, name: (x.f[eid] || {}).name || String(eid) }, start: x.start, end: x.end, target: x.target, winner: x.winner,
      score: { me: (x.f[me] || {}).score || 0, them: (x.f[eid] || {}).score || 0 } }; };
  // Did this phone log anything during the war: online hours (either side), your faction's attacks, or the score?
  function logged(w) {
    if (!w || !w.enemy || !w.start) return false;
    const s0 = w.start, e0 = w.end && w.end <= now() ? w.end : now();
    const seen = L => !!L && Object.values(L.m || {}).some(r => Object.entries(r || {}).some(([day, v]) => {
      const b = Number(v && v[1]) || 0; if (!b) return false;
      for (let h = 0; h < 24; h++) if (b >> h & 1) { const t = (Number(day) * 24 + h) * 3600; if (t + 3600 > s0 && t < e0) return true; }
      return false; }));
    const me = myFid(), A = attFor(keyOf(w));
    return seen(actFor(w.enemy.id)) || (!!me && seen(actFor(me))) || !!(A && A.n) || scoreFor(keyOf(w)).length > 0;
  }
  // A finished war: Torn's report, and your faction's attacks caught up.
  const pastWar = w => { if (!w || !w.end || w.end > now()) return; if (w.wid && w.end <= now() - 300) loadReport(w.wid); pollAttacks(w).catch(() => {}); };
  let rwrBusy = {};
  async function loadReport(wid) {
    if (!wid || (rwrBusy[wid] && Date.now() - rwrBusy[wid] < 10 * 60e3) || LS.get("twr_rwr_" + wid, null)) return; rwrBusy[wid] = Date.now();
    for (const path of [`v2/faction/${wid}/rankedwarreport`, `v2/torn/${wid}/rankedwarreport`, `torn/${wid}?selections=rankedwarreport`]) {
      try { const d = await api(path); if (d && d.rankedwarreport && d.rankedwarreport.factions) { LS.set("twr_rwr_" + wid, d.rankedwarreport); arch.v = (arch.v || 0) + 1; return; } } catch (e) {}
    }
  }
  // Torn's ranked war report: { winner, us: {id: {name, attacks, score}}, them: {...} }
  function parseReport(r, me, e) {
    if (!r || !r.factions) return null;
    const F = Array.isArray(r.factions) ? r.factions : Object.entries(r.factions).map(([id, f]) => Object.assign({ id: Number(id) }, f));
    const mem = f => { const M = {}, L = Array.isArray(f && f.members) ? f.members : Object.entries((f && f.members) || {}).map(([id, m]) => Object.assign({ id: Number(id) }, m));
      L.forEach(m => { M[String(m.id)] = { name: m.name, attacks: Number(m.attacks) || 0, score: Number(m.score) || 0 }; }); return M; };
    const fu = F.find(f => Number(f.id) === me), ft = F.find(f => Number(f.id) === e) || F.find(f => Number(f.id) !== me);
    const W0 = r.winner != null ? r.winner : r.war && r.war.winner, wn = W0 && typeof W0 === "object" ? Number(W0.id) : Number(W0) || 0;
    return { winner: wn, us: mem(fu), them: mem(ft), su: fu ? Number(fu.score) || 0 : null, sth: ft ? Number(ft.score) || 0 : null };
  }
  function localWar(w) {
    const k = keyOf(w), me = myFid();
    pastWar(w);
    return { w, mine: me, us: me ? actFor(me) : null, them: actFor(w.enemy.id), score: scoreFor(k), meds: medsOf(w.enemy.id), att: attFor(k), report: w.wid ? LS.get("twr_rwr_" + w.wid, null) : null };
  }
  function archWar(F) {
    const w = F.war || {}; w.enemy = w.enemy || { id: w.id, name: w.name }; pastWar(w);
    return { w, mine: (F.us && F.us.fid) || myFid(), us: F.us, them: F.act, score: (F.score && F.score.p) || [], meds: (F.meds && F.meds.m) || {}, att: attFor(keyOf(w)), report: F.report || (w.wid ? LS.get("twr_rwr_" + w.wid, null) : null) };
  }
  function sumTab() {
    loadArch();
    const opts = [], lw = LS.get("twr_lastwar", null);
    if (warLive()) opts.push(["cur", `This war: ${fname(war.enemy.id)}`, keyOf(war)]);
    if (lw && lw.enemy && logged(lw)) opts.push(["last", `Last war: ${lw.enemy.name || lw.enemy.id}`, keyOf(lw)]);
    (arch.idx || []).forEach(x => { if (!opts.some(o => o[2] === x.key)) opts.push([x.file, `${x.date} vs ${x.name || x.enemy}`, x.key]); });
    loadRws();
    const rws = ((LS.get("twr_rws", null) || {}).L || []).filter(x => x.end && x.end <= now()).map(rwWar).filter(logged);
    rws.forEach(w => { const k = keyOf(w); if (!opts.some(o => o[2] === k)) opts.push(["rw:" + w.wid, `${new Date(w.start * 1000).toISOString().slice(0, 10)} vs ${w.enemy.name}`, k]); });
    if (!opts.length) return need(rwsBusy ? "Loading your faction's wars…" : "Nothing to sum up yet: it fills in once a war starts. Finished wars are kept in your repo's wars folder.");
    const sel = opts.some(o => o[0] === st.sumSel) ? st.sumSel : opts[0][0];
    const pick = `<div class="hs"><select data-twr-f="sumSel" style="width:auto;max-width:100%">${opts.map(([v, x]) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></div>`;
    let D = null;
    if (sel === "cur") D = localWar(war); else if (sel === "last") D = localWar(lw);
    else if (sel.startsWith("rw:")) D = localWar(rws.find(w => "rw:" + w.wid === sel));
    else { const F = arch.files[sel]; if (F === undefined) loadArchFile(sel); if (F) D = archWar(F); else return pick + need(F === false ? "Couldn't load that war from GitHub." : "Loading…"); }
    return pick + sumHTML(D);
  }
  function sumHTML(D) {
    const w = D.w, start = w.start || 0, ended = !!(w.end && w.end <= now()), end = ended ? w.end : now();
    const S = D.score || [], L = S[S.length - 1], rp = parseReport(D.report, D.mine, w.enemy.id);
    const su = rp && rp.su != null ? rp.su : L ? L[1] : (w.score && w.score.me) || 0, sth = rp && rp.sth != null ? rp.sth : L ? L[2] : (w.score && w.score.them) || 0;
    const wn = (rp && rp.winner) || (ended && Number(w.winner)) || 0;
    const res = wn ? (wn === D.mine ? '<b style="color:#7ddc8f">You won</b>' : '<b style="color:#ef6f6c">They won</b>') : ended ? "Ended" : "Ongoing";
    const hrsOn = (Lg, id) => { let n = 0; Object.entries((Lg && Lg.m && Lg.m[id]) || {}).forEach(([day, v]) => { const a = Number(v[0]) || 0;
      for (let h = 0; h < 24; h++) if (a >> h & 1) { const t = (Number(day) * 24 + h) * 3600; if (t + 3600 > start && t < end) n++; } }); return n; };
    const A = D.att, am = (A && A.m) || {};
    const ids = new Set([...Object.keys((D.us && D.us.n) || {}), ...Object.keys(am), ...(rp ? Object.keys(rp.us) : [])]);
    const ours = [...ids].map(id => { const a = am[id], r = rp && rp.us[id];
      const z = A && A.n ? 0 : null;
      return { name: (D.us && D.us.n && D.us.n[id]) || (a && a.n) || (r && r.name) || id, on: hrsOn(D.us, id), h: a ? a.h : r ? r.attacks : z, c: a ? a.c : z, g: a ? a.g : z, l: a ? a.l : z, sc: r ? r.score : null }; });
    const net = x => (x.g || 0) - (x.l || 0);
    ours.sort((a, b) => (A ? net(b) - net(a) : (b.sc || 0) - (a.sc || 0)) || b.on - a.on || String(a.name).localeCompare(String(b.name)));
    const tids = new Set([...Object.keys((D.them && D.them.n) || {}), ...(rp ? Object.keys(rp.them) : [])]);
    const theirs = [...tids].map(id => { const r = rp && rp.them[id];
      return { name: (D.them && D.them.n && D.them.n[id]) || (r && r.name) || id, on: hrsOn(D.them, id), h: r ? r.attacks : null, sc: r ? r.score : null, md: ((D.meds && D.meds[id]) || []).filter(tm => tm * 60 >= start && tm * 60 <= end).length }; });
    theirs.sort((a, b) => (b.sc || 0) - (a.sc || 0) || b.on - a.on);
    const n1 = v => v == null ? "–" : (Math.round(v * 10) / 10).toLocaleString(), sum = (a, k) => a.reduce((x, y) => x + (y[k] || 0), 0);
    const hasA = !!(A && A.n), hasR = !!rp;
    const ourTable = `<div class="tw"><table class="st"><tr><th>Name</th><th>On h</th>${hasA || hasR ? "<th>Hits</th>" : ""}${hasA ? "<th>Chain</th><th>+Resp</th><th>−Resp</th><th>Net</th>" : ""}${hasR ? "<th>Score</th>" : ""}</tr>`
      + ours.map(x => `<tr><td class="nm">${esc(x.name)}</td><td>${x.on}</td>${hasA || hasR ? `<td>${x.h == null ? "–" : x.h}</td>` : ""}${hasA ? `<td>${x.c || 0}</td><td>${n1(x.g)}</td><td>${n1(x.l)}</td><td><b>${n1(net(x))}</b></td>` : ""}${hasR ? `<td>${n1(x.sc)}</td>` : ""}</tr>`).join("")
      + `<tr class="tot"><td>Total</td><td>${sum(ours, "on")}</td>${hasA || hasR ? `<td>${sum(ours, "h")}</td>` : ""}${hasA ? `<td>${sum(ours, "c")}</td><td>${n1(sum(ours, "g"))}</td><td>${n1(sum(ours, "l"))}</td><td><b>${n1(sum(ours, "g") - sum(ours, "l"))}</b></td>` : ""}${hasR ? `<td>${n1(sum(ours, "sc"))}</td>` : ""}</tr></table></div>`;
    const theirTable = `<div class="tw"><table class="st"><tr><th>Name</th><th>On h</th>${hasR ? "<th>Hits</th><th>Score</th>" : ""}<th>💊</th></tr>`
      + theirs.map(x => `<tr><td class="nm">${esc(x.name)}</td><td>${x.on}</td>${hasR ? `<td>${x.h}</td><td>${n1(x.sc)}</td>` : ""}<td>${x.md || ""}</td></tr>`).join("")
      + `<tr class="tot"><td>Total</td><td>${sum(theirs, "on")}</td>${hasR ? `<td>${sum(theirs, "h")}</td><td>${n1(sum(theirs, "sc"))}</td>` : ""}<td>${sum(theirs, "md") || ""}</td></tr></table></div>`;
    const note = hasA ? (A.err ? `Your faction's attacks: ${esc(A.err)} (${A.n} read so far).` : `From ${A.n} of your faction's attacks, read on this phone.`)
      : A && A.err ? `Hits, chain hits and respect: ${esc(A.err)}; your leader can give your position faction API access.` : "Hits, chain hits and respect come from your faction's attacks, read during the war while Torn is open (needs faction API access).";
    return `<div class="pc"><b>vs ${esc(w.enemy.name || fname(w.enemy.id))}</b> <span class="m">· ${esc(w.kind || "war")} · ${start ? when(Math.round(start / 60)) : "?"} → ${ended ? when(Math.round(end / 60)) : "now"} (${dur(end - start)})</span>
        <div>${res} · score <b style="color:#ffa726">${fmtN(su)}</b> – <b style="color:#ef6f6c">${fmtN(sth)}</b> · lead ${su - sth >= 0 ? "+" : ""}${fmtN(su - sth)}</div></div>
      <div class="pc"><b style="color:#ffa726">${esc(fname(D.mine))}</b> <span class="m">· On h = hours they were active during the war</span>${ourTable}<div class="m">${note}${hasR ? " Score = war score from Torn's war report." : ended && w.wid ? " Torn's war report adds each member's war score shortly after the end." : ""}</div></div>
      <div class="pc"><b style="color:#ef6f6c">${esc(w.enemy.name || fname(w.enemy.id))}</b>${theirTable}<div class="m">💊 = times they left hospital early.</div></div>`;
  }

  const TABS = [["war", "War"], ["score", "Score"], ["plan", "Plan"], ["hits", "Hit list"], ["enemy", "Enemy"], ["ours", "Ours"], ["cov", "Coverage"], ["sum", "Summary"], ["settings", "⚙ Settings"]];
  function plannerHTML() {
    const tab = TABS.some(([v]) => v === st.tab) ? st.tab : "war", e = enemyId(), me = myFid();
    const head = `<div class="tabs">${TABS.map(([v, x]) => tabBtn("tab", v, x, tab)).join("")}</div>`;
    if (tab === "settings") return head;
    if (tab === "sum") return head + sumTab();
    if (!e) return head + need("No war enemy yet. Logging starts when your faction gets a war.");
    const body = tab === "score" ? scoreTab() : tab === "hits" ? hitTab(e) : tab === "enemy" || !me ? enemyTab(e) : tab === "war" ? warTab(e, me) : tab === "plan" ? planTab(e, me) : tab === "ours" ? oursTab(me) : covTab(e, me);
    return head + body;
  }

  // ---------- Push / turtle reminders (off by default) ----------
  let remC = null, remEl = null;
  function reminders() {
    const kind = ["push", "turtle", "both"].includes(st.rem) ? st.rem : "off";
    const drop = () => { if (remEl) { remEl.remove(); remEl = null; } };
    if (kind === "off" || !warLive()) return drop();
    if (!remC || Date.now() - remC.at > 10 * 60e3 || remC.tz !== st.tz) {
      const me = myFid(), e = enemyId(); if (!me || !e) return drop();
      const U = hourly(actFor(me)), T = hourly(actFor(e)); remC = { at: Date.now(), tz: st.tz, push: window3(U, T, true), turt: window3(U, T, false) };
    }
    const d = new Date(), hh = tct() ? d.getUTCHours() : d.getHours(), mm = tct() ? d.getUTCMinutes() : d.getMinutes(), lead = Math.max(1, Math.min(180, Number(st.remMin) || 15));
    let show = null;
    [["push", remC.push, "Push"], ["turtle", remC.turt, "Turtle"]].forEach(([k, w, label]) => {
      if (!w || show || (kind !== "both" && kind !== k)) return;
      const until = ((w.h * 60 - (hh * 60 + mm)) % 1440 + 1440) % 1440, started = 1440 - until;
      if (!((until > 0 && until <= lead) || started <= 10)) return;
      const key = `${k}:${Math.round((Date.now() + (until <= lead ? until : -started) * 60e3) / 36e5)}`;
      if ((st.remClosed || []).includes(key)) return;
      show = { key, html: `⏱ <b>${label} window</b> ${hLong(w.h)}–${hLong((w.h + 3) % 24)} ${until <= lead && until > 0 ? `starts in ${until} min` : "has started"} · usually ${f1(w.u)} of ours v ${f1(w.t)} of theirs active` };
    });
    if (!show) return drop();
    if (!bans || !bans.isConnected) { bans = document.createElement("div"); bans.className = "twr-bans"; document.body.appendChild(bans); }
    if (!remEl || !remEl.isConnected) { remEl = document.createElement("div"); remEl.className = "twr-ban twr-rem"; bans.appendChild(remEl); }
    if (remEl.dataset.k !== show.key + show.html) {
      remEl.dataset.k = show.key + show.html; remEl.innerHTML = `<span>${show.html}</span><button type="button" aria-label="Close">×</button>`;
      remEl.querySelector("button").onclick = () => { Object.assign(st, LS.get("twr_cfg", {})); st.remClosed = (st.remClosed || []).concat(show.key).slice(-20); save(); drop(); };
    }
  }
  async function pollPerson(id) {
    const d = await api(`user/${id}?selections=profile`);
    const s = d.status || {};
    props[id] = { pi: /private island/i.test(d.property || ""), at: now() }; LS.set("twr_props", props);
    people[id] = { id, name: d.name, level: d.level, state: s.state || "", desc: s.description || "", until: Number(s.until) || 0, at: now(),
      fid: (d.faction && d.faction.faction_id) || 0 };
    Object.keys(people).sort((a, b) => people[b].at - people[a].at).slice(30).forEach(k => delete people[k]);
    LS.set("twr_people", people);
  }
  // Where they live (only the property type is needed), for anyone on a timed flight. Once a week per player.
  async function checkHomes() {
    const need = Object.keys(trips).filter(id => trips[id].dep && (!props[id] || now() - props[id].at > 7 * 86400)).slice(0, 5);
    for (const id of need) {
      const d = await api(`user/${id}?selections=profile`);
      props[id] = { pi: /private island/i.test(d.property || ""), at: now() };
    }
    if (need.length) {
      Object.keys(props).sort((a, b) => props[b].at - props[a].at).slice(300).forEach(k => delete props[k]);
      LS.set("twr_props", props);
    }
  }
  // Freshest status known for a player, from any faction list or single profile.
  function who(id) {
    let best = null;
    Object.values(facs).forEach(f => { const m = f.members[id]; if (m && (!best || f.at > best.at)) best = Object.assign({ at: f.at }, m); });
    const p = people[id]; if (p && (!best || p.at > best.at)) best = p;
    return best && now() - best.at < 15 * 60 ? best : null;
  }

  // ---------- Which page are we on ----------
  const page = () => {
    const h = location.href;
    if (/profiles\.php/.test(h)) return { kind: "profile", id: qp("XID") };
    if (/factions\.php/.test(h) && /step=profile/.test(h)) return { kind: "faction", fid: qp("ID") };
    if (/factions\.php/.test(h) && /war/i.test(h)) return { kind: "war" };
    if (/factions\.php/.test(h) && /step=your/.test(h)) return { kind: "mine" };
    return { kind: "other" };
  };

  // ---------- Polling ----------
  // Polls whatever the page needs, plus the war enemy while the radar is on. One shared timestamp per
  // faction means several open tabs don't each make the same call.
  let busy = false;
  // Every Torn tab (and every reopen of the app) runs its own copy of the radar, all sharing localStorage.
  // Re-read it before each check, so a tab that's been open for a while never overwrites newer data
  // (flight timers, stars) with its own old copy.
  function syncLS() {
    const re = (obj, key) => { const v = LS.get(key, {}); Object.keys(obj).forEach(k => delete obj[k]); Object.assign(obj, v); };
    re(facs, "twr_facs"); re(trips, "twr_trips"); re(props, "twr_props"); re(people, "twr_people");
    Object.assign(st, LS.get("twr_cfg", {}));
    war = LS.get("twr_war", war); mine = LS.get("twr_mine", mine); acts = {};
  }
  async function cycle() {
    if (busy || document.visibilityState === "hidden") return;
    busy = true; err = "";
    syncLS();
    try {
      if (st.on && st.offAt && Date.now() > st.offAt) { st.on = false; save(); }
      if (mode() === "off") throw "sleep";                                   // no calls at all
      // Wars only: is there a war? Every 30 minutes (every 5 on the war page). Nothing else until there is.
      if (mode() === "war") await loadWar(false, warLive() ? 2 * 60e3 : page().kind === "war" ? 5 * 60e3 : 30 * 60e3);
      if (!active()) { await lastAttacks(); throw "sleep"; }
      const pg = page(), every = Math.max(15, Number(st.every) || 30) * 1000, want = new Set();
      if (st.on || pg.kind === "war" || nxOpen()) { if (!st.fid) await loadWar(false, warLive() ? 2 * 60e3 : 5 * 60e3); const e = enemyId(); if (e) want.add(e); }
      if (pg.kind === "faction" && pg.fid) want.add(pg.fid);
      if (pg.kind === "war" || pg.kind === "mine") { const me = await myFaction(); if (me) want.add(me); }
      // Enemy online hours: on any other Torn page, check the war enemy every 10 minutes (the war itself every 30).
      if (!st.on && pg.kind !== "war" && !nxOpen()) {
        if (!st.fid) await loadWar(false, warLive() ? 2 * 60e3 : 30 * 60e3);
        const e = enemyId(), gap = atWar() ? 2 * 60e3 : 10 * 60e3; if (e && e !== myFid() && Date.now() - LS.get("twr_last_" + e, 0) >= gap) want.add(e);
      }
      // During a war (or while one is coming): your own faction too, every 2 minutes, for the War planner.
      if (atWar()) { const me = await myFaction(); if (me && me !== enemyId() && Date.now() - LS.get("twr_last_" + me, 0) >= 2 * 60e3) want.add(me); }
      for (const fid of want) if (Date.now() - LS.get("twr_last_" + fid, 0) >= every) await pollFaction(fid);
      await checkHomes();
      // Your faction's attacks, for the Summary (during the war, and for 6 hours after it ends)
      if (warLive()) await pollAttacks(war).catch(() => {}); else await lastAttacks();
      await loadRemote().catch(() => {});
      { const e2 = enemyId(); if (e2 && facs[e2]) await loadFF(e2).catch(() => {}); }
      await loadLists(false).catch(() => {}); // #162
      if (pg.kind === "profile" && pg.id && isEnemy(pg.id)) { const p = people[pg.id], w = who(pg.id); if ((!w || now() - w.at > 30) && (!p || now() - p.at > 30)) await pollPerson(pg.id); }
    } catch (e) { err = e === "sleep" ? "" : e.message; }
    busy = false;
    paint();
  }
  // The attacks made just before a war's end, for its Summary: read for up to 6 hours after, also when the radar is asleep again.
  async function lastAttacks() {
    const lw = LS.get("twr_lastwar", null);
    if (lw && lw.end && lw.end <= now() && now() - lw.end < 6 * 3600) await pollAttacks(lw).catch(() => {});
  }
  // Asleep: take every mark off the page, so Torn's own Status cells show again.
  function clearUI() {
    document.querySelectorAll(".twr-bar, .twr-o, .twr-bans").forEach(e => e.remove());
    edges.forEach(e => e.remove()); edges.clear();
    if (layer) { layer.remove(); layer = null; }
  }

  // ---------- Overlay ----------
  const css = document.createElement("style");
  css.textContent = `
    .twr-o{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:flex-start;gap:2px;padding-left:4px;overflow:hidden;background:#232323;
      font:700 12px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;white-space:nowrap}
    .twr-o .t,.twr-bar .t{padding:2px 4px;border-radius:4px;background:#2a2f37;color:#cfd6df;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .twr-o .t.h,.twr-bar .t.h{background:#3a2326;color:#ff9a9a} .twr-o .t.hot,.twr-bar .t.hot{background:#c62828;color:#fff}
    .twr-o .t.ok,.twr-bar .t.ok{background:transparent;color:#7ddc8f} .twr-o .t.away,.twr-bar .t.away{background:transparent;color:#9cc4ff} .twr-o .t.j,.twr-bar .t.j{background:#3a3323;color:#f0c46a}
    .twr-bar .t.x{background:transparent;color:#9aa4b2;padding:0 2px}
    .twr-o .twr-s{flex:none;width:13px;text-align:center;font-size:13px;padding:0}
    .twr-o .t,.twr-o .t.h,.twr-o .t.j{flex:none;background:transparent;padding:1px 0;border-radius:3px;text-overflow:clip;font-variant-numeric:tabular-nums}
    .twr-o .t.hot{background:#c62828;color:#fff;padding:1px 2px;margin-left:-2px}
    .twr-o .t small{font-size:10px;font-weight:600} .twr-o .q{color:#7d8794}
    .twr-edge{position:absolute;top:50%;transform:translateY(-50%);z-index:3;width:22px;height:30px;padding:0;text-align:center;font-size:16px}
    .twr-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:5} .twr-layer .twr-edge{top:0}
    .twr-o.s1{font-size:11px;letter-spacing:-.3px} .twr-o.s2{font-size:10px;letter-spacing:-.4px}
    .twr-s{border:0;background:none;padding:0 2px;font-size:15px;line-height:1;color:#9aa4b2;cursor:pointer}
    .twr-s.on{color:#f5c542} .twr-s.on.auto{color:#7ddc8f}
    .twr-bar{margin:8px 0;padding:8px 10px;border:1px solid #333a44;border-radius:8px;background:#1d2127;color:#d8dee6;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
    .twr-bar .r{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .twr-bar b.ttl{color:#ff8a65} .twr-bar .m{color:#9aa4b2;font-size:12px}
    .twr-bar button{border:1px solid #3b434e;background:#262b33;color:#d8dee6;border-radius:6px;padding:4px 10px;font:inherit;cursor:pointer}
    .twr-bar button.on{background:#c62828;border-color:#c62828;color:#fff}
    .twr-bar .set{display:none;margin-top:8px;gap:6px 10px;grid-template-columns:1fr auto;align-items:center}
    .twr-bar.hopen.tset .set{display:grid}
    .twr-bar input,.twr-bar select{width:110px;padding:4px 6px;border:1px solid #3b434e;border-radius:6px;background:#121519;color:#e8edf3;font:inherit}
    .twr-bar .err{color:#ff8a80}
    .twr-bar details.tos summary{cursor:pointer;color:#9aa4b2;font-size:12px} .twr-bar details.tos table{border-collapse:collapse;margin:4px 0;font-size:11px}
    .twr-bar details.tos td{border:1px solid #333a44;padding:3px 5px;vertical-align:top} .twr-bar details.tos td:first-child{color:#9aa4b2;white-space:nowrap}
    .twr-bar .hrs{display:none;margin-top:8px;padding-top:8px;border-top:1px solid #333a44} .twr-bar.hopen .hrs{display:block}
    .twr-bar button.on2{background:#2f4a6b;border-color:#2f4a6b}
    .twr-bar .mem{margin-top:6px} .twr-bar .mr{display:flex;align-items:center;gap:4px;height:15px;font-size:11px}
    .twr-bar .mr .nm{width:72px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none} .twr-bar .mr .cells{display:flex;gap:1px;flex:none}
    .twr-bar .mr .lv{width:30px;flex:none;text-align:right;color:#e6c35c;font-size:10px;margin-right:2px} .twr-bar .mr .lvl{color:#7d8794}
    .twr-bar .tabs{display:flex;flex-wrap:wrap;gap:0;border-bottom:1px solid #333a44;margin-bottom:6px}
    .twr-bar .tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:#9aa4b2;padding:6px 8px;font-weight:700;letter-spacing:.3px;white-space:nowrap}
    .twr-bar .tabs button.on{color:#ff8a65;border-bottom-color:#ff8a65;background:none}
    .twr-bar .lg{display:flex;gap:12px;margin-top:6px;font-size:12px} .twr-bar .lg i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:5px;vertical-align:middle}
    .twr-bar .pc{margin-top:8px;padding:7px 9px;border:1px solid #333a44;border-radius:8px;background:#20252c;font-size:12px;line-height:1.5}
    .twr-bar table.hb{border-collapse:separate;border-spacing:2px;margin-top:4px;font-size:10px} .twr-bar table.hb td,.twr-bar table.hb th{width:24px;text-align:center;padding:2px 0;border-radius:3px;font-weight:700}
    .twr-bar table.hb th{color:#9aa4b2;font-weight:600} .twr-bar table.hb th.now{color:#ffa726} .twr-bar table.hb th.rl{width:30px;text-align:left}
    .twr-bar table.hb td{color:#fff;text-shadow:0 0 2px #000} .twr-bar table.hb td.tag{padding:0;height:12px;text-shadow:none}
    .twr-bar .pu,.twr-bar .tu{display:block;white-space:nowrap;width:0;overflow:visible;font-size:9px;text-align:left} .twr-bar .pu{color:#ffa726} .twr-bar .tu{color:#64b5f6}
    .twr-bar .hs{display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap}
    .twr-bar .md,.twr-nx .md{font-size:9px;margin-left:3px;color:#9cc4ff}
    .twr-lm{margin:0 3px;vertical-align:1px;white-space:nowrap} .twr-lm b{display:inline-block;font:700 9px/12px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;padding:0 3px;border-radius:3px;background:#e2b04a;color:#141516}
    .twr-lm b.e{background:#ff7b6b;margin-left:1px}
    .twr-bar .tw{overflow-x:auto;-webkit-overflow-scrolling:touch}
    .twr-bar table.st{border-collapse:collapse;margin-top:4px;font-size:11px;width:100%} .twr-bar table.st th{color:#9aa4b2;font-weight:600;text-align:left;padding:2px 4px;white-space:nowrap}
    .twr-bar table.st td{padding:3px 4px;white-space:nowrap;color:#e8ecf1} .twr-bar table.st tr:nth-child(even) td{background:#20252c} .twr-bar table.st td.nm{max-width:96px;overflow:hidden;text-overflow:ellipsis}
    .twr-bar table.st tr.dim td{opacity:.55} .twr-bar table.st tr.tot td{border-top:1px solid #333a44;font-weight:700} .twr-bar table.st a{color:#ff8a65;font-weight:600;text-decoration:none}
    .twr-ban.twr-rem{background:#1f3a5c} .twr-bar .hs button{padding:2px 8px;font-size:11px} .twr-bar .hs button.on{background:#2b4a6b;border-color:#2b4a6b}
    .twr-bar .mr i{display:block;width:7px;height:11px;border-radius:1px} .twr-bar .mr .q{color:#7ddc8f;font-size:10px;white-space:nowrap}
    .twr-bar .sums{font-size:12px;color:#c9d1db;line-height:1.5} .twr-bar .sum b{color:#e8edf3;display:inline-block;min-width:38px}
    .twr-bar .sum .ok{color:#7ddc8f} .twr-bar .sum .h{color:#ff9a9a} .twr-bar .sum .aw{color:#9cc4ff}
    .twr-nx{position:fixed;left:8px;bottom:12px;z-index:2147483645;width:236px;padding:5px 8px 6px;border:1px solid #3b434e;border-radius:10px;background:#1d2127;color:#d8dee6;
      font:12px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.5)}
    .twr-nx .hd{display:flex;align-items:center;gap:6px;margin-bottom:2px} .twr-nx .hd b{color:#ff8a65;flex:1} .twr-nx .m{color:#7d8794;font-size:11px}
    .twr-nx .hd button{border:0;background:none;color:#9aa4b2;font-size:18px;line-height:1;padding:0 2px;cursor:pointer}
    .twr-nx .rw{display:flex;align-items:center;gap:6px;height:20px;white-space:nowrap} .twr-nx .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
    .twr-nx .bs{width:32px;text-align:right;color:#e6c35c;font-size:11px} .twr-nx .tm{width:42px;text-align:right;color:#ff9a9a;font-weight:700;font-variant-numeric:tabular-nums}
    .twr-nx .tm.hot{color:#fff;background:#c62828;border-radius:3px;padding:0 2px} .twr-nx a{color:#ff8a65;text-decoration:none;font-weight:600}
    .twr-bans{position:fixed;left:8px;right:8px;top:8px;z-index:2147483646;display:flex;flex-direction:column;gap:6px;pointer-events:none}
    .twr-ban{pointer-events:auto;display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:10px;background:#7f1d1d;color:#fff;
      font:600 13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.5)}
    .twr-ban span{flex:1} .twr-ban a{background:#fff;color:#7f1d1d;border-radius:6px;padding:5px 10px;text-decoration:none} .twr-ban button{background:none;border:0;color:#fff;font-size:18px}`;
  document.head.appendChild(css);

  // Short status for a player (used in the overlay and the profile bar).
  function statusHTML(m, id, long, noStar) {
    const t = now(), star = `<button type="button" class="twr-s${st.stars.includes(id) ? " on" : ""}${st.auto.includes(id) ? " auto" : ""}" data-twr-star="${id}" aria-label="Watch">${st.stars.includes(id) ? "★" : "☆"}</button>`;
    if (!m) return noStar ? "" : star;
    const mark = listMark(id);
    let tag;
    if (m.state === "Hospital" && m.until > t) {
      const left = m.until - t;
      tag = `<span class="t h${left < 60 ? " hot" : ""}" title="Out at ${clock(m.until)}">${long ? "🏥 " + mmss(left) : short(left)}</span>${long && m.early ? '<span class="t x">may leave early</span>' : ""}${long && m.rev ? '<span class="t x">revivable</span>' : ""}`;
    } else if (m.state === "Jail" && m.until > t) tag = `<span class="t j">${long ? "⛓ " + mmss(m.until - t) : "J " + short(m.until - t)}</span>`;
    else if (m.state === "Traveling" || m.state === "Abroad") {
      const tp = trip(m.desc), dir = tp.dir || (m.state === "Abroad" ? "in" : "to");
      const land = landAt(id, m), left = land == null ? null : land - t, flag = flagOf(tp.at);
      const pi = props[id] && props[id].pi, est = trips[id] && trips[id].est, eta = left == null ? "" : left > 0 ? (est ? "~" : "") + short(left) : "now";
      const why = land == null ? (m.state === "Traveling" ? " · took off before the radar was watching, so no landing time" : "")
        : ` · lands about ${clock(land)} (${pi ? "airstrip time: lives on a Private Island" : "standard flight time"}${est ? "; took off while Torn was closed, so the take-off time is their last action" : ""})`;
      if (long) tag = `<span class="t away" title="${esc(m.desc)}">${dir === "home" ? "↩ flying home from" : dir === "in" ? "📍 in" : "✈ flying to"} ${esc(place(m.desc) || m.state)}${eta ? ` · lands in ${eta}` : ""}</span>`;
      else if (dir === "in") tag = `<span class="t away" title="${esc(m.desc)}">${flag || esc(code3(tp.at))}</span>`;
      else if (dir === "home") tag = `<span class="t away${left != null && left > 0 && left < 60 ? " hot" : ""}" title="${esc(m.desc + why)}">↩\uFE0E${eta ? "\u2009" + eta : (flag || esc(code3(tp.at)))}</span>`;
      else tag = `<span class="t away" title="${esc(m.desc + why)}">${flag || esc(code3(tp.at))}\u2009${eta || '<span class="q">?</span>'}</span>`;
    }
    else if (m.state === "Okay" || (m.state === "Hospital" && m.until <= t)) tag = `<span class="t ok">ready</span>`;
    else tag = `<span class="t" title="${esc(m.desc)}">${esc(m.state || "?")}</span>`;
    return long ? tag + mark + star : (noStar ? "" : star) + mark + tag;
  }
  const inOurs = el => el.closest(".twr-o, .twr-edge, .twr-layer, .twr-bar, .twr-bans, .twr-ban, .tah, .ttp, .tmt");
  const STATUS_WORDS = /^(Okay|Hospital|Traveling|Abroad|Jail|Federal|Fallen)$/i;
  // In a member list, find the row's own Status cell (the cell Torn writes "Hospital", "Abroad"… in).
  function statusCell(row) {
    let leaf = null;
    row.querySelectorAll("*").forEach(el => { if (!leaf && !inOurs(el) && STATUS_WORDS.test((el.textContent || "").trim()) && ![...el.children].some(c => STATUS_WORDS.test((c.textContent || "").trim()))) leaf = el; });
    if (!leaf) return null;
    return leaf.closest("[class*='status' i]") || leaf.parentElement || leaf;
  }
  function scan() {
    const root = document.querySelector(".content-wrapper") || document.body;
    const pg = page(); if (pg.kind === "other") return;
    // For every enemy row in a member list, cover Torn's Status cell with the live version:
    // a countdown instead of "Hospital", the country instead of "Traveling"/"Abroad". Nothing else on the row moves.
    const seen = new Set();
    root.querySelectorAll('a[href*="profiles.php?XID="]').forEach(a => {
      if (inOurs(a)) return;
      const id = qp("XID", a.getAttribute("href")); if (!id || seen.has(id)) return;
      if (pg.kind === "profile" && id === pg.id) return; // the profile itself gets the bar instead
      if (!who(id)) return;
      const row = a.closest("li, tr"); if (!row) return;
      seen.add(id);
      if (!row.querySelector(".twr-o")) {
        const cell = statusCell(row); if (!cell) return;
        if (getComputedStyle(cell).position === "static") cell.style.position = "relative";
        const o = document.createElement("span"); o.className = "twr-o"; o.dataset.id = id;
        cell.appendChild(o);
      }
    });
  }
  function bar() {
    const pg = page(); if (pg.kind === "other" || (pg.kind === "profile" && !isEnemy(pg.id))) { const old = document.querySelector(".twr-bar"); if (old) old.remove(); return; }
    let el = document.querySelector(".twr-bar");
    if (!el) {
      el = document.createElement("div"); el.className = "twr-bar";
      el.innerHTML = `<div class="r"><b class="ttl">🎯 War radar</b><button type="button" data-twr="on"></button>
        <button type="button" data-twr="hrs">War plan</button><button type="button" data-twr="nx">Next out</button><button type="button" data-twr="gear" aria-label="War radar settings">⚙</button></div>
        <div class="r ln" style="margin-top:4px"></div><div class="err"></div><div class="hrs"></div><div class="set"></div>`;
      const root = document.querySelector(".content-wrapper") || document.body;
      const title = root.querySelector(".content-title, h4");
      title && title.parentElement === root ? title.insertAdjacentElement("afterend", el) : root.prepend(el);
    }
    const t = now();
    let line = "";
    if (!active()) line = `<span class="m">Asleep: your faction has no war. War plan → Summary has your past wars.</span>`;
    else if (pg.kind === "profile") {
      const m = who(pg.id);
      const qh = !isMine(pg.id) && quietFor(String(pg.id));
      line = m ? `${statusHTML(m, pg.id, true)}${qh ? ` <span class="t x">usually off ${runText(qh)}</span>` : ""} <span class="m">${esc(m.desc || m.state)}${m.state === "Hospital" && m.until > t ? ` · out at ${clock(m.until)}` : ""}</span>
        ${m.state === "Hospital" && m.until > t ? "" : `<a href="${attackUrl(pg.id)}" style="color:#ff8a65">Attack</a>`}` : `<span class="m">Checking status…</span> ${statusHTML(null, pg.id, true)}`;
    } else {
      // One line per side: how many are ready, in hospital, away (flying or abroad) and online.
      const sum = (label, fid) => {
        const f = facs[fid]; if (!f) return "";
        const L = Object.values(f.members), n = fn => L.filter(fn).length;
        const ready = n(m => m.state === "Okay"), hosp = n(m => m.state === "Hospital" && m.until > t), away = n(m => m.state === "Traveling" || m.state === "Abroad");
        const jail = n(m => m.state === "Jail" && m.until > t), online = n(m => m.on === "Online");
        return `<div class="sum">${label ? `<b>${label}</b> ` : ""}<span class="ok">${ready} ready</span> · <span class="h">${hosp} hosp</span> · <span class="aw">${away} away</span>${jail ? ` · ${jail} jail` : ""} · ${online} online</div>`;
      };
      const mineF = myFid(), them = pg.kind === "faction" ? pg.fid : pg.kind === "war" ? enemyId() : 0;
      const parts = [];
      if (them && them !== mineF) parts.push(sum(pg.kind === "war" ? "Them" : "", them));
      if (pg.kind === "war" || pg.kind === "mine" || (pg.kind === "faction" && pg.fid === mineF)) parts.push(sum(pg.kind === "war" ? "Us" : "", mineF));
      const shown = parts.filter(Boolean), fs = [them, mineF].map(id => facs[id]).filter(Boolean), at = fs.length ? Math.min(...fs.map(f => f.at)) : 0;
      const soon = war && war.start > t;
      const score = (pg.kind === "war" || soon) && war && war.enemy && !st.fid ? (soon ? `${esc(war.kind)} war vs ${esc(war.enemy.name)} starts in ${dur(war.start - t)} · `
        : `${esc(war.kind)} war vs ${esc(war.enemy.name)}: <b>${(war.score.me || 0).toLocaleString()}</b> – <b>${(war.score.them || 0).toLocaleString()}</b> · `) : "";
      line = shown.length ? `<div class="sums">${shown.join("")}<div class="m">${score}checked ${dur(t - at)} ago</div></div>`
        : `<span class="m">${pg.kind === "war" && war && war.none && !st.fid ? esc(war.none) : "Loading members…"}</span>`;
    }
    const on = el.querySelector('[data-twr="on"]');
    on.style.display = !active() || pg.kind === "profile" || pg.kind === "mine" ? "none" : "";
    on.className = st.on ? "on" : ""; on.textContent = st.on ? "Alerts on" : "Alerts off";
    const ln = el.querySelector(".ln"); if (ln._h !== line) { ln._h = line; ln.innerHTML = line; }
    const er = el.querySelector(".err"); er.textContent = err; er.style.display = err ? "" : "none";
    const hb = el.querySelector('[data-twr="hrs"]'), hp = el.querySelector(".hrs");
    hb.style.display = pg.kind === "profile" ? "none" : "";
    el.classList.toggle("tset", st.tab === "settings");
    el.querySelector('[data-twr="gear"]').className = el.classList.contains("hopen") && st.tab === "settings" ? "on2" : "";
    el.querySelector('[data-twr="nx"]').style.display = nxKey() && !nxOpen() ? "" : "none"; // only to bring a closed pop-up back
    hb.className = el.classList.contains("hopen") && st.tab !== "settings" ? "on2" : "";
    if (el.classList.contains("hopen")) {
      const e = enemyId(), me = myFid(), A = e && actFor(e), B = me && actFor(me), se = e ? serFor(e) : [], sm = me ? serFor(me) : [];
      const k = [st.tab, st.tz, st.hrsSort, st.ourSort, st.wRange, st.wAvg, st.wMetric, st.hitSort, st.sumSel, scoreV, medV, attV, arch.v, war && war.ts, A && A.last, B && B.last, se.length && se[se.length - 1][0], sm.length && sm[sm.length - 1][0],
        nowHour(), Math.floor(Date.now() / 300e3), ffsV, ffErr, remote && remote.got, listV].join(":");
      if (hp._k !== k) { hp._k = k; hp.innerHTML = plannerHTML(); }
    }
    // Settings only change when you change them, and never while you're typing in one.
    const set = el.querySelector(".set");
    const opt = k => [["off", "Off"], ["star", "★ watched"], ["all", "Every enemy"]].map(([v, x]) => `<option value="${v}"${st[k] === v ? " selected" : ""}>${x}</option>`).join("");
    const html = `
        <label for="twr-mode">Radar <span class="m">(Wars only = asleep until your faction has a war)</span></label><select id="twr-mode" data-twr-f="mode"><option value="war"${mode() === "war" ? " selected" : ""}>Wars only</option><option value="always"${mode() === "always" ? " selected" : ""}>Always</option><option value="off"${mode() === "off" ? " selected" : ""}>Off</option></select>
        <label for="twr-tz">Times</label><select id="twr-tz" data-twr-f="tz"><option value="tct"${tct() ? " selected" : ""}>TCT</option><option value="local"${tct() ? "" : " selected"}>Your time</option></select>
        <label for="twr-rem">Push / turtle reminder <span class="m">(one banner before the window)</span></label><select id="twr-rem" data-twr-f="rem">${[["off", "Off"], ["push", "Push"], ["turtle", "Turtle"], ["both", "Both"]].map(([v, x]) => `<option value="${v}"${(st.rem || "off") === v ? " selected" : ""}>${x}</option>`).join("")}</select>
        <label for="twr-remm">Minutes before</label><input id="twr-remm" type="number" inputmode="numeric" data-twr-f="remMin" value="${esc(st.remMin || 15)}">
        <label for="twr-fid">Enemy faction ID <span class="m">(blank = your current war)</span></label><input id="twr-fid" type="number" inputmode="numeric" data-twr-f="fid" value="${esc(st.fid)}" placeholder="auto">
        <label for="twr-repo">Always-on log <span class="m">(your GitHub repo, blank = off)</span></label><input id="twr-repo" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" data-twr-f="logRepo" value="${esc(st.logRepo)}" placeholder="owner/repo">
        <label for="twr-ffk">FFScouter key <span class="m">(optional, only sent to ffscouter.com${ffKey() ? "; 0 = remove" : ""})</span></label><input id="twr-ffk" type="password" maxlength="16" autocapitalize="off" autocorrect="off" spellcheck="false" data-twr-f="ffkey" placeholder="${ffKey() ? "saved" : "16 characters"}">
        <span class="m" style="grid-column:1/-1">Your lists (T = Targets, E = Enemies): ${!lists ? "not read yet" : lists.err ? "✕ " + esc(lists.err) : (nT => (nE => `${nT} target${nT === 1 ? "" : "s"}, ${nE} enem${nE === 1 ? "y" : "ies"}, checked ${Math.round((Date.now() - lists.at) / 60e3)} min ago`)(Object.keys(lists.e).length))(Object.keys(lists.t).length)}</span>
        <label for="twr-auto">Auto-★ enemies who are online</label><select id="twr-auto" data-twr-f="autoOn"><option value="1"${st.autoOn ? " selected" : ""}>On</option><option value="0"${st.autoOn ? "" : " selected"}>Off</option></select>
        ${ALERTS.map(([k, label]) => `<label for="twr-${k}">Alert: ${label}</label><select id="twr-${k}" data-twr-f="${k}">${opt(k)}</select>`).join("\n        ")}
        <label for="twr-as">Seconds of warning <span class="m">(hospital and landing)</span></label><input id="twr-as" type="number" inputmode="numeric" data-twr-f="alertSec" value="${esc(st.alertSec)}">
        <label for="twr-ev">Check every (seconds, 15+)</label><input id="twr-ev" type="number" inputmode="numeric" data-twr-f="every" value="${esc(st.every)}">
        ${isPda() ? "" : `<label for="twr-key">API key <span class="m">(Limited or Public)</span></label><input id="twr-key" type="password" maxlength="16" data-twr-f="key" placeholder="${getKey() ? "saved" : "16 characters"}">`}
        <details class="tos" style="grid-column:1/-1"><summary>API key terms (ToS)</summary><table>${[
          ["Data Storage", "Only locally (this browser). Optional always-on log: your GitHub repo"],
          ["Data Sharing", "Nobody. Optional always-on log: general public (the repo is public)"],
          ["Purpose of Use", "Competitive advantage (wars: enemy status, timers and online hours)"],
          ["Key Storage & Sharing", "Not stored / Not shared (this browser only, sent only to api.torn.com). Always-on log: its own Public key, Stored / Used only for automation (GitHub secret)"],
          ["Key Access Level", "Public. The Summary's hits and respect read your faction's attacks: Limited, and faction API access for your position. Your Targets and Enemies lists: Limited"]].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>
          <span class="m">Stat estimates come from <a href="https://ffscouter.com" target="_blank" rel="noopener" style="color:#9cc4ff">FF Scouter</a> (its terms apply): read from its cache on this device, or with the FFScouter key you registered there. Your Torn key is never sent to it.</span></details>
        <span class="m" style="grid-column:1/-1">ⓘ How it all works: Torn Addons menu → Settings → 📖 Guide → War Radar.</span>`;
    if (set._h !== html && !set.contains(document.activeElement)) { set._h = html; set.innerHTML = html; }
  }
  // Each row's ☆ sits in the empty strip at the left edge of the screen, level with the row. It lives in the
  // row itself; if the page would clip it there, it moves to a layer on the page that follows the row instead.
  // If there's no room at the edge at all, the ☆ stays in the Status cell.
  const edges = new Map(); // id -> ☆ button
  let layer = null;
  const edgeLayer = () => { if (!layer || !layer.isConnected) { layer = document.createElement("div"); layer.className = "twr-layer"; document.body.appendChild(layer); } return layer; };
  function clipped(host) {
    for (let el = host; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (/hidden|clip|auto|scroll/.test(getComputedStyle(el).overflowX) && el.getBoundingClientRect().left > 1) return true;
    }
    return false;
  }
  const setPx = (el, k, v) => { v = Math.round(v) + "px"; if (el.style[k] !== v) el.style[k] = v; };
  function placeEdge(b) {
    const rr = b._row.getBoundingClientRect();
    if (!rr.height) { b.style.display = "none"; return true; }
    if (rr.left < 18) { b.style.display = "none"; return false; }
    if (b.style.display) b.style.display = "";
    if (!b._checked) { b._checked = true; if (clipped(b.parentElement)) edgeLayer().appendChild(b); }
    if (b.parentElement === layer) { const lr = layer.getBoundingClientRect(); setPx(b, "left", 1 - lr.left); setPx(b, "top", rr.top + rr.height / 2 - lr.top); }
    else setPx(b, "left", 1 - b.parentElement.getBoundingClientRect().left);
    return true;
  }
  function edgeFor(id, row) {
    let b = edges.get(id);
    if (b && b._row === row && b.isConnected) return b;
    if (b) b.remove();
    const host = row.tagName === "TR" ? row.cells[0] : row; if (!host) return null;
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    b = document.createElement("button"); b.type = "button"; b.className = "twr-s twr-edge"; b.dataset.twrStar = id; b.setAttribute("aria-label", "Watch");
    b._row = row; host.appendChild(b); edges.set(id, b);
    return b;
  }
  // Keep layer ☆s level with their rows while scrolling.
  document.addEventListener("scroll", () => { if (layer && layer.childElementCount) requestAnimationFrame(() => edges.forEach(b => { if (b.parentElement === layer && b._row.isConnected) placeEdge(b); })); }, { capture: true, passive: true });
  // Shrink the text a step if it doesn't fit the Status cell, so nothing gets cut off.
  function fit(b) {
    b.classList.remove("s1", "s2");
    if (!b.clientWidth) { delete b.dataset.h; return; } // not laid out yet (hidden tab): try again next second
    if (b.scrollWidth > b.clientWidth + 1) { b.classList.add("s1"); if (b.scrollWidth > b.clientWidth + 1) { b.classList.remove("s1"); b.classList.add("s2"); } }
  }
  function paint() {
    if (!active()) {
      if (document.querySelector(".twr-o, .twr-bans, .twr-layer") || edges.size) clearUI();
      if (mode() === "war" && ["mine", "war"].includes(page().kind)) bar(); else document.querySelectorAll(".twr-bar").forEach(e => e.remove());
      return;
    }
    scan();
    document.querySelectorAll(".twr-o").forEach(b => {
      const id = Number(b.dataset.id), row = b.closest("li, tr"), own = isMine(id), e = row && !own && edgeFor(id, row);
      let edge = own; // own faction: no ☆ anywhere
      if (e) {
        edge = placeEdge(e);
        const on = st.stars.includes(id), ch = on ? "★" : "☆";
        if (e.textContent !== ch) e.textContent = ch;
        e.classList.toggle("on", on); e.classList.toggle("auto", st.auto.includes(id));
      }
      const h = statusHTML(who(id), id, false, edge);
      if (b.dataset.h !== h) { b.dataset.h = h; b.innerHTML = h; fit(b); }
    });
    edges.forEach((e, id) => { if (!e._row.isConnected || !e._row.querySelector(".twr-o") || isMine(id)) { e.remove(); edges.delete(id); } });
    bar();
  }

  // ---------- Your faction's attacks during a war ----------
  // Read every 2 minutes during the war while Torn is open, catching up from where it left off; and for 6 hours after it
  // ends, to get the last ones. Needs faction API access for your position. Kept on this phone only.
  let attV = 0;
  const attFor = k => LS.get("twr_att_" + k, null);
  const fidOf = p => p ? Number((p.faction && (p.faction.id || p.faction.faction_id)) || p.faction_id || 0) : 0;
  function addAttack(A, a, me, w) {
    const t = Number(a.started || a.timestamp_started) || 0; if (t < w.start || (w.end && t > w.end)) return;
    const at = a.attacker, df = a.defender;
    const row = p => { const id = String(p.id); return A.m[id] || (A.m[id] = { n: p.name || id, h: 0, w: 0, c: 0, g: 0, d: 0, l: 0 }); };
    if (at && at.id && fidOf(at) === me) { const r = row(at); r.h++; if (a.is_ranked_war || fidOf(df) === w.enemy.id) r.w++; if (Number(a.chain) > 0) r.c++; r.g += Number(a.respect_gain) || 0; }
    if (df && df.id && fidOf(df) === me) { const r = row(df); r.d++; r.l += Number(a.respect_loss) || 0; }
  }
  const attBusy = {};
  async function pollAttacks(w) {
    const me = myFid(); if (!w || !w.enemy || !w.start || w.start > now() || !me) return;
    const k = keyOf(w), A = attFor(k) || { from: w.start, ids: [], m: {}, n: 0 };
    const end = w.end && w.end <= now() ? w.end : 0;
    if (attBusy[k] || A.done || (A.err && Date.now() - A.errAt < 60 * 60e3) || Date.now() - (A.at || 0) < 2 * 60e3) return;
    attBusy[k] = true;
    let from = Math.max(w.start, A.from || 0);
    for (let pg = 0; pg < 10; pg++) {
      let d;
      try { d = await api(`v2/faction/attacks?limit=100&sort=ASC&from=${from}${end ? `&to=${end}` : ""}`); }
      catch (e) { A.err = [6, 7, 16].includes(e.code) ? "needs faction API access for your position" : e.message; A.errAt = Date.now(); break; }
      const L = Array.isArray(d.attacks) ? d.attacks : Object.values(d.attacks || {}), seen = new Set(A.ids);
      L.forEach(a => { const id = String(a.id || a.code || ""); if (!id || seen.has(id)) return; seen.add(id); addAttack(A, a, me, w); A.n++; });
      const last = L.length ? Number(L[L.length - 1].started || L[L.length - 1].timestamp_started) || from : from;
      A.ids = L.filter(a => (Number(a.started || a.timestamp_started) || 0) >= last).map(a => String(a.id || a.code || ""));
      A.from = last; A.err = "";
      if (L.length < 100) { if (end && now() - end > 600) A.done = true; break; }
      from = last;
    }
    A.at = Date.now(); LS.set("twr_att_" + k, A); attV++; attBusy[k] = false;
  }

  // ---------- Next out ----------
  let nx = null;
  function nextOut() {
    const f = facs[enemyId()], t = now();
    const show = nxOpen() && f && !/loader\.php\?sid=attack/i.test(location.href);
    const L = show ? Object.values(f.members).filter(m => m.state === "Hospital" && m.until > t).sort((a, b) => a.until - b.until) : [];
    if (!L.length) { if (nx) { nx.remove(); nx = null; } return; }
    if (!nx || !nx.isConnected) { nx = document.createElement("div"); nx.className = "twr-nx"; nx.setAttribute("role", "status"); document.body.appendChild(nx); }
    const ready = Object.values(f.members).filter(m => m.state === "Okay").length;
    const html = `<div class="hd"><b>⏱ Next out</b><span class="m">${ready} ready</span><button type="button" data-twr="nxx" aria-label="Close">×</button></div>`
      + L.slice(0, 5).map(m => { const left = m.until - t, bs = ffs[m.id] && ffs[m.id].bs;
        return `<div class="rw"><span class="nm">${esc(m.name)}${medTag(enemyId(), String(m.id))}</span><span class="bs">${bs ? bsTxt(bs) : `<span class="m">L${m.level || "?"}</span>`}</span>`
          + `<span class="tm${left < 60 ? " hot" : ""}">${short(left)}</span><a href="${attackUrl(m.id)}">Attack</a></div>`; }).join("");
    if (nx._h !== html) { nx._h = html; nx.innerHTML = html; }
  }

  // ---------- Alerts ----------
  const alerted = {}, events = [];
  const ALERTS = [["aHosp", "leaving hospital"], ["aLand", "landing in Torn"], ["aMed", "meds out early"]];
  const wants = (k, id) => st[k] === "all" || (st[k] !== "off" && st.stars.includes(Number(id)));
  function beep() {
    try { const C = window.AudioContext || window.webkitAudioContext, c = new C(), o = c.createOscillator(), g = c.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(0.2, c.currentTime); o.start(); o.stop(c.currentTime + 0.25); } catch (e) {}
    try { navigator.vibrate && navigator.vibrate([150, 80, 150]); } catch (e) {}
  }
  let bans = null;
  // One banner per event (key), stacked at the top of the screen. until = live countdown to that time.
  function banner(key, html, id, until, ttl) {
    if (alerted[key]) return false;
    alerted[key] = 1;
    if (!bans || !bans.isConnected) { bans = document.createElement("div"); bans.className = "twr-bans"; document.body.appendChild(bans); }
    const el = document.createElement("div"); el.className = "twr-ban"; if (until) el.dataset.until = until;
    el.innerHTML = `<span>${html}</span><a href="${attackUrl(id)}">Attack</a><button type="button" aria-label="Close">×</button>`;
    el.querySelector("button").onclick = () => el.remove();
    bans.appendChild(el);
    setTimeout(() => el.remove(), Math.max(10, ttl) * 1000);
    return true;
  }
  function alerts() {
    if (!st.on || !active()) { events.length = 0; return; }
    const t = now(), warn = Number(st.alertSec || 20), name = m => `${esc(m.name)} [${m.level}]`;
    let fired = false;
    const ids = new Set(st.stars.map(Number));
    if (st.aHosp === "all" || st.aLand === "all") Object.entries(facs).forEach(([fid, f]) => { if (Number(fid) !== myFid() && t - f.at < 120) Object.keys(f.members).forEach(id => ids.add(Number(id))); });
    ids.forEach(id => {
      if (isMine(id)) return;
      const m = who(id); if (!m) return;
      if (wants("aHosp", id) && m.state === "Hospital" && m.until) {
        const left = m.until - t;
        if (left <= warn && left > -20) fired = banner(`h:${id}:${m.until}`, `🏥 ${name(m)} out in <b class="twr-left">${dur(left)}</b>${m.early ? " · may leave early" : ""}`, id, m.until, left + 40) || fired;
      }
      if (wants("aLand", id) && m.state === "Traveling" && trip(m.desc).dir === "home") {
        const land = landAt(id, m), left = land == null ? null : land - t;
        if (left != null && left <= warn && left > -60) fired = banner(`l:${id}:${trips[id].dep}`, `↩ ${name(m)} lands in Torn in about <b class="twr-left">${dur(left)}</b>`, id, land, left + 60) || fired;
      }
    });
    events.splice(0).forEach(ev => {
      const m = ev.m, lk = `l:${ev.id}:${ev.dep || ev.at}`;
      if (ev.type === "med" && wants("aMed", ev.id))
        fired = banner(`m:${ev.id}:${ev.at}`, `💊 ${name(m)} left hospital early${m.on ? ` · ${esc(m.on.toLowerCase())}` : ""}`, ev.id, 0, 45) || fired;
      if (ev.type === "landed" && wants("aLand", ev.id) && !alerted[lk])
        fired = banner(lk, `↩ ${name(m)} just landed in Torn`, ev.id, 0, 45) || fired;
    });
    if (fired) beep();
    document.querySelectorAll(".twr-ban[data-until]").forEach(el => { const l = el.querySelector(".twr-left"); if (l) l.textContent = Number(el.dataset.until) - t > 0 ? dur(Number(el.dataset.until) - t) : "now"; });
  }

  // ---------- Events ----------
  document.addEventListener("click", e => {
    const s = e.target.closest("[data-twr-star]");
    if (s) {
      e.preventDefault(); e.stopPropagation();
      const id = Number(s.dataset.twrStar);
      Object.assign(st, LS.get("twr_cfg", {}));
      if (st.auto.includes(id)) st.auto = st.auto.filter(x => x !== id);           // green → gold: keep it
      else if (st.stars.includes(id)) { st.stars = st.stars.filter(x => x !== id); if (!st.noauto.includes(id)) st.noauto.push(id); } // gold → off, no auto re-star while they're on
      else st.stars = [...st.stars, id];
      save(); paint(); return;
    }
    const b = e.target.closest(".twr-bar [data-twr], .twr-nx [data-twr]"); if (!b) return; // only the radar's own buttons, never <html data-twr>
    e.preventDefault();
    if (b.dataset.twr === "on") { st.on = !st.on; st.offAt = st.on ? Date.now() + 3 * 36e5 : 0; save(); if (st.on) cycle(); paint(); }
    if (b.dataset.twr === "gear") { const el = document.querySelector(".twr-bar");
      if (el.classList.contains("hopen") && st.tab === "settings") el.classList.remove("hopen"); else { el.classList.add("hopen"); st.tab = "settings"; save(); } bar(); }
    if (b.dataset.twr === "hrs") { const el = document.querySelector(".twr-bar");
      if (el.classList.contains("hopen") && st.tab !== "settings") el.classList.remove("hopen"); else { el.classList.add("hopen"); if (st.tab === "settings") { st.tab = "war"; save(); } } bar(); }
    const pick = (k, ok, d) => { st[k] = ok.includes(b.dataset.v) ? b.dataset.v : d; save(); bar(); };
    if (b.dataset.twr === "tab") pick("tab", TABS.map(x => x[0]), "war");
    if (b.dataset.twr === "hsrt") pick("hitSort", ["soon", "ff"], "soon");
    if (b.dataset.twr === "tz") pick("tz", ["tct", "local"], "tct");
    if (b.dataset.twr === "osort") pick("ourSort", ["now", "level"], "now");
    if (b.dataset.twr === "wr") pick("wRange", ["24h", "all"], "24h");
    if (b.dataset.twr === "wa") pick("wAvg", ["avg", "raw"], "avg");
    if (b.dataset.twr === "wm") pick("wMetric", ["online", "active", "hosp", "away"], "online");
    if (b.dataset.twr === "nxx") { st.nxClosed = nxKey(); save(); nextOut(); }
    if (b.dataset.twr === "nx") { st.nxClosed = ""; save(); nextOut(); bar(); cycle(); }
    if (b.dataset.twr === "hsort") { st.hrsSort = ["stats", "level", "off"].includes(b.dataset.v) ? b.dataset.v : "stats"; save(); bar(); }
  }, true);
  document.addEventListener("change", e => {
    const f = e.target.dataset && e.target.dataset.twrF; if (!f) return;
    const v = e.target.value.trim();
    if (f === "key") { if (/^[A-Za-z0-9]{16}$/.test(v)) LS.set("tah_key", v); e.target.value = ""; }
    else if (f === "fid") { st.fid = v; war = null; LS.del("twr_war"); }
    else if (f === "mode") st.mode = ["war", "always", "off"].includes(v) ? v : "war";
    else if (f === "logRepo") { st.logRepo = v; remote = null; LS.del("twr_remote"); }
    else if (f === "tz") st.tz = v === "local" ? "local" : "tct";
    else if (f === "rem") { st.rem = ["push", "turtle", "both"].includes(v) ? v : "off"; remC = null; }
    else if (f === "remMin") st.remMin = Math.max(1, Math.min(180, Number(v) || 15));
    else if (f === "sumSel") st.sumSel = v;
    else if (f === "ffkey") {
      if (/^[A-Za-z0-9]{16}$/.test(v)) { LS.set("twr_ffkey", v); Object.keys(localStorage).filter(k => k.startsWith("twr_ffat_")).forEach(k => LS.del(k)); }
      else if (v === "0") LS.del("twr_ffkey");
      e.target.value = ""; ffErr = "";
    }
    else if (f === "alertSec") st.alertSec = Math.max(5, Math.min(300, Number(v) || 20));
    else if (f === "every") st.every = Math.max(15, Math.min(300, Number(v) || 30));
    else if (ALERTS.some(([k]) => k === f)) st[f] = ["off", "star", "all"].includes(v) ? v : "star";
    else if (f === "autoOn") {
      st.autoOn = v === "1";
      if (!st.autoOn) { st.stars = st.stars.filter(id => !st.auto.includes(id)); st.auto = []; st.noauto = []; }
      else { const f2 = facs[enemyId()]; if (f2) autoStar(f2.members); }
    }
    save(); cycle();
  }, true);

  // Torn's pages fill in after load and change without reloading, so watch for new rows.
  let pend = null;
  new MutationObserver(muts => {
    if (muts.every(m => [...m.addedNodes].every(n => n.nodeType !== 1 || (n.closest && inOurs(n))))) return;
    clearTimeout(pend); pend = setTimeout(paint, 250);
  }).observe(document.body, { childList: true, subtree: true });
  let lastHref = location.href;
  setInterval(() => { if (location.href !== lastHref) { lastHref = location.href; cycle(); } }, 1000);

  document.addEventListener("twr-mode", () => { syncLS(); paint(); cycle(); });

  // Per-war and per-faction logs would otherwise pile up war after war until the browser's storage (about 5 MB, shared
  // with Torn and the other scripts) is full and nothing saves. Once a day (or when storage is full): keep the newest 10
  // wars, plus any from the last 60 days; drop factions not checked for 60 days (never yours or today's enemy); keep the
  // newest 15 war reports. Finished wars stay in the GitHub log too.
  function tidy(force) {
    try {
      if (!force && Date.now() - LS.get("twr_gc", 0) < 864e5) return;
      // only stored values here: this can run while the script is still starting (from LS.set)
      const kw = w => w && w.enemy ? w.enemy.id + ":" + (w.start || 0) : "", cw = LS.get("twr_war", null);
      const keys = Object.keys(localStorage), nowS = Date.now() / 1000, keepW = new Set([kw(cw), kw(LS.get("twr_lastwar", null))]);
      const wars = {}; keys.forEach(k => { const m = /^twr_(?:score|att)_(\d+:\d+)$/.exec(k); if (m) (wars[m[1]] = wars[m[1]] || []).push(k); });
      Object.keys(wars).sort((x, y) => Number(y.split(":")[1]) - Number(x.split(":")[1])).forEach((w, i) => {
        if (keepW.has(w) || i < (force ? 5 : 10) || (!force && nowS - Number(w.split(":")[1]) < 60 * 86400)) return;
        wars[w].forEach(k => localStorage.removeItem(k)); });
      const keepF = new Set([String((LS.get("twr_mine", null) || {}).fid || ""), String(Number((LS.get("twr_cfg", {}) || {}).fid) || (cw && cw.enemy && cw.enemy.id) || "")]);
      keys.forEach(k => { const m = /^twr_last_(\d+)$/.exec(k); if (!m || keepF.has(m[1])) return;
        if (Date.now() - (Number(localStorage.getItem(k)) || 0) > (force ? 14 : 60) * 864e5) ["act", "ser", "meds", "ffat", "last"].forEach(p => localStorage.removeItem(`twr_${p}_${m[1]}`)); });
      keys.filter(k => /^twr_rwr_\d+$/.test(k)).sort((x, y) => Number(y.slice(8)) - Number(x.slice(8))).slice(force ? 8 : 15).forEach(k => localStorage.removeItem(k));
      localStorage.setItem("twr_gc", String(Date.now()));
    } catch (e) { /* storage not available or still full: nothing more to do */ }
  }
  setTimeout(() => tidy(false), 15e3);

  paint();
  cycle();
  setInterval(cycle, 5000);                       // each faction is still only checked every 30 s (shared across tabs)
  setInterval(() => { paint(); alerts(); nextOut(); }, 1000); // countdowns
  setInterval(reminders, 30e3); setTimeout(reminders, 5000);
})();

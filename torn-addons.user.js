// ==UserScript==
// @name         Torn Addons
// @namespace    torn-addons-alan
// @version      1.96.0
// @description  Torn tools in one: merit tracker, travel planner, gym coach, island leases, bazaar helper, mug finder, gear value, open or sell and stock payouts. One button, one shared API budget.
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/torn-addons.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/torn-addons.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @connect      yata.yt
// @connect      api.prombot.co.uk
// @connect      raw.githubusercontent.com
// @connect      api.torn.com
// @connect      weav3r.dev
// @connect      ffscouter.com
// ==/UserScript==

/*
  One script, many tools. Tap the round button for the menu; switch tools on or off there.
  A tool opened from the menu has a Back button that returns to the menu.

  API key: in Torn PDA the PDA_KEY placeholder below is replaced with your key automatically.
  Elsewhere you'll be asked once; it's stored in this browser only and only sent to api.torn.com.

  Shared API budget: Torn allows 100 calls a minute per player across all keys (Torn PDA uses some too).
  Every tool's calls go through one queue that stays under 75 a minute (the separate War Radar script
  shares it and may use up to 90; background checks only 55), and everything pauses for a minute if Torn says "too many requests".

  Rules: no tool clicks, buys, attacks or travels for you. They read the API and show links you tap.
*/
(function () {
  "use strict";
  if (window.__tahLoaded) return;
  window.__tahLoaded = true;

  const PDA_KEY = "###PDA-APIKEY###";
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { LS.full = Date.now(); } }, // full: shown in Settings
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
  // Earlier separate scripts stored the key under their own names; the first one found is reused.
  const getKey = () => isPda() ? PDA_KEY : (LS.get("tah_key", "") || LS.get("tmt_key", "") || LS.get("ttp_key", "") || LS.get("tmda_key", ""));
  const setKey = v => { LS.set("tah_key", v); };
  const dropKey = () => { if (!isPda()) ["tah_key", "tmt_key", "ttp_key", "tmda_key"].forEach(k => LS.del(k)); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- Shared API queue ----------
  // Calls in the last minute are counted in localStorage so every open Torn tab shares one budget.
  const BUDGET = { high: 90, normal: 75, low: 55 };
  let pausedUntil = 0;
  const recent = () => { const now = Date.now(); return LS.get("tah_calls", []).filter(t => now - t < 60000); };
  async function slot(prio) {
    for (let guard = 0; guard < 400; guard++) {
      const now = Date.now();
      if (pausedUntil > now) { await sleep(Math.min(5000, pausedUntil - now)); continue; }
      const ts = recent();
      if (ts.length < (BUDGET[prio] || BUDGET.normal)) { ts.push(now); LS.set("tah_calls", ts); return; }
      await sleep(Math.max(300, 60000 - (now - ts[0]) + 50));
    }
  }
  // How long a call of this priority would wait for the queue now (ms), so tools can say they're waiting.
  function apiWait(prio) {
    const now = Date.now(); if (pausedUntil > now) return pausedUntil - now;
    const ts = recent(), cap = BUDGET[prio] || BUDGET.normal;
    return ts.length < cap ? 0 : Math.max(0, 60000 - (now - ts[ts.length - cap]) + 50);
  }
  async function fetchTorn(url, prio) {
    await slot(prio || "normal");
    let d;
    const late = () => sleep(20000).then(() => { throw new Error("Torn API didn't answer in 20 s; try again."); }); // never wait forever
    try {
      const ac = typeof AbortController === "function" ? new AbortController() : null, t = ac ? setTimeout(() => ac.abort(), 20000) : 0;
      try { d = await Promise.race([fetch(url, ac ? { signal: ac.signal } : undefined).then(r => r.json()), late()]); } finally { clearTimeout(t); }
    } catch (e) {
      if (typeof window.PDA_httpGet === "function") d = await Promise.race([window.PDA_httpGet(url).then(r => JSON.parse(r.responseText)), late()]);
      else throw new Error(/abort|20 s/i.test(String(e && (e.name + e.message))) ? "Torn API didn't answer in 20 s; try again." : "Couldn't reach api.torn.com.");
    }
    if (d && d.error) {
      const c = d.error.code;
      if (c === 2 || c === 13) dropKey();           // invalid or disabled key: forget it (API rules)
      if (c === 5) pausedUntil = Date.now() + 60e3; // too many requests: everyone waits a minute
    }
    return d;
  }
  // For new tools: api("v2/user/bars") → data, or throws an Error with .code.
  async function api(path, prio, comment) {
    const key = getKey(); if (!key) throw Object.assign(new Error("Add your API key in the TORN menu."), { code: -1 });
    const d = await fetchTorn("https://api.torn.com/" + path + (path.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key) + "&comment=" + (comment || "TornAddons"), prio);
    if (d && d.error) throw Object.assign(new Error("Torn API error " + d.error.code + ": " + d.error.error + (d.error.code === 16 ? " (needs a Limited key)" : "")), { code: d.error.code });
    return d;
  }
  // Public data from other sites (YATA, Prombot, the restock model on GitHub). Torn PDA's helper, then the userscript manager, then fetch.
  function crossGet(url) {
    if (typeof window.PDA_httpGet === "function") return window.PDA_httpGet(url).then(r => JSON.parse(r.responseText));
    if (typeof GM_xmlhttpRequest === "function") {
      return new Promise((resolve, reject) => GM_xmlhttpRequest({ method: "GET", url, timeout: 20000,
        onload: r => { try { resolve(JSON.parse(r.responseText)); } catch (e) { reject(new Error("Bad data from " + url)); } },
        onerror: () => reject(new Error("Couldn't reach " + new URL(url).host)), ontimeout: () => reject(new Error(new URL(url).host + " timed out")) }));
    }
    return fetch(url).then(r => r.json());
  }

  // ---------- Formatting ----------
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmt = n => Math.round(Number(n) || 0).toLocaleString();
  // 900.1k -> 900k, 52.6k -> 52.6k, 1.12m -> 1.1m: at most one decimal, none from 100 up (amounts under $10k stay exact).
  const sig = a => { const [d, u] = a >= 9.995e8 ? [1e9, "b"] : a >= 9.995e5 ? [1e6, "m"] : [1e3, "k"], v = a / d; return (v >= 99.5 ? Math.round(v) : +v.toFixed(1)) + u; };
  const money = n => { const a = Math.abs(n), sg = n < 0 ? "-" : ""; return sg + "$" + (a >= 1e4 ? sig(a) : Math.round(a).toLocaleString()); };
  const dur = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}h ${String(m).padStart(2, "0")}m` : m ? `${m}m ${String(x).padStart(2, "0")}s` : `${x}s`; };
  const clock = ts => { const d = new Date(ts * 1000); return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
  const attackUrl = id => "https://www.torn.com/loader.php?sid=attack&user2ID=" + id;
  const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';

  // ---------- Shared item list (names, types, market value), 6 h cache ----------
  // Torn's API v2 calls every weapon type "Weapon" and says Primary / Secondary / Melee / Temporary separately (sub_type);
  // the tools use those four as the type, as API v1 did (Dec 18: Gear value showed no weapons).
  const itemType = i => { const t = String((i && i.type) || "");
    if (!/^weapon$/i.test(t)) return t;
    const s = [i.sub_type, i.details && i.details.category, i.weapon_type].map(x => String(x || "")).find(x => /^(Primary|Secondary|Melee|Temporary)$/i.test(x));
    return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : t; };
  let ilMem = null, ilBusy = null; // kept in memory too, and one download at a time however many tools ask
  async function itemList(force) {
    if (!force && ilMem && Date.now() - ilMem.ts < 6 * 36e5) return ilMem.map;
    let c = LS.get("tah_items", null); if (c && c.v !== 2) c = null;
    const t = LS.get("ttp_items", null); // the travel planner keeps the same list
    if (!force && t && t.map && t.v >= 4 && (!c || t.ts > c.ts)) c = { ts: t.ts, map: t.map };
    if (!force && c && Date.now() - c.ts < 6 * 36e5) { ilMem = c; return c.map; }
    if (!ilBusy) ilBusy = readItems().finally(() => { ilBusy = null; });
    return ilBusy;
  }
  async function readItems() {
    const d = await api("v2/torn/items", "low");
    const map = {};
    (Array.isArray(d.items) ? d.items : Object.entries(d.items || {}).map(([id, v]) => Object.assign({ id: +id }, v)))
      .forEach(i => { map[i.id] = [i.name, itemType(i), (i.value && i.value.market_price) || i.market_value || 0]; });
    ilMem = { ts: Date.now(), map };
    LS.set("tah_items", { ts: ilMem.ts, v: 2, map });
    return map;
  }
  const nameIx = new WeakMap(); // each list's names, looked up once
  const byName = (map, name) => {
    let ix = nameIx.get(map); if (!ix) { ix = new Map(); Object.entries(map).forEach(([id, v]) => { const n = String(v[0]).toLowerCase(); if (!ix.has(n)) ix.set(n, id); }); nameIx.set(map, ix); }
    const id = ix.get(String(name).toLowerCase()), v = id != null && map[id]; return v ? { id: +id, name: v[0], type: v[1], mv: v[2] } : null;
  };

  // ---------- Alert sound / vibration ----------
  let audio = null;
  function beep() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.18);
    } catch (e) {}
    try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (e) {}
  }

  // ---------- Top banner stack (shared by every tool) ----------
  function stack() {
    let s = document.getElementById("tah-stack");
    if (!s) { s = document.createElement("div"); s.id = "tah-stack"; document.body.appendChild(s); }
    return s;
  }
  // banner(id, html, {kind, sound}) shows or updates one banner; banner(id, null) removes it.
  function banner(id, html, opts) {
    const s = stack(); let el = document.getElementById("tah-bn-" + id);
    if (html == null) { if (el) el.remove(); return; }
    const isNew = !el;
    if (!el) { el = document.createElement("div"); el.id = "tah-bn-" + id; el.className = "tah-bn " + ((opts && opts.kind) || ""); el.setAttribute("role", "status"); s.appendChild(el); }
    el.innerHTML = html + `<button type="button" class="tah-bn-x" aria-label="Dismiss">✕</button>`;
    el.querySelector(".tah-bn-x").onclick = () => { el.remove(); opts && opts.onDismiss && opts.onDismiss(); };
    if (isNew && opts && opts.sound) beep();
    return el;
  }

  // ---------- Panels for the new tools ----------
  // panel({id, title, render(body), onAction(act, el, ev), onChange(field, el)}) opens a full-screen panel.
  let openPanel = null;
  function panel(def) {
    closePanel(); const gd = document.getElementById("tah-guide"); if (gd) gd.remove();
    const back = !!HUB._fromMenu && def.id !== "menu"; HUB._fromMenu = false; // opened from the menu: "Back" returns there
    const root = document.createElement("div"); root.className = "tah";
    root.innerHTML = `<div class="tah-hd"><h2>${def.title}</h2>${def.guide ? '<button type="button" class="gi" data-a="guide" aria-label="Guide" title="Guide">ⓘ</button>' : ""}${def.refresh ? '<button type="button" data-a="refresh">Refresh</button>' : ""}<button type="button" data-a="close">${back ? "‹ Back" : "Close"}</button></div><div class="tah-body"></div>`;
    document.body.appendChild(root);
    document.documentElement.style.overflow = "hidden";
    const p = { def, root, back, body: root.querySelector(".tah-body") };
    // A section is known by its data-k, else its title without the numbers in it (those change as you type).
    p.was = new Map();
    const dKey = d => d.dataset.k || ((d.querySelector("summary") || {}).textContent || "").replace(/[-+$\d.,%:×()]+/g, " ").replace(/\s+/g, " ").trim();
    p.render = () => {
      if (p.editing()) { p.pending = true; return; } p.pending = false;
      const y = p.body.scrollTop; p.body.querySelectorAll("details").forEach(d => p.was.set(dKey(d), d.open)); // kept while the panel is open, across tabs
      p.body.innerHTML = def.render();
      p.body.querySelectorAll("details").forEach(d => { const k = dKey(d); if (p.was.has(k)) d.open = p.was.get(k); }); // as you left it
      p.body.scrollTop = y; def.after && def.after(p.body);
    };
    // Don't redraw while a number/time box has focus (iOS closes its keypad).
    p.editing = () => { const a = document.activeElement; return a && root.contains(a) && a.tagName === "INPUT" && /^(number|text|time|search)$/.test(a.type); };
    root.addEventListener("focusout", () => setTimeout(() => { if (p.pending && !p.editing()) p.render(); }, 0));
    root.addEventListener("click", e => {
      const a = e.target.closest("[data-a]"); if (!a || a.tagName === "A") return;
      if (a.dataset.a === "close") { closePanel(); if (p.back && HUB.openMenu) HUB.openMenu(); return; }
      if (a.dataset.a === "guide" && def.guide) return HUB.openGuide(def.guide);
      if (a.dataset.a === "refresh" && def.refresh) return def.refresh();
      def.onAction && def.onAction(a.dataset.a, a, e);
    });
    root.addEventListener("change", e => { const f = e.target.dataset && e.target.dataset.f; if (f && def.onChange) def.onChange(f, e.target); });
    openPanel = p;
    p.render();
    return p;
  }
  function closePanel() {
    if (!openPanel) return;
    const p = openPanel; openPanel = null;
    p.root.remove(); document.documentElement.style.overflow = "";
    p.def.onClose && p.def.onClose();
  }
  const rerender = id => { if (openPanel && openPanel.def.id === id) openPanel.render(); };
  const seg = (name, cur, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-a="seg" data-f="${name}" data-v="${v}" class="${String(cur) === String(v) ? "on" : ""}" aria-pressed="${String(cur) === String(v)}">${l}</button>`).join("")}</div>`;

  // ---------- Tool registry ----------
  const mods = [];
  const modOn = LS.get("tah_mods", {});
  const enabled = m => modOn[m.id] != null ? !!modOn[m.id] : m.def !== false;
  const HUB = { LS, PDA_KEY, isPda, getKey, setKey, dropKey, fetchTorn, api, apiWait, crossGet, esc, fmt, money, dur, clock, attackUrl,
    itemList, itemType, byName, beep, stack, banner, sig, panel, closePanel, rerender, seg, sleep, share: {}, FONT, usage: () => recent().length };
  // A tool installed twice (the all-in-one plus its own script) runs once. Tools from separate scripts can arrive
  // after the start: they start right away and the menu updates.
  let started = false;
  HUB.add = m => {
    if (!m || mods.some(x => x.id === m.id)) return;
    mods.push(m);
    if (!started || !enabled(m)) return;
    try { m.init && m.init(); m.started = true; } catch (e) { m.error = e.message; console.error("[Torn Addons] " + m.name, e); }
    HUB.changed && HUB.changed();
  };
  HUB.mods = mods;
  // the stored key only (Settings key box); tools from separate scripts use their own Torn PDA key first
  HUB.lsKey = () => LS.get("tah_key", "") || LS.get("tmt_key", "") || LS.get("ttp_key", "") || LS.get("tmda_key", "");

  // =====================================================================
  // Merit tracker (was a separate script)
  // =====================================================================
  HUB.add({
    id: "merits", name: "Merit tracker", icon: "🏅", desc: "Awards you have and need, nerve plan, crime skills, merit spending",
    init() {
      (function () {
        "use strict";
        if (window.__tmtLoaded) return;
        window.__tmtLoaded = true;

        const VERSION = "3.1.3";
        const PDA_KEY = HUB.PDA_KEY;
        const LS = {
          get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
          set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { HUB.LS.full = Date.now(); } },
          del(k) { try { localStorage.removeItem(k); } catch (e) {} },
        };
        const getKey = HUB.getKey;

        // ---------- API ----------
        async function rawGet(url) { return HUB.fetchTorn(url, "normal"); } // shared API queue
        async function api(path) {
          const key = getKey(); if (!key) throw new Error("NOKEY");
          const d = await rawGet("https://api.torn.com/" + path + (path.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key) + "&comment=MeritTracker");
          if (d && d.error) {
            const c = d.error.code;
            const e = new Error("Torn API error " + c + ": " + d.error.error + (c === 2 ? ". Check your key." : c === 5 ? ". Too many requests; wait a minute." : c === 16 ? ". This needs a Limited access key." : ""));
            e.code = c; throw e;
          }
          return d;
        }

        // ---------- Helpers ----------
        const MEDAL_CAT = { ATK: "Combat", CMT: "Commitment", LVL: "Level", NTW: "Networth", CRM: "Crimes", OTR: "Other", HON: "Honor", RNK: "Rank" };
        const toList = o => !o ? [] : Array.isArray(o) ? o : Object.entries(o).map(([id, v]) => Object.assign({ id: +id }, v));
        const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
        const fmt = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 });
        const short = n => n >= 1e4 ? HUB.sig(n) : fmt(n);
        const pctTxt = p => p == null ? "—" : (p < 0.1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : Math.round(p)) + "%";
        const daysTxt = d => { if (d < 1) return Math.max(1, Math.round(d * 24)) + " h"; const n = d < 100 ? Math.round(d * 10) / 10 : Math.round(d); return n + (n === 1 ? " day" : " days"); };
        // Sort key for "least nerve": known amounts first (smallest first), then nerve-based but unknown, then everything else.
        const nerveKey = a => a.nerve && a.nerve.min != null ? nerveNeed(a.nerve) : a.nerve ? 1e15 : 1e16;
        const dateTxt = ts => ts ? new Date(ts * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";

        // Award id lists may be [1,2,3], [{id, timestamp}], or {id: …}. Returns Map(id -> timestamp|0).
        function awardedMap(ids, times) {
          const m = new Map();
          if (Array.isArray(ids)) ids.forEach((x, i) => {
            if (x && typeof x === "object") m.set(+x.id, +(x.timestamp || x.time || 0));
            else m.set(+x, Array.isArray(times) ? +(times[i] || 0) : 0);
          });
          else if (ids && typeof ids === "object") Object.entries(ids).forEach(([id, v]) => m.set(+id, +(typeof v === "number" ? v : (v && v.timestamp) || 0)));
          return m;
        }

        // First number in a requirement: handles "1,000", "$5,000,000", "10k", "2.5 million".
        function firstNum(s) {
          const m = s.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k|m|b|thousand|million|billion)?\b/i);
          if (!m) return null;
          const mult = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 }[(m[2] || "").toLowerCase()] || 1;
          return parseFloat(m[1]) * mult;
        }

        // ---------- #1 Progress: requirement text -> your personal stat ----------
        // Each rule: [pattern that must match, optional second pattern, how to read your current value, label]
        // Current values come from v1 personalstats (flat keys) and your profile.
        const P = k => c => c.ps ? c.ps[k] : undefined;
        const PROGRESS_RULES = [
          // Specific rules must come before general ones (first match wins).
          [/racing (skill|level)/, null, P("racingskill"), "Racing skill"],
          [/\blevel\b/, null, c => c.prof.level, "Level"],
          [/net ?worth/, null, P("networth"), "Networth"],
          [/donator/, null, P("daysbeendonator"), "Days as donator"],
          [/faction/, /\bdays?\b/, c => c.prof.faction && c.prof.faction.days_in_faction, "Days in faction"],
          [/\byears?\b/, /torn|age|old|play|live|been/, c => c.prof.age != null ? c.prof.age / 365 : undefined, "Years in Torn"],
          [/mexico/, null, P("mextravel"), "Trips to Mexico"],
          [/cayman/, null, P("caytravel"), "Trips to Cayman Islands"],
          [/canada/, null, P("cantravel"), "Trips to Canada"],
          [/hawaii/, null, P("hawtravel"), "Trips to Hawaii"],
          [/united kingdom|london|\buk\b/, null, P("lontravel"), "Trips to the UK"],
          [/argentina/, null, P("argtravel"), "Trips to Argentina"],
          [/switzerland|zurich/, null, P("switravel"), "Trips to Switzerland"],
          [/japan|tokyo/, null, P("japtravel"), "Trips to Japan"],
          [/china|beijing/, null, P("chitravel"), "Trips to China"],
          [/emirates|\buae\b|dubai/, null, P("dubtravel"), "Trips to the UAE"],
          [/south africa|johannesburg/, null, P("soutravel"), "Trips to South Africa"],
          [/abroad|overseas|import/, /item|bought|buy|purchas/, P("itemsboughtabroad"), "Items bought abroad"],
          [/abroad/, /win|won|attack/, P("attackswonabroad"), "Attacks won abroad"],
          [/travel|\bfly\b|flights?|trips?/, null, P("traveltimes"), "Trips abroad"],
          [/xanax/, null, P("xantaken"), "Xanax used"],
          [/ecstasy/, null, P("exttaken"), "Ecstasy used"],
          [/ketamine/, null, P("kettaken"), "Ketamine used"],
          [/\blsd\b/, null, P("lsdtaken"), "LSD used"],
          [/opium/, null, P("opitaken"), "Opium used"],
          [/shroom/, null, P("shrtaken"), "Shrooms used"],
          [/\bspeed\b/, /take|taken|use|dose/, P("spetaken"), "Speed used"],
          [/\bpcp\b/, null, P("pcptaken"), "PCP used"],
          [/vicodin/, null, P("victaken"), "Vicodin used"],
          [/cannabis/, null, P("cantaken"), "Cannabis used"],
          [/overdose/, null, P("overdosed"), "Overdoses"],
          [/drugs?/, null, P("drugsused"), "Drugs used"],
          [/rehab/, null, P("rehabs"), "Rehabs"],
          [/bail|buy .*out of jail|bought out/, null, P("peoplebought"), "People bailed"],
          [/bust/, null, P("peoplebusted"), "Jail busts"],
          [/revive/, null, P("revives"), "Revives"],
          [/bount/, /place/, P("bountiesplaced"), "Bounties placed"],
          [/bount/, null, P("bountiescollected"), "Bounties collected"],
          [/medical/, null, P("medicalitemsused"), "Medical items used"],
          [/blood/, null, P("bloodwithdrawn"), "Blood bags filled"],
          [/candy/, null, P("candyused"), "Candy used"],
          [/alcohol|booze|beer/, null, P("alcoholused"), "Alcohol used"],
          [/energy drink/, null, P("energydrinkused"), "Energy drinks used"],
          [/stat enhancer/, null, P("statenhancersused"), "Stat enhancers used"],
          [/\bbooks?\b/, null, P("booksread"), "Books read"],
          [/nerve refill/, null, P("nerverefills"), "Nerve refills"],
          [/refill/, null, P("refills"), "Energy refills"],
          [/dump/, /find|found/, P("dumpfinds"), "Dump finds"],
          [/\bfind|found\b/, /city|street|item/, P("cityfinds"), "City finds"],
          [/racing skill|racing level/, null, P("racingskill"), "Racing skill"],
          [/race/, /win|won/, P("raceswon"), "Races won"],
          [/race/, null, P("racesentered"), "Races entered"],
          [/mission/, null, P("missionscompleted"), "Missions completed"],
          [/critical/, null, P("attackcriticalhits"), "Critical hits"],
          [/one.?hit kill/, null, P("onehitkills"), "One-hit kills"],
          [/kill ?streak/, null, P("bestkillstreak"), "Best killstreak"],
          [/stealth/, null, P("attacksstealthed"), "Stealthed attacks"],
          [/unarmou?red/, null, P("unarmoredwon"), "Unarmored wins"],
          [/assist/, null, P("attacksassisted"), "Attack assists"],
          [/stalemate/, null, P("attacksdraw"), "Stalemates"],
          [/defend/, null, P("defendswon"), "Defends won"],
          [/mug/, null, P("moneymugged"), "Money mugged"],
          [/respect/, null, P("respectforfaction"), "Respect earned"],
          [/escape|run away|flee/, null, P("yourunaway"), "Escapes"],
          [/pistol/, null, P("pishits"), "Pistol finishing hits"],
          [/shotgun/, null, P("shohits"), "Shotgun finishing hits"],
          [/sub.?machine|\bsmg/, null, P("smghits"), "SMG finishing hits"],
          [/machine gun/, null, P("machits"), "Machine gun finishing hits"],
          [/rifle/, null, P("rifhits"), "Rifle finishing hits"],
          [/heavy artillery/, null, P("heahits"), "Heavy artillery finishing hits"],
          [/temporary|grenade/, null, P("grehits"), "Temporary weapon finishing hits"],
          [/piercing/, null, P("piehits"), "Piercing finishing hits"],
          [/slashing/, null, P("slahits"), "Slashing finishing hits"],
          [/clubbing/, null, P("axehits"), "Clubbing finishing hits"],
          [/mechanical/, null, P("chahits"), "Mechanical finishing hits"],
          [/hand.to.hand|fists|kicks?\b/, null, P("h2hhits"), "Hand-to-hand finishing hits"],
          [/damage/, null, P("attackdamage"), "Total damage"],
          [/attacks?|fights?|opponents?|defeat/, /win|won|defeat|beat/, P("attackswon"), "Attacks won"],
          // Faction (organized) crimes must come before the general "crimes" rule below.
          [/organi[sz]ed crimes?|faction crimes?|\boc\b/, null, P("organisedcrimes"), "Organized crimes"],
          [/vandal/, null, P("vandalism"), "Vandalism offenses"],
          [/theft/, null, P("theft"), "Theft offenses"],
          [/counterfeit/, null, P("counterfeiting"), "Counterfeiting offenses"],
          [/fraud/, null, P("fraud"), "Fraud offenses"],
          [/illicit/, null, P("illicitservices"), "Illicit services offenses"],
          [/cyber/, null, P("cybercrime"), "Cybercrime offenses"],
          [/extortion/, null, P("extortion"), "Extortion offenses"],
          [/illegal production/, null, P("illegalproduction"), "Illegal production offenses"],
          [/crimes?|offen[cs]es?/, null, P("criminaloffenses"), "Criminal offenses"],
          [/job points?/, null, P("jobpointsused"), "Job points used"],
          [/virus/, null, P("virusescoded"), "Viruses coded"],
          [/points?/, /sold|sell/, P("pointssold"), "Points sold"],
          [/points?/, /bought|buy/, P("pointsbought"), "Points bought"],
          [/merits?/, /bought|buy|purchas/, P("meritsbought"), "Merits bought"],
          [/auction/, /won|win/, P("auctionswon"), "Auctions won"],
          [/trades?\b/, null, P("trades"), "Trades"],
          [/items?/, /sent|send/, P("itemssent"), "Items sent"],
          [/\bawards?\b|honors and medals/, null, P("awards"), "Awards"],
        ];
        // ---------- Exact rules per award ID (built from real Torn data, Oct 2026) ----------
        // Every honor/medal up to these IDs is covered explicitly: listed here = tracked, not listed = no
        // progress bar (it isn't a simple count). Only awards newer than this use the keyword rules above.
        const KNOWN_MAX = { honor: 1387, medal: 376 };
        const STAT_LABELS = {};
        const ps = (k, label) => { if (!STAT_LABELS[k]) STAT_LABELS[k] = label; return { get: c => c.ps && c.ps[k], label, stat: k }; };
        // Your own fixes from "Wrong stat?" in a card: award key -> personal stat name, or "none".
        const overrides = LS.get("tmt_overrides", {});
        const saveOverrides = () => LS.set("tmt_overrides", overrides);
        const fn = (get, label, extra) => Object.assign({ get, label }, extra || {});
        const RULES = {};
        const def = (kind, ids, spec) => ids.forEach(id => { RULES[kind + id] = spec; });
        const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
        const H = (ids, spec) => def("honor", ids, spec), M = (ids, spec) => def("medal", ids, spec);
        const FINISH_KEYS = ["heahits", "machits", "rifhits", "smghits", "shohits", "pishits", "grehits", "piehits", "slahits", "axehits", "chahits", "h2hhits"];
        const RANKS = ["Beginner", "Inexperienced", "Rookie", "Novice", "Below Average", "Average", "Reasonable", "Above Average", "Competent", "Highly Competent", "Veteran", "Distinguished", "Highly Distinguished", "Professional", "Star", "Master", "Outstanding", "Celebrity", "Supreme", "Idolized", "Champion", "Heroic", "Legendary", "Elite", "Invincible"];
        const rankIndex = r => { if (!r) return undefined; const s = String(r); const m = RANKS.slice().sort((a, b) => b.length - a.length).find(n => s.startsWith(n)); return m ? RANKS.indexOf(m) + 1 : undefined; };
        const married = c => c.prof.married && c.prof.married.spouse_id ? Number(c.prof.married.duration) || 0 : 0;

        // Honors
        H([1], ps("cityfinds", "City finds"));
        H([3], ps("networthstockmarket", "Current stock market holdings ($)"));
        H([4, 164, 742], ps("jobpointsused", "Job points used"));
        H([7], ps("medicalitemsused", "Medical items used"));
        H([10], ps("networthbank", "Current city bank investment ($)"));
        H([11, 165], ps("traveltimes", "Trips abroad"));
        H([13, 18, 259, 264, 265], fn(c => c.prof.level, "Level"));
        H([15, 16, 17], ps("bestkillstreak", "Best killstreak"));
        H([20, 227], ps("attackcriticalhits", "Critical hits"));
        H([22], ps("defendswon", "Defends won"));
        H([23, 267], ps("revives", "Revives"));
        H([27], ps("attacksstealthed", "Stealthed attacks"));
        H([28], ps("chahits", "Mechanical finishing hits"));
        H([29], ps("cantaken", "Cannabis used")); H([30], ps("exttaken", "Ecstasy used")); H([31], ps("kettaken", "Ketamine used"));
        H([32], ps("lsdtaken", "LSD used")); H([33], ps("opitaken", "Opium used")); H([34], ps("shrtaken", "Shrooms used"));
        H([35], ps("spetaken", "Speed used")); H([36], ps("pcptaken", "PCP used")); H([37], ps("xantaken", "Xanax used")); H([38], ps("victaken", "Vicodin used"));
        H(range(39, 49), ps("attackswon", "Attacks won"));
        H([50, 51, 52], ps("huntingskill", "Hunting skill"));
        H([130], ps("argtravel", "Trips to Argentina")); H([131], ps("mextravel", "Trips to Mexico")); H([132], ps("dubtravel", "Trips to the UAE"));
        H([133], ps("hawtravel", "Trips to Hawaii")); H([134], ps("japtravel", "Trips to Japan")); H([135], ps("lontravel", "Trips to the UK"));
        H([136], ps("soutravel", "Trips to South Africa")); H([137], ps("switravel", "Trips to Switzerland")); H([138], ps("chitravel", "Trips to China"));
        H([139], ps("cantravel", "Trips to Canada")); H([272], ps("caytravel", "Trips to the Cayman Islands"));
        H([140, 151, 834, 836], ps("roundsfired", "Rounds fired"));
        H([141], ps("heahits", "Heavy artillery finishing hits")); H([142], ps("axehits", "Clubbing finishing hits"));
        H([143], ps("grehits", "Temporary weapon finishing hits")); H([144], ps("machits", "Machine gun finishing hits"));
        H([145], ps("pishits", "Pistol finishing hits")); H([146], ps("rifhits", "Rifle finishing hits"));
        H([147], ps("shohits", "Shotgun finishing hits")); H([148], ps("smghits", "SMG finishing hits"));
        H([149], ps("piehits", "Piercing finishing hits")); H([150], ps("slahits", "Slashing finishing hits"));
        H([515], ps("h2hhits", "Fist/kick finishing hits"));
        H([162, 163, 166], fn(married, "Days married"));
        H([216], ps("virusescoded", "Viruses coded"));
        H([228], fn(c => c.ps && Math.min(c.ps.attackswon, c.ps.defendswon), "Lower of attacks won / defends won"));
        H([229, 606, 614], ps("awards", "Total awards"));
        H([232], ps("bountiescollected", "Bounties collected"));
        H([236], ps("totalbountyreward", "Bounty money earned ($)"));
        H([238], ps("dumpfinds", "Dump finds"));
        H([239], ps("bazaarcustomers", "Bazaar customers"));
        H([240, 497, 498, 640], ps("defense", "Defense"));
        H([241, 629, 635, 638], ps("dexterity", "Dexterity"));
        H([242, 505, 506, 550], ps("speed", "Speed"));
        H([243, 643, 646, 647], ps("strength", "Strength"));
        H([245], fn(c => c.ps && c.ps.useractivity / 3600, "Hours active"));
        H([247], ps("largestmug", "Largest single mugging ($)"));
        H([248, 249, 250], ps("peoplebusted", "Jail busts"));
        H([251], ps("criminaloffenses", "Criminal offenses"));
        H([252], ps("peoplebought", "Bails"));
        H([266], ps("refills", "Energy refills")); H([566], ps("nerverefills", "Nerve refills")); H([334], ps("tokenrefills", "Casino token refills"));
        H([268], ps("pointssold", "Points sold"));
        H([270], fn(c => c.ps && (c.ps.attacksdraw || 0) + (c.ps.defendsstalemated || 0), "Stalemates"));
        H([271], ps("itemsdumped", "Items trashed"));
        H([273], ps("auctionswon", "Auctions won"));
        H([274], ps("raceswon", "Races won (all cars; this award needs them in one car)"));
        H([398, 418], ps("bloodwithdrawn", "Blood bags filled"));
        H([490], ps("attacksassisted", "Attack assists"));
        H([517], ps("onehitkills", "One-hit kills"));
        H([525], ps("endurance", "Endurance")); H([530], ps("intelligence", "Intelligence")); H([533], ps("manuallabor", "Manual labor"));
        H([844], fn(c => c.ps && Math.max(c.ps.manuallabor, c.ps.intelligence, c.ps.endurance), "Highest working stat"));
        H([527], fn(c => c.ps && c.ps.statenhancersused, "Stat enhancers used", { target: 1 }));
        H([534], ps("alcoholused", "Alcohol used")); H([537], ps("candyused", "Candy used"));
        H([538], ps("energydrinkused", "Energy drinks used")); H([539], ps("booksread", "Books read"));
        H([541, 542, 543], ps("itemsboughtabroad", "Items imported from abroad"));
        H([546], ps("stockpayouts", "Stock payouts"));
        H([549, 557, 567], fn(c => c.ps && c.ps.traveltime / 86400, "Days in the air"));
        H([552], ps("organisedcrimes", "Organized crimes"));
        H([571], ps("raceswon", "Races won")); H([572], ps("racingskill", "Racing skill")); H([581], ps("racingpointsearned", "Racing points"));
        H([601], ps("attackhits", "Hits"));
        H([611], fn(c => c.ps && Math.min(...FINISH_KEYS.map(k => c.ps[k] || 0)), "Lowest finishing-hit category", { target: 1000 }));
        H([636], ps("missioncreditsearned", "Mission credits earned"));
        H([651, 653, 656, 659], fn(c => Array.isArray(c.prof.education_completed) ? c.prof.education_completed.length : undefined, "Education courses completed"));
        // "Complete all classes in X": courses done in that subject, from Torn's course list.
        H(range(53, 64), { label: "Courses completed in this subject", custom: (c, a) => {
          const subj = (a.desc.match(/classes in (.+)$/i) || [])[1]; const e = subj && eduSubject(c, subj);
          return e ? { cur: e.done, target: e.total, label: `${e.name} courses completed` } : null; } });
        H([607, 244, 620], fn(c => c.perksCount, "Personal perks"));
        H([664], ps("contractscompleted", "Contracts completed"));
        H([679, 686, 687, 690, 694, 704, 708, 720, 721, 723], ps("totalstats", "Total battle stats"));
        H([740, 741, 786], ps("bestdamage", "Best single-hit damage"));
        H([763], ps("unarmoredwon", "Unarmored wins"));
        H([791, 793, 800], ps("specialammoused", "Special ammo used"));
        H([942], ps("hollowammoused", "Hollow point rounds used")); H([943], ps("piercingammoused", "Piercing rounds used"));
        H([944], ps("incendiaryammoused", "Incendiary rounds used")); H([945], ps("tracerammoused", "Tracer rounds used"));
        H([846], ps("attackswonabroad", "Attacks won abroad"));
        H([873], ps("bestactivestreak", "Best daily activity streak (days)"));
        H([903], ps("hospital", "Times hospitalized")); H([906], ps("jailed", "Times jailed"));
        H([1001, 1002, 1003, 1004], ps("attackdamage", "Total damage"));
        H([1005], ps("stockprofits", "Stock market profits ($)")); H([1006], ps("stocklosses", "Stock market losses ($)"));
        H([1014], ps("searchforcashskill", "Search for Cash skill")); H([1025], ps("bootleggingskill", "Bootlegging skill"));
        H([1029], ps("shopliftingskill", "Shoplifting skill")); H([1034], ps("graffitiskill", "Graffiti skill"));
        H([1053], ps("cardskimmingskill", "Card Skimming skill")); H([1064], ps("burglaryskill", "Burglary skill"));
        H([1078], ps("pickpocketingskill", "Pickpocketing skill")); H([1083], ps("hustlingskill", "Hustling skill"));
        H([1104], ps("disposalskill", "Disposal skill")); H([1118], ps("crackingskill", "Cracking skill"));
        H([1130], ps("forgeryskill", "Forgery skill")); H([1277], ps("scammingskill", "Scamming skill")); H([1374], ps("arsonskill", "Arson skill"));

        // Medals
        M(range(1, 25), fn(c => rankIndex(c.prof.rank), "Rank (step on the rank ladder)", { target: a => RANKS.indexOf(a.desc.replace(/^Reach the rank of /i, "").trim()) + 1 }));
        M([26, 27, 28, 29, 108, 109, 148, 149, 150, 151], fn(c => c.prof.faction && c.prof.faction.days_in_faction, "Days in current faction"));
        M([30, 31, 32, 33, 105, 106, 107], ps("peoplebusted", "Jail busts"));
        M(range(34, 53), fn(c => c.prof.level, "Level", { target: a => (a.id - 33) * 5 }));
        M([...range(74, 80), ...range(110, 116), ...range(156, 162)], fn(married, "Days married to your current spouse"));
        // Networth medals: reach the amount, then hold it for the stated days (tracked from daily readings).
        M([...range(89, 96), ...range(236, 241)], { label: "Networth", custom: (c, a) => {
          if (!c.ps || c.ps.networth == null) return null;
          const amount = firstNum(a.desc.replace(/^[^$]*/, "")), days = +((a.desc.match(/(\d+)\s*days/) || [])[1] || 0);
          if (!amount) return null;
          if (c.ps.networth < amount || !days) return { cur: c.ps.networth, target: amount, label: `Networth ($)${days ? `, then hold it ${days} days` : ""}` };
          return { cur: networthDaysHeld(amount), target: days, label: `Days held at $${short(amount)}+ (counted from the tracker's daily readings)`, days: true };
        } });
        M(range(174, 178), ps("attackswon", "Attacks won"));
        M(range(179, 183), ps("defendswon", "Defends won"));
        M(range(184, 186), ps("yourunaway", "Times you escaped"));
        M(range(187, 189), ps("theyrunaway", "Enemies who escaped from you"));
        M(range(190, 194), ps("bestkillstreak", "Best killstreak"));
        M(range(195, 197), ps("attackcriticalhits", "Critical hits"));
        M(range(198, 200), ps("medicalitemsused", "Medical items used"));
        M(range(201, 203), ps("bountiescollected", "Bounties collected"));
        M(range(204, 206), ps("cityfinds", "City finds"));
        M(range(207, 209), ps("traveltimes", "Trips abroad"));
        M(range(210, 214), ps("daysbeendonator", "Days as donator"));
        M(range(215, 224), ps("respectforfaction", "Respect earned for faction"));
        M(range(225, 235), fn(c => c.prof.age != null ? c.prof.age / 365 : undefined, "Years in Torn"));
        M(range(242, 256), ps("criminaloffenses", "Criminal offenses"));
        M(range(257, 271), ps("vandalism", "Vandalism offenses"));
        M(range(272, 286), ps("theft", "Theft offenses"));
        M(range(287, 301), ps("counterfeiting", "Counterfeiting offenses"));
        M(range(302, 316), ps("fraud", "Fraud offenses"));
        M(range(317, 331), ps("illicitservices", "Illicit services offenses"));
        M(range(332, 346), ps("cybercrime", "Cybercrime offenses"));
        M(range(347, 361), ps("extortion", "Extortion offenses"));
        M(range(362, 376), ps("illegalproduction", "Illegal production offenses"));

        // ---------- Nerve: crimes, rates and what each award needs ----------
        // Every Crimes 2.0 crime, its offense category (checked against real stats: Theft = Search for Cash +
        // Shoplifting + Pickpocketing, etc.), its skill stat and its page. "def" = nerve per attempt from the
        // Torn wiki for the cheapest repeatable option, used until your own history gives a measured cost.
        const NERVE_PER_DAY = 288; // natural regen: 1 nerve every 5 minutes
        const CRIMES = {
          1: { k: "sfc", name: "Search for Cash", cat: "theft", skill: "searchforcashskill", route: "searchforcash", def: 2 },
          2: { k: "bootleg", name: "Bootlegging", cat: "counterfeiting", skill: "bootleggingskill", route: "bootlegging", def: 2 },
          3: { k: "graffiti", name: "Graffiti", cat: "vandalism", skill: "graffitiskill", route: "graffiti", def: 3 },
          4: { k: "shoplift", name: "Shoplifting", cat: "theft", skill: "shopliftingskill", route: "shoplifting", def: 4 },
          5: { k: "pickpocket", name: "Pickpocketing", cat: "theft", skill: "pickpocketingskill", route: "pickpocketing", def: 5 },
          6: { k: "cardskim", name: "Card Skimming", cat: "fraud", skill: "cardskimmingskill", route: "cardskimming", def: 6 },
          7: { k: "burglary", name: "Burglary", cat: "theft", skill: "burglaryskill", route: "burglary", def: 6 },
          8: { k: "hustle", name: "Hustling", cat: "fraud", skill: "hustlingskill", route: "hustling", def: 2 },
          9: { k: "disposal", name: "Disposal", cat: "illicitservices", skill: "disposalskill", route: "disposal", def: 6 },
          10: { k: "cracking", name: "Cracking", cat: "cybercrime", skill: "crackingskill", route: "cracking", def: 5 },
          11: { k: "forgery", name: "Forgery", cat: "counterfeiting", skill: "forgeryskill", route: "forgery", def: 5 },
          12: { k: "scamming", name: "Scamming", cat: "fraud", skill: "scammingskill", route: "scamming", def: 10 },
          13: { k: "arson", name: "Arson", cat: null, skill: "arsonskill", route: "arson", def: 10 },
        };
        const CRIME_IDS = Object.fromEntries(Object.entries(CRIMES).map(([id, c]) => [id, c.name]));
        const CRIME_URL = r => "https://www.torn.com/loader.php?sid=crimes#/" + r;
        const JAIL_URL = "https://www.torn.com/jailview.php";
        const CAT_NAME = { theft: "Theft", vandalism: "Vandalism", counterfeiting: "Counterfeiting", fraud: "Fraud", illicitservices: "Illicit Services", cybercrime: "Cybercrime" };
        const BUST_NERVE = 5;
        // def = rough nerve per attempt (forum guides) for crimes you haven't done 5 times; your own cost replaces it after that.
        const MIN_ATTEMPTS_FOR_RATE = 20;

        // Award -> the counter it needs (offense categories, total offenses, busts, crime skills).
        const NERVE = {};
        const nv = (kind, ids, counter) => ids.forEach(id => { NERVE[kind + id] = { counter }; });
        nv("honor", [251], "criminaloffenses");
        nv("medal", range(242, 256), "criminaloffenses");
        nv("medal", range(272, 286), "theft");
        nv("medal", range(257, 271), "vandalism");
        nv("medal", range(287, 301), "counterfeiting");
        nv("medal", range(302, 316), "fraud");
        nv("medal", range(317, 331), "illicitservices");
        nv("medal", range(332, 346), "cybercrime");
        nv("honor", [248, 249, 250], "peoplebusted");
        nv("medal", [30, 31, 32, 33, 105, 106, 107], "peoplebusted");
        const SKILL_HONOR = { 1014: 1, 1025: 2, 1029: 4, 1034: 3, 1053: 6, 1064: 7, 1078: 5, 1083: 8, 1104: 9, 1118: 10, 1130: 11, 1277: 12, 1374: 13 };
        Object.entries(SKILL_HONOR).forEach(([hid, cid]) => { NERVE["honor" + hid] = { counter: "skill:" + CRIMES[cid].k, skill: true }; });
        const NERVE_UNKNOWN = {};
        [...range(347, 361)].forEach(id => { NERVE_UNKNOWN["medal" + id] = "No current crime counts as Extortion, so this can't be progressed right now."; });
        [...range(362, 376)].forEach(id => { NERVE_UNKNOWN["medal" + id] = "No current crime counts as Illegal Production, so this can't be progressed right now."; });
        NERVE_UNKNOWN.honor552 = "Organized crimes don't use your nerve.";

        // Per-crime stats for all 13 crimes (13 calls, cached 6 h), plus snapshots over time so rates can follow
        // your skill: recent success rate and skill gain are used once you've done 20+ attempts since a snapshot.
        async function loadRates(ctx, hH, hM, force) {
          let cache = LS.get("tmt_crimes13", null);
          // Your offense count and crime skills right now: if they moved since the crime stats were read, read those again
          // too, so skill, attempts and success rates all describe the same moment (a stale attempt count next to a fresh
          // skill made the skill gain, and so the plan, jump around between opens).
          const ps1 = ctx.ps || {}, sig = (Number(ps1.criminaloffenses) || 0) + "|" + Object.values(CRIMES).map(c => Number(ps1[c.skill]) || 0).join(",");
          if (force || !cache || Date.now() - cache.ts > 216e5 || cache.sig !== sig) {
            const crimes = {}, old = (cache && cache.crimes) || {};
            let ok = true, missed = 0;
            const readOne = async id => {
              if (!ok) return;
              try {
                const d = await api("v2/user/" + id + "/crimes");
                const c = d.crimes || d, at = c.attempts || {};
                crimes[id] = { success: Number(at.success) || 0, total: Number(at.total) || 0, nerve: Number(c.nerve_spent) || 0, skill: c.skill != null ? Number(c.skill) : undefined };
              } catch (e) { if (e.code === 2 || e.code === 5 || e.code === 16) { ok = false; return; } if (old[id]) crimes[id] = old[id]; missed++; }
            };
            // The first on its own (a key that can't read them stops here), then the rest together.
            const ids = Object.keys(CRIMES); await readOne(ids[0]); await Promise.all(ids.slice(1).map(readOne));
            // a crime that couldn't be read keeps its last numbers (instead of dropping out of the plan until the next read)
            // "retry": read again next time, up to 3 times (a crime Torn never answers for would cost 13 calls on every open)
            const tries = missed ? (cache && cache.want === sig ? Number(cache.tries) || 0 : 0) + 1 : 0;
            if (ok || !cache) { cache = { ts: Date.now(), crimes, sig: missed && tries < 3 ? "retry" : sig, want: sig, tries }; LS.set("tmt_crimes13", cache); }
          }
          const crimes = cache.crimes || {};
          const ps0 = ctx.ps || {};
          // Snapshot history: [t, {id: [success, total, nerve, skill]}], one every 6 h at most, 30 days kept.
          let hist = LS.get("tmt_crime_hist", []).filter(h => cache.ts - h.t < 30 * 864e5);
          const snap = {};
          // Skill: Torn's crime stats give it with decimals, your personal stats may give a whole number; the decimals win
          // when they agree (a whole number moves too seldom to measure gains over a few dozen attempts).
          const skillOf = (c, x) => { const pv = Number(ps0[c.skill]) || 0, cv = x && x.skill != null ? Number(x.skill) : NaN;
            return cv % 1 && (!pv || (cv >= pv - 0.01 && cv < pv + 1)) ? cv : pv || (cv > 0 ? cv : 0); };
          Object.entries(CRIMES).forEach(([id, c]) => { const x = crimes[id]; if (x) snap[id] = [x.success, x.total, x.nerve, skillOf(c, x)]; });
          if (!hist.length || cache.ts - hist[hist.length - 1].t > 216e5) { hist.push({ t: cache.ts, c: snap }); LS.set("tmt_crime_hist", hist.slice(-120)); }
          const model = {};
          Object.entries(CRIMES).forEach(([id, c]) => {
            const x = crimes[id] || { success: 0, total: 0, nerve: 0 };
            const skill = skillOf(c, x);
            const per = x.total >= 5 && x.nerve > 0 ? x.nerve / x.total : (c.def || null);
            let rate = x.total >= MIN_ATTEMPTS_FOR_RATE && x.success > 0 ? x.success / x.total : null, rateSrc = rate ? "all-time" : null;
            let gain = x.total >= MIN_ATTEMPTS_FOR_RATE && skill > 1 ? (skill - 1) / x.total : null, gainSrc = gain ? "all-time" : null, gainR = null, sMid = null, dS = 0;
            // Recent success rate: since the newest snapshot 20+ attempts back. Recent skill gain: since the newest snapshot
            // far enough back for the skill to have moved measurably (1+ point when both readings have decimals, else 5+)
            // over 50+ attempts. Before Dec 19 it used the same 20 attempts, and a stretch like that, whose skill moved by a
            // whole-number tick or hardly at all, made skill honors jump (Pay Dirt: from next up to day 150 between opens).
            let rateDone = false, gainDone = false;
            for (let i = hist.length - 1; i >= 0 && !(rateDone && gainDone); i--) {
              const b = hist[i].c[id]; if (!b) continue;
              const dT = x.total - b[1], d = skill - b[3];
              if (!rateDone && dT >= MIN_ATTEMPTS_FOR_RATE) { rateDone = true; if (x.success - b[0] > 0) { rate = (x.success - b[0]) / dT; rateSrc = "recent"; } }
              if (!gainDone && dT >= 50 && d >= (skill % 1 && b[3] % 1 ? 1 : 5)) { gainDone = true; gain = d / dT; gainSrc = "recent"; gainR = gain; sMid = (skill + b[3]) / 2; dS = d; }
            }
            model[c.k] = { id: +id, k: c.k, name: c.name, cat: c.cat, route: c.route, skill, per, measured: x.total >= 5 && x.nerve > 0, rate, rateSrc, gain, gainSrc, gainR, sMid, dS, total: x.total, success: x.success, nerve: x.nerve };
          });
          // #68 Skill gain slows as skill rises: gain per attempt = g·e^(−k·skill). k from your crimes: the k that makes
          // your all-time attempts fit both your skill and your recent gain; the median over your crimes.
          const ks = [];
          Object.values(model).forEach(m => {
            if (!m.gainR || m.dS < 1 || m.skill < 10 || m.skill >= 100 || m.total < 100) return;
            const sk = m.skill, sm = m.sMid, g = m.gainR, T = m.total;
            const f = k => k < 1e-9 ? (sk - 1) / g : (Math.exp(k * (sk - sm)) - Math.exp(k * (1 - sm))) / (k * g);
            if (T >= f(0)) { ks.push(0); return; }
            let lo = 0, hi = 0.3;
            if (T <= f(hi)) { ks.push(hi); return; }
            for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (f(mid) > T) lo = mid; else hi = mid; }
            ks.push((lo + hi) / 2);
          });
          ks.sort((p, q) => p - q);
          const K = ks.length ? (ks[(ks.length - 1) >> 1] + ks[ks.length >> 1]) / 2 : null;
          Object.values(model).forEach(m => {
            if (!m.gain || m.skill >= 100) return;
            m.gainSeen = m.gain;
            if (K == null) return;
            const sk = m.skill;
            // your gain at your skill now, then attempts to 100 along the curve; "gain" becomes the average to 100
            const gs = m.gainR ? m.gainR * Math.exp(-K * (sk - m.sMid)) : K < 1e-9 ? m.gain : (1 - Math.exp(-K * (sk - 1))) / (K * m.total);
            if (!(gs > 0)) return;
            const to = K < 1e-9 ? (100 - sk) / gs : (Math.exp(K * (100 - sk)) - 1) / (K * gs);
            m.gainNow = gs; m.toMax = to; m.gain = (100 - sk) / to;
          });
          ctx.skillK = K; ctx.skillKn = ks.length;
          const bt = (ps0.peoplebusted || 0) + (ps0.failedbusts || 0);
          model.bust = { k: "bust", name: "Jail busts", per: BUST_NERVE, rate: bt >= MIN_ATTEMPTS_FOR_RATE ? (ps0.peoplebusted || 0) / bt : null, rateSrc: bt >= MIN_ATTEMPTS_FOR_RATE ? "all-time" : null, total: bt, success: ps0.peoplebusted || 0, url: JAIL_URL };
          ctx.nerveUse = nerveUse(ctx, crimes, bt, cache.ts);
          return model;
        }

        // Lifetime average from account age; recent averages from snapshots the script saves on each refresh.
        function nerveUse(ctx, crimes, bustAttempts, ts) {
          const byCrime = Object.entries(crimes).map(([id, c]) => ({ name: CRIME_IDS[id], nerve: c.nerve })).filter(c => c.nerve > 0);
          const bustNerve = bustAttempts * BUST_NERVE;
          if (bustNerve) byCrime.push({ name: "Jail busts", nerve: bustNerve, approx: true });
          byCrime.sort((a, b) => b.nerve - a.nerve);
          const total = byCrime.reduce((n, c) => n + c.nerve, 0);
          if (!Object.keys(crimes).length) return null;
          const ageDays = Math.max(1, Number(ctx.prof.age) || 1);
          let hist = LS.get("tmt_nerve_hist", []).filter(h => ts - h.t < 120 * 864e5 && h.t <= ts);
          const last = hist[hist.length - 1];
          if (!last || (ts - last.t > 36e5 && last.n !== total) || ts - last.t > 864e5) hist.push({ t: ts, n: total });
          else if (last.n !== total) { last.t = ts; last.n = total; }
          hist = hist.slice(-200);
          LS.set("tmt_nerve_hist", hist);
          const windowAvg = days => {
            const cutoff = ts - days * 864e5;
            const older = hist.filter(h => h.t <= ts - 864e5);
            if (!older.length) return null;
            const base = older.filter(h => h.t >= cutoff)[0] || older[older.length - 1];
            const span = (ts - base.t) / 864e5;
            return span >= 1 ? { perDay: (total - base.n) / span, days: span } : null;
          };
          return { total, byCrime, ageDays, lifetime: total / ageDays, week: windowAvg(7), month: windowAvg(30), firstSnap: hist[0] && hist[0].t };
        }

        const useRate = () => state.nerveMode !== "min";
        // What one attempt of each action does to each counter. Offense counters move by your success rate
        // (or 1 if "every attempt succeeds"); skill counters by your skill gain per attempt.
        function actions(ctx, forceMin) {
          const m = ctx && ctx.rates; if (!m) return {};
          const out = {};
          Object.values(m).forEach(x => {
            if (!x.per) return;
            const r = !forceMin && useRate() && x.rate ? x.rate : 1;
            const counters = {};
            if (x.k === "bust") counters.peoplebusted = r;
            else {
              if (x.cat) { counters[x.cat] = r; counters.criminaloffenses = r; }
              if (x.gain) counters["skill:" + x.k] = x.gain;
            }
            out[x.k] = { k: x.k, name: x.name, per: x.per, counters, x, url: x.url || CRIME_URL(x.route) };
          });
          return out;
        }
        const counterValue = (ctx, c) => c.startsWith("skill:") ? ((ctx.rates[c.slice(6)] || {}).skill || 0) : (Number(ctx.ps && ctx.ps[c]) || 0);

        function nerveFor(a, ctx) {
          if (a.have) return null;
          const spec = NERVE[a.key];
          if (!spec || !a.prog) return NERVE_UNKNOWN[a.key] ? { unknown: NERVE_UNKNOWN[a.key] } : null;
          const remaining = Math.max(0, a.prog.target - a.prog.cur);
          const opts = mode => Object.values(actions(ctx, mode === "min")).filter(o => o.counters[spec.counter] > 0).map(o => {
            const attempts = Math.ceil(remaining / o.counters[spec.counter]);
            return { o, attempts, cost: Math.ceil(attempts * o.per) };
          }).sort((p, q) => p.cost - q.cost);
          const mn = opts("min"), rl = opts("rate");
          if (!mn.length) {
            if (spec.skill) return { unknown: "Uses nerve, but you need about " + MIN_ATTEMPTS_FOR_RATE + " attempts at this crime before skill gain per attempt can be measured." };
            return null;
          }
          const best = rl[0], cheap = mn[0];
          return {
            remaining: Math.ceil(remaining), skill: !!spec.skill,
            min: cheap.cost, minVia: cheap.o.name, real: best.cost, realVia: best.o.name, attempts: best.attempts,
            action: best.o.k, url: best.o.url, per: best.o.per, rate: best.o.x.rate, rateSrc: best.o.x.rateSrc, rateInfo: best.o.x,
            gainSrc: spec.skill ? best.o.x.gainSrc : null,
          };
        }
        const nerveNeed = n => n && n.min != null ? (useRate() ? n.real : n.min) : null;

        // ---------- Nerve plan ----------
        // The least total nerve for every merit, worked out exactly, then ordered so the quickest merits come first.
        // One attempt moves every counter it touches (its offense category, Total offenses and its skill).
        //   least(): skill honors and busts first (only one crime moves each, so those attempts are needed anyway), then
        //   each offense category's shortfall on its cheapest crime per success, then Total offenses' shortfall on the
        //   cheapest crime per success overall. Each crime gets that many attempts, no more.
        //   run(): each step picks the stop that costs the least nerve per merit, looking 2 awards ahead, within those
        //   attempts. Without caps it's the old order: quickest merits, but it can spend nerve twice (theft medals
        //   filled with Search for Cash, then Pickpocketing's skill-honor attempts overshoot them).
        // Skill honors use your measured skill gain per attempt (rough: gains usually slow down at higher skill).
        // Alan, Dec 25: don't train past skill 100 if possible. Attempts at a crime already at 100 raise no skill, so (unless
        // "Past skill 100" is set to Least nerve) every medal is filled with crimes still under 100 first, and what can't be
        // comes at the very end. soft = attempts left to skill 100 per crime. A crime without a measured gain counts as taking
        // as many attempts in all as your other crimes do.
        function toHundred(acts) {
          const xs = Object.values(acts).map(o => o.x).filter(x => x.k !== "bust"), left = x => Math.max(0, Math.ceil((100 - x.skill) / x.gain - 1e-9));
          const all = xs.filter(x => x.gain && x.skill < 100).map(x => (x.total || 0) + left(x)).sort((a, b) => a - b), mid = all.length ? all[all.length >> 1] : null;
          const soft = { bust: Infinity };
          xs.forEach(x => { soft[x.k] = x.skill >= 100 ? 0 : x.gain ? left(x) : mid == null ? Infinity : Math.max(0, mid - (x.total || 0)); });
          return soft;
        }
        function leastNerve(acts, pending, cnt, soft) {
          const n = {}, need = {};
          Object.keys(acts).forEach(k => { n[k] = 0; });
          pending.forEach(p => { need[p.counter] = Math.max(need[p.counter] || 0, p.target - cnt[p.counter]); });
          const got = c => Object.entries(n).reduce((t, [k, v]) => t + v * (acts[k].counters[c] || 0), 0);
          const movers = c => Object.values(acts).filter(o => o.counters[c] > 0);
          Object.keys(need).forEach(c => { const m = movers(c); if (m.length === 1 && need[c] > 0) n[m[0].k] = Math.max(n[m[0].k], Math.ceil(need[c] / m[0].counters[c] - 1e-9)); });
          const fill = c => {
            let short = need[c] - got(c); const m = movers(c).sort((a, b) => a.per / a.counters[c] - b.per / b.counters[c]); if (short <= 1e-9 || !m.length) return;
            if (soft) for (const o of m) {
              const k = Math.min(Math.max(0, soft[o.k] - n[o.k]), Math.ceil(short / o.counters[c] - 1e-9));
              if (k > 0) { n[o.k] += k; short -= k * o.counters[c]; }
              if (short <= 1e-9) return;
            }
            n[m[0].k] += Math.ceil(short / m[0].counters[c] - 1e-9);
          };
          Object.keys(need).filter(c => c !== "criminaloffenses" && movers(c).length > 1).forEach(fill);
          if (need.criminaloffenses) fill("criminaloffenses");
          return n;
        }
        function buildPlan() {
          const ctx = lastCtx; if (!ctx || !ctx.ps || !ctx.rates) return null;
          const all = actions(ctx), skip = new Set(state.skipCrimes || []);
          const acts = Object.fromEntries(Object.entries(all).filter(([k]) => !skip.has(k)));
          const cnt0 = {};
          Object.values(acts).forEach(o => Object.keys(o.counters).forEach(c => { cnt0[c] = counterValue(ctx, c); }));
          const pending0 = awards.filter(a => !a.have && NERVE[a.key] && a.prog && Object.values(acts).some(o => o.counters[NERVE[a.key].counter] > 0))
            .map(a => ({ a, counter: NERVE[a.key].counter, target: a.prog.target }));
          const soft = state.past100 === "any" ? null : toHundred(acts);
          // With soft: first everything that still raises a skill, then what's left past 100.
          function run(caps, soft) {
            const cnt = Object.assign({}, cnt0), done = {};
            let pending = pending0.slice();
            const steps = [], byAction = {};
            let cum = 0, merits = 0, guard = 0, late = !soft, pastCost = 0;
            const roomOf = o => { const d = done[o.k] || 0, r = caps ? (caps[o.k] || 0) - d : Infinity; return late ? r : Math.min(r, Math.max(0, soft[o.k] - d)); };
            // Do `attempts` of crime o: move its counters, collect the awards it finishes, add or extend a step.
            const apply = (o, attempts) => {
              const cost = Math.ceil(attempts * o.per), past = !!soft && (done[o.k] || 0) >= soft[o.k];
              if (past) pastCost += cost;
              done[o.k] = (done[o.k] || 0) + attempts;
              Object.entries(o.counters).forEach(([c, g]) => { cnt[c] += attempts * g; });
              const earned = pending.filter(p => cnt[p.counter] >= p.target - 1e-6);
              pending = pending.filter(p => !earned.includes(p));
              cum += cost; merits += earned.length;
              const x = o.x;
              const ba = byAction[o.k] || (byAction[o.k] = { name: o.name, attempts: 0, cost: 0, merits: 0, per: o.per, rate: x.rate, known: !!x.rate, measured: x.measured !== false });
              ba.attempts += attempts; ba.cost += cost; ba.merits += earned.length;
              let last = steps[steps.length - 1];
              if (!last || last.k !== o.k || last.past !== past) steps.push(last = { k: o.k, past, action: o.name, url: o.url, attempts: 0, cost: 0, cum, merits, earned: [], at: {} });
              // the attempt in this step where each award lands
              earned.forEach(p => { const g = o.counters[p.counter] || 1; last.at[p.a.key] = last.attempts + Math.max(1, Math.min(attempts, Math.ceil((attempts * g - (cnt[p.counter] - p.target)) / g - 1e-9))); });
              last.attempts += attempts; last.cost += cost; last.cum = cum; last.merits = merits; last.earned.push(...earned.map(p => p.a));
            };
            while (pending.length && guard++ < 3000) {
              let best = null;
              for (const o of Object.values(acts)) {
                const room = roomOf(o);
                if (room <= 0) continue;
                const gaps = pending.filter(p => o.counters[p.counter] > 0).map(p => Math.max(0, Math.ceil((p.target - cnt[p.counter]) / o.counters[p.counter] - 1e-9)));
                if (!gaps.length) continue;
                const stops = [...new Set(gaps)].filter(g => g <= room).sort((x, y) => x - y).slice(0, 2);
                for (const st0 of stops) {
                  const n = gaps.filter(g => g <= st0).length, cost = Math.ceil(st0 * o.per), ratio = cost / n;
                  if (!best || ratio < best.ratio - 1e-9 || (Math.abs(ratio - best.ratio) < 1e-9 && cost < best.cost)) best = { o, attempts: st0, cost, ratio };
                }
              }
              if (best) { apply(best.o, best.attempts); continue; }
              // Within the shares no crime finishes an award on its own (Total offenses medals): finish the cheapest one
              // with several crimes, cheapest per success first.
              let combo = null;
              for (const p of pending) {
                let need = p.target - cnt[p.counter], cost = 0; const use = [];
                const os = Object.values(acts).filter(o => o.counters[p.counter] > 0 && roomOf(o) > 0)
                  .sort((x, y) => x.per / x.counters[p.counter] - y.per / y.counters[p.counter]);
                for (const o of os) {
                  if (need <= 1e-9) break;
                  const n = Math.min(roomOf(o), Math.ceil(need / o.counters[p.counter] - 1e-9));
                  use.push([o, n]); need -= n * o.counters[p.counter]; cost += Math.ceil(n * o.per);
                }
                if (need <= 1e-9 && (!combo || cost < combo.cost)) combo = { use, cost };
              }
              if (!combo && !late) {
                // Nothing more can be finished under 100: use up those attempts (they count toward the rest), then go past it.
                Object.values(acts).forEach(o => { const n = roomOf(o); if (n > 0 && isFinite(n) && pending.some(p => o.counters[p.counter] > 0)) apply(o, n); });
                late = true; continue;
              }
              if (!combo) break;
              combo.use.forEach(([o, n]) => { if (n > 0) apply(o, n); });
            }
            return { steps, total: cum, merits, byAction, left: pending.length, pastCost };
          }
          const quick = run(null), least = run(leastNerve(acts, pending0, cnt0));
          let use = least.left <= quick.left && least.total <= quick.total ? least : quick, extra = 0;
          if (soft) { const u = run(leastNerve(acts, pending0, cnt0, soft), soft); if (u.left <= use.left) { extra = Math.max(0, u.total - use.total); use = u; } }
          const blocked = awards.filter(a => !a.have && NERVE[a.key] && a.prog && !Object.values(acts).some(o => o.counters[NERVE[a.key].counter] > 0) && Object.values(all).some(o => o.counters[NERVE[a.key].counter] > 0)).length;
          return Object.assign({}, use, { blocked, all, extra, saved: Math.max(0, quick.total - use.total) });
        }

        const segHTML = (f, opts) => `<div class="seg" role="group">${opts.map(([v, label]) => { const on = String(state[f] == null || state[f] === "" ? opts[0][0] : state[f]) === v; return `<button type="button" data-a="set" data-f="${f}" data-v="${v}" class="${on ? "on" : ""}" aria-pressed="${on}">${label}</button>`; }).join("")}</div>`;
        const det = (id, summary, inner) => `<details data-d="${id}"${openDetails.has(id) ? " open" : ""}><summary>${summary}</summary>${inner}</details>`;

        // ---------- Crime skills (#39) ----------
        function skillsHTML() {
          const ctx = lastCtx;
          if (!ctx || !ctx.rates || !ctx.rates.sfc) return `<p class="msg">Tap Refresh to load your crime stats. Your key needs Limited access for per-crime numbers.</p>`;
          const inv = Object.fromEntries(Object.entries(SKILL_HONOR).map(([h, c]) => [c, +h]));
          const rows = Object.entries(CRIMES).map(([id, c]) => {
            const x = ctx.rates[c.k] || { skill: 0 };
            const hon = awards.find(a => a.key === "honor" + inv[id]);
            const feeds = c.cat ? awards.filter(a => !a.have && NERVE[a.key] && NERVE[a.key].counter === c.cat).length : 0;
            const est = hon && !hon.have && hon.nerve && hon.nerve.min != null ? hon.nerve : null;
            const merits = feeds + (hon && !hon.have ? 1 : 0);
            return { id: +id, c, x, hon, feeds, est, merits };
          });
          const sorts = {
            merits: (a, b) => b.merits - a.merits || (b.x.skill || 0) - (a.x.skill || 0),
            skill: (a, b) => (b.x.skill || 0) - (a.x.skill || 0) || a.id - b.id,
            nerve: (a, b) => (a.est ? a.est.real : 1e12) - (b.est ? b.est.real : 1e12) || (b.x.skill || 0) - (a.x.skill || 0),
          };
          rows.sort(sorts[state.skillSort] || sorts.merits);
          const done = rows.filter(r => r.hon && r.hon.have).length;
          const card = r => {
            const x = r.x, sk = Math.min(100, Number(x.skill) || 0);
            const rate = x.rate != null ? `${Math.round(x.rate * 100)}% succeed` : x.total ? `${fmt(x.total)} of ${MIN_ATTEMPTS_FOR_RATE} attempts for a rate` : "not tried yet";
            const honLine = !r.hon ? "" : r.hon.have ? `<div class="sk-h got">✓ ${esc(r.hon.name)} (skill 100)</div>`
              : r.est ? `<div class="sk-h"><b>${esc(r.hon.name)}</b> at skill 100: about ${fmt(r.est.attempts)} attempts, ${short(r.est.real)} nerve, ${daysTxt(r.est.real / Math.max(1, Number(state.nerveBudget) || NERVE_PER_DAY))}</div>`
              : `<div class="sk-h"><b>${esc(r.hon.name)}</b> at skill 100: ${x.total >= MIN_ATTEMPTS_FOR_RATE ? "no skill gain measured yet" : `needs ${MIN_ATTEMPTS_FOR_RATE} attempts to estimate`}</div>`;
            return `<div class="sk">
              <div class="sk-top"><b>${esc(r.c.name)}</b><span class="sk-lv">${fmt(Math.round(sk * 100) / 100)}<small>/100</small></span></div>
              <div class="pb"><span class="bar"><i class="${sk >= 100 ? "full" : ""}" style="width:${sk}%"></i></span></div>
              <div class="sk-sub">${r.c.cat ? esc(CAT_NAME[r.c.cat]) : "No offense category"} · ${fmt(x.total || 0)} attempts · ${rate}${x.per ? ` · ${fmt(Math.round(x.per * 10) / 10)} nerve each${x.measured ? "" : " (wiki)"}` : ""}${x.gain ? ` · +${(x.gainNow || x.gain).toFixed(3)} skill/attempt` : ""}</div>
              ${honLine}
              <div class="sk-f"><span>${r.feeds ? `Feeds ${r.feeds} missing ${esc(CAT_NAME[r.c.cat])} medal${r.feeds === 1 ? "" : "s"} and Total offenses` : r.c.cat ? `All ${esc(CAT_NAME[r.c.cat])} medals done` : "Counts toward no offense medals yet"}</span>
                <a class="go" href="${CRIME_URL(r.c.route)}">Go</a></div>
            </div>`;
          };
          return `<div class="plan">
            <div class="hero"><div class="hero-main"><span class="big">${done}</span><span class="unit">/ 13</span></div>
              <div class="hero-sub">crime skill honors earned</div></div>
            <p class="msg">${ctx.skillK != null ? `Skill gain per attempt: ${slowTxt(ctx.skillK)} (learned from ${ctx.skillKn} of your crimes). Attempts to 100 follow that.` : "Attempts to 100 assume today's skill gain; it learns how much gains slow once a crime has 100+ attempts and a recent gain from your refreshes."}</p>
            <div class="pset"><div class="fld"><span>Sort</span>${segHTML("skillSort", [["merits", "Most merits"], ["nerve", "Least nerve"], ["skill", "Skill"]])}</div></div>
            <div class="sks">${rows.map(card).join("")}</div>
          </div>`;
        }

        // How much gains slow per 10 skill, from k.
        const slowTxt = K => K < 0.001 ? "barely slowing" : `about ${Math.round((1 - Math.exp(-10 * K)) * 100)}% slower every 10 skill`;

        // ---------- Spend merits (#12) ----------
        function meritsHTML() {
          const info = meritInfo();
          if (!info) return `<p class="msg">Tap Refresh to load your merits.</p>`;
          if (!info.has) return `<p class="msg">Your key couldn't read your merit upgrades. A Limited key, or a key with the "merits" selection, fixes this.</p>`;
          const plan = meritPlan(info);
          const spentAll = MERIT_UP.length * 55;
          const srcTxt = { torn: "from Torn", corrected: "estimate, corrected by you", estimate: "estimate" }[info.src];
          const buys = plan.buys.length ? plan.buys.map(b => `<li><div class="tl-top"><b>${esc(b.u.name)}</b><span class="day">${b.cost} merit${b.cost === 1 ? "" : "s"}</span></div>
              <div class="tl-sub">Level ${b.from} → ${b.to} · ${meritEffect(b.u, b.to)} in total</div></li>`).join("")
            : `<li><div class="tl-sub">${info.avail ? "Nothing affordable left for this focus. Save up for the next level." : "No unspent merits right now."}</div></li>`;
          const groups = ["General", "Battle stats", "Combat", "Weapon mastery"];
          const table = groups.map(g => `<h3 class="sec">${g}</h3><div class="split">${MERIT_UP.filter(u => u.grp === g).map(u => {
              const l = info.levels[u.key] || 0;
              return `<div class="mr"><div class="mr-top"><span class="sp-name">${esc(u.name)}${u.name === plan.main ? ' <span class="q" title="Main weapon">★</span>' : ""}</span><span class="mr-l">${l}/10</span></div>
                <div class="pips">${Array.from({ length: 10 }, (_, i) => `<i class="${i < l ? "on" : ""}"></i>`).join("")}</div>
                <div class="sp-sub">${l ? meritEffect(u, l) : "Not started"}${l < 10 ? ` · next level costs ${l + 1}` : " · maxed"}</div></div>`;
            }).join("")}</div>`).join("");
          const weapons = Object.keys(MASTERY_STAT);
          return `<div class="plan">
            <div class="hero"><div class="hero-main"><span class="big">${fmt(info.avail)}</span><span class="unit">unspent</span></div>
              <div class="hero-sub">merits (${srcTxt})<br><b>${fmt(info.used)}</b> of ${fmt(spentAll)} spent on upgrades</div></div>
            <div class="pset">
              <label class="fld" for="tmt-mavail"><span>Unspent</span><input id="tmt-mavail" class="num" type="number" min="0" inputmode="numeric" data-f="meritAvail" value="${info.avail}"></label>
              <div class="fld"><span>Focus</span>${segHTML("meritFocus", Object.entries(FOCUS).map(([k, f]) => [k, f.label]))}</div>
              <label class="fld" for="tmt-mw"><span>Main weapon</span><select id="tmt-mw" data-f="mainWeapon"><option value="">Auto: ${esc(mainWeapon())}</option>${weapons.map(w => `<option value="${w}" ${state.mainWeapon === w ? "selected" : ""}>${w}</option>`).join("")}</select></label>
            </div>
            ${info.src !== "torn" ? `<p class="msg">Estimate: Torn didn't return your unspent merits. If it's off, type the number from Torn's Merits page.</p>` : ""}
            <h3 class="sec">Suggested buys, in order${plan.buys.length ? ` · ${info.avail - plan.left} merits` : ""}</h3>
            <ol class="tl">${buys}</ol>
            ${table}
          </div>`;
        }

        function useHTML(budget) {
          const u = lastCtx && lastCtx.nerveUse;
          if (!u) return "";
          const tile = (val, label, sub) => {
            const v = val == null ? null : Math.round(val);
            const on = v != null && v === Math.round(budget);
            return `<div class="u${on ? " on" : ""}"><b>${v == null ? "—" : fmt(v)}</b><small>${label}</small>${sub ? `<span class="ds">${sub}</span>` : ""}
              ${v != null && v > 0 ? `<button type="button" data-a="set" data-f="nerveBudget" data-v="${v}" ${on ? 'aria-pressed="true"' : ""}>${on ? "In use" : "Use"}</button>` : ""}</div>`;
          };
          const recent = u.week || u.month;
          const recentLabel = recent ? (recent.days >= 6.5 ? "last 7 days" : `last ${recent.days < 2 ? Math.round(recent.days * 24) + " h" : Math.round(recent.days) + " days"}`) : "recent";
          const pctRegen = Math.round(u.lifetime / NERVE_PER_DAY * 100);
          const top = u.byCrime.slice(0, 4).map(c => `${esc(c.name)} ${fmt(c.nerve)}`).join(" · ");
          return `<h3 class="sec">Your nerve use</h3>
            <div class="use">
              ${tile(u.lifetime, "per day, all time", `${fmt(u.total)} in ${fmt(u.ageDays)} days`)}
              ${tile(recent ? recent.perDay : null, "per day, " + recentLabel, recent ? "" : "builds up from your refreshes")}
              ${tile(NERVE_PER_DAY, "natural regen", "1 every 5 min")}
            </div>
            <p class="msg">You use <b>${pctRegen}%</b> of your natural regen. Spent so far: ${top}${u.byCrime.length > 4 ? ", and more" : ""}.</p>`;
        }

        // What an award on the path is for
        const awInfo = a => `<div class="awi"><div class="awi-h"><b>${esc(a.name)}</b><span>${a.kind === "medal" ? "Medal" : "Honor"}${a.cat ? ` · ${esc(a.cat)}` : ""}</span></div>
          <div>${esc(a.desc || "Torn doesn't list the requirement. Check the wiki.")}</div>
          <div class="awi-s">${[a.prog ? `You: ${fmt(Math.floor(a.prog.cur))} of ${fmt(a.prog.target)}` : "", a.pctPlayers != null ? `${pctTxt(a.pctPlayers)} of players have it` : ""].filter(Boolean).join(" · ")}</div></div>`;
        function planHTML() {
          const plan = buildPlan();
          if (!plan) return `<p class="msg">Tap Refresh to load your stats first.</p>`;
          if (!plan.steps.length && !(state.skipCrimes || []).length) return `<p class="msg">No nerve-based awards left to plan.</p>`;
          const budget = Math.max(1, Number(state.nerveBudget) || NERVE_PER_DAY);
          const full = state.planScope !== "next";
          const dayOf = n => Math.max(1, Math.ceil(n / budget));

          // Headline + milestones
          const totalDays = dayOf(plan.total);
          const meritsBy = d => { let m = 0; plan.steps.forEach(s => { if (s.cum <= d * budget) m = s.merits; }); return m; };
          const MILES = [[7, "Week 1"], [30, "Month 1"], [90, "Month 3"], [365, "Year 1"]].filter(([d]) => d < totalDays);
          const miles = MILES.map(([d, label]) => `<div class="ms"><b>${meritsBy(d)}</b><small>${label}</small></div>`).join("") +
            `<div class="ms all"><b>${plan.merits}</b><small>Day ${fmt(totalDays)}</small></div>`;

          // Where the nerve goes
          const acts = Object.values(plan.byAction).sort((a, b) => b.cost - a.cost);
          const maxCost = Math.max(1, ...acts.map(a => a.cost));
          const skipped = (state.skipCrimes || []).map(k => plan.all[k]).filter(Boolean);
          const tog = (k, on) => `<button type="button" class="sw-b${on ? " on" : ""}" data-a="skipcrime" data-k="${esc(k)}" aria-pressed="${on}" title="${on ? "Leave out of the plan" : "Use in the plan"}">${on ? "On" : "Off"}</button>`;
          const anyUnknown = acts.some(a => (!a.known && useRate()) || !a.measured);
          const split = acts.map(a => `<div class="sp">
              <div class="sp-top"><span class="sp-name">${tog(Object.keys(plan.byAction).find(k => plan.byAction[k] === a), true)}${esc(a.name)}${(!a.known && useRate()) || !a.measured ? '<span class="q" title="' + (!a.measured ? "Not tried enough yet: nerve cost is a rough guess" : "") + (!a.known && useRate() ? (!a.measured ? "; " : "") + "fewer than " + MIN_ATTEMPTS_FOR_RATE + " attempts: assumes every attempt succeeds" : "") + '">?</span>' : ""}</span>
                <span class="sp-val"><b>${short(a.cost)}</b><span>${Math.round(a.cost / plan.total * 100)}%</span></span></div>
              <div class="sp-bar"><i style="width:${Math.max(2, a.cost / maxCost * 100)}%"></i></div>
              <div class="sp-sub">${fmt(a.attempts)} attempts${a.known && a.rate < 1 ? ` · ${Math.round(a.rate * 100)}% succeed` : ""} · ${a.merits} merit${a.merits === 1 ? "" : "s"}</div>
            </div>`).join("") + skipped.map(o => `<div class="sp off"><div class="sp-top"><span class="sp-name">${tog(o.k, false)}${esc(o.name)}</span><span class="sp-val"><span>skipped</span></span></div></div>`).join("");

          // The path, grouped by when you'll get there
          const PHASES = [[7, "This week"], [30, "This month"], [90, "Months 2–3"], [365, "Rest of year 1"], [730, "Year 2"], [Infinity, "Year 3 and beyond"]];
          const steps = full ? plan.steps : plan.steps.filter((s, i) => i === 0 || plan.steps[i - 1].merits < 25);
          const groups = [];
          steps.forEach(s => {
            const day = dayOf(s.cum), label = PHASES.find(([d]) => day <= d)[1];
            let g = groups[groups.length - 1];
            if (!g || g.label !== label) groups.push(g = { label, steps: [], merits: 0 });
            g.steps.push(s); g.merits += s.earned.length;
          });
          const path = groups.map(g => `<div class="ph"><span>${g.label}</span><span>${g.merits} merit${g.merits === 1 ? "" : "s"}</span></div>
            <ol class="tl">${g.steps.map(s => `<li>
              <div class="tl-top"><b>${esc(s.action)}</b><span class="tl-r"><span class="day">Day ${fmt(dayOf(s.cum))}</span>${s.url ? `<a class="go" href="${esc(s.url)}">Go</a>` : ""}</span></div>
              <div class="tl-sub">${fmt(s.attempts)} attempts · ${fmt(s.cost)} nerve · ${short(s.cum)} total${s.past ? " · past skill 100" : ""}${s.earned.length ? "" : " · for the steps below"}</div>
              <div class="aw">${s.earned.map(a => { const k = s.cum + ":" + a.key; return `<button type="button" class="pill ${a.kind}${awOpen === k ? " on" : ""}" data-a="awinfo" data-k="${esc(k)}" aria-expanded="${awOpen === k}">${esc(a.name)}${s.at && s.at[a.key] && s.earned.length > 1 ? ` <small style="opacity:.7">· ${fmt(s.at[a.key])}</small>` : ""}</button>`; }).join("")}</div>
              ${(() => { const a = awOpen && s.earned.find(x => s.cum + ":" + x.key === awOpen); return a ? awInfo(a) : ""; })()}
            </li>`).join("")}</ol>`).join("");

          return `<div class="plan">
            <div class="hero">
              <div class="hero-main"><span class="big">${fmt(totalDays)}</span><span class="unit">days</span></div>
              <div class="hero-sub">to earn all <b>${plan.merits}</b> nerve merits<br><b>${short(plan.total)}</b> nerve at ${fmt(budget)}/day${plan.pastCost >= 1 ? `<br>${short(plan.pastCost)} of it is past skill 100, done last` : ""}${plan.extra >= 1 ? `<br>Avoiding skill 100 adds ${short(plan.extra)} nerve` : ""}${plan.saved >= 1 && state.past100 === "any" ? `<br>Least nerve: ${short(plan.saved)} less than chasing the next merit each step` : ""}</div>
            </div>
            <div class="miles">${miles}</div>
            ${useHTML(budget)}

            ${det("plan-split", `Where the nerve goes${skipped.length ? ` <span class="sk-n">${skipped.length} skipped</span>` : ""}`, `<div class="split">${split}</div>
            ${plan.blocked ? `<p class="msg">${plan.blocked} award${plan.blocked === 1 ? "" : "s"} left out: only a skipped crime counts toward ${plan.blocked === 1 ? "it" : "them"}.</p>` : ""}
`)}

            <h3 class="sec">${full ? "The path" : "Next 25 merits"}</h3>
            <div class="path">${path}</div>
            ${!full && steps.length < plan.steps.length ? `<button type="button" class="more" data-a="set" data-f="planScope" data-v="all">Show the full path (${plan.steps.length - steps.length} more steps)</button>` : ""}

          </div>`;
        }

        // Crimes 1.0 awards ("Computer", "Murder", "Grand theft auto", "Drug dealing", old "Theft"/"Fraud crimes").
        // Crimes 2.0 offenses don't count toward these, so they get the Legacy tag and no progress bar.
        const LEGACY = new Set([
          ...[2, 6, 24, 25, 152, 153, 154, 155, 157, 158, 159, 160, 161].map(i => "honor" + i),
          ...[...range(54, 73), ...range(81, 88), ...range(97, 104), ...range(117, 147), ...range(152, 155), ...range(163, 173)].map(i => "medal" + i),
        ]);

        // Number words used by some awards ("Reach level Twenty Five", "Live in Torn for three years").
        const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
        function wordNum(s) {
          const m = s.toLowerCase().match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine|hundred))?\b/);
          if (!m) return null;
          if (m[2] === "hundred") return WORDS[m[1]] * 100;
          return WORDS[m[1]] + (m[2] ? WORDS[m[2]] : 0);
        }

        // Education: subjects and course ids from Torn's course list (v2 torn/education), matched to your completed courses.
        const EDU_ALIAS = { "ict": ["ict", "computer", "information"], "general studies": ["general"], "health & fitness": ["health", "fitness"], "sports science": ["sport"] };
        function eduSubject(c, subj) {
          if (!c.edu || !Array.isArray(c.prof.education_completed)) return null;
          const want = subj.toLowerCase().trim();
          const keys = EDU_ALIAS[want] || [want.split(/\s+/)[0]];
          const cat = c.edu.find(x => x.name.toLowerCase() === want) || c.edu.find(x => keys.some(k => x.name.toLowerCase().includes(k)));
          if (!cat || !cat.ids.length) return null;
          const done = new Set(c.prof.education_completed.map(Number));
          return { name: cat.name, total: cat.ids.length, done: cat.ids.filter(id => done.has(id)).length };
        }
        // Networth readings: lowest value seen each day (the medal counts days your recorded networth stayed above the line).
        function recordNetworth(nw) {
          if (nw == null) return;
          const h = LS.get("tmt_nw", {}), d = new Date().toISOString().slice(0, 10);
          h[d] = h[d] == null ? nw : Math.min(h[d], nw);
          const keys = Object.keys(h).sort(); while (keys.length > 150) delete h[keys.shift()];
          LS.set("tmt_nw", h);
        }
        function networthDaysHeld(amount) {
          const h = LS.get("tmt_nw", {});
          let n = 0; const d = new Date();
          for (;;) { const k = d.toISOString().slice(0, 10); if (h[k] == null || h[k] < amount) break; n++; d.setUTCDate(d.getUTCDate() - 1); }
          return n;
        }

        function progressFor(a, ctx) {
          const t = (a.desc || "").toLowerCase();
          let spec = RULES[a.key];
          const ov = overrides[a.key];
          if (ov === "none") return null;
          if (ov && ctx.ps && ctx.ps[ov] != null) spec = { get: c => c.ps[ov], label: (STAT_LABELS[ov] || ov) + " (your choice)", stat: ov };
          if (spec && spec.custom) {
            const r = spec.custom(ctx, a);
            if (!r || !(r.target > 0) || r.cur == null || isNaN(r.cur)) return null;
            const cur = a.have ? Math.max(r.cur, r.target) : Number(r.cur);
            return { cur, target: r.target, pct: Math.min(100, cur / r.target * 100), label: r.label, days: r.days };
          }
          const known = a.id <= KNOWN_MAX[a.kind];
          if (!spec) {
            if (known || LEGACY.has(a.key)) return null;
            // Newer award not in the table: fall back to keyword rules (first match wins).
            const target = firstNum(t);
            if (!target) return null;
            const r = PROGRESS_RULES.find(([re, re2]) => re.test(t) && (!re2 || re2.test(t)));
            if (!r) return null;
            spec = { get: r[2], label: r[3] + " (best guess)" };
          }
          let target = typeof spec.target === "function" ? spec.target(a, ctx) : spec.target;
          if (!target) target = firstNum(t) || wordNum(t);
          if (!target || target <= 0) return null;
          let cur = spec.get(ctx, a);
          if (cur == null || isNaN(cur)) return null;
          cur = Number(cur);
          if (a.have) cur = Math.max(cur, target);
          return { cur, target, pct: Math.min(100, cur / target * 100), label: spec.label, stat: spec.stat };
        }

        // ---------- Guides + #4 tags ----------
        const GUIDES = [
          [/travel|fly|flight|abroad|visit|countr|mexico|canada|cayman|hawaii|kingdom|argentina|switzerland|japan|china|emirates|africa/, "Travel", ["Fly from the Travel Agency (City → Travel Agency). Each trip abroad counts.", "Buy items abroad and sell them back in Torn to pay for the trips.", "Shorter routes (Mexico, Cayman Islands, Canada) give the most flights per day."]],
          [/hunt/, "Hunting", ["Hunting is done in South Africa. Fly there and use the hunting option while abroad."]],
          [/plushie|flower|museum/, "Collecting", ["Plushies and flowers are bought abroad, or from the Item Market and bazaars.", "Complete sets can be exchanged at the Museum for points."]],
          [/bust|jail/, "Jail", ["Open the Jail list and use Bust on players. Each attempt costs nerve.", "Lower-level players with shorter sentences are easier to bust."]],
          [/revive/, "Revives", ["Revive players from the Hospital list. You need the ability to revive first."]],
          [/bount/, "Bounties", ["Open the Bounties page, pick a target you can beat, and hospitalize them to collect."]],
          [/organi[sz]ed crime|faction crime|\boc\b/, "Organized crimes", ["Organized crimes are faction crimes. You need to be in a faction that runs them.", "Join an open slot in an organized crime from your faction's Crimes tab, then wait for the planning timer to finish.", "Ask your faction leaders which crimes are planned. Some roles need a minimum success chance."]],
          [/crime|criminal|offen[cs]e|theft|fraud|counterfeit|vandal|cybercrime|illicit|shoplift|pickpocket|burglar|graffiti|scam|forger|arson|crack|extortion|search for cash|bootleg|hustl|disposal|skimm/, "Crimes", ["Commit crimes from the Crimes page. Crimes use nerve, which refills about 1 every 5 minutes.", "Only successful attempts count as offenses. Cheapest per category: Search for Cash 2 nerve (Theft), Graffiti 3 (Vandalism), Bootlegging Copy DVDs 2 (Counterfeiting), Hustling games 2 (Fraud), Disposal Abandon 6 (Illicit Services), Cracking 5 (Cybercrime).", "Repeating one crime levels up its skill and raises your success rate."]],
          [/drug|xanax|cannabis|ecstasy|ketamine|lsd|opium|shroom|pcp|vicodin|overdose|rehab/, "Drugs", ["Buy the drug on the Item Market or from bazaars and use it from your inventory.", "Watch drug cooldowns and overdose risk before using several in a row."]],
          [/attack|defeat|\bwin|hospitali|\bmug|leave|\bkill|\bhit|damage|stalemate|assist|escape|defend|finishing|weapon|critical|streak|chain/, "Combat", ["Attack players from their profile. Spend energy on fights you can win, such as inactive or lower-level players.", "Weapon-type awards count the finishing hit, so equip the matching weapon for the final blow."]],
          [/level/, "Levelling", ["Level comes from experience, mostly earned by winning attacks.", "Leaving opponents (instead of mugging or hospitalizing) gives the most experience."]],
          [/race|racing|raceway|kart/, "Racing", ["Race at the Raceway (City → Raceway). You need a car, and better parts help you win."]],
          [/educat|course|graduat/, "Education", ["Enroll in courses at Education. Keep one running at all times."]],
          [/gym|strength|speed|defen[cs]e|dexterity|battle stat|train/, "Gym", ["Train at the Gym using energy. Better gyms make each train worth more."]],
          [/job|company|director|employee|working stat|manual|intelligence|endurance/, "Jobs", ["Work in a city job or a player company. Job points are earned daily."]],
          [/donat|subscri/, "Donator", ["Donator status comes from Donator Packs, which can be bought on the Item Market."]],
          [/networth|net worth|money|cash|bank|invest|stock|dividend|\$/, "Money", ["Grow your money through trading, crimes, travel profits and the stock market.", "The City Bank pays interest on money locked in for a fixed term."]],
          [/casino|slots|roulette|poker|blackjack|lottery|spin|bookie|high-low|russian/, "Casino", ["Play at the Casino (City → Casino). Most games use casino tokens, which refill daily."]],
          [/faction|respect|war|territor|organi[sz]ed/, "Faction", ["Join an active faction. Respect comes from attacks during chains and wars."]],
          [/mission|duke/, "Missions", ["Missions come from Duke and other contacts. Check the Missions page regularly."]],
          [/book|read/, "Books", ["Buy books on the Item Market or from bazaars and read them from your inventory."]],
          [/candy|alcohol|booze|beer|energy drink|refill|medical|blood|item|find|dump|trash|search/, "Items", ["Use the item type from your inventory. Common items are cheap on the Item Market.", "Finding items: search the City map and the Dump."]],
          [/bazaar|trade|market|sell|buy|auction|point/, "Trading", ["Open a bazaar, trade with players, or use the Item Market and Points Market."]],
          [/property|house|estate|island|mansion/, "Property", ["Buy or upgrade property from the Estate Agents."]],
          [/refer|friend|recruit/, "Referrals", ["Referral awards come from inviting new players with your referral link."]],
          [/day|days|year|age|logged|login|activity|streak|week|month/, "Time", ["Time-based award. Keep logging in and it comes with account age or activity."]],
        ];
        const guideFor = a => { const t = (a.name + " " + a.desc).toLowerCase(); const h = GUIDES.find(([re]) => re.test(t)); return h ? { area: h[1], tips: h[2] } : { area: "General", tips: ["Follow the requirement above. The wiki page has exact conditions."] }; };
        const isLimited = a => a.rarity === "Limited" || a.circ === 0;
        const isDefaultBar = a => /default honor bar available to everyone/i.test(a.desc);
        const EVENT_RE = /competition|elimination|dog tag|torn of the dead|mr & ms|endurance challenge|easter egg|login on|halloween|christmas|valentine|new year|november 15|in memory of|rollback|community event|wheel of|who knows/;

        const TAGS = {
          passive: { label: "Passive", tip: "Comes with time. Just keep playing." },
          grind: { label: "Grind", tip: "Repeat an action until you hit the number." },
          money: { label: "Money", tip: "Mostly a matter of spending, buying or holding money." },
          event: { label: "Event", tip: "Only during a yearly event or competition, or no longer available." },
          legacy: { label: "Legacy", tip: "Old Crimes 1.0 award. Your Crimes 2.0 crimes don't count toward it." },
        };
        function tagFor(a) {
          const t = (a.name + " " + a.desc).toLowerCase();
          if (LEGACY.has(a.key)) return "legacy";
          if (isLimited(a) || EVENT_RE.test(t)) return "event";
          if (/net ?worth|donator|purchas|token shop|points building|invest|bank|stock market|own an? |own all|own every|own at least|lease|church|\$/.test(t) && !/abroad|bounty|mug|scam|bet|hustl|single hit/.test(t)) return "money";
          if (/\byears?\b|serve \d|days in (a |the )?faction|married|live in torn|activity on torn|online every day|education|course|classes/.test(t) || a.cat === "Commitment") return "passive";
          return "grind";
        }
        const unobtainable = a => !a.have && (a.tag === "event" || a.tag === "legacy");

        // ---------- #2 Ease score (0–100, higher = easier for you) ----------
        // Default: 60% your progress + 40% how common it is (share of most-held award) when progress is known;
        // otherwise 75% of the commonness score. Money awards −10, event awards 0. All three numbers are adjustable.
        const clampN = (v, lo, hi, d) => { const n = Number(v); return isNaN(n) || v === "" ? d : Math.max(lo, Math.min(hi, n)); };
        function easeFor(a) {
          if (unobtainable(a)) return 0;
          const wp = clampN(state.wProg, 0, 100, 60) / 100;
          let s = a.prog ? wp * a.prog.pct + (1 - wp) * a.share : clampN(state.wUnk, 0, 100, 75) / 100 * a.share;
          if (a.tag === "money") s -= clampN(state.moneyPen, 0, 100, 10);
          return Math.max(0, Math.min(100, Math.round(s)));
        }

        // ---------- Award-specific tips ----------
        // Standard one-way flight minutes (Travel 2.0), same table as the Travel planner.
        const FLIGHT = [["mexico", "Mexico", 25], ["cayman", "the Cayman Islands", 33], ["canada", "Canada", 39], ["hawaii", "Hawaii", 127], ["united kingdom", "the UK", 151],
          ["argentina", "Argentina", 158], ["switzerland", "Switzerland", 166], ["japan", "Japan", 213], ["china", "China", 229], ["emirates", "the UAE", 257], ["south africa", "South Africa", 281]];
        const hm = min => min < 60 ? Math.round(min) + " min" : Math.floor(min / 60) + " h" + (Math.round(min % 60) ? " " + Math.round(min % 60) + " min" : "");
        const WEAPON_MASTERY = { "heavy artillery": "Heavy Artillery", "machine gun": "Machine Gun", rifle: "Rifle", smg: "SMG", shotgun: "Shotgun", pistol: "Pistol", clubbing: "Club", piercing: "Piercing", slashing: "Slashing", mechanical: "Mechanical", temporary: "Temporary" };
        const NO_PACE = /level|skill|networth|streak|single|best|days|years|awards|in a row|at once/i;

        function specificTips(a, ctx) {
          const t = (a.desc || "").toLowerCase(), p = a.prog, out = [];
          const left = p && !a.have ? Math.max(0, Math.ceil(p.target - p.cur)) : null;
          let m;
          if ((m = t.match(/travel to (?:the )?(.+?) [\d,]+ times/))) {
            const f = FLIGHT.find(([k]) => m[1].includes(k));
            if (f) out.push(`A standard flight to ${f[1]} takes about ${hm(f[2])} each way.${left ? ` ${fmt(left)} more trips is about ${fmt(Math.round(left * f[2] * 2 / 60))} hours in the air. An Airstrip cuts that by 30%, a Business Class ticket by 70%.` : ""}`);
            out.push("A trip counts once you land there. The Travel planner userscript picks items that pay for the flight.");
          } else if (/^travel [\d,]+ times/.test(t)) {
            out.push(`Mexico is the quickest trip: about ${hm(50)} there and back on a standard ticket.${left ? ` ${fmt(left)} more trips is about ${fmt(Math.round(left * 50 / 60))} hours of flying.` : ""}`);
          } else if (/import [\d,]+ items from abroad/.test(t)) {
            out.push(`You can bring back 10 items per trip on a standard ticket, more with suitcases, perks or other ticket types.${left ? ` ${fmt(left)} more items is about ${fmt(Math.ceil(left / 10))} trips at 10 per trip.` : ""}`);
          }
          if (/finishing hits with/.test(t)) {
            const w = Object.keys(WEAPON_MASTERY).find(k => t.includes(k)) || (/\bclub/.test(t) ? "clubbing" : null);
            out.push("Only the hit that ends a fight counts. Fight weak targets with this weapon type equipped, or switch to it for the last hit.");
            if (w) out.push(`${WEAPON_MASTERY[w]} Mastery merits add 1% damage and 0.2 accuracy per level for this weapon type.`);
          }
          if (/^use [\d,]+ (cannabis|ecstasy|ketamine|lsd|opium|shrooms|speed|pcp|xanax|vicodin)/.test(t)) {
            out.push("Each dose starts a drug cooldown, so this takes days rather than minutes. Buy them on the Item Market and watch your overdose risk.");
          }
          if (/refill your (energy|nerve) bar|refill your casino tokens/.test(t) && left) out.push(`This refill can be bought once a day, so ${fmt(left)} more takes at least ${fmt(left)} days.`);
          if (/find [\d,]+ items in the city/.test(t)) out.push("Awareness merits raise items found in the city by 20% per level.");
          if (/bust [\d,]+ people/.test(t)) out.push("Each bust attempt costs 5 nerve (faction upgrades can lower this). Players with short sentences are easier to bust.");
          if ((m = t.match(/classes in (.+)$/)) && ctx) {
            const e = eduSubject(ctx, m[1]);
            if (e) out.push(`You've finished ${e.done} of the ${e.total} ${e.name} courses. Only one course runs at a time, and Education Length merits cut course time by 2% per level.`);
          }
          if (/personal perks/.test(t) || (p && /perks/i.test(p.label))) out.push(`Perks come from your job, property, stocks, merits, education, enhancers, company, faction and books.${ctx && ctx.perksCount != null ? ` You have ${ctx.perksCount}.` : ""}`);
          if (p && p.days) out.push("This script reads your networth each day you open it, so the day count only covers days it has seen. Open it daily to keep the count going.");
          if (/total awards/.test(t)) out.push("Every honor and medal counts. Sort by ease score to find quick ones.");
          const n = a.nerve;
          if (n && n.min != null) {
            if (n.skill) {
              const x = n.rateInfo;
              const K = lastCtx && lastCtx.skillK;
              out.push(x.gainNow && K != null
                ? `Skill rises only from attempts at ${x.name}. You're at skill ${fmt(x.skill)}, gaining about ${x.gainNow.toFixed(3)} per attempt now. Your gains slow as skill rises (${slowTxt(K)}, learned from your crimes), so it's about ${fmt(n.attempts)} more attempts, ${fmt(n.real)} nerve.`
                : `Skill rises only from attempts at ${x.name}. You're at skill ${fmt(x.skill)}, gaining about ${(x.gain || 0).toFixed(3)} per attempt (${x.gainSrc}). At that pace it's about ${fmt(n.attempts)} more attempts, ${fmt(n.real)} nerve. Gains usually slow down at higher skill, so treat this as a rough guide (it learns how much once you've done more of your crimes).`);
              out.push("Crime Progression merits add 1% crime experience and skill gain per level.");
            } else if (NERVE[a.key] && CAT_NAME[NERVE[a.key].counter]) {
              out.push(`Only successful attempts count. Your cheapest ${CAT_NAME[NERVE[a.key].counter]} crime right now is ${n.realVia} at about ${fmt(Math.round(n.per * 10) / 10)} nerve per attempt.`);
            }
          }
          // Pace: from this script's daily readings, or your all-time average for running counts.
          if (left && p && !p.days && a.tag === "grind" && !NO_PACE.test(p.label + " " + a.desc)) {
            const mv = a.moved;
            if (mv && mv.week > 0 && mv.span >= 1) out.push(`At your pace over the last ${mv.span} day${mv.span === 1 ? "" : "s"} (${fmt(Math.round(mv.week / mv.span * 10) / 10)} a day), about ${daysTxt(left / (mv.week / mv.span))} to go.`);
            else if (ctx && p.stat && p.cur > 0 && Number(ctx.prof.age) > 30) { const r = p.cur / Number(ctx.prof.age); if (r > 0) out.push(`At your all-time average (${fmt(Math.round(r * 100) / 100)} a day), about ${daysTxt(left / r)} to go.`); }
          }
          if (left && p && /days in|days$/i.test(p.label) && a.tag === "passive") out.push(`At one a day that's ${fmt(left)} days: around ${new Date(Date.now() + left * 864e5).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}.`);
          return out;
        }

        // ---------- Progress over time (#33) ----------
        // The first refresh of each day is that day's starting point; 8 days are kept on this device.
        const dayKey = (d = new Date()) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
        let progSnaps = LS.get("tmt_prog_snaps", {});
        function recordProgress() {
          const today = dayKey(), cur = {};
          awards.forEach(a => { if (a.prog && !a.have) cur[a.key] = Math.round(a.prog.cur * 100) / 100; });
          const snap = progSnaps[today] || (progSnaps[today] = {});
          Object.keys(cur).forEach(k => { if (!(k in snap)) snap[k] = cur[k]; });
          const days = Object.keys(progSnaps).sort();
          while (days.length > 8) delete progSnaps[days.shift()];
          LS.set("tmt_prog_snaps", progSnaps);
          awards.forEach(a => { a.moved = progDelta(a); });
        }
        function progDelta(a) {
          if (!a.prog || a.have) return null;
          const today = dayKey(), days = Object.keys(progSnaps).sort();
          const base = progSnaps[today] && progSnaps[today][a.key];
          const old = days.find(d => d !== today && progSnaps[d][a.key] != null);
          const span = old ? Math.max(1, Math.round((new Date(today) - new Date(old)) / 864e5)) : 0;
          return { today: base != null ? Math.max(0, a.prog.cur - base) : 0, week: old ? Math.max(0, a.prog.cur - progSnaps[old][a.key]) : 0, span };
        }
        const movedTxt = mv => !mv ? "" : mv.today > 0 ? `+${short(Math.round(mv.today * 100) / 100)} today` : mv.week > 0 ? `+${short(Math.round(mv.week * 100) / 100)} in ${mv.span} day${mv.span === 1 ? "" : "s"}` : "";
        const movedKey = a => a.moved ? (a.moved.today > 0 ? 2e9 + a.moved.today / a.prog.target : a.moved.week > 0 ? a.moved.week / a.prog.target : -1) : -1;

        // ---------- Merits: upgrades and where to spend (#12) ----------
        // Each upgrade has 10 levels; level n costs n merits (55 to max one). Effects from the Torn wiki.
        const MERIT_UP = [
          ["Nerve Bar", "General", 1, " max nerve"], ["Critical Hit Rate", "Combat", 0.5, "% critical hit rate"], ["Life Points", "Combat", 5, "% max life"],
          ["Brawn", "Battle stats", 3, "% strength"], ["Protection", "Battle stats", 3, "% defense"], ["Sharpness", "Battle stats", 3, "% speed"], ["Evasion", "Battle stats", 3, "% dexterity"],
          ["Crime Progression", "General", 1, "% crime exp and skill gain"], ["Education Length", "General", -2, "% course time"], ["Bank Interest", "General", 5, "% bank interest"],
          ["Awareness", "General", 20, "% city finds"], ["Employee Effectiveness", "General", 1, " effectiveness"], ["Addiction Mitigation", "General", -2, "% addiction effects"],
          ["Stealth", "Combat", 0.2, " stealth"], ["Hospitalizing", "Combat", 5, "% hospital time"], ["Masterful Looting", "Combat", 5, "% mug money"],
          ["Crime Experience", "General", 3, "% Crimes 1.0 exp"],
          ...["Heavy Artillery", "Machine Gun", "Rifle", "SMG", "Shotgun", "Pistol", "Club", "Piercing", "Slashing", "Mechanical", "Temporary"].map(w => [w + " Mastery", "Weapon mastery", null, ""]),
        ].map(([name, grp, per, unit]) => ({ name, grp, per, unit, key: name.toLowerCase().replace(/[^a-z0-9]/g, "") }));
        const MASTERY_STAT = { "Heavy Artillery": "heahits", "Machine Gun": "machits", Rifle: "rifhits", SMG: "smghits", Shotgun: "shohits", Pistol: "pishits", Club: "axehits", Piercing: "piehits", Slashing: "slahits", Mechanical: "chahits", Temporary: "grehits" };
        const meritEffect = (u, lvl) => u.per == null ? `+${lvl}% damage, +${Math.round(lvl * 2) / 10} accuracy` : `${u.per > 0 ? "+" : "−"}${Math.round(Math.abs(u.per) * lvl * 10) / 10}${u.unit}`;
        // How much each focus values a level of each upgrade (higher = buy sooner). "main" = your main weapon's mastery.
        const FOCUS = {
          balanced: { label: "Balanced", w: { "Nerve Bar": 10, "Critical Hit Rate": 8, Brawn: 7, Protection: 7, Sharpness: 7, Evasion: 7, "Life Points": 6, "Crime Progression": 5, "Education Length": 5, "Bank Interest": 5, main: 4, Stealth: 2, Hospitalizing: 2, "Masterful Looting": 2, Awareness: 2, "Addiction Mitigation": 2, "Employee Effectiveness": 1, other: 0.5 } },
          fight: { label: "Fight", w: { Brawn: 10, Protection: 10, Sharpness: 10, Evasion: 10, "Critical Hit Rate": 9, "Life Points": 8, main: 7, "Nerve Bar": 5, Hospitalizing: 4, "Masterful Looting": 4, Stealth: 3, "Addiction Mitigation": 3, "Education Length": 2, "Bank Interest": 2, "Crime Progression": 2, Awareness: 1, "Employee Effectiveness": 1, other: 1 } },
          crime: { label: "Crimes", w: { "Nerve Bar": 10, "Crime Progression": 9, "Education Length": 4, Awareness: 4, "Bank Interest": 3, Brawn: 3, Protection: 3, Sharpness: 3, Evasion: 3, "Critical Hit Rate": 3, "Life Points": 2, main: 2, Stealth: 1, Hospitalizing: 1, "Masterful Looting": 1, "Addiction Mitigation": 1, "Employee Effectiveness": 1, other: 0.3 } },
          money: { label: "Money", w: { "Bank Interest": 10, "Nerve Bar": 7, "Education Length": 6, "Employee Effectiveness": 5, "Masterful Looting": 5, "Crime Progression": 4, Awareness: 3, Brawn: 3, Protection: 3, Sharpness: 3, Evasion: 3, "Critical Hit Rate": 3, "Life Points": 2, main: 2, Stealth: 1, Hospitalizing: 1, "Addiction Mitigation": 1, other: 0.3 } },
        };

        // Upgrade levels from the v1 merits selection; unspent merits from v2 if Torn returns them,
        // otherwise estimated as awards held + merits bought − merits used (you can correct it).
        async function loadMerits(u) {
          const levels = {};
          let has = false, avail = null;
          const take = (name, lvl) => { const k = String(name).toLowerCase().replace(/[^a-z0-9]/g, ""); if (k && !isNaN(lvl)) { levels[k] = Number(lvl); has = true; } };
          if (u.merits && typeof u.merits === "object" && !Array.isArray(u.merits)) Object.entries(u.merits).forEach(([k, v]) => { if (typeof v === "number") take(k, v); });
          const off = LS.get("tmt_v2merits_off", 0);
          if (Date.now() - off > 7 * 864e5) try {
            const d = await api("v2/user/merits");
            const m = d.merits || d;
            const pick = o => { if (!o || typeof o !== "object") return null; for (const [k, v] of Object.entries(o)) if (/^(available|unspent|unused|remaining|free)$/i.test(k) && typeof v === "number") return v; return null; };
            avail = pick(m) != null ? pick(m) : pick(m.points) != null ? pick(m.points) : pick(m.merits);
            const ups = Array.isArray(m.upgrades) ? m.upgrades : Array.isArray(m) ? m : null;
            if (ups) ups.forEach(x => { if (x && x.name != null && (x.level != null || x.value != null)) take(x.name, x.level != null ? x.level : x.value); });
            else if (m.upgrades && typeof m.upgrades === "object") Object.entries(m.upgrades).forEach(([k, v]) => { if (typeof v === "number") take(k, v); });
          } catch (e) { if (e.code === 4 || e.code === 16 || e.code === 22 || e.code === 23) LS.set("tmt_v2merits_off", Date.now()); }
          const used = Object.values(levels).reduce((n, l) => n + l * (l + 1) / 2, 0);
          return { levels, has, apiAvail: avail, used };
        }
        function meritInfo() {
          const m = lastCtx && lastCtx.merits; if (!m) return null;
          const earned = awards.filter(a => a.have).length + (Number(lastCtx.ps && lastCtx.ps.meritsbought) || 0);
          const est = earned - m.used, fix = LS.get("tmt_merit_fix", null);
          let avail = Math.max(0, est), src = "estimate";
          if (m.apiAvail != null) { avail = m.apiAvail; src = "torn"; }
          else if (fix && typeof fix.offset === "number") { avail = Math.max(0, est + fix.offset); src = "corrected"; }
          return { levels: m.levels, has: m.has, used: m.used, earned, est, avail, src };
        }
        function mainWeapon() {
          if (state.mainWeapon && MASTERY_STAT[state.mainWeapon]) return state.mainWeapon;
          const ps0 = (lastCtx && lastCtx.ps) || {};
          return Object.keys(MASTERY_STAT).sort((x, y) => (Number(ps0[MASTERY_STAT[y]]) || 0) - (Number(ps0[MASTERY_STAT[x]]) || 0))[0];
        }
        // Greedy: buy the next level with the most value per merit until the merits run out.
        function meritPlan(info) {
          const f = FOCUS[state.meritFocus] || FOCUS.balanced, main = mainWeapon() + " Mastery";
          const lv = {}; MERIT_UP.forEach(u => { lv[u.key] = info.levels[u.key] || 0; });
          const wOf = u => u.grp === "Weapon mastery" ? (u.name === main ? f.w.main : f.w.other) : (f.w[u.name] || 0);
          let left = info.avail; const buys = {};
          for (let guard = 0; guard < 400; guard++) {
            let best = null;
            MERIT_UP.forEach(u => {
              const l = lv[u.key], cost = l + 1, w = wOf(u);
              if (l >= 10 || cost > left || w <= 0) return;
              const r = w / cost;
              if (!best || r > best.r + 1e-9 || (Math.abs(r - best.r) < 1e-9 && cost < best.cost)) best = { u, cost, r };
            });
            if (!best) break;
            const b = buys[best.u.key] || (buys[best.u.key] = { u: best.u, from: lv[best.u.key], to: lv[best.u.key], cost: 0, order: Object.keys(buys).length });
            b.to++; b.cost += best.cost; lv[best.u.key]++; left -= best.cost;
          }
          return { buys: Object.values(buys).sort((a, b) => a.order - b.order), left, main };
        }

        // ---------- Nerve-full reminder (#55) ----------
        // Checks your nerve bar at most every 5 minutes (and not before it could be full), on any Torn page.
        function nerveBanner() {
          let el = null;
          const hide = () => { if (el) { el.remove(); el = null; } };
          const draw = s => {
            // No crimes while flying or abroad, so no reminder there (Torn marks the page body when you are).
            const away = () => { const d = (document.body && document.body.dataset) || {}; return d.traveling === "true" || d.abroad === "true" || !!document.querySelector(".content-wrapper.travelling"); };
            if (!state.nerveBanner || !s.full || s.dismissed || overlay || away() || (s.busy && (!s.until || Date.now() < s.until)) || /sid=crimes/.test(location.href)) return hide();
            const next = LS.get("tmt_next", null);
            if (!el) {
              el = document.createElement("div"); el.id = "tmt-nb"; el.setAttribute("role", "status");
              el.addEventListener("click", e => {
                const b = e.target.closest("[data-nb]"); if (!b) return;
                if (b.dataset.nb === "x") { const st = LS.get("tmt_nb", {}); st.dismissed = true; LS.set("tmt_nb", st); hide(); }
                else if (b.dataset.nb === "plan") { e.preventDefault(); state.status = "plan"; saveFilters(); hide(); btn.click(); }
              });
              HUB.stack().appendChild(el);
            }
            el.innerHTML = `<span class="nb-t">⚡ Nerve full${s.max ? ` (${fmt(s.cur)}/${fmt(s.max)})` : ""}. Regen is being wasted.</span>
              ${next && next.url ? `<a class="nb-b" href="${esc(next.url)}">${esc(next.name)}</a>` : `<a class="nb-b" href="#" data-nb="plan">Nerve plan</a>`}
              <button type="button" class="nb-x" data-nb="x" aria-label="Dismiss">✕</button>`;
          };
          const tick = async () => {
            if (!state.nerveBanner || !getKey()) return hide();
            const s = LS.get("tmt_nb", { next: 0 });
            if (Date.now() >= (s.next || 0)) {
              s.next = Date.now() + 3e5; LS.set("tmt_nb", s); // claim this check so other open tabs skip it
              try {
                const d = await api("user/?selections=bars,basic");
                const n = d.nerve || {}, stt = d.status || {};
                // Hospital, jail, flying or abroad: no crimes, so no reminder until that ends.
                const busy = /hospital|jail|travel|abroad|federal/i.test(String(stt.state || ""));
                const until = busy && Number(stt.until) > 0 ? Number(stt.until) * 1000 : 0;
                const full = Number(n.maximum) > 0 && Number(n.current) >= Number(n.maximum);
                if (!full) s.dismissed = false;
                // While nerve is full, look again sooner: to catch you landing in hospital or jail, or getting out.
                const wait = !full ? Math.max(3e5, (Number(n.fulltime) || 0) * 1000) : busy && until ? Math.min(3e5, Math.max(3e4, until + 5000 - Date.now())) : 12e4;
                Object.assign(s, { full, busy, until, cur: Number(n.current) || 0, max: Number(n.maximum) || 0, t: Date.now(), next: Date.now() + wait });
              } catch (e) { s.next = Date.now() + 9e5; }
              LS.set("tmt_nb", s);
            }
            draw(s);
          };
          tick();
          setInterval(tick, 6e4);
          // The combined script's Settings has the same switch.
          window.addEventListener("tah-nerve-banner", e => { state.nerveBanner = !!e.detail; saveFilters(); const st = LS.get("tmt_nb", {}); st.next = 0; st.dismissed = false; LS.set("tmt_nb", st); tick(); });
          window.addEventListener("storage", e => { if (e.key === "tmt_nb") draw(LS.get("tmt_nb", {})); });
        }

        // ---------- State ----------
        let awards = [], player = null, loading = false, popInfo = { n: 0, src: "" };
        let awOpen = null; // Nerve plan: the award bubble that's open ("<step>:<award key>")
        const SAVED = ["status", "kind", "tag", "sort", "hideLimited", "customPop", "nerveMode", "nerveBudget", "planScope", "past100", "wProg", "wUnk", "moneyPen", "nerveBanner", "meritFocus", "mainWeapon", "showFilters", "skillSort", "lastView", "skipCrimes"];
        const state = Object.assign({ status: "missing", kind: "all", tag: "all", sort: "ease", hideLimited: true, q: "", customPop: 0, nerveMode: "rate", nerveBudget: 288, planScope: "all", past100: "last",
          wProg: 60, wUnk: 75, moneyPen: 10, nerveBanner: true, meritFocus: "balanced", mainWeapon: "", showFilters: false, skillSort: "merits", skipCrimes: [] }, LS.get("tmt_filters", {}));
        state.q = "";
        if (state.status === "settings") state.status = "plan";
        let prevStatus = "plan";
        // New tab or Settings: start at the top rather than keeping the old page's scroll position.
        const toTop = () => document.querySelectorAll(".tmt .body").forEach(b => { b.scrollTop = 0; });
        const openDetails = new Set();
        const PLANNERS = ["plan", "skills", "merits"];
        const VIEWS = [["missing", "Missing"], ["close", "Almost done (75%+)"], ["goals", "Goals"], ["moving", "Moving lately"], ["recent", "Recently earned"], ["have", "Have"], ["all", "All"]];
        const TABS = [["awards", "Awards"], ["plan", "Nerve plan"], ["skills", "Crime skills"], ["merits", "Merits"]];
        const SORTS = [["ease", "Ease score"], ["progress", "Your progress"], ["nerve", "Least nerve to finish"], ["moved", "Recent progress"], ["holders", "Most holders"], ["name", "Name"]];
        const expanded = new Set(LS.get("tmt_expanded", []));
        const goals = new Set(LS.get("tmt_goals", []));
        let msg = { text: "", err: false };
        const saveFilters = () => LS.set("tmt_filters", Object.fromEntries(SAVED.map(k => [k, state[k]])));
        const saveExpanded = () => LS.set("tmt_expanded", [...expanded].slice(-1000));
        const saveGoals = () => LS.set("tmt_goals", [...goals]);

        // ---------- #3 Player population ----------
        // Tries Torn's stats selection for a total-player figure (cached 24 h); falls back to the
        // most-held award's holder count. A number you enter in the panel overrides both.
        async function loadPopulation(force) {
          let p = LS.get("tmt_pop", null);
          if (!force && p && Date.now() - p.ts < 864e5) return p;
          p = { ts: Date.now(), n: 0 };
          try {
            const d = await api("torn/?selections=stats");
            const s = d.stats || d;
            const key = Object.keys(s).find(k => /^(users_?total|total_?users|users)$/i.test(k));
            if (key && Number(s[key]) > 0) p = { ts: Date.now(), n: Number(s[key]), field: key };
          } catch (e) { /* not available: use fallback */ }
          LS.set("tmt_pop", p);
          return p;
        }
        function applyPopulation(stored) {
          const maxCirc = Math.max(1, ...awards.map(a => a.circ));
          if (state.customPop > 0) popInfo = { n: state.customPop, src: "your number" };
          else if (stored && stored.n > maxCirc) popInfo = { n: stored.n, src: "Torn's total player count (includes inactive accounts)" };
          else popInfo = { n: maxCirc, src: "estimate: holders of the most common award" };
          awards.forEach(a => { a.share = a.circ / maxCirc * 100; a.pctPlayers = a.circ / popInfo.n * 100; a.ease = easeFor(a); });
        }

        // ---------- Debug export: real data for improving the progress matching ----------
        // Copies award wording, your raw stat names/values and what the script matched. Never includes your API key.
        let lastCtx = null;
        async function copyDebug() {
          setMsg("Gathering debug data (1 extra API call)…"); renderMsg();
          let v2stats = null;
          try { v2stats = await api("v2/user/personalstats?cat=all"); } catch (e) { v2stats = { error: e.message }; }
          const prof = lastCtx ? lastCtx.prof : {};
          const data = {
            script: "Torn Merit Tracker " + VERSION,
            created: new Date().toISOString(),
            profile: { level: prof.level, age: prof.age, rank: prof.rank, faction_days: prof.faction && prof.faction.days_in_faction, awards: prof.awards,
              married_days: prof.married && prof.married.duration, education_completed: Array.isArray(prof.education_completed) ? prof.education_completed.length : null },
            personalstats_v1: lastCtx ? lastCtx.ps : null,
            personalstats_v2: v2stats,
            awards: awards.map(a => ({ k: a.kind[0], id: a.id, name: a.name, desc: a.desc, cat: a.cat, rarity: a.rarity, circ: a.circ, have: a.have ? 1 : 0, tag: a.tag,
              match: a.prog ? [a.prog.label, Math.round(a.prog.cur * 100) / 100, a.prog.target] : null })),
          };
          const json = JSON.stringify(data);
          let ok = false;
          try { await navigator.clipboard.writeText(json); ok = true; }
          catch (e) {
            const ta = document.createElement("textarea"); ta.value = json; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
            document.body.appendChild(ta); ta.select(); try { ok = document.execCommand("copy"); } catch (e2) {} ta.remove();
          }
          setMsg(ok ? `Copied debug data (${Math.round(json.length / 1024)} KB). Paste it into your chat with Claude.` : "Couldn't copy to the clipboard.", !ok);
          renderMsg();
        }

        // ---------- Load ----------
        // Honor categories: v2 honors carry a type title that the v1 list doesn't (cached with the catalog).
        async function honorTypes() {
          try {
            const d = await api("v2/torn/honors");
            const out = {};
            toList(d.honors).forEach(h => { const t = h.type; const title = t && typeof t === "object" ? (t.title || t.name) : (typeof t === "string" && isNaN(t) ? t : null); if (title) out[h.id] = title; });
            return out;
          } catch (e) { return {}; }
        }
        async function eduList() {
          let c = LS.get("tmt_edu", null);
          if (c && Date.now() - c.ts < 7 * 864e5) return c.list;
          try {
            const d = await api("v2/torn/education");
            const list = toList(d.education).map(x => ({ name: String(x.name || ""), ids: toList(x.courses).map(k => +k.id) })).filter(x => x.name && x.ids.length);
            if (list.length) LS.set("tmt_edu", { ts: Date.now(), list });
            return list;
          } catch (e) { return c ? c.list : null; }
        }
        const PERK_LISTS = ["job_perks", "property_perks", "stock_perks", "merit_perks", "education_perks", "enhancer_perks", "company_perks", "faction_perks", "book_perks"];

        async function loadAll(force) {
          if (loading) return;
          loading = true; setMsg("Loading…"); renderAll();
          try {
            let catalog = LS.get("tmt_catalog", null);
            if (force || !catalog || Date.now() - catalog.ts > 864e5 || !catalog.htypes) {
              const t = await api("torn/?selections=honors,medals");
              catalog = { ts: Date.now(), honors: t.honors, medals: t.medals, htypes: await honorTypes() };
              LS.set("tmt_catalog", catalog);
            }
            // One call: profile (level, rank, age, faction, marriage), awards, personal stats, education, perks, merits.
            let u;
            for (const sel of ["profile,honors,medals,personalstats,education,perks,merits", "profile,honors,medals,personalstats,education", "profile,honors,medals,personalstats", "profile,honors,medals"]) {
              try { u = await api("user/?selections=" + sel); break; }
              catch (e) { if (e.code !== 16 && e.code !== 4) throw e; }
            }
            if (!u) throw new Error("Couldn't read your awards with this key.");
            const hH = awardedMap(u.honors_awarded, u.honors_time), hM = awardedMap(u.medals_awarded, u.medals_time);
            player = { name: u.name, id: u.player_id };
            const [edu, merits] = await Promise.all([eduList(), loadMerits(u)]);
            const ctx = { ps: u.personalstats || null, prof: u, edu };
            ctx.perksCount = PERK_LISTS.some(l => Array.isArray(u[l])) ? PERK_LISTS.reduce((n, l) => n + (Array.isArray(u[l]) ? u[l].length : 0), 0) : undefined;
            ctx.merits = merits;
            if (ctx.ps) recordNetworth(ctx.ps.networth);
            lastCtx = ctx;
            ctx.rates = ctx.ps ? await loadRates(ctx, hH, hM, force) : {};
            const norm = (a, kind) => {
              const tt = (a.type && typeof a.type === "object") ? (a.type.title || a.type.name) : null;
              const map = kind === "honor" ? hH : hM;
              const o = {
                id: +a.id, kind, key: kind + a.id, name: (a.name || ("#" + a.id)).replace(/\s+/g, " ").trim(), desc: (a.description || "").trim(),
                cat: kind === "medal" ? (MEDAL_CAT[a.type] || tt || a.type || "") : (catalog.htypes[a.id] || tt || ""),
                rarity: a.rarity || "", circ: Number(a.circulation) || 0,
                have: map.has(+a.id), earned: map.get(+a.id) || 0,
              };
              if (!o.cat) o.cat = guideFor(o).area;
              o.tag = tagFor(o);
              o.prog = o.tag === "legacy" && !o.have ? null : progressFor(o, ctx);
              return o;
            };
            // Default honor bars (country flags etc.) are free for everyone and aren't awards, so they're left out.
            awards = toList(catalog.honors).map(a => norm(a, "honor")).filter(a => !isDefaultBar(a))
              .concat(toList(catalog.medals).map(a => norm(a, "medal")));
            awards.forEach(o => { o.nerve = o.tag === "legacy" ? null : nerveFor(o, ctx); });
            recordProgress();
            applyPopulation(await loadPopulation(force));
            const plan = buildPlan();
            LS.set("tmt_next", plan && plan.steps.length ? { name: plan.steps[0].action, url: plan.steps[0].url } : null);
            const open = awards.filter(a => !a.have && !unobtainable(a));
            const known = open.filter(a => a.prog).length;
            setMsg(ctx.ps ? `Progress shown for ${known} of the ${open.length} awards you can still earn. The rest need a one-off action, not a count.` : "Your key can't read personal stats, so progress isn't shown. A Limited key fixes this.");
          } catch (e) {
            setMsg(e.message === "NOKEY" ? "" : e.message, true);
          }
          loading = false; renderAll();
        }

        // Re-run progress after a "Wrong stat?" change, without new API calls.
        function rematch(a) {
          if (!lastCtx) return;
          Object.values(progSnaps).forEach(d => { delete d[a.key]; });
          LS.set("tmt_prog_snaps", progSnaps);
          a.prog = a.tag === "legacy" && !a.have ? null : progressFor(a, lastCtx);
          a.nerve = a.tag === "legacy" ? null : nerveFor(a, lastCtx);
          a.ease = easeFor(a);
          a.moved = progDelta(a);
        }

        // ---------- Filtering / sorting ----------
        function visible() {
          const q = state.q.trim().toLowerCase();
          let list = awards.filter(a => {
            if (state.status === "missing" && a.have) return false;
            if (state.status === "have" && !a.have) return false;
            if (state.status === "goals" && !goals.has(a.key)) return false;
            if (state.status === "recent" && !a.have) return false;
            if (state.status === "close" && (a.have || !a.prog || a.prog.pct < 75)) return false;
            if (state.status === "moving" && !movedTxt(a.moved)) return false;
            if (state.kind !== "all" && a.kind !== state.kind) return false;
            if (state.tag === "nerve") { if (!a.nerve) return false; }
            else if (state.tag !== "all" && a.tag !== state.tag) return false;
            if (state.hideLimited && unobtainable(a) && state.status !== "goals") return false;
            if (q && !a.name.toLowerCase().includes(q) && !a.desc.toLowerCase().includes(q)) return false;
            return true;
          });
          const by = {
            ease: (a, b) => b.ease - a.ease || b.circ - a.circ,
            progress: (a, b) => (b.prog ? b.prog.pct : -1) - (a.prog ? a.prog.pct : -1) || b.circ - a.circ,
            holders: (a, b) => b.circ - a.circ,
            nerve: (a, b) => nerveKey(a) - nerveKey(b) || b.ease - a.ease,
            moved: (a, b) => movedKey(b) - movedKey(a) || b.ease - a.ease,
            name: (a, b) => a.name.localeCompare(b.name),
          }[state.status === "moving" ? "moved" : state.sort] || ((a, b) => b.ease - a.ease);
          if (state.status === "recent") list.sort((a, b) => b.earned - a.earned || a.name.localeCompare(b.name));
          else list.sort((a, b) => (goals.has(b.key) - goals.has(a.key)) || by(a, b));
          return list;
        }

        // ---------- #11 CSV ----------
        function toCSV(list) {
          const cols = ["type", "id", "name", "requirement", "tag", "rarity", "holders", "pct_players", "progress_current", "progress_target", "progress_pct", "min_nerve_to_finish", "nerve_at_my_rate", "ease_score", "status", "earned_date", "goal"];
          const q = v => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
          return [cols.join(",")].concat(list.map(a => [
            a.kind, a.id, a.name, a.desc, TAGS[a.tag].label, a.rarity, a.circ, a.pctPlayers.toFixed(3),
            a.prog ? Math.round(a.prog.cur * 100) / 100 : "", a.prog ? a.prog.target : "", a.prog ? a.prog.pct.toFixed(1) : "",
            a.nerve && a.nerve.min != null ? a.nerve.min : "", a.nerve && a.nerve.min != null ? a.nerve.real : "", a.ease, a.have ? "have" : "need", a.earned ? new Date(a.earned * 1000).toISOString().slice(0, 10) : "", goals.has(a.key) ? "yes" : "",
          ].map(q).join(","))).join("\n");
        }
        async function copyCSV() {
          const csv = toCSV(visible());
          try { await navigator.clipboard.writeText(csv); setMsg("Copied " + visible().length + " rows as CSV. Paste into a spreadsheet."); }
          catch (e) {
            const ta = document.createElement("textarea"); ta.value = csv; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0"; document.body.appendChild(ta); ta.select();
            let ok = false; try { ok = document.execCommand("copy"); } catch (e2) {}
            ta.remove(); setMsg(ok ? "Copied CSV." : "Couldn't copy. Try Download instead.", !ok);
          }
          renderMsg();
        }
        function downloadCSV() {
          const blob = new Blob([toCSV(visible())], { type: "text/csv" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob); a.download = "torn-awards-" + new Date().toISOString().slice(0, 10) + ".csv";
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          setMsg("Download started. If nothing happens (some in-app browsers block downloads), use Copy CSV."); renderMsg();
        }

        // ---------- UI ----------
        const css = `
        #tmt-btn{position:fixed;left:calc(10px + env(safe-area-inset-left,0px));bottom:calc(70px + env(safe-area-inset-bottom,0px));z-index:999990;
          font:700 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;letter-spacing:.08em;background:#1f2124;color:#e2b04a;border:1px solid #e2b04a;border-radius:18px;padding:9px 13px;box-shadow:0 2px 10px rgba(0,0,0,.5);cursor:pointer}
        .tmt{--bg:#141516;--sf:#1e2022;--sf2:#26292c;--ln:#33363a;--ink:#ecebe7;--mu:#9a9da3;--ac:#e2b04a;--ho:#7ea3dc;--me:#d79a64;--ok:#6cc28e;--bad:#ff7b6b;
          background:var(--bg);color:var(--ink);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-align:left;-webkit-text-size-adjust:100%}
        .tmt *{box-sizing:border-box}
        .tmt.overlay{position:fixed;inset:0;z-index:999995;display:flex;flex-direction:column;
          padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
        .tmt.inline{border:1px solid var(--ln);border-radius:6px;margin:0 0 12px;overflow:hidden}
        .tmt .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--ln);background:var(--sf)}
        .tmt .hd h2{margin:0;flex:1;font:800 17px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:var(--ink)}
        .tmt .hd h2 b{color:var(--ac)}
        .tmt .hd .cog{display:inline-flex;align-items:center;justify-content:center;width:40px;height:36px;padding:0;color:var(--mu)}
        .tmt .hd .cog.on{background:#2e2716;border-color:var(--ac);color:var(--ac)}
        .tmt .sett h3.sec:first-child{margin-top:4px} .tmt .crl{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px} .tmt .crl .sw-b{margin:0;padding:4px 10px;font-size:13px}
        .tmt button{font:600 13px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;border-radius:6px;padding:7px 11px;border:1px solid var(--ln);background:transparent;color:var(--ink);cursor:pointer}
        .tmt button:focus-visible,.tmt .card:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
        .tmt button.pri{background:var(--ac);border-color:var(--ac);color:#141516}
        .tmt .body{padding:12px;display:flex;flex-direction:column;gap:12px}
        .tmt.overlay .body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-bottom:30px}
        .tmt.inline .body{max-height:75vh;overflow-y:auto}
        .tmt .msg{font-size:13px;color:var(--mu);margin:0} .tmt .msg.err{color:var(--bad)}
        .tmt .tiles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
        .tmt button.ti{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:8px 2px 7px;border-radius:10px;background:var(--sf);border:1px solid var(--ln);min-width:0;line-height:1.1}
        .tmt .ti .tv{white-space:nowrap;font-variant-numeric:tabular-nums}
        .tmt .ti b{font-size:17px;color:var(--ink)} .tmt .ti .tv span{font-size:11px;color:var(--mu);font-weight:500}
        .tmt .ti small{font-size:9.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.05em;margin-top:4px;font-weight:600}
        .tmt button.ti.on{border-color:#4a3c1c;background:#221f18} .tmt .ti.on b{color:var(--ac)}
        .tmt .seg.tabs button{padding:9px 4px;font-size:13px;font-weight:600}
        .tmt.overlay .seg.tabs{position:sticky;top:-12px;z-index:3;box-shadow:0 -12px 0 var(--bg),0 6px 10px -6px rgba(0,0,0,.6)}
        .tmt .bar{display:flex;gap:8px;align-items:stretch}
        .tmt .bar select.view{flex:1;font-weight:600;padding:9px 10px;border-radius:8px;font-size:15px}
        .tmt button.fbtn{display:inline-flex;align-items:center;gap:6px;border-radius:8px;background:var(--sf)}
        .tmt button.fbtn.on{background:var(--sf2);border-color:#4a3c1c;color:var(--ac)}
        .tmt .fbtn i{font-style:normal;font-size:11px;background:var(--ac);color:#141516;border-radius:999px;padding:1px 6px;font-weight:700}
        .tmt .pset select{min-width:0;max-width:100%}
        .tmt .pset .acts{display:flex;flex-wrap:wrap;gap:6px}
        .tmt .inl{display:flex;align-items:center;gap:8px;min-width:0} .tmt .inl small{color:var(--mu);font-size:12px;line-height:1.3}
        .tmt .fld>*{min-width:0}
        .tmt .pset .inl input.num{width:68px;flex:none}
        .tmt .inl small{min-width:0}
        .tmt button.lnk{border:0;padding:0;color:var(--ac);background:none;justify-self:start;font-size:12.5px}
        .tmt .cat{font-size:10px;color:var(--mu);letter-spacing:.05em;padding:1px 2px;text-transform:uppercase;font-weight:600}
        .tmt .mv{color:var(--ok);font-weight:700;white-space:nowrap}
        .tmt a.go,.tmt .gd .lk a.go{display:inline-block;font-size:12px;font-weight:700;color:#141516 !important;background:var(--ac);border:0;border-radius:999px;padding:3px 11px;text-decoration:none !important;line-height:1.35;white-space:nowrap}
        .tmt .tl-r{display:flex;align-items:center;gap:8px}
        .tmt .ov{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12px;color:var(--mu)} .tmt .ov select{flex:1;font-size:13px;padding:5px 7px}
        .tmt .sks{display:flex;flex-direction:column;gap:8px}
        .tmt .sk{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px}
        .tmt .sk-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
        .tmt .sk-lv{font-weight:800;font-size:18px;font-variant-numeric:tabular-nums} .tmt .sk-lv small{font-size:11px;color:var(--mu);font-weight:600}
        .tmt .sk .pb{margin-top:4px}
        .tmt .sk-sub{font-size:12px;color:var(--mu);margin-top:5px;font-variant-numeric:tabular-nums}
        .tmt .sk-h{font-size:12.5px;margin-top:6px;font-variant-numeric:tabular-nums}
        .tmt .sk-f{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px;font-size:12px;color:var(--mu)}
        .tmt .mr{padding:9px 0;border-bottom:1px solid var(--ln)} .tmt .mr:last-child{border-bottom:0}
        .tmt .mr-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
        .tmt .mr-l{font-variant-numeric:tabular-nums;font-weight:700;font-size:13px}
        .tmt .pips{display:grid;grid-template-columns:repeat(10,1fr);gap:3px;margin:6px 0 4px}
        .tmt .pips i{height:5px;border-radius:2px;background:var(--sf2)} .tmt .pips i.on{background:var(--ac)}
        .tmt input,.tmt select{font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:var(--sf);border:1px solid var(--ln);border-radius:4px;padding:7px 9px;min-width:0}
        .tmt input[type=search]{width:100%;border-radius:8px;padding:9px 10px;font-size:15px}
        .tmt input.num{width:120px}
        .tmt .acts{display:flex;flex-wrap:wrap;gap:6px}
        .tmt .acts button{padding:5px 9px;font-size:12px}
        .tmt .list{display:flex;flex-direction:column;gap:8px}
        .tmt .list .count{margin-bottom:-2px}
        .tmt .card{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;cursor:pointer}
        .tmt .card.have{opacity:.62}
        .tmt .card.goal{border-color:var(--ac)}
        .tmt .top{display:flex;gap:10px;align-items:flex-start}
        .tmt .star{border:0;background:none;padding:0 2px;font-size:18px;line-height:1;color:var(--mu)}
        .tmt .star.on{color:var(--ac)}
        .tmt .nm{flex:1;min-width:0;font-weight:700}
        .tmt .ds{color:var(--mu);font-size:13px;font-weight:400}
        .tmt .rt{text-align:right;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;display:flex;flex-direction:column;gap:2px;align-items:flex-end}
        .tmt .ease{font-weight:700;font-size:15px;color:var(--ac)}
        .tmt .chips{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:3px}
        .tmt .tag{font-weight:700;font-size:10px;letter-spacing:.07em;text-transform:uppercase;border:1px solid currentColor;border-radius:3px;padding:1px 5px}
        .tmt .tag.honor{color:var(--ho)} .tmt .tag.medal{color:var(--me)} .tmt .tag.t{color:var(--mu)}
        .tmt .tag.event{color:var(--bad)} .tmt .tag.money{color:var(--ok)}
        .tmt .nv{margin-top:4px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--ac)}
        .tmt .plan{display:flex;flex-direction:column;gap:10px}
        .tmt .pset{display:grid;grid-template-columns:auto 1fr;gap:10px 12px;align-items:center;background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:12px}
        .tmt .fld{display:contents}
        .tmt .fld>span{font-size:12px;color:var(--mu);white-space:nowrap}
        .tmt .pset input.num{width:100%;max-width:110px;font-variant-numeric:tabular-nums}
        .tmt .seg{display:flex;background:var(--bg);border:1px solid var(--ln);border-radius:8px;padding:2px;gap:2px;min-width:0}
        .tmt .seg button{flex:1 1 auto;border:0;border-radius:6px;padding:7px 5px;font-size:12.5px;color:var(--mu);background:transparent;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
        .tmt .seg button.on{background:var(--sf2);color:var(--ink);box-shadow:inset 0 0 0 1px var(--ln)}
        .tmt .hero{display:flex;align-items:center;gap:16px;padding:16px;border-radius:12px;background:linear-gradient(135deg,#2a2416,#1e2022 70%);border:1px solid #4a3c1c}
        .tmt .hero-main{display:flex;align-items:baseline;gap:6px}
        .tmt .hero .big{font-size:40px;font-weight:800;line-height:1;color:var(--ac);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
        .tmt .hero .unit{font-size:15px;font-weight:700;color:var(--ac)}
        .tmt .hero-sub{font-size:13px;color:var(--mu);line-height:1.5}
        .tmt .hero-sub b{color:var(--ink)}
        .tmt .miles{display:grid;grid-template-columns:repeat(auto-fit,minmax(60px,1fr));gap:6px}
        .tmt .ms{background:var(--sf);border:1px solid var(--ln);border-radius:8px;padding:8px 6px;text-align:center}
        .tmt .ms b{display:block;font-size:18px;font-variant-numeric:tabular-nums}
        .tmt .ms small{display:block;font-size:10.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.05em;margin-top:2px}
        .tmt .ms.all{border-color:#4a3c1c} .tmt .ms.all b{color:var(--ac)}
        .tmt h3.sec{margin:8px 0 0;font-size:11px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.09em}
        .tmt .split{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:4px 12px}
        .tmt .sp{padding:10px 0;border-bottom:1px solid var(--ln)} .tmt .sp:last-child{border-bottom:0}
        .tmt .sp-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
        .tmt .sp-name{font-weight:600;min-width:0}
        .tmt .sw-b{margin-right:8px;padding:1px 8px;border-radius:10px;border:1px solid var(--ln);background:transparent;color:var(--mu);font:600 11px/18px inherit;cursor:pointer;vertical-align:1px}
        .tmt .sw-b.on{border-color:var(--ac);color:var(--ac)} .tmt .sp.off .sp-name{color:var(--mu);font-weight:500} .tmt .sk-n{margin-left:6px;font-size:12px;font-weight:500;color:var(--mu)}
        .tmt .sp-val{white-space:nowrap;font-variant-numeric:tabular-nums} .tmt .sp-val b{font-size:15px} .tmt .sp-val span{color:var(--mu);font-size:12px;margin-left:6px;display:inline-block;min-width:30px;text-align:right}
        .tmt .sp-bar{height:5px;background:var(--sf2);border-radius:3px;margin:6px 0 4px;overflow:hidden}
        .tmt .sp-bar i{display:block;height:100%;background:var(--ac);border-radius:3px}
        .tmt .sp-sub{font-size:12px;color:var(--mu);font-variant-numeric:tabular-nums}
        .tmt .q{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:var(--sf2);color:var(--mu);font-size:10px;font-weight:700;margin-left:6px;vertical-align:1px}
        .tmt .path{display:flex;flex-direction:column}
        .tmt .ph{display:flex;justify-content:space-between;align-items:baseline;padding:12px 0 2px;font-weight:700;font-size:14px}
        .tmt .ph span:last-child{font-weight:400;font-size:12px;color:var(--mu)}
        .tmt ol.tl{list-style:none;margin:0;padding:0 0 0 20px;position:relative}
        .tmt ol.tl::before{content:"";position:absolute;left:5px;top:16px;bottom:16px;width:2px;background:var(--ln);border-radius:1px}
        .tmt ol.tl li{position:relative;padding:9px 0}
        .tmt ol.tl li::before{content:"";position:absolute;left:-19px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--bg);border:2px solid var(--ac)}
        .tmt .tl-top{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
        .tmt .tl-top b{font-size:14px;min-width:0}
        .tmt .day{font-size:12px;font-weight:700;color:var(--ac);white-space:nowrap;font-variant-numeric:tabular-nums}
        .tmt .tl-sub{font-size:12px;color:var(--mu);margin-top:1px;font-variant-numeric:tabular-nums}
        .tmt .aw{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
        .tmt .pill{font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--sf);border:1px solid var(--ln);color:var(--ink);line-height:1.3}
        .tmt .pill.medal{border-color:#5a4632} .tmt .pill.honor{border-color:#33435c}
        .tmt .aw button.pill{font:500 11.5px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:3px 8px;border-radius:999px;background:var(--sf);color:var(--ink);cursor:pointer}
        .tmt .aw button.pill.on{background:var(--ac);border-color:var(--ac);color:#141516}
        .tmt .awi{margin-top:6px;padding:8px 10px;border-radius:10px;background:var(--sf);border:1px solid var(--ln);font-size:12.5px;line-height:1.45;display:flex;flex-direction:column;gap:3px}
        .tmt .awi-h{display:flex;justify-content:space-between;gap:8px} .tmt .awi-h span,.tmt .awi-s{color:var(--mu)}
        .tmt .use{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
        .tmt .u{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 8px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:2px;min-width:0}
        .tmt .u.on{border-color:#4a3c1c}
        .tmt .u b{font-size:20px;font-variant-numeric:tabular-nums} .tmt .u.on b{color:var(--ac)}
        .tmt .u small{font-size:10.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.04em;line-height:1.25}
        .tmt .u .ds{font-size:11px;line-height:1.3}
        .tmt .u button{margin-top:auto;padding:4px 12px;font-size:12px;border-radius:999px}
        .tmt .u small,.tmt .u .ds{margin-bottom:4px}
        .tmt .u button[aria-pressed="true"]{background:var(--sf2);color:var(--ac);border-color:#4a3c1c}
        .tmt button.more{width:100%;padding:10px}
        .tmt .got{color:var(--ok);font-weight:700}
        .tmt .pb{margin-top:6px;display:flex;align-items:center;gap:8px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--mu)}
        .tmt .pb .bar{flex:1;height:6px;background:var(--sf2);border-radius:3px;overflow:hidden}
        .tmt .pb .bar i{display:block;height:100%;background:var(--ac)}
        .tmt .pb .bar i.full{background:var(--ok)}
        .tmt .gd{margin-top:10px;padding-top:10px;border-top:1px solid var(--ln);font-size:13px}
        .tmt .gd h4{margin:0 0 6px;color:var(--ac);font-size:13px;text-transform:uppercase;letter-spacing:.05em}
        .tmt .gd ul{margin:6px 0;padding-left:18px} .tmt .gd li{margin-bottom:3px}
        .tmt .gd .lk{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
        .tmt .gd a{color:var(--ink) !important;border:1px solid var(--ln);border-radius:6px;padding:4px 9px;text-decoration:none !important;font-weight:700;font-size:12px}
        .tmt .warn{color:var(--me);font-weight:700}
        .tmt .keybox{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--sf);border:1px solid var(--ln);border-radius:6px;padding:12px}
        .tmt .keybox input{font-family:ui-monospace,Menlo,monospace;letter-spacing:.1em;flex:1 1 180px}
        .tmt details.tos{flex-basis:100%;background:var(--bg)}
        .tmt .tos table{width:100%;border-collapse:collapse;margin-top:8px}
        .tmt .tos td{padding:5px 4px!important;border:0!important;border-bottom:1px solid var(--ln)!important;background:transparent!important;color:var(--ink)!important;font-size:12.5px!important;vertical-align:top!important;text-align:left!important}
        .tmt .tos td:first-child{color:var(--mu)!important;white-space:nowrap;font-weight:600!important}
        .tmt details{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:9px 12px}
        .tmt summary{cursor:pointer;color:var(--mu);font-size:13px}
        .tmt details .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
        #tmt-nb{position:fixed;left:calc(8px + env(safe-area-inset-left,0px));right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px));z-index:999989;
          display:flex;align-items:center;gap:10px;padding:9px 8px 9px 12px;border-radius:12px;background:#2a2416 !important;border:1px solid #6b5626;color:#ecebe7 !important;
          font:600 13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5);text-align:left}
        #tmt-nb .nb-t{flex:1;min-width:0;color:#ecebe7 !important}
        #tmt-nb .nb-b{white-space:nowrap;background:#e2b04a !important;color:#141516 !important;border-radius:999px;padding:5px 11px;text-decoration:none !important;font-weight:700;font-size:12px}
        #tmt-nb .nb-x{background:none !important;border:0;color:#9a9da3 !important;font-size:15px;padding:4px 6px;cursor:pointer;line-height:1}
        `;
        const style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);

        const views = []; // {el, mode}

        function makeView(mode) {
          const el = document.createElement("div");
          el.className = "tmt " + mode;
          el.innerHTML = `<div class="hd"><h2>Merit <b>Tracker</b></h2><button type="button" class="gi" data-a="guide" aria-label="Guide" title="Guide">ⓘ</button>
            <button type="button" class="cog" data-a="cog" aria-label="Settings" title="Settings"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
            <button type="button" data-a="refresh">Refresh</button>
            ${mode === "overlay" ? '<button type="button" data-a="close">Close</button>' : '<button type="button" data-a="fold"></button>'}</div><div class="body"></div>`;
          el.addEventListener("click", onClick);
          el.addEventListener("input", onInput);
          el.addEventListener("change", onInput);
          el.addEventListener("toggle", e => { const d = e.target; if (d && d.dataset && d.dataset.d) d.open ? openDetails.add(d.dataset.d) : openDetails.delete(d.dataset.d); }, true);
          el.addEventListener("keydown", e => {
            const c = e.target.closest(".card");
            if (c && e.target === c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleCard(c.dataset.k); }
          });
          const v = { el, mode };
          views.push(v);
          return v;
        }

        // Floating button + overlay (every page)
        const btn = document.createElement("button");
        btn.id = "tmt-btn"; btn.textContent = "MERITS"; btn.type = "button";
        document.body.appendChild(btn);
        let overlay = null;
        btn.addEventListener("click", () => {
          if (overlay) return;
          overlay = makeView("overlay");
          document.body.appendChild(overlay.el);
          document.documentElement.style.overflow = "hidden";
          renderView(overlay);
          if (getKey() && !awards.length) loadAll(false);
        });
        function closeOverlay() {
          if (!overlay) return;
          overlay.el.remove(); views.splice(views.indexOf(overlay), 1); overlay = null;
          document.documentElement.style.overflow = "";
        }

        // #20 Inline box on Torn's Awards page
        if (/^\/awards\.php/.test(location.pathname)) {
          const tryMount = (n) => {
            const host = document.querySelector(".content-wrapper") || document.querySelector("#mainContainer") || document.querySelector(".content");
            if (!host && n < 20) return setTimeout(() => tryMount(n + 1), 250);
            const v = makeView("inline");
            const parent = host || document.body;
            const anchor = host ? (host.querySelector(".content-title") || null) : null;
            if (anchor && anchor.nextSibling) parent.insertBefore(v.el, anchor.nextSibling); else parent.insertBefore(v.el, parent.firstChild);
            renderView(v);
            if (getKey() && !awards.length && LS.get("tmt_inline_open", true)) loadAll(false);
          };
          setTimeout(() => tryMount(0), 0);
        }

        function setMsg(t, err) { msg = { text: t, err: !!err }; }
        function renderMsg() { views.forEach(v => { const m = v.el.querySelector(".msg.main"); if (m) { m.textContent = msg.text; m.className = "msg main" + (msg.err ? " err" : ""); } }); }
        function renderAll() { views.forEach(renderView); }


        function settingsHTML() {
          const num = (f, id, min, max, ph) => `<input id="${id}" class="num" type="number" min="${min}" max="${max}" inputmode="numeric" data-f="${f}" value="${state[f] === 0 || state[f] ? state[f] : ""}" placeholder="${ph}">`;
          const skip = new Set(state.skipCrimes || []);
          const crimes = [...Object.values(CRIMES).map(c => [c.k, c.name]), ["bust", "Jail busts"]];
          const budget = Math.max(1, Number(state.nerveBudget) || NERVE_PER_DAY);
          return `<div class="sett">
            <h3 class="sec">Nerve plan</h3>
            <div class="pset">
              <label class="fld" for="tmt-budget"><span>Nerve / day</span><input id="tmt-budget" class="num" type="number" min="1" inputmode="numeric" data-f="nerveBudget" value="${budget}"></label>
              <div class="fld"><span>Estimate</span>${segHTML("nerveMode", [["rate", "My success rate"], ["min", "All succeed"]])}</div>
              <div class="fld"><span>Past skill 100</span>${segHTML("past100", [["last", "Last resort"], ["any", "Least nerve"]])}</div>
              <div class="fld"><span>Show</span>${segHTML("planScope", [["all", "Full path"], ["next", "Next 25"]])}</div>
            </div>
            <p class="msg" style="margin-top:8px">Crimes to plan with:</p>
            <div class="crl">${crimes.map(([k, n]) => `<button type="button" class="sw-b${skip.has(k) ? "" : " on"}" data-a="skipcrime" data-k="${esc(k)}" aria-pressed="${!skip.has(k)}">${esc(n)}</button>`).join("")}</div>
            <h3 class="sec">Awards list</h3>
            <div class="pset">
              <label class="fld" for="tmt-wp"><span>Progress weight</span><span class="inl">${num("wProg", "tmt-wp", 0, 100, "60")}<small>%</small></span></label>
              <label class="fld" for="tmt-wu"><span>No progress known</span><span class="inl">${num("wUnk", "tmt-wu", 0, 100, "75")}<small>%</small></span></label>
              <label class="fld" for="tmt-mp"><span>Money penalty</span><span class="inl">${num("moneyPen", "tmt-mp", 0, 100, "10")}<small>points</small></span></label>
              <label class="fld" for="tmt-pop"><span>Player count</span><span class="inl"><input id="tmt-pop" class="num" type="number" min="0" inputmode="numeric" data-f="customPop" value="${state.customPop || ""}" placeholder="auto"><small>now ${fmt(popInfo.n)}</small></span></label>
            </div>
            <h3 class="sec">Pop-ups</h3>
            <div class="pset"><div class="fld"><span>Nerve-full banner</span>${segHTML("nerveBanner", [["true", "On"], ["false", "Off"]])}</div></div>
            <div class="row"><button type="button" data-a="debug">Copy debug data</button><span class="msg">Award wording + your stat names, to fix progress matching. Your API key is not included.</span></div>
          </div>`;
        }

        // Torn's API terms ask for this table wherever you enter a key (torn.com/api.html).
        function tosHTML() {
          const rows = [["Data Storage", "No / Only locally (this browser)"], ["Data Sharing", "Nobody"], ["Purpose of Use", "Personal gain (tracking your own awards, merits and nerve)"],
            ["Key Storage & Sharing", "Not stored / Not shared (saved only in this browser, sent only to api.torn.com)"], ["Key Access Level", "Limited (Public works with fewer features)"]];
          return `<details class="tos"><summary>API key terms (ToS)</summary><table><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</tbody></table></details>`;
        }
        function renderView(v) {
          const body = v.el.querySelector(".body");
          if (v.mode === "inline") {
            const open = LS.get("tmt_inline_open", true);
            v.el.querySelector('[data-a="fold"]').textContent = open ? "Hide" : "Show";
            body.hidden = !open;
            if (!open) return;
          }
          if (!getKey()) {
            body.innerHTML = `<div class="keybox"><input class="tmt-key" type="password" maxlength="16" placeholder="16-character API key" autocomplete="off"><button type="button" class="pri" data-a="savekey">Save key</button>
              <p class="msg" style="flex-basis:100%">Create a key under Settings → API Keys in Torn. A Limited key shows your progress; Public works without it. Stored in this browser only, sent only to api.torn.com.</p>${tosHTML()}</div>`;
            return;
          }
          const pool = awards.filter(a => a.have || !unobtainable(a));
          const n = f => pool.filter(f).length;
          const planner = PLANNERS.includes(state.status) || state.status === "settings", tab = state.status === "settings" ? "" : planner ? state.status : "awards";
          v.el.querySelectorAll(".hd .cog").forEach(c => c.classList.toggle("on", state.status === "settings"));
          const nFilt = (state.kind !== "all") + (state.tag !== "all") + (!state.hideLimited) + (state.sort !== "ease");
          const tile = (s, val, sub, label) => `<button type="button" class="ti${state.status === s ? " on" : ""}" data-a="show" data-s="${s}"><span class="tv"><b>${fmt(val)}</b>${sub ? `<span>/${fmt(sub)}</span>` : ""}</span><small>${label}</small></button>`;
          body.innerHTML = `
            <div class="seg tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-a="tab" data-v="${k}" class="${tab === k ? "on" : ""}" aria-selected="${tab === k}">${l}</button>`).join("")}</div>
            ${planner && !msg.err ? "" : `<p class="msg main${msg.err ? " err" : ""}">${esc(msg.text)}</p>`}
            ${awards.length && !planner ? `<div class="tiles">
              ${tile("have", n(a => a.kind === "honor" && a.have), n(a => a.kind === "honor"), "Honors")}
              ${tile("have", n(a => a.kind === "medal" && a.have), n(a => a.kind === "medal"), "Medals")}
              ${tile("missing", n(a => !a.have), "", "To earn")}
              ${tile("close", n(a => !a.have && a.prog && a.prog.pct >= 75), "", "75%+")}
              ${tile("goals", awards.filter(a => goals.has(a.key) && !a.have).length, "", "Goals")}
            </div>` : ""}
            ${planner ? "" : `<div class="bar">
              <select class="view" data-f="status" aria-label="Which awards">${VIEWS.map(([val, label]) => `<option value="${val}">${label}</option>`).join("")}</select>
              <button type="button" class="fbtn${state.showFilters ? " on" : ""}" data-a="filters" aria-expanded="${!!state.showFilters}">Filters${nFilt ? `<i>${nFilt}</i>` : ""}</button>
            </div>`}
            ${planner ? "" : `<input type="search" data-f="q" placeholder="Search ${fmt(awards.length || 0)} awards" value="${esc(state.q)}" aria-label="Search awards">`}
            ${!planner && state.showFilters ? `<div class="pset">
              <label class="fld" for="tmt-sort"><span>Sort</span><select id="tmt-sort" data-f="sort">${SORTS.map(([val, label]) => `<option value="${val}">${label}</option>`).join("")}</select></label>
              <div class="fld"><span>Type</span>${segHTML("kind", [["all", "Both"], ["honor", "Honors"], ["medal", "Medals"]])}</div>
              <label class="fld" for="tmt-tag"><span>Tag</span><select id="tmt-tag" data-f="tag"><option value="all">Any tag</option><option value="nerve">Uses nerve</option>${Object.entries(TAGS).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join("")}</select></label>
              <div class="fld"><span>Event &amp; legacy</span>${segHTML("hideLimited", [["true", "Hide"], ["false", "Show"]])}</div>
              <div class="fld"><span>List</span><div class="acts">
                <button type="button" data-a="expandall">Expand all</button><button type="button" data-a="collapseall">Collapse all</button>
                <button type="button" data-a="copycsv">Copy CSV</button><button type="button" data-a="dlcsv">Download CSV</button></div></div>
              ${nFilt ? `<div class="fld"><span></span><button type="button" class="lnk" data-a="resetf">Reset filters</button></div>` : ""}
            </div>` : ""}
            <div class="list"></div>
            ${player ? `<p class="msg">Signed in as ${esc(player.name)} [${player.id}].</p>` : ""}`;
          ["status", "sort", "tag"].forEach(f => { const el = body.querySelector(`[data-f="${f}"]`); if (el) el.value = state[f]; });
          renderList(v);
        }

        function overrideHTML(a) {
          const ps0 = lastCtx && lastCtx.ps;
          if (!ps0 || a.have) return "";
          const cur = overrides[a.key] || "";
          const keys = Object.keys(ps0).filter(k => typeof ps0[k] === "number").sort((x, y) => (STAT_LABELS[x] || x).localeCompare(STAT_LABELS[y] || y));
          return `<label class="ov" for="ov-${a.key}"><span>Wrong stat?</span><select id="ov-${a.key}" data-f="override" data-k="${a.key}">
            <option value="">Automatic${!cur && a.prog ? ": " + esc(a.prog.label) : !cur ? " (none found)" : ""}</option>
            <option value="none"${cur === "none" ? " selected" : ""}>No progress bar</option>
            ${keys.map(k => `<option value="${k}"${cur === k ? " selected" : ""}>${esc(STAT_LABELS[k] || k)} (${short(ps0[k])})</option>`).join("")}</select></label>`;
        }

        function cardHTML(a, i) {
          const open = expanded.has(a.key), g = guideFor(a), isGoal = goals.has(a.key);
          const wiki = "https://wiki.torn.com/index.php?title=Special:Search&go=Go&search=" + encodeURIComponent(a.name);
          const p = a.prog, mv = movedTxt(a.moved);
          const pbar = p && !a.have ? `<div class="pb"><span class="bar"><i class="${p.pct >= 100 ? "full" : ""}" style="width:${p.pct}%"></i></span><span>${short(p.cur)} / ${short(p.target)}${p.days ? " days" : ""}</span>${mv ? `<span class="mv">▲ ${mv}</span>` : ""}</div>` : "";
          const nn = a.nerve && a.nerve.min != null ? nerveNeed(a.nerve) : null;
          const nchip = nn != null ? `<div class="nv" title="Nerve to finish">⚡ ${short(nn)} nerve${a.nerve.real !== a.nerve.min ? (useRate() ? ` (min ${short(a.nerve.min)})` : ` (~${short(a.nerve.real)} at your rate)`) : ""} · ${daysTxt(nn / NERVE_PER_DAY)}</div>` : "";
          const right = a.have
            ? `<span class="got">HAVE</span><span>${a.earned ? dateTxt(a.earned) : ""}</span>`
            : `<span class="ease" title="Ease score">${a.ease}</span><span>${pctTxt(a.pctPlayers)} have</span>`;
          let body = "";
          if (open) {
            const tips = specificTips(a, lastCtx);
            const nv = a.nerve;
            const go = nv && nv.url ? `<a href="${esc(nv.url)}">Go: ${esc(nv.realVia || "crimes")}</a>` : "";
            body = `<div class="gd"><h4>How to get it</h4>
              <div><b>Requirement:</b> ${esc(a.desc || "Not listed. Check the wiki.")}</div>
              ${p ? `<div><b>Your progress:</b> ${fmt(p.cur)} of ${fmt(p.target)} ${esc(p.label.toLowerCase())} (${Math.floor(p.pct)}%)${!a.have && p.pct < 100 ? `, ${fmt(Math.max(0, Math.ceil(p.target - p.cur)))} to go` : ""}.${a.moved && (a.moved.today > 0 || a.moved.week > 0) ? ` Today +${fmt(Math.round(a.moved.today * 100) / 100)}${a.moved.span ? `, last ${a.moved.span} day${a.moved.span === 1 ? "" : "s"} +${fmt(Math.round(a.moved.week * 100) / 100)}` : ""}.` : ""}</div>` : `<div class="ds">${a.tag === "legacy" ? "Crimes 1.0 award: Torn doesn't count Crimes 2.0 crimes toward it, so there's no progress to show." : "This one needs a specific action or achievement, not a running count, so there's no progress bar."}</div>`}
              ${nv ? (nv.min != null ? `<div><b>Minimum nerve to finish:</b> ${fmt(nv.min)} (${fmt(nv.remaining)} more ${nv.skill ? "skill levels" : "successes"} via ${esc(nv.minVia)}${nv.skill ? "" : ", if every attempt succeeds"}), ${daysTxt(nv.min / NERVE_PER_DAY)} of natural regen.</div>
              ${nv.skill ? "" : `<div><b>At your success rate:</b> ${fmt(nv.real)} nerve via ${esc(nv.realVia)}, ${daysTxt(nv.real / NERVE_PER_DAY)} of natural regen. ${nv.rate ? `(${Math.round(nv.rate * 100)}% of your ${nv.rateSrc === "recent" ? "recent" : fmt(nv.rateInfo.total)} attempts succeed.)` : `(Not enough attempts yet to know your rate${nv.rateInfo ? `: ${fmt(nv.rateInfo.total)} of ${MIN_ATTEMPTS_FOR_RATE} needed` : ""}, so this assumes every attempt succeeds.)`}${nv.action === "bust" ? " Faction upgrades can cut busts to as little as 2 nerve." : ""}</div>`}` : `<div class="ds">⚡ ${esc(nv.unknown)}</div>`) : ""}
              ${unobtainable(a) ? `<div class="warn">${a.tag === "legacy" ? "Legacy Crimes 1.0 award. Likely can't be earned on Crimes 2.0." : "Event, competition or limited award. Only available at certain times, if at all."}</div>` : ""}
              <ul>${tips.concat(tips.length ? g.tips.slice(0, 1) : g.tips).map(t => `<li>${esc(t)}</li>`).join("")}</ul>
              <div class="ds">${TAGS[a.tag].label}: ${esc(TAGS[a.tag].tip)}</div>
              <div class="ds">Area: ${esc(a.cat || g.area)} · Rarity: ${esc(a.rarity || "—")} · ${fmt(a.circ)} holders (${pctTxt(a.pctPlayers)} of players) · Ease ${a.ease} · #${i + 1} in this list · ID ${a.id}</div>
              <div class="lk">${go}<a href="${wiki}" target="_blank" rel="noopener">Torn wiki</a></div>
              ${overrideHTML(a)}</div>`;
          }
          return `<div class="card ${a.have ? "have" : ""} ${isGoal ? "goal" : ""}" data-k="${a.key}" tabindex="0" aria-expanded="${open}">
            <div class="top">
              <button type="button" class="star ${isGoal ? "on" : ""}" data-a="goal" data-k="${a.key}" aria-label="${isGoal ? "Remove from" : "Add to"} goals" aria-pressed="${isGoal}">${isGoal ? "★" : "☆"}</button>
              <div class="nm"><div class="chips"><span class="tag ${a.kind}">${a.kind}</span><span class="tag t ${a.tag}">${TAGS[a.tag].label}</span>${a.cat ? `<span class="cat">${esc(a.cat)}</span>` : ""}</div>${esc(a.name)}<div class="ds">${esc(a.desc)}</div>${pbar}${nchip}</div>
              <div class="rt">${right}</div></div>
            ${body}
          </div>`;
        }

        function renderList(v) {
          const box = v.el.querySelector(".list"); if (!box) return;
          if (state.status === "settings") { box.innerHTML = settingsHTML(); return; }
          if (!awards.length) { box.innerHTML = `<p class="msg">${loading ? "Loading your awards…" : "No data yet. Tap Refresh."}</p>`; return; }
          if (state.status === "plan") { box.innerHTML = planHTML(); return; }
          if (state.status === "skills") { box.innerHTML = skillsHTML(); return; }
          if (state.status === "merits") { box.innerHTML = meritsHTML(); return; }
          const list = visible();
          if (!list.length) {
            box.innerHTML = `<p class="msg">${state.status === "goals" ? "No goals yet. Tap ☆ on any award to add it." : state.status === "close" ? "Nothing at 75% or more yet." : state.status === "moving" ? "No progress recorded yet. This fills in as you refresh on different days." : "No awards match these filters."}</p>`;
            return;
          }
          // Show every award: the first batch right away, the rest in small batches so the panel stays responsive.
          const BATCH = 120;
          const token = (v.renderToken = (v.renderToken || 0) + 1);
          box.innerHTML = `<p class="msg count">${fmt(list.length)} award${list.length === 1 ? "" : "s"}</p>` + list.slice(0, BATCH).map(cardHTML).join("");
          let i = BATCH;
          const more = () => {
            if (v.renderToken !== token || i >= list.length) return;
            box.insertAdjacentHTML("beforeend", list.slice(i, i + BATCH).map((a, j) => cardHTML(a, i + j)).join(""));
            i += BATCH;
            (window.requestAnimationFrame || setTimeout)(more);
          };
          if (list.length > BATCH) (window.requestAnimationFrame || setTimeout)(more);
        }
        const renderLists = () => views.forEach(renderList);

        function toggleCard(k) {
          expanded.has(k) ? expanded.delete(k) : expanded.add(k);
          saveExpanded(); renderLists();
          views.forEach(v => { const c = v.el.querySelector(`.card[data-k="${k}"]`); if (c && v.el.contains(document.activeElement)) c.focus({ preventScroll: true }); });
        }

        function onClick(e) {
          const a = e.target.closest("[data-a]");
          const root = e.currentTarget;
          if (a) {
            const act = a.dataset.a;
            if (act === "close") closeOverlay();
            else if (act === "guide") HUB.openGuide("merits");
            else if (act === "awinfo") { awOpen = awOpen === a.dataset.k ? null : a.dataset.k; renderAll(); }
            else if (act === "fold") { LS.set("tmt_inline_open", !LS.get("tmt_inline_open", true)); renderAll(); if (LS.get("tmt_inline_open", true) && getKey() && !awards.length) loadAll(false); }
            else if (act === "refresh") loadAll(true);
            else if (act === "savekey") {
              const v = root.querySelector(".tmt-key").value.trim();
              if (v.length !== 16) { const m = root.querySelector(".keybox .msg"); m.textContent = "An API key is 16 characters."; m.style.color = "#ff7b6b"; return; }
              HUB.setKey(v); renderAll(); loadAll(true);
            }
            else if (act === "goal") { const k = a.dataset.k; goals.has(k) ? goals.delete(k) : goals.add(k); saveGoals(); renderAll(); }
            else if (act === "show") { state.status = a.dataset.s; saveFilters(); renderAll(); }
            else if (act === "tab") { const t = a.dataset.v; if (t === "awards") state.status = state.lastView || "missing"; else { if (!PLANNERS.includes(state.status) && state.status !== "settings") state.lastView = state.status; state.status = t; } saveFilters(); renderAll(); toTop(); }
            else if (act === "filters") { state.showFilters = !state.showFilters; saveFilters(); renderAll(); }
            else if (act === "resetf") { Object.assign(state, { kind: "all", tag: "all", hideLimited: true, sort: "ease" }); saveFilters(); renderAll(); }
            else if (act === "expandall") { visible().forEach(x => expanded.add(x.key)); saveExpanded(); renderLists(); }
            else if (act === "collapseall") { expanded.clear(); saveExpanded(); renderLists(); }
            else if (act === "copycsv") copyCSV();
            else if (act === "dlcsv") downloadCSV();
            else if (act === "debug") copyDebug();
            else if (act === "cog") {
              if (state.status === "settings") state.status = prevStatus || "plan"; else { prevStatus = state.status; state.status = "settings"; }
              renderAll(); toTop();
            }
            else if (act === "skipcrime") {
              const k = a.dataset.k, sk = new Set(state.skipCrimes || []);
              sk.has(k) ? sk.delete(k) : sk.add(k); state.skipCrimes = [...sk]; saveFilters(); renderAll();
            }
            else if (act === "set") {
              const f = a.dataset.f, val = a.dataset.v;
              state[f] = val === "true" ? true : val === "false" ? false : val;
              saveFilters();
              if (f === "nerveBanner") { const st = LS.get("tmt_nb", {}); st.next = 0; LS.set("tmt_nb", st); }
              renderAll();
            }
            return;
          }
          if (e.target.closest("a, input, select, label, summary, details")) return;
          const card = e.target.closest(".card");
          if (card) toggleCard(card.dataset.k);
        }
        function onInput(e) {
          const f = e.target.dataset && e.target.dataset.f; if (!f) return;
          if (f === "q") { state.q = e.target.value; renderLists(); return; }
          if (e.target.tagName === "SELECT" && e.type !== "change") return;
          // Number boxes apply when you leave them (iOS closes its keypad on re-render otherwise).
          const numOnChange = ["nerveBudget", "customPop", "wProg", "wUnk", "moneyPen", "meritAvail"];
          if (numOnChange.includes(f) && e.type !== "change") return;
          if (f === "nerveBudget") state.nerveBudget = Math.max(1, Number(e.target.value) || 288);
          else if (f === "customPop") { state.customPop = Math.max(0, Number(e.target.value) || 0); saveFilters(); applyPopulation(LS.get("tmt_pop", null)); renderAll(); return; }
          else if (f === "wProg" || f === "wUnk" || f === "moneyPen") {
            const d = { wProg: 60, wUnk: 75, moneyPen: 10 }[f];
            state[f] = e.target.value === "" ? d : clampN(e.target.value, 0, 100, d);
            saveFilters(); awards.forEach(x => { x.ease = easeFor(x); }); renderAll(); return;
          }
          else if (f === "meritAvail") {
            const info = meritInfo(); const v = Number(e.target.value);
            if (info && e.target.value !== "" && !isNaN(v)) LS.set("tmt_merit_fix", { offset: Math.round(v) - info.est, ts: Date.now() });
            renderAll(); return;
          }
          else if (f === "override") {
            if (e.type !== "change") return;
            const k = e.target.dataset.k, val = e.target.value;
            if (val) overrides[k] = val; else delete overrides[k];
            saveOverrides();
            const aw = awards.find(x => x.key === k); if (aw) rematch(aw);
            renderAll(); return;
          }
          else if (f === "status") { if (e.type !== "change") return; state.status = e.target.value; saveFilters(); renderAll(); return; }
          else state[f] = e.target.value;
          saveFilters(); renderAll();
        }

        nerveBanner();
      })();
    },
    sel: ".tmt.overlay",
    open() { const b = document.getElementById("tmt-btn"); if (b) b.click(); },
    status() { const n = HUB.LS.get("tmt_next", null), nb = HUB.LS.get("tmt_nb", null); return (nb && nb.max ? (nb.full ? "Nerve full · " : "") : "") + (n && n.name ? "Next merit step: " + n.name : "Awards, nerve plan, crime skills, merits"); },
  });

  // =====================================================================
  // Travel planner (was a separate script)
  // =====================================================================
  HUB.add({
    id: "travel", name: "Travel planner", icon: "✈️", desc: "Best trips, a day plan, stock trends and the abroad shop helper",
    init() {
      (function () {
        "use strict";
        if (window.__ttpLoaded) return;
        window.__ttpLoaded = true;

        const VERSION = "1.31.1";
        const PDA_KEY = HUB.PDA_KEY;
        const LS = {
          get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
          set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { HUB.LS.full = Date.now(); } },
          del(k) { try { localStorage.removeItem(k); } catch (e) {} },
        };
        const pdaKey = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
        const getKey = HUB.getKey;

        // ---------- Game data ----------
        // min = standard one-way minutes; ticket = standard ticket price (torntravel.com handbook).
        const COUNTRIES = {
          mex: { name: "Mexico", flag: "🇲🇽", min: 25, ticket: 2760 },
          cay: { name: "Cayman Islands", flag: "🇰🇾", min: 33, ticket: 3720 },
          can: { name: "Canada", flag: "🇨🇦", min: 39, ticket: 4360 },
          haw: { name: "Hawaii", flag: "🌺", min: 127, ticket: 14250 },
          uni: { name: "United Kingdom", flag: "🇬🇧", min: 151, ticket: 16920 },
          arg: { name: "Argentina", flag: "🇦🇷", min: 158, ticket: 17770 },
          swi: { name: "Switzerland", flag: "🇨🇭", min: 166, ticket: 18620 },
          jap: { name: "Japan", flag: "🇯🇵", min: 213, ticket: 23930 },
          chi: { name: "China", flag: "🇨🇳", min: 229, ticket: 25740 },
          uae: { name: "UAE", flag: "🇦🇪", min: 257, ticket: 26700 },
          sou: { name: "South Africa", flag: "🇿🇦", min: 281, ticket: 31590 },
        };
        const DEST_CODE = { "mexico": "mex", "cayman islands": "cay", "canada": "can", "hawaii": "haw", "united kingdom": "uni", "argentina": "arg", "switzerland": "swi", "japan": "jap", "china": "chi", "united arab emirates": "uae", "uae": "uae", "south africa": "sou" };
        const METHODS = {
          standard: { label: "Standard", mult: 1, base: 10 },
          airstrip: { label: "Airstrip", mult: 0.7, base: 15 },
          private: { label: "Private (WLT)", mult: 0.5, base: 15 },
          business: { label: "Business Class", mult: 0.3, base: 15 },
        };
        const BOOK_MULT = 0.75;
        const TYPE_GROUPS = [
          ["plushie", "Plushies", t => t === "Plushie"],
          ["flower", "Flowers", t => t === "Flower"],
          ["drug", "Drugs", t => t === "Drug"],
          ["weapon", "Weapons & armor", t => /^(Primary|Secondary|Melee|Temporary|Defensive|Armor|Weapon)$/.test(t)],
          ["other", "Other", () => true],
        ];
        const groupOf = type => TYPE_GROUPS.find(([, , f]) => f(type || ""))[0];

        // ---------- Settings ----------
        const DEFAULTS = {
          tab: "trips", method: "auto", book: "auto", capOverride: "", special: "auto", tourism: false,
          tax: 5, transfer: 2, maxCash: "", respectStock: true, tct: false, maxWait: 30, sureMin: 70,
          types: { plushie: true, flower: true, drug: true, weapon: true, other: true },
          countries: Object.fromEntries(Object.keys(COUNTRIES).map(c => [c, true])),
          blacklist: [], bring: [], until: "23:00", untilAbroad: false, from: "", safeRank: true, learn: true, shopHelper: true, shopBar: true, autoFill: true, departs: [], departLead: 2, landAfter: "", timingHours: true, outside: true, logRepo: "", hideLoss: true,
        };
        let cfg = Object.assign({}, DEFAULTS, LS.get("ttp_cfg", {}));
        if (cfg.landV !== 1) { if (Number(cfg.landAfter) === 2) cfg.landAfter = ""; cfg.landV = 1; } // Dec 24: 2 was the old default, now it picks the best landing itself
        // Dec 24: 80 was the default for the old odds (padded guesses of 85-90%). With odds measured on the log, 70 earned the most.
        if (cfg.sureV !== 1) { if (Number(cfg.sureMin) === 80) cfg.sureMin = 70; cfg.sureV = 1; }
        cfg.types = Object.assign({}, DEFAULTS.types, cfg.types);
        cfg.countries = Object.assign({}, DEFAULTS.countries, cfg.countries);
        // ⚙ You bring: [{ id, n }], items you take abroad (Alan, Dec 27: a medical item, in case he's hospitalized before he can shop).
        cfg.bring = (Array.isArray(cfg.bring) ? cfg.bring : []).map(b => ({ id: Number(b && b.id) || 0, n: Math.max(0, Math.min(10, Math.round(Number(b && b.n) || 0))) })).filter(b => b.id > 0 && b.n > 0);
        const save = () => LS.set("ttp_cfg", cfg);

        // ---------- Network ----------
        // Torn's API allows cross-origin fetch. YATA needs Torn PDA's helper or the userscript manager's request.
        function crossGet(url) {
          if (typeof window.PDA_httpGet === "function") return window.PDA_httpGet(url).then(r => JSON.parse(r.responseText));
          if (typeof GM_xmlhttpRequest === "function") {
            return new Promise((resolve, reject) => GM_xmlhttpRequest({
              method: "GET", url, timeout: 20000,
              onload: r => { try { resolve(JSON.parse(r.responseText)); } catch (e) { reject(new Error("Bad data from " + url)); } },
              onerror: () => reject(new Error("Couldn't reach " + new URL(url).host)),
              ontimeout: () => reject(new Error(new URL(url).host + " timed out")),
            }));
          }
          if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) {
            return window.flutter_inappwebview.callHandler("PDA_httpGet", url).then(r => JSON.parse(r.responseText));
          }
          return fetch(url).then(r => r.json()).catch(() => { throw new Error("Couldn't reach " + new URL(url).host + " from this browser. In Tampermonkey, allow the connection when asked."); });
        }
        const timed = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), ms))]);
        async function api(path) {
          const key = getKey(); if (!key) throw Object.assign(new Error("NOKEY"), { code: -1 });
          const url = "https://api.torn.com/" + path + (path.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key) + "&comment=TravelPlanner";
          let d;
          d = await HUB.fetchTorn(url, "normal"); // shared API queue
          if (d && d.error) {
            throw Object.assign(new Error("Torn API error " + d.error.code + ": " + d.error.error), { code: d.error.code });
          }
          return d;
        }

        // ---------- Data ----------
        let yata = LS.get("ttp_yata", null);        // { fetched, stocks: { mex: { update, stocks: [{id,name,quantity,cost}] } }, next: { "mex:260": epochSec }, src, ok }
        let model = LS.get("ttp_model", null);      // { ts, items: { "mex:260": [intervalSec, lastRestockSec, sellPerMin, lowConfidence] } }
        let items = LS.get("ttp_items", null);      // { ts, v, map: { id: [name, type, marketValue, shopSellPrice] } }
        let me = null;                              // { cash, perks, travel, status }
        let meLast = LS.get("ttp_me", null);        // last known perks, so timing alerts work before a refresh
        // Item Market prices looked up: id -> { ts, price (average of the five cheapest), low, n, book }. Used for 2 hours, also
        // after the page reloads (then without the book).
        const LIVE_KEEP = 2 * 36e5, live = {};
        Object.entries(LS.get("ttp_live", null) || {}).forEach(([id, l]) => { if (l && l.price > 0 && Date.now() - l.ts < LIVE_KEEP) live[id] = l; });
        const liveP = id => live[id] && Date.now() - live[id].ts < LIVE_KEEP ? live[id].price : 0;
        const saveLive = () => { const o = {}; Object.keys(live).forEach(id => { if (liveP(id)) o[id] = { ts: live[id].ts, price: live[id].price, low: live[id].low, n: live[id].n }; }); LS.set("ttp_live", o); };
        // Sell through my bazaar: the cheapest listing in other players' bazaars seen in the last hour (weav3r.dev, asked with the
        // item ID only): id -> { ts, wv } (wv 0 = none), used for 2 hours like the live prices.
        const bzx = {}, bzTry = {};
        Object.entries(LS.get("ttp_bz", null) || {}).forEach(([id, b]) => { if (b && Date.now() - b.ts < LIVE_KEEP) bzx[id] = b; });
        const saveBz = () => { const o = {}; Object.keys(bzx).forEach(id => { if (bzOk(id)) o[id] = bzx[id]; }); LS.set("ttp_bz", o); };
        const bzOk = id => !!(bzx[id] && Date.now() - bzx[id].ts < LIVE_KEEP);
        let bzErr = false, cutAt = 0, cutV = 1;
        const bzCut = () => { // the Bazaar tool's Undercut by (default $1)
          if (Date.now() - cutAt > 30e3) { cutAt = Date.now(); const c = (LS.get("tah_baz", null) || {}).cut, n = Number(c); cutV = c === "" || c == null || !isFinite(n) || n < 0 ? 1 : Math.round(n); }
          return cutV;
        };
        // What an import sells for in your bazaar: like the Bazaar tool's Fill, the lowest listing (other bazaars or the Item Market)
        // minus your undercut, once weav3r has been asked; until then your own listed price (Bazaar tool); else 0.
        const bzP = id => {
          if (bzOk(id)) {
            const im = live[id] && Date.now() - live[id].ts < LIVE_KEEP ? Number(live[id].low) || 0 : 0, low = Math.min(bzx[id].wv || Infinity, im || Infinity);
            if (isFinite(low)) return Math.max(1, low - bzCut());
          }
          return HUB.share.baz && HUB.share.baz.price ? Number(HUB.share.baz.price[id]) || 0 : 0;
        };
        // One weav3r call at a time, at least 0.7 s apart, counting the Bazaar tool's too: weav3r.dev is shared by every player.
        const wvSlot = () => { const sh = HUB.share, at = Math.max(Date.now(), sh.wvNext || 0); sh.wvNext = at + 700; return new Promise(r => setTimeout(r, at - Date.now())); };
        async function lookBz(id) { // true = answered
          bzTry[id] = Date.now();
          await wvSlot();
          try {
            const w = await timed(HUB.crossGet("https://weav3r.dev/api/marketplace/" + id), 8000), fresh = Date.now() / 1000 - 3600, mine = (me && me.id) || (meLast && meLast.id) || 0;
            const ps = (w && Array.isArray(w.listings) ? w.listings : [])
              .filter(l => { const t = l.last_checked ? secs(l.last_checked) : 0; return Number(l.price) > 0 && !(mine && Number(l.player_id != null ? l.player_id : l.user_id) === mine) && (!t || t > fresh); })
              .map(l => Number(l.price));
            bzx[id] = { ts: Date.now(), wv: ps.length ? Math.min(...ps) : 0 }; bzErr = false; return true;
          } catch (e) { bzErr = true; return false; }
        }
        // Stops at the first call weav3r doesn't answer (the rest wait their 15 minutes too).
        async function lookBzAll(ids) { for (const id of ids) if (!(await lookBz(id))) { ids.forEach(x => { bzTry[x] = Date.now(); }); break; } saveBz(); }
        let loading = false, errMsg = "", checkedAt = 0; // checkedAt: when you last tapped Refresh

        // Abroad stock comes from two public feeds with the same layout, YATA and Prombot. Per country the newer
        // reading wins. Prombot also carries a next-restock time per item.
        const STOCK_URLS = { yata: "https://yata.yt/api/v1/travel/export/", prom: "https://api.prombot.co.uk/api/travel" };
        // A time in any common form (epoch seconds, epoch ms, date text) → epoch seconds, or 0.
        const secs = v => { let n = typeof v === "string" && !/^\d+(\.\d+)?$/.test(v.trim()) ? Date.parse(v) / 1000 : Number(v); if (n > 1e11) n /= 1000; return isFinite(n) && n > 0 ? n : 0; };
        function mergeStock(got) {
          const now = Date.now() / 1000, stocks = {}, next = {}, src = {};
          Object.keys(COUNTRIES).forEach(code => {
            let best = null; const all = [];
            Object.keys(got).forEach(k => {
              const c = got[k] && got[k].stocks && got[k].stocks[code];
              if (!c || !Array.isArray(c.stocks)) return;
              const update = secs(c.update);
              if (!update || update > now + 600) return; // no time, or a time that can't be right
              const list = c.stocks.map(it => ({ id: Number(it.id), name: it.name, quantity: Math.max(0, Number(it.quantity) || 0), cost: Number(it.cost) || 0 })).filter(it => it.id > 0 && it.cost > 0);
              if (!list.length) return;
              c.stocks.forEach(it => { const t = it.nextRestock == null ? 0 : secs(it.nextRestock); if (t > now && t < now + 48 * 3600) next[code + ":" + Number(it.id)] = Math.round(t); });
              all.push({ update, stocks: list });
              if (!best || update > best.update) best = { update, stocks: list, k };
            });
            // One feed can leave an item out (often when it's sold out): fill those in from the other feed.
            if (best) all.forEach(o => { if (o.stocks !== best.stocks && o.update > now - 24 * 3600) o.stocks.forEach(it => { if (!best.stocks.some(b => b.id === it.id)) best.stocks.push(it); }); });
            if (best) { stocks[code] = { update: best.update, stocks: best.stocks }; src[code] = best.k; }
          });
          return { stocks, next, src };
        }
        async function loadYata(force) {
          if (!force && yata && Date.now() - yata.fetched < 120e3) return;
          // Prombot not answering (down since Dec 23): leave it out for half an hour instead of waiting 8 seconds on every load.
          const pf = Number(LS.get("ttp_promfail", 0)) || 0, skip = !force && Date.now() - pf < 30 * 60e3;
          const want = cfg.outside && !skip ? ["yata", "prom"] : ["yata"], got = {}, ok = cfg.outside && skip ? { prom: false } : {};
          await Promise.all(want.map(k => timed(crossGet(STOCK_URLS[k]), k === "yata" ? 15000 : 8000).then(d => { got[k] = d && d.stocks ? d : null; }).catch(() => { got[k] = null; })));
          want.forEach(k => { ok[k] = !!got[k]; });
          if (want.length > 1) LS.set("ttp_promfail", got.prom ? 0 : Date.now());
          const m = mergeStock(got);
          if (!Object.keys(m.stocks).length) throw new Error(want.length > 1 ? "No stock data from YATA or Prombot." : "YATA sent no stock data.");
          // Keep restock times from an earlier download that are still ahead, in case Prombot missed this round.
          const nowS = Date.now() / 1000, keep = {};
          if (cfg.outside && yata && yata.next) Object.entries(yata.next).forEach(([k, t]) => { if (t > nowS) keep[k] = t; });
          // A country missing from this round keeps its last reading.
          const stocks = Object.assign({}, yata && yata.stocks, m.stocks);
          yata = { fetched: Date.now(), stocks, next: Object.assign(keep, m.next), src: m.src, ok };
          LS.set("ttp_yata", yata);
          recordStock(yata);
          notePrombot(m.next);
          try { departTick(); } catch (e) {}
        }
        // Community restock model: per item, a restock interval and the last restock seen, plus an average sell
        // rate. Entries the model itself marks as low reliability are left out.
        const MODEL_URL = "https://raw.githubusercontent.com/russianrob/torn-foreign-restock/main/restock-model.json";
        let modelTry = 0;
        async function loadModel(force) {
          if (!cfg.outside) return;
          if (model && Date.now() - model.ts < (force ? 5 : 15) * 60e3) return;
          if (!force && Date.now() - modelTry < 5 * 60e3) return;
          modelTry = Date.now();
          const d = await timed(crossGet(MODEL_URL), 15000);
          const out = {};
          Object.entries((d && d.items) || {}).forEach(([code, list]) => {
            if (!COUNTRIES[code] || !list || typeof list !== "object") return;
            Object.entries(list).forEach(([id, e]) => {
              if (!e || !(Number(id) > 0)) return;
              const iv = Number(e.interval), last = secs(e.last), rate = Number(e.sellRate);
              const okIv = iv >= 300 && iv <= 48 * 3600 && last > 0 && (e.rel || "low") !== "low";
              const okRate = !!e.sellReady && rate > 0 && rate < 1e5;
              if (okIv || okRate) out[code + ":" + Number(id)] = [okIv ? Math.round(iv) : 0, okIv ? Math.round(last) : 0, okRate ? +rate.toFixed(3) : 0, okRate && e.srel === "low" ? 1 : 0];
            });
          });
          if (!Object.keys(out).length) throw new Error("The restock model had no usable items.");
          model = { ts: Date.now(), items: out };
          LS.set("ttp_model", model);
          try { departTick(); } catch (e) {}
        }
        // What the outside sources say about one item: minutes until its next restock, and how fast it sells.
        // If Prombot and the model both give a restock time, the earlier one is used.
        function outside(code, id) {
          if (!cfg.outside) return null;
          const k = code + ":" + id, now = Date.now() / 1000;
          let next = null, src = "", interval = null, rate = null, rateLow = false;
          const pn = yata && yata.next && yata.next[k];
          if (pn > now) { next = (pn - now) / 60; src = "Prombot"; }
          const m = model && Date.now() - model.ts < 24 * 36e5 && model.items && model.items[k];
          if (m) {
            if (m[0]) {
              const since = now - m[1]; let left = since < 0 ? -since : m[0] - (since % m[0]);
              if (left <= 0) left = m[0];
              interval = m[0] / 60;
              if (left < 48 * 3600 && (next == null || left / 60 < next)) { next = left / 60; src = "community model"; }
            }
            if (m[2] > 0) { rate = m[2]; rateLow = !!m[3]; }
          }
          return next == null && rate == null ? null : { next, src, interval, rate, rateLow };
        }
        async function loadItems(force) {
          if (!force && items && items.v === 4 && Date.now() - items.ts < 6 * 36e5) return;
          const map = {}, P = {};
          try {
            const d = await api("v2/torn/items");
            const arr = Array.isArray(d.items) ? d.items : Object.entries(d.items || {}).map(([id, v]) => Object.assign({ id: +id }, v));
            arr.forEach(i => { map[i.id] = [i.name, HUB.itemType ? HUB.itemType(i) : i.type, (i.value && i.value.market_price) || i.market_value || 0, (i.value && i.value.sell_price) || i.sell_price || 0]; const b = bmOf(i); if (b) P[i.id] = b; });
          } catch (e) {
            if (e.code === -1 || e.code === 2) throw e;
            const d = await api("torn/?selections=items");
            Object.entries(d.items || {}).forEach(([id, v]) => { map[id] = [v.name, v.type, v.market_value || 0, v.sell_price || 0]; });
          }
          items = { ts: Date.now(), v: 4, map };
          LS.set("ttp_items", items);
          bmk = { ts: Date.now(), p: P, ids: Object.keys(P).map(Number) }; LS.set("ttp_bm", bmk);
        }
        // #161 Black Market prices from Torn (torn → items: Black Market buy and sell prices, added Dec 15 2026; null before).
        // Its format wasn't published yet, so bmOf accepts the likely shapes: [buy, sell, country] or null. The items that
        // have one are re-read by ID every 10 minutes while the planner runs, and that price replaces the community feed's
        // for 30 minutes (only for the country Torn names, and only within half to double the feed's, against misreads).
        let bmk = LS.get("ttp_bm", null); // { ts, p: { id: [buy, sell, country] }, ids, err }
        function bmOf(i) {
          const v = (i && i.value) || {}, out = [], num = x => { const n = Number(x); return n > 0 ? n : 0; };
          const look = (o, hint, depth) => {
            if (!o || typeof o !== "object" || depth > 4 || out.length) return;
            if (Array.isArray(o)) { o.forEach(x => look(x, hint, depth + 1)); return; }
            const vd = o.vendor && typeof o.vendor === "object" ? o.vendor : null;
            const nm = [o.name, o.shop, o.title, typeof o.vendor === "string" ? o.vendor : vd && vd.name, hint].filter(x => typeof x === "string").join(" ");
            const buy = num(o.buy_price != null ? o.buy_price : o.buy), sell = num(o.sell_price != null ? o.sell_price : o.sell);
            if (/black\s*market/i.test(nm) && (buy || sell)) { out.push([buy, sell, String(o.country || (vd && vd.country) || "")]); return; }
            Object.entries(o).forEach(([k, x]) => { if (x && typeof x === "object" && k !== "vendor") look(x, /black/i.test(k) ? "Black Market" : "", depth + 1); });
          };
          look(i && i.shops, "", 0); look(v.shops, "", 0);
          // { black_market: { buy_price, sell_price } } style, under the item or its value (not the item's own city sell price)
          [i || {}, v].forEach(o => Object.entries(o).forEach(([k, x]) => { if (/black/i.test(k) && x && typeof x === "object") look(x, "Black Market", 1); }));
          // or the item's own vendor: value.vendor = { name: "Black Market", country } with value.buy_price
          const vd = v.vendor;
          if (!out.length && vd && /black\s*market/i.test(String(typeof vd === "object" ? vd.name : vd)) && num(v.buy_price)) out.push([num(v.buy_price), 0, String((typeof vd === "object" && vd.country) || "")]);
          return out[0] || null;
        }
        async function loadBM(force) {
          if (!bmk || !bmk.ids || !bmk.ids.length || (!force && (Date.now() - bmk.ts < 10 * 60e3 || Date.now() - (bmk.tried || 0) < 5 * 60e3))) return;
          const ids = bmk.ids.slice(0, 100).join(","); let d = null, err = "";
          for (const path of [`v2/torn/${ids}/items`, `v2/torn/items?ids=${ids}`]) {
            try { d = await api(path, "low"); break; } catch (e) { if (e.code === -1 || e.code === 2) throw e; err = e.message; }
          }
          const arr = !d ? [] : Array.isArray(d.items) ? d.items : Object.entries(d.items || {}).map(([id, v]) => Object.assign({ id: +id }, v));
          const P = {}; arr.forEach(i => { const b = bmOf(i); if (b) P[i.id] = b; });
          if (!Object.keys(P).length) { bmk.err = d ? "Torn's reply had no Black Market prices" : err || "couldn't re-read them"; bmk.tried = Date.now(); LS.set("ttp_bm", bmk); return; }
          bmk = { ts: Date.now(), p: Object.assign({}, bmk.p, P), ids: bmk.ids }; LS.set("ttp_bm", bmk);
        }
        // Torn's Black Market price for an item in a country, while fresh: [buy, sell, country] or null.
        function tornBM(id, code) {
          const b = bmk && bmk.p && bmk.p[id]; if (!b || !(Date.now() - bmk.ts < 30 * 60e3)) return null;
          const c = b[2] ? DEST_CODE[String(b[2]).toLowerCase()] : ""; return c && c !== code ? null : b;
        }
        async function loadMe() {
          let d;
          try { d = await api("user/?selections=profile,perks,money,travel"); }
          catch (e) { if (e.code === 16 || e.code === 4) d = await api("user/?selections=profile,travel"); else throw e; }
          me = { id: Number(d.player_id) || null, cash: d.money_onhand, travel: d.travel || null, status: d.status || null, perks: parsePerks(d), fetched: Date.now() };
          try { const w0 = where(); if (w0.code) LS.set("ttp_lastabroad", { code: w0.code, t: Date.now() / 1000 }); recordFlight(me.travel); } catch (e) {} // #63
          LS.set("ttp_where", Object.assign({ t: Date.now() }, where())); // lets the shop helper skip API calls when you're home
          meLast = { perks: me.perks, id: me.id, t: Date.now() }; LS.set("ttp_me", meLast);
        }

        // Has the Sports Administration course been completed (it unlocks the Nikeh shop)? Two small lookups,
        // cached: the course's id from Torn's course list, then your completed courses.
        let edu = LS.get("ttp_edu", null); // { t, nikeh }
        async function loadEdu(force) {
          if (!force && edu && Date.now() - edu.t < 6 * 36e5) return;
          let id = Number(LS.get("ttp_course_sa", 0)) || 0;
          if (!id) {
            const d = await api("torn/?selections=education"), e = (d && d.education) || {};
            const k = Object.keys(e).find(x => /sports administration/i.test(String((e[x] && e[x].name) || "")));
            if (!k) throw new Error("Sports Administration course not found");
            id = Number(k); LS.set("ttp_course_sa", id);
          }
          const u = await api("user/?selections=education");
          if (!Array.isArray(u.education_completed)) throw new Error("no education list");
          edu = { t: Date.now(), nikeh: u.education_completed.map(Number).includes(id) };
          LS.set("ttp_edu", edu);
        }

        // Capacity, travel method and book from perk text (the API has no capacity field).
        function parsePerks(d) {
          const lists = ["job_perks", "property_perks", "stock_perks", "merit_perks", "education_perks", "enhancer_perks", "company_perks", "faction_perks", "book_perks"];
          const has = lists.some(l => Array.isArray(d[l]));
          if (!has) return null;
          const all = l => (d[l] || []).map(String);
          let method = "standard";
          if (all("stock_perks").some(p => /private jet/i.test(p))) method = "private";
          else if (all("property_perks").some(p => /airstrip/i.test(p))) method = "airstrip";
          let bonus = 0, flower = 0, plushie = 0; const lines = [];
          lists.forEach(l => all(l).forEach(p => {
            const m = p.match(/\+\s*(\d+)\s*(?:extra\s+)?(travel item|item capacity|flowers?|plushies?)/i);
            if (!m) return;
            const n = +m[1];
            if (/flower/i.test(p)) { flower += n; lines.push(p.trim()); }
            else if (/plushie/i.test(p)) { plushie += n; lines.push(p.trim()); }
            else if (/travel|capacity/i.test(p)) { bonus += n; lines.push(p.trim()); }
          }));
          const book = all("book_perks").some(p => /travel time|flight time|travel.*faster/i.test(p));
          return { method, bonus, flower, plushie, book, lines };
        }

        // #106 Always-on stock log: a GitHub job of yours reads the public stock feeds every 10 minutes and saves
        // the history; this fills the gaps in your own log from when Torn wasn't open. history.json (10 days) the
        // first time, then recent.json (36 h). Only public shop stock: no key or personal data involved.
        let rlog = LS.get("ttp_rlog", null); // { repo, got (ms), ts (s, the job's last run), full, err }
        const logRepo = () => String(cfg.logRepo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$|\/+$/g, "");
        async function loadRemoteLog(force) {
          const repo = logRepo();
          if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
          const fresh = rlog && rlog.repo === repo;
          if (fresh && !rlog.err && Date.now() - rlog.got < (force ? 2 : 15) * 60e3) return;
          // The small file covers 36 hours: after a longer break the full one is needed, or the time between stays a hole.
          const file = fresh && rlog.full === 2 && Date.now() / 1000 - (rlog.ts || 0) < 30 * 3600 ? "recent.json" : "history.json"; // 2: read since the Dec 24 repair of the log
          let d;
          try { d = await timed(crossGet(`https://raw.githubusercontent.com/${repo}/main/${file}?t=${Math.floor(Date.now() / 60e3)}`), 20000); }
          catch (e) { rlog = Object.assign({}, fresh ? rlog : { repo }, { got: Date.now(), err: "not reached" }); LS.set("ttp_rlog", rlog); return; }
          if (!d || !d.s) { rlog = Object.assign({}, fresh ? rlog : { repo }, { got: Date.now(), err: "no data yet" }); LS.set("ttp_rlog", rlog); return; }
          const saved = LS.get(HIST_KEY, null); if (saved && saved.v === 1 && saved.base === hist.base) hist = saved;
          const lo = minNow() - KEEP_MIN;
          Object.entries(d.s).forEach(([k, ra]) => {
            const [code] = k.split(":"); if (!COUNTRIES[code] || !Array.isArray(ra)) return;
            const pts = [], a = hist.s[k] || [];
            for (let i = 0; i < a.length; i += 2) pts.push([a[i], a[i + 1]]);
            for (let i = 0; i + 1 < ra.length; i += 2) { const t = ra[i] - hist.base; if (t >= lo) pts.push([t, Number(ra[i + 1]) || 0]); }
            pts.sort((x, y) => x[0] - y[0]);
            const out = []; pts.forEach(p => { const n = out.length; if (n && p[0] - out[n - 2] < 2) return; out.push(p[0], p[1]); });
            if (out.length) hist.s[k] = out;
          });
          Object.entries(d.up || {}).forEach(([code, t]) => { const r = t - hist.base; if (COUNTRIES[code] && (hist.up[code] == null || r > hist.up[code])) hist.up[code] = r; });
          pruneHist(KEEP_MIN); trendCache.clear(); saveHist();
          rlog = { repo, got: Date.now(), ts: Number(d.ts) || 0, full: 2, err: "" };
          LS.set("ttp_rlog", rlog);
        }
        // #176 The logs on GitHub check themselves (health.json, read at most every 3 hours). What's wrong shows in one banner on
        // any Torn page; closed, it stays closed until something new goes wrong.
        let health = LS.get("ttp_health", null); // { repo, got, ts, issues: [{ id, since, txt }] }
        const HEALTH_TIP = { stopped: "Check that the job on cron-job.org still runs and its GitHub token hasn't expired.", feed: "Nothing for you to do.", log: "Restock times may be off until it's fixed." };
        async function healthTick() {
          const repo = logRepo(); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return HUB.banner("loghealth", null);
          if (!(health && health.repo === repo && Date.now() - health.got < 3 * 36e5)) {
            let d = null; try { d = await timed(crossGet(`https://raw.githubusercontent.com/${repo}/main/health.json?t=${Math.floor(Date.now() / 6e5)}`), 15000); } catch (e) {}
            if (!d || d.v !== 1 || !Array.isArray(d.issues)) return; // offline, or a log without the check
            const issues = d.issues.map(x => ({ id: String(x.id), since: Number(x.since) || 0, txt: String(x.txt).slice(0, 200) })), old = Date.now() / 1000 - d.ts;
            if (old > 3 * 3600) issues.unshift({ id: "stopped", since: d.ts, txt: `Stock and war logs: nothing saved for ${dur(old / 60)}` });
            health = { repo, got: Date.now(), ts: d.ts, issues }; LS.set("ttp_health", health);
          }
          const shut = LS.get("ttp_health_shut", {}) || {}, L = health.issues.filter(x => shut[x.id] !== x.since);
          if (!L.length) return HUB.banner("loghealth", null);
          const tip = HEALTH_TIP[L[0].id] || (/^feed/.test(L[0].id) ? HEALTH_TIP.feed : /^war/.test(L[0].id) ? "" : HEALTH_TIP.log);
          HUB.banner("loghealth", `<span class="t">📉 ${L.slice(0, 3).map(x => esc(x.txt)).join(".<br>")}.${tip ? `<small>${tip}</small>` : ""}</span>`,
            { onDismiss: () => { const m = {}; health.issues.forEach(x => { m[x.id] = x.since; }); LS.set("ttp_health_shut", m); } });
        }
        async function refresh(force) {
          if (loading) return;
          if (!getKey()) { render(); return; }
          loading = true; errMsg = ""; render();
          const errs = [];
          await Promise.all([
            loadYata(force).catch(e => errs.push("Abroad stock: " + e.message)),
            loadModel(force).catch(() => {}), // optional; Settings shows whether it loaded
            loadRemoteLog(force).catch(() => {}),
            loadItems(force).then(() => loadBM(false).catch(() => {})).catch(e => errs.push(e.message)),
            loadMe().catch(e => errs.push(e.message)),
            loadEdu(force).catch(() => {}), // optional: only used to mark the Nikeh shop as locked
          ]);
          errMsg = errs.filter(m => !/NOKEY/.test(m)).join(" · ");
          loading = false;
          if (force) { checkedAt = Date.now(); setTimeout(render, 8000); } // says what Refresh found, for a few seconds
          render();
          if (cfg.tab === "plan") planPrices().then(autoCheckExports, () => {}); else autoCheckExports();
          loadArchive(force).then(ok => { if (ok) render(); }).catch(() => {}); // #70
        }

        // Look up the Item Market price for these items (one API call each): the average of the five cheapest
        // listings, which is steadier than the single lowest one. `liveRun` drives the button label.
        let liveRun = null; // { code, done, total }
        async function lookLive(id) {
          const d = await api("v2/market/" + id + "/itemmarket?limit=20");
          const bk = ((d.itemmarket && d.itemmarket.listings) || d.listings || []).map(l => [Number(l.price), Math.max(1, Number(l.amount) || 1)]).filter(l => l[0] > 0).sort((a, b) => a[0] - b[0]);
          const ls = bk.map(l => l[0]);
          // price = average of the five cheapest listings; book = every listing seen (price, how many), cheapest first
          if (ls.length) { const top = ls.slice(0, 5); live[id] = { ts: Date.now(), price: Math.round(top.reduce((a, b) => a + b, 0) / top.length), low: ls[0], n: top.length, book: bk }; }
        }
        // #174 The Plan at live prices: looks up what it buys and what the best other trips buy, then plans again, and checks what's
        // new in it. Up to 10 calls a round, 3 rounds; each item again after 15 minutes at the earliest.
        const PLAN_MIN = 15; let ppRun = false; const ppTry = {};
        const needIM = id => !(Date.now() - Math.max(ppTry[id] || 0, (live[id] || {}).ts || 0) < PLAN_MIN * 60e3);
        const needBz = id => !!cfg.sellBaz && !(Date.now() - Math.max(bzTry[id] || 0, (bzx[id] || {}).ts || 0) < PLAN_MIN * 60e3);
        function planWants() {
          const s = setup(), ids = [], add = l => ((l && l.picks) || []).forEach(x => ids.push(x.it.id));
          const P = plan(s).steps; P.forEach(x => add(x.l)); (cfg.bring || []).forEach(b => ids.push(b.id)); trips(s).slice(0, 5).forEach(add);
          // Also what would beat the plan's weakest trip if it sold for 10% more than Torn's average: the average trails the live
          // price, so something can look like a loss and isn't (Xanax on Dec 24: average $854k, listed at $905k).
          const floor = P.length ? Math.min(...P.map(x => x.l.net / Math.max(1, x.l.mins))) : 0, pot = [];
          enabledCountries().forEach(c => { const mins = tripMin(c, s); shop(c).forEach(it => {
            if (!usable(it) || (liveP(it.id) && (!cfg.sellBaz || bzOk(it.id)))) return;
            const v = (it.sell * 1.1 - it.cost) * Math.min(s.general, Math.floor((s.cash || 0) / it.cost)) / mins; if (v > floor && v > 0) pot.push([v, it.id]); }); });
          pot.sort((a, b) => b[0] - a[0]).slice(0, 8).forEach(x => ids.push(x[1]));
          return [...new Set(ids)].filter(id => (needIM(id) || needBz(id)) && !viaShop(id) && items.map[id] && items.map[id][2] > 0).slice(0, 10);
        }
        async function planPrices() {
          if (ppRun || liveRun || cfg.tab !== "plan" || !root || !yata || !items || !me) return;
          try {
            for (let k = 0; k < 3; k++) {
              const ids = planWants(); if (!ids.length) break;
              if (!ppRun) { ppRun = true; render(); }
              const im = ids.filter(needIM), bz = ids.filter(needBz); // bz: what it sells for in bazaars (Sell through my bazaar)
              im.forEach(id => { ppTry[id] = Date.now(); });
              const rs = await Promise.all(im.map(id => lookLive(id).then(() => 0, e => e.code)));
              if (im.length) { saveLive(); render(); }
              if (bz.length) { await lookBzAll(bz); render(); }
              if (rs.some(c => c === 2 || c === 5)) break;
            }
          } catch (e) { /* the plan keeps Torn's market values */ }
          if (ppRun) { ppRun = false; render(); }
        }
        async function checkLive(ids, code) {
          if (liveRun) return;
          ids = ids.slice(0, 40);
          liveRun = { code, done: 0, total: ids.length }; render();
          let wv = !!cfg.sellBaz && code !== "auto"; // Sell through my bazaar: weav3r too, until it fails to answer
          for (const id of ids) {
            try {
              if (!(live[id] && Date.now() - live[id].ts < 60e3)) {
                await lookLive(id);
              }
            } catch (e) { if (e.code === 5 || e.code === 2) break; }
            if (wv && !(bzx[id] && Date.now() - bzx[id].ts < 60e3)) wv = await lookBz(id);
            liveRun.done++; render();
          }
          liveRun = null; saveLive(); saveBz(); render();
        }
        // Exports are only trusted once the real listings have been looked at. After a refresh, quietly check the
        // few exports that look profitable on paper (at most 10 lookups, and not again for 15 minutes).
        function autoCheckExports() {
          if (cfg.exports === false || liveRun || !yata || !items || !me) return;
          try {
            const rows = exportRows(setup()).filter(r => r.each > 0 && !r.short).sort((a, b) => b.profit - a.profit);
            const ids = [...new Set(rows.filter(r => !r.est).concat(rows.filter(r => r.est)).map(r => r.it.id))].slice(0, 10); // counted ones first
            if (ids.length) return checkLive(ids, "auto");
          } catch (e) { /* optional */ }
        }

        // ---------- Stock trends ----------
        // Every YATA reading is logged on this device so the planner can learn, per item, how fast it
        // sells, how long it stays empty before a restock, and how often it's in stock. Readings come from the
        // planner while it's open and, with "Learn stock trends" on, from one YATA check every 10 minutes while
        // a Torn page is open. Stored compactly: { base minute, last update per country, "code:id": [t, qty, …] }.
        // Kept for 10 days: the last 24 h in full, older readings thinned to the moments that matter for timing
        // (sold out, back in stock, restocks, and the reading just before each) plus one reading every 6 hours.
        const HIST_KEY = "ttp_hist", KEEP_MIN = 10 * 24 * 60, FULL_MIN = 24 * 60, LEARN_EVERY = 10 * 60e3;
        const newHist = () => ({ v: 1, base: Math.floor(Date.now() / 60000), up: {}, s: {} });
        let hist = LS.get(HIST_KEY, null);
        if (!hist || hist.v !== 1) hist = newHist();
        const trendCache = new Map();
        const minNow = () => Date.now() / 60000 - hist.base;
        // A restock, not a reading that wobbles up a little: a rise of 40% of the most this item has been stocked (cap, from the
        // log; at least 2, at most 25), or 25% of what was there. Weapons and armor restock 25 or fewer at a time.
        const rise = (a, b, cap) => b - a >= Math.max(cap > 0 ? Math.min(25, Math.max(2, cap * 0.4)) : 25, a * 0.25);
        const capOf = a => { let m = 0; for (let i = 1; i < a.length; i += 2) if (a[i] > m) m = a[i]; return m; };
        function pruneHist(keep, full) {
          const cut = minNow() - keep, fullCut = minNow() - (full == null ? FULL_MIN : full);
          Object.keys(hist.s).forEach(k => {
            const a = hist.s[k]; let i = 0;
            while (i + 2 < a.length && a[i + 2] < cut) i += 2;
            if (i) a.splice(0, i);
            if (!a.length || a[a.length - 2] < cut) { delete hist.s[k]; return; }
            // Thin readings older than the full-detail window.
            let n = 0; while (n < a.length && a[n] < fullCut) n += 2;
            if (n < 6) return;
            const cap = capOf(a);
            const ev = j => j >= 2 && j < n && ((a[j + 1] === 0) !== (a[j - 1] === 0) || rise(a[j - 1], a[j + 1], cap));
            const out = []; let lastT = -1e9;
            for (let j = 0; j < n; j += 2) {
              if (j === 0 || j === n - 2 || ev(j) || ev(j + 2) || a[j] - lastT >= 360) { out.push(a[j], a[j + 1]); lastT = a[j]; }
            }
            if (out.length < n) a.splice(0, n, ...out);
          });
        }
        function saveHist() {
          try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); }
          catch (e) { // storage full: fall back to 3 days, then 12 hours
            pruneHist(3 * 24 * 60, 12 * 60);
            try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); }
            catch (e2) { pruneHist(12 * 60, 12 * 60); try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); } catch (e3) {} }
          }
        }
        function recordStock(y) {
          if (!y || !y.stocks) return;
          const saved = LS.get(HIST_KEY, null); // another tab may have logged since we loaded
          if (saved && saved.v === 1 && saved.base === hist.base) hist = saved;
          let changed = false;
          Object.entries(y.stocks).forEach(([code, c]) => {
            if (!COUNTRIES[code] || !c || !c.update) return;
            const t = Math.round(c.update / 60 - hist.base);
            if (hist.up[code] != null && t <= hist.up[code]) return;
            hist.up[code] = t; changed = true;
            (c.stocks || []).forEach(it => {
              const k = code + ":" + it.id, q = Math.max(0, Math.round(Number(it.quantity) || 0));
              const a = hist.s[k] || (hist.s[k] = []), n = a.length;
              if (!n) { a.push(t, q); return; }
              const lt = a[n - 2], lq = a[n - 1], pq = n >= 4 ? a[n - 3] : null, cap = Math.max(q, capOf(a));
              const lastSig = pq == null || (lq === 0) !== (pq === 0) || rise(pq, lq, cap); // sold out / back / restock
              if (n >= 4 && lq === q && pq === q && t - a[n - 4] < 30) a[n - 2] = t;     // extend a flat run
              else if (t - lt < 10 && !lastSig && t - a[n - 4] <= 12 && (q === 0) === (lq === 0) && !rise(lq, q, cap)) { a[n - 2] = t; a[n - 1] = q; } // too soon: replace (never moving it over 12 min from the point before)
              else a.push(t, q);
            });
          });
          if (!changed) return;
          pruneHist(KEEP_MIN);
          trendCache.clear();
          saveHist();
        }
        const median = arr => arr.length ? arr.slice().sort((x, y) => x - y)[Math.floor(arr.length / 2)] : null;
        // Two sold-out readings close enough to be one sold-out spell: within 90 min, or up to 7 h apart where the log is thinned.
        const sameSpell = (t0, t1) => t1 - t0 <= 90 || (t1 - t0 <= 420 && t0 < minNow() - FULL_MIN + 30);

        // What the log says about one item: share of time in stock, sell rate, usual wait before a restock.
        function trend(code, id) {
          const k = code + ":" + id;
          if (trendCache.has(k)) return trendCache.get(k);
          const a = hist.s[k];
          let r = null;
          if (a && a.length >= 4) {
            const P = []; for (let i = 0; i < a.length; i += 2) P.push([a[i], a[i + 1]]);
            const now = minNow(), last = P[P.length - 1], cap = capOf(a);
            let inT = 0, tot = 0; // share of time in stock, from the full-detail window only
            P.forEach(([t, q], i) => { if (t < now - FULL_MIN) return; const d = Math.min(90, (i + 1 < P.length ? P[i + 1][0] : now) - t); if (d > 0) { tot += d; if (q > 0) inT += d; } });
            // Completed cycles: restock → sold out (sell rate, how long a restock lasts), sold out → restock (wait).
            const rates = [], waits = [], peaks = [], lasts = [], lastsT = [], ups = [], upGap = [];
            let peak = null, zeroAt = null;
            for (let i = 1; i < P.length; i++) {
              const [t0, q0] = P[i - 1], [t1, q1] = P[i];
              if (rise(q0, q1, cap)) {
                if (q0 === 0 && t1 - t0 <= 20) upGap.push(t1 - t0), ups.push(t0 + (t1 - t0) / 2); // #164 when it restocked, to the nearest few minutes
                if (q0 === 0 && zeroAt != null && t1 - t0 <= 90) waits.push(Math.max(0, t0 + (t1 - t0) / 2 - zeroAt)); // restocks come at any minute (checked on 3,710 of them, Dec 24), not on quarter hours
                if (t1 - t0 <= 90) { peak = [t0 + (t1 - t0) / 2, q1]; peaks.push(q1); } else peak = null; // long gap: restock time unknown
                zeroAt = null;
              } else if (q0 === 0 && q1 === 0) {
                if (!sameSpell(t0, t1)) zeroAt = null; // a gap while empty: a whole restock may have come and gone unseen
              } else if (q1 === 0 && q0 > 0) {
                zeroAt = t1 - t0 <= 90 ? t0 + (t1 - t0) / 2 : null;
                if (peak && zeroAt != null && zeroAt > peak[0]) { rates.push(peak[1] / (zeroAt - peak[0])); lasts.push(zeroAt - peak[0]); lastsT.push([peak[0], zeroAt - peak[0]]); }
                peak = null;
              }
            }
            // The current decline since the last restock, up to the first empty reading.
            let j = P.length - 1;
            while (j > 0 && !rise(P[j - 1][1], P[j][1], cap)) j--;
            let run = P.slice(j);
            const z = run.findIndex(p => p[1] === 0);
            if (z > 0) run = run.slice(0, z + 1);
            let rateNow = null;
            if (run.length >= 3) {
              const drop = run[0][1] - run[run.length - 1][1], dt = run[run.length - 1][0] - run[0][0];
              if (drop >= 5 && dt >= 15) rateNow = drop / dt;
            }
            let emptySince = null;
            if (last[1] === 0) { let i = P.length - 1; while (i > 0 && P[i - 1][1] === 0 && sameSpell(P[i - 1][0], P[i][0])) i--; emptySince = i > 0 && P[i - 1][1] === 0 ? null : i > 0 ? P[i - 1][0] + (P[i][0] - P[i - 1][0]) / 2 : P[i][0]; }
            const histRate = median(rates);
            r = { q: last[1], last: last[0], span: tot, inStock: tot > 0 ? inT / tot : null, rateNow, histRate, rate: rateNow || histRate, wait: median(waits), cycles: Math.max(rates.length, waits.length), emptySince,
              peak: median(peaks), sellMin: median(lasts), lastsT, cap, restocks: waits.length, waits: waits.slice(), waitLo: waits.length ? Math.min(...waits) : null, waitHi: waits.length ? Math.max(...waits) : null, ups,
              upGap: median(upGap), big: peaks.length >= 2 ? Math.max(...peaks.slice(-12)) : null, days: (last[0] - P[0][0]) / 1440 };
          }
          trendCache.set(k, r);
          return r;
        }

        // ---------- #70 #105 Longer memory: time-of-day patterns and restock windows ----------
        // Your log (10 days) and the stock log's archive (one summary per UTC day, kept for good by the GitHub job) give, per
        // item: minutes in stock in each hour of the day, every wait from selling out to the next restock, and how long each
        // restock lasted at what time of day. Archive days count only once they're older than your 10-day log, so nothing is
        // counted twice; the archive adds a day every day, so this sharpens over time.
        const HR = m => Math.floor(((((hist.base + m) % 1440) + 1440) % 1440) / 60); // UTC hour of a log minute
        // Minutes in stock / logged per day and hour, from your log's readings. Gaps over 90 min that change between in and out
        // of stock are unknown; long same-status runs are thinned readings and count.
        function histDays(k) {
          const ck = "d:" + k; if (trendCache.has(ck)) return trendCache.get(ck);
          const a = hist.s[k] || [], days = new Map();
          const add = (t0, t1, v) => {
            for (let t = t0; t < t1;) {
              const abs = hist.base + t, e = Math.min(t1, t + (60 - (((abs % 60) + 60) % 60) || 60)), day = Math.floor(abs / 1440), h = HR(t);
              let d = days.get(day); if (!d) days.set(day, d = { i: new Array(24).fill(0), c: new Array(24).fill(0) });
              d.c[h] += e - t; d.i[h] += (e - t) * v; t = e;
            }
          };
          for (let i = 0; i + 3 < a.length; i += 2) {
            const t0 = a[i], q0 = a[i + 1], t1 = a[i + 2], q1 = a[i + 3], d = t1 - t0;
            if (d <= 0 || d > 420 || (d > 90 && (q0 > 0) !== (q1 > 0))) continue;
            if ((q0 > 0) === (q1 > 0)) add(t0, t1, q0 > 0 ? 1 : 0); else { add(t0, t0 + d / 2, q0 > 0 ? 1 : 0); add(t0 + d / 2, t1, q1 > 0 ? 1 : 0); }
          }
          trendCache.set(ck, days); return days;
        }
        // The long run: in stock per hour over your whole log plus the archive. `daily` is set only when the hour of the day
        // really predicts this item: predicting each logged day from the others must beat the all-day share by 3%.
        function longRun(code, id) {
          const k = code + ":" + id, ck = "L:" + k; if (trendCache.has(ck)) return trendCache.get(ck);
          const days = histDays(k), ap = arch && arch.p && arch.p[k];
          const I = new Array(24).fill(0), C = new Array(24).fill(0), sum = x => x.reduce((t, v) => t + v, 0);
          days.forEach(d => { for (let h = 0; h < 24; h++) { I[h] += d.i[h]; C[h] += d.c[h]; } });
          if (ap && ap.n) for (let h = 0; h < 24; h++) { I[h] += ap.i[h]; C[h] += ap.n * 60; }
          let r = null;
          if (sum(C) >= 12 * 60) {
            const K = 1200, all = sum(I) / sum(C); // hours with little data lean on the all-day share
            const at = (Ii, Ci, base, h) => { let a = 0, c = 0; [[-2, .25], [-1, .5], [0, 1], [1, .5], [2, .25]].forEach(([o, w]) => { const x = (h + o + 24) % 24; a += w * Ii[x]; c += w * Ci[x]; }); return (a + K * base) / (c + K); };
            let eh = 0, ea = 0, nd = 0;
            if (days.size >= 5) days.forEach(d => {
              const Io = I.map((v, h) => v - d.i[h]), Co = C.map((v, h) => v - d.c[h]), so = sum(Co); if (so < 600) return;
              const ao = sum(Io) / so; nd++;
              for (let h = 0; h < 24; h++) if (d.c[h] > 0) { const y = d.i[h] / d.c[h]; eh += d.c[h] * (at(Io, Co, ao, h) - y) ** 2; ea += d.c[h] * (ao - y) ** 2; }
            });
            const daily = nd >= 5 && eh < ea * 0.97;
            r = { all, daily, at: h => daily ? at(I, C, all, h) : all, days: days.size + (ap ? ap.n : 0), I, C };
          }
          trendCache.set(ck, r); return r;
        }
        // Odds of being in stock at log minute A with nothing more specific to go on: half the last 24 h, half the long run
        // (by hour of day where that's proven). Tested on your log, this beat the last 24 h alone.
        function baseShare(code, id, A) {
          const tr = trend(code, id), L = longRun(code, id), s24 = tr && tr.span >= 6 * 60 ? tr.inStock : null, lr = L ? L.at(HR(A)) : null;
          const v = s24 != null && lr != null ? (s24 + lr) / 2 : s24 != null ? s24 : lr;
          return v == null ? null : Math.min(0.95, v);
        }
        // Every wait from selling out to the next restock: your log's, plus the archive's older ones.
        function waitSamples(code, id) {
          const tr = trend(code, id), ap = arch && arch.p && arch.p[code + ":" + id];
          return (tr && tr.waits ? tr.waits : []).concat(ap && ap.w ? ap.w : []);
        }
        // How long a restock landing at log minute R usually lasts: from restocks within 3 h of that time of day once there
        // are 4+ (overnight restocks last longer), otherwise the all-day figure.
        function lastsAt(code, it, R, cycleMin) {
          const tr = trend(code, it.id), ap = arch && arch.p && arch.p[code + ":" + it.id], tod = m => (((hist.base + m) % 1440) + 1440) % 1440, T = tod(R);
          const near = m => { const d = Math.abs(m - T); return Math.min(d, 1440 - d) <= 180; };
          const xs = ((tr && tr.lastsT) || []).filter(([t]) => near(tod(t))).map(x => x[1]).concat(((ap && ap.l) || []).filter(([m]) => near(m)).map(x => x[1]));
          return xs.length >= 4 ? { min: median(xs), src: "your log at that time of day" } : lasts(code, it, cycleMin);
        }
        // #105 How steady an item's restocks are, from the spread of its waits (middle half within 15 minutes or 30% of
        // the usual wait = steady; within 45 min or 60% = fairly steady; otherwise irregular).
        function regularity(code, id) {
          const w = waitSamples(code, id).slice().sort((p, q) => p - q), n = w.length; if (n < 3) return null;
          const mid = w[n >> 1] || 1, iqr = w[Math.floor(n * 0.75)] - w[Math.floor(n * 0.25)];
          return { label: iqr <= Math.max(15, 0.3 * mid) ? "steady" : iqr <= Math.max(45, 0.6 * mid) ? "fairly steady" : "irregular", n, mid, lo: w[Math.floor(n * 0.1)], hi: w[Math.min(n - 1, Math.floor(n * 0.9))] };
        }
        // #164 Hidden restock cycle. An item that sells out within minutes (Xanax in Japan) is only now and then caught in stock
        // between the log's checks, so its waits look random (2h, 4h, 13h…). When the gaps between the restocks the log did see
        // are whole multiples of one cycle, the next ones can be predicted from the last one seen. errK[k] = the usual error k
        // cycles ahead, measured on the log; K = the furthest ahead that stays within 15 minutes. Items whose waits are steady
        // already (Bearer Bonds) keep their usual prediction.
        const HC_ERR = 15;
        function hiddenCycle(code, id) {
          const ck = "hc:" + code + ":" + id; if (trendCache.has(ck)) return trendCache.get(ck);
          const tr = trend(code, id), U = tr && tr.ups ? tr.ups : [], rg = regularity(code, id); let r = null;
          if (U.length >= 8 && !(rg && rg.label === "steady")) {
            const gaps = []; for (let i = 1; i < U.length; i++) gaps.push(U[i] - U[i - 1]);
            const fit = P => { const tol = Math.max(8, P * 0.07), m = []; let all = 0, k1 = 0;
              gaps.forEach(g => { const k = Math.round(g / P); if (k < 1 || k > 4) return; all++; if (Math.abs(g - k * P) <= tol) { m.push([g, k]); if (k === 1) k1++; } });
              return m.length >= 6 && k1 >= 2 && m.length / all >= 0.7 ? m : null; };
            let m = null;
            for (let P = 360; P >= 60 && !m; P -= 0.5) m = fit(P); // the longest cycle that fits: shorter ones fit its multiples too
            if (m) {
              const P = m.reduce((t, [g, k]) => t + g * k, 0) / m.reduce((t, [, k]) => t + k * k, 0), errK = [0], one = [];
              for (let k = 1; k <= 8; k++) {
                const e = [];
                for (let i = 0; i < U.length; i++) for (let j = i + 1; j < U.length; j++) { const g = U[j] - U[i]; if (Math.round(g / P) === k) e.push(Math.abs(g - k * P)); }
                errK[k] = e.length >= 3 ? Math.max(errK[k - 1], median(e)) : errK[k - 1] * 1.5 + 3;
                if (k === 1) one.push(...e);
              }
              let K = 0; while (K < 8 && errK[K + 1] <= HC_ERR) K++;
              // Restocks the log's checks catch only now and then are gone long before the next check: life = about how many minutes they last.
              const seen = (U.length - 1) / Math.max(1, (U[U.length - 1] - U[0]) / P), life = seen < 0.8 && tr.upGap ? seen * tr.upGap : null;
              if (K >= 1) r = { P, last: U[U.length - 1], errK, K, n: U.length, one, life };
            }
          }
          trendCache.set(ck, r); return r;
        }
        // The most you could buy after a restock (Alan, Dec 25: Neumune Tablets come 3 at a time, and the Plan counted on 22).
        // The biggest of its last 12 restocks in the log (smaller readings are mostly players selling some back), or the most
        // seen in at least 3 days of log; never less than what's there now. No limit without a log.
        function restockSize(code, it) {
          const tr = trend(code, it.id); if (!tr) return Infinity;
          return Math.max((tr.big != null ? tr.big : tr.days >= 3 ? tr.cap : 0) || Infinity, it.qty || 0);
        }
        // A small restock that's gone within 2 minutes is a race with everyone else waiting there: { size, life } or null.
        // Alan, Dec 27: has never once seen Neumune Tablets in stock. So no trip, wait or take-off time counts on these.
        function raceFor(code, it) {
          const hc = hiddenCycle(code, it.id), size = hc && hc.life != null && hc.life < 2 ? restockSize(code, it) : null;
          return size != null && size < 100 ? { size, life: hc.life } : null;
        }
        const raceTxt = r => `only ${r.size} per restock, gone within about ${r.life <= 1.2 ? "a minute" : "2 minutes"}`;
        // The first predicted restock at or after `after` minutes from now: { min (from now), k (cycles after the last seen), err }.
        function cycNext(code, id, after) {
          const hc = hiddenCycle(code, id); if (!hc) return null;
          const now = minNow(), k = Math.max(1, Math.ceil((now + after - hc.last) / hc.P - 1e-9));
          return k <= hc.K ? { min: hc.last + k * hc.P - now, k, err: hc.errK[k], P: hc.P } : null;
        }
        // Land this many minutes before a hidden-cycle restock (it may come a little early), then wait for it.
        const cycEarly = err => Math.round(err + 3);
        // #105 Odds an item that sold out at log minute E is there when you land at A, over every wait your log has seen (not
        // just the usual one), so an irregular item gets honest middling odds instead of yes or no. If the restock has likely
        // sold out and come back again by then, the item's usual share for that time counts. lo-hi: when 80% of restocks came.
        function backOdds(code, it, E, A) {
          const ws = waitSamples(code, it.id); if (ws.length < 3) return null;
          const tr = trend(code, it.id), wMed = median(ws), share = baseShare(code, it.id, A), cycle = tr && tr.sellMin ? wMed + tr.sellMin : null;
          const ticks = ws.map(w => E + w).sort((a, b) => a - b);
          let sum = 0, by = 0;
          ticks.forEach(R => {
            if (R > A) return; by++;
            const L = lastsAt(code, it, R, cycle), gap = A - R;
            sum += L ? (gap <= L.min + wMed ? restockOdds(gap, L.min, L.src === "guess") : share != null ? share : 0.5) : gap < 30 ? 0.8 : share != null ? share : 0.5;
          });
          const q = f => ticks[Math.min(ticks.length - 1, Math.floor(f * ticks.length))];
          return { p: sum / ticks.length, by: by / ticks.length, lo: q(0.1), hi: q(0.9), n: ticks.length };
        }
        // #171 Straight from the log: after each time this item sold out, was it in stock (with `need` left) d minutes later?
        // Checked on 5 days of the log, this beats working it out from the usual wait and the usual selling time.
        // Of the last 8 restocks the log saw (4 or more), how many were gone within 6 minutes of being seen (with reads every
        // 5 minutes, by the next one): { k, n } when that's at least half of them, else null.
        function goneFast(code, id) {
          const a = hist.s[code + ":" + id] || [], ups = [];
          for (let i = 2; i + 3 < a.length; i += 2) if (a[i - 1] === 0 && a[i + 1] > 0 && sameSpell(a[i - 2], a[i])) ups.push(i);
          const last = ups.slice(-8); if (last.length < 4) return null;
          const k = last.filter(i => { let j = i + 2; while (j + 1 < a.length && a[j + 1] > 0 && a[j] - a[i] <= 6) j += 2; return j + 1 < a.length && a[j + 1] === 0 && a[j] - a[i] <= 6; }).length;
          return k * 2 >= last.length ? { k, n: last.length } : null;
        }
        function outSpells(code, id) {
          const k = code + ":" + id, ck = "sp:" + k; if (trendCache.has(ck)) return trendCache.get(ck);
          const a = hist.s[k] || [], n = a.length, Z = [];
          const okGap = i => sameSpell(a[i], a[i + 2]) || ((a[i + 1] > 0) === (a[i + 3] > 0) && a[i + 2] - a[i] <= 420);
          for (let i = 0; i + 3 < n; i += 2) if (a[i + 1] > 0 && a[i + 3] === 0 && a[i + 2] - a[i] <= 90) {
            let b = null; for (let j = i + 2; j + 3 < n && okGap(j); j += 2) if (a[j + 3] > 0) { b = (a[j] + a[j + 2]) / 2; break; }
            Z.push({ z: (a[i] + a[i + 2]) / 2, back: b });
          }
          // Stock at a log minute, between the two readings around it (null = the log has a hole there, or it's still to come).
          const at = t => {
            if (n < 4 || t < a[0] || t > a[n - 2]) return null;
            let lo = 0, hi = n / 2 - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m * 2] <= t) lo = m; else hi = m - 1; }
            const i = lo * 2; if (i + 3 >= n) return a[i + 1]; if (!okGap(i)) return null;
            const q0 = a[i + 1], q1 = a[i + 3], f = (t - a[i]) / Math.max(1, a[i + 2] - a[i]);
            return q1 > q0 ? (f < 0.5 ? q0 : q1) : q0 + (q1 - q0) * f; // a restock comes at once, selling out is gradual
          };
          const r = { Z, at }; trendCache.set(ck, r); return r;
        }
        // Odds it's there at log minute A when it sold out (or will sell out) at E: { p, n } or null with under 4 past times to go on.
        // If it's sold out already, only past times that were still sold out after as long as this count.
        function sinceOut(code, it, need, E, A) {
          const now = minNow(), d = Math.round((A - E) / 5) * 5, e = E < now ? Math.round((now - E) / 5) * 5 : 0; if (d < 0) return null; // in 5-minute steps, so most lookups are answered from the cache
          const ck = `so:${code}:${it.id}:${need}:${d}:${e}`; if (trendCache.has(ck)) return trendCache.get(ck);
          const { Z, at } = outSpells(code, it.id); let sum = 0, w = 0, n = 0;
          Z.forEach(({ z, back }) => {
            if (z + d > now || z >= E - 1 && E < now) return;
            if (e && !(back == null || back > z + e)) return;
            let s1 = 0, w1 = 0; [[-10, 0.5], [-5, 1], [0, 1], [5, 1], [10, 0.5]].forEach(([o, k]) => { if (d + o < e) return; const q = at(z + d + o); if (q == null) return; w1 += k; if (q >= need) s1 += k; });
            if (w1) { sum += s1 / w1; w++; n++; }
          });
          const base = baseShare(code, it.id, A), r = n < 4 ? null : { p: Math.min(0.95, (sum + 1.5 * (base == null ? 0.5 : base)) / (w + 1.5)), n };
          trendCache.set(ck, r); return r;
        }
        // #173 When an item had at least `need` in stock (runs), and where the log has holes; both in log minutes.
        function stockRuns(code, id, need) {
          const ck = `sr:${code}:${id}:${need}`; if (trendCache.has(ck)) return trendCache.get(ck);
          const a = hist.s[code + ":" + id] || [], R = [], X = [];
          const add = (L, x, y) => { const l = L[L.length - 1]; if (l && x - l[1] < 0.5) l[1] = Math.max(l[1], y); else L.push([x, y]); };
          for (let i = 0; i + 3 < a.length; i += 2) {
            const t0 = a[i], q0 = a[i + 1], t1 = a[i + 2], q1 = a[i + 3];
            if (!sameSpell(t0, t1) && !((q0 > 0) === (q1 > 0) && t1 - t0 <= 420)) { add(X, t0, t1); continue; }
            if (q1 > q0) { const m = (t0 + t1) / 2; if (q0 >= need) add(R, t0, m); if (q1 >= need) add(R, m, t1); }
            else if (q0 >= need) add(R, t0, q1 >= need ? t1 : t0 + (q0 - need) / (q0 - q1) * (t1 - t0));
          }
          const first = (L, t) => { let lo = 0, hi = L.length; while (lo < hi) { const m = (lo + hi) >> 1; if (L[m][1] >= t) hi = m; else lo = m + 1; } return L[lo]; };
          const last = a.length ? a[a.length - 2] : 0;
          // Minutes from log minute t until it's in stock (0 = it was); null if the log can't tell.
          const until = t => { if (!a.length || t < a[0] || t > last) return null; const x = first(R, t), h = first(X, t), at = x ? Math.max(t, x[0]) : last;
            return h && h[0] < at && h[1] > t ? null : x ? at - t : Infinity; };
          const r = { until }; trendCache.set(ck, r); return r;
        }
        // Odds you get it by landing at log minute A and waiting there up to w minutes, when it sold out (or will) at E, and how
        // long you'd stand there on average (you buy as soon as it's in): { p, stand, n }, or null with under 4 past times.
        function sinceWin(code, it, need, E, A, w) {
          const now = minNow(), d = Math.round((A - E) / 5) * 5, e = E < now ? Math.round((now - E) / 5) * 5 : 0; if (d < 0) return null;
          const ck = `sw:${code}:${it.id}:${need}:${d}:${e}:${w}`; if (trendCache.has(ck)) return trendCache.get(ck);
          const { Z } = outSpells(code, it.id), { until } = stockRuns(code, it.id, need); let sum = 0, st = 0, n = 0;
          Z.forEach(({ z, back }) => {
            if (z + d + w > now || z >= E - 1 && E < now) return;
            if (e && !(back == null || back > z + e)) return;
            let s1 = 0, s2 = 0, k = 0; [-5, 0, 5].forEach(o => { if (d + o < e) return; const u = until(z + d + o); if (u == null) return; k++; if (u <= w) s1++; s2 += Math.min(w, u); });
            if (k) { sum += s1 / k; st += s2 / k; n++; }
          });
          const tr = trend(code, it.id), b0 = baseShare(code, it.id, A), b = b0 == null ? 0.5 : b0, bw = b + (1 - b) * w / (w + ((tr && tr.wait) || 120));
          const r = n < 4 ? null : { p: Math.min(0.95, (sum + 1.5 * bw) / (n + 1.5)), stand: (st + 1.5 * w * (1 - b)) / (n + 1.5), n };
          trendCache.set(ck, r); return r;
        }
        // It's in stock and should last `out` more minutes. That guess is often off by half either way (less for things stocked
        // by the thousand), so the odds are taken over a spread of sell-out times, not just the one. Tuned on 5 days of the log.
        const outSpread = cap => { const e = cap >= 1000 ? 3.5 : 2.2; return [0.1, 0.3, 0.5, 0.7, 0.9].map(q => 1.3 * Math.pow(q / (1 - q), 1 / e)); };
        function stillOdds(code, it, need, out, arrive) {
          const tr = trend(code, it.id), now = minNow(); let sum = 0;
          for (const f of outSpread((tr && tr.cap) || it.qty)) {
            const o = Math.max(0, out) * f; if (o >= arrive) { sum += 0.96; continue; }
            const r = sinceOut(code, it, need, now + o, now + arrive); if (!r) return null; sum += r.p;
          }
          return sum / 5;
        }
        // #70 The archive, boiled down per item: minutes in stock per UTC hour over whole days (n days), and the waits and
        // lasting times (with the restock's minute of the day). Loaded at most every 6 hours.
        let arch = LS.get("ttp_arch", null); // { repo, got, first, days, p: { "code:id": { i: [24], n, w: [...], l: [[minOfDay, min], ...] } } }
        // One archived day's in-stock spans (minutes of the day), or null if they can't be pieced together.
        function dayIntervals(rs, inMin) {
          if (!rs.length) return inMin >= 1380 ? [[0, 1440]] : inMin <= 5 ? [] : null;
          const iv = [], f = rs[0];
          if (f[2] != null && f[0] - f[2] > 0) iv.push([0, f[0] - f[2]]); // left over from the day before, until it sold out
          for (let i = 0; i < rs.length; i++) {
            const r = rs[i], L = r[3], nx = rs[i + 1];
            const end = L != null && L > 0 ? r[0] + L : L != null && L < 0 ? 1440 : nx && nx[2] != null ? nx[0] - nx[2] : null;
            if (end == null) return null;
            iv.push([r[0], Math.min(1440, Math.max(r[0], end))]);
          }
          return iv;
        }
        async function loadArchive(force) {
          const repo = logRepo(); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return false;
          if (arch && arch.repo === repo && Date.now() - arch.got < (force ? 60 : 360) * 60e3) return false;
          const months = [], d = new Date(); d.setUTCDate(1);
          for (let i = 0; i < 2; i++) { months.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() - 1); }
          const files = await Promise.all(months.map(m => timed(crossGet(`https://raw.githubusercontent.com/${repo}/main/archive/${m}.json?t=${Math.floor(Date.now() / 36e5)}`), 20000).catch(() => null)));
          let first = Infinity; Object.values(hist.s).forEach(a => { if (a.length) first = Math.min(first, a[0]); });
          const firstDay = isFinite(first) ? new Date((hist.base + first) * 60e3).toISOString().slice(0, 10) : "9999-99-99";
          const p = {}; let nDays = 0;
          files.forEach(f => { if (!f || !f.days) return; Object.entries(f.days).forEach(([day, D]) => {
            if (day >= firstDay || !D || !D.s) return; nDays++;
            Object.entries(D.s).forEach(([k, e]) => {
              const code = k.split(":")[0]; if (!COUNTRIES[code] || !Array.isArray(e)) return;
              const rs = Array.isArray(e[1]) ? e[1].slice().sort((x, y) => x[0] - y[0]) : [], q = p[k] || (p[k] = { i: new Array(24).fill(0), n: 0, w: [], l: [] });
              rs.forEach(r => { if (r[2] != null) q.w.push(r[2]); if (r[3] > 0) q.l.push([r[0], r[3]]); });
              if (!D.cov || !(D.cov[code] >= 1380)) return; // whole days only for the hours
              const inMin = Number(e[0]) || 0, iv = dayIntervals(rs, inMin); if (!iv) return;
              if (Math.abs(iv.reduce((t, [a, b]) => t + b - a, 0) - inMin) > 90) return; // doesn't add up: skip that day
              iv.forEach(([a, b]) => { for (let t = a; t < b;) { const h = Math.min(23, Math.floor(t / 60)), e2 = Math.min(b, (h + 1) * 60); q.i[h] += e2 - t; t = e2; } });
              q.n++;
            });
          }); });
          Object.values(p).forEach(q => { q.w = q.w.slice(-60); q.l = q.l.slice(-60); q.i = q.i.map(Math.round); });
          arch = { repo, got: Date.now(), first: firstDay, days: nDays, p };
          if (JSON.stringify(arch).length < 200e3) LS.set("ttp_arch", arch); else LS.del("ttp_arch"); // big: keep it in memory only (it reloads)
          trendCache.clear();
          return true;
        }

        // Chance the item still has `need` units when you land, if you leave `leaveIn` minutes from now.
        // Trips leaving soon use the live projection; later trips use how often the item has been in stock.
        // Until there's enough history: 90% for a short flight down to 30% for a 3.5 h+ flight.
        const rateTxt = v => (v >= 1 ? Math.round(v) : v >= 0.1 ? v.toFixed(1) : v.toFixed(2)) + "/min";
        const prior = ow => Math.max(0.3, Math.min(0.9, 1 - ow / 300));
        // Minutes until you're standing in this country, if you're already there or flying to it; otherwise null.
        function etaMin(code) {
          const w = where();
          if (w.code !== code) return null;
          return w.state === "abroad" ? 0 : w.state === "outbound" ? Math.max(0, (w.landAt - Date.now() / 1000) / 60) : null;
        }
        function chance(code, it, need, s, leaveIn) {
          // Already on the way (or there): what counts is the time left until you land, not a full flight from Torn.
          const eta = leaveIn <= 0.5 ? etaMin(code) : null;
          return Object.assign(chanceAt(code, it, need, s, leaveIn, eta), { eta });
        }
        // #119 Chance a restock still has stock `gap` minutes after it lands in the shop, when a restock usually
        // sells out within L minutes: about 80-85% right after it, about half at L, about 10% by 1.5 × L.
        // A guessed L (no log of this item yet) gives a softer curve.
        const restockOdds = (gap, L, guess) => 0.05 + 0.8 / (1 + Math.exp((Math.max(0, gap) - L) / ((guess ? 0.35 : 0.15) * L + 3)));
        // Landing `gap` minutes after a restock: the odds above, if how long a restock lasts is known or can be guessed.
        function fresh(code, it, gap, R) { // R: the restock's log minute, if known (#70 lasting time by time of day)
          const tr = trend(code, it.id), x = outside(code, it.id);
          const cyc = x && x.interval ? x.interval : tr && tr.wait != null && tr.sellMin ? tr.wait + tr.sellMin : null;
          const L = R != null ? lastsAt(code, it, R, cyc) : lasts(code, it, cyc);
          return L && L.min > 0 ? { p: restockOdds(gap, L.min, L.src === "guess"), lasts: L.min, lsrc: L.src, gap: Math.max(0, gap) } : {};
        }
        function chanceAt(code, it, need, s, leaveIn, eta) {
          const ow = eta != null ? eta : oneWay(code, s), arrive = leaveIn + ow;
          const tr = trend(code, it.id), x = outside(code, it.id);
          const learned = tr && tr.span >= 6 * 60;
          if (leaveIn > 45) { const m = landOdds(code, it, need, arrive); if (m != null) return { p: m, why: "log", tr }; } // #171 better than the average at any distance (tested to 15 h)
          if (leaveIn > 45) { const b = baseShare(code, it.id, minNow() + arrive); return b != null ? { p: b, why: "share", tr } : { p: prior(ow), why: "prior", tr }; } // #70
          const own = !!tr && tr.span >= 60;                    // this device's log can project the item
          if (!own && !x) return { p: prior(ow), why: "prior", tr };
          const age = own ? Math.max(0, minNow() - tr.last) : Math.max(0, ageMin(code) || 0); // minutes since the reading
          const rate = own && tr.rate ? tr.rate : x && x.rate ? x.rate : null, ext = !!rate && !(own && tr.rate);
          const soft = p => ext && x.rateLow ? 0.5 + (p - 0.5) * 0.7 : p; // a low-confidence outside rate counts for less
          if (it.qty > 0) {
            if (rate) {
              const so = own ? stillOdds(code, it, Math.min(need, it.qty), Math.max(0, it.qty - need) / rate - age, arrive) : null; // #171
              if (so != null) {
                const o2 = it.qty / rate - age, lf = it.qty - rate * (arrive + age), bk = tr.wait != null ? Math.max(0, o2) + tr.wait : null;
                return { p: soft(so), why: lf > 0 ? "left" : bk != null && bk < arrive - 5 ? "refill" : "gone", left: lf, out: o2, back: bk, tr, rate, ext };
              }
              const left = it.qty - rate * (arrive + age) * 1.15; // 15% margin for bursts of buyers
              if (left >= need) return { p: soft(0.9), why: "left", left, tr, rate, ext };
              if (left > 0) return { p: 0.55, why: "left", left, tr, rate, ext };
              const out = it.qty / rate - age; // minutes from now until it's empty
              if (own && tr.wait != null) {
                const back = out + tr.wait, bo = backOdds(code, it, minNow() + out, minNow() + arrive), fr = back < arrive - 5 ? fresh(code, it, arrive - back, minNow() + back) : {};
                if (bo) return Object.assign(fr, { p: soft(bo.p), why: back < arrive - 5 ? "refill" : "gone", out, back, win: bo, tr, rate, ext }); // #105 every wait seen
                if (back < arrive - 5) return Object.assign({ p: 0.45, why: "refill", out, back, tr, rate, ext }, fr);
              }
              else if (x && x.next != null && x.next < arrive - 5) return Object.assign({ p: 0.45, why: "refillx", out, back: x.next, src: x.src, tr, rate, ext }, fresh(code, it, arrive - x.next));
              return { p: soft(0.1), why: "gone", out, tr, rate, ext };
            }
            if (!own) return { p: prior(ow), why: "prior", tr };
            return { p: learned ? Math.min(0.95, Math.max(0.8, tr.inStock || 0)) : 0.8, why: "steady", tr };
          }
          if (own && tr.wait != null && tr.emptySince != null) {
            const back = tr.emptySince + tr.wait - minNow(), fr = back <= arrive - 5 ? fresh(code, it, arrive - back, minNow() + back) : {};
            const so = sinceOut(code, it, need, tr.emptySince, minNow() + arrive); // #171
            const bo = so || backOdds(code, it, tr.emptySince, minNow() + arrive); // #105 every wait seen, not just the usual one
            if (bo) return Object.assign(fr, { p: bo.p, why: back <= arrive - 5 ? "restock" : "empty", back, win: bo, tr });
            return back <= arrive - 5 ? Object.assign({ p: 0.5, why: "restock", back, tr }, fr) : { p: 0.05, why: "empty", back, tr };
          }
          if (x && x.next != null) return x.next <= arrive - 5 ? Object.assign({ p: 0.5, why: "restock", back: x.next, src: x.src, tr }, fresh(code, it, arrive - x.next)) : { p: 0.05, why: "empty", back: x.next, src: x.src, tr };
          return own ? { p: 0.1, why: "empty", tr } : { p: prior(ow), why: "prior", tr };
        }
        // #125 Wait at the shop for a restock. Only for items whose restock timing is predictable: your log has checked its
        // "back N min after selling out" prediction against at least 4 restocks, usually within 15 minutes
        // (irregular items are off by an hour or more, so they never wait), or a hidden cycle predicts it (#164: Xanax in Japan). Then a sold-out
        // item is worth a short wait (up to the limit in Settings, default 30 min): either its predicted restock is due
        // soon after you land, or (when you'd land in a later sold-out spell) its spells are short enough to sit out.
        // #126 How likely an item must be (in stock when you land, or after your wait) for the Plan to buy it.
        const sureMin = () => { const v = cfg.sureMin; return v === "" || v == null ? 0.7 : Math.max(0.5, Math.min(0.95, (Number(v) || 70) / 100)); };
        const maxWait = () => { const v = cfg.maxWait; return v === "" || v == null ? 30 : Math.max(0, Math.min(120, Number(v) || 0)); };
        function predictable(code, it) {
          const tr = trend(code, it.id), sc = score(code, it.id).own, hc = hiddenCycle(code, it.id); // #164
          const nr = hc ? nextRestock(code, it) : null; if (nr && nr.cyc) return { tr, err: hc.errK[1], n: hc.n, hc }; // the cycle predicts it best
          return !!tr && tr.wait != null && !!sc && sc.n >= 4 && sc.err <= 15 ? { tr, err: sc.err, n: sc.n } : null;
        }
        // A sold-out item that's predictable and due back before you'd land, or within your wait: it can be planned.
        function backSoon(code, it, s) {
          const mw = maxWait(); if (!mw || !predictable(code, it) || raceFor(code, it)) return false;
          const nr = nextRestock(code, it); if (!nr) return false;
          const eta = etaMin(code), arrive = eta != null ? eta : oneWay(code, s);
          return nr.min <= arrive + mw;
        }
        // c: the odds result (out = minutes until it sells out, back = restock time, both from now); arrive: minutes until you land.
        function waitPlan(code, it, need, s, c, arrive) {
          const mw = maxWait(), P = mw && c ? predictable(code, it) : null; if (!P || raceFor(code, it)) return null;
          if (P.hc) { // #164 land a little before the predicted restock and wait for it (it sells out within minutes)
            const n = cycNext(code, it.id, arrive - 1); if (!n) return null;
            const gap = n.min - arrive; if (gap > mw) return null;
            return { wait: Math.min(mw, Math.max(0, gap) + 2), upTo: Math.min(mw, Math.max(0, gap) + n.err + 2), p: gap >= n.err ? 0.85 : 0.6, at: n.min, err: n.err, n: P.n, cyc: true };
          }
          const tr = P.tr; if (tr.peak != null && tr.peak < need) return null; // its restocks are smaller than your load
          // #171 From the log: the odds it's back within each wait, and how long you'd stand there on average (you leave as soon
          // as it's in). The wait that gives the most per minute of trip wins; nothing if waiting barely helps.
          if (landOdds(code, it, need, arrive) != null) {
            // (Not winOdds: with its surer numbers the Plan stood around for items instead of buying a backup, and earned 4% less.)
            const p0 = landOdds(code, it, need, arrive), len = 2 * oneWay(code, s); let up = p0, w = 0, b = null;
            for (let u = 5; u <= mw; u += 5) { w += 5 * (1 - up); const o = landOdds(code, it, need, arrive + u); if (o > up) up = o; const v = up / (len + w); if (!b || v > b.v) b = { v, u, p: up, w }; }
            if (!b || b.p < p0 + 0.1 || b.v <= p0 / len) return null;
            const nr = nextRestock(code, it); let at = nr && nr.min; const C = tr.wait + (tr.sellMin || 0);
            while (at != null && C > 5 && at < arrive - 5 && at + C <= arrive + b.u + 5) at += C;
            return { wait: Math.max(2, Math.round(b.w)), upTo: b.u, p: b.p, at: at != null && at >= arrive - 15 && at <= arrive + b.u + 5 ? at : undefined, hi: b.u, err: P.err, n: P.n };
          }
          const now = minNow(), raw = c.back != null ? c.back : c.out != null ? c.out + tr.wait : null;
          const R = raw;
          if (R != null && R > arrive - 5) { // the predicted restock is just before (up to 5 min) or after you land
            if (R - arrive > mw) return null;
            const gap = R - arrive;
            // Due just before you land: it's most likely there; if not, it's late by about its usual error.
            if (gap < 1) return { wait: Math.min(mw, 3), upTo: Math.min(mw, Math.max(5, Math.round(gap + 2 * P.err))), p: 0.85, at: R, err: P.err, n: P.n };
            return { wait: Math.min(mw, gap + 3), upTo: Math.min(mw, gap + Math.max(5, P.err)), p: 0.85, at: R, err: P.err, n: P.n };
          }
          // you'd land in a sold-out spell whose start isn't known: on average you wait half a spell, at most the longest seen
          if (tr.waitHi != null && tr.waitHi <= mw) return { wait: Math.min(mw, tr.wait / 2 + 2), upTo: tr.waitHi, p: 0.85, hi: tr.waitHi, err: P.err, n: P.n };
          return null;
        }
        // Time a trip takes, counting a planned wait at the shop.
        const spanMin = l => l.mins + (l.wait || 0);
        // Expected profit: chance the main item is there × the plan, plus the rest × the best backup without it.
        // The load to buy if the main item is gone. Items that are themselves likely gone by landing are left
        // out, and the rest are valued at their own odds, so a backup can't rest on stock that won't be there.
        function backupLoad(code, s, leaveIn, mainId) {
          const ex = new Set([mainId]); let b;
          for (let k = 0; k < 8; k++) {
            b = loadout(code, s, null, ex);
            const odds = b.picks.map(p => ({ p, c: chance(code, p.it, p.n, s, leaveIn).p }));
            const gone = odds.filter(o => o.c < 0.45);
            if (!gone.length) {
              b.odds = odds; b.exp = b.net - odds.reduce((t, o) => t + (1 - o.c) * o.p.n * o.p.it.unit, 0);
              return b;
            }
            gone.forEach(o => ex.add(o.p.it.id));
          }
          b.odds = []; b.exp = b.net; return b;
        }
        function withRisk(l, s, leaveIn) {
          if (!l.picks.length) return Object.assign(l, { risk: null, exp: l.net, expHour: l.perHour, wait: 0 });
          const top = l.picks.reduce((a, b) => b.n * b.it.unit > a.n * a.it.unit ? b : a);
          const c = chance(l.code, top.it, top.n, s, leaveIn);
          const b = backupLoad(l.code, s, leaveIn, top.it.id);
          let exp = c.p * l.net + (1 - c.p) * b.exp, wait = 0;
          if (c.p < 0.75) { // #125 likely sold out when you land: would a short wait at the shop pay better per hour?
            const w = waitPlan(l.code, top.it, top.n, s, c, c.eta != null ? c.eta : Math.max(0, leaveIn) + oneWay(l.code, s));
            if (w) { const ew = w.p * l.net + (1 - w.p) * b.exp; if (ew / (l.mins + w.wait) > exp / l.mins) { exp = ew; wait = w.wait; c.p0 = c.p; c.p = w.p; c.wait = w; } }
          }
          return Object.assign(l, { risk: Object.assign(c, { top, backup: b }), exp, wait, expHour: exp / ((l.mins + wait) / 60) });
        }
        // Safe ranking (on unless switched off in Settings): trips are valued at their expected profit, counting
        // the chance the main item is gone when you land. Off = assume everything is in stock ("most profit").
        const safe = () => cfg.safeRank !== false;
        // What a trip is worth: what you bring home, plus (when a trip carries one) what you sell on the way out.
        const outProfit = l => cfg.exports !== false && l.out ? l.out.profit : 0;
        const val = l => (safe() ? l.exp : l.net) + outProfit(l);
        const valHour = l => (safe() ? l.expHour : l.perHour) + (l.mins ? outProfit(l) / (spanMin(l) / 60) : 0);

        // `land` (Plan only): when you'd land, so a later trip's badge isn't read as "right now".
        function riskTag(r, land) {
          if (!r) return "";
          if (r.wait) return `<span class="tag live" title="Wait at the shop for the restock">Wait ~${Math.round(r.wait.wait)}m</span>`;
          if (r.why === "prior" && !r.cy) return `<span class="tag mu" title="Not enough stock history yet">Learning</span>`;
          const w = land ? ` at ${clock(land)}` : "";
          return r.p >= 0.75 ? `<span class="tag live">Likely there${w}</span>` : r.p >= 0.45 ? `<span class="tag warn">May sell out${w}</span>` : `<span class="tag bad">Likely gone${w}</span>`;
        }
        // One or two sentences on the main item's stock outlook.
        function outlook(l, s) {
          const r = l.risk; if (!r) return "";
          const nm = esc(r.top.it.name), tr = r.tr, rv = r.rate || (tr && tr.rate), rate = rv ? `${rateTxt(rv)}${r.ext ? " (community average)" : ""}` : "";
          const at = m => clock((hist.base + minNow() + m) * 60);
          const there = r.eta != null && r.eta < 1;
          const ow = r.eta == null ? `${dur(oneWay(l.code, s))} flight` : there ? "you're there now" : `you land in ${dur(r.eta)}`;
          const land = there ? "now" : "when you land", pre = there ? "before you can buy" : "before you land";
          const pp = r.p0 != null ? r.p0 : r.p; // #125 the odds before any planned wait at the shop
          const after = r.lasts ? ` You'd land about ${dur(r.gap)} after it, and a restock usually sells out within ${dur(r.lasts)}${r.lsrc === "guess" ? " (a guess until your log sees it)" : ""}, so it ${pp >= 0.75 ? "is likely still there" : pp >= 0.45 ? "may be gone" : "is likely gone again"} by then.` : "";
          let t;
          if (r.why === "prior") t = `Still learning ${nm}'s stock (needs about an hour of readings for a projection, 6 h for patterns). Until then it assumes a ${Math.round(pp * 100)}% chance it's there ${r.eta == null ? `after a ${ow}` : land}.`;
          else if (r.why === "log") t = `${nm}: ${Math.round(pp * 100)}% likely there when you land, from how often it was in stock that long after selling out.`;
          else if (r.why === "share") t = `${nm} was in stock ${Math.round(pp * 100)}% of the time over the last ${Math.round(tr.span / 60)} h.`;
          else if (r.why === "left") t = `${nm}: ${r.top.it.qty.toLocaleString()} in stock, selling about ${rate}. About ${Math.max(0, Math.round(r.left)).toLocaleString()} left ${land} (${ow})${r.left < r.top.n ? `, less than your ${r.top.n}` : ""}.`;
          else if (r.why === "gone") t = `${nm}: ${r.top.it.qty.toLocaleString()} in stock, selling about ${rate}, so it likely sells out around ${at(r.out)}, ${pre} (${ow}).`;
          else if (r.why === "refillx") t = (r.back > r.out ? `${nm} likely sells out around ${at(r.out)}, but a restock is expected around ${at(r.back)} (${r.src}), before you land.`
            : `${nm}: ${r.top.it.qty.toLocaleString()} in stock, selling about ${rate}. A restock is expected around ${at(r.back)} (${r.src}), before you land${r.lasts ? "." : ", but it may sell out again by then."}`) + after;
          else if (r.why === "refill") t = `${nm} likely sells out around ${at(r.out)}, but it usually restocks about ${Math.round(tr.wait)} min after selling out${r.lasts ? ` (about ${at(r.back)}).` : ", so it may be back when you land."}` + after;
          else if (r.why === "steady") t = `${nm}: ${r.top.it.qty.toLocaleString()} in stock and not dropping noticeably lately.`;
          else if (r.why === "restock" && r.src) t = `${nm} is sold out, but a restock is expected around ${at(r.back)} (${r.src}), before you land.` + after;
          else if (r.why === "restock") t = `${nm} is sold out, but usually restocks after about ${Math.round(tr.wait)} min: around ${at(r.back)}, before you land.` + after;
          else t = `${nm} is sold out${r.back != null ? ` and isn't expected back until around ${at(r.back)}${r.src ? ` (${r.src})` : ""}` : ""}.`;
          if (tr && tr.span >= 6 * 60 && r.why !== "share" && tr.inStock != null) t += ` In stock ${Math.round(tr.inStock * 100)}% of the last ${Math.round(tr.span / 60)} h.`;
          if (r.wait) t += ` ${waitTxt(r, at, r.eta != null ? r.eta : oneWay(l.code, s))}`;
          return t;
        }
        // #125 The planned wait at the shop, in words. `at` turns minutes from now into a clock time.
        function waitTxt(r, at, arrive) {
          const w = r.wait, nm = esc((w.it || r.top.it).name);
          const when = w.at != null ? `It's due back about ${at(w.at)}, ${w.at - arrive >= 1 ? `${dur(w.at - arrive)} after you land` : w.at - arrive <= -1 ? `${dur(arrive - w.at)} before you land` : "around when you land"}`
            : `If it's sold out when you land, it's usually back within ${dur(w.hi)}`;
          return `<b>Wait at the shop:</b> ${when} (your log has predicted ${nm}'s restocks to within ${Math.max(5, Math.round(w.err))} min over ${w.n} restocks), so wait up to ${dur(w.upTo)} for it if it's sold out. The trip time counts about ${dur(w.wait)}.`;
        }
        function histInfo() {
          const ks = Object.keys(hist.s);
          if (!ks.length) return { items: 0, hours: 0 };
          const first = Math.min(...ks.map(k => hist.s[k][0]));
          return { items: ks.length, hours: Math.max(0, (minNow() - first) / 60) };
        }

        // Background learning: one YATA check every 10 minutes while a Torn page is open and visible.
        async function learnTick() {
          if (!cfg.learn || root || document.visibilityState === "hidden") return;
          const y = LS.get("ttp_yata", null);
          if (y && Date.now() - y.fetched < LEARN_EVERY) return;
          try { await loadYata(true); } catch (e) { /* try again next time */ }
          loadModel(false).catch(() => {});
          loadRemoteLog(false).catch(() => {});
        }

        // ---------- Restock-timed departures ----------
        // For an item, when should you take off? Uses the log's sell rate, how long a restock lasts and the usual
        // wait between selling out and restocking; aim to land just after a restock.
        // Minutes after the expected restock to land (your setting; negative = land early and wait there).
        // Blank = land when the item is most likely there, by the log (#171).
        const landSet = () => { const n = Number(cfg.landAfter); return cfg.landAfter === "" || cfg.landAfter == null || !isFinite(n) ? null : Math.max(-30, Math.min(60, n)); };
        const landAfter = () => { const n = landSet(); return n == null ? 2 : n; };
        // #171 Odds it's there if you land `m` minutes from now, straight from the log; null without enough past sell-outs.
        function landOdds(code, it, need, m) {
          const tr = trend(code, it.id); if (!tr) return null;
          if (it.qty > 0) { if (!tr.rate) return null; return stillOdds(code, it, Math.min(need, it.qty), Math.max(0, it.qty - need) / tr.rate - Math.max(0, minNow() - tr.last), m); }
          if (tr.emptySince == null) return null;
          const r = sinceOut(code, it, need, tr.emptySince, minNow() + m); return r && r.p;
        }
        // #173 The same for landing m minutes from now and waiting up to w: { p, stand } or null.
        function winOdds(code, it, need, m, w) {
          const tr = trend(code, it.id), now = minNow(); if (!tr) return null;
          if (it.qty <= 0) return tr.emptySince == null ? null : sinceWin(code, it, need, tr.emptySince, now + m, w);
          if (!tr.rate) return null;
          const nd = Math.min(need, it.qty), out = Math.max(0, Math.max(0, it.qty - need) / tr.rate - Math.max(0, now - tr.last)); let p = 0, stand = 0;
          for (const f of outSpread(tr.cap || it.qty)) {
            const o = out * f; if (o >= m) { p += 0.96; continue; }
            const r = sinceWin(code, it, nd, now + o, now + m, w); if (!r) return null; p += r.p; stand += r.stand;
          }
          return { p: p / 5, stand: stand / 5 };
        }
        // The landing (and wait, at most mw) that gets you the item most surely; of about equally sure ones, the least time.
        function bestWait(code, it, need, from, to, mw) {
          const step = to - from > 480 ? 10 : 5, now = minNow(), first = Math.ceil((now + from) / step) * step - now, pts = []; let top = 0;
          for (let m = from; m <= to; m = m < first ? first : m + step) { const r = winOdds(code, it, need, m, mw); if (!r) continue; pts.push([m, r]); if (r.p > top) top = r.p; }
          let b = null; pts.forEach(([m, r]) => { if (r.p < top - LTOL) return; const t = m + r.stand * 2; if (!b || t < b.t) b = { t, m, p: r.p, stand: r.stand, w: mw }; });
          if (b) for (let w = 5; w < mw; w += 5) { const r = winOdds(code, it, need, b.m, w); if (r && r.p >= b.p - 0.03) { Object.assign(b, { p: r.p, stand: r.stand, w }); break; } }
          return b;
        }
        // The earliest landing from `from` to `to` (minutes from now) with about the best odds: { m, p } or null.
        function bestLand(code, it, need, from, to) {
          const step = to - from > 480 ? 10 : 5, pts = []; let top = 0;
          const now = minNow(), first = Math.ceil((now + from) / step) * step - now; // on fixed clock marks, so the advice doesn't creep as you watch
          for (let m = from; m <= to; m = m < first ? first : m + step) { const p = landOdds(code, it, need, m); if (p == null) continue; pts.push([m, p]); if (p > top) top = p; }
          const hit = pts.find(x => x[1] >= top - LTOL); if (!hit) return null; let i = pts.indexOf(hit); for (let k = i + 1; k < pts.length && pts[k][0] - hit[0] <= 20; k++) if (pts[k][1] > pts[i][1] + 0.005) i = k; return { m: pts[i][0], p: pts[i][1] };
        }
        const LTOL = 0.04;
        const fullNeed = (code, it, s) => { const tr = trend(code, it.id), pk = tr && tr.peak ? Math.max(1, Math.floor(tr.peak * 0.5)) : Infinity; return Math.max(1, Math.min(s.general || 1, pk)); };
        const gapWord = m => { const n = Math.round(m); return n > 0 ? `${n} min after` : n < 0 ? `${-n} min before` : "right on"; };
        const gapTxt = m => { const n = Math.round(m); return n > 0 ? `${n} min after it` : n < 0 ? `${-n} min before it` : "right as it restocks"; };
        // Sell rate and restock timing come from this device's log once it has watched the item restock; until
        // then from the outside sources (Prombot's next restock, the community model), marked ext / rateExt.
        // win (optional): flying hours as minutes from now, { min: earliest take-off, max: latest take-off that
        // still gets you home (or abroad, with Last trip lands: Abroad) by the plan's end }. A departure is never suggested outside them.
        // #110 How long a restock usually lasts before it sells out, in minutes, best source first:
        // 1) your log saw restocks run out, 2) usual restock size ÷ sell rate (your log or the community model),
        // 3) share of time in stock × restock cycle (needs a log at least one cycle long), 4) a tenth of the cycle.
        function lasts(code, it, cycleMin) {
          const tr = trend(code, it.id), x = outside(code, it.id);
          if (tr && tr.sellMin) return { min: tr.sellMin, src: "your log" };
          const rate = (tr && tr.rate) || (x && x.rate) || null;
          if (tr && tr.peak && rate) return { min: tr.peak / rate, src: "sell rate" };
          if (cycleMin && tr && tr.inStock != null && tr.span >= cycleMin) return { min: tr.inStock * cycleMin, src: "time in stock" };
          return cycleMin ? { min: cycleMin * 0.1, src: "guess" } : null;
        }
        function predict(code, it, s, win) {
          const tr = trend(code, it.id), x = outside(code, it.id), ow = oneWay(code, s);
          if (!tr && !x) return { kind: "unknown", ow };
          const now = minNow(), age = tr ? Math.max(0, now - tr.last) : Math.max(0, ageMin(code) || 0);
          const rate = (tr && tr.rate) || (x && x.rate) || null, rateExt = !!rate && !(tr && tr.rate);
          const own = !!tr && tr.wait != null;                   // seen it sell out and restock here
          const ls = lasts(code, it, null), lastsFor = ls ? ls.min : null; // minutes a restock usually lasts (measured only)
          const base = { tr, x, ow, rate, rateExt };
          let restock, out = null, overdue = false, ext = false, skipped = false;
          // #164 A hidden cycle (sells out within minutes): land a few minutes before a predicted restock and wait for it.
          const hc0 = cycNext(code, it.id, 0), nrc = hc0 ? nextRestock(code, it) : null;
          if (hc0 && nrc && nrc.cyc && !(it.qty > 0 && rate && it.qty / rate - age >= ow * 1.15 + 5)) {
            const w0 = Math.max(0, win ? win.min : 0); let n = cycNext(code, it.id, ow + w0);
            while (n && n.min - cycEarly(n.err) - ow < w0) n = cycNext(code, it.id, n.min + 1); // land early by that restock's own error
            if (!n) return Object.assign(base, { kind: "empty" });
            const leaveIn = n.min - cycEarly(n.err) - ow;
            return Object.assign(base, { kind: "timed", restock: n.min, leaveIn, landIn: leaveIn + ow, overdue: false, lastsFor, out, ext: false, skipped: n.k > hc0.k, after: !!win && leaveIn > win.max, cyc: { err: n.err, k: n.k, P: n.P } });
          }
          if (it.qty > 0) {
            if (!rate) return Object.assign(base, { kind: tr ? "steady" : "open" });
            out = it.qty / rate - age;                          // minutes from now until it sells out
            if (out >= ow * 1.15 + 5) return Object.assign(base, { kind: "lasts", out, leaveBy: out / 1.15 - 5 - ow });
            if (own) restock = Math.max(0, out) + tr.wait;
            else if (x && x.next != null) { restock = x.next; ext = true; }
            else return Object.assign(base, { kind: "sellsout", out });
          } else if (own && tr.emptySince != null) {
            restock = tr.emptySince + tr.wait - now;
            if (restock < 0) { overdue = true; restock = 0; }
          } else if (x && x.next != null) { restock = x.next; ext = true; }
          else return Object.assign(base, { kind: "empty" });
          const cycle = ext ? x.interval : lastsFor ? lastsFor + tr.wait : null;
          if (landSet() == null && !ext) { // #171 land when it's most likely there
            const from = ow + Math.max(0, win ? win.min : 0), cy2 = cycle || tr.wait * 1.3;
            const to = Math.min(from + 24 * 60, Math.max(from + cy2 * 1.2, restock - tr.wait + (tr.waitHi || tr.wait) + (lastsFor || 0)));
            const b = bestLand(code, it, fullNeed(code, it, s), from, to);
            // #173 Quick sellers: landing early and waiting there can be far surer than any landing on its own.
            const mw = maxWait(), q = b && mw >= 5 && b.p < 0.75 ? bestWait(code, it, fullNeed(code, it, s), from, to, mw) : null;
            if (q && q.p >= b.p + 0.1) {
              let R = restock, j = 0; while (cycle && R + cycle <= q.m + q.w + 5 && j < 200) { R += cycle; j++; }
              const leaveIn = q.m - ow;
              return Object.assign(base, { kind: "timed", restock: R, leaveIn, landIn: q.m, odds: q.p, stay: { w: q.w, avg: q.stand, p0: b.p }, overdue: overdue && !j, lastsFor, out, ext, skipped: j > 0, after: !!win && leaveIn > win.max });
            }
            if (b) {
              let R = restock, j = 0; while (cycle && R + cycle <= b.m + 5 && j < 200) { R += cycle; j++; }
              const leaveIn = b.m - ow;
              return Object.assign(base, { kind: "timed", restock: R, leaveIn, landIn: b.m, odds: b.p, overdue: overdue && !j, lastsFor, out, ext, skipped: j > 0, after: !!win && leaveIn > win.max });
            }
          }
          let leaveIn = restock + landAfter() - ow;
          // Too late to land on this restock? Fine if it should still have stock when you land; otherwise aim for the next one.
          if (leaveIn < 0) {
            const late = -leaveIn;
            if (lastsFor && late <= lastsFor * 0.5) leaveIn = 0;
            else if (cycle) {
              let g = 0; while (leaveIn < 0 && g++ < 50) { restock += cycle; leaveIn += cycle; }
              skipped = true;
            }
            else return Object.assign(base, { kind: "miss", restock, ext });
          }
          if (win && leaveIn < win.min) { // can't leave yet (not home, or before your start time)
            const late = win.min - leaveIn;
            if (lastsFor && late <= lastsFor * 0.5) leaveIn = win.min;
            else if (cycle) {
              let g = 0; while (leaveIn < win.min && g++ < 200) { restock += cycle; leaveIn += cycle; }
              skipped = true; overdue = false;
            }
            else return Object.assign(base, { kind: "miss", restock, ext });
          }
          return Object.assign(base, { kind: "timed", restock, leaveIn, landIn: leaveIn + ow, overdue, lastsFor, out, ext, skipped, after: !!win && leaveIn > win.max });
        }
        // Each country's most profitable items on a full load, whether or not they're in stock right now.
        function timingRows(s) {
          const rows = [];
          enabledCountries().forEach(code => {
            const mins = tripMin(code, s), ticket = ticketCost(code, s), side = sideLoad(code, s);
            shop(code).filter(it => usable(it) && it.unit > 0 && !raceFor(code, it)).map(it => {
              const own = it.group === "flower" ? s.flower : it.group === "plushie" ? s.plushie : 0;
              const slots = s.general + own, cap = Math.min(restockSize(code, it), slots);
              const afford = isFinite(s.cash) ? Math.floor(Math.max(0, s.cash - ticket) / it.cost) : Infinity;
              let n = Math.max(0, Math.min(cap, afford)), net = n * it.unit - ticket, trash = null;
              if (s.bring > 0 && n > 0 && n >= slots) { // ⚙ You bring: trash it for more of this when that pays
                const room = Math.min(restockSize(code, it), afford) - n, who = []; let cost = 0;
                for (const u of bringLoss(code)) { if (who.length >= room || !(it.unit > u.loss)) break; who.push(u); cost += u.loss; }
                if (who.length) { trash = { k: who.length, gain: who.length * it.unit, cost, who, more: [{ it, n: who.length }] }; n += who.length; net += who.length * it.unit - cost; }
              }
              const add = !own && side && side.picks.length ? side : null; // the special slots take flowers on this trip too
              if (add) net += add.profit;
              return { code, it, n, net, perHour: net / (mins / 60), mins, need: n * it.cost + ticket + (add ? add.spend : 0), trash, add };
            }).filter(r => r.n > 0 && r.net > 0).sort((a, b) => b.net - a.net).slice(0, 2).forEach(r => {
              // Already there or flying there: no take-off to time. What matters is the next restock against when you land.
              const eta = etaMin(code);
              rows.push(Object.assign(r, { p: eta != null ? { kind: "there", eta, ow: oneWay(code, s), rs: nextRestock(code, r.it) } : predict(code, r.it, s, flyWin(code, s)) }));
            });
          });
          const rank = r => r.p.kind === "there" ? -1 : (r.p.kind === "timed" && !r.p.after) || r.p.kind === "lasts" || r.p.kind === "steady" ? 0 : 1;
          return rows.sort((a, b) => rank(a) - rank(b) || b.perHour - a.perHour);
        }
        const isDepart = (code, id) => (cfg.departs || []).some(d => d.code === code && d.id === id);
        const nowSec = () => Date.now() / 1000;
        const inTxt = m => m <= 0.5 ? "now" : "in " + dur(m);
        function timingText(r, s) {
          const p = r.p, tr = p.tr, x = p.x, at = m => clock(nowSec() + m * 60), qty = r.it.qty.toLocaleString();
          const rate = p.rate ? `${rateTxt(p.rate)}${p.rateExt ? " (community average)" : ""}` : "";
          const seen = tr && tr.restocks ? ` Seen ${tr.restocks} restock${tr.restocks === 1 ? "" : "s"}${tr.waitLo != null && tr.waitHi > tr.waitLo ? `, ${Math.round(tr.waitLo)}–${Math.round(tr.waitHi)} min after selling out` : `, about ${Math.round(tr.wait)} min after selling out`}.` : "";
          const xNext = x && x.next != null ? `${at(x.next)} (${x.src})` : "";
          if (p.kind === "timed") {
            const what = r.it.qty > 0 ? `${qty} left${p.out != null ? `, likely gone by ${at(Math.max(0, p.out))}` : ""}.` : p.overdue ? "Sold out, restock due any time." : "Sold out.";
            const when = `${p.skipped ? "The next restock comes too soon to reach, so aim for the one about" : "Next restock expected about"} <b>${at(p.restock)}</b>${p.ext ? ` (${x.src})` : ""}${p.cyc ? ` ±${Math.max(1, Math.round(p.cyc.err))} min` : ""}.`;
            if (p.after) return `${what} ${when}<br>That's outside your flying hours (${endWord()} ${clock(flyHours(s).end)}), so no take-off is suggested.${seen}`;
            const go = p.leaveIn <= 0.5 ? `<b>Leave now</b>: you'd land ${at(p.landIn)}, ${gapTxt(p.landIn - p.restock)}.` : `<b>Leave at ${at(p.leaveIn)}</b> (${inTxt(p.leaveIn)}) to land at ${at(p.landIn)}, ${gapTxt(p.landIn - p.restock)}.`;
            const od = p.stay ? ` <b>Wait there up to ${p.stay.w} min</b> (about ${Math.max(1, Math.round(p.stay.avg))} on average): <b>${Math.round(p.odds * 100)}%</b> likely you get it, ${Math.round(p.stay.p0 * 100)}% without waiting.` : p.odds != null ? ` <b>${Math.round(p.odds * 100)}%</b> likely it's there then.` : "";
            return `${what} ${when}<br>${go}${od}${p.lastsFor ? ` A restock usually lasts about ${dur(p.lastsFor)}.` : ""}${p.ext && x.interval ? ` Restocks about every ${dur(x.interval)}.` : ""}${seen}${!p.ext && xNext ? ` Outside estimate: ${xNext}.` : ""}`;
          }
          if (p.kind === "there") {
            const here = p.eta < 1, land = here ? "You're there now." : `You land at <b>${at(p.eta)}</b>.`, rs = p.rs;
            const stock = r.it.qty > 0 ? `${qty} in stock.` : "Sold out.";
            if (!rs) return `${stock} ${land}${r.it.qty > 0 ? "" : " No restock estimate for it yet."}`;
            if (rs.due) return `${stock} ${land} A restock is due any time.`;
            const gap = Math.round(rs.min - p.eta), when = `<b>${at(rs.min)}</b> (${rs.src})`;
            if (gap > 0) return `${stock} ${land} Next restock expected about ${when}, ${here ? `in ${dur(rs.min)}` : `${dur(gap)} after you land`}${r.it.qty > 0 ? "." : ": <b>wait there for it</b>."}`;
            return `${stock} ${land} Next restock expected about ${when}, ${dur(-gap)} before you land.`;
          }
          if (p.kind === "lasts") return `${qty} in stock, selling about ${rate}. <b>Leave any time in the next ${dur(Math.max(0, p.leaveBy))}</b> and it should still be there.`;
          if (p.kind === "steady") return `${qty} in stock and not dropping noticeably. <b>Leave any time.</b>`;
          if (p.kind === "open") return `${qty} in stock. No sell rate known for it yet, so it can't be timed.${xNext ? ` Next restock expected about ${xNext}.` : ""}`;
          if (p.kind === "sellsout") return `${qty} left, likely gone around ${at(Math.max(0, p.out))}, before you'd land. No restock time known for this item yet, so the next one can't be timed.`;
          if (p.kind === "miss") return `You'd land too long after the next restock (${at(p.restock)}) and there isn't enough history to time the one after.`;
          if (p.kind === "empty") return `Sold out. No restock time known for this item yet. The log needs to watch it sell out and come back once.`;
          return "No stock history for this item yet.";
        }
        function timingHTML(s) {
          const rows = timingRows(s), h = histInfo();
          if (!rows.length) return `${destHTML(s)}<p class="msg">Nothing profitable in your picked destinations.</p>`;
          return `${destHTML(s)}
            <div class="card"><div class="fg">
              <label for="ttp-land">Land after restock (minutes)<span class="h">Blank = when it's most likely there. Below 0 = land early and wait</span></label><span class="fx"><button type="button" class="stp" data-a="landstep" data-d="-1" aria-label="One minute earlier">−</button><input id="ttp-land" type="number" min="-30" max="60" step="1" data-f="landAfter" placeholder="auto" value="${landSet() == null ? "" : esc(landSet())}"><button type="button" class="stp" data-a="landstep" data-d="1" aria-label="One minute later">+</button></span>
            </div></div>
            <div class="list">${rows.map(r => {
              const on = isDepart(r.code, r.it.id), can = r.p.kind === "timed" && !r.p.after && r.p.leaveIn > 0.5;
              const tag = r.p.kind === "there" ? `<span class="tag here">${r.p.eta < 1 ? "You're here" : "On your way"}</span>` : r.p.kind === "timed" && r.p.after ? '<span class="tag mu">After hours</span>' : r.p.kind === "timed" ? (r.p.leaveIn <= 0.5 ? '<span class="tag live">Leave now</span>' : `<span class="tag here">Leave ${clock(nowSec() + r.p.leaveIn * 60)}</span>`)
                : r.p.kind === "lasts" || r.p.kind === "steady" ? '<span class="tag live">In stock</span>' : r.p.kind === "open" ? '<span class="tag mu">In stock now</span>' : '<span class="tag mu">Can\'t time yet</span>';
              return `<div class="row"><div class="r1"><span class="nm">${flagName(r.code)}${tag}</span><span class="ph">${short(r.perHour)}/hr</span></div>
                <div class="r2">${r.n}× ${esc(r.it.name)}${r.add ? " + " + loadText(r.add) : ""}${trashTag(r.trash)} · <b>${short(r.net)}</b> a trip · costs ${short(r.need)} · ${dur(r.p.ow)} flight</div>
                <div class="r2">${timingText(r, s)}</div>
                ${can || on ? `<div class="acts" style="margin-top:8px"><button type="button" data-a="depart" data-code="${r.code}" data-id="${r.it.id}" class="${on ? "pri" : ""}" aria-pressed="${on}">${on ? "Alert set ✓" : "Alert me when it's time"}</button></div>` : ""}</div>`;
            }).join("")}</div>
            <p class="msg">${timingHours() ? `Flying hours: ${(() => { const f = flyHours(s); return `${f.start - nowSec() < 60 ? "now" : clock(f.start)} to ${endWord()} ${clock(f.end)}`; })()}.` : "Any hour (plan hours are off in ⚙)."}</p>`;
        }
        // Depart alerts: a banner on any Torn page when it's time to leave (only while you're in Torn).
        let depEl = null; const depFired = {};
        function departTick() {
          const list = cfg.departs || [];
          const hide = () => { if (depEl) { depEl.remove(); depEl = null; } };
          if (!list.length || !yata || !items) return hide();
          const w = LS.get("ttp_where", null);
          if (w && w.state !== "home" && Date.now() - w.t < 6 * 36e5) return hide();
          const s = setup(), lead = Number(cfg.departLead) || 0;
          const due = list.map(d => { const it = shop(d.code).find(x => x.id === d.id); return it ? { d, it, p: predict(d.code, it, s, flyWin(d.code, s)) } : null; })
            .filter(x => x && x.p.kind === "timed" && !x.p.after && x.p.leaveIn <= lead).sort((a, b) => a.p.leaveIn - b.p.leaveIn);
          if (!due.length) return hide();
          const x = due[0], key = x.d.code + ":" + x.d.id;
          if (!depEl) {
            depEl = document.createElement("div"); depEl.id = "ttp-depbar"; depEl.setAttribute("role", "status");
            depEl.addEventListener("click", e => { const b = e.target.closest("[data-d]"); if (!b) return; cfg.departs = (cfg.departs || []).filter(d => !(d.code === b.dataset.code && d.id === +b.dataset.id)); save(); hide(); render(); });
            HUB.stack().appendChild(depEl);
          }
          depEl.innerHTML = `<div><b>✈ ${x.p.leaveIn <= 0.5 ? "Leave now" : "Leave " + inTxt(x.p.leaveIn)} for ${esc(COUNTRIES[x.d.code].name)}</b><br><span class="m">Lands ${clock(nowSec() + x.p.landIn * 60)}, ${gapWord(x.p.landIn - x.p.restock)} the ${esc(x.it.name)} restock expected about ${clock(nowSec() + x.p.restock * 60)}.${x.p.stay ? ` Wait there up to ${x.p.stay.w} min.` : ""}</span></div>
            <div class="a"><a class="go" href="${TRAVEL_URL}">Travel agency</a><button type="button" data-d="1" data-code="${x.d.code}" data-id="${x.d.id}">Done</button></div>`;
          if (!(Date.now() - depFired[key] < 45 * 60e3)) { depFired[key] = Date.now(); try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {} depBeep(); }
        }
        let depAudio = null;
        function depBeep() {
          try {
            depAudio = depAudio || new (window.AudioContext || window.webkitAudioContext)();
            const o = depAudio.createOscillator(), g = depAudio.createGain();
            o.frequency.value = 660; g.gain.value = 0.08; o.connect(g); g.connect(depAudio.destination); o.start(); o.stop(depAudio.currentTime + 0.25);
          } catch (e) {}
        }

        // #129 Restock alert: while you wait for a sold-out item, check its stock every minute (the shop page when you're on
        // it, else YATA and Prombot) and ring when it's back: a banner, beeps and, in Torn PDA, a phone notification. A backup
        // notification is booked for its predicted restock, since the checks stop while PDA is closed or the phone is locked.
        const pdaCall = (name, args) => { try { const f = window.flutter_inappwebview; return f && f.callHandler ? Promise.resolve(f.callHandler(name, args)).catch(() => null) : Promise.resolve(null); } catch (e) { return Promise.resolve(null); } };
        const W_HIT = 4129, W_DUE = 4130; // Torn PDA notification ids (0-9999)
        let watch = LS.get("ttp_watch", null), watchBusy = false;
        const watching = (code, id) => !!watch && !watch.hit && !watch.end && watch.code === code && watch.id === id;
        const qtyNow = (code, id) => { const c = yata && yata.stocks[code], x = c && c.stocks && c.stocks.find(y => y.id === id); return x ? Number(x.quantity) || 0 : null; };
        const redraw = () => { try { render(); } catch (e) {} try { drawBar(); } catch (e) {} };
        const bookDue = (ts, toast) => pdaCall("scheduleNotification", { title: `${watch.name}: restock due`, subtitle: `${COUNTRIES[watch.code].name}. Open the shop to check (the hub can't look while Torn PDA is closed).`,
          id: W_DUE, timestamp: Math.round(ts), overwriteID: true, launchNativeToast: !!toast, toastMessage: `Restock alert on for ${watch.name}`, toastColor: "green" });
        // The button for the item a trip waits on (only while it's sold out, or while it's being watched).
        const wBtn = l => {
          const r = l && l.risk, it = r && ((r.wait && r.wait.it) || (r.top && r.top.it)); if (!it || !l.code) return "";
          const on = watching(l.code, it.id); if (!on && qtyNow(l.code, it.id) !== 0) return "";
          return `<div class="acts" style="margin-top:8px"><button type="button" data-a="watch" data-code="${l.code}" data-id="${it.id}" class="${on ? "pri" : ""}" aria-pressed="${on}">${on ? "🔔 Alert on ✓ (tap to stop)" : `🔔 Alert me when ${esc(it.name)} is back`}</button></div>`;
        };
        function toggleWatch(code, id) {
          if (watching(code, id)) return stopWatch();
          const it = shop(code).find(x => x.id === id); if (!it) return;
          if (watch && watch.due && !watch.hit && !watch.end) pdaCall("cancelNotification", { id: W_DUE }); // one item at a time
          const r = nextRestock(code, it), now = Date.now(), ahead = r && !r.due && r.min > 0.5 ? r.min : null;
          watch = { code, id, name: it.name, t0: now, due: ahead != null ? now + ahead * 60e3 : null, until: now + Math.max(90, (ahead || 0) + 45) * 60e3, checked: null };
          LS.set("ttp_watch", watch);
          HUB.beep(); // tapping lets the page make sound later on iPhone; this beep confirms it
          if (watch.due) bookDue(watch.due + 60e3, true);
          redraw(); watchTick(true);
        }
        function stopWatch() {
          if (watch && watch.due && !watch.hit && !watch.end) pdaCall("cancelNotification", { id: W_DUE });
          watch = null; LS.del("ttp_watch"); drawWatch(); redraw();
        }
        function hitWatch(q, how) {
          Object.assign(watch, { hit: Date.now(), q, how }); LS.set("ttp_watch", watch);
          pdaCall("cancelNotification", { id: W_DUE });
          pdaCall("scheduleNotification", { title: `${watch.name} is back in stock`, subtitle: `${COUNTRIES[watch.code].name}: ${q.toLocaleString()} on the shelf`,
            id: W_HIT, timestamp: Date.now() + 3000, overwriteID: true, launchNativeToast: false });
          HUB.beep(); setTimeout(HUB.beep, 450); setTimeout(HUB.beep, 900);
          const old = document.getElementById("tah-bn-ttp-watch"); if (old) old.remove(); // redrawn green
          redraw();
        }
        async function watchTick(force) {
          if (!watch) return drawWatch();
          const now = Date.now();
          if ((watch.hit || watch.end) && now - (watch.hit || watch.end) > 30 * 60e3) { watch = null; LS.del("ttp_watch"); return drawWatch(); }
          if (!watch.hit && !watch.end && now > watch.until) { watch.end = now; LS.set("ttp_watch", watch); pdaCall("cancelNotification", { id: W_DUE }); redraw(); }
          if (watch.hit || watch.end || watchBusy || (!force && document.visibilityState === "hidden")) return drawWatch();
          watchBusy = true;
          try {
            const w0 = watch; let q = null, how = "";
            const w = where();
            if (w.state === "abroad" && w.code === w0.code) { const got = syncPageStock(w0.code); if (got && got.has(w0.id)) { q = got.get(w0.id); how = "seen on the shop page"; } }
            if (!(q > 0)) {
              await loadYata(true).catch(() => {});
              const c = yata && yata.stocks[w0.code], up = c ? secs(c.update) : 0, y = qtyNow(w0.code, w0.id);
              if (y > 0 && up * 1000 >= w0.t0 - 30e3) { q = y; how = `reported ${clock(up)}`; } // only a reading taken after you started watching
            }
            if (watch !== w0) return; // stopped or changed while checking
            watch.checked = Date.now();
            if (q > 0) hitWatch(q, how);
            else if (watch.due && Date.now() > watch.due + 60e3) { // past the predicted restock and not back: try again in 15 minutes
              const next = Date.now() + 15 * 60e3;
              if (next < watch.until) { watch.due = next - 60e3; bookDue(next, false); }
            }
            LS.set("ttp_watch", watch);
          } finally { watchBusy = false; drawWatch(); }
        }
        function drawWatch() {
          if (!watch || !COUNTRIES[watch.code]) return HUB.banner("ttp-watch", null);
          const nm = esc(watch.name), cn = esc(COUNTRIES[watch.code].name);
          const html = watch.hit ? `<span class="t"><b>🔔 ${nm} is back in ${cn}</b><small>${Number(watch.q).toLocaleString()} in stock, ${esc(watch.how || "")}.</small></span>`
            : watch.end ? `<span class="t"><b>Stopped watching ${nm}</b><small>Not back in ${cn} after ${dur((watch.end - watch.t0) / 60e3)}.</small></span>`
            : `<span class="t"><b>🔔 Watching ${nm} in ${cn}</b><small>${watch.due ? `Due about ${clock(watch.due / 1000)}. ` : ""}Checks every minute while Torn PDA is open${watch.checked ? ` (last ${clock(watch.checked / 1000)})` : ""}. ✕ stops it.</small></span>`;
          HUB.banner("ttp-watch", html, { kind: watch.hit ? "loot" : "", onDismiss: () => { if (watch && watch.due && !watch.hit && !watch.end) pdaCall("cancelNotification", { id: W_DUE }); watch = null; LS.del("ttp_watch"); redraw(); } });
        }

        // ---------- Model ----------
        // #157 Cash: Max cash per trip for every trip; blank = no limit (you take what the trip needs). Only the
        // foreign shop (`atShop`, where you're buying now) stops at your cash on hand when the setting is blank.
        // Everything you take abroad uses a travel slot (Torn, June 2026), so loads get that many fewer. In the shop abroad
        // the page's own count of free slots already has it (`pageCap`).
        function bringSlots() { return (cfg.bring || []).reduce((t, b) => t + b.n, 0); }
        function setup(atShop, pageCap) {
          const p = (me && me.perks) || (meLast && meLast.perks);
          const method = cfg.method === "auto" ? (p ? p.method : "standard") : cfg.method;
          const book = cfg.book === "auto" ? !!(p && p.book) : cfg.book === "on";
          let general = METHODS[method].base + (p ? p.bonus : 0);
          let flower = p ? p.flower : 0, plushie = p ? p.plushie : 0;
          if (cfg.special !== "auto") { flower = cfg.special === "flower" ? 5 : 0; plushie = cfg.special === "plushie" ? 5 : 0; }
          if (cfg.capOverride !== "" && Number(cfg.capOverride) > 0) general = Number(cfg.capOverride);
          if (cfg.tourism) general *= 2;
          const bring = atShop && pageCap ? 0 : bringSlots();
          general = Math.max(0, general - bring);
          const cash = cfg.maxCash !== "" && Number(cfg.maxCash) >= 0 ? Number(cfg.maxCash) : atShop && me && me.cash != null ? me.cash : Infinity;
          return { method, book, general, flower, plushie, cash, bring, mult: METHODS[method].mult * (book ? BOOK_MULT : 1) };
        }
        // #63 Your real flight times: each flight's length (departed -> landing, from the travel data) per destination, travel
        // method and book, return flights included. With 2+ flights the median replaces the table's time (flights vary about 3%).
        let flights = LS.get("ttp_flights", {}) || {}; // { "uae:airstrip:0": [[departed, seconds], ...] }
        const flKey = (code, method, book) => `${code}:${method}:${book ? 1 : 0}`;
        const flCache = new Map();
        function flightStat(code, method, book) {
          const k = flKey(code, method, book); if (flCache.has(k)) return flCache.get(k);
          const a = (flights[k] || []).map(x => x[1]);
          const r = a.length >= 2 ? { min: median(a) / 60, n: a.length, lo: Math.min(...a) / 60, hi: Math.max(...a) / 60 } : null;
          flCache.set(k, r); return r;
        }
        const METHOD_OF = m => /air/i.test(m) ? "airstrip" : /priv|wlt/i.test(m) ? "private" : /bus/i.test(m) ? "business" : /stand/i.test(m) ? "standard" : null;
        function recordFlight(t) {
          if (!t || !(Number(t.departed) > 0) || !(Number(t.timestamp) > Number(t.departed))) return;
          const dest = String(t.destination || "").toLowerCase(), dep = Number(t.departed), sec = Number(t.timestamp) - dep;
          let code = DEST_CODE[dest];
          if (!code && /torn/.test(dest)) { const la = LS.get("ttp_lastabroad", null); if (la && dep - la.t > -900 && dep - la.t < 2 * 86400) code = la.code; } // a flight home
          if (!code || sec < 10 * 60 || sec > 8 * 3600) return;
          const s0 = setup(), k = flKey(code, METHOD_OF(t.method || "") || s0.method, s0.book), a = flights[k] || (flights[k] = []);
          if (a.some(x => x[0] === dep)) return;
          a.push([dep, sec]); if (a.length > 20) a.splice(0, a.length - 20);
          flCache.clear(); LS.set("ttp_flights", flights);
        }
        const oneWay = (code, s) => { const f = s.method && flightStat(code, s.method, !!s.book); return Math.max(1, Math.round(f ? f.min : COUNTRIES[code].min * s.mult)); };
        function flightsNote(s) {
          const xs = Object.keys(COUNTRIES).map(c => [c, flightStat(c, s.method, !!s.book)]).filter(x => x[1]);
          return xs.length ? `Your flights: ${xs.map(([c, f]) => `${COUNTRIES[c].flag} ${dur(f.min)} (${f.n})`).join(", ")}` : "Flight times: the table, until it has seen 2 of your flights to a country";
        }
        const tripMin = (code, s) => 2 * oneWay(code, s) + Number(cfg.transfer || 0);
        function ticketCost(code, s) {
          if (s.method === "standard") return COUNTRIES[code].ticket;
          if (s.method === "business") { const bct = items && Object.entries(items.map).find(([, v]) => v[0] === "Business Class Ticket"); return bct ? bct[1][2] : 0; }
          return 0;
        }
        // What a city shop in Torn pays for an item (fixed price, no fee, no waiting for a buyer).
        // Torn's item list gives some items a sell price even though no shop takes them: no city shop buys drugs (checked in
        // game for Xanax; the wiki lists no shop or sell price for Opium and the other drugs).
        const NO_SHOP = new Set(["xanax"]);
        const npcOf = id => { const m = items && items.map[id]; return m && m[1] !== "Drug" && !NO_SHOP.has(String(m[0]).toLowerCase()) ? Number(m[3]) || 0 : 0; };
        // How an item is valued: "best" = whichever pays more, the Item Market (after your fee) or a city shop;
        // "npc" = shop price only; "market" = market only.
        let saleMode = "best";
        const withMode = (m, fn) => { const old = saleMode; saleMode = m; try { return fn(); } finally { saleMode = old; } };
        // Which shop in Torn buys each contraband item (Torn wiki, Nov 2026). "Nikeh?" = not stated on the wiki;
        // a guess from Nikeh's own description, which asks for "exotic ingredients".
        const SHOP_FOR = { "natural pearls": "Jewelry Store", "ambergris lump": "Jewelry Store", "uncut diamonds": "Jewelry Store",
          "insulin": "Pharmacy", "ephedrine powder": "Pharmacy", "ergotamine ampoule": "Pharmacy", "safrole oil": "Pharmacy",
          "bearer bond": "Pawn Shop", "counterfeit manga": "Pawn Shop",
          "pangolin scales": "Nikeh", "tiger bone powder": "Nikeh", "whale meat": "Nikeh",
          "bear gall": "Nikeh?", "shark fin": "Nikeh?", "turtle shell": "Nikeh?" };
        const shopOfName = n => SHOP_FOR[String(n || "").toLowerCase()] || "";
        // Nikeh Performance only opens after the Sports Administration course. edu.nikeh: true/false, or edu null = not known.
        // Nikeh unlocked? Your Settings choice if you've made one, otherwise your education (unknown = yes).
        const nikehOn = () => cfg.nikeh != null ? !!cfg.nikeh : !(edu && edu.nikeh === false);
        const lockedName = n => /^Nikeh/.test(shopOfName(n)) && !nikehOn();
        const shopLocked = it => lockedName(it.name);
        const npcUse = id => (items && items.map[id] && lockedName(items.map[id][0]) ? 0 : npcOf(id)); // a shop you can't enter pays nothing
        // The Item Market price after its fee.
        const mktNet = id => (liveP(id) || (items && items.map[id] ? items.map[id][2] : 0)) * (1 - (Number(cfg.tax) || 0) / 100);
        // Sold at your bazaar price: it pays more than the Item Market after its fee, and the city shop isn't better.
        const bzUsed = id => !!cfg.sellBaz && bzP(id) > mktNet(id) && !viaShop(id);
        const sellOf = id => {
          if (saleMode === "npc") return npcOf(id);
          let mkt = mktNet(id);
          // Sell through my bazaar: what it sells for there, with no market fee (bzP), when that pays more.
          const bz = cfg.sellBaz ? bzP(id) : 0;
          if (bz > mkt) mkt = bz;
          return saleMode === "best" && cfg.shopSale !== false ? Math.max(mkt, npcUse(id)) : mkt;
        };
        const viaShop = id => saleMode !== "market" && cfg.shopSale !== false && npcUse(id) > 0 && npcUse(id) >= withMode("market", () => sellOf(id));
        const ageMin = code => yata && yata.stocks[code] && yata.stocks[code].update ? (Date.now() / 1000 - yata.stocks[code].update) / 60 : null;

        // All shop items in a country with your numbers.
        // Drawing a page asks for the same country lists thousands of times: within one calculation they're kept (shopM).
        let shopM = null;
        const oneCalc = fn => { if (shopM) return fn(); shopM = new Map(); try { return fn(); } finally { shopM = null; } };
        function shop(code) {
          if (!shopM) return shopList(code);
          const k = code + saleMode; let l = shopM.get(k); if (!l) shopM.set(k, l = shopList(code)); return l;
        }
        function shopList(code) {
          const st = yata && yata.stocks[code] && yata.stocks[code].stocks || [];
          return st.map(s => {
            const info = items && items.map[s.id];
            const type = info ? info[1] : "";
            const sell = sellOf(s.id), feed = Number(s.cost) || 0, tb = tornBM(s.id, code);
            const cost = tb && tb[0] && (!feed || (tb[0] > feed / 2 && tb[0] < feed * 2)) ? tb[0] : feed; // #161
            return { id: s.id, name: s.name || (info && info[0]) || ("Item " + s.id), type, group: groupOf(type), qty: Number(s.quantity) || 0, cost, sell, unit: sell - cost, live: liveP(s.id) > 0, shop: viaShop(s.id), bms: tb && tb[1] || 0, tornCost: cost !== feed };
          });
        }
        const usable = it => cfg.types[it.group] && !cfg.blacklist.includes(it.id) && it.cost > 0 && it.sell > 0;

        // Best load for one trip: fill flower/plushie bonus slots first, then general slots, within stock and cash.
        function loadout(code, s, onlyId, exclude) {
          const soon = new Set(); // #125 sold out now, but predictably back by the time you land or within your wait
          // A trip for one item (onlyId) still fills your Flower / Toy Shop special slots with flowers (or plushies), as any
          // trip can (Alan, Dec 28: flowers looked best only because they got 5 more slots than everything else).
          const side = it => onlyId != null && it.id !== onlyId && ((it.group === "flower" && s.flower > 0) || (it.group === "plushie" && s.plushie > 0));
          const pool = shop(code).filter(it => usable(it) && it.unit > 0 && (onlyId == null || it.id === onlyId || side(it)) && !(exclude && exclude.has(it.id)) && (!cfg.respectStock || it.qty > 0 || (backSoon(code, it, s) && soon.add(it.id))));
          const tryOrder = (order, extra) => {
            let gen = s.general + (extra || 0), fl = s.flower, pl = s.plushie, cash = s.cash; const picks = [];
            for (const it of [...pool].sort(order)) {
              const stock = cfg.respectStock && !soon.has(it.id) ? it.qty : restockSize(code, it);
              const special = it.group === "flower" ? fl : it.group === "plushie" ? pl : 0;
              const n = Math.min(stock, special + (side(it) ? 0 : gen), it.cost > 0 ? Math.floor(cash / it.cost) : Infinity);
              if (n <= 0) continue;
              const fromSpecial = Math.min(n, special);
              if (it.group === "flower") fl -= fromSpecial; else if (it.group === "plushie") pl -= fromSpecial;
              gen -= n - fromSpecial; cash -= n * it.cost;
              picks.push({ it, n });
              if (gen <= 0 && fl <= 0 && pl <= 0) break;
            }
            const profit = picks.reduce((t, p) => t + p.n * p.it.unit, 0);
            return { picks, profit, spend: picks.reduce((t, p) => t + p.n * p.it.cost, 0), gen };
          };
          const fill = extra => { const a = tryOrder((x, y) => y.unit - x.unit, extra), b = tryOrder((x, y) => y.unit / y.cost - x.unit / x.cost, extra); return b.profit > a.profit ? b : a; };
          let best = fill(0);
          // ⚙ You bring: trashing it at the shop frees its slot. Worth it when the extra units earn more than a new one costs.
          if (s.bring > 0 && best.gen <= 0 && best.picks.length) {
            const units = bringLoss(code); let acc = 0, top = null;
            for (let k = 1; k <= Math.min(units.length, 5); k++) {
              acc += units[k - 1].loss; const f = fill(k), gain = f.profit - best.profit;
              if (gain - acc > (top ? top.gain - top.cost : 0)) top = { f, k, gain, cost: acc };
              if (f.gen > 0) break; // nothing left to put in more slots
            }
            if (top) {
              const was = new Map(best.picks.map(p => [p.it.id, p.n]));
              const more = top.f.picks.map(p => ({ it: p.it, n: p.n - (was.get(p.it.id) || 0) })).filter(p => p.n > 0);
              best = Object.assign(top.f, { profit: top.f.profit - top.cost, trash: { k: top.k, gain: top.gain, cost: top.cost, who: units.slice(0, top.k), more } });
            }
          }
          const ticket = ticketCost(code, s), mins = tripMin(code, s);
          const net = best.profit - ticket;
          return Object.assign(best, { code, ticket, net, mins, perHour: net / (mins / 60), units: best.picks.reduce((t, p) => t + p.n, 0) });
        }
        const enabledCountries = () => Object.keys(COUNTRIES).filter(c => cfg.countries[c]);
        // Trips leaving Torn now, best first (by expected profit per hour in Safe mode).
        const trips = s => oneCalc(() => trips0(s));
        function trips0(s) { return enabledCountries().map(c => withOut(withRisk(loadout(c, s), s, 0), s)).sort((a, b) => valHour(b) - valHour(a)); }

        // Work something out as if every item were in stock (for showing what a sold-out item would make).
        const anyStock = fn => { const rs = cfg.respectStock; cfg.respectStock = false; try { return fn(); } finally { cfg.respectStock = rs; } };
        // Every item every picked country sells, in four groups: buyable now, sold out, more than your cash,
        // and not worth it (loses money, type switched off, hidden, or no price known).
        function itemRows(s, codes) {
          // Compared on your general slots only: the special slots take flowers (or plushies) on any trip (sideLine).
          s = s.flower || s.plushie ? Object.assign({}, s, { flower: 0, plushie: 0 }) : s;
          const rows = [], rich = Object.assign({}, s, { cash: Infinity });
          // Types switched off in Settings (e.g. weapons & armor) are left out completely.
          (codes || enabledCountries()).forEach(c => shop(c).filter(it => it.cost > 0 && cfg.types[it.group]).forEach(it => {
            const out = it.qty <= 0, base = { it, code: c, out };
            const why = !cfg.types[it.group] ? "type" : cfg.blacklist.includes(it.id) ? "hidden" : !(it.sell > 0) ? "noprice" : it.unit <= 0 ? "loss" : "";
            if (why === "loss" && cfg.hideLoss) return;
            if (why) return rows.push(Object.assign(base, { g: 3, why, n: 0, perHour: it.unit }));
            const get = st => out ? anyStock(() => loadout(c, st, it.id)) : loadout(c, st, it.id);
            let l = get(s), g = out ? 1 : 0;
            if (!l.units) { l = get(rich); g = 2; }                 // can't afford even one: show the full load
            if (!l.units || l.net <= 0) return cfg.hideLoss ? undefined : rows.push(Object.assign(base, { g: 3, why: "loss", n: 0, perHour: it.unit }));
            rows.push(Object.assign(base, { g, n: l.units, net: l.net, perHour: l.perHour, mins: l.mins, need: l.spend + l.ticket }));
          }));
          return rows.sort((a, b) => a.g - b.g || b.perHour - a.perHour);
        }

        // ---- Exports: take items out of Torn and sell them to the shop abroad that stocks them ----
        // Torn's rule (wiki, Travel): shops abroad buy back what they sell. A Black Market (drugs and contraband)
        // pays its current price; every other shop pays 75% of its price. Everything you take uses a travel slot.
        const CONTRABAND = new Set(["obsidian point", "bearer bond", "insulin", "bear gall", "quartz point", "shark fin", "turtle shell", "basalt point", "chert point", "patagonian fossil", "meteorite fragment", "chalcedony point", "ephedrine powder", "safrole oil", "ergotamine ampoule", "counterfeit manga", "whale meat", "tiger bone powder", "pangolin scales", "ambergris lump", "natural pearls", "uncut diamonds", "quartzite point"]);
        // Torn's Traveling 2.0 announcement: cars, Halloween Baskets, parcels, presents and suitcases can't be
        // taken abroad (suitcases add their slots automatically), so they are never offered as exports.
        const noExport = it => it.type === "Car" || /suitcase|halloween basket|parcel|\bpresent\b/i.test(String(it.name || ""));
        const isBlack = it => it.type === "Drug" || CONTRABAND.has(String(it.name || "").toLowerCase());
        const tornPrice = id => liveP(id) || (items && items.map[id] ? Number(items.map[id][2]) || 0 : 0); // what it costs to buy in Torn
        const nameOf = id => (items && items.map[id] ? items.map[id][0] : "Item " + id);
        // ⚙ You bring, one entry per unit, cheapest to lose first: a new one at Torn's price, less what this country's shop pays
        // for it (shops abroad buy back what they sell). No price known = never trashed.
        function bringLoss(code) {
          const out = [];
          (cfg.bring || []).forEach(b => {
            const price = tornPrice(b.id); if (!(price > 0)) return;
            const it = shop(code).find(x => x.id === b.id), back = it ? (isBlack(it) ? it.bms || it.cost : Math.floor(it.cost * 0.75)) : 0;
            for (let i = 0; i < b.n; i++) out.push({ id: b.id, loss: Math.max(0, price - back), back });
          });
          return out.sort((a, b) => a.loss - b.loss);
        }
        // "your Morphine", "2× Morphine", "Morphine and Blood Bag : A+".
        function bringNames(who) {
          const m = new Map(); who.forEach(u => m.set(u.id, (m.get(u.id) || 0) + 1));
          return (who.length === 1 ? "your " : "") + [...m].map(([id, n]) => `${n > 1 ? n + "× " : ""}${esc(nameOf(id))}`).join(" and ");
        }
        const sells = t => t.who.some(u => u.back > 0);
        const moreTxt = t => t.more.map(p => `${p.n} more ${esc(p.it.name)}`).join(" + ") || `${t.k} more`;
        const trashTag = t => t ? ` (${sells(t) ? "sell" : "trash"} ${bringNames(t.who)})` : "";
        function trashLine(l) {
          const t = l && l.trash; if (!t) return "";
          return `<div class="r2">🗑 ${sells(t) ? "Sell" : "Trash"} ${bringNames(t.who)} ${sells(t) ? "to" : "at"} the shop and buy ${moreTxt(t)}: <b>+${short(t.gain - t.cost)}</b> after replacing ${t.k > 1 ? "them" : "it"}</div>`;
        }
        // Each row: buy on the Item Market in Torn, carry out, sell to the shop abroad. `alt` = another country
        // that sells the item cheaper than Torn's market right now (needs a trip there first to bring it home).
        // The Item Market's real listings for an item, if looked up in the last 15 minutes: [[price, amount], …].
        const BOOK_MIN = 5; // cheap listings under a shop's buy-back price don't last: trust a check for 5 minutes
        const liveBook = id => (live[id] && live[id].book && Date.now() - live[id].ts < BOOK_MIN * 60e3 ? live[id].book : null);
        // Each row: buy on the Item Market in Torn, carry out, sell to the shop abroad.
        //  - With the real listings (after a refresh): walks them cheapest first and only counts units that cost less
        //    than the shop pays, so one cheap listing can't make a whole load look profitable.
        //  - Without them: an estimate from the item's market value, flagged `est` and never counted in a trip.
        // `alt` = another country selling the item cheaper than Torn's market (needs a trip there first).
        function exportRows(s, codes) {
          const rows = [], all = Object.keys(COUNTRIES);
          (codes || enabledCountries()).forEach(c => shop(c).filter(it => it.cost > 0 && !noExport(it) && cfg.types[it.group] && !cfg.blacklist.includes(it.id)).forEach(it => {
            const black = isBlack(it), pays = black ? it.bms || it.cost : Math.floor(it.cost * 0.75), book = liveBook(it.id);
            const cap = s.general + (it.group === "flower" ? s.flower : 0) + (it.group === "plushie" ? s.plushie : 0);
            const cash = isFinite(s.cash) ? Math.max(0, s.cash - ticketCost(c, s)) : Infinity;
            let mkt, each, n, need, profit, short = false, est = !book, avail = null, used = 0, thin = false;
            if (book) {
              let cost = 0, got = 0; avail = 0;
              for (const [p, a] of book) {
                if (p >= pays) break;
                avail += a;
                const take = Math.min(a, cap - got, Math.floor((cash - cost) / p));
                if (take > 0) { got += take; cost += take * p; used++; }
              }
              short = avail > 0 && got === 0;                    // some pay, but you can't afford one
              // Without its cheapest listing, does it still pay? If not, it rests on one listing: shown, never counted.
              let c2 = 0, g2 = 0;
              for (const [p, a] of book.slice(1)) { if (p >= pays) break; const t = Math.min(a, cap - g2, Math.floor((cash - c2) / p)); if (t > 0) { g2 += t; c2 += t * p; } }
              thin = got > 0 && g2 * pays - c2 <= 0;
              n = got; need = cost; profit = got * pays - cost;
              mkt = got ? Math.round(cost / got) : book[0][0];   // what you'd really pay per item
              each = got ? Math.round(profit / got) : pays - book[0][0];
              if (short) { n = Math.min(cap, avail); need = n * book[0][0]; profit = 0; }
            } else {
              mkt = tornPrice(it.id);
              each = mkt > 0 ? pays - mkt : -Infinity;
              const can = each > 0 ? Math.min(cap, Math.floor(cash / mkt)) : 0;
              n = can > 0 ? can : cap; short = each > 0 && can <= 0;
              profit = each > 0 ? n * each : 0; need = each > 0 ? n * mkt : 0;
            }
            let alt = null;
            all.forEach(o => { if (o === c) return; const x = shop(o).find(y => y.id === it.id); if (x && x.qty > 0 && x.cost > 0 && x.cost < pays && (!(mkt > 0) || x.cost < mkt) && (!alt || x.cost < alt.price)) alt = { price: x.cost, from: o }; });
            if (!(mkt > 0) && !alt) return;                       // no Torn price known: nothing to say
            rows.push({ it, code: c, black, pays, mkt, each, alt, cap, n, short, est, avail, used, thin, checked: book ? live[it.id].ts : 0, profit, need, mins: tripMin(c, s) });
          }));
          // Order: checked and pays; pays on paper (unchecked); more than your cash; only from another country; loses money.
          const grp = r => r.each > 0 ? (r.short ? 2 : r.est || r.thin ? 1 : 0) : r.alt ? 3 : 4;
          return rows.sort((a, b) => grp(a) - grp(b) || b.profit - a.profit || (b.alt ? b.pays - b.alt.price : 0) - (a.alt ? a.pays - a.alt.price : 0) || b.each - a.each);
        }
        // The best thing to buy on the market and sell at this destination on the way out (null if nothing pays).
        function bestExport(code, s) { return exportRows(s, [code]).find(r => r.each > 0 && !r.short && !r.est && !r.thin) || null; }
        // No export for the country you're already in or flying to: it's too late to buy anything for that flight.
        const withOut = (l, s) => { l.out = cfg.exports === false || etaMin(l.code) != null ? null : bestExport(l.code, s); return l; };
        const outLine = l => {
          if (cfg.exports === false || !l.out) return "";
          const o = l.out, ago = o.checked ? Math.max(0, Math.round((Date.now() - o.checked) / 60e3)) : null;
          const from = o.used ? `${o.used} listing${o.used > 1 ? "s" : ""}, ` : "";
          return `<div class="r2 xo">Export: take ${o.n}× ${esc(o.it.name)} from the market (${from}${short(o.need)}${ago != null ? `, checked ${ago < 1 ? "just now" : ago + "m ago"}` : ""}), sell there for <b>+${short(o.profit)}</b>. Buy only if the market still has them under ${money(o.pays)}.</div>`;
        };

        // Where you are: in Torn, abroad, or flying (and when you could next leave Torn).
        function where() {
          const t = me && me.travel, st = me && me.status;
          const now = Date.now() / 1000;
          const code = t && DEST_CODE[String(t.destination || "").toLowerCase()];
          if (t && t.time_left > 0) {
            // time_left counts from when it was read, not from now; once it's up, you've landed.
            const landAt = (me.fetched || Date.now()) / 1000 + t.time_left;
            if (landAt > now) return code ? { state: "outbound", code, landAt } : { state: "returning", landAt };
            return code ? { state: "abroad", code } : { state: "home" };
          }
          const ss = String((st && st.state) || "");
          const here = /abroad|hospital/i.test(ss) ? placeIn(st.description) : null; // "In Cayman Islands", "In a Caymanian hospital for 12 mins"
          if (here) return { state: "abroad", code: here };
          // Your destination stays the country until you fly home (then it says Torn), in hospital there too.
          if (code && (!st || !/okay|jail|federal/i.test(ss))) return { state: "abroad", code };
          // The API says home but Torn's page says abroad: the country you last flew to (seen in the last 12 h).
          const la = document.body && document.body.dataset.abroad === "true" ? LS.get("ttp_lastabroad", null) : null;
          if (la && COUNTRIES[la.code] && now - la.t < 12 * 3600) return { state: "abroad", code: la.code, guess: true };
          return { state: "home" };
        }
        const PLACE = [["cayman", "cay"], ["mexic", "mex"], ["canad", "can"], ["hawaii", "haw"], ["british", "uni"], ["united kingdom", "uni"], ["argentin", "arg"],
          ["swiss", "swi"], ["switzerland", "swi"], ["japan", "jap"], ["chinese", "chi"], ["china", "chi"], ["emirat", "uae"], ["uae", "uae"], ["south africa", "sou"]];
        const placeIn = d => { d = String(d || "").toLowerCase(); const m = PLACE.find(([k]) => d.includes(k)); return m ? m[1] : null; };

        // Dec 22: the "Fly until" time is when the last trip lands back in Torn (default), or, with "Last trip lands"
        // set to Abroad, when it lands abroad: you fly home after that (overnight, say) and sell when you're back.
        const endsAbroad = () => cfg.untilAbroad === true || cfg.untilAbroad === "1";
        const endWord = () => endsAbroad() ? "land abroad by" : "home by";
        // Flying hours: from when you can next take off (now, your "From" time, or when you're back home) until
        // the "Fly until" time. Same rules as the plan below.
        function flyHours(s, anyTime) { // anyTime: ignore the "From" time (you still can't leave before you're home)
          const w = where(), now = Date.now() / 1000;
          let start = now;
          if (w.state === "outbound" || w.state === "abroad") start = (w.state === "outbound" ? w.landAt : now) + (oneWay(w.code, s) + Number(cfg.transfer || 0)) * 60;
          else if (w.state === "returning") start = w.landAt;
          const at = (hhmm, after) => {
            const [hh, mm] = String(hhmm).split(":").map(Number);
            const d = new Date();
            if (cfg.tct) d.setUTCHours(hh, mm, 0, 0); else d.setHours(hh, mm, 0, 0);
            let t = d.getTime() / 1000;
            while (t <= after) t += 86400;
            return t;
          };
          if (!anyTime && cfg.from && /^\d{1,2}:\d{2}$/.test(cfg.from)) { const f = at(cfg.from, now - 60); if (f - now < 20 * 3600) start = Math.max(start, f); }
          return { start, end: at(cfg.until || "23:00", start) };
        }
        // Take-off window in minutes from now. The Timing tab and its alerts follow your plan hours unless that is
        // switched off in Settings; the Plan itself always does (strict).
        const timingHours = () => cfg.timingHours !== false;
        const flyWin = (code, s, strict) => {
          const any = !strict && !timingHours(), f = flyHours(s, any), now = Date.now() / 1000;
          return { min: Math.max(0, (f.start - now) / 60), max: any ? Infinity : (f.end - now) / 60 - (endsAbroad() ? oneWay(code, s) : tripMin(code, s)) };
        };

        // Plan: the most profit you can make before your end time, coming back to Torn (or with the last trip landing
        // abroad by then, if you chose that: its flight home and the time after your end time don't count against it).
        // Nothing likely enough anywhere? Then the best of what's at least 50% likely, rather than an empty plan.
        const plan = s => oneCalc(() => { const p = plan0(s, sureMin()); if (p.steps.length || !safe() || sureMin() <= 0.5) return p;
          const q = plan0(s, 0.5); return q.steps.length ? Object.assign(q, { loose: true }) : p; });
        function plan0(s, SURE) {
          const w = where(), now = Date.now() / 1000;
          const steps = [];
          const cycCache = new Map();
          const cyc = (code, it) => {
            const k = code + ":" + it.id; if (cycCache.has(k)) return cycCache.get(k);
            let r = null;
            const nr = nextRestock(code, it), tr = trend(code, it.id), x = outside(code, it.id), rg = regularity(code, it.id);
            const C = (x && x.interval) || (tr && tr.wait != null && tr.sellMin ? tr.wait + tr.sellMin : null);
            const hn = nr && nr.cyc ? cycNext(code, it.id, 0) : null, hc = hn && hiddenCycle(code, it.id);
            if (hc) { // #164 a hidden cycle: land a little before each predicted restock and wait (see pAt and waitPlan)
              const L = lasts(code, it, hc.P);
              r = { R1: now + hn.min * 60, C: hc.P * 60, D: Math.max(3, Math.min(hc.P * 0.9, L ? L.min : 5)) * 60, Dsrc: L ? L.src : "guess", k: 3, hidden: true, k1: hn.k, hc };
            }
            else if (nr && nr.min != null && C && C >= 30 && !(rg && rg.label === "irregular")) { // #105 an irregular item can't be projected hours ahead
              const L = lasts(code, it, C);
              r = { R1: now + nr.min * 60, C: C * 60, D: Math.max(3, Math.min(C * 0.9, L.min)) * 60, Dsrc: L.src, k: rg && rg.label === "fairly steady" ? 1.5 : 3,
                steady: !!(rg && rg.label === "steady" && predictable(code, it)) };
            }
            cycCache.set(k, r); return r;
          };
          const pAt = (cy, T, base) => {
            if (cy.hidden) return base; // #164 it sells out within minutes: only a wait for the restock (waitPlan) counts
            const j = Math.floor((T - cy.R1) / cy.C), since = T - (cy.R1 + j * cy.C);
            // #157 A trip landing just after a restock of a steady item your log predicts well (Bearer Bonds) keeps that
            // restock's odds however far ahead: you time it from the latest restock when you go. Others fade to the usual odds.
            const timed = cy.steady && since / 60 <= Math.max(2, landAfter()) + 1;
            const w = timed ? 1 : Math.exp(-Math.max(0, j) / (cy.k || 3)), aim = restockOdds(since / 60, cy.D / 60, cy.Dsrc === "guess");
            return Math.max(0, Math.min(1, base + (aim - base) * w));
          };
          // The best odds you can get by timing an item from the moment it sells out, and how long after its usual restock that is.
          const tpCache = new Map();
          const timedPeak = (code, it, n) => {
            const k = code + ":" + it.id + ":" + n; if (tpCache.has(k)) return tpCache.get(k);
            const tr = trend(code, it.id), E = minNow() + 0.01; let r = null, top = 0;
            if (tr && tr.wait != null) for (let d = Math.max(10, Math.ceil(oneWay(code, s) / 5) * 5), end = (tr.waitHi || tr.wait) + (tr.sellMin || 0); d <= end; d += 5) {
              const o = sinceOut(code, it, n, E, E + d); if (o && o.p > top + 0.02) { top = o.p; r = { p: o.p, after: d - tr.wait }; } }
            tpCache.set(k, r); return r;
          };
          const nextLand = (cy, earliest, code, it) => {
            if (cy.hidden) { // #164 land early by each restock's own error, and only as far ahead as the cycle can be trusted
              for (let j = 0, k = cy.k1; k <= cy.hc.K; j++, k++) { const R = cy.R1 + j * cy.C, land = R - cycEarly(cy.hc.errK[k]) * 60; if (land >= earliest) return { land, restock: R }; }
              return null;
            }
            if (landSet() == null) { // #171 the landing in the next cycle that earns the most per minute at its odds
              const need = fullNeed(code, it, s), m0 = (earliest - now) / 60, len = 2 * oneWay(code, s); let b = null;
              for (let d = 10; d <= Math.min(cy.C / 60 * 1.1, 600); d += 10) { const p = landOdds(code, it, need, m0 + d); if (p == null) break; if (p >= SURE && (!b || p / (len + d) > b.v)) b = { v: p / (len + d), d }; }
              const tp = cy.steady ? timedPeak(code, it, need) : null; // #157
              if (tp && tp.p >= SURE) { const L1 = cy.R1 + tp.after * 60, j = Math.max(0, Math.ceil((earliest - L1) / cy.C)), land = L1 + j * cy.C, d = (land - earliest) / 60;
                if ((land - cy.R1) / 60 > 60 && (!b || tp.p / (len + d) > b.v)) return { land, restock: cy.R1 + j * cy.C }; }
              if (b) { const land = earliest + b.d * 60, j = Math.max(0, Math.floor((land + 300 - cy.R1) / cy.C)); return { land, restock: cy.R1 + j * cy.C }; }
              if (landOdds(code, it, need, m0) != null) return null;
            }
            const j = Math.max(0, Math.ceil((earliest - cy.R1 - landAfter() * 60) / cy.C)); return { land: cy.R1 + j * cy.C + landAfter() * 60, restock: cy.R1 + j * cy.C };
          };
          // #126 Consistent plan: a trip only buys items at least SURE likely to be there when you land, or after a
          // planned wait at the shop (#125). The most valuable item leads only when it's likely; otherwise the trip is
          // planned around what is, so there's no "if it's gone, buy this instead" to work out at the shop.
          // Odds for one item: live stock for a trip leaving within 45 min; later, its restock pattern, else its
          // in-stock share. A wait at the shop counts when it lifts the odds.
          const itemOdds = (code, it, n, dep) => {
            const leaveIn = Math.max(0, (dep - now) / 60);
            if (leaveIn <= 45) {
              const c = chance(code, it, n, s, leaveIn);
              const w = c.p < SURE ? waitPlan(code, it, n, s, c, c.eta != null ? c.eta : leaveIn + oneWay(code, s)) : null;
              return w && w.p > c.p ? { p: w.p, c, w } : { p: c.p, c };
            }
            const T = dep + oneWay(code, s) * 60, c0 = chance(code, it, n, s, leaveIn), cy = cyc(code, it);
            let c = c0;
            if (cy && c0.why === "log" && !cy.hidden) {
              // #157 A trip timed to a later restock of a steady item (Bearer Bonds) keeps the odds of timing it from a fresh
              // sell-out, however far ahead: that's what you'll do when you go. Any other landing gets its odds as seen from now.
              const tp = cy.steady ? timedPeak(code, it, n) : null, j = Math.floor((T - cy.R1) / cy.C);
              if (tp && tp.p > c.p && (T - cy.R1) / 60 > 60 && Math.abs((T - cy.R1 - j * cy.C) / 60 - tp.after) <= 6) c = Object.assign({}, c0, { p: tp.p });
            } else if (cy) { const j = Math.floor((T - cy.R1) / cy.C), prev = cy.R1 + j * cy.C; c = Object.assign({}, c0, { p: pAt(cy, T, c0.p), cy: { j, prev, next: prev + cy.C, lasts: cy.D / 60, src: cy.Dsrc } }); }
            const w = c.p < SURE ? waitPlan(code, it, n, s, {}, (T - now) / 60) : null;
            return w && w.p > c.p ? { p: w.p, c, w } : { p: c.p, c };
          };
          // The best load of items that are all likely there, leaving at `dep` (null if there's none).
          // live: today's stock (the next trip); otherwise any item can be planned, at its odds for that time.
          const sureCache = new Map(), outCache = new Map();
          const outFor = code => { if (!outCache.has(code)) outCache.set(code, withOut({ code }, s).out); return outCache.get(code); }; // exports don't change with the time
          const sureLoad = (code, dep, live, noWait) => {
            const key = code + ":" + Math.round(dep / 60) + ":" + (live ? "l" : "") + (noWait ? "n" : "");
            if (sureCache.has(key)) return sureCache.get(key);
            const ex = new Set(), skipped = []; let l = null, odds = [];
            for (let k = 0; k < 12; k++) {
              l = live ? loadout(code, s, null, ex) : anyStock(() => loadout(code, s, null, ex));
              if (!l.picks.length) { l = null; break; }
              odds = l.picks.map(pk => Object.assign({ pk }, itemOdds(code, pk.it, pk.n, dep)));
              const bad = odds.filter(o => o.p < SURE || (noWait && o.w));
              if (!bad.length) break;
              bad.forEach(o => { ex.add(o.pk.it.id); skipped.push({ it: o.pk.it, p: o.w ? o.c.p : o.p, wait: o.p >= SURE && o.w ? o.w.wait : 0, race: raceFor(code, o.pk.it) }); });
              l = null;
            }
            let r = null;
            if (l) {
              const waitO = odds.filter(o => o.w).sort((a, b) => b.w.wait - a.w.wait)[0], wait = waitO ? waitO.w.wait : 0;
              const exp = l.net - odds.reduce((t, o) => t + (1 - o.p) * o.pk.n * o.pk.it.unit, 0);
              const topO = odds.reduce((a, b) => b.pk.n * b.pk.it.unit > a.pk.n * a.pk.it.unit ? b : a);
              const risk = Object.assign({}, topO.c, { p: topO.p, top: topO.pk, backup: null, sure: true });
              if (topO.w) risk.p0 = topO.c.p;
              if (waitO) risk.wait = Object.assign({}, waitO.w, { it: waitO.pk.it, p0: waitO.c.p });
              r = Object.assign({}, l, { exp, wait, expHour: exp / ((l.mins + wait) / 60), risk, skipped, out: outFor(code) });
              if (wait > 0 && !noWait) { // a wait at the shop has to pay for itself against the best load that needs none
                const alt = sureLoad(code, dep, live, true);
                if (alt && val(alt) / spanMin(alt) >= val(r) / spanMin(r)) r = alt;
              }
            }
            sureCache.set(key, r); return r;
          };
          let start = now;
          if (w.state === "outbound" || w.state === "abroad") {
            const land = w.state === "outbound" ? w.landAt : now;
            // chance() counts only the time left until you land there. Nothing likely? Then the best you can do there.
            const l = (safe() && sureLoad(w.code, now, true)) || withRisk(loadout(w.code, s), s, 0);
            const back = land + (oneWay(w.code, s) + Number(cfg.transfer || 0) + (l.wait || 0)) * 60;
            steps.push({ code: w.code, leave: land, abroad: land, back, l, first: w.state });
            start = back;
          } else if (w.state === "returning") start = w.landAt;
          const at = (hhmm, after) => {
            const [hh, mm] = String(hhmm).split(":").map(Number);
            const d = new Date();
            if (cfg.tct) d.setUTCHours(hh, mm, 0, 0); else d.setHours(hh, mm, 0, 0);
            let t = d.getTime() / 1000;
            while (t <= after) t += 86400;
            return t;
          };
          if (cfg.from && /^\d{1,2}:\d{2}$/.test(cfg.from)) { const f = at(cfg.from, now - 60); if (f - now < 20 * 3600) start = Math.max(start, f); }
          const end = at(cfg.until || "23:00", start);
          const W = Math.floor((end - start) / 60);
          // Trips you set an alert for on the Timing tab are fixed: they leave at their timed take-off, and the
          // other trips are planned in the time before, between and after them.
          const fixed = [], dropped = [];
          (cfg.departs || []).forEach(d => {
            const it = shop(d.code).find(x => x.id === d.id); if (!it) return;
            const p = predict(d.code, it, s, flyWin(d.code, s, true));
            if (p.kind !== "timed" || p.after) return;
            const top = loadout(d.code, s);
            // The item is often sold out right now (that's why it's timed), so its load ignores today's stock.
            const only = () => { const rs = cfg.respectStock; cfg.respectStock = false; try { return loadout(d.code, s, d.id); } finally { cfg.respectStock = rs; } };
            const l = withRisk(top.picks.length && top.picks[0].it.id === d.id ? top : only(), s, 60);
            if (!l.picks.length) return;
            l.exp = l.net; l.risk = null; // timed to land on the restock, so it counts at full value
            withOut(l, s);
            const leave = Math.max(start, now + p.leaveIn * 60);
            fixed.push({ code: d.code, leave, abroad: leave + oneWay(d.code, s) * 60, back: leave + l.mins * 60, l, fixed: { it, restock: now + p.restock * 60 } });
          });
          fixed.sort((a, b) => a.leave - b.leave);
          const keep = [];
          fixed.forEach(f => { const last = keep[keep.length - 1]; if ((endsAbroad() ? f.abroad : f.back) > end + 30 || (last && f.leave < last.back)) dropped.push(f); else keep.push(f); });
          // Values use each item's usual availability (later trips can't use today's live stock).
          // Later trips can't use today's live stock, so an item sold out right now still counts (at its usual odds).
          const opts = enabledCountries().map(c => withOut(withRisk(anyStock(() => loadout(c, s)), s, 60), s)).filter(t => val(t) > 0 && (endsAbroad() ? oneWay(t.code, s) : t.mins) <= W);
          // #91 Restock timing. For a trip whose main item restocks on a pattern (your log or the community
          // model), its odds depend on when you land: high just after a restock, low once it usually sells out.
          // Each step picks the best profit per minute among: leave now, or wait so you land at a good moment after the next
          // restock (and fly a short trip in the wait if one fits). Odds drift back to the usual average for
          // restocks further ahead, since each predicted restock is less certain than the one before (not for steady,
          // well-predicted items: #157).
          // A trip leaving at `dep`: its consistent load (#126). The next trip (within 45 min) uses today's live stock.
          const valAt = (o, dep) => {
            if (!safe() || !o.risk) return { v: val(o), l: o };
            const live = (dep - now) / 60 <= 45, l = sureLoad(o.code, dep, live);
            return l ? { v: val(l), l, live } : { v: 0, l: o, live };
          };
          // #96 You switched the next trip to the safer option: fly that first (as many times as it said), then
          // plan the rest of the day around it. The pick lapses once its trips should be over.
          const fp = cfg.firstPick && cfg.firstPick.until > now && enabledCountries().includes(cfg.firstPick.code) ? cfg.firstPick : null;
          let forcedLeft = fp ? Math.max(1, Number(fp.n) || 1) : 0;
          const schedule = (t0, gapEnd, last) => {
            const out = []; let t = t0;
            // A trip leaving at dep that takes len seconds: does it fit before gapEnd, and how much of the window it uses.
            // The day's last gap with "land abroad": only the flight out must land in time; later time is free.
            const ab = last && endsAbroad();
            const fits = (o, dep, len) => ab ? dep + oneWay(o.code, s) * 60 <= gapEnd : dep + len <= gapEnd;
            const inWin = (o, dep, len) => ab ? Math.max(oneWay(o.code, s) * 60, Math.min(len, gapEnd - dep)) : len;
            for (let guard = 0; guard < 200 && t < gapEnd; guard++) {
              if (forcedLeft > 0) {
                const o = opts.find(x => x.code === fp.code) || withOut(withRisk(anyStock(() => loadout(fp.code, s)), s, 60), s);
                if (o && o.mins && fits(o, t, o.mins * 60)) {
                  const r = valAt(o, t), ow = oneWay(o.code, s) * 60;
                  const step = { code: o.code, leave: t, abroad: t + ow, back: t + spanMin(r.l) * 60, l: r.l, wait: 0, picked: true };
                  if (r.live) step.now = r.l;
                  out.push(step); t = step.back; forcedLeft--; continue;
                }
                forcedLeft = 0;
              }
              let best = null;
              const consider = (v, span, first) => { if (v > 0 && span > 0 && (!best || v / span > best.v / best.span)) best = { v, span, first }; };
              const nowV = opts.map(o => fits(o, t, o.mins * 60) ? valAt(o, t) : null);
              opts.forEach((o, i) => {
                if (nowV[i] && fits(o, t, spanMin(nowV[i].l) * 60)) consider(nowV[i].v, inWin(o, t, spanMin(nowV[i].l) * 60), { o, dep: t, r: nowV[i] });
                const cy = safe() && o.risk ? cyc(o.code, o.risk.top.it) : null; if (!cy) return;
                const nl = nextLand(cy, t + oneWay(o.code, s) * 60, o.code, o.risk.top.it); if (!nl) return;
                const dep = nl.land - oneWay(o.code, s) * 60;
                if (dep - t < 5 * 60 || dep - t > cy.C || !fits(o, dep, o.mins * 60)) return;
                const r = valAt(o, dep); if (!r.l.picks.some(p => p.it.id === o.risk.top.it.id)) return; // still unlikely: not worth timing
                const timed = { o, dep, r, restock: nl.restock };
                consider(r.v, dep - t + inWin(o, dep, spanMin(r.l) * 60), timed);
                opts.forEach((f, k) => { if (nowV[k] && spanMin(nowV[k].l) * 60 <= dep - t) consider(nowV[k].v + r.v, dep - t + inWin(o, dep, spanMin(r.l) * 60), { o: f, dep: t, r: nowV[k] }); });
              });
              if (!best) break;
              const f = best.first, ow = oneWay(f.o.code, s) * 60;
              const step = { code: f.o.code, leave: f.dep, abroad: f.dep + ow, back: f.dep + spanMin(f.r.l) * 60, l: f.r.l, wait: (f.dep - t) / 60 };
              if (f.r.live) step.now = f.r.l;
              if (f.restock) { const cy = cyc(f.o.code, f.o.risk.top.it), ow2 = oneWay(f.o.code, s) * 60; step.timed = { it: f.o.risk.top.it, restock: f.restock, lasts: cy ? cy.D / 60 : null, src: cy && cy.Dsrc, early: cy && cy.hidden ? Math.round((f.restock - f.dep - ow2) / 60) : 0 }; }
              out.push(step); t = step.back;
            }
            return { out, spare: Math.max(0, (gapEnd - t) / 60) };
          };
          let t = start, idle = 0;
          keep.concat([null]).forEach(f => {
            const gapEnd = f ? f.leave : end, r = schedule(t, gapEnd, !f);
            r.out.forEach(x => { x.spare = r.spare; steps.push(x); t = x.back; });
            if (f) { steps.push(f); t = f.back; } else idle = r.spare;
          });
          const outUsed = new Set();
          steps.forEach(x => {
            const o = x.l && x.l.out; if (!o) return;
            if (outUsed.has(o.it.id)) { x.l = Object.assign({}, x.l, { out: null }); if (x.now) x.now = x.l; } else outUsed.add(o.it.id);
          });
          const total = steps.reduce((n, x) => n + val(x.l), 0);
          const idleFits = opts.some(o => o.mins <= idle); // a trip would fit in the empty time: it's empty because nothing was likely enough
          return { steps, total, start, shownStart: steps.length && steps[0].first ? now : start, end, idle, idleFits, W, dropped };
        }

        // ---------- Formatting ----------
        const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
        const money = n => (n < 0 ? "-$" : "$") + Math.round(Math.abs(n)).toLocaleString();
        const short = n => { const a = Math.abs(n), sg = n < 0 ? "-" : ""; return sg + "$" + (a >= 1e4 ? HUB.sig(a) : Math.round(a).toLocaleString()); };
        const dur = m => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h ${String(r).padStart(2, "0")}m` : `${r}m`; };
        const clock = ts => { // local time as 7:26 PM; Torn time (TCT) stays 24-hour
          const d = new Date(ts * 1000);
          if (cfg.tct) return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
          const h = d.getHours();
          return (h % 12 || 12) + ":" + String(d.getMinutes()).padStart(2, "0") + (h < 12 ? " AM" : " PM");
        };
        const dayTag = () => "";
        const ago = m => m == null ? "unknown" : m < 1 ? "just now" : m < 60 ? Math.round(m) + " min ago" : Math.round(m / 60) + " h ago";
        const flagName = code => `${COUNTRIES[code].flag} ${esc(COUNTRIES[code].name)}`;
        const marketLink = id => "https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=" + id;
        const TRAVEL_URL = "https://www.torn.com/page.php?sid=travel";

        // ---------- UI ----------
        const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
        const css = `
        #ttp-btn{position:fixed;right:calc(10px + env(safe-area-inset-right,0px));bottom:calc(115px + env(safe-area-inset-bottom,0px));z-index:999990;
          font:700 12px/1 ${FONT};letter-spacing:.08em;background:#1f2124;color:#6db8ea;border:1px solid #6db8ea;border-radius:18px;padding:9px 13px;box-shadow:0 2px 10px rgba(0,0,0,.5);cursor:pointer}
        .ttp{--bg:#131516;--sf:#1d2023;--sf2:#262a2e;--ln:#32373c;--ink:#eceae6;--mu:#99a0a8;--ac:#6db8ea;--acd:#1d3445;--ok:#6cc28e;--warn:#e2b04a;--bad:#ff7b6b;
          position:fixed;inset:0;z-index:999995;background:var(--bg);color:var(--ink);font:14px/1.45 ${FONT};display:flex;flex-direction:column;text-align:left;-webkit-text-size-adjust:100%;
          padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
        .ttp *{box-sizing:border-box}
        .ttp .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--ln);background:var(--sf)}
        .ttp .hd h2{margin:0;flex:1;font:800 17px/1 ${FONT};text-transform:uppercase;letter-spacing:.04em;color:var(--ink)}
        .ttp .hd h2 b{color:var(--ac)}
        .ttp .hd h2{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .ttp .hd .cog{display:inline-flex;align-items:center;justify-content:center;width:40px;height:36px;padding:0;color:var(--mu)}
        .ttp .hd .cog.on{background:var(--acd);border-color:var(--ac);color:var(--ac)}
        .ttp button{font:600 13px ${FONT};border-radius:6px;padding:7px 11px;border:1px solid var(--ln);background:transparent;color:var(--ink);cursor:pointer}
        .ttp button:focus-visible,.ttp a:focus-visible,.ttp .row:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
        .ttp button.pri{background:var(--ac);border-color:var(--ac);color:#0f1a22}
        .ttp .seg.tabsrow{position:sticky;top:-12px;z-index:3;box-shadow:0 -12px 0 var(--bg),0 6px 10px -6px rgba(0,0,0,.6)}
        .ttp .body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 12px 40px;display:flex;flex-direction:column;gap:12px}
        .ttp .msg{margin:0;font-size:13px;color:var(--mu)} .ttp .err{color:var(--bad)}
        .ttp input,.ttp select{font:14px ${FONT};color:var(--ink);background:var(--sf);border:1px solid var(--ln);border-radius:6px;padding:7px 9px;min-width:0}
        .ttp .num{font-variant-numeric:tabular-nums}
        .ttp .status{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
        .ttp .status .top{display:flex;justify-content:space-between;gap:10px;align-items:center}
        .ttp .status .top .st{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;min-width:0;white-space:nowrap}
        .ttp .status .top .st b{min-width:0;overflow:hidden;text-overflow:ellipsis} .ttp .status .top .btn,.ttp .status .top .sub{flex:none}
        .ttp .status .top b{font-size:15px} .ttp .status .sub{font-size:12px;color:var(--mu);white-space:nowrap}
        .ttp .chips{display:flex;flex-wrap:wrap;gap:6px}
        .ttp .chip{font-size:12px;color:var(--mu);background:var(--sf2);border-radius:999px;padding:3px 9px;font-variant-numeric:tabular-nums}
        .ttp .chip b{color:var(--ink);font-weight:600}
        .ttp .seg{display:flex;background:var(--sf);border:1px solid var(--ln);border-radius:9px;padding:3px;gap:3px}
        .ttp .seg button{flex:1;border:0;border-radius:7px;padding:8px 6px;font-size:13px;color:var(--mu)}
        .ttp .seg button.on{background:var(--sf2);color:var(--ink);box-shadow:inset 0 0 0 1px var(--ln)}
        .ttp .hero{display:flex;gap:14px;align-items:center;padding:14px;border-radius:12px;background:linear-gradient(135deg,#17293a,#1d2023 70%);border:1px solid #2b4a63}
        .ttp .hero .big{font-size:30px;font-weight:800;color:var(--ac);font-variant-numeric:tabular-nums;line-height:1;letter-spacing:-.02em}
        .ttp .hero .sub{font-size:13px;color:var(--mu);line-height:1.45} .ttp .hero .sub b{color:var(--ink)}
        .ttp .list{display:flex;flex-direction:column;gap:8px}
        .ttp .row{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;cursor:pointer}
        .ttp .row.here{border-color:#2b4a63}
        .ttp .row.neg{opacity:.55}
        .ttp .r1{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
        .ttp .r1 .nm{font-weight:700;min-width:0}
        .ttp .r1 .ph{font-weight:800;color:var(--ac);white-space:nowrap;font-variant-numeric:tabular-nums}
        .ttp .r2{font-size:12.5px;color:var(--mu);margin-top:3px;font-variant-numeric:tabular-nums}
        .ttp .r2 b{color:var(--ink);font-weight:600}
        .ttp .tag{display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:1px}
        .ttp .tag.here{background:var(--acd);color:var(--ac)} .ttp .tag.warn{background:#3a3120;color:var(--warn)} .ttp .tag.live{background:#1f3328;color:var(--ok)}
        .ttp .det{margin-top:10px;padding-top:10px;border-top:1px solid var(--ln);display:flex;flex-direction:column;gap:8px}
        .ttp table{width:100%;border-collapse:collapse;font:12.5px/1.4 ${FONT};color:var(--ink);font-variant-numeric:tabular-nums}
        .ttp table th,.ttp table td{padding:7px 4px!important;border:0!important;border-bottom:1px solid var(--ln)!important;background:transparent!important;color:var(--ink)!important;
          font:12.5px/1.4 ${FONT}!important;font-variant-numeric:tabular-nums!important;text-align:left;vertical-align:top!important;white-space:nowrap;height:auto!important}
        .ttp table th:nth-child(even),.ttp table td:nth-child(even){background:rgba(255,255,255,.045)!important}
        .ttp table th{font-size:10.5px!important;font-weight:700!important;color:var(--mu)!important;text-transform:uppercase;letter-spacing:.05em;vertical-align:bottom!important}
        .ttp table td:first-child,.ttp table th:first-child{text-align:left;white-space:normal}
        .ttp table.it td{padding:2px 3px 8px!important;font-size:12.5px} .ttp table.it tr.v td{color:var(--mu)!important}
        .ttp table.it tr.h td{border-bottom:0!important;padding:8px 3px 0!important;text-align:left!important;white-space:normal!important}
        .ttp table.it .hl{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}
        .ttp table.it .n a{color:var(--ink)!important;text-decoration:none;font-weight:600;font-size:13.5px}
        .ttp table.it a.pl{color:var(--ac)!important} .ttp table.it .ld{color:var(--mu);white-space:nowrap} .ttp table.it .ld .x{margin-left:10px;color:var(--mu)!important}
        .ttp table.it.c6 td,.ttp table.it.c6 th{padding-left:2px!important;padding-right:2px!important} .ttp table.it.c6 tr.v td{font-size:12px}
        .ttp table.it tr.v td.best{color:var(--ink)!important;font-weight:700}
        .ttp table.it tr.v.na td{border-bottom:0!important;padding-bottom:2px!important}
        .ttp table.it tr.a td{text-align:left!important;white-space:normal!important;color:var(--mu)!important;font-size:12px;padding:0 3px 8px!important}
        .ttp .det .sec{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mu);margin:14px 2px 0}
        .ttp table.it .rsb{background:none!important;border:0;padding:0;margin:0;font:inherit;color:inherit;text-decoration:underline dotted;text-underline-offset:3px;cursor:pointer}
        .ttp table.it tr.c td{padding:2px 0 10px!important} .ttp .chart svg{display:block;max-width:100%} .ttp .chart .msg{margin:4px 0 0;font-size:12px}
        .ttp table.it tr.v td.pos{color:var(--ok)!important} .ttp table.it tr.v td.neg{color:var(--bad)!important}
        .ttp table td.pos{color:var(--ok)!important} .ttp table td.neg{color:var(--bad)!important}
        .ttp table td .msg{font-size:12px;color:var(--mu)!important}
        .ttp table td a.x,.ttp table td button.x{color:var(--mu)!important}
        .ttp .tw{overflow-x:auto}
        .ttp .acts{display:flex;flex-wrap:wrap;gap:6px}
        .ttp .acts a,.ttp a.btn{display:inline-block;font-weight:600;font-size:13px;border:1px solid var(--ln);border-radius:6px;padding:6px 10px;color:var(--ink);text-decoration:none}
        .ttp a.btn.pri{background:var(--ac);border-color:var(--ac);color:#0f1a22}
        .ttp .x{border:0;background:none;color:var(--mu);font-size:12px;padding:2px 4px;text-decoration:underline}
        .ttp h3.sec{margin:6px 0 0;font-size:11px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.09em}
        .ttp ol.tl{list-style:none;margin:0;padding:0 0 0 20px;position:relative}
        .ttp ol.tl::before{content:"";position:absolute;left:5px;top:16px;bottom:16px;width:2px;background:var(--ln)}
        .ttp ol.tl li{position:relative;padding:9px 0}
        .ttp ol.tl li[data-a=toggle]{cursor:pointer}
        .ttp .hint{font-size:12px;font-weight:600;color:var(--ac);margin-top:4px}
        .ttp .bk{font-size:13px;line-height:1.45;background:var(--sf);border:1px solid var(--ln);border-radius:8px;padding:8px 10px}
        .ttp .bk b{color:var(--ink)}
        .ttp td .tag{margin-left:4px}
        .ttp .row.out,.ttp tr.out{opacity:.62} .ttp .list .sec{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mu);margin:10px 2px 2px}
        .ttp .ph.neg{color:var(--bad)} .ttp .r2.so{color:var(--mu)} .ttp .r2.xo{color:var(--ok)}
        .ttp .tag.bad{background:#3a2222;color:var(--bad)} .ttp .tag.mu{background:var(--sf2);color:var(--mu)}
        .ttp .bk.warn{border-color:#5a4a26;background:#2a2518}
        .ttp .bk.good{border-color:#2c5a3f;background:#1a2a21}
        .ttp .seg[role=tablist] button{padding-left:2px;padding-right:2px}
        .ttp .seg[role=tablist] button{flex:1 1 0}
        #ttp-depbar{position:fixed;left:calc(8px + env(safe-area-inset-left,0px));right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px));z-index:999989;
          background:#1d2b38 !important;color:#eceae6 !important;border:1px solid #2b4a63;border-radius:12px;padding:9px 10px 9px 12px;box-shadow:0 4px 16px rgba(0,0,0,.55);
          font:13px/1.35 ${FONT};display:flex;flex-direction:column;gap:7px;text-align:left}
        #ttp-depbar b{color:#eceae6 !important} #ttp-depbar .m{color:#a9b4bf !important;font-size:12px}
        #ttp-depbar .a{display:flex;gap:8px;align-items:center}
        #ttp-depbar a.go{background:#6db8ea !important;color:#0f1a22 !important;border-radius:999px;padding:5px 12px;text-decoration:none !important;font-weight:700;font-size:12.5px}
        #ttp-depbar button{font:600 12.5px ${FONT};border-radius:6px;padding:5px 10px;border:1px solid #3b5368;background:transparent !important;color:#eceae6 !important;cursor:pointer}
        .ttp .dh{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-bottom:-4px}
        .ttp .dh b{font-size:11px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.09em} .ttp .dh .msg{font-size:11.5px;text-align:right}
        .ttp .dest{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px}
        .ttp .dest button{display:flex;flex-direction:column;align-items:center;gap:1px;padding:5px 1px 4px;border-radius:8px;background:var(--sf);border:1px solid var(--ln);
          color:var(--mu);font-size:11px;font-weight:700;line-height:1.15;min-width:0;letter-spacing:.02em}
        .ttp .dest button .n{display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap}
        .ttp .dest button .f{font-size:13px;line-height:1}
        .ttp .dest button small{font-size:10.5px;font-weight:500;color:var(--mu);white-space:nowrap;font-variant-numeric:tabular-nums}
        .ttp .dest button.on{background:var(--acd);border-color:#2b4a63;color:var(--ink)}
        .ttp .dest button:not(.on) .f{opacity:.35;filter:grayscale(1)}
        .ttp .mode-row{display:flex;align-items:center;gap:10px} .ttp .mode-row .seg{flex:1} .ttp .mode-row .msg{flex:0 1 auto;max-width:48%;font-size:12px;line-height:1.3}
        .ttp ol.tl li::before{content:"";position:absolute;left:-19px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--bg);border:2px solid var(--ac)}
        .ttp .tl-top{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
        .ttp .tl-top .t{font-size:12px;font-weight:700;color:var(--ac);white-space:nowrap;font-variant-numeric:tabular-nums}
        .ttp .card{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:10px}
        .ttp .fg{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;align-items:center}
        .ttp .fg .fx{display:flex;gap:8px;align-items:center;justify-content:flex-end}
        .ttp .fg .fx .stp{min-width:44px;min-height:44px;padding:0;font-size:20px;line-height:1}
        .ttp .fg .fx #ttp-land{width:64px;min-width:0;text-align:center}
        .ttp .fg label{font-size:13px} .ttp .fg .h{font-size:11.5px;color:var(--mu);display:block}
        .ttp .fg input.n{width:110px;text-align:right;font-variant-numeric:tabular-nums}
        .ttp .tog{display:flex;flex-wrap:wrap;gap:6px}
        .ttp .tog button{border-radius:999px;padding:5px 10px;font-size:12.5px;color:var(--mu)}
        .ttp .tog button.on{background:var(--acd);border-color:#2b4a63;color:var(--ink)}
        .ttp .keybox{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
        .ttp .keybox input{font-family:ui-monospace,Menlo,monospace;letter-spacing:.1em;flex:1 1 180px}
        .ttp details summary{cursor:pointer;color:var(--mu);font-size:13px}
        `;
        const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

        // ---------- Abroad shop helper ----------
        // On the foreign shop page: outlines the planned item(s), fills in the quantity box once, and marks the
        // backups. It never presses Buy or anything else: every purchase is still your own tap on Torn's Buy button.
        // Torn's shop markup isn't documented, so items are found by name (or Torn's per-item form id) and the
        // quantity box is the nearest input in that item's row.
        const shopCss = `
        .ttp-hl{outline:2px solid #6db8ea !important;outline-offset:-2px;border-radius:6px;background-color:rgba(109,184,234,.10) !important}
        .ttp-hl2{outline:1px dashed #99a0a8 !important;outline-offset:-2px;border-radius:6px}
        .ttp-badge{display:inline-block;margin-left:6px;font:700 10.5px/1.5 ${FONT};letter-spacing:.04em;text-transform:uppercase;border-radius:4px;padding:0 6px;vertical-align:1px;white-space:nowrap;background:#1d3445 !important;color:#6db8ea !important}
        .ttp-badge.b2{background:#262a2e !important;color:#c3c8ce !important}
        #ttp-shopbar{position:fixed;left:calc(8px + env(safe-area-inset-left,0px));right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px));z-index:999989;
          background:#1d2023 !important;color:#eceae6 !important;border:1px solid #2b4a63;border-radius:12px;padding:9px 10px 9px 12px;box-shadow:0 4px 16px rgba(0,0,0,.55);
          font:13px/1.35 ${FONT};display:flex;flex-direction:column;gap:7px;text-align:left}
        #ttp-shopbar b{color:#eceae6 !important} #ttp-shopbar .m{color:#99a0a8 !important;font-size:12px}
        #ttp-shopbar .a{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
        #ttp-shopbar button{font:600 12.5px ${FONT};border-radius:6px;padding:5px 10px;border:1px solid #32373c;background:transparent !important;color:#eceae6 !important;cursor:pointer}
        #ttp-shopbar button.pri{background:#6db8ea !important;border-color:#6db8ea;color:#0f1a22 !important}
        #ttp-shopbar button.x{margin-left:auto;border:0;color:#99a0a8 !important;font-size:15px;padding:2px 6px}`;
        const QTY_SEL = 'input[type="number"], input[type="text"]:not([type="search"]), input.input-money, input[data-testid*="money-input"]';
        const shopUI = { plan: null, filled: new Map(), bar: null, obs: null, timer: null, closed: false };

        // Slots still free on this trip: { gen, flower, plushie }, or null if the page doesn't say. Torn's travel
        // page puts it in a sentence: "You have purchased 14 / 15 items and 5 / 5 extra flowers so far."
        function capLeft() {
          const cur = document.querySelector(".travelitems, [class*='travelItems'] [class*='current']");
          const max = document.querySelector(".travelitemsmax, [class*='travelItems'] [class*='max']");
          const n = el => el ? Number(String(el.textContent).replace(/[^\d]/g, "")) : NaN;
          const c = n(cur), m = n(max);
          if (isFinite(c) && isFinite(m) && m > 0) return { gen: Math.max(0, m - c), flower: 0, plushie: 0 };
          const txt = (document.querySelector("#travel-root") || document.body).textContent || "";
          const num = x => Number(String(x).replace(/,/g, ""));
          const t = /(?:purchased|carrying)\s*([\d,]+)\s*\/\s*([\d,]+)\s*items/i.exec(txt); // older page: "purchased", newer: "carrying"
          if (!t || !(num(t[2]) > 0)) return null;
          const extra = kind => { const e = new RegExp("([\\d,]+)\\s*\\/\\s*([\\d,]+)\\s*extra\\s+" + kind, "i").exec(txt); return e ? Math.max(0, num(e[2]) - num(e[1])) : 0; };
          return { gen: Math.max(0, num(t[2]) - num(t[1])), flower: extra("flower"), plushie: extra("plushie") };
        }
        const capTotal = c => c ? c.gen + c.flower + c.plushie : null;
        // Torn's newer travel page: an inventory strip with one slot per item you carry ("Bearer Bond slot 2" + its
        // picture). Items already bought here, by item ID: Map(id -> count).
        const invPanel = () => document.querySelector("#travel-root ul[class*='inventoryPanel'], #travel-root [class*='inventoryPanel']");
        function boughtHere() {
          const m = new Map(), panel = invPanel(); if (!panel) return m;
          panel.querySelectorAll("button[aria-label]").forEach(b => {
            if (b.closest(".ttp, #ttp-shopbar") || /^empty|empty slot/i.test(b.getAttribute("aria-label"))) return;
            const img = b.querySelector("img[src*='/images/items/']"); if (!img || !img.getAttribute("alt")) return;
            const id = Number((/\/images\/items\/(\d+)\//.exec(img.getAttribute("src")) || [])[1]);
            if (id) m.set(id, (m.get(id) || 0) + 1);
          });
          return m;
        }
        // Changes when you buy or sell (either layout): the plan is worked out again.
        const slotKey = () => JSON.stringify([capLeft(), [...boughtHere()]]);
        // Hands out the free slots: flowers and plushies use their extra slots first, then the general ones.
        function slotter(c) {
          const left = c && Object.assign({}, c);
          return p => {
            if (!left) return p.n;
            let want = p.n, n = 0;
            const k = p.it.group === "flower" ? "flower" : p.it.group === "plushie" ? "plushie" : null;
            if (k) { const a = Math.min(want, left[k]); left[k] -= a; n += a; want -= a; }
            const g = Math.min(want, left.gen); left.gen -= g;
            return n + g;
          };
        }
        // Torn keeps hidden copies of parts of the page (other screen sizes, closed panels): only what's on screen counts.
        const vis = e => !!(e && e.getClientRects().length);
        const qtyBox = root => (root ? [...root.querySelectorAll(QTY_SEL)].find(vis) : null) || null;
        function findRow(it, names) {
          // Torn's travel shop (page.php?sid=travel): each item is an <li> holding a form "item-<id>-form" (hidden
          // on phones) and, once you tap the row, a buy panel "item-<id>-buyPanel" with the quantity box.
          const form = document.getElementById(`item-${it.id}-form`), li = form && form.closest("li");
          if (li && vis(li)) return { row: li, input: qtyBox(document.getElementById(`item-${it.id}-buyPanel`)) || qtyBox(li), nameEl: li.querySelector("[class*='itemName']") || li };
          let el = document.querySelector(`form[id="item-${it.id}"], form[id^="item-${it.id}-"], button[form="item-${it.id}"]`);
          const want = it.name.trim().toLowerCase();
          if (!vis(el)) {
            const c = [...document.querySelectorAll("button, span, div, p, a, td, h4, h5, strong, b, label")]
              .filter(e => e.childElementCount <= 2 && (e.textContent || "").replace(/(Plan: buy|Backup:|After restock:) \d+$/, "").trim().toLowerCase() === want && !e.closest(".ttp, #ttp-shopbar, .ttp-badge"));
            el = c.find(vis) || el || c[0];
          }
          if (!el) return null;
          // Smallest ancestor holding a quantity box, as long as it doesn't also hold other items (that's the whole list).
          const others = names.filter(n => n !== want);
          const tooBig = r => { const t = (r.textContent || "").toLowerCase().split(want).join(" "); return others.some(n => t.includes(n)); };
          let row = el, input = null;
          for (let i = 0; i < 8 && row && row !== document.body; i++) {
            if (i && tooBig(row)) { row = null; break; }
            input = qtyBox(row);
            if (input) break;
            row = row.parentElement;
          }
          if (!row || !input) {
            row = el.closest("li, tr, [role='row']") || el.parentElement; input = row && !tooBig(row) ? qtyBox(row) : null;
            // The quantity box may open as its own row right under the item.
            const nx = row && row.nextElementSibling;
            if (!input && nx && !names.some(n => n !== want && (nx.textContent || "").toLowerCase().includes(n))) input = qtyBox(nx);
          }
          return row ? { row, input, nameEl: el.tagName === "FORM" ? row : el } : null;
        }
        function fillInput(input, n) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
          setter.call(input, String(n));
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
        // #65 The shelf itself is the truest stock there is. Read each item's stock off its row; if that works for
        // most items, use it in place of YATA's (minutes-old) numbers, and add it to the stock log too.
        function rowQty(row) {
          const c = row.cloneNode(true); c.querySelectorAll(".ttp-badge, input, button, [id$='-buyPanel']").forEach(e => e.remove());
          // Torn's row has no spaces between its cells, so read each piece of text on its own.
          const parts = []; const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) { const t = n.nodeValue.replace(/\s+/g, " ").trim(); if (t) parts.push(t); }
          const txt = parts.join(" | ");
          const m = /(?:in stock|stock|available|left)\D{0,4}([\d,]+)/i.exec(txt);
          if (m) return Number(m[1].replace(/,/g, ""));
          if (/sold out|out of stock/i.test(txt)) return 0;
          const nums = parts.filter(t => /^\d[\d,]*$/.test(t)).map(t => Number(t.replace(/,/g, "")));
          return nums.length === 1 ? nums[0] : null;
        }
        function syncPageStock(code) {
          const c = yata && yata.stocks[code]; if (!c || !c.stocks) return null;
          const list = shop(code), names = list.map(it => it.name.trim().toLowerCase());
          const got = new Map();
          list.forEach(it => { const f = findRow(it, names); const q = f && f.row ? rowQty(f.row) : null; if (q != null && isFinite(q)) got.set(it.id, q); });
          if (got.size < Math.max(2, list.length * 0.6)) return null;            // the page didn't read reliably: keep YATA's
          const nowS = Math.floor(Date.now() / 1000);
          c.stocks.forEach(x => { if (got.has(x.id)) x.quantity = got.get(x.id); });
          c.update = Math.max(Number(c.update) || 0, nowS);
          recordStock({ stocks: { [code]: { update: nowS, stocks: c.stocks.map(x => ({ id: x.id, quantity: x.quantity })) } } });
          return got;
        }
        function shopPlan() {
          const w = where(); if (w.state !== "abroad" || !yata || !items) return null;
          const s = setup(true, !!capLeft()); // the page counts what you brought; without it, ⚙ You bring does
          // The Plan tab's own "Buy here" step for this country, so the shop and the planner always agree.
          const here = () => { try { const x = plan(s).steps.find(y => y.first === "abroad" && y.code === w.code); if (x) return x.l; } catch (e) {} return withRisk(loadout(w.code, s), s, 0); };
          const top = l => l.picks.length ? l.picks.slice().sort((a, b) => b.n * b.it.unit - a.n * a.it.unit)[0].it : null;
          const before = here(), wanted = top(before);
          const shelf = syncPageStock(w.code);            // the shelf is the truest stock: plan again with it
          const l = shelf ? here() : before;
          // #65 The item the plan came for isn't on the shelf, so the best load from what is there takes over.
          const gone = wanted && shelf && shelf.has(wanted.id) && shelf.get(wanted.id) < 1 && !l.picks.some(p => p.it.id === wanted.id) ? wanted : null;
          if (!l.picks.length) return { code: w.code, main: [], backup: [], got: [], l, gone, capKey: slotKey() };
          const cap = capLeft(), take = slotter(cap), have = boughtHere();
          // Already bought here (newer page): only the rest is still to buy.
          const got = l.picks.filter(p => have.get(p.it.id) > 0).map(p => ({ it: p.it, n: Math.min(p.n, have.get(p.it.id)) }));
          const main = [...l.picks].sort((a, b) => b.n * b.it.unit - a.n * a.it.unit).map(p => ({ it: p.it, n: take({ it: p.it, n: Math.max(0, p.n - (have.get(p.it.id) || 0)) }) })).filter(p => p.n > 0);
          // Waiting here for a restock (the Plan's "Wait ~Xm"): the backup is the best load from what's on the shelf now.
          const wt = l.wait > 0 && l.risk ? { it: (l.risk.wait && l.risk.wait.it) || (l.risk.top && l.risk.top.it), wait: l.wait } : null;
          const b = wt && wt.it ? withRisk(loadout(w.code, s, null, new Set([wt.it.id])), s, 0) : l.risk && l.risk.backup, take2 = slotter(cap);
          const backup = !main.length ? [] : b && b.picks ? b.picks.filter(p => !main.some(m => m.it.id === p.it.id) && !have.has(p.it.id)).map(p => ({ it: p.it, n: take2(p) })).filter(p => p.n > 0) : [];
          const trash = cap ? shopTrash(w.code, l, main, have) : l.trash || null;
          return { code: w.code, main, backup, got, l, wt: wt && wt.it ? wt : null, cap: capTotal(cap), full: !!cap && cap.gen === 0, capKey: slotKey(), gone, shelf: !!shelf, trash };
        }
        // ⚙ You bring, at the shop: it's in your slots. When the plan wants more than fits, trash it for the rest if that
        // earns more than a new one costs; otherwise keep it. The inventory strip says whether you still have it.
        function shopTrash(code, l, main, have) {
          if (!bringSlots()) return null;
          const strip = !!invPanel(), seen = new Map();
          const units = bringLoss(code).filter(u => { const n = (seen.get(u.id) || 0) + 1; seen.set(u.id, n); return !strip || n <= (have.get(u.id) || 0); });
          if (!units.length) return null;
          const fit = new Map(main.map(p => [p.it.id, p.n])), cut = [];
          [...l.picks].sort((a, b) => b.n * b.it.unit - a.n * a.it.unit).forEach(p => {
            const c = Math.max(0, p.n - (have.get(p.it.id) || 0)) - (fit.get(p.it.id) || 0);
            for (let i = 0; i < c && cut.length < units.length; i++) cut.push(p.it);
          });
          if (!cut.length) return null;
          let gain = 0, cost = 0, top = null;
          for (let k = 1; k <= cut.length; k++) { gain += cut[k - 1].unit; cost += units[k - 1].loss; if (gain - cost > (top ? top.gain - top.cost : 0)) top = { k, gain, cost }; }
          if (!top) return { keep: true, k: 1, who: units.slice(0, 1), more: [{ it: cut[0], n: 1 }], gain: cut[0].unit, cost: units[0].loss };
          const more = [];
          cut.slice(0, top.k).forEach(it => { const m = more.find(x => x.it.id === it.id); if (m) m.n++; else more.push({ it, n: 1 }); });
          return { k: top.k, gain: top.gain, cost: top.cost, who: units.slice(0, top.k), more };
        }
        function annotate() {
          const p = shopUI.plan; if (!p) return;
          const names = shop(p.code).map(it => it.name.trim().toLowerCase());
          const mark = (list, cls, label, fill) => list.map(x => {
            const f = findRow(x.it, names); if (!f) return Object.assign(x, { found: false });
            f.row.classList.add(cls);
            if (!f.row.querySelector(".ttp-badge")) f.nameEl.insertAdjacentHTML("beforeend", `<span class="ttp-badge${cls === "ttp-hl2" ? " b2" : ""}">${fill && p.wt && p.wt.it.id === x.it.id ? "After restock:" : label} ${x.n}</span>`);
            // Fill once per amount: after you buy some, the smaller amount still to buy is filled in next time.
            if (fill && cfg.autoFill && f.input && shopUI.filled.get(x.it.id) !== x.n && document.activeElement !== f.input && (!f.input.value || f.input.value === "0")) {
              fillInput(f.input, x.n); shopUI.filled.set(x.it.id, x.n);
            }
            return Object.assign(x, { found: true, input: f.input });
          });
          p.mainFound = mark(p.main, "ttp-hl", "Plan: buy", true);
          p.backupFound = mark(p.backup, "ttp-hl2", "Backup:", false);
          drawBar();
        }
        function drawBar() {
          if (cfg.shopBar === false) { if (shopUI.bar) { shopUI.bar.remove(); shopUI.bar = null; } return; } // tags only
          const p = shopUI.plan; if (!p || shopUI.closed) return;
          if (!shopUI.bar) {
            shopUI.bar = document.createElement("div"); shopUI.bar.id = "ttp-shopbar"; shopUI.bar.setAttribute("role", "status");
            shopUI.bar.addEventListener("click", onBar);
            HUB.stack().appendChild(shopUI.bar);
          }
          const nb = document.getElementById("tmt-nb"); // merit tracker's nerve banner also sits at the top
          shopUI.bar.style.top = nb ? Math.round(nb.getBoundingClientRect().bottom + 6) + "px" : "";
          const list = xs => xs.map(x => `${x.n}× ${esc(x.it.name)}`).join(" + ");
          const cost = xs => xs.reduce((t, x) => t + x.n * x.it.cost, 0);
          const missing = (p.mainFound || []).filter(x => !x.found);
          const noInput = (p.mainFound || []).some(x => x.found && !x.input);
          const wIt = p.gone || p.main.map(x => x.it).find(it => qtyNow(p.code, it.id) === 0) || null, wOn = wIt && watching(p.code, wIt.id);
          const wB = wIt ? `<button type="button" data-b="watch" data-id="${wIt.id}"${wOn ? ' class="pri"' : ""}>${wOn ? "🔔 Alert on ✓" : "🔔 Alert when back"}</button>` : "";
          const gotTxt = (p.got || []).length ? `<div class="m">Bought: ${list(p.got)} ✓</div>` : "";
          const t = p.trash, brTxt = !t ? "" : t.keep ? `<div class="m">Keep ${bringNames(t.who)}: 1 more ${esc(t.more[0].it.name)} makes ${short(t.gain)}, replacing it costs ${short(t.cost)}.</div>`
            : `<div><b>${sells(t) ? "Sell" : "Trash"} ${bringNames(t.who)} first</b> and buy ${moreTxt(t)}: +${short(t.gain - t.cost)} after replacing ${t.k > 1 ? "them" : "it"}.</div>`;
          shopUI.bar.innerHTML = !p.main.length ? `<div><b>Travel planner:</b> ${(p.got || []).length ? `${p.full ? "your slots are full. Bought" : "plan bought"}: ${list(p.got)} ✓` : p.cap === 0 || p.full ? "your slots are full." : "nothing here is worth buying with your settings."}${p.gone ? ` ${esc(p.gone.name)} is sold out.` : ""}</div>${brTxt}<div class="a">${wB}<button type="button" data-b="info">Page info</button><button type="button" class="x" data-b="x" aria-label="Close">✕</button></div>`
            : `${p.gone ? `<div><b>${esc(p.gone.name)} is sold out.</b> Best from what's on the shelf instead:</div>` : ""}${p.wt ? `<div><b>Wait ~${Math.round(p.wt.wait)}m</b> here for the ${esc(p.wt.it.name)} restock, then:</div>` : ""}<div><b>Plan:</b> ${list(p.main)} for <b>${short(cost(p.main))}</b>${p.cap != null ? ` <span class="m">(${p.cap} slots left)</span>` : ""}${p.backup.length ? `<br><span class="m">${p.wt ? "If it doesn't restock" : "Backup if sold out"}: ${list(p.backup)} for ${short(cost(p.backup))}</span>` : ""}</div>${gotTxt}${brTxt}
              ${missing.length ? `<div class="m">Couldn't find ${missing.map(x => esc(x.it.name)).join(", ")} on this page${p.l.risk && p.l.risk.p < 0.45 ? ": it may be sold out" : ""}.</div>` : noInput ? `<div class="m">${shopUI.note || `Tap the ${esc((p.mainFound.find(x => x.found && !x.input) || p.mainFound[0]).it.name)} row (or its cart) to open its quantity box. The amount is filled in when it opens.`}</div>` : cfg.autoFill ? `<div class="m">Quantity filled in. Check it, then tap Torn's Buy yourself.</div>` : ""}
              <div class="a"><button type="button" class="pri" data-b="main">Fill plan</button>${p.backup.length ? `<button type="button" data-b="backup">Fill backup</button>` : ""}${wB}<button type="button" data-b="info">Page info</button><button type="button" class="x" data-b="x" aria-label="Close">✕</button></div>`;
        }
        function onBar(e) {
          const b = e.target.closest("[data-b]"); if (!b) return;
          const p = shopUI.plan, names = p ? shop(p.code).map(it => it.name.trim().toLowerCase()) : [];
          const fillAll = xs => {
            let n = 0; xs.forEach(x => { const f = findRow(x.it, names); if (f && f.input) { fillInput(f.input, x.n); n++; } });
            shopUI.note = n ? "" : `No quantity box is open for ${xs.map(x => esc(x.it.name)).join(" or ")}. Tap its row first, then tap this again.`;
            annotate();
          };
          if (b.dataset.b === "x") { shopUI.closed = true; shopUI.bar.remove(); shopUI.bar = null; }
          else if (b.dataset.b === "main") fillAll(p.main);
          else if (b.dataset.b === "backup") fillAll(p.backup);
          else if (b.dataset.b === "info") copyShopInfo(b);
          else if (b.dataset.b === "watch") toggleWatch(p.code, +b.dataset.id);
        }
        // Page structure around the items (no personal data), so the matching can be fixed if Torn's markup differs.
        function copyShopInfo(btn) {
          const p = shopUI.plan, names = shop(p.code).map(it => it.name);
          const chain = el => { const out = []; for (let i = 0; el && el !== document.body && i < 9; i++, el = el.parentElement) out.push(el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "")); return out.join(" < "); };
          const cut = (el, n) => el ? el.outerHTML.replace(/\s+/g, " ").slice(0, n) : null;
          const hits = names.map(n => {
            const els = [...document.querySelectorAll("body *")].filter(e => e.childElementCount <= 2 && (e.textContent || "").replace(/(Plan: buy|Backup:|After restock:) \d+$/, "").trim().toLowerCase() === n.toLowerCase() && !e.closest(".ttp, #ttp-shopbar"));
            const planned = p.main.concat(p.backup).some(x => x.it.name === n);
            return { name: n, matches: els.length, seen: els.slice(0, 3).map(el => { const row = el.closest("li, tr, [role='row']") || el.parentElement;
              return { visible: vis(el), chain: chain(el), row: planned ? cut(row, 1800) : undefined, next: planned ? cut(row && row.nextElementSibling, 900) : undefined }; }) };
          });
          const boxes = [...document.querySelectorAll(QTY_SEL)];
          const info = { script: "Torn Travel Planner " + VERSION, path: location.pathname + location.search + location.hash, body: Object.assign({}, document.body.dataset), width: innerWidth,
            inputs: boxes.length, inputsVisible: boxes.filter(vis).length, inputSeen: boxes.slice(0, 6).map(b => ({ visible: vis(b), chain: chain(b), html: cut(b, 300) })),
            forms: [...document.querySelectorAll("form[id]")].slice(0, 10).map(f => f.id), cap: capLeft(), plan: p.main.map(x => x.it.name), items: hits,
            // The carry-slot grid at the top of the page (to count free slots on Torn's newer layout).
            slots: [...document.querySelectorAll("[class*='slot' i], [class*='inventory' i], [class*='carry' i], [class*='capacity' i], [class*='grid' i]")].filter(e => !e.closest(".ttp, #ttp-shopbar") && e.children.length >= 4).slice(0, 3)
              .map(e => ({ chain: chain(e), kids: e.children.length, withImg: [...e.children].filter(c => c.querySelector("img")).length, html: cut(e, 1500) })),
            // Newer page: each slot of the inventory strip, [button label, picture's alt, picture, slot classes], and what's around it.
            inv: (() => { const pn = invPanel(); if (!pn) return null;
              return { label: pn.getAttribute("aria-label"), bought: [...boughtHere()], near: (pn.parentElement && pn.parentElement.textContent || "").replace(/\s+/g, " ").slice(0, 200),
                slots: [...pn.children].map(li => { const b = li.querySelector("button"), im = li.querySelector("img");
                  return [b && b.getAttribute("aria-label"), im && im.getAttribute("alt"), im && (im.getAttribute("src") || "").replace(/^.*\/images\//, ""), String(li.className || "").slice(0, 60) + " / " + String((b && b.className) || "").slice(0, 60)]; }) }; })() };
          const txt = JSON.stringify(info, null, 1);
          const done = () => { btn.textContent = "Copied"; };
          (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(txt) : Promise.reject()).then(done).catch(() => {
            const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) {} ta.remove();
          });
        }
        async function shopHelper() {
          if (!cfg.shopHelper || !getKey()) return;
          const ds = document.body.dataset || {}, last = LS.get("ttp_where", null);
          if (ds.traveling === "true") return;                                        // in the air: no shop
          // Only on the shop page: the travel page, or Torn's home page when it shows the shop (not every page abroad).
          const travelPage = /sid=travel/.test(location.href), homePage = /^\/(index\.php)?$/.test(location.pathname);
          if (!travelPage && !homePage) return;
          const maybeAbroad = ds.abroad === "true" || travelPage ||
            (ds.abroad == null && last && Date.now() - last.t < 12 * 36e5 &&
              (last.state === "abroad" || (last.state === "outbound" && Date.now() / 1000 >= last.landAt)));
          if (!maybeAbroad) return;                                                   // only abroad
          if (!travelPage) {                                                          // the home page: only if the shop is on it
            const shopOn = () => document.querySelector("#travel-root, form[id^='item-'][id$='-form']");
            for (let i = 0; i < 16 && !shopOn(); i++) await new Promise(r => setTimeout(r, 500));
            if (!shopOn()) return;
          }
          try { await Promise.all([loadMe(), loadYata(false), loadItems(false).then(() => loadBM(false).catch(() => {}))]); } catch (e) { return; }
          shopUI.plan = shopPlan();
          if (!shopUI.plan) return;
          const st2 = document.createElement("style"); st2.textContent = shopCss; document.head.appendChild(st2);
          annotate();
          // Torn redraws the shop as you use it, so re-apply marks after changes (for 15 minutes).
          // Cheap check first: only redo the marks if one is missing or something wasn't found yet.
          const needed = () => { const p = shopUI.plan; if (!p.mainFound) return true; if (p.capKey !== slotKey()) return true; /* you bought or sold something */ const f = p.mainFound.filter(x => x.found).length; return f < p.main.length || p.mainFound.some(x => x.found && !x.input) || document.querySelectorAll(".ttp-hl").length < f; };
          shopUI.obs = new MutationObserver(() => { clearTimeout(shopUI.timer); shopUI.timer = setTimeout(() => { if (!needed()) return; shopUI.obs.disconnect();
            // Slots changed (you bought or sold): work the plan out again and redo the marks from scratch.
            if (shopUI.plan.capKey !== slotKey()) {
              const np = shopPlan();
              if (np) { document.querySelectorAll(".ttp-badge").forEach(e => e.remove()); document.querySelectorAll(".ttp-hl, .ttp-hl2").forEach(e => e.classList.remove("ttp-hl", "ttp-hl2")); shopUI.plan = np; shopUI.note = ""; }
            }
            annotate(); shopUI.obs.observe(document.body, { childList: true, subtree: true }); }, 400); });
          shopUI.obs.observe(document.body, { childList: true, subtree: true });
          setTimeout(() => shopUI.obs.disconnect(), 15 * 60e3);
        }

        const btn = document.createElement("button"); btn.id = "ttp-btn"; btn.type = "button"; btn.textContent = "TRAVEL"; document.body.appendChild(btn);

        let root = null, timer = null;
        const open = new Set();
        btn.addEventListener("click", () => {
          if (root) return;
          root = document.createElement("div"); root.className = "ttp";
          root.innerHTML = `<div class="hd"><h2>Travel <b>Planner</b></h2><button type="button" class="gi" data-a="guide" aria-label="Guide" title="Guide">ⓘ</button><button type="button" class="cog" data-a="tab" data-v="settings" aria-label="Settings" title="Settings"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button><button type="button" data-a="refresh">Refresh</button><button type="button" data-a="close">Close</button></div><div class="body"></div>`;
          document.body.appendChild(root);
          document.documentElement.style.overflow = "hidden";
          root.addEventListener("click", onClick);
          root.addEventListener("change", onChange);
          // Redraw once you're done with a field (e.g. after tapping the checkmark on the time picker).
          root.addEventListener("focusout", () => setTimeout(() => { if (pendingRender && !editing()) render(); }, 0));
          root.addEventListener("keydown", e => {
            const r = e.target.closest && e.target.closest("[data-a=toggle]");
            if (r && e.target === r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); r.click(); }
          });
          render(); refresh(false);
          timer = setInterval(() => refresh(false), 120e3);
        });
        function close() { if (!root) return; root.remove(); root = null; clearInterval(timer); document.documentElement.style.overflow = ""; }

        let pendingRender = false;
        const editing = () => { const a = document.activeElement; return root && a && root.contains(a) && a.tagName === "INPUT" && /^(time|number|text|password|search)$/.test(a.type); };
        function render() {
          if (!root) return;
          if (editing()) { pendingRender = true; return; }
          pendingRender = false;
          const cog = root.querySelector(".hd .cog"); if (cog) { cog.classList.toggle("on", cfg.tab === "settings"); cog.setAttribute("aria-pressed", cfg.tab === "settings"); }
          if (cfg.tab === "items" || cfg.tab === "exports" || cfg.tab === "shops") cfg.tab = "trips"; // those tabs now live inside the Overview (internally still "trips")
          const body = root.querySelector(".body");
          const y = body.scrollTop;
          if (!getKey()) {
            body.innerHTML = `<div class="card"><b>Add your API key</b><div class="keybox"><input id="ttp-key" type="password" maxlength="16" placeholder="16-character API key" autocomplete="off"><button type="button" class="pri" data-a="savekey">Save</button></div>
              <p class="msg">A Limited key lets the planner read your cash, perks and travel status. Stored in this browser only, sent only to api.torn.com.</p>${tosHTML()}</div>`;
            return;
          }
          const s = setup();
          body.innerHTML = oneCalc(() => statusHTML(s) +
            `<div class="seg tabsrow" role="tablist">${[["trips", "Overview"], ["timing", "Timing"], ["plan", "Plan"]].map(([k, l]) => `<button type="button" data-a="tab" data-v="${k}" class="${cfg.tab === k ? "on" : ""}" role="tab" aria-selected="${cfg.tab === k}">${l}</button>`).join("")}</div>` +
            (!yata || !items ? `<p class="msg">${loading ? "Loading abroad stock and prices…" : "No data yet. Tap Refresh."}</p>` :
              cfg.tab === "trips" ? tripsHTML(s) : cfg.tab === "timing" ? timingHTML(s) : cfg.tab === "plan" ? planHTML(s) : settingsHTML(s)));
          body.scrollTop = y;
        }

        function statusHTML(s) {
          const w = where();
          const p = me && me.perks;
          const now = Date.now() / 1000;
          const state = w.state === "outbound" ? `${dur((w.landAt - now) / 60)} to ${COUNTRIES[w.code].flag} ${esc(({ cay: "Cayman", uni: "UK", sou: "S. Africa" })[w.code] || COUNTRIES[w.code].name)}` :
            w.state === "abroad" ? `In ${flagName(w.code)}` : w.state === "returning" ? `${dur((w.landAt - now) / 60)} to Torn` : "In Torn";
          // Each country only updates when a player who shares stock (YATA or Prombot) is there, so ages differ.
          // Show the oldest of the fresh ones, and name countries not reported for 20+ minutes.
          const ago = m => m < 1 ? "now" : m < 60 ? Math.round(m) + "m" : dur(m);
          const ages = yata ? (enabledCountries().length ? enabledCountries() : Object.keys(COUNTRIES)).map(c => [c, ageMin(c)]).filter(a => a[1] != null).sort((a, b) => b[1] - a[1]) : [];
          const stale = ages.filter(a => a[1] >= 20), fresh = ages.filter(a => a[1] < 20);
          const ageTxt = !ages.length ? "—" : !fresh.length ? ago(ages[0][1]) :
            ago(fresh[0][1]) + stale.slice(0, 2).map(([c, m]) => ` · <span title="${esc(COUNTRIES[c].name)}">${COUNTRIES[c].flag} ${ago(m)}</span>`).join("") + (stale.length > 2 ? ` · +${stale.length - 2}` : "");
          const mins = m => m < 60 ? Math.round(m) + " min" : dur(m);
          const shown = stale.slice(0, 3), lo = shown[shown.length - 1], hi = stale[0];
          const who = stale.length > 3 ? shown.map(([c]) => COUNTRIES[c].name).join(", ") + " and others" : shown.map(([c]) => COUNTRIES[c].name).join(", ").replace(/, ([^,]*)$/, " and $1");
          const span = !stale.length ? "" : stale.length < 2 ? mins(hi[1]) : hi[1] < 60 ? Math.round(lo[1]) + "–" + mins(hi[1]) : mins(lo[1]) + " to " + mins(hi[1]);
          const checked = Date.now() - checkedAt < 8000 ? (stale.length ?
            `Checked just now. ${who} ${stale.length > 1 ? "haven't" : "hasn't"} been reported for ${span}.` :
            "Checked just now: all stock is up to date.") : "";
          return `<div class="status">
            <div class="top"><span class="st"><b>${state}</b><span class="sub">· stock ${ageTxt}</span></span><a class="btn" href="${TRAVEL_URL}">Agency</a></div>
            ${me && me.status && /hospital|jail/i.test(me.status.state || "") ? `<p class="msg">Torn says: ${esc(me.status.description || me.status.state)}.</p>` : ""}
            ${(() => { const o = HUB.share.baz && HUB.share.baz.out ? Object.values(HUB.share.baz.out) : []; return o.length ? `<p class="msg">Bazaar sold out: ${o.slice(0, 4).map(x => esc(x.name)).join(", ")}${o.length > 4 ? ` +${o.length - 4}` : ""}.</p>` : ""; })()}
            ${me && !p ? `<p class="msg">Your key can't read perks, so capacity and travel method use your settings.</p>` : ""}
            ${errMsg ? `<p class="msg err">${esc(errMsg)}</p>` : loading ? `<p class="msg">Updating…</p>` : checked ? `<p class="msg">${checked}</p>` : ""}
          </div>`;
        }

        // Torn's API terms ask for this table wherever you enter a key (torn.com/api.html).
        function tosHTML() {
          const rows = [["Data Storage", "No / Only locally (this browser)"], ["Data Sharing", "Nobody"], ["Purpose of Use", "Personal gain (planning your own trips)"],
            ["Key Storage & Sharing", "Not stored / Not shared (saved only in this browser, sent only to api.torn.com)"], ["Key Access Level", "Limited (needs money, perks and travel)"]];
          return `<details class="tos"><summary>API key terms (ToS)</summary><div class="tw"><table><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td style="text-align:left;white-space:normal">${v}</td></tr>`).join("")}</tbody></table></div>
            <p class="msg">Abroad stock is downloaded from YATA (yata.yt) and Prombot (api.prombot.co.uk), and a community restock model from GitHub. Your key and your Torn data are never sent to any of them.</p></details>`;
        }
        function loadText(l) { return l.picks.length ? l.picks.map(p => `${p.n}× ${esc(p.it.name)}`).join(" + ") : "Nothing worth buying"; }

        // Quick destination picker on the Trips, Items and Plan tabs (same setting as Settings → Destinations).
        // From "All", tapping a country shows only that one; tap more to add them, "All" to reset.
        const DEST_SHORT = { mex: "MEX", cay: "CAY", can: "CAN", haw: "HAW", uni: "UK", arg: "ARG", swi: "SWI", jap: "JPN", chi: "CHN", uae: "UAE", sou: "SA" };
        const hm = m => { const t = Math.round(m); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; }; // 180 → 3:00
        function destHTML(s) {
          const codes = Object.keys(COUNTRIES), n = codes.filter(c => cfg.countries[c]).length, all = n === codes.length;
          return `<div class="dh"><b>Destinations · ${all ? "all" : `${n} of ${codes.length}`}</b></div>
            <div class="dest" role="group" aria-label="Destinations">
              <button type="button" data-a="destall" class="${all ? "on" : ""}" aria-pressed="${all}"><span class="n"><span class="f">🌍</span>ALL</span><small>${codes.length}</small></button>
              ${codes.map(c => { const on = !!cfg.countries[c] && !all; return `<button type="button" data-a="dest" data-k="${c}" class="${on || all ? "on" : ""}" aria-pressed="${!!cfg.countries[c]}" aria-label="${esc(COUNTRIES[c].name)}"><span class="n"><span class="f">${COUNTRIES[c].flag}</span>${DEST_SHORT[c]}</span><small>${hm(oneWay(c, s))}</small></button>`; }).join("")}
            </div>`;
        }
        function modeHTML() { return ""; }

        function tripsHTML(s) {
          const list = trips(s), w = where();
          if (!list.length) return `${destHTML(s)}<p class="msg">No destinations picked. Tap ALL or a country above.</p>`;
          return `${modeHTML()}${destHTML(s)}
            <div class="list">${list.map(l => tripRow(l, s, w)).join("")}</div>`;
        }

        // Sold-out items in a country that would be worth flying for, best first.
        function soldOut(code, s) {
          return shop(code).filter(it => usable(it) && it.unit > 0 && it.qty <= 0).map(it => ({ it, solo: anyStock(() => loadout(code, s, it.id)) }))
            .filter(r => r.solo.units && r.solo.net > 0).sort((a, b) => b.solo.net - a.solo.net);
        }
        function soldOutLine(code, s) {
          const o = soldOut(code, s); if (!o.length) return "";
          return `<div class="r2 so">Sold out: ${o.slice(0, 3).map(r => `${esc(r.it.name)} (${short(r.solo.net)} a trip)`).join(", ")}${o.length > 3 ? ` and ${o.length - 3} more` : ""}</div>`;
        }
        function tripRow(l, s, w) {
          const key = "c:" + l.code, isOpen = open.has(key), here = (w.state === "abroad" || w.state === "outbound") && w.code === l.code;
          const low = (!l.risk || l.risk.why === "prior") && l.picks.some(p => p.it.qty < p.n * 2);
          const r = l.risk;
          return `<div class="row ${here ? "here" : ""} ${val(l) <= 0 ? "neg" : ""}" data-a="toggle" data-k="${key}" tabindex="0" aria-expanded="${isOpen}">
            <div class="r1"><span class="nm">${flagName(l.code)}${here ? `<span class="tag here">${w.state === "abroad" ? "You're here" : "Landing here"}</span>` : ""}${riskTag(r)}${low ? '<span class="tag warn">Low stock</span>' : ""}</span><span class="ph">${val(l) > 0 ? short(valHour(l)) + "/hr" : "—"}</span></div>
            <div class="r2">${outProfit(l) ? "Import: " : ""}${loadText(l)}${trashTag(l.trash)}</div>${outLine(l)}
            <div class="r2">${outProfit(l) ? `<b>${short(l.net + outProfit(l))}</b> both ways (${short(outProfit(l))} export + ${short(l.net)} import)` : `<b>${short(l.net)}</b> a trip`} · costs ${short(Math.max(l.spend, outProfit(l) ? l.out.need : 0) + l.ticket)}</div>
            ${safe() && r ? `<div class="r2">Expect <b>${short(l.exp)}</b>: ${Math.round(r.p * 100)}% chance of the full plan${r.wait ? ` after waiting up to ${dur(r.wait.upTo)} for the restock` : ""}, otherwise ${r.backup.picks.length ? `${short(r.backup.exp)} without ${esc(r.top.it.name)}` : `nothing worth buying (${short(r.backup.net)})`}</div>` : ""}
            ${isOpen ? shopHTML(l.code, s, l) : ""}
          </div>`;
        }

        // When an item is next expected to restock: { min (from now), due, src } or null if nothing is known.
        // Sold out: from your log (usual wait after selling out) or the outside sources. In stock: when it
        // should sell out plus the usual wait, or the outside sources' next restock.
        // ---- #90/#94 Prediction scorecard ----
        // Every restock the log has seen is checked against what each source would have said beforehand:
        //  - your log: the item's usual wait after selling out (leaving that restock out of the average),
        //  - Prombot: the restock time it gave before the restock happened (kept as they come in),
        //  - the community model: its restock rhythm (last restock + interval).
        // Each item then uses whichever source has been closest for it, once it has 2+ checked restocks.
        let preds = LS.get("ttp_preds", null); if (!preds || preds.v !== 1) preds = { v: 1, p: {} };
        function notePrombot(next) {
          if (!next) return;
          const nowM = Math.round(Date.now() / 60000); let ch = false;
          Object.entries(next).forEach(([k, t]) => {
            const pm = Math.round(t / 60); if (!(pm > nowM)) return;
            const a = preds.p[k] || (preds.p[k] = []), last = a[a.length - 1];
            if (last && Math.abs(last[1] - pm) <= 2) return;
            a.push([nowM, pm]); if (a.length > 80) a.splice(0, a.length - 80); ch = true;
          });
          if (!ch) return;
          Object.keys(preds.p).forEach(k => { preds.p[k] = preds.p[k].filter(x => x[0] > nowM - KEEP_MIN); if (!preds.p[k].length) delete preds.p[k]; });
          LS.set("ttp_preds", preds);
        }
        // Restocks the log has seen (absolute minutes), with when it sold out before each one if that's known.
        function restocksOf(k) {
          const a = hist.s[k] || [], out = [], cap = capOf(a); let zero = null;
          for (let i = 2; i + 1 < a.length; i += 2) {
            const t0 = a[i - 2], q0 = a[i - 1], t1 = a[i], q1 = a[i + 1], close = t1 - t0 <= 90;
            if (q0 > 0 && q1 === 0) zero = close ? hist.base + (t0 + t1) / 2 : null;
            else if (q0 === 0 && q1 === 0 && !sameSpell(t0, t1)) zero = null;
            else if (q0 === 0 && rise(q0, q1, cap)) { if (close) out.push({ at: hist.base + (t0 + t1) / 2, zero }); zero = null; }
          }
          return out;
        }
        const scoreCache = new Map();
        function score(code, id) {
          const k = code + ":" + id, a = hist.s[k] || [], pp = preds.p[k] || [];
          const mi = model && model.items && model.items[k];
          const key = a.length + ":" + (a.length ? a[a.length - 2] : 0) + ":" + pp.length + ":" + (mi ? mi[1] : 0);
          const c = scoreCache.get(k); if (c && c.key === key) return c.r;
          const rs = restocksOf(k), errs = { own: [], prom: [], model: [] };
          const waits = rs.filter(r => r.zero != null).map(r => r.at - r.zero);
          rs.forEach((r, i) => {
            if (r.zero != null) {
              const others = waits.slice(); others.splice(others.indexOf(r.at - r.zero), 1);
              if (others.length >= 2) errs.own.push(Math.abs(r.zero + median(others) - r.at));
            }
            if (mi && mi[0] > 0) { const I = mi[0] / 60, L = mi[1] / 60; errs.model.push(Math.abs(L + Math.round((r.at - L) / I) * I - r.at)); }
            const prev = i ? rs[i - 1].at : -Infinity, made = pp.filter(x => x[0] <= r.at - 5 && x[0] > prev);
            if (made.length) errs.prom.push(Math.abs(made[made.length - 1][1] - r.at));
          });
          const sum = e => e.length ? { n: e.length, err: median(e.slice(-10)), all: e } : null;
          const hc = hiddenCycle(code, id); // #164 one cycle ahead, checked on the log
          const r = { own: sum(errs.own), prom: sum(errs.prom), model: sum(errs.model), cyc: hc && hc.one.length ? { n: hc.one.length, err: median(hc.one), all: hc.one } : null };
          scoreCache.set(k, { key, r });
          return r;
        }
        const SRC_NAME = { own: "your log", prom: "Prombot", model: "community model", cyc: "your log's cycle" };
        function nextRestock(code, it) {
          const tr = trend(code, it.id), now = minNow(), own = !!tr && tr.wait != null, k = code + ":" + it.id, nowS = Date.now() / 1000;
          const cand = {};
          if (own) {
            if (it.qty <= 0) { if (tr.emptySince != null) { const r = tr.emptySince + tr.wait - now; cand.own = { min: Math.max(0, r), due: r < 0 }; } }
            else { const rate = tr.rate || ((outside(code, it.id) || {}).rate) || null; if (rate) cand.own = { min: Math.max(0, it.qty / rate - Math.max(0, now - tr.last)) + tr.wait }; }
          }
          { const n = cycNext(code, it.id, 0); if (n) cand.cyc = { min: n.min, err: n.err }; } // #164
          if (cfg.outside) {
            const pn = yata && yata.next && yata.next[k]; if (pn > nowS) cand.prom = { min: (pn - nowS) / 60 };
            const m = model && Date.now() - model.ts < 24 * 36e5 && model.items && model.items[k];
            if (m && m[0]) { const since = nowS - m[1]; let left = since < 0 ? -since : m[0] - (since % m[0]); if (left <= 0) left = m[0]; if (left < 48 * 3600) cand.model = { min: left / 60 }; }
          }
          const keys = Object.keys(cand); if (!keys.length) return null;
          const sc = score(code, it.id), rated = keys.filter(x => sc[x] && sc[x].n >= 2).sort((a, b) => sc[a].err - sc[b].err);
          // Best-scoring source; until there's a score: your log, then the sooner of Prombot and the model (as before).
          const pick = rated[0] || (cand.own ? "own" : cand.prom && (!cand.model || cand.prom.min <= cand.model.min) ? "prom" : "model");
          const c = cand[pick];
          return { min: c.min, due: !!c.due, src: SRC_NAME[pick], err: pick === "cyc" ? c.err : sc[pick] ? sc[pick].err : null, n: sc[pick] ? sc[pick].n : 0, cyc: pick === "cyc" };
        }
        // All items: how close each source has been, over every restock checked.
        function scoreSummary() {
          const all = { own: [], prom: [], model: [] };
          Object.keys(hist.s).forEach(k => { const [code, id] = k.split(":"); if (!COUNTRIES[code]) return; const r = score(code, Number(id)); ["own", "prom", "model"].forEach(x => { if (r[x]) all[x].push(...r[x].all); }) });
          const parts = ["own", "prom", "model"].filter(x => all[x].length >= 3).map(x => `${SRC_NAME[x]} usually within ${dur(Math.max(5, median(all[x])))} (${all[x].length} checked)`);
          return parts.length ? `Restock predictions checked against what happened: ${parts.join(", ")}. Each item uses whichever has been closest for it.` : "";
        }
        // Short clock for table cells: 3:45a / 3:45p (Torn time stays 24-hour).
        const clockS = ts => cfg.tct ? clock(ts) : clock(ts).replace(" AM", "a").replace(" PM", "p");

        // Every item a country sells: stock, price there, what the Item Market and a Torn shop pay, profit each,
        // and what a full load of just that item makes. Buyable first, then sold out, too dear, not worth it.
        // #95 A small chart of one item's logged stock (last 36 h), opened by tapping its Restock time.
        function stockChart(code, it) {
          const k = code + ":" + it.id, a = hist.s[k] || [], nowM = minNow(), from = nowM - 36 * 60;
          const pts = [], cap = capOf(a); for (let i = 0; i + 1 < a.length; i += 2) if (a[i] >= from - 90) pts.push([Math.max(from, a[i]), a[i + 1]]);
          const tr = trend(code, it.id), x = outside(code, it.id);
          // One plain line about the pattern.
          let cyc = null, src = "";
          if (tr && tr.wait != null) { cyc = tr.wait + (tr.sellMin || 0); src = "your log"; } else if (x && x.interval) { cyc = x.interval; src = "community model"; }
          const L = lasts(code, it, cyc);
          const rg = regularity(code, it.id);
          const reg = rg ? `${rg.label} (back ${dur(Math.max(1, rg.lo))}–${dur(Math.max(1, rg.hi))} after selling out, ${rg.n} restocks)` : tr && tr.restocks ? "too few restocks to tell how steady" : "";
          // #105 When it's sold out now: the window most restocks have come in (once that has passed, how long it's been out),
          // and the odds by the time you'd land if you left now.
          let win = "";
          if (it.qty <= 0 && tr && tr.emptySince != null) {
            const land = etaMin(code), A = minNow() + (land != null ? land : oneWay(code, setup())), bo = backOdds(code, it, tr.emptySince, A), abs = m => (hist.base + m) * 60;
            if (bo) win = `. ${minNow() > bo.hi ? `Out ${dur(minNow() - tr.emptySince)}, longer than 9 in 10 of its waits` : `Back between ${clockS(abs(bo.lo))} and ${clockS(abs(bo.hi))} (8 in 10 restocks)`}; ${land != null ? "when you land" : "if you left now, when you'd land"} (${clockS(abs(A))}): ${Math.round(bo.p * 100)}% it's there`;
          }
          // Japan Xanax, Dec 27: lately most restocks were gone by the log's next check, so some come and go unseen.
          const fast = goneFast(code, it.id);
          if (fast) win += `. Lately ${fast.k} of its last ${fast.n} restocks were gone within 5 min, so some come and go between the log's checks`;
          const line = [cyc ? `Restocks about every ${dur(cyc)}${src === "community model" ? " (community model)" : ""}` : "No restock pattern yet",
            L && L.src !== "guess" ? `lasts ~${dur(L.min)}` : "", reg, tr && tr.restocks ? `${tr.restocks} restock${tr.restocks === 1 ? "" : "s"} seen` : ""].filter(Boolean).join(" · ")
            + (() => { const nr = nextRestock(code, it); return nr && nr.err != null ? `. Next restock from ${nr.src}, usually within ${dur(Math.max(5, nr.err))} (${nr.n} checked)` : ""; })() + win;
          // #70 In stock by hour of the day (your time), from your log and the archive.
          const LR = longRun(code, it.id);
          const hours = !LR || LR.days < 3 ? "" : (() => {
            const off = cfg.tct ? 0 : -new Date().getTimezoneOffset(), cw = 340 / 24;
            const cells = Array.from({ length: 24 }, (_, j) => { const hu = ((j * 60 - off) / 60 % 24 + 24) % 24 | 0, v = LR.C[hu] ? LR.I[hu] / LR.C[hu] : null;
              return `<rect x="${(j * cw).toFixed(1)}" y="0" width="${(cw - 1).toFixed(1)}" height="12" rx="2" fill="${v == null ? "var(--ln)" : "var(--ok)"}" opacity="${v == null ? 1 : (0.12 + 0.88 * v).toFixed(2)}"><title>${j}:00 ${v == null ? "no data" : Math.round(v * 100) + "% in stock"}</title></rect>`; }).join("");
            const lab = (j, txt) => `<text x="${(j * cw).toFixed(1)}" y="24" font-size="10" fill="var(--mu)">${txt}</text>`;
            return `<svg viewBox="0 0 340 27" width="100%" role="img" aria-label="Share of time in stock by hour">${cells}${lab(0, cfg.tct ? "0:00" : "12a")}${lab(6, cfg.tct ? "6:00" : "6a")}${lab(12, cfg.tct ? "12:00" : "12p")}${lab(18, cfg.tct ? "18:00" : "6p")}</svg>
              <p class="msg">In stock by hour (${LR.days} days; darker = more often). ${LR.daily ? "It has a daily pattern, so the planner uses the hour you land." : "No clear daily pattern yet, so the planner uses its all-day share."}</p>`;
          })();
          if (pts.length < 2) return `<div class="chart"><p class="msg">No logged stock for ${esc(it.name)} in the last 36 hours yet.</p><p class="msg">${line}.</p>${hours}</div>`;
          const W = 340, H = 70, top = 8, X = t => ((t - from) / (nowM - from)) * W, max = Math.max(1, ...pts.map(p => p[1]));
          const Y = q => top + (H - top) * (1 - q / max);
          let path = "", gaps = "", marks = "";
          pts.forEach((p, i) => {
            const prev = pts[i - 1];
            if (prev && !sameSpell(prev[0], p[0])) { gaps += `<line x1="${X(prev[0]).toFixed(1)}" y1="${H}" x2="${X(p[0]).toFixed(1)}" y2="${H}" stroke="var(--mu)" stroke-dasharray="2 3"/>`; path += ` M${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`; }
            else path += `${i ? " L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`;
            if (prev && p[0] - prev[0] <= 90 && rise(prev[1], p[1], cap)) marks += `<line x1="${X(p[0]).toFixed(1)}" y1="${top}" x2="${X(p[0]).toFixed(1)}" y2="${H}" stroke="var(--ok)" stroke-dasharray="3 3" opacity=".7"/>`;
          });
          const last = pts[pts.length - 1];
          if (nowM - last[0] <= 90) path += ` L${W},${Y(last[1]).toFixed(1)}`;
          const lab = (t, anchor, txt) => `<text x="${X(t).toFixed(1)}" y="${H + 13}" text-anchor="${anchor}" font-size="10" fill="var(--mu)">${txt}</text>`;
          const abs = m => (hist.base + m) * 60;
          return `<div class="chart"><svg viewBox="0 0 ${W} ${H + 16}" width="100%" role="img" aria-label="${esc(it.name)} stock over the last 36 hours">
              <line x1="0" y1="${H}" x2="${W}" y2="${H}" stroke="var(--ln)"/>${marks}${gaps}
              <path d="${path}" fill="none" stroke="var(--ac)" stroke-width="1.6" stroke-linejoin="round"/>
              <text x="2" y="${top + 2}" font-size="10" fill="var(--mu)">${short(max).replace("$", "")}</text>
              ${lab(from, "start", clockS(abs(from)))}${lab(from + 18 * 60, "middle", clockS(abs(from + 18 * 60)))}${lab(nowM, "end", "now")}
            </svg><p class="msg">${line}.</p>${hours}</div>`;
        }
        // Your Flower / Toy Shop special slots on their own: what fills them on any trip to this country.
        function sideLoad(code, s) { return s.flower || s.plushie ? loadout(code, Object.assign({}, s, { general: 0, bring: 0 })) : null; }
        function sideLine(code, s) {
          const b = sideLoad(code, s); if (!b) return "";
          return `<p class="msg">Your ${s.flower ? s.flower + " flower" : s.plushie + " plushie"} slots: ${b.picks.length ? `${loadText(b)} on any trip here, +${short(b.profit)}` : "none in stock here"}. The rows use your other ${s.general}.</p>`;
        }
        function itemTable(code, s, l, extra) {
          const rows = itemRows(s, [code]), planned = new Set(((l && l.picks) || []).map(p => p.it.id));
          const WHY = { loss: "loses money", type: "type off", hidden: "hidden", noprice: "no price" };
          const run = liveRun && liveRun.code === code;
          // Two lines per item: its name (tap it for the Item Market), tags and full-load profit; then the numbers.
          return `<div class="sec">Import from ${esc(COUNTRIES[code].name)}</div>${sideLine(code, s)}<div class="tw"><table class="it c6"><thead><tr><th>Stock</th><th>Restock</th><th>Buy</th><th>Market</th><th>City</th><th>/hr</th></tr></thead><tbody>
            ${rows.map(r => { const it = r.it, mkt = tornPrice(it.id), npc = npcOf(it.id), hid = cfg.blacklist.includes(it.id), dim = r.g ? " out" : "", rs = nextRestock(code, it), rg = regularity(code, it.id);
              const load = r.g === 3 ? WHY[r.why] : r.g === 2 ? `need ${short(r.need)}` : `${r.n}× ${short(r.need)} → +${short(r.net)}`;
              const ea = it.sell > 0 ? `<span class="m"> · ${short(it.unit)} ea</span>` : "";
              return `<tr class="h${dim}"><td colspan="6"><span class="hl"><span class="n"><a href="${marketLink(it.id)}"${planned.has(it.id) ? ' class="pl"' : ""}>${esc(it.name)}</a></span><span class="ld">${load}${ea}<button type="button" class="x" data-a="${hid ? "unhide" : "hide"}" data-id="${it.id}">${hid ? "unhide" : "hide"}</button></span></span></td></tr>
                <tr class="v${dim}"><td>${it.qty > 0 ? it.qty.toLocaleString() : '<span class="tag warn">out</span>'}</td><td title="${rs ? esc(rs.src + (rs.err != null ? ", usually within " + dur(Math.max(5, rs.err)) : "") + (rg ? `, ${rg.label}` : "")) : ""}"><button type="button" class="rsb" data-a="chart" data-k="ch:${code}:${it.id}" aria-expanded="${open.has("ch:" + code + ":" + it.id)}">${rs ? (rs.due ? "due" : (rg && rg.label === "irregular" ? "~" : "") + clockS(nowSec() + rs.min * 60)) : "—"}</button></td><td>${short(it.cost)}</td>
                ${bzUsed(it.id) ? `<td class="best">${short(bzP(it.id))}<span class="m"> bz</span></td>` : `<td class="${mkt > 0 && !it.shop ? "best" : ""}">${mkt > 0 ? short(mkt) : "—"}</td>`}<td class="${it.shop ? "best" : ""}">${npc > 0 && !shopLocked(it) ? short(npc) : "—"}</td>
                <td class="${r.g < 3 && r.perHour > 0 ? "pos" : "neg"}">${r.g < 3 && r.perHour > 0 ? short(r.perHour) : "—"}</td></tr>
                ${open.has("ch:" + code + ":" + it.id) ? `<tr class="c"><td colspan="6">${stockChart(code, it)}</td></tr>` : ""}`; }).join("")}
            </tbody></table></div>
            ${extra || ""}
            <div class="acts"><button type="button" data-a="live" data-code="${code}" data-ids="${rows.map(r => r.it.id).join(",")}"${liveRun ? " disabled" : ""}>${run ? `Checking ${liveRun.done}/${liveRun.total}…` : "Refresh market prices"}</button><a href="${TRAVEL_URL}" class="btn pri">Fly to ${esc(COUNTRIES[code].name)}</a></div>`;
        }
        function shopHTML(code, s, l) {
          const main = l || loadout(code, s);
          return `<div class="det" data-stop="1">
            ${main.risk ? `<div class="bk ${main.risk.p < 0.45 ? "warn" : ""}"><b>Stock outlook:</b> ${outlook(main, s)}${wBtn(main)}</div>` : ""}
            ${main.picks.length ? skippedNote(code, s, main) : ""}
            ${itemTable(code, s, main, cfg.exports !== false ? exportTable(code, s) : "")}
          </div>`;
        }

        // What you can buy on the Item Market and sell at this country's shops on the flight out. Same two-line
        // layout as the import table.
        function exportTable(code, s) {
          const rows = exportRows(s, [code]);
          if (!rows.length) return `<div class="sec">Export to ${esc(COUNTRIES[code].name)}</div><p class="msg">No prices loaded for this country's items yet.</p>`;
          return `<div class="sec">Export to ${esc(COUNTRIES[code].name)}</div>
            <div class="tw"><table class="it"><thead><tr><th>Market</th><th>Shop pays</th><th>Each</th></tr></thead><tbody>
            ${rows.map(r => { const ok = r.each > 0, dim = ok && !r.short && !r.est && !r.thin ? "" : " out", altEach = r.alt ? r.pays - r.alt.price : 0;
              const load = !ok ? (r.alt ? "not from market" : "loses money") : r.short ? `need ${short(r.need)}` : r.est ? `maybe ${r.n}× +${short(r.profit)}` : r.thin ? `only 1 cheap listing: +${short(r.profit)}` : `${r.n}× ${short(r.need)} → +${short(r.profit)}`;
              return `<tr class="h${dim}"><td colspan="3"><span class="hl"><span class="n"><a href="${marketLink(r.it.id)}">${esc(r.it.name)}</a><span class="tag ${r.black ? "live" : "mu"}">${r.black ? "Black Market" : "75%"}</span>${ok && r.est ? '<span class="tag warn">unchecked</span>' : ok && !r.short && r.n < r.cap ? `<span class="tag mu">only ${r.n} cheap</span>` : ""}</span><span class="ld">${load}</span></span></td></tr>
                <tr class="v${dim}${r.alt ? " na" : ""}"><td>${r.mkt > 0 ? short(r.mkt) : "—"}</td><td class="best">${short(r.pays)}</td><td class="${ok ? "pos" : "neg"}">${r.mkt > 0 ? short(r.each) : "—"}</td></tr>
                ${r.alt ? `<tr class="a${dim}"><td colspan="3">${flagName(r.alt.from)} sells it for ${short(r.alt.price)}: +${short(altEach)} each if you bring it home first</td></tr>` : ""}`; }).join("")}
            </tbody></table></div>`;
        }

        // What to buy instead if the planned item(s) are gone when you land.
        function skippedNote(code, s, l) {
          const top = l.picks.length ? l.picks.reduce((a, b) => b.n * b.it.unit > a.n * a.it.unit ? b : a) : null;
          const b = top ? loadout(code, s, null, new Set([top.it.id])) : l;
          const floor = b.picks.length ? Math.min(...b.picks.map(p => p.it.unit)) : 0;
          const skipped = shop(code).filter(it => (!cfg.types[it.group] || cfg.blacklist.includes(it.id)) && it.cost > 0 && it.sell > 0 && it.unit > floor && (!cfg.respectStock || it.qty > 0))
            .sort((x, y) => y.unit - x.unit);
          if (!skipped.length) return "";
          const offGroups = [...new Set(skipped.filter(it => !cfg.types[it.group]).map(it => it.group))];
          const hidden = skipped.some(it => cfg.blacklist.includes(it.id) && cfg.types[it.group]);
          const names = skipped.slice(0, 4).map(it => `${esc(it.name)} (${short(it.unit)} each)`).join(", ") + (skipped.length > 4 ? ` and ${skipped.length - 4} more` : "");
          const label = g => TYPE_GROUPS.find(t => t[0] === g)[1];
          return `<div class="bk warn"><b>Not used:</b> ${names}. ${skipped.length === 1 ? "It's" : "They're"} worth more per item than the backup, but ${offGroups.length ? `${offGroups.map(label).join(" and ")} ${offGroups.length === 1 ? "is" : "are"} turned off in Settings → Item types` : ""}${offGroups.length && hidden ? ", and some are" : hidden ? (skipped.length === 1 ? "you hid it" : "you hid them") : ""}${offGroups.length && hidden ? " hidden" : ""}.
            ${offGroups.length ? `<div class="acts" style="margin-top:6px">${offGroups.map(g => `<button type="button" data-a="tog" data-o="types" data-k="${g}">Turn on ${esc(label(g))}</button>`).join("")}</div>` : ""}</div>`;
        }
        function backupHTML(code, s, l) {
          return `<div class="det" data-stop="1">${skippedNote(code, s, l)}${itemTable(code, s, l)}</div>`;
        }

        // The next trip's main item is likely gone: is there another destination whose main item is likely in
        // stock and that makes more, in the same time, than this trip's backup load? Uses live stock, leaving
        // at the same time. `spare` = unused minutes at the end of the plan that a slightly longer trip may use.
        function saferAlt(x, s, spare) {
          const cur = x.now, r = cur && cur.risk;
          if (!r || r.p >= 0.45) return null;
          const leaveIn = Math.max(0, (x.leave - Date.now() / 1000) / 60), budget = cur.mins + Math.max(0, spare || 0);
          let best = null;
          enabledCountries().filter(c => c !== x.code).forEach(c => {
            const first = withRisk(loadout(c, s), s, leaveIn);
            if (!first.risk || first.risk.p < 0.75 || first.mins > budget) return;
            const n = Math.floor(budget / first.mins);
            let total = first.exp;
            for (let i = 1; i < n; i++) total += withRisk(loadout(c, s), s, leaveIn + i * first.mins).exp;
            if (!best || total > best.total) best = { l: first, n, total, mins: n * first.mins };
          });
          return { best: best && best.total > r.backup.exp ? best : null, floor: r.backup.exp };
        }
        function saferHTML(x, s, spare) {
          const a = saferAlt(x, s, spare); if (!a) return "";
          if (!a.best) return `<div class="bk" data-stop="1" style="margin-top:6px"><b>Safer option:</b> none. No other picked destination with its main item likely in stock beats this trip's backup (${short(a.floor)}) in the same time.</div>`;
          const b = a.best, r = b.l.risk;
          return `<div class="bk good" data-stop="1" style="margin-top:6px"><button type="button" class="pri" style="float:right;margin:0 0 4px 8px" data-a="takesafer" data-code="${b.l.code}" data-n="${b.n}" data-mins="${b.mins}">Switch</button><b>Safer option:</b> ${flagName(b.l.code)}${b.n > 1 ? ` × ${b.n}` : ""}: ${loadText(b.l)}${b.n > 1 ? " each trip" : ""}. About <b>${short(b.total)}</b> expected, home ${clock(x.leave + b.mins * 60)}, against ${short(a.floor)} from the backup here. ${r.why === "prior" ? `${esc(r.top.it.name)}'s stock is still being learned, so its ${Math.round(r.p * 100)}% chance is a guess for a ${dur(oneWay(b.l.code, s))} flight.` : `${esc(r.top.it.name)} has a ${Math.round(r.p * 100)}% chance of being there.`}</div>`;
        }

        // #108 Why each backup item is expected to be there when you land.
        function backupWhy(code, b, landAt) {
          const odds = b.odds && b.odds.length ? b.odds : b.picks.map(p => ({ p, c: 1 }));
          const nowS = Date.now() / 1000;
          return odds.map(({ p, c }) => {
            const it = p.it, nr = nextRestock(code, it), pct = Math.round(c * 100);
            let why;
            if (it.qty <= 0) why = nr ? `restocks about ${clock(nowS + nr.min * 60)}, ${nowS + nr.min * 60 <= landAt ? "before" : "after"} you land` : "sold out now";
            else { const tr = trend(code, it.id), x = outside(code, it.id), rate = (tr && tr.rate) || (x && x.rate);
              const outAt = rate ? nowS + (it.qty / rate) * 60 : null;
              why = outAt && outAt < landAt ? `${it.qty.toLocaleString()} in stock, may run out about ${clock(outAt)}` : `${it.qty.toLocaleString()} in stock${rate ? ", should last past your landing" : ""}`; }
            return `${esc(it.name)}: ${why}${pct < 95 ? ` (${pct}% likely)` : ""}.`;
          }).join(" ");
        }
        // #119 Why a later trip's main item is or isn't likely there when you land, and what the expected value
        // already counts if it's gone. The next trip has its own lines (Heads up / Stock outlook).
        function laterWhy(x, s) {
          const r = x.l.risk;
          if (r && r.wait && !x.now && !x.first && !x.fixed && !x.timed) return `<div class="bk" data-stop="1">Lands ${clock(x.abroad)}${x.n > 1 ? " on the first trip" : ""}. ${esc((r.wait.it || r.top.it).name)} ${(() => { const q = (r.wait.p0 != null ? r.wait.p0 : r.p0) || 0; return `${q < 0.45 ? "is likely" : "may be"} sold out then (${Math.round(q * 100)}% chance it's there)`; })()}, but ${waitTxt(r, m => clock(Date.now() / 1000 + m * 60), (x.abroad - Date.now() / 1000) / 60).replace("<b>Wait at the shop:</b> ", "").replace(/^I/, "i")}</div>`;
          if (!r || x.now || x.first || x.fixed || x.picked || x.timed || r.p >= 0.75) return "";
          const nm = esc(r.top.it.name), pct = Math.round(r.p * 100), c = r.cy;
          let t = `Lands ${clock(x.abroad)}${x.n > 1 ? " on the first trip" : ""}. `;
          if (c && (c.j >= 0 || x.abroad - c.prev < c.lasts * 60)) t += `${nm} restocks about ${clock(c.prev)}, ${dur((x.abroad - c.prev) / 60)} before you land, and a restock usually sells out within ${dur(c.lasts)}${c.src === "guess" ? " (a guess until your log sees it)" : ""}, so it ${r.p < 0.45 ? "is likely gone again" : "may be gone"} by then (${pct}%). Next restock about ${clock(c.next)}${c.j >= 1 ? "; restocks this far ahead are less certain" : ""}.`;
          else if (c) t += `You land before ${nm}'s next restock, expected about ${clock(c.next)} (${pct}%).`;
          else if (r.why === "log") t += `${nm} is ${pct}% likely there then, from how often it was in stock that long after selling out.`;
          else if (r.why === "share") t += `${nm} was in stock ${pct}% of the time over the last ${Math.round(r.tr.span / 60)} h, and its restocks can't be timed yet, so that's the chance used.`;
          else if (r.why === "prior") t += `${nm}'s stock is still being learned, so ${pct}% is a guess for a ${dur(oneWay(x.code, s))} flight.`;
          else t += `${nm}: ${pct}% chance it's there.`;
          const b = r.backup;
          t += b && b.picks.length ? ` If it's gone you'd buy ${loadText(b)} instead (about ${short(b.exp)}); the expected value already counts that.` : " Nothing else there is worth buying if it's gone.";
          return `<div class="bk${r.p < 0.45 ? " warn" : ""}" data-stop="1">${t}</div>`;
        }
        // #126 Items worth more each than something in the trip, left out because they're unlikely there.
        function leftOut(l) {
          const sk = l && l.skipped; if (!sk || !sk.length || !l.picks.length) return "";
          const floor = Math.min(...l.picks.map(p => p.it.unit)), seen = new Set();
          const list = sk.filter(x => x.it.unit > floor && !seen.has(x.it.id) && seen.add(x.it.id)).sort((a, b) => b.it.unit - a.it.unit).slice(0, 3);
          return list.length ? `<div class="r2">Left out: ${list.map(x => `${esc(x.it.name)} (${x.race ? raceTxt(x.race) : x.wait ? `waiting ${dur(x.wait)} for it makes less` : `${Math.round(x.p * 100)}% likely when you land`})`).join(", ")}</div>` : "";
        }
        function planHTML(s) {
          const p = plan(s);
          const hrs = (p.end - p.shownStart) / 3600;
          // Per hour counts flight time only (round trip incl. buying/selling), not waiting between trips.
          const flyMin = p.steps.reduce((n, x) => n + spanMin(x.l), 0);
          const airMin = p.steps.reduce((n, x) => n + (x.first ? Math.max(0, (x.back - p.shownStart) / 60) : x.l.mins), 0);
          const rate = (net, mins) => mins > 0 ? short(net / (mins / 60)) + "/hr" : "";
          // Merge back-to-back repeats of the same trip into one entry.
          const groups = [];
          const bucket = y => { const r = (y.now || y.l).risk; return !r ? "" : r.wait ? "w" : r.why === "prior" && !r.cy ? "l" : r.p >= 0.75 ? "t" : r.p >= 0.45 ? "m" : "g"; };
          p.steps.forEach(x => {
            const g = groups[groups.length - 1];
            const warned = y => y.now && y.now.risk && y.now.risk.p < 0.45; // keep a flagged next trip on its own line
            if (g && !x.first && !g.first && !x.fixed && !g.fixed && !x.timed && !g.timed && !(x.wait >= 1) && !warned(g) && g.code === x.code && bucket(g) === bucket(x) && loadText(g.l) === loadText(x.l) && !g.l.out === !x.l.out) { g.n++; g.back = x.back; g.total += val(x.l); }
            else groups.push(Object.assign({}, x, { n: 1, total: val(x.l) }));
          });
          const maxCost = Math.max(0, ...p.steps.map(x => Math.max(x.l.spend, outProfit(x.l) ? x.l.out.need : 0) + x.l.ticket));
          const steps = groups.map((x, i) => {
            const key = "p:" + i + ":" + x.code, isOpen = open.has(key), cost = Math.max(x.l.spend, outProfit(x.l) ? x.l.out.need : 0) + x.l.ticket;
            return `<li data-a="toggle" data-k="${key}" tabindex="0" aria-expanded="${isOpen}">
              <div class="tl-top"><b>${flagName(x.code)}${x.n > 1 ? ` × ${x.n}` : ""}${x.fixed ? '<span class="tag here">Alert set</span>' : x.picked ? '<span class="tag here">Your pick</span>' : riskTag((x.now || x.l).risk, x.first === "abroad" ? null : x.abroad)}</b><span class="t">${x.first === "abroad" ? "now" : x.first ? "land " + clock(x.abroad) : clock(x.leave) + dayTag(x.leave)} → ${clock(x.back)}${dayTag(x.back)}</span></div>
              <div class="r2">${x.first === "abroad" ? "Buy here, then fly home. " : x.first ? "Buy when you land, then fly home. " : x.n > 1 ? "Each trip: " : ""}${outProfit(x.l) ? "import " : ""}${loadText(x.l)}</div>${trashLine(x.l)}${outLine(x.l)}${leftOut(x.l)}
              <div class="r2"><b>${short(x.total)}</b>${safe() ? " expected" : ""} · <b>${rate(val(x.l), spanMin(x.l))}</b> · costs <b>${short(cost)}</b>${x.n > 1 ? " a trip" : ""}</div>
              ${(x.now || x.first) && (x.now || x.l).risk && (x.now || x.l).risk.p < 0.45 ? `<div class="bk warn" data-stop="1"><b>Heads up:</b> ${outlook(x.now || x.l, s)} ${(() => { const b = (x.now || x.l).risk.backup; return b.picks.length ? `Backup: ${loadText(b)} for ${short(b.exp)}. ${backupWhy(x.code, b, x.abroad)}` : "No backup likely in stock here."; })()}</div>${saferHTML(x, s, x.spare)}` : ""}
              ${(x.now || x.first) && (x.now || x.l).risk && (x.now || x.l).risk.p >= 0.45 && (x.now || x.l).risk.p < 0.75 && (x.now || x.l).risk.why !== "prior" ? `<div class="bk" data-stop="1">${outlook(x.now || x.l, s)}</div>` : ""}
              ${(x.now || x.first) && (x.now || x.l).risk && (x.now || x.l).risk.wait ? `<div class="bk" data-stop="1">${outlook(x.now || x.l, s)}${wBtn(x.now || x.l)}</div>` : ""}
              ${laterWhy(x, s)}
              ${x.picked ? `<div class="bk" data-stop="1">You switched to this safer trip; the rest of the day is planned around it. <button type="button" data-a="undosafer">Undo</button></div>` : ""}
              ${x.timed ? `<div class="bk" data-stop="1">${x.wait >= 1 ? `Wait ${dur(x.wait)}, then leave` : "Leave"} ${clock(x.leave)} to land ${x.timed.early ? `${x.timed.early} min before` : (x.abroad - x.timed.restock) / 60 > 5 ? `${Math.round((x.abroad - x.timed.restock) / 60)} min after` : "just after"} the ${esc(x.timed.it.name)} restock expected about <b>${clock(x.timed.restock)}</b>${x.timed.early ? " and wait for it" : ""}.${x.timed.lasts ? ` It usually sells out within ${dur(x.timed.lasts)}${x.timed.src === "guess" ? " (a guess until your log sees it)" : ""}.` : ""}${x.l.risk && x.l.risk.p < 0.75 ? ` Counted at a ${Math.round(x.l.risk.p * 100)}% chance${x.l.risk.cy && x.l.risk.cy.j >= 1 ? ", since restocks this far ahead are less certain" : ""}.` : ""}</div>` : ""}
              ${x.fixed ? `<div class="bk" data-stop="1">Timed to land ${gapWord((x.abroad - x.fixed.restock) / 60)} the ${esc(x.fixed.it.name)} restock expected about <b>${clock(x.fixed.restock)}</b>. The other trips are planned around it; the time moves if the prediction does. <button type="button" data-a="depart" data-code="${x.code}" data-id="${x.fixed.it.id}" style="margin-left:6px">Remove</button></div>` : ""}
              <div class="r2">${x.n > 1 ? `${short(x.l.net + outProfit(x.l))} profit a trip, ${dur(spanMin(x.l))} each${x.l.wait ? " (with the wait)" : ""}` : x.first ? `Home ${clock(x.back)}` : `Land ${clock(x.abroad)}, home ${clock(x.back)}`}</div>
              <div class="hint">${isOpen ? "Hide items ▾" : "All items here ▸"}</div>
              ${isOpen ? backupHTML(x.code, s, x.l) : ""}
            </li>`;
          }).join("");
          return `${modeHTML()}${destHTML(s)}<div class="card"><div class="fg">
              <label for="ttp-from">From<span class="h">${cfg.from ? "Tap Now to start from now again" : "Starting now. Pick a time to start later"}</span></label><span class="fx">${cfg.from ? '<button type="button" data-a="fromnow">Now</button>' : ""}<input id="ttp-from" type="time" value="${esc(cfg.from)}" data-f="from" aria-label="Start time"></span>
              <label for="ttp-until">Fly until<span class="h">${cfg.tct ? "Torn time (TCT)" : "Your local time"}</span></label><input id="ttp-until" type="time" value="${esc(cfg.until)}" data-f="until">
              <label for="ttp-untilAbroad">Last trip lands<span class="h">${endsAbroad() ? "Abroad by then; you fly home after" : "Back in Torn by then"}</span></label><select id="ttp-untilAbroad" data-f="untilAbroad"><option value=""${endsAbroad() ? "" : " selected"}>In Torn</option><option value="1"${endsAbroad() ? " selected" : ""}>Abroad</option></select>
            </div></div>
            <div class="hero"><div><div class="big">${short(p.total)}</div><div class="sub">${safe() ? "expected, " : ""}${p.steps.length} trip${p.steps.length === 1 ? "" : "s"}</div></div>
              <div class="sub">${clock(p.shownStart)}${dayTag(p.shownStart)} to ${clock(p.end)}${dayTag(p.end)} (${dur(hrs * 60)})${(() => { const b = p.steps.length ? p.steps[p.steps.length - 1].back : 0; return b > p.end + 60 ? `, home ${clock(b)}` : ""; })()}<br><b>${flyMin ? short(p.total / (flyMin / 60)) : "$0"}</b> per hour flying<br>${dur(airMin)} in the air${hrs * 60 - airMin >= 5 ? `, ${dur(hrs * 60 - airMin)} on the ground` : ""}${maxCost ? `<br>Needs up to <b>${short(maxCost)}</b> cash a trip` : ""}</div></div>
            ${p.dropped.length ? `<p class="msg">Not in the plan: your alert for ${p.dropped.map(f => `${esc(f.fixed.it.name)} (${flagName(f.code)}, leave ${clock(f.leave)})`).join(", ")}, because it overlaps another alert trip or ends after your flying hours. The alert itself is still on.</p>` : ""}
            ${(() => { if (ppRun) return '<p class="msg">Checking live prices…</p>';
              const ids = [...new Set(p.steps.flatMap(x => (x.l.picks || []).map(y => y.it.id)))].filter(id => !viaShop(id)), n = ids.filter(id => liveP(id)).length, b = ids.filter(bzUsed).length;
              const t = [n ? `Uses live market prices${n === ids.length ? "" : ` for ${n} of ${ids.length} items`}.` : "",
                b ? `Sells ${b === ids.length ? (b === 1 ? "it" : `all ${b}`) : `${b} of ${ids.length}`} at bazaar prices.` : "",
                cfg.sellBaz && bzErr ? "weav3r.dev didn't answer." : ""].filter(Boolean).join(" ");
              return t ? `<p class="msg">${t}</p>` : ""; })()}
            ${p.loose ? `<p class="msg">Nothing is ${Math.round(sureMin() * 100)}% likely to be there, so these are the best of what's at least 50% likely.</p>` : ""}
            ${p.steps.length ? `<ol class="tl">${steps}</ol>` : `<p class="msg">No ${safe() ? `trip with items at least ${Math.round(sureMin() * 100)}% likely to be there` : "profitable round trip"} fits before ${clock(p.end)}. Try ${safe() ? "more countries, a later end time, or a lower <b>Plan: how sure</b> in ⚙" : "a later end time"}.</p>`}
            ${p.steps.length && !p.loose && safe() && p.idle >= 60 && p.idleFits ? `<p class="msg">${dur(p.idle)} of your flying time is left empty: no picked country has items at least ${Math.round(sureMin() * 100)}% likely to be there then. Pick more countries or lower <b>Plan: how sure</b> in ⚙ to fill it.</p>` : ""}`;
        }

        // Which outside downloads worked last time (also the quickest way to check them on a new device).
        function srcInfo() {
          const ok = (yata && yata.ok) || { yata: !!yata }, nowS = Date.now() / 1000;
          const nx = yata && yata.next ? Object.values(yata.next).filter(t => t > nowS).length : 0;
          const mk = v => v ? "✓" : "✕ not reached";
          let t = `Stock feeds: YATA ${mk(ok.yata)}`;
          // #161
          const bmn = bmk && bmk.ids ? bmk.ids.length : 0, bmAge = bmk ? (Date.now() - bmk.ts) / 60000 : 0;
          t += ` · Black Market prices: ${!bmk ? "not read yet" : !bmn ? "none in Torn's item list (the feed's are used)" : `Torn ✓ ${bmn} item${bmn === 1 ? "" : "s"}, ${ago(bmAge)}${bmk.err ? ` (last re-read: ✕ ${bmk.err})` : ""}${bmAge > 30 ? "; too old, the feed's are used" : ""}`}`;
          if (cfg.outside) {
            t += ` · Prombot ${mk(ok.prom)}${ok.prom ? ` (${nx} restock time${nx === 1 ? "" : "s"})` : ""}`;
            t += ` · Restock model: ${model ? `${Object.keys(model.items).length} items, loaded ${ago((Date.now() - model.ts) / 60000)}` : "not loaded yet"}`;
          }
          if (logRepo()) {
            const r = rlog && rlog.repo === logRepo() ? rlog : null, age = r && r.ts ? (Date.now() / 1000 - r.ts) / 60 : null;
            t += ` · Stock log: ${!r ? "not loaded yet" : r.err && !r.ts ? "✕ " + r.err : age > 120 ? `⚠ last run ${ago(age)}. Open the repository's Actions tab and re-enable the job` : `✓ last run ${ago(age)}`}${arch && arch.repo === logRepo() ? ` · archive: ${arch.days ? `${arch.days} older day${arch.days === 1 ? "" : "s"} added` : "nothing older than your log yet"}` : ""}`;
            if (health && health.repo === logRepo()) t += ` · Log check: ${health.issues.length ? "⚠ " + health.issues.map(x => esc(x.txt)).join("; ") : "✓"}`;
          }
          return t + ".";
        }
        // ⚙ You bring: what you take abroad (medical items), how many, and what each costs.
        function bringHTML() {
          const list = cfg.bring || [], slots = bringSlots(), nm = id => esc(nameOf(id)), pr = id => tornPrice(id) > 0 ? short(tornPrice(id)) : "";
          const med = items ? Object.keys(items.map).filter(id => items.map[id][1] === "Medical").sort((a, b) => String(items.map[a][0]).localeCompare(String(items.map[b][0]))) : [];
          return `<div class="card"><b>You bring</b><div class="fg">
              ${list.map(b => `<label for="ttp-br${b.id}">${nm(b.id)}<span class="h">${pr(b.id) ? pr(b.id) + " each" : "No price, so never trashed"}</span></label><span class="fx"><input class="n" id="ttp-br${b.id}" type="number" min="0" max="10" inputmode="numeric" data-bring="${b.id}" value="${b.n}"><button type="button" data-a="unbring" data-id="${b.id}" aria-label="Remove ${nm(b.id)}">✕</button></span>`).join("")}
              <label for="ttp-bringAdd">${list.length ? "Add another" : "Add an item"}<span class="h">${slots ? `Uses ${slots} slot${slots === 1 ? "" : "s"}` : "Uses a travel slot"}</span></label><select id="ttp-bringAdd" data-bring="add"><option value="">${med.length ? "Medical items" : "Item list not loaded"}</option>${med.map(id => `<option value="${id}">${nm(id)}${pr(id) ? " · " + pr(id) : ""}</option>`).join("")}</select>
            </div></div>`;
        }
        function onBring(el) {
          const list = (cfg.bring || []).map(b => Object.assign({}, b)), k = el.dataset.bring;
          if (k === "add") { const id = Number(el.value); if (!id) return; const b = list.find(x => x.id === id); if (b) b.n = Math.min(10, b.n + 1); else list.push({ id, n: 1 }); }
          else { const b = list.find(x => x.id === Number(k)); if (b) b.n = Math.max(0, Math.min(10, Math.round(Number(el.value) || 0))); }
          cfg.bring = list.filter(b => b.n > 0); save(); render();
        }
        function settingsHTML(s) {
          const p = me && me.perks;
          const sel = (f, opts) => `<select data-f="${f}" id="ttp-${f}">${opts.map(([v, l]) => `<option value="${v}"${String(cfg[f]) === v ? " selected" : ""}>${l}</option>`).join("")}</select>`;
          const tog = (obj, list) => `<div class="tog">${list.map(([k, l]) => `<button type="button" data-a="tog" data-o="${obj}" data-k="${k}" class="${cfg[obj][k] ? "on" : ""}" aria-pressed="${!!cfg[obj][k]}">${l}</button>`).join("")}</div>`;
          const detected = p ? `${METHODS[p.method].label}${p.book ? " + book" : ""}` : "unknown";
          return `<div class="card"><b>Travel</b><div class="fg">
              <label for="ttp-method">Travel method<span class="h">Detected: ${esc(detected)}. ${esc(flightsNote(s))}</span></label>${sel("method", [["auto", "Auto"], ["standard", "Standard"], ["airstrip", "Airstrip"], ["private", "Private (WLT)"], ["business", "Business Class"]])}
              <label for="ttp-book">Mailing Yourself Abroad<span class="h">25% shorter flights</span></label>${sel("book", [["auto", "Auto"], ["on", "On"], ["off", "Off"]])}
              <label for="ttp-capOverride">Carry capacity<span class="h">Auto: ${METHODS[s.method].base} base + ${p ? p.bonus : 0} from perks</span></label><input class="n" id="ttp-capOverride" type="number" min="1" placeholder="auto" data-f="capOverride" value="${esc(cfg.capOverride)}">
              <label for="ttp-special">Flower / Toy Shop special<span class="h">+5 flowers or plushies</span></label>${sel("special", [["auto", "Auto"], ["none", "None"], ["flower", "+5 flowers"], ["plushie", "+5 plushies"]])}
              <label for="ttp-tourism">Tourism Day<span class="h">Doubles capacity</span></label><input id="ttp-tourism" type="checkbox" data-f="tourism"${cfg.tourism ? " checked" : ""}>
            </div>${p && p.lines.length ? `<details><summary>Capacity perks found</summary><p class="msg" style="margin-top:6px">${p.lines.map(esc).join("<br>")}</p></details>` : ""}</div>

            ${bringHTML()}
            <div class="card"><b>Money</b><div class="fg">
              <label for="ttp-maxCash">Max cash per trip<span class="h">Blank = no limit</span></label><input class="n" id="ttp-maxCash" type="number" min="0" placeholder="cash" data-f="maxCash" value="${esc(cfg.maxCash)}">
              <label for="ttp-tax">Market tax %<span class="h">Taken off sell prices</span></label><input class="n" id="ttp-tax" type="number" min="0" max="50" step="0.5" data-f="tax" value="${esc(cfg.tax)}">
              <label for="ttp-transfer">Minutes per trip to buy and sell</label><input class="n" id="ttp-transfer" type="number" min="0" max="60" data-f="transfer" value="${esc(cfg.transfer)}">
              <label for="ttp-maxWait">Wait abroad for a restock (minutes)<span class="h">0 = never wait</span></label><input class="n" id="ttp-maxWait" type="number" min="0" max="120" data-f="maxWait" value="${esc(cfg.maxWait)}">
              <label for="ttp-sureMin">Plan: how sure (%)<span class="h">Higher = steadier, sometimes less money</span></label><input class="n" id="ttp-sureMin" type="number" min="50" max="95" step="5" data-f="sureMin" value="${esc(cfg.sureMin)}">
              <label for="ttp-safeRank">Safe ranking<span class="h">Off = assume everything is in stock</span></label><input id="ttp-safeRank" type="checkbox" data-f="safeRank"${safe() ? " checked" : ""}>
              <label for="ttp-exports">Count exports<span class="h">Sell on the flight out</span></label><input id="ttp-exports" type="checkbox" data-f="exports"${cfg.exports !== false ? " checked" : ""}>
              <label for="ttp-sellBaz">Sell through my bazaar<span class="h">At the lowest bazaar or market listing (weav3r) minus your undercut</span></label><input id="ttp-sellBaz" type="checkbox" data-f="sellBaz"${cfg.sellBaz ? " checked" : ""}>
              <label for="ttp-shopSale">Count shop sales<span class="h">When a shop beats the market</span></label><input id="ttp-shopSale" type="checkbox" data-f="shopSale"${cfg.shopSale !== false ? " checked" : ""}>
              <label for="ttp-nikeh">Nikeh shop unlocked<span class="h">Off = value its items at market</span></label><input id="ttp-nikeh" type="checkbox" data-f="nikeh"${nikehOn() ? " checked" : ""}>
              <label for="ttp-hideLoss">Hide imports that lose money</label><input id="ttp-hideLoss" type="checkbox" data-f="hideLoss"${cfg.hideLoss ? " checked" : ""}>
              <label for="ttp-respectStock">Only buy what's in stock<span class="h">Off = assume a full load is always there</span></label><input id="ttp-respectStock" type="checkbox" data-f="respectStock"${cfg.respectStock ? " checked" : ""}>
              <label for="ttp-tct">Show Torn time (TCT)</label><input id="ttp-tct" type="checkbox" data-f="tct"${cfg.tct ? " checked" : ""}>
              <label for="ttp-shopHelper">Abroad shop helper<span class="h">Outlines the planned item in the foreign shop</span></label><input id="ttp-shopHelper" type="checkbox" data-f="shopHelper"${cfg.shopHelper ? " checked" : ""}>
              <label for="ttp-shopBar">Plan box at the top of the shop<span class="h">Off = only the "Plan: buy" tags next to the items</span></label><input id="ttp-shopBar" type="checkbox" data-f="shopBar"${cfg.shopBar !== false ? " checked" : ""}>
              <label for="ttp-autoFill">Fill in the quantity<span class="h">You still tap Torn's Buy yourself</span></label><input id="ttp-autoFill" type="checkbox" data-f="autoFill"${cfg.autoFill ? " checked" : ""}>
            </div></div>

            <div class="card"><b>Stock trends</b><div class="fg">
              <label for="ttp-learn">Learn stock trends<span class="h">Every 10 min while Torn is open</span></label><input id="ttp-learn" type="checkbox" data-f="learn"${cfg.learn ? " checked" : ""}>
              <label for="ttp-logRepo">Stock log (GitHub)<span class="h">user/repo. Blank = off</span></label><input id="ttp-logRepo" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="user/torn-stock-log" data-f="logRepo" value="${esc(cfg.logRepo)}">
              <label for="ttp-outside">Outside restock estimates<span class="h">Prombot and the community model</span></label><input id="ttp-outside" type="checkbox" data-f="outside"${cfg.outside ? " checked" : ""}>
              <label for="ttp-timingHours">Timing follows plan hours<span class="h">Off = Timing shows any hour</span></label><input id="ttp-timingHours" type="checkbox" data-f="timingHours"${timingHours() ? " checked" : ""}>
              <label for="ttp-lead">Departure alert lead (minutes)<span class="h">How early the "time to leave" banner appears</span></label><input id="ttp-lead" type="number" min="0" max="30" inputmode="numeric" data-f="departLead" value="${esc(cfg.departLead)}">
            </div>${(() => { const h = histInfo(); return `<p class="msg">${h.items ? `Logged ${h.hours < 1 ? Math.round(h.hours * 60) + " min" : Math.round(h.hours * 10) / 10 + " h"} of stock for ${h.items} items (10 days kept).` : "No stock history yet. It builds up as you browse Torn."}</p><p class="msg">${srcInfo()}</p>${(() => { const t = scoreSummary(); return t ? `<p class="msg">${t}</p>` : ""; })()}${h.items ? `<div class="acts"><button type="button" data-a="clearhist">Clear stock history</button></div>` : ""}`; })()}</div>

            <div class="card"><b>Item types</b>${tog("types", TYPE_GROUPS.map(([k, l]) => [k, l]))}</div>
            <div class="card"><b>Destinations</b>${tog("countries", Object.entries(COUNTRIES).map(([k, c]) => [k, c.flag + " " + c.name]))}</div>
            <div class="card"><b>Hidden items</b>${cfg.blacklist.length ? `<div class="tog">${cfg.blacklist.map(id => `<button type="button" data-a="unhide" data-id="${id}">${esc(items && items.map[id] ? items.map[id][0] : "Item " + id)} ✕</button>`).join("")}</div>` : `<p class="msg">None.</p>`}</div>`;
        }

        function onClick(e) {
          const a = e.target.closest("[data-a]");
          if (!a) return;
          if (a.tagName === "A") return;
          const act = a.dataset.a;
          if (act === "toggle") { if (e.target.closest("[data-stop]")) return; const k = a.dataset.k; open.has(k) ? open.delete(k) : open.add(k); render(); return; }
          if (act === "none") return;
          e.stopPropagation();
          if (act === "close") close();
          else if (act === "guide") HUB.openGuide("travel");
          else if (act === "refresh") refresh(true);
          else if (act === "dest") {
            const codes = Object.keys(COUNTRIES), k = a.dataset.k;
            if (codes.every(c => cfg.countries[c])) codes.forEach(c => { cfg.countries[c] = c === k; });
            else { cfg.countries[k] = !cfg.countries[k]; if (!codes.some(c => cfg.countries[c])) codes.forEach(c => { cfg.countries[c] = true; }); }
            save(); render();
          }
          else if (act === "landstep") { try { document.activeElement && document.activeElement.blur(); } catch (e2) {} cfg.landAfter = Math.max(-30, Math.min(60, landAfter() + Number(a.dataset.d))); save(); render(); }
          else if (act === "chart") { const k = a.dataset.k; open.has(k) ? open.delete(k) : open.add(k); render(); }
          else if (act === "takesafer") { cfg.firstPick = { code: a.dataset.code, n: Number(a.dataset.n) || 1, until: Date.now() / 1000 + ((Number(a.dataset.mins) || 60) + 45) * 60 }; save(); render(); }
          else if (act === "undosafer") { cfg.firstPick = null; save(); render(); }
          else if (act === "fromnow") { try { document.activeElement && document.activeElement.blur(); } catch (e2) {} cfg.from = ""; save(); render(); }
          else if (act === "destall") { Object.keys(COUNTRIES).forEach(c => { cfg.countries[c] = true; }); save(); render(); }
          else if (act === "clearhist") { hist = newHist(); trendCache.clear(); saveHist(); rlog = null; try { localStorage.removeItem("ttp_rlog"); } catch (e2) {} render(); }
          else if (act === "tab") {
            // The cog opens Settings; tapping it again goes back to the tab you were on.
            const v = a.dataset.v;
            if (v === "settings" && cfg.tab === "settings") cfg.tab = cfg.prevTab || "trips";
            else { if (cfg.tab !== "settings") cfg.prevTab = cfg.tab; cfg.tab = v; }
            save(); root.querySelector(".body").scrollTop = 0; render(); if (cfg.tab === "plan") setTimeout(planPrices, 50); }
          else if (act === "depart") {
            const code = a.dataset.code, id = +a.dataset.id;
            cfg.departs = isDepart(code, id) ? cfg.departs.filter(d => !(d.code === code && d.id === id)) : [...(cfg.departs || []), { code, id }];
            save(); render(); departTick();
          }
          else if (act === "watch") toggleWatch(a.dataset.code, +a.dataset.id);
          else if (act === "tog") { cfg[a.dataset.o][a.dataset.k] = !cfg[a.dataset.o][a.dataset.k]; save(); render(); }
          else if (act === "hide") { const id = +a.dataset.id; if (!cfg.blacklist.includes(id)) cfg.blacklist.push(id); save(); render(); }
          else if (act === "unhide") { cfg.blacklist = cfg.blacklist.filter(x => x !== +a.dataset.id); save(); render(); }
          else if (act === "unbring") { cfg.bring = (cfg.bring || []).filter(x => x.id !== +a.dataset.id); save(); render(); }
          else if (act === "live") checkLive(a.dataset.ids.split(",").filter(Boolean).map(Number), a.dataset.code);
          else if (act === "savekey") {
            const v = root.querySelector("#ttp-key").value.trim();
            if (v.length !== 16) return;
            HUB.setKey(v); refresh(true);
          }
        }
        function onChange(e) {
          if (e.target.dataset.bring != null) return onBring(e.target);
          const f = e.target.dataset.f; if (!f) return;
          cfg[f] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
          save(); render();
          if (f === "outside") refresh(true);
          if (f === "shopBar") { shopUI.closed = false; drawBar(); } // shows or hides it on the shop right away
          if (f === "logRepo") { rlog = null; loadRemoteLog(true).then(render, render); }
        }

        setTimeout(shopHelper, 1200);
        setTimeout(departTick, 2500);
        setTimeout(healthTick, 3500);
        setInterval(departTick, 30e3);
        setTimeout(learnTick, 4000);
        setInterval(learnTick, 60e3);
        setTimeout(() => watchTick(false), 3000);
        setInterval(() => watchTick(false), 60e3);
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") watchTick(false); }); // back in PDA: check now
        // For the daily plan.
        HUB.share.travel = {
          summary() { try { if (!yata || !items) return null; const s = setup(), p = plan(s); return { total: p.total, trips: p.steps.length, end: p.end, first: p.steps[0] ? COUNTRIES[p.steps[0].code].name : null, mode: cfg.mode }; } catch (e) { return null; } },
          refresh: () => refresh(false),
          // Best trip's profit per hour if you flew with this method (capacity and flight time change, nothing else).
          rateFor(method) {
            try {
              if (!yata || !items || !METHODS[method]) return null;
              const s0 = setup(), p = (me && me.perks) || (meLast && meLast.perks);
              const s = Object.assign({}, s0, { method, mult: METHODS[method].mult * (s0.book ? BOOK_MULT : 1) });
              if (!(cfg.capOverride !== "" && Number(cfg.capOverride) > 0)) { s.general = METHODS[method].base + (p ? p.bonus : 0); if (cfg.tourism) s.general *= 2; s.general = Math.max(0, s.general - (s0.bring || 0)); }
              const t = anyStock(() => trips(s)).find(x => valHour(x) > 0);
              return t ? { perHour: valHour(t), name: COUNTRIES[t.code].name, flag: COUNTRIES[t.code].flag, mins: t.mins } : null;
            } catch (e) { return null; }
          },
          method() { try { return setup().method; } catch (e) { return null; } },
        };
      })();
    },
    sel: ".ttp",
    open() { const b = document.getElementById("ttp-btn"); if (b) b.click(); },
    status() { const w = HUB.LS.get("ttp_where", null); const c = HUB.LS.get("ttp_cfg", {}); const s = HUB.share.travel && HUB.share.travel.summary(); if (s && s.trips) return `${s.trips} trip${s.trips === 1 ? "" : "s"} planned · ${HUB.money(s.total)}${s.mode === "safe" ? " expected" : ""} by ${HUB.clock(s.end)}`; return (w ? (w.state === "abroad" ? "Abroad" : w.state === "outbound" ? "Flying out" : w.state === "returning" ? "Flying home" : "In Torn") : "Trips by profit per hour") + (c.mode === "safe" ? " · Safe" : ""); },
  });

  // =====================================================================
  // Happy jump coach: build up energy, raise happy (property base + candy, eDVDs, Ecstasy), then train
  // it all at once. Every part is optional and adjustable. Gains use Vladar's gym formula (Torn
  // community), so they're estimates.
  // =====================================================================
  HUB.add((function () {
    const H = HUB;
    const STATS = { strength: [1600, 1700], speed: [1600, 2000], defense: [2100, -600], dexterity: [1800, 1500] }; // [A, B]
    const DEF = { v: 2, stat: "strength", gym: "", eStart: "max", xanax: 0, drinks: {}, eOther: 0, baseHappy: "", candy: {}, edvd: 0, ecstasy: false, hOther: 0, cd: 7,
      insFee: 6, insTab: { 6: { x: 33, e: 24 }, 10: { x: "", e: "" }, 12: { x: "", e: "" } }, ins: "", insFeeE: "auto", insE1: 24, insEn1: 33, insWk: 26, insWkX: 0, odX: 2.5, odE: 5, odFac: 0, odClub: false, bX: 4, bE: true, bMaxE: 5, bCd: 24,
      build: "baldr", main: "dexterity", gymHi: "", gymPct: "", gymXan: 0, gymAhead: 14, gymLag: 10, tab: "train", refill: false, ptsPx: "" };
    let saved = H.LS.get("tah_jump", {});
    if (saved.v !== 2) saved = { stat: saved.stat, hOther: Number(saved.extra) || 0, cd: saved.cd }; // older settings: keep the stat, other happy and cooldown
    const st = Object.assign({}, DEF, Object.fromEntries(Object.entries(saved).filter(([, v]) => v !== undefined)));
    // weav3r's terms changed on Nov 30: the fee is 6, 10 or 12 Xanax and both payouts come in Xanax.
    if (!saved.insTab) { st.insTab = JSON.parse(JSON.stringify(DEF.insTab)); st.insFee = 6; }
    if (saved.insV !== 3) { st.insFeeE = "auto"; st.insV = 3; } // 1.41.0: the Ecstasy cover size follows your jump unless you pick one
    const save = () => { H.LS.set("tah_jump", st); pubMix(); };
    let me = null, gyms = H.LS.get("tah_gyms", null), cat = H.LS.get("tah_jump_items", null), map = null, err = "", busy = false;
    // Your happy boosts (candy and eDVDs set below) for Stock payouts' "Happy priced at: Jump mix": name, count, happy each.
    function pubMix() {
      try {
        const items = ((cat && cat.candy) || []).filter(x => Number(st.candy[x.id]) > 0 && x.amt > 0).map(x => ({ name: x.name, n: Number(st.candy[x.id]), amt: x.amt }));
        if (Number(st.edvd) > 0) items.push({ name: "Erotic DVD", n: Number(st.edvd), amt: (cat && cat.edvd && cat.edvd.amt) || 2500 });
        const old = H.LS.get("tah_hmix", null);
        if (!old || JSON.stringify(old.items) !== JSON.stringify(items)) H.LS.set("tah_hmix", { ts: Date.now(), items });
      } catch (e) {}
    }
    pubMix();
    let pts = H.LS.get("tah_pts", null); // points market: { ts, px } (cheapest listing)
    let cmp = H.LS.get("tah_jump_cmp", []); // saved setups: [{ k: "A", cfg }]
    const SC = ["stat", "gym", "eStart", "xanax", "drinks", "eOther", "baseHappy", "candy", "edvd", "ecstasy", "hOther", "refill", "ins", "insFeeE"];
    const snap = () => JSON.parse(JSON.stringify(Object.fromEntries(SC.map(k => [k, st[k]]))));
    function calc(cfg) { const old = snap(); Object.assign(st, JSON.parse(JSON.stringify(cfg))); try { return plan(); } finally { Object.assign(st, old); } }
    const ptsPx = () => Number(st.ptsPx) > 0 ? Number(st.ptsPx) : (pts && pts.px) || 0;

    // #120 Progress to the next gym: Torn shows it only on its gym page (the API has no figure), so read it there and keep it.
    // Untested on the real page: looks for a progress bar, then a "N% … gym/unlock" line, inside the gym's own area only.
    function readGymProgress() {
      const root = document.querySelector("#gymroot") || document.querySelector("[class*='gymContent'], [class*='gym___']") || document.querySelector(".content-wrapper");
      if (!root) return null;
      for (const el of root.querySelectorAll("[role=progressbar][aria-valuenow]")) {
        const v = Number(el.getAttribute("aria-valuenow")), mx = Number(el.getAttribute("aria-valuemax")) || 100;
        if (v >= 0 && mx > 0 && v <= mx) return { pct: v / mx * 100, src: "progress bar" };
      }
      const t = root.innerText || "";
      const m = t.match(/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of the way|progress|complete|to (?:the |your )?next|towards?)/i) || t.match(/(?:progress|next gym|unlock)[^%\n]{0,40}?(\d{1,3}(?:\.\d+)?)\s*%/i);
      if (m && Number(m[1]) <= 100) return { pct: Number(m[1]), src: "text: " + m[0].slice(0, 60) };
      for (const el of root.querySelectorAll("[class*='progress' i][style*='width'], [class*='progress' i] [style*='width']")) {
        const w = String(el.style.width || "").match(/([\d.]+)%/); if (w && Number(w[1]) <= 100) return { pct: Number(w[1]), src: "bar width" };
      }
      return null;
    }
    if (/^\/gym\.php/.test(location.pathname)) {
      let n = 0;
      const look = () => { const r = readGymProgress(), old = H.LS.get("tah_gymprog", null); if (r && (!old || old.pct !== r.pct || Date.now() - old.ts > 36e5)) H.LS.set("tah_gymprog", Object.assign(r, { ts: Date.now() })); if (++n < 120) setTimeout(look, 5000); };
      setTimeout(look, 1500);
    }

    // Candy and energy drinks from Torn's item list, with the happy/energy and booster cooldown read from each item's effect text.
    const num = s => Number(String(s).replace(/,/g, ""));
    function parseItem(i, kind) {
      const fx = `${i.effect || ""} ${i.description || ""}`;
      const amt = kind === "candy" ? fx.match(/happ\w*\s+(?:by\s+)?\+?([\d,]+)|\+\s*([\d,]+)\s+happ/i) : fx.match(/energy\s+(?:by\s+)?\+?([\d,]+)|\+\s*([\d,]+)\s+energy/i);
      const cd = fx.match(/booster cooldown\s+(?:by\s+)?([\d.]+)\s*(minute|hour)/i);
      return { id: i.id, name: i.name, amt: amt ? num(amt[1] || amt[2]) : 0, boost: cd ? Number(cd[1]) * (/hour/i.test(cd[2]) ? 60 : 1) : null, mv: (i.value && i.value.market_price) || 0 };
    }
    async function load() {
      busy = true; err = ""; H.rerender("jump");
      try {
        const d = await H.api("user/?selections=bars,cooldowns,battlestats,gym,perks", "normal", "JumpCoach");
        me = d; me.ts = Date.now();
        if (!gyms || Date.now() - gyms.ts > 7 * 864e5) { const g = await H.api("torn/?selections=gyms", "low", "JumpCoach"); gyms = { ts: Date.now(), gyms: g.gyms || {} }; H.LS.set("tah_gyms", gyms); }
        if (!cat || Date.now() - cat.ts > 864e5 || cat.v !== 2) {
          const list = async c => { const r = await H.api("v2/torn/items" + (c ? "?cat=" + encodeURIComponent(c) : ""), "low", "JumpCoach");
            return Array.isArray(r.items) ? r.items : Object.entries(r.items || {}).map(([id, v]) => Object.assign({ id: +id }, v)); };
          // Happy boosts: every item whose text adds happy, except drugs (they share the drug cooldown with Ecstasy).
          const happyOf = items => items.filter(i => i.type !== "Drug" && !/^(xanax|ecstasy)$/i.test(i.name || "")).map(i => Object.assign(parseItem(i, "candy"), { type: i.type || "" })).filter(x => x.amt > 0);
          let all = null; try { all = await list(""); } catch (x) {}
          let happy = all ? happyOf(all) : [];
          if (!happy.length) { happy = happyOf((await list("Candy")).map(i => Object.assign({ type: "Candy" }, i))); try { happy = happy.concat(happyOf((await list("Booster")).map(i => Object.assign({ type: "Booster" }, i)))); } catch (x) {} }
          const eIt = happy.find(x => /erotic dvd/i.test(x.name)) || null;
          const drinks = all && all.some(i => i.type === "Energy Drink") ? all.filter(i => i.type === "Energy Drink") : await list("Energy Drink");
          cat = { v: 2, ts: Date.now(), candy: happy.filter(x => x !== eIt), drinks: drinks.map(i => parseItem(i, "drink")).filter(x => x.amt > 0), edvd: eIt };
          H.LS.set("tah_jump_items", cat); pubMix();
        }
        map = await H.itemList(false);
        // Today's refill used? And the points price, for the refill after the stack.
        try { const r = await H.api("user/?selections=refills", "low", "JumpCoach"); me.refills = r.refills || null; } catch (x) {}
        if (!pts || Date.now() - pts.ts > 36e5) try {
          const d = await H.api("market/?selections=pointsmarket", "low", "JumpCoach");
          const c = Object.values(d.pointsmarket || {}).map(x => Number(x.cost) || 0).filter(x => x > 0);
          if (c.length) { pts = { ts: Date.now(), px: Math.min(...c) }; H.LS.set("tah_pts", pts); }
        } catch (x) {}
      } catch (e) { err = e.message; }
      busy = false; H.rerender("jump");
    }
    // Gym gain perks (e.g. "+ 2% gym gains", "+ 3% strength gym gains"), applied one after another.
    function perkMult(stat) {
      if (!me) return 1;
      let m = 1;
      Object.keys(me).filter(k => /_perks$/.test(k) && Array.isArray(me[k])).forEach(k => me[k].forEach(p => {
        const x = String(p).match(/\+\s*(\d+(?:\.\d+)?)%\s*(?:(strength|speed|defense|dexterity)\s+)?gym gains?/i);
        if (x && (!x[2] || x[2].toLowerCase() === stat)) m *= 1 + Number(x[1]) / 100;
      }));
      return m;
    }
    const r4 = x => Math.round(x * 1e4) / 1e4;
    // One train: dS = (S·r(1+0.07·r(ln(1+H/250))) + 8·H^1.05 + (1−(H/99999)²)·A + B) × G × E × perks / 200000
    function train(stat, S, Hp, G, E, perks, energy) {
      const [A, B] = STATS[stat];
      let gain = 0, h = Hp;
      for (let e = energy; e >= E; e -= E) {
        const s = Math.min(S + gain, 5e7);
        const d = (s * r4(1 + 0.07 * r4(Math.log(1 + h / 250))) + 8 * Math.pow(h, 1.05) + (1 - Math.pow(h / 99999, 2)) * A + B) * G * E * perks / 200000;
        gain += Math.max(0, d);
        h = Math.max(0, h - Math.round(0.5 * E)); // each train costs about half its energy in happy (0.4–0.6 × energy)
      }
      return gain;
    }
    const price = n => { const it = map && H.byName(map, n); return it ? it.mv : 0; };
    const sumOf = (list, counts, f) => (list || []).reduce((t, x) => t + (Number(counts[x.id]) || 0) * f(x), 0);
    function plan(baseOver) {
      if (!me || !me.energy) return null;
      const energy = me.energy || {}, happy = me.happy || {};
      const myGym = me.active_gym || (me.gym && me.gym.active_gym), gid = st.gym || myGym, g = gyms && gyms.gyms && gyms.gyms[gid];
      const stat = st.stat, S = Number((me.battlestats && me.battlestats[stat]) || me[stat]) || 0;
      const G = g ? (Number(g[stat]) || 0) / 10 : 0, E = g ? Number(g.energy) || 10 : 10;
      const eNow = Number(energy.current) || 0, eMax = Number(energy.maximum) || 100;
      const start = st.eStart === "current" ? eNow : st.eStart === "zero" ? 0 : Math.max(eNow, eMax);
      const xan = Math.max(0, Number(st.xanax) || 0);
      const drinkE = sumOf(cat && cat.drinks, st.drinks, x => x.amt);
      const total = Math.min(1000, start + 250 * xan + drinkE + (Number(st.eOther) || 0));
      const base = baseOver != null ? baseOver : st.baseHappy === "" ? (Number(happy.maximum) || Number(happy.current) || 0) : Number(st.baseHappy) || 0;
      const candyH = sumOf(cat && cat.candy, st.candy, x => x.amt), edvdH = ((cat && cat.edvd && cat.edvd.amt) || 2500) * (Number(st.edvd) || 0), otherH = Number(st.hOther) || 0;
      const before = base + candyH + edvdH + otherH;
      const hJump = Math.min(99999, before * (st.ecstasy ? 2 : 1));
      const perks = perkMult(stat);
      // Refill after the stack: + your max energy, trained straight after the stack (happy keeps dropping as you train).
      const refillE = eMax, useR = !!st.refill, rCost = ptsPx() * 30;
      const jStack = G ? train(stat, S, hJump, G, E, perks, total) : 0, pStack = G ? train(stat, S, base, G, E, perks, total) : 0;
      const jAll = G ? train(stat, S, hJump, G, E, perks, total + refillE) : 0, pAll = G ? train(stat, S, base, G, E, perks, total + refillE) : 0;
      const rGain = jAll - jStack, rPlain = pAll - pStack;
      const x250 = G ? train(stat, S, base, G, E, perks, 250) : 0, xPer = x250 && price("Xanax") ? price("Xanax") / x250 : 0; // a Xanax trained at base happy, to compare
      const jump = useR ? jAll : jStack, plain = useR ? pAll : pStack;
      const costs = [["Xanax", xan * price("Xanax")], ["Energy drinks", sumOf(cat && cat.drinks, st.drinks, x => x.mv)], ["Happy boosts", sumOf(cat && cat.candy, st.candy, x => x.mv)],
        ["Erotic DVDs", (Number(st.edvd) || 0) * price("Erotic DVD")], ["Ecstasy", st.ecstasy ? price("Ecstasy") : 0], ["Refill", useR ? rCost : 0]].filter(c => c[1] > 0);
      const cost = costs.reduce((t, c) => t + c[1], 0);
      const eCd = (cat && cat.edvd && cat.edvd.boost) || 360, nEd = Number(st.edvd) || 0;
      const boost = sumOf(cat && cat.candy, st.candy, x => x.boost || 0) + sumOf(cat && cat.drinks, st.drinks, x => x.boost || 0) + nEd * eCd;
      // Boosters only go in while your cooldown is under the limit, so the last one may pass it.
      const bigCd = Math.max(0, nEd ? eCd : 0, ...[["candy", "candy"], ["drinks", "drinks"]].flatMap(([l, c]) => ((cat && cat[l]) || []).filter(x => Number(st[c][x.id]) > 0).map(x => x.boost || 0)));
      const boostOver = boost && boost - bigCd >= (Math.max(1, Number(st.bCd) || 24) * 60);
      const cds = me.cooldowns || {};
      const o = { stat, S, G, E, gym: g, mine: String(gid) === String(myGym), eNow, eMax, start, xan, drinkE, total, capped: start + 250 * xan + drinkE + (Number(st.eOther) || 0) > 1000,
        base, candyH, edvdH, otherH, hJump, perks, jump, plain, cost, costs, boost, boostOver, drugCd: Number(cds.drug) || 0, boosterCd: Number(cds.booster) || 0, extra: jump - plain,
        refillE, useR, rCost, rGain, rPlain, xPer, rUsed: !!(me.refills && me.refills.energy_refill_used),
        pre: st.eStart === "zero" && G ? train(stat, S, base, G, E, perks, Math.max(eNow, eMax)) : 0 }; // From 0: the bar you train first, at base happy
      // The OD insurance you picked: its fee (the most Xanax you'd send for it) is part of what the jump costs.
      const c = cover(o); o.cover = c; o.ins = st.ins ? c.rows.find(r => r.id === st.ins) || null : null;
      if (o.ins && c.xp) { o.costs = costs.concat([["OD insurance", o.ins.fee * c.xp]]); o.cost += o.ins.fee * c.xp; }
      return o;
    }
    // OD insurance from weav3r, priced for the jump set up above. Every plan pays in Xanax (at 90% of live item
    // prices) and every size scales: 2× costs and pays twice as much. Plans as of Nov 30:
    //   OD ENERGY  – one Xanax overdose within 2 h: each Xanax of fee pays 33. Bought before each Xanax you take.
    //   OD ECSTASY – the Ecstasy only: each Xanax of fee pays 24 (a Feathery Hotel Coupon + 2 Erotic DVDs + 1 Ecstasy).
    //   OD FULL    – the Xanax stack and the Ecstasy for one jump, 3 days: 6 Xanax pays 33 (Xanax OD) or 24 (Ecstasy OD).
    //   OD WEEK    – every Xanax overdose for 7 days: 16 Xanax pays 26 per overdose.
    // Overdose odds per dose are community estimates (about 2–3% Xanax, 4–6% Ecstasy), cut by the faction
    // 'Overdosing' upgrade (up to 30%) and halved in a 7* Nightclub. A Xanax OD ends the jump: no more Xanax, no Ecstasy.
    const ECS_SIZES = [1, 2, 3, 5, 10, 20];
    const ord = k => k + (k % 100 > 10 && k % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][k % 10] || "th");
    function cover(p) {
      const cut = (1 - Math.min(30, Number(st.odFac) || 0) / 100) * (st.odClub ? 0.5 : 1);
      const px = Math.min(1, (Number(st.odX) || 0) / 100 * cut), pe = Math.min(1, (Number(st.odE) || 0) / 100 * cut);
      const n = p.xan, pX = 1 - Math.pow(1 - px, n), reach = 1 - pX, pE = st.ecstasy ? reach * pe : 0;
      const D = px > 0 ? pX / px : n; // Xanax you expect to take: a Xanax OD ends the stack
      const xp = price("Xanax"), cost = k => (p.costs.find(c => c[0] === k) || [0, 0])[1];
      // What an overdose wastes: a Xanax OD the energy stacked so far (at most the whole stack); an Ecstasy OD the happy built for it.
      // An Ecstasy OD empties energy and happy (Torn wiki), so it loses the whole jump: the stacked Xanax and drinks too.
      const lossX = cost("Xanax"), lossE = st.ecstasy ? cost("Xanax") + cost("Energy drinks") + cost("Happy boosts") + cost("Erotic DVDs") + cost("Ecstasy") : 0;
      // A Xanax OD on the k-th Xanax (chance: no OD on the ones before, then one on this) loses the k Xanax taken so far.
      const stage = Array.from({ length: n }, (_, i) => ({ k: i + 1, p: Math.pow(1 - px, i) * px, loss: (i + 1) * xp }));
      const riskAvg = stage.reduce((a, x) => a + x.p * x.loss, 0) + pE * lossE; // average OD loss for the jump
      const en = Number(st.insEn1) || 0, e1 = Number(st.insE1) || 0, t6 = (st.insTab || {})[6] || {}, fx = Number(t6.x) || 0, fe = Number(t6.e) || 0;
      const wk = Number(st.insWk) || 0, wOther = Math.max(0, Number(st.insWkX) || 0), hours = n * (Number(st.cd) || 0);
      // Ecstasy cover that fits the jump: the size whose payout is closest to the happy items at risk.
      const fit = e1 && xp && lossE ? ECS_SIZES.reduce((a, b) => Math.abs(b * e1 * xp - lossE) < Math.abs(a * e1 * xp - lossE) ? b : a, 1) : 1;
      const auto = st.insFeeE === "auto" || !ECS_SIZES.includes(Number(st.insFeeE)), m = auto ? fit : Number(st.insFeeE);
      const pct = x => (Math.round(x * 1000) / 10) + "%";
      // fee: Xanax you send at most; paid: Xanax you send on average; back: Xanax you get back on average.
      const row = (id, name, fee, paid, back, pays, when) => ({ id, name, fee, ev: (back - paid) * xp, pays, when });
      const rows = [];
      if (n && en) rows.push(row("en", "Energy 1×", n, D, pX * en, `${en} Xan if a Xanax ODs (${pct(pX)})`,
        `Before each Xanax, send 1 Xanax with the message <b>OD ENERGY</b> (covers one overdose for 2 hours).`));
      if (st.ecstasy && e1) rows.push(row("ecs", `Ecstasy ${m}×`, m, reach * m, pE * m * e1, `${m * e1} Xan if the Ecstasy ODs (${pct(pE)})`,
        `Right before the Ecstasy, send ${m} Xanax with the message <b>OD ECSTASY</b>.`));
      if (rows.length === 2) rows.push({ id: "both", name: "Energy + Ecstasy", fee: rows[0].fee + rows[1].fee, ev: rows[0].ev + rows[1].ev, pays: "Both", when: `${rows[0].when} ${rows[1].when}` });
      if ((n || st.ecstasy) && (fx || fe)) rows.push(row("full", "Full 6×", 6, 6, pX * fx + pE * fe, `${fx} Xan per Xanax OD, ${fe} if the Ecstasy ODs${hours > 72 ? `; your ~${Math.round(hours)} h stack runs past its 3 days` : ""}`,
        `Before the first Xanax, send 6 Xanax with the message <b>OD FULL</b> (covers 3 days).`));
      if (n && wk) rows.push(row("wk", "Week 16×", 16, 16, (pX + wOther * px) * wk, `${wk} Xan per Xanax OD for 7 days (${pX + wOther * px < 1 ? pct(pX + wOther * px) + " chance of one" : (Math.round((pX + wOther * px) * 10) / 10) + " expected"})`,
        `Send 16 Xanax with the message <b>OD WEEK</b> (covers every Xanax overdose for 7 days).`));
      const best = rows.slice().sort((a, b) => b.ev - a.ev)[0] || null;
      return { px, pe, pX, pE, n, xp, rows, best, lossX, lossE, fit, m, auto, e1, hours, odds: pX + pE, stage, riskAvg };
    }
    function coverCard(p) {
      const c = p.cover || cover(p), b = c.best, mine = p.ins;
      const items = [c.n ? `${c.n} Xanax` : "", (p.costs.find(x => x[0] === "Energy drinks") || [])[1] ? "energy drinks" : "", Number(st.edvd) ? `${st.edvd} Erotic DVD${Number(st.edvd) > 1 ? "s" : ""}` : "", (p.costs.find(x => x[0] === "Happy boosts") || [])[1] ? "happy boosts" : "", st.ecstasy ? "the Ecstasy" : ""].filter(Boolean);
      const list = items.length > 1 ? items.slice(0, -1).join(", ") + " and " + items[items.length - 1] : items.join("");
      const risk = [c.n ? `A Xanax OD ends the jump and wastes the energy stacked so far (at most ${c.n} Xanax).` : "",
          st.ecstasy ? `An Ecstasy OD empties your energy and happy, so it wastes the whole jump: ${list}${Number(st.hOther) ? " (your other happy isn't priced)" : ""}.` : ""].filter(Boolean).join(" ");
      const verdict = !c.n && !st.ecstasy ? "Nothing to cover: no Xanax or Ecstasy." : !c.xp ? "Loading the Xanax price…" : !b ? "Fill in the plan terms below." :
          mine ? `Using <b>${mine.name}</b>: ${H.money(mine.fee * c.xp)}, ${mine.ev >= 0 ? "+" : ""}${H.money(mine.ev)} on average.${b !== mine && b.ev > mine.ev ? ` Better: ${b.name} (${b.ev >= 0 ? "+" : ""}${H.money(b.ev)}).` : ""}`
          : (b.ev >= 0 ? `<b style="color:var(--ok)">Best: ${b.name}</b>, +${H.money(b.ev)} on average.`
          : `<b style="color:var(--bad)">No cover pays on average.</b> Least costly: ${b.name} (${H.money(b.ev)}).`);
      const use = (id, label) => `<input type="radio" name="tah-ins" data-f="ins" value="${id}"${(mine ? mine.id : "") === id ? " checked" : ""} aria-label="Use ${H.esc(label)}">`;
      const tr = r => `<tr><td><b>${r.name}</b>${r === b ? ` <span style="color:var(--ok)">best</span>` : ""}</td><td>${H.money(r.fee * c.xp)}</td><td style="text-align:left">${r.pays}</td><td class="${r.ev >= 0 ? "pos" : "neg"}">${r.ev >= 0 ? "+" : ""}${H.money(r.ev)}</td><td>${use(r.id, r.name)}</td></tr>`;
      return `<div class="card"><div class="r1"><b>OD insurance</b><span class="v">${(Math.round(c.odds * 1000) / 10)}% OD chance</span></div>
        <p class="msg" style="color:var(--ink)">${verdict}</p>
        ${mine && c.xp ? `<p class="msg">${mine.when} No message = no cover.</p>` : ""}
        ${st.ins && !mine ? `<p class="msg err">Your cover doesn't fit this jump (no ${st.ins === "ecs" ? "Ecstasy" : st.ins === "both" ? "Xanax and Ecstasy" : "Xanax"}), so it isn't counted.</p>` : ""}
        ${c.rows.length && c.xp ? `<details${mine ? "" : " open"}><summary>Insurance${mine ? ` (${mine.name}, ${H.money(mine.fee * c.xp)})` : ": none"}</summary><div style="overflow-x:auto"><table><thead><tr><th>Cover</th><th>Fee</th><th style="text-align:left">Pays</th><th>Avg</th><th>Use</th></tr></thead><tbody>
            <tr><td><b>None</b></td><td>—</td><td style="text-align:left">—</td><td>—</td><td>${use("", "no cover")}</td></tr>${c.rows.map(tr).join("")}</tbody></table></div></details>` : ""}
        ${c.n && c.xp ? `<p class="msg" style="margin-top:6px">Xanax OD loses: ${(c.n > 6 ? [c.stage[0], c.stage[1], null, c.stage[c.n - 1]] : c.stage).map(x => x ? `${ord(x.k)} <b>${H.money(x.loss)}</b>` : "…").join(" · ")}</p>` : ""}
        ${c.n || st.ecstasy ? `<div class="chips">${st.ecstasy ? `<span class="chip">Ecstasy OD loses <b>${H.money(c.lossE)}</b></span>` : ""}${c.xp && c.riskAvg ? `<span class="chip">Average OD loss <b>${H.money(c.riskAvg)}</b></span>` : ""}</div>` : ""}
        ${st.ecstasy && c.e1 ? `<p class="msg" style="margin-top:6px">Ecstasy cover size${c.lossE && c.xp ? ` (✓ pays about what's at risk)${c.m > c.fit ? `: ${c.m}× pays more than you'd lose` : ""}` : ""}</p>
        ${H.seg("insFeeE", c.auto || c.m === c.fit ? "auto" : String(c.m), ECS_SIZES.map(k => [k === c.fit ? "auto" : String(k), k === c.fit ? `${k}× ✓` : `${k}×`]))}` : ""}
        <details><summary>Cover terms and odds</summary><div class="fg">
          <label for="tah-in">Energy: pays per Xanax of fee<span class="h">weav3r Nov 30: 33</span></label><input id="tah-in" class="n" type="number" min="0" inputmode="numeric" data-f="insEn1" value="${H.esc(st.insEn1)}" placeholder="?">
          <label for="tah-i1">Ecstasy: pays per Xanax of fee<span class="h">weav3r Nov 30: 24</span></label><input id="tah-i1" class="n" type="number" min="0" inputmode="numeric" data-f="insE1" value="${H.esc(st.insE1)}" placeholder="?">
          <label for="tah-ix">Full 6×: Xanax OD pays<span class="h">weav3r Nov 30: 33</span></label><input id="tah-ix" class="n" type="number" min="0" inputmode="numeric" data-f="ins.6.x" value="${H.esc((st.insTab[6] || {}).x)}" placeholder="?">
          <label for="tah-ie">Full 6×: Ecstasy OD pays<span class="h">weav3r Nov 30: 24</span></label><input id="tah-ie" class="n" type="number" min="0" inputmode="numeric" data-f="ins.6.e" value="${H.esc((st.insTab[6] || {}).e)}" placeholder="?">
          <label for="tah-iw">Week 16×: pays per Xanax OD<span class="h">weav3r Nov 30: 26</span></label><input id="tah-iw" class="n" type="number" min="0" inputmode="numeric" data-f="insWk" value="${H.esc(st.insWk)}" placeholder="?">
          <label for="tah-iwx">Other Xanax this week<span class="h">Besides this jump (Week plan only)</span></label><input id="tah-iwx" class="n" type="number" min="0" inputmode="numeric" data-f="insWkX" value="${H.esc(st.insWkX)}">
          <label for="tah-ox">Xanax OD % per dose<span class="h">Community estimate 2–3%</span></label><input id="tah-ox" class="n" type="number" min="0" step="0.1" inputmode="decimal" data-f="odX" value="${H.esc(st.odX)}">
          <label for="tah-oe">Ecstasy OD %<span class="h">Community estimate 4–6%</span></label><input id="tah-oe" class="n" type="number" min="0" step="0.1" inputmode="decimal" data-f="odE" value="${H.esc(st.odE)}">
          <label for="tah-of">Faction OD cut %<span class="h">'Overdosing' upgrade, 0–30</span></label><input id="tah-of" class="n" type="number" min="0" max="30" inputmode="numeric" data-f="odFac" value="${H.esc(st.odFac)}">
          <label for="tah-oc">7* Nightclub<span class="h">Halves the odds</span></label><input id="tah-oc" type="checkbox" data-f="odClub"${st.odClub ? " checked" : ""}>
        </div></details></div>`;
    }
    // ===== #120 Train next: which stat to train for the build you're aiming at, looking ahead to the next gym =====
    // Standard gyms 1–24 unlock in order (active_gym is that index). GYM_E[i]: the wiki's estimate of the energy you spend in
    // gym i before gym i+1 opens; gym EXP comes from energy whichever stat you train, +30% with the Music Store job perk.
    const GYM_E = [0, 200, 500, 1000, 2000, 2750, 3000, 3500, 4000, 6000, 7000, 8000, 11000, 12420, 18000, 18100, 24140, 31260, 36610, 46640, 56520, 67775, 84535, 106305, 0];
    const PAIR = { strength: "speed", speed: "strength", defense: "dexterity", dexterity: "defense" };
    const SHORT = { strength: "Str", speed: "Spd", defense: "Def", dexterity: "Dex" };
    const SOLO = { strength: "Gym 3000", speed: "Total Rebound", defense: "Mr. Isoyamas", dexterity: "Elites" };
    const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
    // Targets relative to your main stat, kept a little inside the specialist gyms' 25% rules so a day's training never breaks them.
    // Baldr's: main 100, its partner 78, the other two 70 (Elites/Isoyamas… and the main pair's gym). Hank's: main 100, the other
    // pair 78 each, the partner left at 22 (single gym and the other pair's gym). Balanced: all equal, no specialist gyms.
    function buildOf() {
      const kind = st.build || "baldr", m = st.main || "dexterity", p = PAIR[m], o = Object.keys(STATS).filter(x => x !== m && x !== p);
      if (kind === "balanced") return { kind, name: "balanced", t: { strength: 1, speed: 1, defense: 1, dexterity: 1 }, rules: [] };
      const duo = x => x === "defense" || x === "dexterity" ? "Balboas Gym" : "Frontline Fitness";
      const t = kind === "hank" ? { [m]: 1, [p]: 0.22, [o[0]]: 0.78, [o[1]]: 0.78 } : { [m]: 1, [p]: 0.78, [o[0]]: 0.7, [o[1]]: 0.7 };
      const hi2 = S => Math.max(1, ...Object.keys(S).filter(k => k !== m).map(k => S[k]));
      const rules = [kind === "hank"
        ? { gym: duo(o[0]), at: 20, atName: "Cha Cha's", txt: `${SHORT[o[0]]} + ${SHORT[o[1]]} 25% above ${SHORT[m]} + ${SHORT[p]}`, ratio: S => (S[o[0]] + S[o[1]]) / Math.max(1, S[m] + S[p]), add: S => [o[0], 1.25 * (S[m] + S[p]) - S[o[0]] - S[o[1]]] }
        : { gym: duo(m), at: 20, atName: "Cha Cha's", txt: `${SHORT[m]} + ${SHORT[p]} 25% above ${SHORT[o[0]]} + ${SHORT[o[1]]}`, ratio: S => (S[m] + S[p]) / Math.max(1, S[o[0]] + S[o[1]]), add: S => [m, 1.25 * (S[o[0]] + S[o[1]]) - S[m] - S[p]] },
        { gym: SOLO[m], at: 24, atName: "George's", txt: `${SHORT[m]} 25% above your next-highest stat`, ratio: S => S[m] / hi2(S), add: S => [m, 1.25 * hi2(S) - S[m]] }];
      return { kind, name: `${kind === "hank" ? "Hank's" : "Baldr's"} ratio, ${m} main`, t, rules, m };
    }
    function gymExp() {
      let m = 1;
      if (me) Object.keys(me).filter(k => /_perks$/.test(k) && Array.isArray(me[k])).forEach(k => me[k].forEach(x => { const r = String(x).match(/\+\s*(\d+(?:\.\d+)?)%\s*gym (?:experience|exp)/i); if (r) m *= 1 + Number(r[1]) / 100; }));
      return m;
    }
    function advise(p) {
      if (!me || !gyms || !gyms.gyms || !Object.keys(gyms.gyms).length) return null;
      const G = gyms.gyms, b = buildOf(), stats = Object.keys(STATS);
      const S = Object.fromEntries(stats.map(x => [x, Number((me.battlestats && me.battlestats[x]) || me[x]) || 0]));
      const act = Number(me.active_gym || (me.gym && me.gym.active_gym)) || 0;
      const hi = Math.min(24, Math.max(1, Number(st.gymHi) || (act >= 1 && act <= 24 ? act : 1)));
      const dots = (id, x) => G[id] ? (Number(G[id][x]) || 0) / 10 : 0;
      const ids = Array.from({ length: hi }, (_, i) => String(i + 1));
      // Specialist gyms count once you could join them: the standard gym they need is unlocked and you meet the ratio now.
      b.rules.forEach(r => { const id = Object.keys(G).find(k => G[k].name === r.gym); r.id = id; r.ok = r.ratio(S) >= 1.25; if (id && hi >= r.at && r.ok) ids.push(id); });
      const best = x => ids.reduce((a, id) => { const d = dots(id, x); return d > a.d ? { d, id, E: Number(G[id].energy) || 10 } : a; }, { d: 0, id: "", E: 10 });
      const exp = gymExp(), need = GYM_E[hi] || 0;
      const prog = H.LS.get("tah_gymprog", null), typed = st.gymPct !== "" && st.gymPct != null;
      const pct = typed ? Number(st.gymPct) : prog ? prog.pct : null;
      const left = need ? need * (1 - (pct == null ? 0 : pct) / 100) / exp : 0;
      const e = me.energy || {}, perDay = (Number(e.increment) || 5) * 86400 / (Number(e.interval) || 600) + 250 * (Number(st.gymXan) || 0);
      const days = left && perDay ? left / perDay : null, next = hi < 24 ? String(hi + 1) : "";
      const soon = !!next && days != null && days <= 7; // look ahead only when the next gym is within about a week
      const total = stats.reduce((t, x) => t + S[x], 0), tsum = stats.reduce((t, x) => t + b.t[x], 0);
      const rows = stats.map(x => {
        const now = best(x), nx = next ? dots(next, x) : 0, later = soon ? Math.max(now.d, nx) : now.d;
        return { s: x, S: S[x], now, nx, look: later ? now.d / later : 1, r: total ? S[x] / (b.t[x] / tsum * total) : 1, perk: perkMult(x) };
      });
      // Train the stat furthest behind its target; stats within 5% of that tie, and among them the one whose dots won't improve at the
      // next gym (then the one with the best dots now). Stats more than 2% over target wait.
      const cands = rows.filter(x => x.r <= 1.02 && x.now.d > 0), maxB = cands.length ? Math.max(...cands.map(x => 1 - x.r)) : 0;
      const focus = cands.filter(x => 1 - x.r >= maxB - 0.05);
      const pick = focus.slice().sort((a, c) => c.look - a.look || c.now.d * c.perk - a.now.d * a.perk)[0] || null;
      const behind = focus.slice().sort((a, c) => a.r - c.r)[0] || null;
      // Energy for a number of stat points in your best gym for that stat, at your base happy (a rough guide).
      const energyFor = (x, pts) => { const g = best(x); if (!g.d || pts <= 0) return 0; const per = train(x, S[x], p ? p.base : 0, g.d, g.E, perkMult(x), 1000) / 1000; return per > 0 ? pts / per : 0; };
      const checks = b.rules.map(r => { const [x, pts] = r.add(S); return Object.assign({}, r, { val: r.ratio(S), stat: x, pts: Math.max(0, pts), en: energyFor(x, pts) }); });
      return { b, S, G, hi, act, next, pct, typed, prog, left, days, perDay, need, exp, rows, pick, behind, maxB, checks, soon };
    }
    // #127 Look ahead: the next `gymAhead` days of energy, in small steps. Each stat keeps the energy it would get from always
    // training the stat furthest behind (so the build ends up on target), but spends it in the best gym it will have in that
    // window: the stats that gain least by waiting go first (dots now against their best in the window), the ones whose dots
    // jump most wait for the unlock. A waiting stat that drops
    // `gymLag`% behind its target trains anyway, so nothing waits forever. Gains use the gym formula at your base happy.
    let apM = { k: "", G: null, r: null };
    function aheadPlan(a, p) { // hundreds of simulated trains: kept until something it uses changes
      const k = JSON.stringify([a.S, a.perDay, a.left, a.hi, a.exp, a.b && a.b.t, a.b && a.b.rules, st.gymAhead, st.gymLag, me && me.energy && me.energy.current, p ? p.base : 0, Object.keys(STATS).map(perkMult)]);
      if (apM.k !== k || apM.G !== a.G) apM = { k, G: a.G, r: aheadPlan0(a, p) };
      return apM.r;
    }
    function aheadPlan0(a, p) {
      const days = Math.min(365, Math.max(0, Number(st.gymAhead) || 0)), lag = Math.min(50, Math.max(0, Number(st.gymLag) || 0)) / 100;
      if (!days || !a.perDay || !a.G) return null;
      const G = a.G, b = a.b, stats = Object.keys(STATS), Etot = a.perDay * days, N = Math.min(2000, Math.max(240, days * 6)), c = Etot / N;
      const opens = []; // [energy from now, standard gym that opens]
      for (let e = a.left, g = a.hi; g < 24 && e < Etot;) { opens.push([e, g + 1]); g++; if (!GYM_E[g]) break; e += GYM_E[g] / a.exp; }
      const gymAt = e => opens.reduce((g, [x, n]) => x <= e ? n : g, a.hi);
      const spec = b.rules.filter(r => r.id && r.ok), memo = new Map();
      const best = (x, g) => { // best gym for stat x once standard gym g is open (specialist gyms you already qualify for included)
        const k = x + g; if (memo.has(k)) return memo.get(k);
        let r = { d: 0, E: 10, id: "" };
        const look = id => { const gg = G[id], d = gg ? (Number(gg[x]) || 0) / 10 : 0; if (d > r.d) r = { d, E: Number(gg.energy) || 10, id }; };
        for (let i = 1; i <= g; i++) look(String(i));
        spec.forEach(rl => { if (g >= rl.at) look(rl.id); });
        memo.set(k, r); return r;
      };
      const gEnd = gymAt(Etot), can = stats.filter(x => best(x, gEnd).d > 0); if (!can.length) return null;
      const tsum = stats.reduce((t, x) => t + b.t[x], 0);
      const ratio = (S, x) => { const tot = stats.reduce((t, y) => t + S[y], 0); return tot ? S[x] / (b.t[x] / tsum * tot) : 1; };
      const behind = (S, xs) => xs.slice().sort((x, y) => ratio(S, x) - ratio(S, y))[0];
      const gpe = (x, sv, g) => { const k = best(x, g); return k.d ? train(x, sv, p ? p.base : 0, k.d, k.E, perkMult(x), k.E) / k.E : 0; };
      const sim = pick => {
        const S = Object.assign({}, a.S), used = Object.fromEntries(stats.map(x => [x, 0])), seq = []; let gained = 0;
        for (let i = 0; i < N; i++) { const g = gymAt(i * c), x = pick(S, used, g); const add = gpe(x, S[x], g) * c; S[x] += add; gained += add; used[x] += c; seq.push([x, g]); }
        return { S, used, seq, gained };
      };
      const base = sim(S => behind(S, can)), share = base.used;
      const aheadPick = (S, used, g) => {
        const left = can.filter(x => share[x] - used[x] > c / 2); if (!left.length) return behind(S, can);
        const late = left.filter(x => ratio(S, x) < 1 - lag); if (late.length) return behind(S, late);
        const now = x => Math.round(100 * best(x, g).d / best(x, gEnd).d); // 100 = its dots won't get better in the window
        return left.slice().sort((x, y) => now(y) - now(x) || ratio(S, x) - ratio(S, y))[0];
      };
      const ahead = sim(aheadPick);
      // The energy you have now, in whole trains, in this order.
      const useNow = {}; {
        const S = Object.assign({}, a.S), used = Object.fromEntries(stats.map(x => [x, 0]));
        let e = Math.floor(Number(me && me.energy && me.energy.current) || 0);
        for (let i = 0; i < 1000; i++) {
          const x = aheadPick(S, used, a.hi), k = best(x, a.hi); if (!k.d || k.E > e) break;
          S[x] += gpe(x, S[x], a.hi) * k.E; used[x] += k.E; e -= k.E;
          useNow[x] = useNow[x] || { e: 0, id: k.id }; useNow[x].e += k.E;
        }
      }
      const segs = [];
      ahead.seq.forEach(([x, g], i) => { const l = segs[segs.length - 1]; if (l && l.x === x && l.g === g) l.to = (i + 1) * c; else segs.push({ x, g, from: i * c, to: (i + 1) * c, d: best(x, g).d }); });
      const cut = opens.length ? opens[0][0] : Etot, tally = {};
      ahead.seq.forEach(([x], i) => { if (i * c < cut) tally[x] = (tally[x] || 0) + c; });
      const first = Object.keys(tally).sort((x, y) => tally[y] - tally[x])[0] || ahead.seq[0][0], bf = base.seq[0][0];
      // The stat that would have gone first: when this order first trains it, and in which gym.
      let waits = null;
      if (bf !== first) {
        const k = ahead.seq.findIndex(([x]) => x === bf);
        if (k > 0) { const g = ahead.seq[k][1]; waits = { s: bf, from: best(bf, a.hi).d, to: best(bf, g).d, id: best(bf, g).id, day: k * c / a.perDay }; }
      }
      const fNow = best(first, a.hi).d, fEnd = best(first, gEnd).d; // the stat trained first: its dots now and its best in the window
      const fSteps = []; // ...and each rise on the way: [day, dots]
      opens.forEach(([e, g]) => { const d = best(first, g).d, l = fSteps.length ? fSteps[fSteps.length - 1][1] : fNow; if (e < Etot && d > l + 0.05) fSteps.push([e / a.perDay, d]); });
      const extra = ahead.gained - base.gained;
      return { days, lag: Math.round(lag * 100), opens, segs, first, waits, fNow, fEnd, fSteps, useNow, extra, pct: base.gained ? extra / base.gained : 0, perDay: a.perDay };
    }
    function aheadHTML(P, nm) {
      const day = e => e / P.perDay, d1 = v => v < 0.05 ? "now" : `day ${Math.round(v * 10) / 10}`;
      const gain = P.extra > 0 && P.pct >= 0.005 ? `This order: <b>+${H.fmt(Math.round(P.extra))} stats</b> (+${(P.pct * 100).toFixed(1)}%) in ${P.days} days.`
          : `The order makes little difference over ${P.days} days.`;
      // One line per stretch between gym openings: which stats train in it, in order, with their energy and dots.
      const cuts = [0].concat(P.opens.map(o => o[0])).concat([Infinity]), items = [];
      for (let k = 0; k + 1 < cuts.length; k++) {
        const ss = P.segs.filter(sg => sg.from >= cuts[k] - 1e-6 && sg.from < cuts[k + 1] - 1e-6); if (!ss.length) continue;
        const tot = {}; ss.forEach(sg => { tot[sg.x] = tot[sg.x] || { e: 0, d: sg.d }; tot[sg.x].e += sg.to - sg.from; });
        const end = Math.min(ss[ss.length - 1].to, cuts[k + 1]), turns = ss.length > Object.keys(tot).length;
        if (k) items.push(`🔓 ${nm(String(P.opens[k - 1][1]))} opens`);
        items.push(`<b>${cap(d1(day(k ? cuts[k] : ss[0].from)))} to ${d1(day(end))}</b>: ${Object.entries(tot).map(([x, t]) => `${cap(x)} ${H.fmt(Math.round(t.e / 10) * 10)} energy (${t.d.toFixed(1)} dots)`).join(turns ? ", " : ", then ")}${turns ? ", taking turns" : ""}`);
      }
      return `<p class="msg">${gain}</p><details><summary>Next ${P.days} days, in order</summary><ol class="msg" style="margin:4px 0 0;padding-left:18px">${items.map(i => `<li>${i}</li>`).join("")}</ol>
</details>`;
    }
    // Your energy now: how much on which stat. With look-ahead in its order, else all on the stat picked.
    function energyLine(a, P, x, nm) {
      const e = Math.floor(Number(me && me.energy && me.energy.current) || 0);
      let parts = [];
      if (P && P.useNow) parts = Object.entries(P.useNow).sort((p1, p2) => p2[1].e - p1[1].e).map(([s0, u]) => [s0, u.e, u.id]);
      else if (x && x.now && x.now.d) { const n = Math.floor(e / (x.now.E || 10)) * (x.now.E || 10); if (n) parts = [[x.s, n, x.now.id]]; }
      if (!parts.length) return `<p class="msg"><b>Your ${H.fmt(e)} energy</b>: not enough for a train yet.</p>`;
      const gymTxt = id => id && String(id) !== String(a.act) ? ` <span class="msg">at ${nm(id)}</span>` : "";
      return `<p style="margin:6px 0;font-size:15px"><b>Your ${H.fmt(e)} energy:</b> ${parts.map(([s0, n, id]) => `<b>${cap(s0)} ${H.fmt(n)}</b>${gymTxt(id)}`).join(" · ")}</p>`;
    }
    function trainNextCard(p) {
      const a = advise(p); if (!a) return "";
      const G = a.G, nm = id => id && G[id] ? H.esc(G[id].name) : "?", P = aheadPlan(a, p); // #127
      const x = P ? a.rows.find(r => r.s === P.first) || a.pick : a.pick;
      const pc = r => Math.round(r * 100) + "%", dayTxt = v => v < 1 ? "under a day" : `${Math.round(v * 10) / 10} days`;
      let why = !x ? "No stat can be trained in your gyms." : a.maxB > 0.05 ? `Furthest behind target (${pc(x.r)}).` : "On target; best dots right now.";
      const up = (from, to) => `${from.toFixed(1)} → ${to.toFixed(1)} dots, +${Math.round((to / from - 1) * 100)}%`;
      const dd = v => `day ${Math.round(v * 10) / 10}`;
      if (P && x && P.waits) why = (P.fSteps.length ? `Waiting helps it least; the others gain more by waiting (${pc(x.r)} of target). Its dots: ${P.fNow.toFixed(1)} now, ${P.fSteps.map(([d, v]) => `${v.toFixed(1)} on ${dd(d)}`).join(", ")}.`
        : `Its dots don't improve in ${P.days} days (${pc(x.r)} of target).`) + (P.waits.to > P.waits.from + 0.05 ? ` ${cap(P.waits.s)} waits ${dayTxt(P.waits.day)} for ${nm(P.waits.id)} (${up(P.waits.from, P.waits.to)}).`
        : ` ${cap(P.waits.s)} follows${P.waits.day >= 1 ? " in " + dayTxt(P.waits.day) : ""}, taking turns.`);
      else if (!P && x && a.behind && a.behind !== x && a.soon) why += ` ${cap(a.behind.s)} waits for ${nm(a.next)} (${a.behind.now.d.toFixed(1)} → ${a.behind.nx.toFixed(1)} dots).`;
      const row = r => `<tr><td><b>${cap(r.s)}</b>${x && r.s === x.s ? ` <span style="color:var(--ok)">next</span>` : ""}<br><span class="msg">${H.fmt(r.S)}</span></td><td class="${r.r < 0.95 ? "neg" : r.r > 1.02 ? "" : "pos"}">${pc(r.r)}</td><td>${r.now.d ? r.now.d.toFixed(1) : "—"}<br><span class="msg">${r.now.id ? nm(r.now.id) : ""}</span></td><td>${a.next ? (r.nx ? r.nx.toFixed(1) : "—") : "—"}</td></tr>`;
      const gymLine = !a.next ? `${nm(String(a.hi))}: the last standard gym.` :
          `Next gym: <b>${nm(a.next)}</b> (${H.money(Number(G[a.next] && G[a.next].cost) || 0)}) in <b>${H.fmt(Math.round(a.left / 10) * 10)}</b> energy${a.days != null ? `, ${a.days < 1 ? "under a day" : `~${Math.round(a.days * 10) / 10} days`}` : ""}${a.pct != null ? ` · ${Math.round(a.pct)}% done` : " · open the gym page for your progress"}.`;
      const chk = c => `<li>${c.val >= 1.25 ? "✓" : "✗"} <b>${H.esc(c.gym)}</b>: ${c.txt}. Now ${c.val.toFixed(2)}×${c.val >= 1.25 ? "" : `, +${H.fmt(Math.round(c.pts))} ${c.stat}${c.en ? ` (~${H.fmt(Math.round(c.en / 100) * 100)} energy)` : ""}`}.</li>`;
      return `<div class="card"><div class="r1"><b>Train next</b><span class="v">${x ? cap(x.s) : "—"}</span></div>
        ${energyLine(a, P, x, nm)}
        <p class="msg" style="color:var(--ink)">${why}</p>
        ${P ? aheadHTML(P, nm) : ""}
        ${x ? `<button type="button" data-a="useStat" data-s="${x.s}">Plan a happy jump on ${cap(x.s)} ›</button>` : ""}
</div>
        <div class="card"><div class="r1"><b>Your stats</b><span class="v">${H.esc(a.b.name)}</span></div>
        <div style="overflow-x:auto"><table><thead><tr><th>Stat</th><th>Of target</th><th>Dots now</th><th>${a.next ? "Next gym" : "Next"}</th></tr></thead><tbody>${a.rows.map(row).join("")}</tbody></table></div>
        <p class="msg">${gymLine}</p>
        ${a.checks.length ? `<ul class="msg" style="margin:6px 0 0;padding-left:0;list-style:none">${a.checks.map(chk).join("")}</ul>` : ""}
</div>
        <div class="card"><details data-k="gymset"><summary><b>Settings</b>: build, gym progress, look-ahead</summary><div class="fg">
          <label for="tah-gb">Build</label><select id="tah-gb" data-f="build"><option value="baldr"${st.build === "baldr" ? " selected" : ""}>Baldr's ratio</option><option value="hank"${st.build === "hank" ? " selected" : ""}>Hank's ratio</option><option value="balanced"${st.build === "balanced" ? " selected" : ""}>Balanced</option></select>
          <label for="tah-gm">Main stat</label><select id="tah-gm" data-f="main">${Object.keys(STATS).map(k => `<option value="${k}"${st.main === k ? " selected" : ""}>${cap(k)}</option>`).join("")}</select>
          <label for="tah-gh">Highest gym unlocked<span class="h">Default: your active gym</span></label><select id="tah-gh" data-f="gymHi" style="max-width:170px"><option value="">${a.act >= 1 && a.act <= 24 ? `Active: ${nm(String(a.act))}` : "Active gym"}</option>${Array.from({ length: 24 }, (_, i) => String(i + 1)).filter(id => G[id]).map(id => `<option value="${id}"${String(st.gymHi) === id ? " selected" : ""}>${id}. ${nm(id)}</option>`).join("")}</select>
          <label for="tah-gp">Progress to next gym %<span class="h">${a.prog ? `Gym page: ${Math.round(a.prog.pct)}%` : "From Torn's gym page"}; type to override</span></label><input id="tah-gp" class="n" type="number" min="0" max="100" inputmode="decimal" data-f="gymPct" value="${H.esc(st.gymPct)}" placeholder="${a.prog ? Math.round(a.prog.pct) : "?"}">
          <label for="tah-gx">Xanax a day<span class="h">For days to the next gym</span></label><input id="tah-gx" class="n" type="number" min="0" inputmode="numeric" data-f="gymXan" value="${st.gymXan || ""}" placeholder="0">
          <label for="tah-ga">Look ahead (days)<span class="h">0 = off</span></label><input id="tah-ga" class="n" type="number" min="0" max="365" inputmode="numeric" data-f="gymAhead" value="${H.esc(st.gymAhead)}">
          <label for="tah-gl">Most behind target (%)<span class="h">A waiting stat trains anyway past this</span></label><input id="tah-gl" class="n" type="number" min="0" max="50" inputmode="numeric" data-f="gymLag" value="${H.esc(st.gymLag)}">
        </div></details></div>
        `;
    }
    const countInput = (f, x) => `<input class="n" style="width:50px;padding:7px 5px;text-align:left" type="number" min="0" inputmode="numeric" data-f="${x.isE ? "edvd" : f}" data-id="${x.id}" value="${(x.isE ? Number(st.edvd) : Number(st[f === "candyN" ? "candy" : "drinks"][x.id])) || ""}" placeholder="0" aria-label="${H.esc(x.name)} count">`;
    // Best jump: for the Xanax and Ecstasy you choose, try every mix of Erotic DVDs, the cheapest candy (per happy) and the
    // cheapest energy drink (per energy) that fits your booster cooldown, and rank them by stat gain per $.
    // Booster items can be used while your booster cooldown is under its maximum, so the last one may go over it.
    let lastBest = null;
    let bjM = { k: "", r: null }; // up to 7,500 mixes: worked out again only when something it uses changed
    function bestJump(p) {
      if (!p || !p.G || !cat) return null;
      const k = JSON.stringify([p.stat, p.S, p.G, p.E, p.perks, p.start, p.base, p.otherH, p.useR, p.refillE, p.rCost, st.bX, st.bE, st.bCd, st.bMaxE, price("Erotic DVD"), price("Xanax"), price("Ecstasy"), cat]);
      if (bjM.k !== k) bjM = { k, r: bestJump0(p) };
      return bjM.r;
    }
    function bestJump0(p) {
      const X = Math.max(0, Math.floor(Number(st.bX) || 0)), ecs = !!st.bE, maxMin = Math.max(1, Number(st.bCd) || 24) * 60;
      const ed = cat.edvd || {}, eH = ed.amt || 2500, eCd = ed.boost || 360, eP = price("Erotic DVD");
      const cheap = (list, k) => [...(list || [])].filter(x => x.mv > 0 && x.amt > 0).sort((a, b) => a.mv / a.amt - b.mv / b.amt)[0] || null;
      const candy = cheap((cat.candy || []).filter(x => !x.type || x.type === "Candy")), drink = cheap(cat.drinks);
      const cCd = candy ? candy.boost || 30 : 0, dCd = drink ? drink.boost || 120 : 0;
      const xP = price("Xanax"), ecP = ecs ? price("Ecstasy") : 0;
      const base = p.base + p.otherH, start = p.start;
      const fixed = X * xP + ecP;
      const fits = (nE, nC, nD) => { const t = nE * eCd + nC * cCd + nD * dCd, big = Math.max(nE ? eCd : 0, nC ? cCd : 0, nD ? dCd : 0); return t === 0 || t - big < maxMin; };
      const maxE = Math.max(0, Math.floor(Number(st.bMaxE) || 0));
      const out = [];
      for (let nE = 0; nE <= maxE; nE++) for (let nD = 0; nD <= (drink ? 12 : 0); nD++) {
        if (!fits(nE, 0, nD)) continue;
        let bestC = null;
        for (let nC = 0; nC <= (candy ? 96 : 0); nC++) {
          if (!fits(nE, nC, nD)) break;
          const energy = Math.min(1000, start + 250 * X + nD * (drink ? drink.amt : 0));
          const hap = Math.min(99999, (base + nE * eH + nC * (candy ? candy.amt : 0)) * (ecs ? 2 : 1));
          const gain = train(p.stat, p.S, hap, p.G, p.E, p.perks, energy + (p.useR ? p.refillE : 0));
          const cost = fixed + nE * eP + nC * (candy ? candy.mv : 0) + nD * (drink ? drink.mv : 0) + (p.useR ? p.rCost : 0);
          const r = { nE, nC, nD, energy, hap, gain, cost, per: cost ? gain / cost : 0 };
          if (!bestC || r.per > bestC.per) bestC = r;
          if (!out.most || gain > out.most.gain) out.most = r;
        }
        if (bestC) out.push(bestC);
      }
      out.sort((a, b) => b.per - a.per);
      // The best mix for each number of Erotic DVDs, to see what each one adds.
      const byE = []; out.forEach(r => { if (!byE[r.nE] || r.per > byE[r.nE].per) byE[r.nE] = r; });
      return { rows: out, byE: byE.filter(Boolean), most: out.most, X, ecs, candy, drink, eH, eCd, eKnown: !!cat.edvd, prices: { xP, eP } };
    }
    function bestCard(p) {
      const b = bestJump(p);
      const mix = r => [r.nE ? `${r.nE} eDVD${r.nE > 1 ? "s" : ""}` : "", r.nC ? `${r.nC}× ${H.esc(b.candy.name)}` : "", r.nD ? `${r.nD}× ${H.esc(b.drink.name)}` : ""].filter(Boolean).join(", ") || "No boosters";
      const top = b ? b.rows[0] : null;
      lastBest = b && top ? { r: top, b } : null;
      const row = (r, tag) => `<tr><td>${mix(r)}${tag ? ` <span style="color:var(--ok)">${tag}</span>` : ""}</td><td>+${H.fmt(r.gain)}</td><td>${H.money(r.cost)}</td><td><b>${H.fmt(r.per * 1e6)}</b></td></tr>`;
      const what = r => [r.nE || r.nC || r.nD ? mix(r) : "", b.X ? `${b.X} Xanax` : "", b.ecs ? "Ecstasy" : "", p.useR ? "refill" : ""].filter(Boolean).join(" + ") || "No boosters";
      return `<div class="card"><div class="r1"><b>Best jump</b>${top ? `<span class="v">${H.fmt(top.per * 1e6)} per $1m</span>` : ""}</div>
        <div class="fg"><label for="tah-bx">Xanax</label><input id="tah-bx" class="n" type="number" min="0" max="4" inputmode="numeric" data-f="bX" value="${H.esc(st.bX)}">
          <label for="tah-be">Ecstasy</label><input id="tah-be" type="checkbox" data-f="bE"${st.bE ? " checked" : ""}>
          <label for="tah-bm">Most Erotic DVDs</label><input id="tah-bm" class="n" type="number" min="0" inputmode="numeric" data-f="bMaxE" value="${H.esc(st.bMaxE)}">
          <label for="tah-bc">Booster cooldown max (hours)<span class="h">48 with faction Voracity</span></label><input id="tah-bc" class="n" type="number" min="1" max="48" inputmode="numeric" data-f="bCd" value="${H.esc(st.bCd)}"></div>
        ${!b ? `<p class="msg">${!p.G ? "Pick a gym above first." : "Loading items…"}</p>` : !top ? `<p class="msg">Nothing fits.</p>` : `
        <p class="msg" style="color:var(--ink)"><b>${what(top)}</b></p>
        <div class="chips"><span class="chip"><b>+${H.fmt(top.gain)}</b> ${p.stat}</span><span class="chip"><b>${H.money(top.cost)}</b></span><span class="chip">${H.fmt(top.energy)}${p.useR ? ` + ${H.fmt(p.refillE)}` : ""} energy</span><span class="chip">${H.fmt(top.hap)} happy</span></div>
        
        <button type="button" class="pri" data-a="useBest">Use this mix above</button>
        <details><summary class="msg">Best mix for each number of eDVDs</summary><div style="overflow-x:auto"><table><thead><tr><th>Boosters</th><th>Gain</th><th>Cost</th><th>Per $1m</th></tr></thead><tbody>
          ${b.byE.map(r => row(r, r === top ? "best per $" : r === b.most ? "most gain" : "")).join("")}${b.byE.includes(b.most) ? "" : row(b.most, "most gain")}</tbody></table></div></details>
`}</div>`;
    }
    function scDesc(p, c) {
      const n = (list, counts) => (list || []).filter(x => Number((counts || {})[x.id]) > 0).map(x => `${counts[x.id]} ${x.name}`);
      return [c.xanax ? `${c.xanax} Xanax` : "", c.eStart === "zero" ? "from 0" : c.eStart === "current" ? "from now" : "full bar", ...n(cat && cat.drinks, c.drinks), ...n(cat && cat.candy, c.candy),
        Number(c.edvd) ? `${c.edvd} eDVD` : "", c.ecstasy ? "Ecstasy" : "", c.refill ? "refill" : "", p.ins ? `${p.ins.name} cover` : "", c.stat !== st.stat ? cap(c.stat) : ""].filter(Boolean).join(" · ");
    }
    function cmpCard() {
      const now = snap(), rows = [{ k: "Now", cfg: now, now: true }].concat(cmp).map(r => Object.assign({}, r, { p: calc(r.cfg) })).filter(r => r.p);
      const gain = r => r.p.jump + (r.p.pre || 0), per = r => r.p.cost ? gain(r) / r.p.cost * 1e6 : 0;
      const best = rows.length > 1 ? rows.reduce((a, r) => per(r) > per(a) ? r : a, rows[0]) : null;
      const same = r => !r.now && JSON.stringify(r.cfg) === JSON.stringify(now);
      const tr = r => `<tr><td style="white-space:normal;min-width:130px"><b>${r.k}</b>${r === best ? ` <span style="color:var(--ok)">best</span>` : ""}${same(r) ? ` <span style="color:var(--mu)">= Now</span>` : ""}
          <div style="font-size:11.5px;color:var(--mu)">${H.esc(scDesc(r.p, r.cfg))}</div>
          <div style="font-size:11.5px;color:var(--mu)">${r.p.pre ? `${H.fmt(Math.max(r.p.eNow, r.p.eMax))} first + ` : ""}${H.fmt(r.p.total + (r.p.useR ? r.p.refillE : 0))} energy · ${H.fmt(r.p.hJump)} happy · OD ${Math.round(r.p.cover.odds * 1000) / 10}%</div></td>
        <td>+${H.fmt(gain(r))}</td><td>${H.money(r.p.cost)}</td><td><b>${H.fmt(per(r))}</b></td>
        <td style="white-space:nowrap">${r.now ? "" : `<button type="button" class="cmpb" data-a="cmpLoad" data-k="${r.k}">Load</button><button type="button" class="cmpb" data-a="cmpDel" data-k="${r.k}" aria-label="Remove ${r.k}">✕</button>`}</td></tr>`;
      return `<div style="display:flex;gap:8px;align-items:center"><button type="button" data-a="cmpAdd">+ Save to compare</button></div>
        ${cmp.length ? `<details class="card cmpd" data-k="cmp"${st.cmpOpen === false ? "" : " open"}><summary data-a="cmpTog"><b>Compare</b><span class="cv">${cmp.length} saved${best ? ` · best ${best.k}` : ""}</span></summary>
        <div style="overflow-x:auto;margin-top:8px"><table class="cmp"><thead><tr><th>Setup</th><th>Gain</th><th>Cost</th><th>Per $1m</th><th></th></tr></thead><tbody>${rows.map(tr).join("")}</tbody></table></div></details>` : ""}`;
    }
    function render() {
      if (!me) return `<p class="msg">${busy ? "Loading your bars, cooldowns and stats…" : err ? H.esc(err) : "Tap Refresh."}</p>`;
      const p = plan(); if (!p) return `<p class="msg">Couldn't read your bars.</p>`;
      const t0 = Date.now() / 1000; let t = t0 + p.drugCd;
      const steps = [];
      const has = id => !!p.ins && (p.ins.id === id || (p.ins.id === "both" && (id === "en" || id === "ecs")));
      if (has("full")) steps.push(`Before the first Xanax, send 6 Xanax with the message <b>OD FULL</b> on weav3r (covers 3 days).`);
      if (has("wk")) steps.push(`Send 16 Xanax with the message <b>OD WEEK</b> on weav3r (covers every Xanax overdose for 7 days).`);
      if (p.xan) {
        if (st.eStart === "zero") steps.push(`Train your energy down to 0 first (normal training), so no Xanax energy is lost to the 1,000 cap.`);
        for (let i = 1; i <= p.xan; i++) { steps.push(`${has("en") ? "Send 1 Xanax with the message <b>OD ENERGY</b> on weav3r, then t" : "T"}ake Xanax ${i} of ${p.xan}${i === 1 ? (p.drugCd ? ` when your drug cooldown ends (${H.clock(t)})` : " now") : ` around ${H.clock(t)}`}.${i === 1 ? " Don't train; let energy stack." : ""}`); t += st.cd * 3600; }
      } else steps.push(st.eStart === "current" ? `Start from your current ${H.fmt(p.eNow)} energy.` : `Let your energy fill to ${H.fmt(p.eMax)} without training.`);
      const cnt = (list, counts) => (list || []).filter(x => Number(counts[x.id]) > 0).map(x => `${counts[x.id]}× ${H.esc(x.name)}`).join(", ");
      if (p.drinkE) steps.push(`Drink ${cnt(cat.drinks, st.drinks)} (+${H.fmt(p.drinkE)} energy).`);
      if (p.candyH) steps.push(`Use ${cnt(cat.candy, st.candy)} (+${H.fmt(p.candyH)} happy).`);
      if (p.edvdH) steps.push(`Use ${st.edvd} Erotic DVD${st.edvd > 1 ? "s" : ""} (+${H.fmt(p.edvdH)} happy).`);
      if (st.ecstasy && has("ecs")) steps.push(`Send ${p.cover.m} Xanax with the message <b>OD ECSTASY</b> on weav3r.`);
      if (st.ecstasy) steps.push(`Take Ecstasy last${p.xan ? ` (after the drug cooldown, ~${H.clock(t)})` : p.drugCd ? ` (after your drug cooldown, ${H.clock(t0 + p.drugCd)})` : ""}: it doubles your happy.`);
      steps.push(`Train all ${H.fmt(p.total)} energy in ${H.esc(p.gym ? p.gym.name : "your gym")} on ${p.stat} straight away.`);
      if (p.useR) steps.push(`Use your energy refill (30 points) and train the ${H.fmt(p.refillE)} energy too, before happy resets at the next :00, :15, :30 or :45.`);
      const gymOpts = gyms && gyms.gyms ? Object.entries(gyms.gyms).filter(([, g]) => Number(g[p.stat]) > 0).sort((a, b) => (a[1].stage || 0) - (b[1].stage || 0) || (Number(a[1][p.stat]) - Number(b[1][p.stat]))) : [];
      const cdTxt = m => m >= 60 ? (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`) : `${m}m`;
      const tbl = (list, f, unit, none) => list && list.length ? `<div style="overflow-x:auto"><table class="bt"><thead><tr><th>Item</th><th>${unit}</th><th>Price</th><th>$/${unit === "Happy" ? "happy" : "energy"}</th><th>Cd</th><th>Use</th></tr></thead><tbody>
          ${[...list].sort((a, b) => (a.mv / a.amt || 1e12) - (b.mv / b.amt || 1e12)).map(x => `<tr><td>${H.esc(x.name)}</td><td>+${H.fmt(x.amt)}</td><td>${x.mv ? H.money(x.mv) : "—"}</td><td>${x.mv ? H.money(x.mv / x.amt) : "—"}</td><td>${x.boost ? cdTxt(x.boost) : "—"}</td><td>${countInput(f, x)}</td></tr>`).join("")}
        </tbody></table></div>` : `<p class="msg">${cat ? none : "Loading the list…"}</p>`;
      const tabs = H.seg("tab", st.tab === "jump" ? "jump" : "train", [["train", "Train"], ["jump", "Happy jump"]]);
      if (st.tab !== "jump") return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}${tabs}${trainNextCard(p) || `<p class="msg">Loading your gyms…</p>`}`;
      return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}${tabs}
        <div class="hero"><div><div class="big">+${H.fmt(p.jump)}</div><div class="sub">${p.stat}</div></div><div class="sub">vs <b>+${H.fmt(p.plain)}</b> at base happy (<b>${p.plain ? (p.jump / p.plain).toFixed(2) : "—"}×</b>)${p.extra > 0 && p.cost ? `<br>${H.money(p.cost / p.extra)} per extra point` : ""}</div></div>
        ${cmpCard()}
        ${H.seg("stat", st.stat, Object.keys(STATS).map(k => [k, k.slice(0, 3).toUpperCase()]))}
        ${bestCard(p)}
        <div class="card"><b>Now</b><div class="chips"><span class="chip">Energy <b>${H.fmt(p.eNow)}</b>/${H.fmt(p.eMax)}</span><span class="chip">${p.stat} <b>${H.fmt(p.S)}</b></span><span class="chip">Drug cd <b>${p.drugCd ? H.dur(p.drugCd) : "none"}</b></span><span class="chip">Booster cd <b>${p.boosterCd ? H.dur(p.boosterCd) : "none"}</b></span>${p.perks > 1 ? `<span class="chip">Gym perks <b>+${Math.round((p.perks - 1) * 1000) / 10}%</b></span>` : ""}</div>
          <div class="fg"><label for="tah-jg">Gym<span class="h">${p.G ? `${p.G.toFixed(1)} ${p.stat} · ${p.E} energy a train` : "Gym gains unknown"}</span></label><select id="tah-jg" data-f="gym" style="max-width:170px"><option value="">Your gym${p.mine && p.gym ? ` (${H.esc(p.gym.name)})` : ""}</option>${gymOpts.map(([id, g]) => `<option value="${id}"${String(st.gym) === id ? " selected" : ""}>${H.esc(g.name)} (${(Number(g[p.stat]) / 10).toFixed(1)})</option>`).join("")}</select></div></div>

        <div class="card"><div class="r1"><b>Energy</b><span class="v">${H.fmt(p.total)}${p.useR ? ` + ${H.fmt(p.refillE)}` : ""}</span></div>
          ${H.seg("eStart", st.eStart, [["max", `Full bar (${H.fmt(p.eMax)})`], ["zero", "From 0"], ["current", `Current (${H.fmt(p.eNow)})`]])}
          <div class="fg"><label for="tah-jx">Xanax<span class="h">+250 energy each</span></label><input id="tah-jx" class="n" type="number" min="0" inputmode="numeric" data-f="xanax" value="${st.xanax || ""}" placeholder="0">
          ${p.xan ? `<label for="tah-jc">Xanax cooldown (hours)<span class="h">For the timeline</span></label><input id="tah-jc" class="n" type="number" inputmode="decimal" data-f="cd" value="${H.esc(st.cd)}">` : ""}
          <label for="tah-jeo">Other energy<span class="h">Counts toward 1,000</span></label><input id="tah-jeo" class="n" type="number" min="0" inputmode="numeric" data-f="eOther" value="${st.eOther || ""}" placeholder="0">
          <label for="tah-jr">Refill after the stack<span class="h">+${H.fmt(p.refillE)} energy for 30 points</span></label><input id="tah-jr" type="checkbox" data-f="refill"${st.refill ? " checked" : ""}>
          <label for="tah-jp">Points price<span class="h">${pts && pts.px ? `Market: $${H.fmt(pts.px)}` : "Couldn't read the points market"}</span></label><input id="tah-jp" class="n" type="number" min="0" inputmode="numeric" data-f="ptsPx" value="${H.esc(st.ptsPx)}" placeholder="${pts && pts.px ? H.fmt(pts.px) : "?"}"></div>
          ${p.G && p.rGain > 0 ? `<div class="chips"><span class="chip">Refill <b>+${H.fmt(p.rGain)}</b> ${p.stat}</span>${p.rCost ? `<span class="chip"><b>${H.money(p.rCost / p.rGain)}</b> a point</span>` : ""}${p.xPer ? `<span class="chip">Xanax <b>${H.money(p.xPer)}</b> a point</span>` : ""}<span class="chip">Normal day <b>+${H.fmt(p.rPlain)}</b></span></div>` : ""}
          ${p.useR && p.rUsed ? `<p class="msg err">Today's refill is used; it comes back at 00:00 TCT.</p>` : ""}
          <details${p.drinkE ? " open" : ""}><summary>Energy drinks${p.drinkE ? ` (+${H.fmt(p.drinkE)})` : ""}</summary>${tbl(cat && cat.drinks, "drinkN", "Energy", "Couldn't read energy drinks from Torn's item list. Add their energy under Other energy.")}</details>
          ${p.capped ? `<p class="msg err">Capped at 1,000: ${H.fmt(p.start + 250 * p.xan + p.drinkE + (Number(st.eOther) || 0) - 1000)} energy lost.${st.eStart !== "zero" && p.xan ? " Start from 0 or take one Xanax less." : ""}</p>` : ""}</div>

        <div class="card"><div class="r1"><b>Happy</b><span class="v">${H.fmt(p.hJump)}</span></div>
          <div class="fg"><label for="tah-jb">Base happy<span class="h">${st.baseHappy === "" ? "Your property's max" : `Yours: ${H.fmt(Number(me.happy && me.happy.maximum) || 0)}`}</span></label><input id="tah-jb" class="n" type="number" min="0" inputmode="numeric" data-f="baseHappy" value="${H.esc(st.baseHappy)}" placeholder="${H.fmt(Number(me.happy && me.happy.maximum) || 0)}">
          <label for="tah-jh">Other happy</label><input id="tah-jh" class="n" type="number" min="0" inputmode="numeric" data-f="hOther" value="${st.hOther || ""}" placeholder="0">
          <label for="tah-jy">Ecstasy<span class="h">×2, taken last</span></label><input id="tah-jy" type="checkbox" data-f="ecstasy"${st.ecstasy ? " checked" : ""}></div>
          <details open><summary>Happy boosts${p.candyH + p.edvdH ? ` (+${H.fmt(p.candyH + p.edvdH)})` : ""}</summary>${tbl(cat && (cat.edvd ? [Object.assign({}, cat.edvd, { isE: true })] : []).concat(cat.candy || []), "candyN", "Happy", "Couldn't read happy items from Torn's item list. Add their total happy under Other happy.")}</details>
          <div class="chips"><span class="chip">Base <b>${H.fmt(p.base)}</b></span>${p.candyH ? `<span class="chip">Boosts <b>+${H.fmt(p.candyH)}</b></span>` : ""}${p.edvdH ? `<span class="chip">eDVDs <b>+${H.fmt(p.edvdH)}</b></span>` : ""}${p.otherH ? `<span class="chip">Other <b>+${H.fmt(p.otherH)}</b></span>` : ""}${st.ecstasy ? `<span class="chip">Ecstasy <b>×2</b></span>` : ""}</div>
          ${p.boost ? `<p class="msg${p.boostOver ? " err" : ""}">Adds ${H.dur(p.boost * 60)} booster cooldown${p.boosterCd ? ` (now ${H.dur(p.boosterCd)})` : ""}.${p.boostOver ? ` Over your ${Math.max(1, Number(st.bCd) || 24)}h limit: boosters only go in while your cooldown is under it, so the last ones won't.` : ""}</p>` : ""}</div>

        ${coverCard(p)}
        ${p.costs.length ? `<div class="card"><div class="r1"><b>Cost</b><span class="v">${H.money(p.cost)}</span></div><div class="chips">${p.costs.map(([n, c]) => `<span class="chip">${n} <b>${H.money(c)}</b></span>`).join("")}</div></div>` : ""}
        <h3 class="sec">Steps</h3><ol class="msg" style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;color:var(--ink)">${steps.map(s => `<li>${s}</li>`).join("")}</ol>`;
    }
    // For the Island lease tool: the same jump on another property's base happy.
    HUB.share.jump = {
      ready: () => !!(me && me.energy),
      load: () => busy ? Promise.resolve() : load(),
      at(base) {
        const p = plan(base);
        return p && p.G ? { hap: p.hJump, gain: p.jump, energy: p.total + (p.useR ? p.refillE : 0), stat: p.stat, boosts: p.candyH + p.edvdH + p.otherH, ecstasy: !!st.ecstasy,
          xan: p.xan, cd: Number(st.cd) || 0, gym: p.gym && p.gym.name } : null;
      },
    };
    return {
      id: "jump", name: "Gym", icon: "🏋️", desc: "Which stat to train next, and happy jump planning",
      open() {
        H.panel({ id: "jump", title: "Gym <b>Training</b>", render, refresh: load, guide: "jump",
          onAction(act, el) {
            const top = () => { const body = document.querySelector(".tah .tah-body"); if (body) body.scrollTop = 0; };
            if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); H.rerender("jump"); if (el.dataset.f === "tab") top(); }
            if (act === "cmpAdd") {
              const c = snap();
              if (!cmp.some(x => JSON.stringify(x.cfg) === JSON.stringify(c))) {
                const k = "ABCDEFGHIJ".split("").find(l => !cmp.some(x => x.k === l)) || "Z";
                cmp.push({ k, cfg: c }); while (cmp.length > 6) cmp.shift(); H.LS.set("tah_jump_cmp", cmp);
              }
              H.rerender("jump");
            }
            if (act === "cmpTog") { const d = el.closest("details"); if (d) { st.cmpOpen = !d.open; save(); } } // the click opens or closes it after this
            if (act === "cmpDel") { cmp = cmp.filter(x => x.k !== el.dataset.k); H.LS.set("tah_jump_cmp", cmp); H.rerender("jump"); }
            if (act === "cmpLoad") { const x = cmp.find(y => y.k === el.dataset.k); if (x) { Object.assign(st, JSON.parse(JSON.stringify(x.cfg))); save(); H.rerender("jump"); } }
            if (act === "useStat" && STATS[el.dataset.s]) { st.stat = el.dataset.s; st.tab = "jump"; save(); H.rerender("jump"); top(); }
            if (act === "useBest" && lastBest) {
              const { r, b } = lastBest;
              st.xanax = b.X; st.ecstasy = b.ecs; st.edvd = r.nE;
              st.candy = r.nC && b.candy ? { [b.candy.id]: r.nC } : {}; st.drinks = r.nD && b.drink ? { [b.drink.id]: r.nD } : {};
              save(); H.rerender("jump");
              const body = document.querySelector(".tah .tah-body"); if (body) body.scrollTop = 0;
            }
          },
          onChange(f, el) {
            if (f === "candyN" || f === "drinkN") { const o = st[f === "candyN" ? "candy" : "drinks"], n = Math.max(0, Math.floor(Number(el.value) || 0)); if (n) o[el.dataset.id] = n; else delete o[el.dataset.id]; }
            else if (f === "ecstasy" || f === "odClub" || f === "bE" || f === "refill") st[f] = el.checked;
            else if (f === "ptsPx") st.ptsPx = el.value.trim() === "" ? "" : Math.max(0, Number(el.value) || 0);
            else if (f.startsWith("ins.")) { const [, n, k] = f.split("."); (st.insTab[n] = st.insTab[n] || {})[k] = el.value.trim() === "" ? "" : Math.max(0, Number(el.value) || 0); }
            else if (f === "ins") st.ins = el.value;
            else if (f === "build" || f === "main" || f === "gymHi") st[f] = el.value;
            else if (f === "gymPct") st.gymPct = el.value.trim() === "" ? "" : Math.max(0, Math.min(100, Number(el.value) || 0));
            else if (f === "gym" || f === "baseHappy") st[f] = el.value.trim();
            else st[f] = Math.max(0, Number(el.value) || 0);
            save(); H.rerender("jump");
          } });
        if (!me || Date.now() - me.ts > 60e3) load();
      },
      status() {
        if (!me || !me.energy) return "Train next and happy jumps";
        let pick = ""; try { const p = plan(), a = p && advise(p), P = a && aheadPlan(a, p), x = P ? P.first : a && a.pick ? a.pick.s : ""; if (x) pick = `Train ${cap(x)} next · `; } catch (e) {}
        return `${pick}Energy ${H.fmt(me.energy.current)}/${H.fmt(me.energy.maximum)}`;
      },
    };
  })());

  // =====================================================================
  // Island lease finder: Private Islands for rent that have an airstrip, with cost per day, cost per happy,
  // and what the airstrip is worth to your travel. Reads the rental market from the Torn API; you lease yourself.
  // =====================================================================
  HUB.add((function () {
    const H = HUB;
    const DEF = { sort: "happy", minDays: "", maxDay: "", minHappy: "", alert: false, seen: [], hours: 8, air: true, cur: { happy: "", rent: "", upkeep: "", days: "", air: "" }, staff: {}, jumpOn: false, jumpDays: "" };
    // Staff a tenant can hire (paid daily by whoever lives there), from the Torn wiki: [level, happy, $ per day].
    // Maid and Pilot prices checked in game Nov 29. The wiki's Doctor and Pilot happy values are less certain.
    const STAFF = [
      { k: "maid", name: "Maid service", lv: [["1x", 50, 5000], ["2x", 75, 10000], ["3x", 85, 15000], ["5x", 100, 25000]] },
      { k: "butler", name: "Butler service", lv: [["1x", 75, 7000], ["2x", 100, 15000], ["3x", 125, 22500]] },
      { k: "guard", name: "Guard service", lv: [["1x", 100, 15000], ["2x", 150, 30000], ["3x", 200, 45000], ["5x", 300, 75000], ["10x", 500, 150000]] },
      { k: "doctor", name: "Doctor", lv: [["", 25, 25000]], note: "needed for the Medical Facility's extra health regen" },
      { k: "pilot", name: "Pilot", lv: [["", 50, 30000]], note: "needed to fly from an airstrip" },
    ];
    const st = Object.assign({}, DEF, H.LS.get("tah_isle", {}));
    st.cur = Object.assign({}, DEF.cur, st.cur);
    st.staff = Object.assign({}, st.staff);
    const staffSum = () => STAFF.reduce((t, x) => { const l = x.lv[Number(st.staff[x.k])]; return st.staff[x.k] !== "" && st.staff[x.k] != null && l ? [t[0] + l[1], t[1] + l[2]] : t; }, [0, 0]);
    // Cheapest happy first: keep taking the step (any staff, up to any higher level) with the lowest $ per extra happy.
    function ladder() {
      const at = Object.fromEntries(STAFF.map(x => [x.k, -1])), out = [];
      let hap = 0, cost = 0;
      for (let g = 0; g < 30; g++) {
        let best = null;
        STAFF.forEach(x => {
          const cur = at[x.k] < 0 ? [0, 0] : x.lv[at[x.k]].slice(1);
          for (let j = at[x.k] + 1; j < x.lv.length; j++) {
            const dh = x.lv[j][1] - cur[0], dc = x.lv[j][2] - cur[1], r = dc / dh;
            if (!best || r < best.r) best = { x, j, dh, dc, r };
          }
        });
        if (!best) break;
        at[best.x.k] = best.j; hap += best.dh; cost += best.dc;
        out.push(Object.assign(best, { hap, cost }));
      }
      return out;
    }
    const save = () => H.LS.set("tah_isle", st);
    let data = H.LS.get("tah_isle_data", null), err = "", busy = false;
    const num = (...vs) => { for (const v of vs) { if (v == null || v === "") continue; const n = Number(String(v).replace(/[$,]/g, "")); if (isFinite(n)) return n; } return null; };
    const names = a => (Array.isArray(a) ? a : a && typeof a === "object" ? Object.values(a) : []).map(m => typeof m === "string" ? m : (m && (m.name || m.title || m.type)) || "").filter(Boolean);
    // The rental listings, wherever they sit in the response.
    function listOf(d) {
      const r = d && (d.rentals || d.properties || d.listings);
      if (r && Array.isArray(r.listings)) return r.listings;
      if (Array.isArray(r)) return r;
      if (r && typeof r === "object") { const a = Object.values(r).find(Array.isArray); if (a) return a; }
      return [];
    }
    function norm(x) {
      const p = x.property || {};
      const days = num(x.rental_period, x.period, x.days, x.rental_days, x.lease_days);
      const cost = num(x.cost, x.total_cost, x.price);
      let perDay = num(x.cost_per_day, x.costPerDay, x.daily_cost);
      if (perDay == null && cost != null && days) perDay = cost / days;
      const mods = names(x.modifications || x.upgrades || p.modifications || p.upgrades);
      const staff = names(x.staff || p.staff);
      const all = mods.concat(staff);
      return { days, cost, perDay, happy: num(x.happy, x.happiness, p.happy), upkeep: num(x.upkeep, p.upkeep), mods, staff,
        air: all.some(m => /airstrip/i.test(m)) ? true : all.length ? false : null, market: num(x.market_price, p.market_price) };
    }
    // Your current home, from your profile and property list. Torn's field names here are a best guess,
    // so anything it can't read you type in yourself.
    function readMine(u) {
      const list = Array.isArray(u.properties) ? u.properties : Object.entries(u.properties || {}).map(([id, v]) => Object.assign({ id: +id }, v));
      const pid = Number(u.property_id) || 0;
      const p = list.find(x => Number(x.id || x.property_id) === pid) || (list.length === 1 ? list[0] : null) || {};
      const rent = p.rented || p.rental || p.lease || {};
      const up = p.upkeep && typeof p.upkeep === "object" ? num(p.upkeep.property, p.upkeep.base, Object.values(p.upkeep)[0]) : num(p.upkeep);
      const mods = names(p.upgrades || p.modifications), staff = names(p.staff), all = mods.concat(staff);
      return { name: u.property || p.property || p.name || "", happy: num(p.happy, p.happiness) || num(u.happy && u.happy.maximum),
        happyFrom: num(p.happy, p.happiness) ? "property" : "bar", rent: num(rent.cost_per_day, rent.costPerDay),
        days: num(rent.days_left, rent.daysLeft, rent.days), upkeep: up, air: all.some(m => /airstrip/i.test(m)) ? true : all.length ? false : null,
        staff, keys: Object.keys(p) };
    }
    async function load() {
      busy = true; err = ""; H.rerender("isle");
      let mine = null;
      try { mine = readMine(await H.api("user/?selections=profile,properties,bars", "low", "IslandLease")); } catch (e) { mine = { err: e.message }; }
      try {
        // Which property type is the Private Island, and its base upkeep (weekly).
        let pt = H.LS.get("tah_ptypes", null);
        if (!pt || Date.now() - pt.ts > 7 * 864e5) {
          const d = await H.api("torn/?selections=properties", "low", "IslandLease");
          pt = { ts: Date.now(), list: Object.entries(d.properties || {}).map(([id, v]) => ({ id: Number(v.id || id), name: v.name || v.title, upkeep: num(v.upkeep), happy: num(v.happy) })) };
          H.LS.set("tah_ptypes", pt);
        }
        const pi = pt.list.find(x => /private island/i.test(x.name || ""));
        if (!pi) throw new Error("Couldn't find the Private Island in Torn's property list.");
        const raw = [];
        let first = null;
        for (let off = 0; off < 500; off += 100) {
          const d = await H.api(`v2/market/${pi.id}/rentals?limit=100&offset=${off}`, "normal", "IslandLease");
          if (!first) first = d;
          const L = listOf(d); raw.push(...L);
          if (L.length < 100) break;
        }
        data = { ts: Date.now(), pid: pi.id, baseUpkeep: pi.upkeep, list: raw.map(norm), sample: raw[0] || null, keys: first ? Object.keys(first) : [], mine };
        H.LS.set("tah_isle_data", data);
      } catch (e) { err = e.message; }
      busy = false; H.rerender("isle");
    }
    // Your lease for comparing: what you typed wins, otherwise what Torn reported.
    function current() {
      const m = (data && data.mine) || {}, c = st.cur, pick = (k, v) => c[k] !== "" && c[k] != null ? Number(c[k]) : v;
      const r = { happy: pick("happy", m.happy), rent: pick("rent", m.rent), upkeep: pick("upkeep", m.upkeep), days: pick("days", m.days),
        air: c.air === "yes" ? true : c.air === "no" ? false : m.air, name: m.name };
      r.daily = r.rent != null ? r.rent + (r.upkeep || 0) : null;
      r.ok = !!(r.happy && r.daily != null);
      return r;
    }
    // ---- Filters (the list and the alert) ----
    const dailyOf = r => r.perDay == null ? null : r.perDay + (r.upkeep != null ? r.upkeep : ((data && data.baseUpkeep) || 0));
    function filtered(list) {
      const sh = staffSum()[0];
      let rows = list.filter(r => r.perDay != null && r.happy);
      if (st.air) rows = rows.filter(r => r.air !== false);
      if (Number(st.minDays) > 0) rows = rows.filter(r => r.days == null || r.days >= Number(st.minDays));
      if (Number(st.maxDay) > 0) rows = rows.filter(r => dailyOf(r) <= Number(st.maxDay));
      if (Number(st.minHappy) > 0) rows = rows.filter(r => r.happy + sh >= Number(st.minHappy));
      return rows;
    }
    // ---- 🔔 Lease alert ----
    const sigOf = r => [r.happy, r.perDay, r.days, r.cost].join(":");
    const alertReady = () => Number(st.maxDay) > 0 || Number(st.minHappy) > 0;
    function alertCheck() {
      if (!st.alert || !data || !alertReady()) return H.banner("isle-alert", null);
      const sh = staffSum()[0], seen = new Set(st.seen || []);
      const fresh = filtered(data.list).filter(r => !seen.has(sigOf(r))).sort((a, b) => dailyOf(a) / (a.happy + sh) - dailyOf(b) / (b.happy + sh));
      if (!fresh.length) return H.banner("isle-alert", null);
      const one = r => `${H.fmt(r.happy + sh)} happy · ${H.money(dailyOf(r))}/day${r.days ? ` · ${H.fmt(r.days)}d` : ""}${r.air ? " ✈" : r.air == null ? " ✈ ?" : ""}`;
      H.banner("isle-alert", `<span class="t"><b>🏝️ ${fresh.length} island${fresh.length === 1 ? "" : "s"} for lease match</b><small>${fresh.slice(0, 2).map(one).join("<br>")}${fresh.length > 2 ? `<br>+${fresh.length - 2} more` : ""}</small></span>`
        + `<a href="https://www.torn.com/properties.php?step=rentalmarket#/property=${data.pid}">Rental market</a>`,
        { sound: true, onDismiss: () => { st.seen = (st.seen || []).concat(fresh.map(sigOf)).slice(-300); save(); } });
    }
    let loadingJump = false;
    function jumpCard(jReady, j0, cj, jDays, rows, jumpAt, daily, cur) {
      if (!st.jumpOn) return `<div class="card"><div class="r1"><b>Happy jump</b><button type="button" class="pri" data-a="jumpOn">Use my happy jump</button></div></div>`;
      if (!H.share.jump) return `<div class="card"><b>Happy jump</b><p class="msg">Switch the Happy jump tool on in the menu first.</p></div>`;
      if (!jReady) return `<div class="card"><b>Happy jump</b><p class="msg">Loading your Happy jump settings…</p></div>`;
      if (!j0) return `<div class="card"><div class="r1"><b>Happy jump</b><button type="button" data-a="jumpOn">Off</button></div><p class="msg">Open Happy jump and pick a gym first.</p></div>`;
      const [sh, sc] = staffSum();
      // Best value: cheapest per extra stat point over your lease if it's known, else cheapest per jump happy.
      let best = null;
      rows.forEach(r => { const j = jumpAt(r.happy); if (!j) return;
        const v = cj ? ((daily(r) - cur.daily) * jDays) / (j.gain - cj.gain) : (daily(r) + sc) / j.hap;
        if (cj && !(j.gain > cj.gain)) return;
        if (!best || v < best.v) best = { r, j, v }; });
      return `<div class="card" style="border-color:var(--ac)"><div class="r1"><b>Happy jump</b><button type="button" data-a="jumpOn">Off</button></div>
        <div class="chips"><span class="chip">Jump adds <b>+${H.fmt(j0.boosts)}</b> happy</span>${j0.ecstasy ? `<span class="chip">Ecstasy <b>×2</b></span>` : ""}<span class="chip"><b>${H.fmt(j0.energy)}</b> energy · ${H.esc(j0.stat)}</span></div>
        ${cj ? `<p class="msg">Your lease: <b>${H.fmt(cj.hap)}</b> jump happy → <b>+${H.fmt(cj.gain)}</b> ${H.esc(cj.stat)} a jump.</p>` : `<p class="msg">Fill in Your lease below to see the gain over it.</p>`}
        <div class="fg"><label for="tah-jd">Jump every (days)<span class="h">Spreads the lease's daily cost over each jump</span></label><input id="tah-jd" class="n" type="number" min="0.5" step="0.5" inputmode="decimal" data-f="jumpDays" value="${H.esc(st.jumpDays)}" placeholder="${jDays}"></div>
        ${best ? `<p class="msg" style="color:var(--ink)">Best value: the <b>${H.fmt(best.r.happy)}</b> happy island at <b>${H.money(daily(best.r))}</b>/day, ${cj ? `<b>+${H.fmt(best.j.gain - cj.gain)}</b> a jump over yours, ${best.v > 0 ? `<b>${H.money(best.v)}</b> per extra stat point` : "for less than your lease costs"}` : `<b>${H.money(best.v)}</b> per jump happy a day`}.</p>` : cj ? `<p class="msg">No island listed beats your jump gain.</p>` : ""}</div>`;
    }
    let staffOpen = null;
    function staffCard() {
      const [sh, sc] = staffSum(), L = ladder();
      const sel = x => `<select id="tah-s-${x.k}" data-f="staff.${x.k}"><option value=""${st.staff[x.k] === "" || st.staff[x.k] == null ? " selected" : ""}>None</option>${x.lv.map((l, i) =>
        `<option value="${i}"${String(st.staff[x.k]) === String(i) ? " selected" : ""}>${l[0] ? l[0] + " · " : ""}+${l[1]} · ${H.money(l[2])}</option>`).join("")}</select>`;
      const tornStaff = data && data.mine && data.mine.staff && data.mine.staff.length ? data.mine.staff : null;
      return `<div class="card"><div class="r1"><b>Your staff</b>${sh ? `<span class="v">+${H.fmt(sh)} · ${H.money(sc)}/day</span>` : ""}</div>
        ${sh || sc ? "" : `<p class="msg">Pick your staff (butler, pilot…): they're added to every island.</p>`}${tornStaff ? `<p class="msg">Torn lists: ${H.esc(tornStaff.join(", "))}.</p>` : ""}
        <details${(staffOpen == null ? true : staffOpen) ? " open" : ""}><summary class="msg" data-a="staffEdit">Choose staff</summary>
        <div class="fg">${STAFF.map(x => `<label for="tah-s-${x.k}">${x.name}${x.note ? `<span class="h">${x.note}</span>` : ""}</label>${sel(x)}`).join("")}</div></details>
        <details><summary class="msg">Cheapest happy first</summary><div style="overflow-x:auto"><table><thead><tr><th>Add</th><th>Happy</th><th>$/day</th><th>$/happy</th><th>Total</th><th>Total $</th></tr></thead><tbody>
          ${L.map(z => `<tr><td>${z.x.name}${z.x.lv[z.j][0] ? " " + z.x.lv[z.j][0] : ""}</td><td>+${z.dh}</td><td>+${H.money(z.dc)}</td><td>${H.money(z.r)}</td><td>${H.fmt(z.hap)}</td><td>${H.money(z.cost)}</td></tr>`).join("")}</tbody></table></div>
          <p class="msg">Everything: +${H.fmt(L.length ? L[L.length - 1].hap : 0)} happy for ${H.money(L.length ? L[L.length - 1].cost : 0)}/day.</p></details></div>`;
    }
    let curOpen = null; // Edit box open/closed, kept across redraws
    function curCard(cur) {
      const m = (data && data.mine) || {}, c = st.cur;
      const ph = (k, v, f) => v != null ? `placeholder="${H.esc(f ? f(v) : v)}"` : `placeholder="?"`;
      const [, sc] = staffSum(), all = cur.ok ? cur.daily + sc : null;
      const head = cur.ok ? `<div class="chips"><span class="chip"><b>${H.fmt(cur.happy)}</b> happy</span><span class="chip"><b>${H.money(all)}</b>/day${sc ? " with staff" : ""}</span>
          <span class="chip"><b>${H.money(all / cur.happy)}</b> per happy/day</span>${cur.days ? `<span class="chip"><b>${H.fmt(cur.days)}</b> days left</span>` : ""}
          <span class="chip" title="Airstrip" style="color:${cur.air ? "var(--ok)" : cur.air === false ? "var(--bad)" : "var(--mu)"}">${cur.air ? "✈" : cur.air === false ? "No ✈" : "✈ ?"}</span></div>`
        : `<p class="msg">${m.err ? `Couldn't read your lease from Torn (${H.esc(m.err)}). ` : `Torn didn't give all of it. `}Type its happy and rent below to compare.</p>`;
      return `<div class="card" style="border-color:var(--ac)"><div class="r1"><b>Your lease${cur.name ? ` · ${H.esc(cur.name)}` : ""}</b>${cur.ok ? `<span class="v">${H.money(cur.daily + staffSum()[1])}/day</span>` : ""}</div>${head}
        <details${(curOpen == null ? !cur.ok : curOpen) ? " open" : ""}><summary class="msg" data-a="curEdit">Edit</summary>
        <div class="fg"><label for="tah-ch">Happy<span class="h">${m.happyFrom === "bar" ? "From your happy bar's max; " : ""}with your staff</span></label><input id="tah-ch" class="n" type="number" min="0" inputmode="numeric" data-f="cur.happy" value="${H.esc(c.happy)}" ${ph("h", m.happy)}>
          <label for="tah-cr">Rent per day</label><input id="tah-cr" class="n" type="number" min="0" inputmode="numeric" data-f="cur.rent" value="${H.esc(c.rent)}" ${ph("r", m.rent)}>
          <label for="tah-cu">Upkeep per day</label><input id="tah-cu" class="n" type="number" min="0" inputmode="numeric" data-f="cur.upkeep" value="${H.esc(c.upkeep)}" ${ph("u", m.upkeep)}>
          <label for="tah-cd">Days left</label><input id="tah-cd" class="n" type="number" min="0" inputmode="numeric" data-f="cur.days" value="${H.esc(c.days)}" ${ph("d", m.days)}>
          <label for="tah-ca">Has an airstrip</label><select id="tah-ca" data-f="cur.air"><option value=""${c.air === "" ? " selected" : ""}>${m.air ? "Yes (Torn)" : m.air === false ? "No (Torn)" : "?"}</option><option value="yes"${c.air === "yes" ? " selected" : ""}>Yes</option><option value="no"${c.air === "no" ? " selected" : ""}>No</option></select></div>
        ${m.keys ? `<p class="msg">Data check: your property's fields from Torn: ${H.esc(m.keys.join(", ") || "none")}</p>` : ""}</details></div>`;
    }
    function render() {
      if (!data) return busy ? `<p class="msg">Loading the rental market…</p>` : `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}<p class="msg">Tap Refresh to load Private Islands for rent.</p>`;
      const cur = current();
      // Your happy jump on each island: same energy, candy, eDVDs and Ecstasy, with the island's happy (plus your staff) as the base.
      const J = st.jumpOn && H.share.jump, jReady = J && J.ready();
      if (J && !jReady && !loadingJump) { loadingJump = true; J.load().then(() => { loadingJump = false; H.rerender("isle"); }, () => { loadingJump = false; }); }
      const [jsh, jsc] = staffSum(), jc = new Map();
      const jumpRaw = h => { if (!jReady) return null; if (!jc.has(h)) jc.set(h, J.at(h)); return jc.get(h); };
      const jumpAt = h => jumpRaw(h + jsh); // a listed island with your staff on it
      const cj = cur.ok ? jumpRaw(cur.happy) : null, j0 = jumpAt(0); // your lease's happy from Torn already has your staff
      const jDays = Number(st.jumpDays) > 0 ? Number(st.jumpDays) : j0 ? Math.max(1, Math.ceil(j0.xan * j0.cd / 24 * 2) / 2) : 1;
      const daily = r => r.perDay == null ? null : r.perDay + (r.upkeep != null ? r.upkeep : (data.baseUpkeep || 0));
      const listed = data.list.filter(r => r.perDay != null && r.happy), total = listed.length;
      const withAir = st.air ? listed.filter(r => r.air !== false).length : total;
      let rows = filtered(data.list);
      const top = Math.max(0, ...rows.map(r => r.happy));
      const per = r => (daily(r) + jsc) / (r.happy + jsh); // with your staff on every island
      const jper = r => { const j = jumpAt(r.happy); return j && j.hap ? (daily(r) + staffSum()[1]) / j.hap : Infinity; };
      const sort = st.sort === "jump" && !jReady ? "per" : st.sort;
      rows.sort(sort === "day" ? (a, b) => daily(a) - daily(b) : sort === "per" ? (a, b) => per(a) - per(b) : sort === "jump" ? (a, b) => jper(a) - jper(b) : (a, b) => b.happy - a.happy || daily(a) - daily(b));
      const market = `https://www.torn.com/properties.php?step=rentalmarket#/property=${data.pid}`;
      const card = r => {
        const d = daily(r);
        const other = r.mods.filter(m => !/airstrip/i.test(m));
        const [sh, sc] = staffSum();
        const withStaff = sh || sc ? `<span class="chip">Your staff <b>+${H.fmt(sh)}</b> · <b>${H.money(sc)}</b>/day</span>` : "";
        let vs = "";
        if (cur.ok) {
          // Same staff on both sides: the island gets yours added, your lease already has them (their cost cancels out).
          const dh = r.happy + sh - cur.happy, dc = d - cur.daily;
          const sg = (n, f) => (n > 0 ? "+" : n < 0 ? "−" : "±") + f(Math.abs(n));
          const both = dh >= 0 && dc <= 0 && (dh > 0 || dc < 0);
          vs = `<p class="msg">vs yours: <b>${sg(dh, H.fmt)}</b> happy, <b>${sg(dc, H.money)}</b>/day${both ? ` <span class="chip" style="color:var(--ok)">better on both</span>`
            : dh > 0 && dc > 0 ? ` · <b>${H.money(dc / dh)}</b> a day per extra happy` : dh <= 0 && dc >= 0 ? ` <span class="chip" style="color:var(--bad)">worse on both</span>` : ""}</p>`;
        }
        const j = jumpAt(r.happy);
        let jl = "";
        if (j) {
          jl = `<div class="chips"><span class="chip" style="color:var(--ac)">Jump <b>${H.fmt(j.hap)}</b> happy → <b>+${H.fmt(j.gain)}</b> ${H.esc(j.stat)}</span><span class="chip"><b>${H.money((d + sc) / j.hap)}</b> per jump happy/day</span></div>`;
          if (cj) {
            const dg = j.gain - cj.gain, dcost = (d - cur.daily) * jDays;
            jl += `<p class="msg">Jump vs yours: <b>${dg >= 0 ? "+" : "−"}${H.fmt(Math.abs(dg))}</b> ${H.esc(j.stat)} a jump (${j.hap >= cj.hap ? "+" : "−"}${H.fmt(Math.abs(j.hap - cj.hap))} jump happy)${dg > 0 && dcost > 0 ? ` · <b>${H.money(dcost / dg)}</b> per extra stat point, jumping every ${jDays} day${jDays === 1 ? "" : "s"}` : dg >= 0 && dcost <= 0 ? ` <span class="chip" style="color:var(--ok)">more gain for less</span>` : ""}</p>`;
          }
        }
        return `<div class="card"><div class="r1"><span class="nm">${H.fmt(r.happy + sh)} happy${r.happy >= top * 0.99 ? ` <span class="chip" style="color:var(--ok)">top happy</span>` : ""}</span><span class="v">${H.money(d + sc)}/day</span></div>
          <div class="chips"><span class="chip">Rent <b>${H.money(r.perDay)}</b>/day</span><span class="chip">Upkeep <b>${r.upkeep != null ? H.money(r.upkeep) : "~" + H.money(data.baseUpkeep || 0)}</b>/day</span>
            <span class="chip"><b>${H.money((d + sc) / (r.happy + sh))}</b> per happy/day</span>${r.days ? `<span class="chip"><b>${H.fmt(r.days)}</b> days · ${H.money(r.cost != null ? r.cost : r.perDay * r.days)}</span>` : ""}
            <span class="chip" title="Airstrip" style="color:${r.air ? "var(--ok)" : r.air === false ? "var(--bad)" : "var(--warn)"}">${r.air ? "✈" : r.air === false ? "No ✈" : "✈ ?"}</span>${withStaff}</div>
          ${vs}${jl}
          ${other.length ? `<details><summary class="msg">${other.length} other upgrade${other.length === 1 ? "" : "s"}${r.staff.length ? ` · ${r.staff.length} staff` : ""}</summary><p class="msg">${H.esc(other.concat(r.staff).join(", "))}</p></details>` : ""}</div>`;
      };
      return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}
        <div class="card"><div class="r1"><b>Private Islands for rent</b><a href="${market}" style="color:var(--ac)">Rental market ›</a></div>
          <p class="msg">${withAir} of ${total} listed ${st.air ? "have an airstrip" : "shown"}${rows.length !== withAir ? `, ${rows.length} after your filters` : ""} · checked ${H.dur((Date.now() - data.ts) / 1000)} ago</p>
          <div class="r1"><span>🔔 Alert when one matches</span><button type="button" data-a="alert"${st.alert ? ' class="pri"' : ""}>${st.alert ? "On" : "Off"}</button></div>
          ${st.alert && !alertReady() ? `<p class="msg err">Set Most per day or Happy at least below.</p>` : st.alert ? `<p class="msg">Checks every 15 min while Torn is open.</p>` : ""}
          ${H.seg("sort", sort, [["happy", "Most happy"], ["day", "$ per day"], ["per", "$ per happy"]].concat(jReady ? [["jump", "$ per jump happy"]] : []))}
          <div class="fg"><label for="tah-ia">Airstrip only</label><input id="tah-ia" type="checkbox" data-f="air"${st.air ? " checked" : ""}>
            <label for="tah-id">Lease at least<span class="h">Days</span></label><input id="tah-id" class="n" type="number" min="0" inputmode="numeric" data-f="minDays" value="${H.esc(st.minDays)}" placeholder="any">
            <label for="tah-im">Most per day<span class="h">Rent + upkeep</span></label><input id="tah-im" class="n" type="number" min="0" inputmode="numeric" data-f="maxDay" value="${H.esc(st.maxDay)}" placeholder="any">
            <label for="tah-imh">Happy at least<span class="h">With your staff</span></label><input id="tah-imh" class="n" type="number" min="0" inputmode="numeric" data-f="minHappy" value="${H.esc(st.minHappy)}" placeholder="any"></div></div>
        ${jumpCard(jReady, j0, cj, jDays, rows, jumpAt, daily, cur)}
        ${staffCard()}
        ${curCard(cur)}
        ${rows.length ? rows.slice(0, 40).map(card).join("") : `<p class="msg">No islands match. Try fewer filters.</p>`}
        <details><summary class="msg">Data check</summary><p class="msg">Response keys: ${H.esc(data.keys.join(", "))}</p><pre style="white-space:pre-wrap;font-size:11px;color:var(--mu)">${H.esc(JSON.stringify(data.sample, null, 1) || "no listings")}</pre></details>`;
    }
    return {
      id: "isle", name: "Island lease", icon: "🏝️", desc: "Private Islands for rent with an airstrip: cost per day and per happy",
      init() {
        const tick = () => {
          const s2 = H.LS.get("tah_isle", {}); st.alert = !!s2.alert; st.seen = s2.seen || []; // another tab may have changed them
          if (!st.alert) return H.banner("isle-alert", null);
          if (document.visibilityState === "hidden" || busy) return;
          const d0 = H.LS.get("tah_isle_data", null);
          if (d0 && Date.now() - d0.ts < 15 * 60e3) { data = d0; return alertCheck(); } // fresh enough (maybe from another tab)
          load().then(alertCheck);
        };
        setTimeout(tick, 8000);
        setInterval(tick, 60e3);
      },
      open() {
        H.panel({ id: "isle", title: "Island <b>Lease</b>", render, refresh: load, guide: "isle",
          onAction(act, el) {
            if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); H.rerender("isle"); }
            if (act === "curEdit") curOpen = !el.closest("details").open;
            if (act === "staffEdit") staffOpen = !el.closest("details").open;
            if (act === "alert") {
              st.alert = !st.alert; if (st.alert) st.seen = []; save(); H.rerender("isle");
              if (!st.alert) H.banner("isle-alert", null); else if (!data || Date.now() - data.ts > 15 * 60e3) load().then(alertCheck); else alertCheck();
            }
            if (act === "jumpOn") { st.jumpOn = !st.jumpOn; if (st.jumpOn && st.sort === "per") st.sort = "jump"; save(); H.rerender("isle"); }
          },
          onChange(f, el) {
            if (f.startsWith("cur.")) st.cur[f.slice(4)] = el.value.trim();
            else if (f.startsWith("staff.")) st.staff[f.slice(6)] = el.value;
            else st[f] = el.type === "checkbox" ? el.checked : el.value.trim();
            save(); H.rerender("isle"); alertCheck();
          } });
        if (!data || Date.now() - data.ts > 15 * 60e3) load();
      },
      status() { return (st.alert ? "🔔 Alert on · " : "") + (data ? `${data.list.filter(r => r.air).length} with an airstrip listed · checked ${H.dur((Date.now() - data.ts) / 1000)} ago` : "Private Islands for rent with an airstrip"); },
    };
  })());

  // =====================================================================
  // Bazaar helper: your bazaar against the market, a price fill and typo guard on Torn's bazaar pages,
  // bazaar sales (from your events) with profit against the abroad price, and what has sold out.
  // Prices: Torn's Item Market (API) and other players' bazaars from weav3r.dev (item ID only, no key).
  // Nothing here saves a price or buys: Fill only types the price into Torn's box.
  // =====================================================================
  HUB.add((function () {
    const H = HUB;
    const DEF = { base: "low", warn: 80, wv: true, watch: true, cut: 1 };
    const st = Object.assign({}, DEF, H.LS.get("tah_baz", {}));
    const save = () => H.LS.set("tah_baz", st);
    const MANAGE = "https://www.torn.com/bazaar.php#/manage";
    const PLACE = { mex: "Mexico", cay: "Cayman", can: "Canada", haw: "Hawaii", uni: "UK", arg: "Argentina", swi: "Switzerland", jap: "Japan", chi: "China", uae: "UAE", sou: "S. Africa" };
    let data = H.LS.get("tah_baz_data", null);   // { ts, me, items: [{ id, name, qty, price, mv }] }
    let sales = H.LS.get("tah_baz_sales", []);    // [{ k, t, id, name, qty, total, buyer }]
    let out = H.LS.get("tah_baz_out", {});        // sold out: { id: { name, t } }
    let px = H.LS.get("tah_baz_px", {});          // lowest prices: { id: { ts, im, wv } }
    // Item Market fees the bazaar saved you: { amt, since } (kept for good; sales are kept 30 days)
    const feePct = () => { const t = H.LS.get("ttp_cfg", {}).tax; return t === "" || t == null || !isFinite(Number(t)) ? 5 : Number(t); };
    let saved = H.LS.get("tah_baz_saved", null);
    if (!saved && sales.length) { saved = { amt: sales.reduce((a, x) => a + x.total * feePct() / 100, 0), since: Math.min(...sales.map(x => x.t)) }; H.LS.set("tah_baz_saved", saved); }
    let err = "", salesErr = "", busy = false, pxBusy = false, mvMap = null, pageRows = null;
    const TTL = 10 * 60e3;
    const num = v => Number(String(v == null ? "" : v).replace(/[^\d.]/g, "")) || 0;
    const secs = v => { if (typeof v === "string" && !/^\d+$/.test(v)) return (Date.parse(v) || 0) / 1000; const n = Number(v) || 0; return n > 1e12 ? n / 1000 : n; };
    const strip = v => String(v || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/\s+/g, " ").trim();
    const share = () => { H.share.baz = data ? { ts: data.ts, price: Object.fromEntries(data.items.map(i => [i.id, i.price])), out } : { out }; };
    share();
    const itemsMap = async () => mvMap || (mvMap = await H.itemList());
    const mvOf = id => { const i = data && data.items.find(x => x.id === id); return (i && i.mv) || (mvMap && mvMap[id] ? Number(mvMap[id][2]) || 0 : 0); };
    const nameOf = id => { const i = data && data.items.find(x => x.id === id); return (i && i.name) || (mvMap && mvMap[id] ? mvMap[id][0] : "Item " + id); };
    const lowOf = id => { const c = px[id] || {}, l = Math.min(c.im || Infinity, c.wv || Infinity); return isFinite(l) ? l : null; };
    const under = (price, mv) => price > 0 && mv > 0 && price < mv * (Number(st.warn) || 80) / 100;
    const cutAmt = () => { const n = Number(st.cut); return st.cut === "" || st.cut == null || !isFinite(n) || n < 0 ? 1 : Math.round(n); };
    const under1 = p => Math.max(1, p - cutAmt());
    function suggest(id, mv) {
      const low = lowOf(id);
      if (st.base === "mv" || !low) return mv ? Math.round(mv) : null;
      return under1(low);
    }
    // The cheapest abroad price for each item, from the travel planner's stock data.
    function costMap() {
      const y = H.LS.get("ttp_yata", null), m = {};
      Object.entries((y && y.stocks) || {}).forEach(([code, c]) => ((c && c.stocks) || []).forEach(x => { const cost = Number(x.cost) || 0; if (cost && (!m[x.id] || cost < m[x.id].cost)) m[x.id] = { cost, code }; }));
      return m;
    }

    // ---------- Torn API: your bazaar and your events ----------
    function bazOf(d) {
      const raw = d && d.bazaar, arr = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
      return arr.map(x => ({ id: Number(x.ID != null ? x.ID : x.id), name: x.name || "", qty: Number(x.quantity) || 0, price: Number(x.price) || 0, mv: Number(x.market_price) || 0 })).filter(x => x.id);
    }
    // "Chedburn bought 2 x Lollipop from your bazaar for $500." or "You sold 3x Can of Goose Juice on your bazaar to jer at $299,243 each for a total of $897,729"
    function saleOf(text) {
      let m = text.match(/^(.*?) bought ([\d,]+) ?x (.+?) from your bazaar for \$([\d,]+)/i);
      if (m) return { buyer: m[1], qty: num(m[2]), name: m[3], total: num(m[4]) };
      m = text.match(/You sold ([\d,]+) ?x (.+?) on your bazaar to (.+?) at \$([\d,]+) each for a total of \$([\d,]+)/i);
      if (m) return { buyer: m[3], qty: num(m[1]), name: m[2], total: num(m[5]) };
      return null;
    }
    function eventsOf(d) {
      const e = d && d.events, arr = Array.isArray(e) ? e : e && typeof e === "object" ? Object.entries(e).map(([id, v]) => Object.assign({ id }, v)) : [];
      return arr.map(x => ({ id: String(x.id != null ? x.id : ""), t: secs(x.timestamp), text: strip(x.event) }));
    }
    async function loadSales() {
      let d;
      try { d = await H.api("v2/user/events?limit=100", "low"); } catch (e) { d = await H.api("user/?selections=events", "low"); }
      const map = await itemsMap().catch(() => ({})), have = new Set(sales.map(x => x.k));
      eventsOf(d).forEach(ev => {
        const x = saleOf(ev.text); if (!x) return;
        const k = ev.id || ev.t + ":" + ev.text; if (have.has(k)) return;
        const it = H.byName(map, x.name);
        sales.push(Object.assign(x, { k, t: ev.t, id: it ? it.id : null })); have.add(k);
        saved = saved || { amt: 0, since: ev.t }; saved.amt += x.total * feePct() / 100; saved.since = Math.min(saved.since, ev.t);
      });
      if (saved) H.LS.set("tah_baz_saved", saved);
      const cut = Date.now() / 1000 - 30 * 86400;
      sales = sales.filter(x => x.t >= cut).sort((a, b) => b.t - a.t).slice(0, 500);
      H.LS.set("tah_baz_sales", sales); salesErr = "";
    }
    async function load(force) {
      if (busy) return; busy = true; err = ""; H.rerender("baz");
      try {
        const d = await H.api("user/?selections=basic,bazaar", force ? "normal" : "low");
        const items = bazOf(d), now = Date.now(), ids = new Set(items.map(i => i.id));
        // Sold out: listed last time and gone now (kept 14 days, dropped once it's listed again).
        if (data) data.items.forEach(i => { if (!ids.has(i.id) && !out[i.id]) out[i.id] = { name: i.name, t: now }; });
        data = { ts: now, me: Number(d.player_id) || null, items };
        try { await loadSales(); } catch (e) { salesErr = e.message; }
        sales.forEach(x => { if (x.id && !ids.has(x.id) && !out[x.id] && Date.now() / 1000 - x.t < 7 * 86400) out[x.id] = { name: x.name, t: x.t * 1000 }; });
        ids.forEach(id => delete out[id]);
        Object.keys(out).forEach(k => { if (now - out[k].t > 14 * 864e5) delete out[k]; });
        H.LS.set("tah_baz_data", data); H.LS.set("tah_baz_out", out); share();
        guard();
      } catch (e) { err = e.message; }
      busy = false; H.rerender("baz");
    }

    // ---------- Lowest prices: Item Market (Torn API) and other bazaars (weav3r.dev) ----------
    // One weav3r call at a time, at least 0.7 s apart, counting the travel planner's too.
    const wvSlot = () => { const sh = H.share, at = Math.max(Date.now(), sh.wvNext || 0); sh.wvNext = at + 700; return new Promise(r => setTimeout(r, at - Date.now())); };
    async function priceOf(id) {
      const r = { ts: Date.now(), im: null, wv: null, il: [], wl: [] };
      const imList = d => { const m = d && d.itemmarket, a = Array.isArray(m) ? m : (m && m.listings) || (d && d.listings);
        return Array.isArray(a) ? a.map(l => ({ p: Number(l.price != null ? l.price : l.cost) || 0, q: Number(l.amount != null ? l.amount : l.quantity) || 0 })) : null; };
      let il = null;
      try { il = imList(await H.api("v2/market/" + id + "/itemmarket", "low")); } catch (e) { r.ie = e.message || "failed"; }
      if (!il) try { il = imList(await H.api("market/" + id + "?selections=itemmarket", "low")); if (il) delete r.ie; } catch (e) { r.ie = r.ie || e.message || "failed"; }
      r.il = (il || []).filter(l => l.p > 0).sort((a, b) => a.p - b.p).slice(0, 5);
      if (r.il.length) r.im = r.il[0].p;
      if (st.wv) {
        try {
          await wvSlot();
          const w = await H.crossGet("https://weav3r.dev/api/marketplace/" + id), fresh = Date.now() / 1000 - 3600;
          const all = (w && Array.isArray(w.listings) ? w.listings : [])
            .map(l => ({ p: Number(l.price) || 0, q: Number(l.quantity) || 0, t: l.last_checked ? secs(l.last_checked) : 0,
              u: Number(l.player_id != null ? l.player_id : l.user_id) || 0, n: String(l.player_name || l.username || l.name || "") }))
            .filter(l => l.p > 0 && !(data && data.me && l.u === data.me)).sort((a, b) => a.p - b.p);
          r.wl = all.slice(0, 5);
          const ls = all.filter(l => !l.t || l.t > fresh); // the lowest only counts listings seen in the last hour
          if (ls.length) r.wv = ls[0].p;
        } catch (e) { r.we = e.message || "couldn't reach it"; }
      }
      px[id] = r;
      const keep = Date.now() - 24 * 36e5; Object.keys(px).forEach(k => { if (px[k].ts < keep) delete px[k]; });
      H.LS.set("tah_baz_px", px);
      return r;
    }
    // One item at a time, a moment apart: weav3r.dev is shared by every player at about 100 calls a minute.
    async function priceAll(ids, force) {
      if (pxBusy) return; pxBusy = true;
      try {
        for (const id of [...new Set(ids)].slice(0, 40)) {
          const c = px[id]; if (!force && c && Date.now() - c.ts < TTL) continue;
          await priceOf(id); H.rerender("baz"); decorate(); await H.sleep(700);
        }
      } finally { pxBusy = false; }
      H.rerender("baz");
    }

    // ---------- Warnings ----------
    // A listed item priced under the warning level, on any Torn page (once per set of prices until it changes).
    function guard() {
      if (!data) return;
      if (onBazaar() && route() === "manage") return H.banner("baz-low", null); // the page's own warning covers it there
      const bad = data.items.filter(i => under(i.price, i.mv));
      const sig = bad.map(i => i.id + ":" + i.price).join(",");
      if (!bad.length || H.LS.get("tah_baz_ok", "") === sig) return H.banner("baz-low", null);
      const b = bad[0];
      H.banner("baz-low", `<span class="t"><b>⚠ Bazaar: ${H.esc(b.name)} at ${H.money(b.price)}</b><small>${Math.round(b.price / b.mv * 100)}% of its market value (${H.money(b.mv)})${bad.length > 1 ? ` · ${bad.length - 1} more under ${st.warn}%` : ""}</small></span><a href="${MANAGE}">Fix</a>`,
        { kind: "war", sound: true, onDismiss: () => H.LS.set("tah_baz_ok", sig) });
    }

    // ---------- Torn's bazaar pages (Add items, Manage) ----------
    const route = () => (location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] || "").toLowerCase();
    const onBazaar = () => location.pathname === "/bazaar.php";
    const vis = r => r.inputs.find(i => i.type !== "hidden") || r.inputs[0];
    // Every row with an item picture and a price box (the class names change with Torn's updates, so match loosely).
    function rowsOnPage() {
      const root = document.querySelector("#bazaarRoot, .bazaar-main-wrap") || document.body, rows = [];
      root.querySelectorAll('img[src*="/images/items/"]').forEach(img => {
        const m = String(img.getAttribute("src") || "").match(/\/images\/items\/(\d+)\//); if (!m) return;
        const row = img.closest('li, div[class*="item___"]'); if (!row || rows.some(r => r.row === row)) return;
        const wrap = row.querySelector('div[class*="price"]'); if (!wrap) return;
        const inputs = [...wrap.querySelectorAll("input")].filter(i => i.type !== "checkbox" && !i.closest(".tah-bz"));
        if (!inputs.length) return;
        // Add page: the Qty box (any other box in the row, outside the price) and how many you hold ("x22 Edelweiss").
        const qty = [...row.querySelectorAll("input")].find(i => i.type !== "checkbox" && i.type !== "hidden" && !wrap.contains(i) && !i.closest(".tah-bz, .tah-bzq")) || null;
        const t = [...row.querySelectorAll("*")].filter(e => !e.closest(".tah-bz, .tah-bzq") && !e.querySelector("input") && e.childElementCount === 0).map(e => e.textContent).join(" ");
        const hm = /(?:^|\s)x\s?(\d[\d,]*)\s/i.exec(" " + t + " "), have = hm ? Number(hm[1].replace(/,/g, "")) : 0;
        rows.push({ row, id: Number(m[1]), wrap, inputs, qty, have });
      });
      return rows;
    }
    // Our buttons go on their own line under Torn's price box: on Manage the price row is a flex row whose box takes what's
    // left, so the full tag beside it squeezed the box to nothing (Dec 16). Checked once the row is on screen.
    // But Torn's Manage menu on a phone has a fixed height: a line under the price box is cut off there and pushes Torn's own
    // controls out of sight (Dec 28: removing items couldn't be done). There the buttons go beside the box, small (Fill and ▾
    // for the 5 lowest), adding no height.
    function fit(r, tag) {
      if (tag.dataset.fit || !r.wrap.getClientRects().length) return;
      const box = vis(r), cs = getComputedStyle(r.wrap), ws = r.wrap.style, was = [ws.flexWrap, ws.height, ws.maxHeight, ws.overflow];
      // The boxes around the price row, up to the item's row and 2 more (row-sized ones, not the page or a scroll box).
      const anc = [];
      for (let a = r.wrap.parentElement, past = -1; a && a !== document.body && past < 2; a = a.parentElement) {
        if (past >= 0 && (a.clientHeight > 600 || /auto|scroll/.test(getComputedStyle(a).overflowY))) break;
        anc.push(a); if (past >= 0 || a === r.row) past++;
      }
      const spill = () => anc.map(a => a.scrollHeight - a.clientHeight); // > 0: its content doesn't fit (cut off or spilling over)
      tag.style.setProperty("display", "none", "important"); const before = spill(); tag.style.removeProperty("display");
      if (/flex/.test(cs.display)) ws.flexWrap = "wrap";
      if (tag.getBoundingClientRect().bottom > r.wrap.getBoundingClientRect().bottom + 1) Object.assign(ws, { height: "auto", maxHeight: "none", overflow: "visible" });
      const pushed = spill().some((v, i) => v > before[i] + 1);
      const phoneMenu = route() === "manage" && [r.wrap, ...anc.slice(0, anc.indexOf(r.row) + 1)].some(e => /Mobile/.test(String(e.className)));
      tag.dataset.fit = "1";
      if (pushed || phoneMenu) {
        [ws.flexWrap, ws.height, ws.maxHeight, ws.overflow] = was;
        tag.classList.add("cmp"); tag.dataset.h = ""; paint(r);
        if (box && box.getBoundingClientRect().width < 70) { tag.dataset.narrow = "1"; tag.dataset.h = ""; paint(r); }
        return;
      }
      if (box && box.type !== "hidden" && box.getBoundingClientRect().width < 60) r.wrap.insertAdjacentElement("afterend", tag); // a layout we don't know: under the row
    }
    function paint(r) {
      let tag = r.row.querySelector(".tah-bz");
      if (!tag) { tag = document.createElement("div"); tag.className = "tah-bz"; r.wrap.appendChild(tag); }
      const mv = mvOf(r.id), cur = num(vis(r).value), low = lowOf(r.id), sg = suggest(r.id, mv), c = px[r.id];
      const bad = under(cur, mv);
      const failed = c && !low && c.ie && (c.we || !st.wv);
      // The label only when it adds to Fill: Fill is market value but someone is listed lower, or there's no Fill.
      const label = !sg ? (low ? `Lowest ${H.money(low)}` : mv ? `Mkt ${H.money(mv)}` : "") : low && low !== sg && low !== sg + cutAmt() ? `Lowest ${H.money(low)}` : "";
      const note = label + (failed ? `${label ? " · " : ""}lookup failed` : "");
      const html = tag.classList.contains("cmp") // beside the box (fixed-height menu): the red box and the banner still warn
        ? `${sg ? `<button type="button" data-tahfill="${sg}">${tag.dataset.narrow ? "Fill" : `Fill $${H.fmt(sg)}`}</button>` : ""}<button type="button" data-tahlist="${r.id}" aria-label="5 lowest">▾</button>`
        : `${bad ? `<b class="bad">⚠ ${Math.round(cur / mv * 100)}% of market</b>` : ""}${note ? `<span>${note}</span>` : ""}`
        + `${sg ? `<button type="button" data-tahfill="${sg}">Fill $${H.fmt(sg)}</button>` : ""}<button type="button" data-tahlist="${r.id}">5 lowest</button>`;
      if (tag.dataset.h !== html) { tag.dataset.h = html; tag.innerHTML = html; }
      fit(r, tag);
      // All N under the Qty box (Add page): in the Qty box's own column of the row.
      let qt = r.row.querySelector(".tah-bzq");
      if (route() === "add" && r.qty && r.have > 1) {
        if (!qt) {
          let cell = r.qty; while (cell.parentElement && cell.parentElement !== r.row && !cell.parentElement.contains(r.wrap)) cell = cell.parentElement;
          qt = document.createElement("div"); qt.className = "tah-bzq";
          cell === r.qty ? r.qty.insertAdjacentElement("afterend", qt) : cell.appendChild(qt);
        }
        const qh = `<button type="button" data-tahqty="${r.have}">All ${H.fmt(r.have)}</button>`;
        if (qt.dataset.h !== qh) { qt.dataset.h = qh; qt.innerHTML = qh; }
      } else if (qt) qt.remove();
      const box = vis(r), want = bad ? "2px solid #ff7b6b" : "";
      if (box.style.outline !== want) box.style.outline = want;
    }
    let lastPage = "";
    function pageGuard(rs) {
      const bad = rs.map(r => ({ r, cur: num(vis(r).value), mv: mvOf(r.id) })).filter(x => under(x.cur, x.mv));
      const b = bad[0];
      const html = b ? `<span class="t"><b>⚠ ${H.esc(nameOf(b.r.id))} at ${H.money(b.cur)}</b><small>${Math.round(b.cur / b.mv * 100)}% of its market value (${H.money(b.mv)})${bad.length > 1 ? ` · ${bad.length - 1} more under ${st.warn}%` : ""}. Check before you save.</small></span>` : "";
      if (html === lastPage) return; lastPage = html;
      H.banner("baz-page", html || null, { kind: "war" });
    }
    function decorate() {
      if (!onBazaar()) return;
      const rs = rowsOnPage(); pageRows = rs.length;
      rs.forEach(r => { if (r.row.dataset.tahbz !== String(r.id)) r.row.dataset.tahbz = r.id; paint(r); });
      pageGuard(rs);
      // Your listed items (Manage) get their lowest prices looked up; on Add, tap "5 lowest" for the ones you want.
      // (your bazaar is read first, so your own listing on weav3r.dev isn't taken for the lowest)
      if (route() === "manage" && rs.length && !pxBusy && !busy) {
        const need = rs.map(r => r.id).filter(id => !px[id] || Date.now() - px[id].ts > TTL);
        if (need.length) (data ? Promise.resolve() : load(false)).then(() => priceAll(need));
      }
    }
    const setVal = (inp, v) => {
      try { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(inp, String(v)); } catch (e) { inp.value = String(v); }
      ["input", "change", "keyup"].forEach(t => inp.dispatchEvent(new Event(t, { bubbles: true })));
    };
    function pageHelper() {
      const run = () => { clearTimeout(run.t); run.t = setTimeout(decorate, 300); };
      new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
      window.addEventListener("hashchange", run);
      // Typing a price re-checks that row straight away.
      document.addEventListener("input", e => { const row = e.target && e.target.closest && e.target.closest("[data-tahbz]"); if (row && !e.target.closest(".tah-bz")) run(); }, true);
      // Only our own buttons under a price box; every other tap on the page is left alone. The presses before the click
      // stop here too, or Torn's row can redraw on touch and the tap is lost.
      const ours = e => e.target && e.target.closest && e.target.closest(".tah-bz button, .tah-bzq button");
      ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"].forEach(t => document.addEventListener(t, e => { if (ours(e)) e.stopPropagation(); }, true));
      document.addEventListener("click", e => {
        const b = e.target && e.target.closest && e.target.closest(".tah-bz [data-tahfill], .tah-bz [data-tahlist], .tah-bzq [data-tahqty]"); if (!b) return;
        e.preventDefault(); e.stopPropagation();
        const row = b.closest("[data-tahbz]"), r = row && rowsOnPage().find(x => x.row === row); if (!r) return;
        if (b.dataset.tahlist) {
          const put = v => { const x = r.row.isConnected ? r : rowsOnPage().find(y => y.id === r.id); if (!x) return; (route() === "add" ? x.inputs : [vis(x)]).forEach(inp => setVal(inp, v)); run(); };
          showList(r.id, () => paint(r), put); return;
        }
        if (b.dataset.tahqty) { if (r.qty) setVal(r.qty, Number(b.dataset.tahqty)); run(); return; }
        const v = Number(b.dataset.tahfill);
        (route() === "add" ? r.inputs : [vis(r)]).forEach(inp => setVal(inp, v));
        run();
      }, true);
      run();
      itemsMap().then(run, () => {});
    }

    // ---------- Panel ----------
    let openId = null, openBusy = false;
    const ago = t => { if (!t) return "—"; const m = Math.max(0, (Date.now() / 1000 - t) / 60); return m < 60 ? Math.round(m) + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };
    function listings(id, fill) {
      const c = px[id], mv = mvOf(id);
      // With fill (the sheet on Torn's page): each listing's price minus your undercut, as a button that types it in.
      const cutTh = fill ? `<th>−$${H.fmt(cutAmt())}</th>` : "";
      const cutTd = p => fill ? `<td><button type="button" class="bzput${under(under1(p), mv) ? " bad" : ""}" data-a="bzput" data-v="${under1(p)}">$${H.fmt(under1(p))}</button></td>` : "";
      if (!c || !c.wl) return `<p class="msg">${openBusy ? "Looking up listings…" : "No listings read yet."}</p>`;
      const seller = l => l.u ? `<a href="https://www.torn.com/bazaar.php?userId=${l.u}">${H.esc(l.n || "#" + l.u)}</a>` : H.esc(l.n || "—");
      const wv = c.wl.length ? `<table><thead><tr><th>Price</th><th>Qty</th><th>Seller</th><th>Seen</th>${cutTh}</tr></thead><tbody>${c.wl.map(l => `<tr${l.t && l.t < Date.now() / 1000 - 3600 ? ' style="opacity:.5"' : ""}><td>$${H.fmt(l.p)}</td><td>${H.fmt(l.q)}</td><td>${seller(l)}</td><td>${ago(l.t)}</td>${cutTd(l.p)}</tr>`).join("")}</tbody></table>`
        : `<p class="msg${c.we ? " err" : ""}">${!st.wv ? "weav3r.dev is off in Settings." : c.we ? "Couldn't read weav3r.dev: " + H.esc(c.we) : "None seen."}</p>`;
      const im = c.il && c.il.length ? `<table><thead><tr><th>Price</th><th>Qty</th>${cutTh}</tr></thead><tbody>${c.il.map(l => `<tr><td>$${H.fmt(l.p)}</td><td>${H.fmt(l.q)}</td>${cutTd(l.p)}</tr>`).join("")}</tbody></table>` : `<p class="msg${c.ie ? " err" : ""}">${c.ie ? "Couldn't read the Item Market: " + H.esc(c.ie) : "None listed."}</p>`;
      return `<div class="bzl"><b>Bazaars</b> <span class="msg">(weav3r.dev)</span>${wv}<b>Item Market</b>${im}<p class="msg">Read ${ago(c.ts / 1000)} ago.</p></div>`;
    }
    // "5 lowest" on Torn's bazaar pages: the item's cheapest listings in a sheet over the page (looked up first if needed).
    function showList(id, after, put) {
      const old = document.getElementById("tah-bzl"); if (old) old.remove();
      const el = document.createElement("div"); el.id = "tah-bzl"; el.className = "tah";
      const draw = wait => { el.innerHTML = `<div class="tah-hd"><h2>${H.esc(nameOf(id))} <b>lowest</b></h2><button type="button" data-a="bzlx">Close</button></div><div class="tah-body"><div class="card">${wait ? `<p class="msg">Looking up listings…</p>` : listings(id, !!put)}</div></div>`; };
      el.addEventListener("click", e => {
        const f = e.target.closest('[data-a="bzput"]');
        if (!f && !e.target.closest('[data-a="bzlx"]')) return;
        el.remove(); if (!document.querySelector(".tah, .tmt.overlay, .ttp")) document.documentElement.style.overflow = "";
        if (f && put) put(Number(f.dataset.v));
      });
      const c = px[id], need = !c || Date.now() - c.ts > TTL;
      draw(need); document.body.appendChild(el); document.documentElement.style.overflow = "hidden";
      if (need) priceOf(id).catch(() => {}).then(() => { draw(false); if (after) after(); });
    }
    const when = t => { const d = new Date(t * 1000), now = new Date(); return d.toDateString() === now.toDateString() ? H.clock(t) : d.toLocaleDateString([], { month: "short", day: "numeric" }); };
    function render() {
      const cm = costMap(), now = Date.now() / 1000;
      const head = !data ? `<div class="card"><p class="msg${err ? " err" : ""}">${err ? H.esc(err) : busy ? "Reading your bazaar…" : "Tap Refresh to read your bazaar."}</p></div>` : "";
      let mine = "";
      if (data) {
        const its = data.items, total = its.reduce((t, i) => t + i.price * i.qty, 0), bad = its.filter(i => under(i.price, i.mv)).length;
        const high = its.filter(i => { const l = lowOf(i.id); return l && i.price > l * 1.05; }).length;
        const tr = i => {
          const low = lowOf(i.id), sg = suggest(i.id, i.mv), b = under(i.price, i.mv), hi = low && i.price > low * 1.05;
          const op = openId === i.id;
          return `<tr data-a="bzx" data-id="${i.id}" class="bzr"><td>${op ? "▾" : "▸"} ${H.esc(i.name)}</td><td>${H.fmt(i.qty)}</td><td class="${b ? "neg" : hi ? "warn" : ""}">${b ? "⚠ " : ""}${H.money(i.price)}</td><td>${low ? H.money(low) : px[i.id] ? "—" : "…"}</td><td>${sg ? "$" + H.fmt(sg) : "—"}</td></tr>` // Set = the exact price Fill types in
            + (op ? `<tr class="bzx"><td colspan="5">${listings(i.id)}</td></tr>` : "");
        };
        mine = `<div class="card"><div class="r1"><b>Your bazaar</b><span class="v">${H.money(total)}</span></div>
          ${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}
          ${its.length ? `<div class="chips"><span class="chip"><b>${its.length}</b> listed</span>${bad ? `<span class="chip" style="color:var(--bad)"><b>${bad}</b> under ${st.warn}% of market</span>` : ""}${high ? `<span class="chip" style="color:var(--warn)"><b>${high}</b> above the lowest</span>` : ""}<span class="chip">checked ${H.dur((Date.now() - data.ts) / 1000)} ago</span></div>
          <div style="overflow-x:auto"><table><thead><tr><th>Item</th><th>Qty</th><th>Yours</th><th>Lowest</th><th>Set</th></tr></thead><tbody>${its.map(tr).join("")}</tbody></table></div>`
          : `<p class="msg">Nothing listed in your bazaar.</p>`}
          <div class="acts"><a class="go" href="${MANAGE}">Manage bazaar ›</a>${pxBusy ? `<span class="msg">Looking up prices…</span>` : ""}</div></div>`;
      }
      // Sales
      const prof = x => x.id && cm[x.id] ? x.total - x.qty * cm[x.id].cost : null;
      const inT = (x, h) => now - x.t < h * 3600;
      const sum = (arr, f) => arr.reduce((t, x) => t + (f(x) || 0), 0);
      const day = sales.filter(x => inT(x, 24)), wk = sales.filter(x => inT(x, 168));
      const salesCard = `<div class="card"><div class="r1"><b>Sales</b><span class="v">${H.money(sum(wk, x => x.total))} <span class="msg">7 days</span></span></div>
        ${salesErr ? `<p class="msg err">Sales: ${H.esc(salesErr)}</p>` : ""}
        ${sales.length ? `<div class="chips"><span class="chip">Today <b>${H.money(sum(day, x => x.total))}</b></span><span class="chip">Profit, 7 days <b>${H.money(sum(wk, prof))}</b></span>${saved && saved.amt > 0 ? `<span class="chip" style="color:var(--ok)">${feePct()}% fee saved <b>${H.money(saved.amt)}</b> since ${when(saved.since)}</span>` : ""}</div>
        <div style="overflow-x:auto"><table><thead><tr><th>When</th><th>Item</th><th>Qty</th><th>Each</th><th>Profit</th></tr></thead><tbody>
        ${sales.slice(0, 25).map(x => { const p = prof(x); return `<tr><td>${when(x.t)}</td><td>${H.esc(x.name)}</td><td>${H.fmt(x.qty)}</td><td>${H.money(x.total / Math.max(1, x.qty))}</td><td class="${p == null ? "" : p >= 0 ? "pos" : "neg"}">${p == null ? "—" : H.money(p)}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<p class="msg">${data ? "No bazaar sales in your recent events yet." : "Read when your bazaar is."}</p>`}</div>`;
      // Restock
      const outs = Object.entries(out).sort((a, b) => b[1].t - a[1].t);
      const restock = outs.length ? `<div class="card"><div class="r1"><b>Sold out</b><span class="v">${outs.length}</span></div>
        <div style="overflow-x:auto"><table><thead><tr><th>Item</th><th>Since</th><th>Abroad</th></tr></thead><tbody>
        ${outs.map(([id, o]) => { const c = cm[id]; return `<tr><td>${H.esc(o.name)}</td><td>${when(o.t / 1000)}</td><td>${c ? `${PLACE[c.code] || c.code} ${H.money(c.cost)}` : "—"}</td></tr>`; }).join("")}</tbody></table></div></div>` : "";
      const set = `<div class="card"><details data-k="bazset"><summary><b>Settings</b></summary>
        <div class="fg" style="margin-top:8px"><label>Set price to</label><span></span></div>${H.seg("base", st.base, [["low", `Lowest − $${H.fmt(cutAmt())}`], ["mv", "Market value"]])}
        <div class="fg" style="margin-top:8px">
          <label for="tah-bu">Undercut by ($)<span class="h">For Set and the 5 lowest</span></label><input id="tah-bu" class="n" type="number" min="0" step="1" inputmode="numeric" data-f="cut" value="${H.esc(cutAmt())}">
          <label for="tah-bw">Warn under (% of market)<span class="h">Red box and a banner</span></label><input id="tah-bw" class="n" type="number" min="1" max="100" inputmode="numeric" data-f="warn" value="${H.esc(st.warn)}">
          <label for="tah-bv">Other bazaars (weav3r.dev)<span class="h">Sends item IDs only, no key</span></label><input id="tah-bv" type="checkbox" data-f="wv"${st.wv ? " checked" : ""}>
          <label for="tah-bc">Check every 10 minutes<span class="h">Warns on any page if a listed item is underpriced, keeps sales up to date</span></label><input id="tah-bc" type="checkbox" data-f="watch"${st.watch ? " checked" : ""}>
        </div>${onBazaar() && pageRows != null ? `<p class="msg" style="margin-top:6px">This page: ${pageRows} price box${pageRows === 1 ? "" : "es"} found.</p>` : ""}</details></div>`;
      return head + mine + salesCard + restock + set;
    }

    return {
      id: "baz", name: "Bazaar", icon: "🏪", desc: "Your bazaar against the market, price fill and typo guard, sales and what's sold out",
      init() {
        if (onBazaar()) pageHelper();
        const tick = () => {
          if (!st.watch || document.visibilityState === "hidden" || busy) return;
          const d0 = H.LS.get("tah_baz_data", null); // another tab may have checked
          if (d0 && Date.now() - d0.ts < 10 * 60e3) { data = d0; out = H.LS.get("tah_baz_out", out); sales = H.LS.get("tah_baz_sales", sales); share(); return; }
          load(false);
        };
        setTimeout(() => { guard(); tick(); }, 6000);
        setInterval(tick, 60e3);
      },
      open() {
        H.panel({ id: "baz", title: "Bazaar <b>Helper</b>", render, guide: "baz",
          refresh: () => load(true).then(() => data && priceAll(data.items.map(i => i.id), true)),
          onAction(act, el) {
            if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); H.rerender("baz"); decorate(); }
            if (act === "bzx") {
              const id = Number(el.dataset.id); openId = openId === id ? null : id; H.rerender("baz");
              const c = px[id];
              if (openId && (!c || !c.wl || Date.now() - c.ts > TTL) && !openBusy) { openBusy = true; H.rerender("baz"); priceOf(id).finally(() => { openBusy = false; H.rerender("baz"); }); }
            }
          },
          onChange(f, el) {
            st[f] = el.type === "checkbox" ? el.checked : f === "cut" ? (el.value === "" ? DEF.cut : Math.max(0, Math.round(Number(el.value) || 0))) : Math.max(1, Math.min(100, Number(el.value) || DEF.warn));
            save(); H.rerender("baz"); guard(); decorate();
          } });
        itemsMap().then(() => H.rerender("baz"), () => {});
        if (!data || Date.now() - data.ts > 5 * 60e3) load(true).then(() => data && priceAll(data.items.map(i => i.id)));
        else priceAll(data.items.map(i => i.id));
      },
      status() {
        if (!data) return "Your bazaar against the market, sales and restock";
        const day = sales.filter(x => Date.now() / 1000 - x.t < 86400).reduce((t, x) => t + x.total, 0), bad = data.items.filter(i => under(i.price, i.mv)).length;
        return `${data.items.length} listed${bad ? ` · ⚠ ${bad} underpriced` : ""} · ${H.money(day)} sold today`;
      },
    };
  })());

  // =====================================================================
  // Mug finder: players selling items worth at least your price each, or the items you pick, found through both Torn's
  // bazaar directory and weav3r.dev, worth at least your Min spend at your price limit,
  // whose battle stats look like yours or less (FF Scouter's estimates) and who can be attacked now. What you pay lands
  // on their hand, and a mug takes 5–10% of their cash (+5% of that per Masterful Looting level). You buy and attack
  // on Torn yourself: the tool only finds them and links to their bazaar and the attack page.
  // =====================================================================
  HUB.add((function () {
    const H = HUB, DEFAULT_ITEMS = ["Xanax", "Feathery Hotel Coupon", "Erotic DVD"];
    const st = Object.assign({ mode: "any", over: 1000000, items: null, min: 5000000, cap: 100, stats: 100, mine: "" }, H.LS.get("tah_mug", {}));
    // Torn's bazaar directory lists, bazaars with the most money coming in first.
    const LISTS = ["top_grossing", "bulk", "advanced_item", "busiest", "most_popular", "trending", "bargain", "dollar_sale"];
    const save = () => H.LS.set("tah_mug", st);
    let map = null, res = H.LS.get("tah_mug_res", null), busy = null, err = "", addErr = "", ffErr = "", openId = null;
    let ffs = H.LS.get("tah_mug_ffs", {}); // FF Scouter estimates: { id: { bs, t (its update, s) } }
    const ffKey = () => String(H.LS.get("twr_ffkey", "") || ""); // the same key as War Radar's
    const secs = v => { if (typeof v === "string" && !/^\d+$/.test(v)) return (Date.parse(v) || 0) / 1000; const n = Number(v) || 0; return n > 1e12 ? n / 1000 : n; };
    const timed = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), ms))]);
    // One weav3r call at a time, at least 0.7 s apart, counting the Bazaar tool's and the travel planner's too.
    const wvSlot = () => { const sh = H.share, at = Math.max(Date.now(), sh.wvNext || 0); sh.wvNext = at + 700; return new Promise(r => setTimeout(r, at - Date.now())); };
    const bsTxt = n => !n ? "?" : n >= 1e12 ? (n / 1e12).toFixed(n < 1e13 ? 1 : 0) + "t" : n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0) + "b"
      : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + "m" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(Math.round(n));
    const ago = s => { const m = Math.max(0, Date.now() / 1000 - s) / 60; return m < 60 ? Math.round(m) + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };

    // ---------- FF Scouter: its cache on this phone (no key, no calls), War Radar's saved ones, then your key ----------
    function keepFF(r) {
      const id = String((r && r.player_id) || ""), bs = Number(r && r.bs_estimate) || 0; if (!id || !bs) return false;
      const t = Number(r.last_updated) || 0, o = ffs[id]; if (o && o.t >= t) return false;
      ffs[id] = { bs, t }; return true;
    }
    function saveFF() { const ids = Object.keys(ffs); if (ids.length > 800) ids.sort((a, b) => ffs[a].t - ffs[b].t).slice(0, ids.length - 800).forEach(k => delete ffs[k]); H.LS.set("tah_mug_ffs", ffs); }
    async function readFFCache(ids) {
      if (!ids.length || !window.indexedDB) return;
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
        for (const id of ids) { const r = (await one(Number(id))) || (await one(String(id))); if (r) keepFF(r); }
      } catch (e) {} finally { db.close(); }
    }
    async function loadFF(ids) {
      await readFFCache(ids).catch(() => {});
      const wr = H.LS.get("twr_ffs", {}) || {};
      ids.forEach(id => { const w = wr[id]; if (w && w.bs) keepFF({ player_id: id, bs_estimate: w.bs, last_updated: w.t }); });
      const key = ffKey(), need = ids.filter(id => !ffs[id] || Date.now() / 1000 - ffs[id].t > 3 * 86400).slice(0, 200);
      ffErr = "";
      if (/^[A-Za-z0-9]{16}$/.test(key) && need.length) {
        try { // your FF Scouter key goes to ffscouter.com only
          const d = await timed(H.crossGet(`https://ffscouter.com/api/v1/get-stats?key=${encodeURIComponent(key)}&targets=${need.join(",")}`), 15000);
          if (!d || d.error) ffErr = d && d.error ? "FF Scouter: " + d.error : "FF Scouter didn't answer";
          else (Array.isArray(d) ? d : Object.values(d)).forEach(keepFF);
        } catch (e) { ffErr = "Couldn't reach ffscouter.com"; }
      }
      saveFF();
    }
    // Torn's company type for clothing stores (at 7 stars their staff keep 75% of a mug), looked up once a week.
    async function clothingType() {
      let c = H.LS.get("tah_ctypes", null);
      if (!c || Date.now() - c.ts > 7 * 864e5) {
        try {
          const d = await H.api("torn/?selections=companies", "low", "MugFinder"), hit = Object.entries(d.companies || {}).find(([, v]) => /clothing/i.test((v && v.name) || ""));
          c = { ts: Date.now(), id: hit ? Number(hit[0]) : 0 }; H.LS.set("tah_ctypes", c);
        } catch (e) { return 0; }
      }
      return c.id;
    }

    async function search() {
      if (busy) return;
      busy = { step: "Your stats", done: 0, total: 0 }; err = ""; H.rerender("mug");
      try {
        map = await H.itemList();
        if (!st.items) { st.items = DEFAULT_ITEMS.map(n => H.byName(map, n)).filter(Boolean).map(i => i.id); save(); }
        const any = st.mode !== "items";
        if (!any && !st.items.length) throw new Error("Add an item to look for in Settings.");
        let u = null; // a key that can't read merits or stats still searches (Masterful Looting 0; your total typed in Settings)
        for (const sel of ["profile,battlestats,merits", "profile,battlestats", "profile"]) {
          try { u = await H.api("user/?selections=" + sel, "normal", "MugFinder"); break; } catch (e) { if (e.code !== 16) throw e; }
        }
        const ml = u.merits && Object.entries(u.merits).find(([k]) => /masterful\s*looting/i.test(k)), typed = Number(String(st.mine).replace(/[^\d.]/g, "")) || 0;
        const me = { id: Number(u.player_id) || 0, total: typed || ["strength", "defense", "speed", "dexterity"].reduce((a, k) => a + (Number(u[k]) || 0), 0),
          loot: ml ? Number(ml[1]) || 0 : 0, state: String((u.status && u.status.state) || ""), where: String((u.status && u.status.description) || "") };
        if (!me.total) throw new Error("Couldn't read your battle stats: enter your total in Settings.");
        const lim = me.total * st.stats / 100, set = new Set(st.items || []), fresh = Date.now() / 1000 - 3600;
        const nameOf = id => map && map[id] ? map[id][0] : "#" + id;
        // What counts: items worth at least your price each (Anything) or your items, at or under your price limit.
        const ok = (id, p, mv) => p > 0 && (any ? p >= st.over : set.has(id)) && p <= ((mv || (map && map[id] ? Number(map[id][2]) : 0)) || Infinity) * st.cap / 100;
        const all = new Map(); let wvFail = 0, ct = null;
        const add = (id, name, via) => {
          if (!id || id === me.id) return null;
          let x = all.get(id); if (!x) all.set(id, x = { id, name: "", via: [], wv: 0, wvItems: [], total: 0, items: [] });
          if (!x.name && name) x.name = String(name); if (!x.via.includes(via)) x.via.push(via);
          return x;
        };
        // Torn's bazaar directory: the weekly lists, or one item's sellers. Open bazaars, in the directory's order.
        const directory = async (path, keys) => {
          const b = ((await H.api(path, "low", "MugFinder")) || {}).bazaar || {}, out = [];
          [...keys, ...Object.keys(b).filter(k => !keys.includes(k))].forEach(k => (Array.isArray(b[k]) ? b[k] : []).forEach(e => {
            if (!e || e.is_open === false) return; const x = add(Number(e.id) || 0, e.name, "dir"); if (x && !out.includes(x)) out.push(x);
          }));
          return out;
        };
        // weav3r.dev's listings for these items (asked with the item ID only, one at a time), seen in the last hour.
        const weav3r = async ids => {
          const out = [];
          Object.assign(busy, { step: "weav3r", done: 0, total: ids.length }); H.rerender("mug");
          for (const id of ids) {
            await wvSlot();
            let w = null; try { w = await timed(H.crossGet("https://weav3r.dev/api/marketplace/" + id), 10000); } catch (e) { wvFail++; }
            (w && Array.isArray(w.listings) ? w.listings : []).forEach(l => {
              const p = Number(l.price) || 0, q = Number(l.quantity) || 0, t = l.last_checked ? secs(l.last_checked) : 0;
              if (q <= 0 || (t && t <= fresh) || !ok(id, p, 0)) return;
              const x = add(Number(l.player_id != null ? l.player_id : l.user_id) || 0, l.player_name, "wv"); if (!x) return;
              x.wv += p * q; x.wvItems.push({ id, n: nameOf(id), p, q }); if (!out.includes(x)) out.push(x);
            });
            busy.done++; H.rerender("mug");
          }
          return out;
        };
        // Stats first (one FF Scouter call per batch), so players stronger than your limit aren't read.
        let stronger = 0;
        const rate = async list => { // each seller is rated (and counted as stronger) once, whichever source found them
          const neu = list.filter(x => !x.rated);
          if (neu.length) {
            Object.assign(busy, { step: "Stats", done: 0, total: 0 }); H.rerender("mug");
            await loadFF(neu.map(x => x.id));
            neu.forEach(x => { const f = ffs[x.id]; x.bs = f ? f.bs : 0; x.bsT = f ? f.t : 0; x.rated = true; });
            stronger += neu.filter(x => x.bs && x.bs > lim).length;
          }
          return list.filter(x => !x.bs || x.bs <= lim);
        };
        // Each one's profile and bazaar from Torn (1 call): status, and what of theirs counts at Torn's prices.
        const read = async list => {
          if (!list.length) return;
          if (ct === null) ct = await clothingType();
          Object.assign(busy, { step: "Players", done: 0, total: list.length }); H.rerender("mug");
          await Promise.all(list.map(async x => {
            try {
              let p = null;
              try { p = await H.api(`user/${x.id}?selections=profile,bazaar`, "low", "MugFinder"); }
              catch (e) { if (e.code !== 16 && e.code !== 4) throw e; p = await H.api(`user/${x.id}?selections=profile`, "low", "MugFinder"); x.noBaz = true; }
              const ss = p.status || {}, la = p.last_action || {}, f = p.faction || {}, j = p.job || {};
              Object.assign(x, { name: p.name || x.name, lvl: Number(p.level) || 0, state: String(ss.state || ""), desc: String(ss.description || ""),
                seen: String(la.status || ""), seenT: Number(la.timestamp) || 0, fac: Number(f.faction_id) ? String(f.faction_name || "") : "",
                cloth: !!(ct && Number(j.company_type) === ct), job: String(j.company_name || "") });
              if (x.noBaz) { x.items = x.wvItems; x.total = x.wv; } // Torn wouldn't show the bazaar: weav3r's listings, if any
              else {
                const its = bazOf(p).filter(i => i.qty > 0 && ok(i.id, i.price, i.mv));
                x.items = its.map(i => ({ id: i.id, n: i.name || nameOf(i.id), p: i.price, q: i.qty }));
                x.total = its.reduce((a, i) => a + i.price * i.qty, 0);
                if (p.bazaar_is_open === false || p.bazaar_is_open === 0) x.closed = true;
              }
            } catch (e) { x.fail = e.message || "failed"; if (e.code === 2 || e.code === -1) throw e; }
            x.read = true; busy.done++; H.rerender("mug");
          }));
        };
        let rows = [], more = 0;
        if (any) {
          // Torn's weekly lists first; the items over your price found in those bazaars (the 15 most listed by value) then
          // get weav3r's sellers too. Up to 40 sellers are read in all, half from each where both have enough.
          Object.assign(busy, { step: "Bazaar directory", done: 0, total: 0 }); H.rerender("mug");
          const D = await directory("v2/market/bazaar", LISTS);
          if (!D.length) throw new Error("Torn's bazaar directory came back empty.");
          const D1 = await rate(D), r1 = D1.slice(0, 20); await read(r1);
          const v = {}; r1.forEach(x => { if (!x.noBaz) x.items.forEach(i => { v[i.id] = (v[i.id] || 0) + i.p * i.q; }); });
          const top = Object.keys(v).sort((a, b) => v[b] - v[a]).slice(0, 15).map(Number);
          const W = (await weav3r(top)).filter(x => !x.read && x.wv >= st.min).sort((a, b) => b.wv - a.wv);
          const W1 = W.length ? await rate(W) : [], left = [...new Set([...W1, ...D1.slice(20)])], r2 = left.slice(0, 40 - r1.length);
          await read(r2); rows = [...r1, ...r2]; more = left.length - r2.length;
        } else {
          // Your items: weav3r's sellers (biggest first) and Torn's directory for each item, up to 40 read.
          const W = (await weav3r(st.items)).filter(x => x.wv >= st.min).sort((a, b) => b.wv - a.wv);
          Object.assign(busy, { step: "Bazaar directory", done: 0, total: st.items.length }); H.rerender("mug");
          const T = [];
          for (const id of st.items) {
            try { (await directory(`v2/market/${id}/bazaar`, ["specialized"])).forEach(x => { if (!W.includes(x) && !x.wv && !T.includes(x)) T.push(x); }); }
            catch (e) { if (e.code === 2 || e.code === -1) throw e; }
            busy.done++; H.rerender("mug");
          }
          const W1 = await rate(W), T1 = T.length ? await rate(T) : [], q = [...W1.slice(0, 25), ...T1, ...W1.slice(25)], r = q.slice(0, 40);
          await read(r); rows = r; more = q.length - r.length;
        }
        res = { ts: Date.now(), me, lim, any, min: st.min, over: st.over, wvFail, ffErr, keyless: !/^[A-Za-z0-9]{16}$/.test(ffKey()),
          rows: rows.map(x => { const o = Object.assign({}, x); delete o.wvItems; delete o.rated; delete o.read; return o; }), stronger, more };
        H.LS.set("tah_mug_res", res);
      } catch (e) { err = e.message; }
      busy = null; H.rerender("mug");
    }

    function addItem(name) {
      addErr = ""; const n = String(name || "").trim(); if (!n) return;
      if (!map) { addErr = "Loading Torn's item list, try again in a moment."; H.itemList().then(m => { map = m; H.rerender("mug"); }).catch(() => {}); return; }
      let it = H.byName(map, n);
      if (!it) {
        const low = n.toLowerCase(), hits = Object.entries(map).filter(([, v]) => String(v[0]).toLowerCase().includes(low));
        if (hits.length !== 1) { addErr = hits.length ? `${hits.length} items match: type more of the name.` : "No item by that name."; return; }
        it = { id: +hits[0][0] };
      }
      st.items = st.items || [];
      if (!st.items.includes(it.id)) { st.items.push(it.id); save(); }
    }
    function bazOf(d) { // a bazaar from Torn's API (v1 or v2)
      const raw = d && d.bazaar, arr = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
      return arr.map(x => ({ id: Number(x.ID != null ? x.ID : x.id), name: String(x.name || ""), qty: Number(x.quantity) || 0, price: Number(x.price) || 0, mv: Number(x.market_price) || 0 })).filter(x => x.id);
    }
    const lootX = () => 1 + 0.05 * ((res && res.me && res.me.loot) || 0);
    const pctTxt = x => (Math.round(x * 1000) / 10) + "%";
    const enough = s => s.total >= (res.min != null ? res.min : st.min);
    const can = s => s.state === "Okay" && !s.fail && !s.closed && enough(s) && (!s.bs || s.bs <= res.lim);
    function seenTxt(s) { if (!s.seen) return "—"; if (/online/i.test(s.seen)) return "now"; return (/idle/i.test(s.seen) ? "idle " : "") + (s.seenT ? ago(s.seenT) : ""); }
    const L = (href, t, blank, cls) => `<a class="${cls || "lnk"}" data-a="link" href="${href}"${blank ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`;
    function detail(s) {
      const x = lootX();
      return `<div class="bzl"><table><thead><tr><th>Item</th><th>Qty</th><th>Each</th></tr></thead><tbody>
        ${s.items.slice().sort((a, b) => a.p - b.p).map(i => `<tr><td>${H.esc(i.n)}</td><td>${H.fmt(i.q)}</td><td>${H.money(i.p)}</td></tr>`).join("")}</tbody></table>
        <p class="msg">Buy it all, then mug: <b>${H.money(s.total * 0.05 * x)}–${H.money(s.total * 0.10 * x)}</b> back, plus the same share of any cash they already hold.</p>
        <p class="msg">${s.bs ? `Stats ≈ ${bsTxt(s.bs)} (FF Scouter${s.bsT ? `, ${ago(s.bsT)} old` : ""})` : "No stat estimate"}${s.fac ? ` · ${H.esc(s.fac)}` : ""}${s.lvl ? ` · level ${s.lvl}` : ""}</p>
        <p class="msg">Found ${(s.via || []).map(v => v === "wv" ? "on weav3r" : "in Torn's bazaar directory").join(" and ")}${s.noBaz ? " (Torn didn't show their bazaar, so these are weav3r's listings)" : ""}</p>
        ${s.cloth ? `<p class="msg">👕 Works at a clothing store${s.job ? ` (${H.esc(s.job)})` : ""}: at 7★ they keep 75% of a mug.</p>` : ""}
        <p class="msg">${L("https://www.torn.com/profiles.php?XID=" + s.id, "Profile", true)}</p></div>`;
    }
    function settings() {
      const names = (st.items || []).map(id => [id, map && map[id] ? map[id][0] : "#" + id]);
      const any = st.mode !== "items";
      return `<div class="card"><details data-k="mugset"${res ? "" : " open"}><summary><b>Settings</b></summary>
        <div style="margin-top:8px">${H.seg("mode", any ? "any" : "items", [["any", "Anything over a price"], ["items", "These items"]])}</div>
        ${any ? "" : `
        <div class="chips" style="margin-top:8px">${names.map(([id, n]) => `<span class="chip">${H.esc(n)} <button type="button" class="cmpb" data-a="unitem" data-id="${id}" aria-label="Remove ${H.esc(n)}">✕</button></span>`).join("") || '<span class="msg">No items yet</span>'}</div>
        <div class="fg" style="margin-top:6px"><label for="tah-mi">Add an item<span class="h">Type its name</span></label><span><input id="tah-mi" type="text" list="tah-mil" autocomplete="off" style="width:140px"> <button type="button" class="cmpb" data-a="additem">Add</button></span></div>
        ${addErr ? `<p class="msg err">${H.esc(addErr)}</p>` : ""}`}
        <div class="fg" style="margin-top:6px">
          ${any ? `<label for="tah-mo">Each worth at least ($m)<span class="h">Any item in their bazaar</span></label><input id="tah-mo" class="n" type="number" min="0" step="0.5" inputmode="decimal" data-f="over" value="${H.esc(+(st.over / 1e6).toFixed(2))}">` : ""}
          <label for="tah-mm">Min spend ($m)<span class="h">Their listings at your price limit</span></label><input id="tah-mm" class="n" type="number" min="0" step="0.5" inputmode="decimal" data-f="min" value="${H.esc(+(st.min / 1e6).toFixed(2))}">
          <label for="tah-mc">Price up to (% of market value)</label><input id="tah-mc" class="n" type="number" min="1" max="1000" inputmode="numeric" data-f="cap" value="${H.esc(st.cap)}">
          <label for="tah-ms">Stats up to (% of yours)<span class="h">FF Scouter's estimate</span></label><input id="tah-ms" class="n" type="number" min="1" max="1000" inputmode="numeric" data-f="stats" value="${H.esc(st.stats)}">
          <label for="tah-mt">Your total stats<span class="h">Blank = from Torn</span></label><input id="tah-mt" class="n" type="text" inputmode="numeric" data-f="mine" value="${H.esc(st.mine)}">
          <label for="tah-mf">FF Scouter key<span class="h">Shared with War Radar; only sent to ffscouter.com${ffKey() ? "; 0 = remove" : ""}</span></label><input id="tah-mf" type="password" maxlength="16" autocapitalize="off" autocomplete="off" data-f="ffkey" value="" placeholder="${ffKey() ? "saved" : "16 letters and digits"}">
        </div></details></div>`;
    }
    function render() {
      const top = `${busy ? `<p class="msg">${busy.step}${busy.total ? ` ${busy.done}/${busy.total}` : ""}…</p>` : ""}${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}`;
      if (!res) return `${top}${busy ? "" : '<p class="msg">Tap Refresh to search the bazaars.</p>'}${settings()}`;
      const x = lootX(), R = res.rows, hit = R.filter(can).sort((a, b) => (!!b.bs - !!a.bs) || (/online/i.test(a.seen) - /online/i.test(b.seen)) || b.total - a.total);
      const n = (k, t) => k ? `${k} ${t}` : "", away = R.filter(s => s.state && s.state !== "Okay" && s.state !== "Hospital").length;
      const skip = [n(res.stronger || 0, "stronger"), n(R.filter(s => s.state === "Hospital").length, "in hospital"), n(away, "away or in jail"), n(R.filter(s => s.fail).length, "unreadable"),
        n(R.filter(s => !s.fail && s.closed).length, "closed"), n(R.filter(s => !s.fail && !s.closed && !enough(s)).length, `with under ${H.money(res.min || 0)} to buy`),
        n(res.more || 0, res.any ? "more not checked" : "smaller sellers not checked")].filter(Boolean);
      const unknown = hit.filter(s => !s.bs).length, mins = Math.round((Date.now() - res.ts) / 60e3);
      const tr = s => `<tr class="bzr" data-a="row" data-id="${s.id}"><td>${openId === s.id ? "▾" : "▸"} ${H.esc(s.name || "#" + s.id)}${s.cloth ? " 👕" : ""}</td>
        <td>${H.money(s.total)}</td><td>${s.bs ? Math.round(s.bs / res.me.total * 100) + "%" : "?"}</td><td>${seenTxt(s)}</td>
        <td style="white-space:nowrap">${L("https://www.torn.com/bazaar.php?userId=" + s.id, "Buy", true, "go")} ${L(H.attackUrl(s.id), "Hit", false, "go red")}</td></tr>`
        + (openId === s.id ? `<tr class="bzx"><td colspan="5">${detail(s)}</td></tr>` : "");
      return `${top}
        <div class="card"><p class="msg">You ≈ <b>${bsTxt(res.me.total)}</b> · a mug takes <b>${pctTxt(0.05 * x)}–${pctTxt(0.10 * x)}</b> of their cash · ${mins ? mins + " min ago" : "just now"}</p>
          ${res.me.state && res.me.state !== "Okay" ? `<p class="msg err">You: ${H.esc(res.me.where || res.me.state)}</p>` : ""}
          ${hit.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Seller</th><th>Selling</th><th>Stats</th><th>Seen</th><th></th></tr></thead><tbody>${hit.map(tr).join("")}</tbody></table></div>`
            : `<p class="msg">No one to hit right now.</p>`}
          ${skip.length ? `<p class="msg">Not shown: ${skip.join(", ")}.</p>` : ""}
          ${res.wvFail ? `<p class="msg err">weav3r.dev didn't answer for ${res.wvFail} item${res.wvFail === 1 ? "" : "s"}.</p>` : ""}
          ${res.ffErr ? `<p class="msg err">${H.esc(res.ffErr)}</p>` : unknown && res.keyless ? `<p class="msg">? = no stat estimate: add your FF Scouter key in Settings.</p>` : ""}</div>
        ${settings()}`;
    }

    return {
      id: "mug", name: "Mug finder", icon: "💰", desc: "Bazaar sellers you can beat, to buy from and then mug",
      open() {
        H.panel({ id: "mug", title: "Mug <b>Finder</b>", render, refresh: search, guide: "mug",
          after() { // item names for Add (one list for the page, built once)
            if (!map || document.getElementById("tah-mil")) return;
            const dl = document.createElement("datalist"); dl.id = "tah-mil";
            dl.innerHTML = Object.values(map).filter(v => Number(v[2]) > 0).map(v => `<option value="${H.esc(v[0])}">`).join("");
            document.body.appendChild(dl);
          },
          onAction(act, el) {
            if (act === "row") { const id = Number(el.dataset.id); openId = openId === id ? null : id; H.rerender("mug"); }
            if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); H.rerender("mug"); }
            if (act === "unitem") { st.items = (st.items || []).filter(i => i !== Number(el.dataset.id)); save(); H.rerender("mug"); }
            if (act === "additem") { const b = document.getElementById("tah-mi"); addItem(b && b.value); H.rerender("mug"); }
          },
          onChange(f, el) {
            if (f === "ffkey") {
              const v = el.value.trim();
              if (/^[A-Za-z0-9]{16}$/.test(v)) { H.LS.set("twr_ffkey", v); Object.keys(localStorage).filter(k => k.startsWith("twr_ffat_")).forEach(k => H.LS.del(k)); }
              else if (v === "0") H.LS.del("twr_ffkey");
              el.value = ""; H.rerender("mug"); return;
            }
            if (f === "mine") st.mine = el.value.trim();
            else { const v = Number(el.value); if (el.value !== "" && isFinite(v) && v >= 0) st[f] = f === "min" || f === "over" ? Math.round(v * 1e6) : Math.max(1, Math.round(v)); }
            save(); H.rerender("mug");
          } });
        H.itemList().then(m => {
          map = m;
          if (!st.items) { st.items = DEFAULT_ITEMS.map(x => H.byName(m, x)).filter(Boolean).map(i => i.id); save(); }
          H.rerender("mug");
        }).catch(() => {});
      },
      status() {
        try {
          if (!res) return "Bazaar sellers you can beat, to buy from and then mug";
          const n = res.rows.filter(can).length, h = Math.round((Date.now() - res.ts) / 36e5);
          return `${n} seller${n === 1 ? "" : "s"} to hit · searched ${h ? h + "h" : Math.round((Date.now() - res.ts) / 60e3) + "m"} ago`;
        } catch (e) { return "Bazaar sellers you can beat, to buy from and then mug"; }
      },
    };
  })());
  // =====================================================================
  // Gear value: on the Item Market, the price per point of every armor or weapon listing (armor; for weapons damage +
  // accuracy, damage or accuracy), tagged under each card on Torn's page, the best one in a banner, and the cheapest
  // listing at each level. Listings from Torn's API (v2 market itemmarket, public). Buys nothing.
  // =====================================================================
  HUB.add((function () {
    const H = HUB;
    const st = Object.assign({ wm: "sum" }, H.LS.get("tah_armv", {}));
    const save = () => H.LS.set("tah_armv", st);
    const cache = {}, busy = new Set(); // cache: { id: { id, name, kind, ts, L: [{ p, a | d, c, b }], err } }; busy: ids being read
    let pid = 0, items = null, lastHtml = ""; // pid = the item picked in the panel
    const closed = new Set(); // items whose banner you closed (this visit)
    const onMarket = () => location.pathname === "/page.php" && /sid=ItemMarket/i.test(location.search);
    const hashId = () => { const m = /itemID=(\d+)/i.exec(location.hash); return m ? Number(m[1]) : 0; };
    const pageCur = () => cache[hashId()] || null;
    const itemsMap = () => items ? Promise.resolve(items) : H.itemList().then(m => (items = m));
    const kindT = t => /^(Defensive|Armor)$/i.test(t || "") ? "armor" : /^(Primary|Secondary|Melee|Weapon)$/i.test(t || "") ? "weapon" : "";
    // Armor is "Armor" in API v2, "Defensive" in v1; a weapon whose kind Torn didn't say ("Weapon") counts as any weapon type.
    const sameType = (t, type) => type === "Defensive" ? kindT(t) === "armor" : t === type || (t === "Weapon" && kindT(type) === "weapon");
    const kindOf = id => items && items[id] ? kindT(items[id][1]) : "";
    const WM = { sum: "Dmg + acc", dmg: "Damage", acc: "Accuracy" };
    // A listing's points: armor, or (weapons) damage + accuracy, damage or accuracy
    const pts = (c, l) => c.kind === "armor" ? l.a : st.wm === "dmg" ? l.d : st.wm === "acc" ? l.c : (l.d || 0) + (l.c || 0);
    const what = c => c.kind === "armor" ? "armor" : WM[st.wm].toLowerCase();
    const statTxt = (c, l) => c.kind === "armor" ? l.a.toFixed(2) : `${(l.d || 0).toFixed(2)} / ${(l.c || 0).toFixed(2)}`;
    // Prices to two decimals ($3.17m), so close listings can be told apart.
    const px2 = n => n >= 1e9 ? "$" + (n / 1e9).toFixed(2) + "b" : n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "m" : H.money(n);
    const bonusTxt = bs => (bs || []).map(x => `${x.title || x.name || "Bonus"}${x.value != null ? " " + x.value + "%" : ""}`).join(", ");
    function calc(c) {
      const L = c.L.filter(l => pts(c, l) > 0), per = l => l.p / pts(c, l);
      const best = L.reduce((b, l) => !b || per(l) < per(b) ? l : b, null);
      // Cheapest at each level: by price, each listing with more points than every cheaper one.
      const lad = []; L.slice().sort((x, y) => x.p - y.p || pts(c, y) - pts(c, x)).forEach(l => { if (!lad.length || pts(c, l) > pts(c, lad[lad.length - 1]) + 1e-9) lad.push(l); });
      return { n: L.length, best, lad, per };
    }

    // #151 Underpriced: each listing against the 8 listings nearest in points with the same bonus (titles, not values):
    // their median $/pt × its points = its usual price. 0.8 or less of that = underpriced. Needs 9+ such listings.
    // Listings nobody would buy don't count toward "usual": one priced over twice another with at least as many points
    // (Dec 18: Combat Vests at 38 armor listed for $250m+ made every $4m one there look 99% off).
    const bonusKind = l => String(l.b || "").replace(/\s*-?\d+(\.\d+)?%/g, "").trim();
    function deals(c) {
      if (c.dl && c.dlW === st.wm) return c.dl;
      const out = new Map(), groups = {};
      c.L.filter(l => pts(c, l) > 0).forEach(l => (groups[bonusKind(l)] = groups[bonusKind(l)] || []).push(l));
      Object.values(groups).forEach(G0 => {
        G0.sort((x, y) => pts(c, x) - pts(c, y) || x.p - y.p);
        const suf = []; for (let i = G0.length - 1, m = Infinity; i >= 0; i--) { suf[i] = m; m = Math.min(m, G0[i].p); } // cheapest with as many points or more
        const G = G0.filter((l, i) => !(suf[i] < l.p / 2));
        if (G.length < 9) return;
        G0.forEach(l => {
          const q = pts(c, l), near = []; let hi = 0; while (hi < G.length && pts(c, G[hi]) < q) hi++; let lo = hi - 1;
          while (near.length < 8 && (lo >= 0 || hi < G.length)) {
            const x = lo < 0 ? G[hi++] : hi >= G.length ? G[lo--] : q - pts(c, G[lo]) <= pts(c, G[hi]) - q ? G[lo--] : G[hi++];
            if (x !== l) near.push(x);
          }
          const r = near.map(x => x.p / pts(c, x)).sort((a, b) => a - b), med = (r[(r.length - 1) >> 1] + r[r.length >> 1]) / 2;
          out.set(l, { usual: med * q, ratio: l.p / (med * q) });
        });
      });
      c.dl = out; c.dlW = st.wm;
      return out;
    }
    const DEAL = 0.8;

    async function check(id, force) {
      const c0 = cache[id], kind = kindOf(id);
      if (!id || !kind || busy.has(id) || (!force && c0 && Date.now() - c0.ts < 60e3)) return;
      busy.add(id); H.rerender("armv");
      const L = []; let err = "";
      try {
        // Page by page until Torn has no more (at most 10 calls).
        for (let off = 0, pg = 0; pg < 10; pg++) {
          const d = await H.api(`v2/market/${id}/itemmarket${off ? "?offset=" + off : ""}`, "low");
          const m = d && d.itemmarket, ls = (m && Array.isArray(m.listings) ? m.listings : []);
          ls.forEach(x => {
            const det = x.item_details || {}, s0 = det.stats || {}, p = Number(x.price) || 0, b = bonusTxt(det.bonuses);
            if (p <= 0) return;
            if (kind === "armor") { const a = Number(s0.armor) || 0; if (a > 0) L.push({ p, a, b }); }
            else { const dm = Number(s0.damage) || 0, ac = Number(s0.accuracy) || 0; if (dm > 0 || ac > 0) L.push({ p, d: dm, c: ac, b }); }
          });
          const next = d && d._metadata && d._metadata.links && d._metadata.links.next;
          if (!ls.length || !next) break;
          const no = /offset=(\d+)/.exec(String(next)); off = no ? Number(no[1]) : off + ls.length;
        }
      } catch (e) { err = e.message || "Couldn't read the listings."; }
      cache[id] = { id, kind, name: items && items[id] ? items[id][0] : "#" + id, ts: Date.now(), L, err, bon: L.some(l => l.b) };
      busy.delete(id); tag(); show(); H.rerender("armv");
    }

    // ---------- On Torn's page: $/pt under every listing card, the best one outlined ----------
    const ownText = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim();
    const txt = el => { let t = el.textContent || ""; el.querySelectorAll(".tah-pt").forEach(g => { t = t.replace(g.textContent, ""); }); return t; };
    const fx = n => Number(n || 0).toFixed(2);
    let tagged = 0, pageBest = null; // pageBest: { l, v } the best $/pt among the cards Torn shows (after its filters)
    function untag() {
      document.querySelectorAll(".tah-pt").forEach(e => e.remove());
      document.querySelectorAll(".tah-best").forEach(e => e.classList.remove("tah-best"));
      tagged = 0; pageBest = null;
    }
    function tag() {
      const c = pageCur();
      if (!onMarket() || !c || !c.L.length) return untag();
      const { per } = calc(c), byPrice = {}, found = [];
      c.L.forEach(l => (byPrice[l.p] = byPrice[l.p] || []).push(l));
      document.querySelectorAll("span, div, p, li, b, strong").forEach(e => {
        const t = ownText(e);
        if (!/^\$[\d,]+$/.test(t) || e.closest(".tah, #tah-stack, .tah-pt")) return;
        // The card: the largest box around this price that has no other price in it.
        let card = e;
        for (let i = 0; i < 7 && card.parentElement && card.parentElement !== document.body; i++) {
          if ((txt(card.parentElement).match(/\$/g) || []).length > 1) break;
          card = card.parentElement;
        }
        const price = Number(t.replace(/[^\d]/g, "")), nums = txt(card).replace(/\$[\d,]+/g, "").match(/\d{1,3}\.\d{2}/g) || [];
        if (!nums.length) return;
        let l = (byPrice[price] || []).find(x => c.kind === "armor" ? nums.includes(fx(x.a)) : nums.includes(fx(x.d)) && nums.includes(fx(x.c)));
        // Not in Torn's API copy yet: armor from the card itself; for weapons only damage + accuracy (their order doesn't matter).
        if (!l && c.kind === "armor" && nums.length === 1) l = { p: price, a: +nums[0] };
        if (!l && c.kind === "weapon" && st.wm === "sum" && nums.length === 2) l = { p: price, d: +nums[0], c: +nums[1] };
        const ok = l && pts(c, l) > 0;
        let g = card.querySelector(":scope > .tah-pt");
        if (!ok) { if (g) g.remove(); card.classList.remove("tah-best"); return; }
        const dv = deals(c).get(l), cheap = dv && dv.ratio <= DEAL ? ` · −${Math.round((1 - dv.ratio) * 100)}%` : "";
        const label = `${H.money(per(l))}/pt${cheap}`;
        if (!g) { g = document.createElement("span"); g.className = "tah-pt"; card.appendChild(g); }
        if (g.textContent !== label) g.innerHTML = `${H.money(per(l))}/pt${cheap ? `<span class="dl">${cheap}</span>` : ""}`;
        found.push({ card, g, l, v: per(l), vis: card.getClientRects().length > 0 });
      });
      // The best among the cards on show (Torn's filters hide or remove the rest).
      const vis = found.filter(f => f.vis), pb = (vis.length ? vis : found).reduce((b, f) => !b || f.v < b.v ? f : b, null);
      found.forEach(f => { const b = f === pb;
        if (f.g.classList.contains("b") !== b) f.g.classList.toggle("b", b);
        if (f.card.classList.contains("tah-best") !== b) f.card.classList.toggle("tah-best", b); });
      tagged = (vis.length ? vis : found).length; pageBest = pb ? { l: pb.l, v: pb.v } : null;
    }
    function show() {
      const id = hashId(), c = pageCur();
      if (!onMarket() || !c || closed.has(id)) { lastHtml = ""; return H.banner("armv", null); }
      const { best, per, n } = calc(c), icon = c.kind === "armor" ? "🛡️" : "⚔️";
      const unit = c.kind === "armor" ? "armor" : "pt (" + what(c) + ")", pb = pageBest;
      // On the page: the best of the cards shown (your filters); the best of all listings too when it isn't among them.
      const hidden = pb && best && pb.v - per(best) > 1e-6 ? ` · best of all ${n}: ${statTxt(c, best)} at ${H.money(per(best))}/pt` : ` · ${n} listings`;
      const html = pb ? `<span class="t">${icon} <b>Best shown $/${unit}:</b> ${statTxt(c, pb.l)} for ${px2(pb.l.p)} · ${H.money(pb.v)}/pt<small>${tagged} shown, outlined${hidden}</small></span><a href="#" data-armv="more">More</a>`
        : best ? `<span class="t">${icon} <b>Best $/${unit}:</b> ${statTxt(c, best)} for ${px2(best.p)} · ${H.money(per(best))}/pt<small>${n} listings</small></span><a href="#" data-armv="more">More</a>`
        : `<span class="t">${icon} ${c.err ? H.esc(c.err) : "No listings with stats found."}</span>`;
      if (html === lastHtml && document.getElementById("tah-bn-armv")) return;
      lastHtml = html;
      const el = H.banner("armv", html, { onDismiss: () => { closed.add(id); lastHtml = ""; } });
      const m = el && el.querySelector("[data-armv]"); if (m) m.onclick = e => { e.preventDefault(); pid = id; st.view = "list"; open(); };
    }
    function run() {
      const id = onMarket() ? hashId() : 0;
      if (!id) { lastHtml = ""; untag(); return H.banner("armv", null); }
      itemsMap().then(() => {
        if (!kindOf(id)) { lastHtml = ""; untag(); return H.banner("armv", null); }
        const c = cache[id];
        if (!c || Date.now() - c.ts > 5 * 60e3) check(id); else { tag(); show(); }
      }, () => {});
    }

    // ---------- Best set for a budget (#149) ----------
    const SLOTS = [["helmet", "Helmet"], ["body", "Body"], ["pants", "Pants"], ["gloves", "Gloves"], ["boots", "Boots"]];
    const COV0 = { helmet: 5, body: 30, pants: 24, gloves: 14, boots: 15 }; // typical coverage when Torn's item details have none
    // Body parts in Torn's coverage: roughly what share of the body each is (%, worked out from Torn's coverage numbers),
    // and the damage a hit there does (Torn wiki, from attack data: head, throat and heart are critical hits).
    const PARTS = [["head", /head/, 6, 3.5], ["throat", /throat|neck/, 9, 3.5], ["heart", /heart/, 7, 3.5], ["chest", /chest/, 12, 2], ["stomach", /stomach/, 8.5, 2],
      ["arms", /\barms?\b/, 8, 1], ["hands", /\bhands?\b/, 14.3, 0.7], ["groin", /groin/, 8, 2], ["legs", /\blegs?\b/, 14.5, 1], ["feet", /\bfoot|\bfeet/, 14.2, 0.7]];
    const NP = PARTS.length + SLOTS.length; // plus one stand-in part per slot, for items without per-part coverage
    const WP = PARTS.map(x => x[2]).concat(SLOTS.map(() => 100)); // share of hits
    // Where hits land. Torn wiki: 12% of hits are critical (head, throat, heart) before the attacker's bonuses; the rest are
    // spread by body area here, until the Hits tab has counted enough of your own fights.
    const CRIT = 0.12, CRITP = ["head", "throat", "heart"];
    const SLOTPARTS = { helmet: ["head"], body: ["throat", "heart", "chest", "stomach", "arms"], pants: ["groin", "legs"], gloves: ["hands"], boots: ["feet"] };
    const HITS_KEY = "tah_hits";
    // c.att / c.def: hits on you in fights you started / were attacked in; c.oth: everyone else's hits; m: misses on you.
    const hitsState = () => { const x = H.LS.get(HITS_KEY, null); return x && x.v === 2 ? x
      : { v: 2, me: 0, newest: 0, oldest: 0, fights: 0, end: false, c: { att: {}, def: {}, oth: {} }, m: { att: 0, def: 0 }, odd: 0 }; };
    const hitSum = (o, ns) => ns.reduce((t, n) => t + ((o || {})[n] || 0), 0);
    // Share of hits on each part (%): yours once 200 hits are counted (crit rate from hits on you while defending, once 100), else the model.
    function hitShare() {
      const S = hitsState(), names = PARTS.map(x => x[0]), non = names.filter(n => !CRITP.includes(n)), all = {};
      names.forEach(n => { all[n] = (S.c.att[n] || 0) + (S.c.def[n] || 0) + (S.c.oth[n] || 0); });
      const area = n => WP[names.indexOf(n)], nAll = hitSum(all, names), nDef = hitSum(S.c.def, names), use = nAll >= 200;
      const rc = use && nDef >= 100 ? hitSum(S.c.def, CRITP) / nDef : CRIT;
      const split = (ns, min) => { const t = use ? hitSum(all, ns) : 0, o = {}; ns.forEach(n => { o[n] = t >= min ? (all[n] || 0) / t : area(n) / ns.reduce((u, m) => u + area(m), 0); }); return o; };
      const sc = split(CRITP, 30), sn = split(non, 200), P = {};
      CRITP.forEach(n => { P[n] = 100 * rc * sc[n]; }); non.forEach(n => { P[n] = 100 * (1 - rc) * sn[n]; });
      return { P, src: use ? "yours" : "model", critSrc: use && nDef >= 100 ? "defends" : "wiki", n: nAll, nDef, rc };
    }
    // Share of damage on each part (%) = share of hits × damage per hit; stand-in parts spread a slot's coverage over its usual parts.
    const DW = new Float64Array(NP); let SPREAD = null;
    function setWeights() {
      const h = SPREAD = hitShare(), D = PARTS.map(([n, , , m]) => h.P[n] * m), TD = D.reduce((t, x) => t + x, 0) || 1;
      PARTS.forEach((x, p) => { DW[p] = D[p] * 100 / TD; });
      SLOTS.forEach(([sl], i) => { const ix = SLOTPARTS[sl].map(n => PARTS.findIndex(x => x[0] === n));
        DW[PARTS.length + i] = 100 * ix.reduce((t, p) => t + DW[p], 0) / ix.reduce((t, p) => t + WP[p], 0); });
    }
    setWeights();
    const parseMoney = v => { const m = String(v || "").replace(/[$,\s]/g, "").match(/^(\d*\.?\d+)([kmb]?)$/i); return m ? Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] || 1) : 0; };
    // Armor items with their slot and coverage: [{ id, name, mv, slot, cov, est, pp: { part: % } }], from Torn's item list, kept a day.
    async function armorCat() {
      const c0 = H.LS.get("tah_armcat", null);
      if (c0 && c0.v === 3 && Date.now() - c0.ts < 864e5 && c0.list && c0.list.length) return c0.list;
      const d = await H.api("v2/torn/items", "low");
      const all = Array.isArray(d.items) ? d.items : Object.entries(d.items || {}).map(([id, v]) => Object.assign({ id: +id }, v));
      const list = [];
      all.filter(i => kindT(i.type) === "armor").forEach(i => {
        const det = i.details || {}, cv = det.coverage || i.coverage || [];
        const ent = (Array.isArray(cv) ? cv.map(x => [x.name, x.value]) : Object.entries(cv)).map(([n, v]) => [String(n || "").toLowerCase(), Number(v) || 0]);
        const part = re => Math.max(0, ...ent.filter(([n]) => re.test(n)).map(([, v]) => v));
        const full = part(/full|overall|^armor/);
        const name = String(i.name || "");
        let slot = part(/head/) >= 50 ? "helmet" : part(/hand/) >= 50 ? "gloves" : part(/foot|feet/) >= 50 ? "boots"
          : part(/leg/) >= 50 && part(/chest/) < 50 ? "pants" : ent.length ? "body" : "";
        if (!slot) slot = /helmet|hat\b|mask|respirator|visor|hood|cap\b/i.test(name) ? "helmet" : /glove/i.test(name) ? "gloves" : /boot|shoe/i.test(name) ? "boots"
          : /pants|leggings|trousers|shorts/i.test(name) ? "pants" : "body";
        const pp = {};
        ent.forEach(([n, v]) => { const P = PARTS.find(x => x[1].test(n)); if (P && v > 0 && !/full|overall|^armor/.test(n)) pp[P[0]] = Math.max(pp[P[0]] || 0, Math.min(100, v)); });
        list.push({ id: Number(i.id), name, mv: Number((i.value && i.value.market_price) || i.market_value || 0), slot, cov: full || COV0[slot], est: !full, pp,
          base: Number((det.base_stats || {}).armor) || 0 });
      });
      H.LS.set("tah_armcat", { v: 3, ts: Date.now(), list });
      return (ARMC = list);
    }
    let ARMC = (H.LS.get("tah_armcat", null) || {}).list || null; // the same list, for drawing
    // An item's coverage of each part (0-1), scaled so the piece alone matches Torn's coverage number.
    function coverOf(it) {
      const cv = new Float64Array(NP); let s = 0;
      PARTS.forEach(([n], p) => { cv[p] = ((it.pp || {})[n] || 0) / 100; s += WP[p] * cv[p]; });
      if (!s) cv[PARTS.length + SLOTS.findIndex(x => x[0] === it.slot)] = it.cov / 100;
      else if (!it.est) { const k = Math.min(2, Math.max(0.5, it.cov / s)); cv.forEach((c, p) => { cv[p] = Math.min(1, c * k); }); }
      return cv;
    }
    // Protection of a set: by body part, the best armor covering it first, the next one only where the better one doesn't.
    // v = % of damage covered × armor / 100 (added up); cov = % of damage covered.
    const tmp = [];
    function score(ps) {
      tmp.length = 0; ps.forEach(x => x && tmp.push(x)); tmp.sort((x, y) => y.a - x.a);
      let v = 0, cov = 0;
      for (let p = 0; p < NP; p++) { let rem = 1; for (const x of tmp) { const c = x.cv[p]; if (c > 0) { const s = DW[p] * c * rem; v += s * x.a; cov += s; rem *= 1 - c; } } }
      return { v: v / 100, cov };
    }
    // What pieces xs add on top of piece b (or nothing), over parts gp only; same rule as score, without making arrays.
    const gA = new Float64Array(8), gC = new Float64Array(8);
    function gain(b, xs, gp) {
      let v = 0;
      for (const p of gp) {
        let n = 0;
        if (b && b.cv[p] > 0) { gA[0] = b.a; gC[0] = b.cv[p]; n = 1; v -= DW[p] * b.cv[p] * b.a; }
        for (const x of xs) { const c = x.cv[p]; if (c > 0) { let i = n++; while (i > 0 && gA[i - 1] < x.a) { gA[i] = gA[i - 1]; gC[i] = gC[i - 1]; i--; } gA[i] = x.a; gC[i] = c; } }
        let rem = 1; for (let i = 0; i < n; i++) { v += DW[p] * gC[i] * rem * gA[i]; rem *= 1 - gC[i]; }
      }
      return v / 100;
    }
    // Mixes no cheaper mix beats, cheapest first.
    const front = xs => { const out = []; xs.sort((x, y) => x.cost - y.cost || y.val - x.val).forEach(x => { if (!out.length || x.val > out[out.length - 1].val + 1e-9) out.push(x); }); return out; };
    // The best set within the budget, exact: one slot (the one that overlaps the others most, usually body) is tried piece by
    // piece; given that piece, the other slots only overlap within small groups (pants + boots), so their best mixes add up.
    function bestSets(opts, budget) {
      const names = SLOTS.map(x => x[0]);
      // drop any piece another piece beats: no dearer, no less armor, covering at least as much everywhere
      names.forEach(s => { const keep = []; opts[s].sort((x, y) => x.cost - y.cost || y.a - x.a).forEach(y => {
        if (!keep.some(x => x.a >= y.a && x.cv.every((c, p) => c >= y.cv[p]))) keep.push(y); }); opts[s] = keep; });
      const n = s => opts[s].length + 1;
      let plan;
      const mkPlan = () => {
        const mask = {}; names.forEach(s => { mask[s] = new Uint8Array(NP); opts[s].forEach(o => o.cv.forEach((c, p) => { if (c > 0) mask[s][p] = 1; })); });
        const over = (s, t) => mask[s].some((m, p) => m && mask[t][p]);
        const groups = rest => { const out = []; rest.forEach(s => { const hit = out.filter(G => G.some(t => over(s, t))); hit.forEach(h => out.splice(out.indexOf(h), 1)); out.push([s].concat(...hit)); }); return out; };
        plan = null;
        [null].concat(names).forEach(c => { const G = groups(names.filter(s => s !== c)), work = (c ? n(c) : 1) * G.reduce((t, g) => t + g.reduce((u, s) => u * n(s), 1), 0);
          if (!plan || work < plan.work) plan = { c, G, work }; });
      };
      mkPlan();
      // too many listings to try every mix (a phone should take well under a second): keep fewer, evenly from cheap to best
      for (let i = 0; plan.work > 1.5e6 && i < 20; i++) {
        const s = names.reduce((m, t) => opts[t].length > opts[m].length ? t : m, names[0]), m = Math.max(8, Math.floor(opts[s].length * 0.7));
        let f = front(opts[s].map(x => ({ cost: x.cost, val: score([x]).v, x })));
        if (f.length > m) f = f.filter((z, j) => j === f.length - 1 || Math.floor(j * m / f.length) !== Math.floor((j + 1) * m / f.length));
        opts[s] = f.map(z => z.x); mkPlan();
      }
      const prods = plan.G.map(g => { let L = [{ cost: 0, xs: [] }];
        g.forEach(s => { const nx = []; L.forEach(t => { nx.push(t); opts[s].forEach(o => { const c = t.cost + o.cost; if (c <= budget) nx.push({ cost: c, xs: t.xs.concat([o]) }); }); }); L = nx; });
        return L.sort((x, y) => x.cost - y.cost); });
      const GP = plan.G.map(g => { const gp = []; for (let p = 0; p < NP; p++) if (g.some(s => opts[s].some(o => o.cv[p] > 0))) gp.push(p); return gp; });
      // Per piece in that slot: the other groups' best mixes; the biggest group's list is kept apart and searched, not combined.
      const lastLE = (F, c) => { let lo = 0, hi = F.length; while (lo < hi) { const m = (lo + hi) >> 1; if (F[m].cost <= c) lo = m + 1; else hi = m; } return lo - 1; };
      const firstGE = (F, v) => { let lo = 0, hi = F.length; while (lo < hi) { const m = (lo + hi) >> 1; if (F[m].val >= v - 1e-9) hi = m; else lo = m + 1; } return lo; };
      const per = []; let top = null;
      [null].concat(plan.c ? opts[plan.c] : []).forEach(b => {
        const bc = b ? b.cost : 0; if (bc > budget) return;
        const R = budget - bc, vb = b ? score([b]).v : 0;
        const frs = prods.map((L, gi) => { const fr = [], gp = GP[gi];
          for (const t of L) { if (t.cost > R) break; const m = t.xs.length ? gain(b, t.xs, gp) : 0; if (!fr.length || m > fr[fr.length - 1].val + 1e-9) fr.push({ cost: t.cost, val: m, xs: t.xs }); }
          return fr; });
        const big = frs.reduce((m, f, i) => f.length > frs[m].length ? i : m, 0), Bf = frs[big];
        let A = [{ cost: 0, val: 0, prev: null, xs: null }];
        frs.forEach((fr, i) => { if (i === big) return; const nx = []; A.forEach(m => fr.forEach(f => { if (m.cost + f.cost <= R) nx.push({ cost: m.cost + f.cost, val: m.val + f.val, prev: m, xs: f.xs }); })); A = front(nx); });
        const P = { b, bc, vb, R, A, Bf }; per.push(P);
        A.forEach(a => { const j = lastLE(Bf, R - a.cost); if (j < 0) return; const v = vb + a.val + Bf[j].val, c = bc + a.cost + Bf[j].cost;
          if (!top || v > top.val + 1e-9 || (v > top.val - 1e-9 && c < top.cost)) top = { val: v, cost: c, P, a, f: Bf[j] }; });
      });
      if (!top || !top.val) return {};
      // the cheapest mix with at least 98% of the best one's protection
      let cheap = null; const T = top.val * 0.98;
      per.forEach(P => P.A.forEach(a => { const j = firstGE(P.Bf, T - P.vb - a.val); if (j >= P.Bf.length) return; const c = P.bc + a.cost + P.Bf[j].cost;
        if (c <= budget && (!cheap || c < cheap.cost)) cheap = { cost: c, P, a, f: P.Bf[j] }; }));
      const set = r => { const picks = r.P.b ? [r.P.b] : []; for (let m = r.a; m; m = m.prev) if (m.xs) picks.push(...m.xs); picks.push(...r.f.xs); const sc = score(picks); return { cost: r.cost, val: sc.v, cov: sc.cov, picks }; };
      const best = set(top);
      return { best, cheap: cheap && cheap.cost < best.cost * 0.9 ? set(cheap) : null };
    }
    let SET = null; // { budget, busy, done, total, err, ts, best, cheap: { cost, val, cov, picks: [...] }, n }
    // Each armor item's useful listings (cheapest first, each with more armor than every cheaper one), kept 10 minutes,
    // also across page loads: { L, next: where Torn's next page starts (0 = all read), last: the dearest price read }.
    const FP_KEY = "tah_armfp", FP_TTL = 10 * 60e3;
    const fpGet = id => { const c = cache[id]; if (c && !c.err && Date.now() - c.ts < FP_TTL) return { L: c.L, next: 0, last: 0 }; // a failed read isn't "no listings"
      const f = H.LS.get(FP_KEY, {})[id]; return f && Date.now() - f[0] < FP_TTL ? { L: f[1].map(([p, a]) => ({ p, a })), next: f[2] || 0, last: f[3] || 0 } : null; };
    const fpSet = (id, L, next, last) => { let top = 0; const fr = L.slice().sort((x, y) => x.p - y.p || y.a - x.a).filter(l => l.a > top + 1e-9 && (top = l.a));
      const all = H.LS.get(FP_KEY, {}), now = Date.now(); Object.keys(all).forEach(k => { if (now - all[k][0] > FP_TTL) delete all[k]; });
      all[id] = [now, fr.map(l => [l.p, l.a]), next, last]; H.LS.set(FP_KEY, all); return { L: fr, next, last }; };
    const MORE_MAX = 40, bestArm = it => (it.base || 0) + 8; // Torn's base armor + 8: more than any quality adds
    // keep(it) can skip items that can't help. S gets done/total/wait for the progress button. An item whose call fails is
    // tried again at the end (after Torn's call limit has had time to clear); any still unread are named in S.failed.
    // #175 more(opts) gives a test: could a listing of this item, at this price or more, still change the answer? Those items
    // are read on, page by page (Torn lists the cheapest first), for at most MORE_MAX calls.
    async function gather(budget, S, keep, more) {
      const tick = setInterval(() => { if (S.wait) H.rerender("armv"); }, 1000), later = [];
      try {
      const w0 = H.apiWait("low"); S.wait = w0 > 1500 ? Date.now() + w0 : 0; // Torn's item list (kept a day) may have to wait too
      const cat = (await armorCat()).filter(x => x.mv > 0 && x.mv <= budget * 1.5 && (!keep || keep(x))).sort((x, y) => x.mv - y.mv).slice(0, 90);
      S.wait = 0; S.total = S.items = cat.length; S.failed = []; S.retry = 0; S.alls = { helmet: [], body: [], pants: [], gloves: [], boots: [] }; H.rerender("armv");
      const opts = { helmet: [], body: [], pants: [], gloves: [], boots: [] }, recs = {};
      const read = async (it, was) => {
        const w = H.apiWait("normal"); S.wait = w > 1500 ? Date.now() + w : 0; if (S.wait) H.rerender("armv");
        try {
          const off = was ? was.next : 0, d = await H.api(`v2/market/${it.id}/itemmarket${off ? "?offset=" + off : ""}`, "normal"), m = d && d.itemmarket;
          const ls = (m && Array.isArray(m.listings)) ? m.listings : [], L = ls.map(x => ({ p: Number(x.price) || 0, a: Number(((x.item_details || {}).stats || {}).armor) || 0 })).filter(l => l.p > 0 && l.a > 0);
          const nx = ls.length && d._metadata && d._metadata.links && d._metadata.links.next, no = nx && /offset=(\d+)/.exec(String(nx)), next = nx ? (no ? Number(no[1]) : off + ls.length) : 0;
          return fpSet(it.id, (was ? was.L : []).concat(L), next > off ? next : 0, Math.max(was ? was.last : 0, ...L.map(l => l.p), 0));
        } catch (e) { return null; } finally { S.wait = 0; }
      };
      // within the budget → opts; every useful listing, also dearer ones (up to 3× the budget) → S.alls, for "More money buys"
      const add = (it, L) => { const cv = coverOf(it); let top = 0;
        L.slice().sort((x, y) => x.p - y.p || y.a - x.a).forEach(l => { if (l.a > top + 1e-9 && l.p <= budget * 3) { top = l.a; const o = { cost: l.p, a: l.a, it, slot: it.slot, cv };
          S.alls[it.slot].push(o); if (l.p <= budget) opts[it.slot].push(o); } }); };
        const got = (it, x) => { if (!x) return false; recs[it.id] = x; add(it, x.L); return true; };
        for (const it of cat) { if (!got(it, fpGet(it.id) || await read(it))) later.push(it); S.done++; H.rerender("armv"); }
        S.retry = later.length;
        for (const it of later) { if (!got(it, await read(it))) S.failed.push(it.name); S.retry--; H.rerender("armv"); }
      S.extra = 0; S.short = false; const stop = new Set();
      while (more) {
        const can = more(opts), list = cat.filter(it => { const x = recs[it.id]; return x && x.next && !stop.has(it.id) && x.last <= budget && can(it, x.last); });
        if (!list.length) break;
        if (S.extra >= MORE_MAX) { S.short = true; break; }
        for (const it of list.slice(0, MORE_MAX - S.extra)) { S.total++; S.extra++; const x = await read(it, recs[it.id]); if (x) recs[it.id] = x; else { stop.add(it.id); S.short = true; } S.done++; H.rerender("armv"); }
        Object.keys(opts).forEach(k => { opts[k] = []; S.alls[k] = []; }); cat.forEach(it => { if (recs[it.id]) add(it, recs[it.id].L); });
      }
      S.n = Object.values(opts).reduce((t, x) => t + x.length, 0);
      return opts;
      } finally { clearInterval(tick); S.wait = 0; S.retry = 0; }
    }
    const warn = S => (S.failed && S.failed.length) || S.short ? `<div class="card">${failTxt(S)}${S.short ? '<p class="msg">Some armor has more listings than were read, so a better piece may be left out. Search again to read on.</p>' : ""}</div>` : "";
    // Best set: could this item, with the best armor it can have, beat the piece in the best set so far?
    const setMore = budget => opts => { const B = bestSets(Object.assign({}, opts), budget).best; if (!B) return () => true;
      return (it, from) => score(B.picks.filter(x => x.slot !== it.slot).concat([{ a: bestArm(it), cv: coverOf(it) }])).v > B.val + 1e-6; };
    // Upgrade: could it beat every single purchase up to that price?
    const upMore = (worn, cur) => opts => { const g = []; SLOTS.forEach(([sl]) => { const rest = worn.filter(x => x.slot !== sl); opts[sl].forEach(o => g.push([o.cost, score(rest.concat([o])).v])); });
      return (it, from) => { const v = score(worn.filter(x => x.slot !== it.slot).concat([{ a: bestArm(it), cv: coverOf(it) }])).v; return v > cur + 1e-6 && !g.some(([c, x]) => c <= from && x >= v); }; };
    const progress = S => `Reading listings ${S.done}/${S.total || "…"}${S.retry ? ` · retrying ${S.retry}` : ""}${S.wait > Date.now() ? ` · waiting ${Math.ceil((S.wait - Date.now()) / 1000)}s for Torn's call limit` : ""}`;
    const failTxt = S => S.failed && S.failed.length ? `<p class="msg err">Couldn't read ${H.esc(S.failed.slice(0, 8).join(", "))}${S.failed.length > 8 ? ` and ${S.failed.length - 8} more` : ""}, so ${S.failed.length === 1 ? "it isn't" : "they aren't"} in this answer. Try again in a minute.</p>` : "";
    // For each slot, the cheapest listing read that would block more than the set's piece there, and how much more money
    // it needs (none can fit the budget, or the set would have it).
    function nextUp(B, alls, budget) {
      const out = [];
      SLOTS.forEach(([sl]) => { const cur = B.picks.find(x => x.slot === sl), rest = B.picks.filter(x => x !== cur), base = B.cost - (cur ? cur.cost : 0);
        let pick = null;
        (alls[sl] || []).forEach(o => { const v = score(rest.concat([o])).v;
          if (v > B.val + 0.05 && (!pick || o.cost < pick.x.cost)) pick = { x: o, gain: v - B.val, need: base + o.cost - budget }; });
        if (pick) out.push(pick); });
      return out.sort((p, q) => p.need - q.need);
    }
    async function findSet(budget) {
      if (SET && SET.busy) return;
      SET = { budget, busy: true, done: 0, total: 0 }; st.setv = "best"; save(); H.rerender("armv"); setWeights();
      try { const opts = await gather(budget, SET, null, setMore(budget)); Object.assign(SET, bestSets(opts, budget)); if (SET.best) SET.next = nextUp(SET.best, SET.alls, budget); SET.ts = Date.now(); }
      catch (e) { SET.err = e.message || "Couldn't read the listings."; }
      SET.busy = false; H.rerender("armv");
    }

    // ---------- Best upgrade: the one purchase that blocks the most extra damage on top of what you wear ----------
    let UP = null; // { budget, busy, done, total, err, ts, worn: [...], cur, steps: [{ x, gain, now }], top, value, skipped }
    async function readWorn() {
      const d = await H.api("v2/user/equipment");
      const raw = d && (d.equipment || d.equipped || d.items);
      const arr = Array.isArray(raw) ? raw : Object.values(raw || {});
      const byId = {}; (await armorCat()).forEach(it => { byId[it.id] = it; });
      const worn = [], skipped = [];
      arr.forEach(x => { const it = byId[Number(x.id || x.ID || x.item_id)]; if (!it) return;
        const st2 = x.stats || (x.item_details || {}).stats || {}, a = Number(st2.armor != null ? st2.armor : x.armor) || 0;
        if (a > 0) worn.push({ cost: 0, a, it, slot: it.slot, cv: coverOf(it) }); else skipped.push(it.name); });
      // one piece per slot (the better one, if Torn lists two)
      const one = {}; worn.forEach(w => { if (!one[w.slot] || w.a > one[w.slot].a) one[w.slot] = w; });
      return { worn: Object.values(one), skipped };
    }
    async function findUp(budget) {
      if (UP && UP.busy) return;
      UP = { budget, busy: true, done: 0, total: 0 }; H.rerender("armv"); setWeights();
      try {
        let w;
        try { w = await readWorn(); } catch (e) { throw new Error(`Couldn't read what you're wearing: ${e.message || e}`); }
        const cur = score(w.worn).v, all = [];
        // skip items that couldn't beat what you wear even with their best armor (Torn's base armor + 8, to be safe)
        const opts = await gather(budget, UP, it => { if (!it.base) return true; const rest = w.worn.filter(x => x.slot !== it.slot);
          return score(rest.concat([{ a: bestArm(it), cv: coverOf(it) }])).v > cur + 1e-6; }, upMore(w.worn, cur));
        SLOTS.forEach(([sl]) => { const rest = w.worn.filter(x => x.slot !== sl);
          opts[sl].forEach(o => { const now = score(rest.concat([o])).v; if (now > cur + 1e-6) all.push({ x: o, gain: now - cur, now }); }); });
        // each step: the cheapest purchase that blocks more than every cheaper one
        const steps = []; all.sort((p, q) => p.x.cost - q.x.cost || q.gain - p.gain).forEach(r => { if (!steps.length || r.gain > steps[steps.length - 1].gain + 1e-6) steps.push(r); });
        Object.assign(UP, { worn: w.worn, skipped: w.skipped, cur, steps, top: steps[steps.length - 1] || null,
          value: steps.reduce((m, r) => !m || r.gain / r.x.cost > m.gain / m.x.cost ? r : m, null), ts: Date.now() });
      } catch (e) { UP.err = e.message || "Couldn't read the listings."; }
      UP.busy = false; H.rerender("armv");
    }
    // What you wear, for "Upgrades for you" on the Listings tab: the Upgrade tab's reading if fresh, else one call, kept 10 minutes.
    let WORN = null, wornBusy = false;
    async function loadWorn() {
      if (UP && UP.worn && UP.ts && Date.now() - UP.ts < 10 * 60e3) { WORN = { ts: UP.ts, worn: UP.worn }; return; }
      try { const w = await readWorn(); WORN = { ts: Date.now(), worn: w.worn }; }
      catch (e) { WORN = { ts: Date.now(), worn: [], err: `Couldn't read what you're wearing: ${e.message || e}` }; }
    }
    // The listings of this armor that would block more damage than the piece you wear in its slot: each one cheaper than any
    // that blocks as much (like the Upgrade tab's steps). Same damage model as Best set and Upgrade.
    function upgHTML(c) {
      const head = "<b>Upgrades for you</b>";
      if ((!WORN || Date.now() - WORN.ts > 10 * 60e3) && !wornBusy) { wornBusy = true; loadWorn().then(() => { wornBusy = false; H.rerender("armv"); }); }
      if (!WORN) return `<div class="card">${head}<p class="msg">Reading what you wear…</p></div>`;
      if (WORN.err) return `<div class="card">${head}<p class="msg err">${H.esc(WORN.err)}</p></div>`;
      const it = ARMC && ARMC.find(x => x.id === c.id); if (!it) return "";
      const cur = score(WORN.worn).v, rest = WORN.worn.filter(x => x.slot !== it.slot), mine = WORN.worn.find(x => x.slot === it.slot), cv = coverOf(it);
      const all = c.L.filter(l => l.a > 0 && l.p > 0).map(l => ({ l, gain: score(rest.concat([{ a: l.a, cv }])).v - cur })).filter(r => r.gain > 0.05);
      const vs = mine ? `your ${H.esc(mine.it.name)} (${mine.a.toFixed(2)})` : "what you wear (nothing in this slot)";
      if (!all.length) return `<div class="card">${head}<p class="msg">None of these listings blocks more than ${vs}.</p></div>`;
      const steps = []; all.sort((x, y) => x.l.p - y.l.p || y.gain - x.gain).forEach(r => { if (!steps.length || r.gain > steps[steps.length - 1].gain + 1e-6) steps.push(r); });
      const val = steps.reduce((m, r) => !m || r.gain / r.l.p > m.gain / m.l.p ? r : m, null), top = steps[steps.length - 1];
      // At most 8 rows: always the cheapest, the best value and the biggest, the rest spread evenly between (Dec 18: the 8
      // cheapest steps hid the best value and the biggest upgrade).
      let rows = steps;
      if (steps.length > 8) {
        rows = [...new Set([steps[0], val, top])];
        for (let k = 1; k < 7 && rows.length < 8; k++) { const r = steps[Math.round(k * (steps.length - 1) / 7)]; if (!rows.includes(r)) rows.push(r); }
        for (const r of steps) { if (rows.length >= 8) break; if (!rows.includes(r)) rows.push(r); }
        rows.sort((x, y) => x.l.p - y.l.p);
      }
      return `<div class="card">${head}<p class="msg">${all.length} of ${c.L.length} beat ${vs}. You block ${cur.toFixed(1)}% of damage now.${steps.length > 8 ? ` ${rows.length} of ${steps.length} steps up shown.` : ""}</p>
        <div style="overflow-x:auto"><table><thead><tr><th>Armor</th><th>Price</th><th>Blocks</th><th>$ per +1%</th></tr></thead><tbody>${rows.map(r =>
          `<tr${r === val ? ' class="hi"' : ""}><td>${r.l.a.toFixed(2)}</td><td>${px2(r.l.p)}</td><td>${it.est ? "~" : ""}+${r.gain.toFixed(1)}%</td><td>${H.money(r.l.p / r.gain)}</td></tr>`).join("")}</tbody></table></div></div>`;
    }
    const mktUrl = it => `https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=${it.id}&itemName=${encodeURIComponent(it.name)}&itemType=Defensive`;
    function upHTML() {
      const b = Number(st.upbud) || 10e6;
      const top = `<div class="card"><div class="fg"><label for="armv-up">Spend up to</label><input id="armv-up" type="text" inputmode="decimal" data-f="upbud" value="${H.money(b)}"></div>
        <div class="acts" style="margin-top:8px"><button type="button" class="pri" data-a="findup"${UP && UP.busy ? " disabled" : ""}>${UP && UP.busy ? progress(UP) : "Find the best upgrade"}</button></div></div>`;
      if (!UP) return top + `<div class="card"><p class="msg">Reads the armor you're wearing and finds the one purchase that blocks the most extra damage, from the Item Market's listings now.</p></div>`;
      if (UP.busy) return top;
      if (UP.err) return top + `<div class="card"><p class="msg err">${H.esc(UP.err)}</p></div>`;
      const bySlot = Object.fromEntries(UP.worn.map(x => [x.slot, x]));
      const wearing = `<div class="card"><b>You wear: blocks ${UP.cur.toFixed(1)}% of damage</b><div style="overflow-x:auto"><table><thead><tr><th>Slot</th><th>Item</th><th>Armor</th><th>Damage</th></tr></thead><tbody>${SLOTS.map(([sl, lab]) => { const x = bySlot[sl];
        return x ? `<tr><td>${lab}</td><td>${H.esc(x.it.name)}</td><td>${x.a.toFixed(2)}</td><td>${x.it.est ? "~" : ""}${score([x]).cov.toFixed(1)}%</td></tr>` : `<tr><td>${lab}</td><td class="msg" colspan="3">nothing</td></tr>`; }).join("")}</tbody></table></div>
        ${UP.skipped.length ? `<p class="msg">No armor number from Torn for: ${H.esc(UP.skipped.join(", "))}.</p>` : ""}</div>`;
      const ago = Math.max(0, Math.round((Date.now() - UP.ts) / 60e3)), info = `${H.money(UP.budget)} · ${UP.items || UP.total} armor item${UP.total === 1 ? "" : "s"}, ${UP.n} listing${UP.n === 1 ? "" : "s"} · ${ago < 1 ? "just now" : ago + " min ago"}`;
      const T = UP.top;
      if (!T) return top + warn(UP) + `<div class="card"><p class="msg">Nothing within ${H.money(UP.budget)} blocks more than what you wear. ${info}</p></div>` + wearing;
      const V = UP.value, slotName = sl => (SLOTS.find(x => x[0] === sl) || [, sl])[1];
      const hero = `<div class="hero"><div class="big">+${T.gain.toFixed(1)}%</div><div class="sub"><b>${H.esc(T.x.it.name)}</b> ${T.x.a.toFixed(2)} for <b>${px2(T.x.cost)}</b>: blocks <b>${T.now.toFixed(1)}%</b> of damage, up from ${UP.cur.toFixed(1)}%${V && V !== T ? `<br>Best value: <b>${H.esc(V.x.it.name)}</b> ${V.x.a.toFixed(2)} for <b>${px2(V.x.cost)}</b>, +${V.gain.toFixed(1)}%` : ""}<br>${info}</div></div>`;
      const rows = UP.steps.slice().reverse().map(r => `<tr${r === V ? ' class="hi"' : ""}><td>${slotName(r.x.slot)}</td><td>${H.esc(r.x.it.name)}</td><td>${r.x.a.toFixed(2)}</td><td>${px2(r.x.cost)}</td><td>${r.x.it.est ? "~" : ""}+${r.gain.toFixed(1)}%</td><td><a class="go" href="${mktUrl(r.x.it)}">Go</a></td></tr>`).join("");
      return top + warn(UP) + hero + `<div class="card"><b>Each step up</b><div style="overflow-x:auto"><table><thead><tr><th>Slot</th><th>Item</th><th>Armor</th><th>Price</th><th>Blocks</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>${UP.steps.some(r => r.x.it.est) ? `<p class="msg">~ = typical coverage for that slot (Torn's item details had none).</p>` : ""}</div>` + wearing;
    }
    function setHTML() {
      const b = Number(st.budget) || 10e6;
      const top = `<div class="card"><div class="fg"><label for="armv-bud">Budget for the whole set</label><input id="armv-bud" type="text" inputmode="decimal" data-f="budget" value="${H.money(b)}"></div>
        <div class="acts" style="margin-top:8px"><button type="button" class="pri" data-a="findset"${SET && SET.busy ? " disabled" : ""}>${SET && SET.busy ? progress(SET) : "Find the best set"}</button></div></div>`;
      if (!SET) return top + `<div class="card"><p class="msg">Picks the helmet, body, pants, gloves and boots that protect you most for your budget, from the Item Market's listings now.</p></div>`;
      if (SET.busy) return top;
      if (SET.err) return top + `<div class="card"><p class="msg err">${H.esc(SET.err)}</p></div>`;
      if (!SET.best || !SET.best.picks.length) return top + warn(SET) + `<div class="card"><p class="msg">No armor listed within ${H.money(SET.budget)}.</p></div>`;
      const C = SET.cheap, cheapOn = C && st.setv === "cheap", B = cheapOn ? C : SET.best, pct = C ? Math.floor(C.val * 100 / SET.best.val) : 0;
      const pick = C ? `<div class="card">${H.seg("setv", cheapOn ? "cheap" : "best", [["best", `Best · ${H.money(SET.best.cost)}`], ["cheap", `${pct}% · ${H.money(C.cost)}`]])}</div>` : "";
      const avg = B.cov ? B.val * 100 / B.cov : 0;
      const bySlot = Object.fromEntries(B.picks.map(x => [x.slot, x]));
      const url = mktUrl;
      const rows = SLOTS.map(([sl, lab]) => { const x = bySlot[sl];
        return x ? `<tr><td>${lab}</td><td>${H.esc(x.it.name)}</td><td>${x.a.toFixed(2)}</td><td>${px2(x.cost)}</td><td>${x.it.est ? "~" : ""}${score([x]).cov.toFixed(1)}%</td><td><a class="go" href="${url(x.it)}">Go</a></td></tr>`
          : `<tr><td>${lab}</td><td class="msg" colspan="5">nothing (spend it elsewhere)</td></tr>`; }).join("");
      const ago = Math.max(0, Math.round((Date.now() - SET.ts) / 60e3));
      return top + warn(SET) + pick + `<div class="hero"><div class="big">${px2(B.cost)}</div><div class="sub">blocks <b>${B.val.toFixed(1)}%</b> of damage: covers ${Math.min(100, Math.round(B.cov))}%, average armor ${avg.toFixed(1)}${cheapOn ? `<br><b>${pct}%</b> of the best set's protection for <b>${H.money(SET.best.cost - C.cost)}</b> less` : ""}<br>budget ${H.money(SET.budget)} · ${SET.items || SET.total} armor item${SET.total === 1 ? "" : "s"}, ${SET.n} listing${SET.n === 1 ? "" : "s"} · ${ago < 1 ? "just now" : ago + " min ago"}</div></div>
        <div class="card"><b>${cheapOn ? "Cheaper set" : "Best set"}</b><div style="overflow-x:auto"><table><thead><tr><th>Slot</th><th>Item</th><th>Armor</th><th>Price</th><th>Damage</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        ${B.picks.some(x => x.it.est) ? `<p class="msg">~ = typical coverage for that slot (Torn's item details had none).</p>` : ""}</div>${cheapOn ? "" : moreHTML(SET)}`;
    }
    function moreHTML(S) {
      const N = S.next || [];
      if (!N.length) return `<div class="card"><b>More money buys</b><p class="msg">Nothing better listed among armor worth up to ${H.money(S.budget * 1.5)}.</p></div>`;
      const slotName = sl => (SLOTS.find(x => x[0] === sl) || [, sl])[1];
      return `<div class="card"><b>More money buys</b><div style="overflow-x:auto"><table><thead><tr><th>Slot</th><th>Item</th><th>Armor</th><th>Price</th><th>Blocks</th><th>Needs</th></tr></thead><tbody>${N.map(r =>
        `<tr><td>${slotName(r.x.slot)}</td><td>${H.esc(r.x.it.name)}</td><td>${r.x.a.toFixed(2)}</td><td>${px2(r.x.cost)}</td><td>+${r.gain.toFixed(1)}%</td><td>+${H.money(r.need)}</td></tr>`).join("")}</tbody></table></div></div>`;
    }

    // ---------- Hits: where hits land in your fights, from Torn's attack logs ----------
    let HITS = null; // { busy, done, total, wait, err }
    const PARTRE = /\bin (?:the |his |her |their |its )?(?:left |right )?(head|throat|heart|chest|stomach|groin|arm|hand|leg|foot)\b/i;
    const PARTMAP = { arm: "arms", hand: "hands", leg: "legs", foot: "feet" };
    async function countHits(max) {
      if (HITS && HITS.busy) return;
      HITS = { busy: true, done: 0, total: 0 }; H.rerender("armv");
      const tick = setInterval(() => { if (HITS.wait) H.rerender("armv"); }, 1000);
      try {
        const S = hitsState();
        if (!S.me) { const u = await H.api("user/?selections=basic"); S.me = Number(u.player_id) || 0; }
        const list = async q => { const d = await H.api(`v2/user/attacks?limit=100&${q}`); const A = d && d.attacks; return (Array.isArray(A) ? A : Object.values(A || {})).filter(x => x && x.code && x.started); };
        // fights newer than any counted first, then older ones
        let todo = S.newest ? (await list(`sort=ASC&from=${S.newest + 1}`)).map(x => [x, 1]) : [];
        if (todo.length < max && !S.end) { const old = await list(`sort=DESC${S.oldest ? `&to=${S.oldest - 1}` : ""}`); if (!old.length) S.end = true; todo = todo.concat(old.map(x => [x, 0])); }
        todo = todo.slice(0, max); HITS.total = todo.length; H.LS.set(HITS_KEY, S); H.rerender("armv");
        for (const [x, isNew] of todo) {
          const w = H.apiWait("normal"); HITS.wait = w > 1500 ? Date.now() + w : 0; if (HITS.wait) H.rerender("armv");
          let d = null;
          try { d = await H.api(`v2/torn/attacklog?log=${encodeURIComponent(x.code)}&striptags=true`); } catch (e) { if (e.code === -1 || e.code === 2 || e.code === 16) throw e; }
          HITS.wait = 0;
          const log = d && d.attacklog && Array.isArray(d.attacklog.log) ? d.attacklog.log : [];
          const role = x.defender && Number(x.defender.id) === S.me ? "def" : "att";
          log.forEach(e => { const act = String(e.action || "").toLowerCase(), onMe = e.defender && Number(e.defender.id) === S.me;
            if (act === "missed" && onMe) { S.m[role]++; return; }
            if (act !== "hit" && act !== "critical hit") return;
            const m = PARTRE.exec(String(e.text || "")); if (!m) { if (/\bring\b/i.test(String(e.text || ""))) return; /* rings = Test Dummy targets */ S.odd++; S.oddEx = (S.oddEx || []).concat([String(e.text || "").slice(0, 140)]).slice(-2); return; }
            const part = PARTMAP[m[1].toLowerCase()] || m[1].toLowerCase(), side = onMe ? role : "oth";
            S.c[side][part] = (S.c[side][part] || 0) + 1; });
          const t = Number(x.started);
          if (isNew || !S.newest) S.newest = Math.max(S.newest, t);
          if (!isNew || !S.oldest) S.oldest = S.oldest ? Math.min(S.oldest, t) : t;
          S.fights++; HITS.done++; H.LS.set(HITS_KEY, S); H.rerender("armv");
        }
      } catch (e) { HITS.err = e.message || "Couldn't read your fights."; }
      clearInterval(tick); HITS.busy = false; HITS.wait = 0; setWeights(); H.rerender("armv");
    }
    function hitsHTML() {
      const S = hitsState(), h = SPREAD || hitShare(), names = PARTS.map(x => x[0]), busy = HITS && HITS.busy;
      const top = `<div class="card"><div class="acts"><button type="button" class="pri" data-a="counthits"${busy ? " disabled" : ""}>${busy ? `Reading fights ${HITS.done}/${HITS.total || "…"}${HITS.wait > Date.now() ? ` · waiting ${Math.ceil((HITS.wait - Date.now()) / 1000)}s for Torn's call limit` : ""}` : S.fights ? "Count 100 more fights" : "Count my last 100 fights"}</button></div>
        ${HITS && HITS.err ? `<p class="msg err">${H.esc(HITS.err)}</p>` : ""}${S.end && !busy ? `<p class="msg">All your fights are counted; tap again later for new ones.</p>` : ""}</div>`;
      if (!S.fights && !busy) return top + `<div class="card"><p class="msg">Counts where hits land in your attacks and defends, from Torn's attack logs. Best set and Upgrade use your counts once 200 hits are in.</p></div>`;
      const all = {}; names.forEach(n => { all[n] = (S.c.att[n] || 0) + (S.c.def[n] || 0) + (S.c.oth[n] || 0); });
      const nAll = hitSum(all, names), nA = hitSum(S.c.att, names), nD = hitSum(S.c.def, names);
      const pc = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "—";
      const crit = (o, t) => pc(hitSum(o, CRITP), t), rate = (n, miss) => pc(n, n + miss);
      const rows = PARTS.map(([n]) => `<tr><td>${n[0].toUpperCase() + n.slice(1)}${CRITP.includes(n) ? " ✦" : ""}</td><td>${pc(all[n] || 0, nAll)}</td><td>${pc(S.c.att[n] || 0, nA)}</td><td>${pc(S.c.def[n] || 0, nD)}</td><td>${h.P[n].toFixed(1)}%</td></tr>`).join("");
      const sums = `<tr><td><b>Hits</b></td><td>${nAll.toLocaleString()}</td><td>${nA.toLocaleString()}</td><td>${nD.toLocaleString()}</td><td></td></tr>
        <tr><td><b>Crits</b></td><td>${crit(all, nAll)}</td><td>${crit(S.c.att, nA)}</td><td>${crit(S.c.def, nD)}</td><td>${(100 * h.rc).toFixed(1)}%</td></tr>
        <tr><td><b>Land</b></td><td></td><td>${rate(nA, S.m.att)}</td><td>${rate(nD, S.m.def)}</td><td></td></tr>`;
      return top + `<div class="hero"><div class="big">${nAll.toLocaleString()} hits</div><div class="sub">from ${S.fights.toLocaleString()} fights · on you: ${nA.toLocaleString()} while attacking, ${nD.toLocaleString()} while defending<br>Best set and Upgrade use ${h.src === "yours" ? `<b>your counts</b>, with ${h.critSrc === "defends" ? "the crit rate from your defends" : "12% crits until 100 hits on you while defending"}` : `<b>12% crits</b>, the rest by body area (your counts from 200 hits)`}</div></div>
        <div class="card"><b>Where hits land</b><div style="overflow-x:auto"><table><thead><tr><th>Part</th><th>All</th><th>Attacking</th><th>Defending</th><th>Used</th></tr></thead><tbody>${rows}${sums}</tbody></table></div>
        <p class="msg">Attacking / Defending = hits on you in fights you started / were attacked in. Land = their swings that hit you. ✦ critical hit (3.5× damage).</p>${S.odd && (S.oddEx || []).some(t => !/\bring\b/i.test(t)) ? `<p class="msg err">${S.odd} hit${S.odd === 1 ? "" : "s"} had no body part in Torn's text, e.g. “${H.esc((S.oddEx || [])[0] || "")}”</p>` : ""}</div>`;
    }

    // ---------- #152 Bonus: listings with a chosen bonus, cheapest per bonus % ----------
    const WBON = ["Achilles", "Assassinate", "Backstab", "Berserk", "Bleed", "Blindfire", "Blindside", "Bloodlust", "Burn", "Comeback", "Conserve", "Cripple", "Crusher", "Cupid",
      "Deadeye", "Deadly", "Demoralize", "Disarm", "Double-edged", "Double Tap", "Emasculate", "Empower", "Eviscerate", "Execute", "Expose", "Finale", "Focus", "Freeze", "Frenzy", "Fury",
      "Grace", "Hazardous", "Home run", "Irradiate", "Lacerate", "Motivation", "Paralyze", "Parry", "Penetrate", "Plunder", "Poison", "Powerful", "Proficience", "Puncture", "Quicken",
      "Rage", "Revitalize", "Roshambo", "Shock", "Sleep", "Slow", "Smash", "Smurf", "Specialist", "Spray", "Storage", "Stricken", "Stun", "Suppress", "Sure Shot", "Throttle", "Toxin",
      "Warlord", "Weaken", "Wind-up", "Wither"];
    const BTYPES = [["Primary", "Primary"], ["Secondary", "Secondary"], ["Melee", "Melee"], ["Defensive", "Armor"]];
    // #160 Torn's own bonus list (torn → itembonuses, Dec 15 2026): each bonus, weapon or armor, and the items it appears on.
    // Its reply format wasn't published yet, so the reader accepts the likely shapes; if nothing can be read, the built-in
    // weapon list and "any bonus" armor are used as before. Kept 12 hours.
    let IBON = H.LS.get("tah_ibon", null), ibBusy = false; // { ts, L: [{ n, k: "weapon"|"armor"|"", ids }] } or { ts, err }
    const normB = s => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
    function parseIB(d) {
      const out = new Map(), kindTx = s => /armou?r|defens/i.test(s) ? "armor" : /weapon|primary|secondary|melee/i.test(s) ? "weapon" : "";
      const idsOf = v => { const A = Array.isArray(v) ? v : v && typeof v === "object" ? (Object.keys(v).every(k => /^\d+$/.test(k)) ? Object.keys(v) : Object.values(v)) : v != null ? [v] : [];
        return A.map(x => x && typeof x === "object" ? Number(x.id || x.item_id || x.ID) : Number(x)).filter(n => n > 0); };
      const add = (name, kind, ids) => { const k = normB(name); if (!k) return; const o = out.get(k) || { n: String(name), k: "", ids: [] }; o.k = o.k || kind; ids.forEach(i => { if (!o.ids.includes(i)) o.ids.push(i); }); out.set(k, o); };
      const walk = (node, kind, key, depth) => {
        if (!node || typeof node !== "object" || depth > 6) return;
        if (Array.isArray(node)) { node.forEach(x => walk(x, kind, "", depth + 1)); return; }
        const nm = typeof node.name === "string" ? node.name : typeof node.title === "string" ? node.title : "";
        const its = node.items || node.item_ids || node.itemIds || node.appears_on, k2 = kindTx(String(node.type || node.category || node.kind || "")) || kind;
        // an item with its bonuses: { id, name, bonuses: [...] }
        if (Array.isArray(node.bonuses) && Number(node.id) > 0) { node.bonuses.forEach(b => add(typeof b === "string" ? b : b && (b.name || b.title), k2, [Number(node.id)])); return; }
        if (nm && (its || node.description != null || node.id != null)) { add(nm, k2, idsOf(its)); return; }
        if (!nm && key && its && !/^\d+$/.test(key)) { add(key, k2, idsOf(its)); return; } // { "Expose": { items: [...] } }
        Object.entries(node).forEach(([k, v]) => { if (k[0] !== "_") walk(v, kindTx(k) || k2, k, depth + 1); });
      };
      walk(d && (d.itembonuses || d.item_bonuses || d.bonuses || d), "", "", 0);
      return [...out.values()];
    }
    async function ibonList() {
      if (IBON && (IBON.L ? Date.now() - IBON.ts < 12 * 36e5 : Date.now() - IBON.ts < 30 * 60e3)) return IBON;
      try {
        const d = await H.api("v2/torn/itembonuses", "normal"), L = parseIB(d);
        IBON = L.length ? { ts: Date.now(), L } : { ts: Date.now(), err: "no bonuses found in Torn's reply (" + Object.keys(d || {}).slice(0, 4).join(", ") + ")" };
      } catch (e) { IBON = { ts: Date.now(), err: e.message || "couldn't read it" }; }
      H.LS.set("tah_ibon", IBON); return IBON;
    }
    // The bonuses to offer for a type: Torn's list (those appearing on items of that type), else the built-in weapon list.
    function bonusOpts(type) {
      const arm = type === "Defensive";
      if (IBON && IBON.L && items) {
        const L = IBON.L.filter(b => b.ids.length ? b.ids.some(id => items[id] && sameType(items[id][1], type)) : b.k === (arm ? "armor" : "weapon")).map(b => b.n);
        if (L.length) return [...new Set(L)].sort((a, b) => a.localeCompare(b));
      }
      return arm ? [] : WBON;
    }
    const bonusInfo = name => IBON && IBON.L ? IBON.L.find(b => normB(b.n) === normB(name)) || null : null;
    let BON = null; // { busy, done, total, retry, wait, failed, rows, ts, type, bonus, max }
    const bonCache = {}; // "id|bonus": { ts, L }
    let noParam = false; // Torn refused a ?bonus= filter: read whole and filter here
    async function findBonus() {
      if (BON && BON.busy) return;
      const type = BTYPES.some(t => t[0] === st.btype) ? st.btype : "Primary", arm = type === "Defensive", max = Number(st.bmax) || 0;
      BON = { busy: true, done: 0, total: 0, type, bonus: "", max, failed: [] }; H.rerender("armv");
      const tick = setInterval(() => { if (BON.wait) H.rerender("armv"); }, 1000);
      try {
        const map = await itemsMap();
        await ibonList();
        const opts = bonusOpts(type), want = arm ? st.abonus : st.bonus;
        const bonus = arm ? (opts.includes(want) ? want : "") : opts.includes(want) ? want : opts.includes("Expose") ? "Expose" : opts[0] || "";
        BON.bonus = bonus;
        // The items that can carry this bonus (Torn's list). Without it: every weapon of the type; armor only pieces worth $5m+
        // (bonus armor comes from caches and costs millions).
        const info = bonus ? bonusInfo(bonus) : null, carry = info && info.ids.filter(id => map[id] && sameType(map[id][1], type));
        const ids = carry && carry.length ? carry : Object.entries(map).filter(([, v]) => sameType(v[1], type) && Number(v[2]) > 0 && (!arm || Number(v[2]) >= 5e6)).map(([id]) => Number(id));
        BON.total = ids.length; BON.src = carry && carry.length ? "torn" : "all"; H.rerender("armv");
        const rows = [], later = [];
        const read = async id => {
          const k = id + "|" + bonus, c = bonCache[k]; if (c && Date.now() - c.ts < 10 * 60e3) return c.L;
          const w = H.apiWait("normal"); BON.wait = w > 1500 ? Date.now() + w : 0; if (BON.wait) H.rerender("armv");
          try {
            // Torn filters weapons by bonus itself; armor listings are read whole and filtered here
            const q = bonus && !arm && !noParam ? "?bonus=" + encodeURIComponent(bonus) : "";
            let d;
            try { d = await H.api(`v2/market/${id}/itemmarket${q}`, "normal"); }
            catch (e) { if (!q || !(e.code > 0) || [2, 5, 8, 9, 10, 13, 14, 16, 17, 18].includes(e.code)) throw e; noParam = true; d = await H.api(`v2/market/${id}/itemmarket`, "normal"); }
            const m = d && d.itemmarket;
            const L = (m && Array.isArray(m.listings) ? m.listings : []).map(x => { const det = x.item_details || {}, s0 = det.stats || {};
              return { p: Number(x.price) || 0, d: Number(s0.damage) || 0, c: Number(s0.accuracy) || 0, a: Number(s0.armor) || 0, bs: (det.bonuses || []).map(b => ({ t: String(b.title || b.name || ""), v: Number(b.value) || 0 })) }; })
              .filter(l => l.p > 0 && l.bs.length);
            bonCache[k] = { ts: Date.now(), L }; return L;
          } catch (e) { return null; } finally { BON.wait = 0; }
        };
        const add = (id, L) => L.forEach(l => { const b = bonus ? l.bs.find(x => normB(x.t) === normB(bonus)) : l.bs[0];
          if (b && b.v > 0 && (!max || l.p <= max)) rows.push({ id, name: map[id][0], l, b, per: l.p / b.v }); });
        for (const id of ids) { const L = await read(id); if (L) add(id, L); else later.push(id); BON.done++; H.rerender("armv"); }
        BON.retry = later.length;
        for (const id of later) { const L = await read(id); if (L) add(id, L); else BON.failed.push(map[id][0]); BON.retry--; H.rerender("armv"); }
        BON.rows = rows.sort((x, y) => x.per - y.per); BON.ts = Date.now();
      } catch (e) { BON.err = e.message || "Couldn't read the listings."; }
      clearInterval(tick); BON.busy = false; BON.wait = 0; BON.retry = 0; H.rerender("armv");
    }
    function bonusHTML() {
      const type = BTYPES.some(t => t[0] === st.btype) ? st.btype : "Primary", busy = BON && BON.busy, arm = type === "Defensive";
      if (!IBON && !ibBusy) { ibBusy = true; ibonList().then(() => { ibBusy = false; H.rerender("armv"); }, () => { ibBusy = false; }); }
      const opts = bonusOpts(type), cur = arm ? (opts.includes(st.abonus) ? st.abonus : "") : opts.includes(st.bonus) ? st.bonus : opts.includes("Expose") ? "Expose" : opts[0];
      const sel = arm ? (opts.length ? `<div class="fg"><label for="armv-abon">Bonus</label><select id="armv-abon" data-f="abonus"><option value=""${cur ? "" : " selected"}>Any bonus</option>${opts.map(b => `<option${b === cur ? " selected" : ""}>${H.esc(b)}</option>`).join("")}</select></div>` : `<p class="msg">Armor: any bonus.</p>`)
        : `<div class="fg"><label for="armv-bon">Bonus</label><select id="armv-bon" data-f="bonus">${opts.map(b => `<option${b === cur ? " selected" : ""}>${H.esc(b)}</option>`).join("")}</select></div>`;
      const top = `<div class="card">${H.seg("btype", type, BTYPES)}
        ${sel}${IBON && IBON.err ? `<p class="msg">Torn's bonus list: ${H.esc(IBON.err)}. Using the built-in list.</p>` : ""}
        <div class="fg"><label for="armv-bmax">Price up to</label><input id="armv-bmax" type="text" inputmode="decimal" data-f="bmax" value="${st.bmax ? H.money(st.bmax) : ""}" placeholder="any"></div>
        <div class="acts" style="margin-top:8px"><button type="button" class="pri" data-a="findbonus"${busy ? " disabled" : ""}>${busy ? progress(BON) : "Find listings"}</button></div></div>`;
      if (!BON) return top + `<div class="card"><p class="msg">Lists the Item Market's weapons (or armor) with a bonus, cheapest per bonus % first.</p></div>`;
      if (busy) return top;
      if (BON.err) return top + `<div class="card"><p class="msg err">${H.esc(BON.err)}</p></div>`;
      const R = BON.rows || [], what = BON.bonus || "bonus", barm = BON.type === "Defensive";
      const ago = Math.max(0, Math.round((Date.now() - BON.ts) / 60e3)), info = `${BON.total} item${BON.total === 1 ? (BON.src === "torn" ? " carries it" : "") : BON.src === "torn" ? "s carry it" : "s"} · ${R.length} listing${R.length === 1 ? "" : "s"} · ${ago < 1 ? "just now" : ago + " min ago"}`;
      if (!R.length) return top + warn(BON) + `<div class="card"><p class="msg">No ${H.esc(what)} listings${BON.max ? ` up to ${H.money(BON.max)}` : ""} right now. ${info}</p></div>`;
      const b0 = R[0];
      const hero = `<div class="hero"><div class="big">${H.money(b0.per)}<span style="font-size:14px">/%</span></div><div class="sub"><b>${H.esc(b0.name)}</b> ${H.esc(b0.b.t)} ${b0.b.v}% for <b>${px2(b0.l.p)}</b><br>${info}</div></div>`;
      const rows = R.slice(0, 30).map((r, i) => { const other = r.l.bs.filter(x => x !== r.b).map(x => `${x.t} ${x.v}%`).join(", ");
        return `<tr${i ? "" : ' class="hi"'}><td>${H.esc(r.name)}</td><td>${H.esc(r.b.t)} ${r.b.v}%${other ? `<br><span class="msg">${H.esc(other)}</span>` : ""}</td><td>${barm ? r.l.a.toFixed(2) : `${fx(r.l.d)} / ${fx(r.l.c)}`}</td><td>${px2(r.l.p)}</td><td>${H.money(r.per)}</td><td><a class="go" href="https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=${r.id}&itemName=${encodeURIComponent(r.name)}">Go</a></td></tr>`; }).join("");
      return top + warn(BON) + hero + `<div class="card"><b>Cheapest per ${H.esc(what)} %</b><div style="overflow-x:auto"><table><thead><tr><th>Item</th><th>Bonus</th><th>${barm ? "Armor" : "Dmg / acc"}</th><th>Price</th><th>$/%</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }

    // ---------- Panel ----------
    function render() {
      const v = ["set", "up", "hits", "bonus"].includes(st.view) ? st.view : "list";
      const view = `<div class="card">${H.seg("view", v, [["list", "Listings"], ["set", "Best set"], ["up", "Upgrade"], ["bonus", "Bonus"], ["hits", "Hits"]])}</div>`;
      if (v === "bonus") return view + bonusHTML();
      if (v === "set") return view + setHTML();
      if (v === "up") return view + upHTML();
      if (v === "hits") return view + hitsHTML();
      return view + listHTML();
    }
    function listHTML() {
      const c = cache[pid] || null, k = pid ? kindOf(pid) : "";
      const group = (kd, label) => { const o = items ? Object.entries(items).filter(([, v]) => kindT(v[1]) === kd).sort((x, y) => x[1][0].localeCompare(y[1][0])) : [];
        return o.length ? `<optgroup label="${label}">${o.map(([id, v]) => `<option value="${id}"${pid === +id ? " selected" : ""}>${H.esc(v[0])}</option>`).join("")}</optgroup>` : ""; };
      const sel = `<div class="card"><select data-f="item" aria-label="Armor or weapon"><option value="">Pick an armor or weapon…</option>${group("armor", "Armor")}${group("weapon", "Weapons")}</select>
        ${k === "weapon" ? `<div class="fg"><label>Weapons: $ per point of</label><span></span></div>${H.seg("wm", st.wm, Object.entries(WM))}` : ""}</div>`;
      if (!c) return sel + `<div class="card"><p class="msg">${busy.has(pid) ? "Reading listings…" : "Open an armor or weapon on the Item Market, or pick one here."}</p></div>`;
      const { best, lad, per, n } = calc(c);
      if (!n) return sel + `<div class="card"><p class="msg${c.err ? " err" : ""}">${busy.has(pid) ? "Reading listings…" : c.err ? H.esc(c.err) : "No listings with stats found."}</p></div>`;
      const ago = Math.max(0, Math.round((Date.now() - c.ts) / 1000)), arm = c.kind === "armor";
      const hero = `<div class="hero"><div class="big">${H.money(per(best))}<span style="font-size:14px">/pt</span></div><div class="sub"><b>${H.esc(c.name)}</b>: <b>${statTxt(c, best)}</b> ${arm ? "armor" : "dmg / acc"} for <b>${px2(best.p)}</b>${best.b ? `<br>${H.esc(best.b)}` : ""}${pid === hashId() && pageBest && pageBest.v - per(best) > 1e-6 ? `<br>Best shown on the page (your filters): <b>${statTxt(c, pageBest.l)}</b> for <b>${px2(pageBest.l.p)}</b> · ${H.money(pageBest.v)}/pt` : ""}<br>${n} listings · per point of ${what(c)} · ${busy.has(pid) ? "reading…" : ago < 60 ? ago + "s ago" : H.dur(ago) + " ago"}</div></div>`;
      const rows = lad.slice(0, 15).map((l, i, A) => {
        const dp = pts(c, l) - pts(c, best), ex = l !== best && dp > 1e-9 ? (l.p - best.p) / dp : null; // per extra point over the best $/pt
        return `<tr${l === best ? ' class="hi"' : ""}>${arm ? `<td>${l.a.toFixed(2)}</td>` : `<td>${fx(l.d)}</td><td>${fx(l.c)}</td>`}<td>${px2(l.p)}</td><td>${H.money(per(l))}</td><td>${ex == null ? "—" : H.money(ex)}</td>${c.bon ? `<td>${H.esc(l.b)}</td>` : ""}</tr>`;
      }).join("");
      const dl = [...deals(c).entries()].filter(([, v]) => v.ratio <= DEAL).sort((x, y) => x[1].ratio - y[1].ratio).slice(0, 8);
      const under = dl.length ? `<div class="card"><b>Underpriced</b><div style="overflow-x:auto"><table><thead><tr>${arm ? "<th>Armor</th>" : "<th>Dmg</th><th>Acc</th>"}<th>Price</th><th>Usual</th><th>Below</th>${c.bon ? "<th>Bonus</th>" : ""}</tr></thead><tbody>${dl.map(([l, v]) =>
        `<tr>${arm ? `<td>${l.a.toFixed(2)}</td>` : `<td>${fx(l.d)}</td><td>${fx(l.c)}</td>`}<td>${px2(l.p)}</td><td>${H.money(v.usual)}</td><td class="pos">−${Math.round((1 - v.ratio) * 100)}%</td>${c.bon ? `<td>${H.esc(l.b)}</td>` : ""}</tr>`).join("")}</tbody></table></div></div>` : "";
      return sel + hero + under + `<div class="card"><b>Cheapest at each ${arm ? "armor" : what(c)} level</b><div style="overflow-x:auto"><table><thead><tr>${arm ? "<th>Armor</th>" : "<th>Dmg</th><th>Acc</th>"}<th>Price</th><th>$/pt</th><th>Over best</th>${c.bon ? "<th>Bonus</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div></div>` + (arm ? upgHTML(c) : "");
    }
    function open() {
      pid = pid || (kindOf(hashId()) ? hashId() : 0);
      H.panel({ id: "armv", title: "Gear <b>Value</b>", render, guide: "armv", refresh: () => pid && check(pid, true),
        onAction(act, el) {
          if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); lastHtml = ""; H.rerender("armv"); tag(); show(); }
          if (act === "counthits") countHits(100);
          if (act === "findbonus") { const inp = document.getElementById("armv-bmax"); if (inp) st.bmax = parseMoney(inp.value); const sel = document.getElementById("armv-bon"); if (sel) st.bonus = sel.value; const asel = document.getElementById("armv-abon"); if (asel) st.abonus = asel.value; save(); findBonus(); }
          if (act === "findup") { const inp = document.getElementById("armv-up"); const b = parseMoney(inp && inp.value) || Number(st.upbud) || 10e6; st.upbud = b; save(); findUp(b); }
          if (act === "findset") { const inp = document.getElementById("armv-bud"); const b = parseMoney(inp && inp.value) || Number(st.budget) || 10e6; st.budget = b; save(); findSet(b); }
        },
        onChange(f, el) {
          if (f === "item" && el.value) { pid = Number(el.value); H.rerender("armv"); check(pid); }
          if (f === "budget") { const b = parseMoney(el.value); if (b > 0) { st.budget = b; save(); } }
          if (f === "upbud") { const b = parseMoney(el.value); if (b > 0) { st.upbud = b; save(); } }
          if (f === "bmax") { st.bmax = parseMoney(el.value); save(); }
          if (f === "bonus") { st.bonus = el.value; save(); }
          if (f === "abonus") { st.abonus = el.value; save(); }
        } });
      itemsMap().then(() => H.rerender("armv"), () => {});
    }

    return {
      id: "armv", name: "Gear value", icon: "🛡️", desc: "Price per armor, damage or accuracy point on the Item Market",
      init() {
        if (!onMarket()) return;
        const go = () => { clearTimeout(go.t); go.t = setTimeout(run, 400); };
        new MutationObserver(go).observe(document.body, { childList: true, subtree: true });
        window.addEventListener("hashchange", go);
        go();
      },
      open,
      status() { const c = cache[pid] || pageCur(); if (!c) return "Price per armor, damage or accuracy point on the Item Market"; const r = calc(c); return r.best ? `${c.name}: ${H.money(r.per(r.best))} per point of ${what(c)}` : c.name; },
    };
  })());

  // =====================================================================
  // Open or sell: is a pack, cache, box or wallet worth more opened than sold? Uses the odds Torn publishes
  // (Rules → Odds disclosure, Dec 2026) and Torn's market values. You open and sell on Torn yourself.
  // =====================================================================
  HUB.add((function () {
    const H = HUB;
    // A box is a list of parts:
    //   P(rows): exactly one row, weighted: [name, weight, amount]; U(names, amount): one of them, equal chance
    //   D(n, names): n items, each one of the names with equal chance
    //   E(rows): each row rolls on its own: [name, chance 0–1, average amount]
    //   F(rows): always: [name, amount];  R(names, n): one of the n least-circulated names
    //   X(text): contents that can't be sold, so not counted
    // m (optional) scales a part: the Christmas Cracker's prizes go to the winner, half the time.
    const P = (rows, m) => ({ k: "pick", rows, m: m || 1 });
    const U = (names, qty, m) => P(names.split("|").map(n => [n, 1, qty]), m);
    const W = groups => groups.flatMap(([w, s]) => s.split("|").map(n => [n, w, 1]));
    const D = (n, names) => ({ k: "draw", n, rows: names.split("|").map(x => [x, 1, 1]) });
    const E = rows => ({ k: "each", rows });
    const F = rows => ({ k: "fixed", rows });
    const R = (names, n) => ({ k: "rare", names: names.split("|"), n });
    const X = text => ({ k: "extra", text });
    const CACHE = (a, b, c, d) => [P(W([[8, a], [4, b], [2, c], [1, d]]))];
    const ALC = "Bottle of Kandy Kane|Bottle of Minty Mayhem|Bottle of Mistletoe Madness|Bottle of Pumpkin Brew|Bottle of Stinky Swamp Punch|Bottle of Wicked Witch";
    const NRG = "Can of Munster|Can of Red Cow|Can of Rockstar Rudolph|Can of Santa Shooters|Can of Taurine Elite|Can of X-MASS";
    const CANDY = "Bag of Candy Kisses|Bag of Chocolate Truffles|Bag of Sherbet|Bag of Tootsie Rolls";
    const COLL = "Pet Rock|Non-Anon Doll|Poker Doll|Yoda Figurine|Trojan Horse|Doll's Head|Rubber Ducky of Doom|Teppic Bear|RockerHead Doll|Mouser Doll|Elite Action Man|Toy Reactor|Royal Doll|Blue Dragon|China Tea Set|Mufasa Toy|Skanky Doll|Lego Hurin|Mystical Sphere|10 Ton Pacifier|Horse Toy|Uriel's Speakers|Strife Clown|Locked Teddy|Riddle's Bat|Soup Nazi Doll|Pouncer Doll|Spammer Doll|Cookie Jar|Vanity Mirror|Banana Phone|Dance Toy|Crystal Carousel|Ice Sculpture|Case of Whiskey|Purple Frog|Hooorang's Key|Patriot Whip|Statue Of Aeolus|Black Unicorn|WarPaint Kit|Official Ninja Kit|Leukaemia Teddy Bear|Chocobo Flute|Annoying Man|Barbie Doll|Cracked Crystal Ball|Rainbow Stud Earring|Hamster Toy|Crazy Cow|Legend's Urn|Dreamcatcher|Brutus Keychain|Pand0ra's Box|Mr Brownstone Doll|YouYou Yo Yo|Monkey Cuffs|Jester's Cap|Gibal's Dragonfly|Mardi Gras Beads|Devil Toy|Cookie Launcher|Cursed Moon Pendant|Sh0rty's Surfboard|Puzzle Piece|Hunny Pot|Seductive Stethoscope|Backstage Pass|Chemi's Magic Potion|Flea Collar|Dunkin's Donut|Amazon Doll|BBQ Smoker|Bag of Cheetos|Motorbike|Citrus Squeezer|Superman Shades|Kevlar Helmet|Dark Doll|Khinkeh P0rnStar Doll|Blow-Up Doll|Strawberry Milkshake|Breadfan Doll|Chaos Man|Karate Man|Burmese Flag|Bl0ndie's Dictionary|Hydroponic Grow Tent|Torn Bible|Friendly Bot Guide|Egotistical Bear|Brewery Key|Signed Jersey|Mafia Kit|Octopus Toy|Bear Skin Rug|Tractor Toy|Soapbox|Fidget Spinner|Majestic Moose|Lego Wonder Woman|CR7 Doll|Stretch Armstrong Doll|Beef Femur|Snake's Fang|Icey Igloo|Federal Jail Key";
    // Odds disclosure, Dec 2026. Cash = the middle of its range.
    const BOXES = [
      { id: 364, n: "Box of Grenades", parts: [U("Grenade|HEG", 100)] },
      { id: 365, n: "Box of Medical Supplies", parts: [P([["Empty Blood Bag", 1, 20], ["First Aid Kit", 1, 30], ["Morphine", 1, 20], ["Small First Aid Kit", 1, 50]])] },
      { id: 370, n: "Drug Pack", parts: [U("Vicodin|Xanax", 10)] },
      { id: 588, n: "Goodie Bag", parts: [D(30, CANDY + "|" + ALC + "|" + NRG + "|Jawbreaker")] },
      { id: 798, n: "Duke's Safe", note: "Needs the 3-part safe code.", parts: [U("Duke's Dog's Ashes|Duke's Gimp Mask|Duke's Herpes Medication|Duke's Poetry|Duke's Selfies|Duke's Will", 1)] },
      { id: 1298, n: "Tin of Treats", parts: [D(6, CANDY + "|Jawbreaker|Pixie Sticks")] },
      { id: 817, n: "Six-Pack of Alcohol", parts: [D(6, ALC)] },
      { id: 818, n: "Six-Pack of Energy Drink", parts: [D(6, NRG)] },
      { id: 815, n: "Keg of Beer", note: "About 79 glasses before it's found empty (1 in 80 uses).", parts: [F([["Glass of Beer", 79]])] },
      { id: 1035, n: "Anniversary Present", parts: [F([["Badge : 15th Anniversary", 1], ["Birthday Cupcake", 1], ["Party Hat '19", 1], ["Strippogram Voucher", 1]]),
        U("Dong : Effy|Dong : Greg|Dong : Holly|Dong : Jeremy|Dong : Thomas", 1),
        U("Baseball Cap|Bermudas|Blouse|Boob Tube|Bush Hat|Camisole|Capri Pants|Cardigan|Cork Hat|Crop Top|Fisherman Hat|Gym Shorts|Halterneck|Mackintosh|Pantyhose|Pencil Skirt|Peplum Top|Polo Shirt|Poncho|Puffer Vest|Raincoat|Shorts|Skirt|Travel Socks|Turtleneck|Yoga Pants", 1)] },
      { id: 1040, n: "Christmas Cracker", note: "You win half the time; the loser loses 5% happy.", parts: [U("Paper Crown : Blue|Paper Crown : Green|Paper Crown : Red|Paper Crown : Yellow", 1, 0.5),
        U("Afro Comb|Bag of Bon Bons|Bag of Chocolate Kisses|Butterfly Knife|Cannabis|Crazy Straw|Ecstasy|Gift Card|Gold Necklace|Gold Ring|Gold Watch|Ketamine|Knuckle Dusters|Lawyer's Business Card|Lollipop|Lottery Voucher|LSD|Morphine|Ninja Star|Opium|PCP|Pearl Necklace|Pepper Spray|Plastic Watch|Sapphire Ring|Shrooms|Silver Necklace|Slingshot|Speed|Stainless Steel Watch|Swiss Army Knife|Vicodin|Xanax", 1, 0.5)] },
      { id: 1078, n: "Old Wallet", parts: [E([["Cash", 1, 50], ["Driver's License", 0.6602, 1], ["Receipt", 0.3961, 1.174], ["Credit Card", 0.2641, 1.099], ["Family Photo", 0.066, 1], ["Medical Bill", 0.066, 1], ["Bank Statement", 0.0396, 1], ["Subway Pass", 0.0132, 1]])] },
      { id: 1079, n: "Cardholder", parts: [E([["Credit Card", 0.8196, 1.379], ["Driver's License", 0.7103, 1], ["Subway Pass", 0.0219, 1], ["Lawyer's Business Card", 0.0109, 1]])] },
      { id: 1080, n: "Billfold", parts: [E([["Cash", 1, 1600], ["Credit Card", 0.6897, 1.578], ["Driver's License", 0.5173, 1], ["Receipt", 0.3448, 1.174], ["Medical Bill", 0.1149, 1], ["Bank Statement", 0.069, 1], ["Business Class Ticket", 0.0011, 1], ["Feathery Hotel Coupon", 0.0011, 1]])] },
      { id: 1081, n: "Coin Purse", parts: [E([["Cash", 1, 14], ["Receipt", 0.7274, 1.578], ["Lipstick", 0.5595, 1], ["Credit Card", 0.2238, 1.099], ["Driver's License", 0.2238, 1], ["Lollipop", 0.056, 1], ["Lint", 0.000011, 1]])] },
      { id: 1082, n: "Zip Wallet", parts: [E([["Cash", 1, 225], ["Credit Card", 0.6173, 1.099], ["Driver's License", 0.5612, 1], ["Receipt", 0.4489, 1.174], ["Medical Bill", 0.0561, 1], ["Bank Statement", 0.0337, 1], ["Cannabis", 0.0337, 1], ["Ecstasy", 0.0337, 1], ["LSD", 0.0337, 1], ["Shrooms", 0.0337, 1], ["Subway Pass", 0.0112, 1]])] },
      { id: 1083, n: "Clutch", parts: [E([["Cash", 1, 850], ["Credit Card", 0.5844, 1.099], ["Driver's License", 0.5313, 1], ["Pepper Spray", 0.2125, 1], ["Receipt", 0.2125, 1.174], ["Cell Phone", 0.1594, 1], ["Lipstick", 0.1594, 1], ["Tampon", 0.1594, 1], ["Car Keys", 0.1063, 1], ["Cosmetics Case", 0.1063, 1], ["Medical Bill", 0.085, 1], ["Bank Statement", 0.0531, 1], ["Taser", 0.0531, 1], ["Butterfly Knife", 0.0106, 1]])] },
      { id: 1239, n: "Stash Box", parts: [F([["Cash", 50000]])] },
      { id: 1057, n: "Gentleman Cache", parts: CACHE("Bow Tie|Bowler Hat|Derby Shoes|Fitted Shirt|Neck Tie|Panama Hat|Suit Jacket|Suit Trousers|Waistcoat", "Braces|Sports Jacket", "Shoulder Sweater|Smoking Jacket", "Monocle|Pipe") },
      { id: 1112, n: "Elegant Cache", parts: CACHE("Cocktail Ring|Floral Dress|Fur Coat|Fur Hat|Fur Scarf|Platform Shoes|Shrug|Silver Flats|Square Sunglasses|Sun Hat", "Crystal Bracelet|Statement Necklace", "Ball Gown|Fascinator Hat", "Wedding Dress|Wedding Veil") },
      { id: 1113, n: "Naughty Cache", parts: CACHE("Assless Chaps|Booty Shorts|Chest Harness|Choker|Fishnet Stockings|Knee-high Boots|Lingerie|Maid Hat|Maid Uniform|Mini Skirt", "Blindfold|Opera Gloves", "Collar|Nipple Tassels", "Ball Gag|Mankini") },
      { id: 1114, n: "Elderly Cache", parts: CACHE("Chinos|Collared Shawl|Flip Flops|Golf Socks|Pleated Skirt|Pullover|Reading Glasses|Sandals", "Cover-ups|Head Scarf", "Bingo Visor|Nightgown", "Bathrobe|Slippers") },
      { id: 1115, n: "Denim Cache", parts: [U("Denim Cap|Denim Jacket|Denim Jeans|Denim Shirt|Denim Shoes|Denim Vest", 1)] },
      { id: 1116, n: "Wannabe Cache", parts: CACHE("Baseball Jacket|Basketball Shirt|Bucket Hat|Durag|Oversized Shirt|Puffer Jacket|Silver Hoodie|Snapback Hat|Tube Dress", "Saggy Pants|Shutter Shades", "Gold Sneakers|Parachute Pants", "Gold Chain|Onesie") },
      { id: 1117, n: "Cutesy Cache", parts: CACHE("Ballet Shoes|Bunny Ears|Cat Ears|Check Skirt|Dungarees|Hair Bow|Knee Socks|Puppy Ears|Tights", "Lolita Dress|Tutu", "Kitty Shoes|Polka Dot Dress", "Heart Sunglasses|Unicorn Horn") },
      { id: 1293, n: "Injury Cache", parts: CACHE("Head Bandage|Hospital Gown|Knee Brace|Medical Diaper|Medical Eye Patch|Neck Brace|Plaster Cast Arm|Plaster Cast Leg|Torso Bandage", "Band-Aids|Crutches|Halo Vest", "Prosthetic Arm|Prosthetic Leg", "Hook Hand") },
      { id: 1352, n: "Collectible Cache", note: "One of the 50 least-circulated collectibles.", parts: [R(COLL, 50)] },
      { id: 1118, n: "Armor Cache", note: "Yellow 90%, orange 9%, red 1%. Quality is random, so one piece can be worth far more or less than its market value.", parts: [P(W([
        [4.5, "Assault Body|Assault Boots|Assault Gloves|Assault Helmet|Assault Pants|Dune Boots|Dune Gloves|Dune Helmet|Dune Pants|Dune Vest|Riot Body|Riot Boots|Riot Gloves|Riot Helmet|Riot Pants|Spectre Body|Spectre Boots|Spectre Gloves|Spectre Helmet|Spectre Pants"],
        [0.45, "Delta Body|Delta Boots|Delta Gas Mask|Delta Gloves|Delta Pants|Marauder Body|Marauder Boots|Marauder Face Mask|Marauder Gloves|Marauder Pants|Sentinel Apron|Sentinel Boots|Sentinel Gloves|Sentinel Helmet|Sentinel Pants|Vanguard Body|Vanguard Boots|Vanguard Gloves|Vanguard Pants|Vanguard Respirator"],
        [0.2, "EOD Apron|EOD Boots|EOD Gloves|EOD Helmet|EOD Pants"]]))] },
      { id: 1119, n: "Melee Cache", parts: [U("Axe|Baseball Bat|Bo Staff|Butterfly Knife|Chain Whip|Claymore Sword|Cricket Bat|Crowbar|Dagger|Diamond Bladed Knife|Flail|Frying Pan|Guandao|Hammer|Kama|Katana|Kitchen Knife|Knuckle Dusters|Kodachi|Leather Bullwhip|Macana|Metal Nunchaku|Naval Cutlass|Ninja Claws|Pen Knife|Sai|Samurai Sword|Scimitar|Spear|Swiss Army Knife|Wooden Nunchaku|Yasukuni Sword", 1)] },
      { id: 1120, n: "Small Arms Cache", parts: [U("9mm Uzi|AK74U|Beretta 92FS|Beretta M9|BT MP9|Bushmaster Carbon 15|Cobra Derringer|Desert Eagle|Fiveseven|Glock 17|Lorcin 380|Luger|Magnum|MP 40|MP5 Navy|MP5k|P90|Qsz-92|Raven MP25|Ruger 57|S&W Revolver|Skorpion|Springfield 1911|Taurus PT92|Thompson|TMP|USP", 1)] },
      { id: 1121, n: "Medium Arms Cache", parts: [U("AK-47|ArmaLite M-15A4|Benelli M1 Tactical|Benelli M4 Super|Blunderbuss|Enfield SA-80|Heckler & Koch SL8|Ithaca 37|Jackhammer|M16 A2 Rifle|M4A1 Colt Carbine|Mag 7|Sawed-Off Shotgun|SIG 552|SKS Carbine|Steyr AUG|Tavor TAR-21|Vektor CR-21|XM8 Rifle", 1)] },
      { id: 1122, n: "Heavy Arms Cache", parts: [U("China Lake|M249 SAW|Milkor MGL|Minigun|Negev NG-5|PKM|RPG Launcher|SMAW Launcher|Stoner 96|Type 98 Anti Tank", 1)] },
      // What these give can't be sold, so there's no gain to show.
      { id: 283, n: "Donator Pack", parts: [F([["Points", 60]]), X("31 donator days")] },
      { id: 369, n: "Lottery Voucher", parts: [X("100 Lucky Shot lotto tickets")] },
      { id: 428, n: "Casino Pass", parts: [X("50 casino tokens")] },
      { id: 1548, n: "Resupply Box", parts: [X("ammo for your equipped guns")] },
      { id: 1474, n: "Lesser Arca Fortunae", parts: [X("50–75 Halloween treats")] },
      { id: 1176, n: "Greater Arca Fortunae", parts: [X("200–300 Halloween treats")] },
    ];
    // Rewards you don't open, for what they're worth on average.
    const REF_ITEMS = "Box of Grenades|Box of Medical Supplies|Drug Pack|Erotic DVD|Feathery Hotel Coupon|Keg of Beer|Lawyer's Business Card|Lottery Voucher|Six-Pack of Alcohol|Six-Pack of Energy Drink|Tin of Treats";
    const REF = { n: "Referral reward", parts: [F([["Points", 250]]), U(REF_ITEMS, 1, 2)] };
    const SUB1 = { n: "Subscriber first item", parts: [U("Box of Grenades|Box of Medical Supplies|Drug Pack|Lottery Voucher|Six-Pack of Alcohol|Six-Pack of Energy Drink|Tin of Treats", 1)] };
    const SUB2 = { n: "Subscriber second item", parts: [U("Cutesy Cache|Denim Cache|Elderly Cache|Elegant Cache|Erotic DVD|Feathery Hotel Coupon|Gentleman Cache|Injury Cache|Keg of Beer|Lawyer's Business Card|Naughty Cache|Wannabe Cache", 1)] };
    const BYID = {}; BOXES.forEach(b => { BYID[b.id] = b; });

    const st = Object.assign({ show: "all" }, H.LS.get("tah_open", {}));
    const save = () => H.LS.set("tah_open", st);
    let idx = null, idxId = {}, pts = H.LS.get("tah_pts", null), circ = H.LS.get("tah_open_circ", null), err = "", busy = false, openId = null;
    const low = {}; // cheapest Item Market listing of an item, looked up on request: { p, ts, err }
    const chk = {}; // a box's live check: { busy, done, total }
    const LIVE_MIN = 15, live = id => { const l = low[id]; return l && l.p && Date.now() - l.ts < LIVE_MIN * 60e3 ? l.p : 0; };
    // The Item Market fee you'd pay selling (the travel planner's Market tax %, 5% by default). Cash and points pay none.
    const fee = () => { const t = H.LS.get("ttp_cfg", {}).tax, n = Number(t); return t === "" || t == null || !isFinite(n) ? 0.05 : Math.max(0, Math.min(50, n)) / 100; };
    function index(map) {
      idx = {}; idxId = {};
      Object.entries(map || {}).forEach(([id, v]) => { const e = { id: +id, name: v[0], mv: Number(v[2]) || 0, gear: /^(Defensive|Armor|Primary|Secondary|Melee|Weapon)$/i.test(v[1]) }; idx[String(v[0]).toLowerCase()] = e; idxId[id] = e; });
    }
    // What one of these is worth to you after the market fee (its lowest listing if checked in the last 15 minutes, else Torn's
    // market value, an average that trails the live price), or opened if it's a box and that's worth more.
    function worth(name, depth) {
      if (name === "Cash") return { v: 1 };
      if (name === "Points") return pts && pts.px ? { v: pts.px } : { v: 0, miss: true };
      const it = idx && idx[name.toLowerCase()], lv = it ? live(it.id) : 0; if (!it || !(lv || it.mv)) return { v: 0, miss: true };
      const sell = (lv || it.mv) * (1 - fee()), b = BYID[it.id];
      if (b && depth < 2) { const o = openVal(b, depth + 1); if (!o.extra.length && o.v > sell) return { v: o.v, opened: true, id: it.id, lv }; }
      return { v: sell, id: it.id, lv };
    }
    // The 50 least-circulated collectibles right now (all of them until Torn's circulation is read).
    function rarest(p) {
      const its = p.names.map(n => idx[n.toLowerCase()]).filter(Boolean);
      if (!circ || !circ.c) return { names: its.map(i => i.name), all: true };
      return { names: its.filter(i => circ.c[i.id] != null).sort((a, b) => circ.c[a.id] - circ.c[b.id]).slice(0, p.n).map(i => i.name) };
    }
    // Opening on average: v, and each item's chance (at least one), amount when it drops, worth and what it adds.
    function openVal(b, depth) {
      const o = { v: 0, rows: [], extra: [], miss: 0, pick: b.parts.length === 1 && /^(pick|rare)$/.test(b.parts[0].k) };
      const add = (name, ch, qty) => { const w = worth(name, depth || 0), adds = qty * w.v; o.v += adds; if (w.miss) o.miss++;
        o.rows.push({ name, ch, per: ch ? qty / ch : 0, each: w.v, adds, miss: w.miss, opened: w.opened, id: w.id, lv: w.lv }); };
      b.parts.forEach(p => {
        if (p.k === "extra") o.extra.push(p.text);
        else if (p.k === "pick") { const tot = p.rows.reduce((a, r) => a + r[1], 0); p.rows.forEach(r => add(r[0], r[1] / tot * p.m, r[1] / tot * p.m * r[2])); }
        else if (p.k === "draw") { const m = p.rows.length; p.rows.forEach(r => add(r[0], 1 - Math.pow(1 - 1 / m, p.n), p.n / m)); }
        else if (p.k === "each") p.rows.forEach(r => add(r[0], r[1], r[1] * r[2]));
        else if (p.k === "fixed") p.rows.forEach(r => add(r[0], 1, r[1]));
        else if (p.k === "rare") { const r = rarest(p); o.all = r.all; r.names.forEach(n => add(n, 1 / r.names.length, 1 / r.names.length)); }
      });
      return o;
    }
    function rows() {
      return BOXES.map(b => {
        const it = idxId[b.id], mv = live(b.id) || (it ? it.mv : 0), sell = mv * (1 - fee()), o = openVal(b, 0);
        return { b, name: it ? it.name : b.n, mv, sell, o, gain: o.v - sell, r: sell > 0 ? o.v / sell : null };
      });
    }

    async function loadCirc() {
      const ids = COLL.split("|").map(n => idx[n.toLowerCase()]).filter(Boolean).map(i => i.id), c = {};
      for (let i = 0; i < ids.length; i += 50) {
        const part = ids.slice(i, i + 50).join(","); let d = null;
        for (const path of [`v2/torn/${part}/items`, `v2/torn/items?ids=${part}`]) {
          try { d = await H.api(path, "low"); break; } catch (e) { if (e.code === -1 || e.code === 2) throw e; }
        }
        const arr = !d ? [] : Array.isArray(d.items) ? d.items : Object.entries(d.items || {}).map(([id, v]) => Object.assign({ id: +id }, v));
        arr.forEach(x => { const n = Number(x.circulation); if (x.id && x.circulation != null && isFinite(n)) c[x.id] = n; });
      }
      if (Object.keys(c).length >= 50) { circ = { ts: Date.now(), c }; H.LS.set("tah_open_circ", circ); }
    }
    async function load(force) {
      if (busy) return; busy = true; err = ""; H.rerender("open");
      try {
        index(await H.itemList(!!force));
        if (force || !pts || Date.now() - pts.ts > 36e5) try {
          const d = await H.api("market/?selections=pointsmarket", "low");
          const c = Object.values(d.pointsmarket || {}).map(x => Number(x.cost) || 0).filter(x => x > 0);
          if (c.length) { pts = { ts: Date.now(), px: Math.min(...c) }; H.LS.set("tah_pts", pts); }
        } catch (e) {}
        if (!circ || Date.now() - circ.ts > 24 * 36e5) try { await loadCirc(); } catch (e) {}
      } catch (e) { err = e.message; }
      busy = false; H.rerender("open");
    }
    // What a live check looks up: the box, and the contents that make up most of its value (at most 12, one call each).
    // Not weapons and armor: their lowest listing is the worst quality, and a cache gives a random one.
    function toCheck(b) {
      const R = openVal(b, 0).rows.filter(r => r.id && !r.miss && r.adds > 0 && !(idxId[r.id] || {}).gear).sort((a, c) => c.adds - a.adds), tot = R.reduce((a, r) => a + r.adds, 0), ids = [b.id];
      let sum = 0; for (const r of R) { if (ids.length > 12 || sum > tot * 0.98) break; if (!ids.includes(r.id)) ids.push(r.id); sum += r.adds; }
      return ids;
    }
    async function checkLive(id) {
      const b = BYID[id]; if (!b || (chk[id] && chk[id].busy)) return;
      const ids = toCheck(b).filter(i => !live(i)), c = chk[id] = { busy: true, done: 0, total: ids.length }; H.rerender("open");
      await Promise.all(ids.map(async i => { await checkLow(i); c.done++; H.rerender("open"); }));
      c.busy = false; H.rerender("open");
    }
    async function checkLow(id) {
      let p = null, e2 = "";
      try {
        const d = await H.api("v2/market/" + id + "/itemmarket", "low"), m = d && d.itemmarket;
        const a = Array.isArray(m) ? m : (m && m.listings) || (d && d.listings) || [];
        const ps = a.map(l => Number(l.price != null ? l.price : l.cost) || 0).filter(x => x > 0);
        if (ps.length) p = Math.min(...ps);
      } catch (e) { e2 = e.message; }
      low[id] = { ts: Date.now(), p, err: p ? "" : e2 || "No listings right now" };
    }

    const pct = x => (x >= 0 ? "+" : "−") + Math.abs(Math.round(x * 100)) + "%";
    const sgn = x => (x >= 0 ? "+" : "−") + H.money(Math.abs(x));
    function detail(x) {
      const o = x.o, b = x.b, lw = low[b.id], lp = live(b.id), c = chk[b.id], nCall = toCheck(b).filter(i => !live(i)).length;
      const list = o.rows.filter(r => r.ch > 0).sort((a, c) => c.adds - a.adds || c.ch - a.ch), top = list.slice(0, 12), rest = list.slice(12);
      const chance = c => c >= 0.995 ? "100%" : c >= 0.0995 ? Math.round(c * 100) + "%" : c >= 0.001 ? (c * 100).toFixed(c >= 0.00995 ? 1 : 2) + "%" : "<0.1%";
      const beat = o.pick && x.sell > 0 ? o.rows.filter(r => r.each * r.per >= x.sell).reduce((a, r) => a + r.ch, 0) : null;
      const amt = r => r.per > 1.05 ? ` ×${r.per >= 10 ? H.fmt(r.per) : r.per.toFixed(1)}` : "";
      return `<div class="bzl">${b.note ? `<p class="msg">${H.esc(b.note)}</p>` : ""}
        ${beat != null ? `<p class="msg">Beats selling <b>${chance(beat)}</b> of the time.</p>` : ""}
        ${o.all ? `<p class="msg">Couldn't read circulation, so all collectibles count.</p>` : ""}
        <p class="msg">${lp ? `Lowest listing <b>${H.money(lp)}</b>: buying one to open makes <b>${sgn(o.v - lp)}</b> (${pct(o.v / lp - 1)}) on average.` : lw && lw.err ? H.esc(lw.err) + "." : ""}
          ${c && c.busy ? `Checking the Item Market ${c.done}/${c.total}…` : nCall ? `<button type="button" class="cmpb" data-a="low" data-id="${b.id}">Check live prices (${nCall})</button>` : ""} <a class="lnk" href="https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=${b.id}&itemName=${encodeURIComponent(x.name)}">Item Market ›</a></p>
        <table><thead><tr><th>Inside</th><th>Chance</th><th>Each, after fee</th><th>Adds</th></tr></thead><tbody>
        ${top.map(r => `<tr><td>${H.esc(r.name)}${amt(r)}${r.opened ? ' <span class="msg">opened</span>' : ""}</td><td>${chance(r.ch)}</td><td>${r.miss ? "—" : H.money(r.each)}${r.lv ? ' <span class="msg">live</span>' : ""}</td><td>${r.miss ? "—" : H.money(r.adds)}</td></tr>`).join("")}
        ${rest.length ? `<tr><td>${rest.length} more</td><td>${chance(rest.reduce((a, r) => a + r.ch, 0))}</td><td></td><td>${H.money(rest.reduce((a, r) => a + r.adds, 0))}</td></tr>` : ""}
        </tbody></table></div>`;
    }
    function render() {
      if (!idx) return `${err ? `<p class="msg err">${H.esc(err)}</p>` : `<p class="msg">${busy ? "Loading Torn's item values…" : "Tap Refresh to load Torn's item values."}</p>`}`;
      const all = rows(), cmp = all.filter(x => !x.o.extra.length && x.sell > 0 && x.o.v > 0).sort((a, b) => b.r - a.r);
      const shown = st.show === "win" ? cmp.filter(x => x.gain > 0) : cmp, wins = cmp.filter(x => x.gain > 0).length;
      const odd = all.filter(x => x.o.extra.length), noVal = all.filter(x => !x.o.extra.length && !(x.sell > 0 && x.o.v > 0));
      const tr = x => `<tr class="bzr" data-a="row" data-id="${x.b.id}"><td>${openId === x.b.id ? "▾" : "▸"} ${H.esc(x.name)}${x.o.miss ? " ~" : ""}</td><td>${H.money(x.sell)}</td><td>${H.money(x.o.v)}</td><td class="${x.gain > 0 ? "pos" : "neg"}">${sgn(x.gain)}<br><span class="msg">${pct(x.r - 1)}</span></td></tr>`
        + (openId === x.b.id ? `<tr class="bzx"><td colspan="4">${detail(x)}</td></tr>` : "");
      const avg = b => openVal(b, 0), ref = avg(REF), s1 = avg(SUB1), s2 = avg(SUB2), refPts = ref.rows.filter(r => r.name === "Points").reduce((a, r) => a + r.adds, 0);
      return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}
        <div class="card"><p class="msg"><b>${wins}</b> of ${cmp.length} pay to open on average. Torn's market values after the ${Math.round(fee() * 100)}% fee${pts && pts.px ? `; points ${H.money(pts.px)}` : ""}. Tap a row for what's inside and live prices.</p>
          ${H.seg("show", st.show, [["all", "All"], ["win", "Worth opening"]])}
          <table><thead><tr><th>Item</th><th>Sell</th><th>Open</th><th>Gain</th></tr></thead><tbody>${shown.map(tr).join("") || `<tr><td colspan="4">None right now.</td></tr>`}</tbody></table></div>
        ${odd.length ? `<div class="card"><b>Not comparable</b><table><thead><tr><th>Item</th><th>Sell</th><th>Opening gives</th></tr></thead><tbody>
          ${odd.map(x => `<tr><td>${H.esc(x.name)}</td><td>${x.sell > 0 ? H.money(x.sell) : "—"}</td><td>${x.o.v > 0 ? H.money(x.o.v) + " + " : ""}${H.esc(x.o.extra.join(", "))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        <div class="card"><b>Rewards, on average</b>
          <p class="msg">Referral (every 10 levels): <b>${H.money(ref.v)}</b> (250 points ${H.money(refPts)} + 2 items ${H.money(ref.v - refPts)})</p>
          <p class="msg">Subscriber items: first <b>${H.money(s1.v)}</b>; second <b>${H.money(s2.v)}</b> when it isn't a book</p></div>
        ${noVal.length ? `<p class="msg">No market value for ${H.esc(noVal.map(x => x.name).join(", "))}.</p>` : ""}`;
    }

    return {
      id: "open", name: "Open or sell", icon: "🎁", desc: "Is a pack, cache or box worth more opened than sold",
      open() {
        H.panel({ id: "open", title: "Open <b>or Sell</b>", render, refresh: () => load(true), guide: "open",
          onAction(act, el) {
            if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); H.rerender("open"); }
            if (act === "row") { const id = Number(el.dataset.id); openId = openId === id ? null : id; H.rerender("open"); }
            if (act === "low") checkLive(Number(el.dataset.id));
          } });
        load(false);
      },
      status() {
        try {
          if (!idx) { const a = H.LS.get("tah_items", null), b = H.LS.get("ttp_items", null), m = [a, b].filter(x => x && x.map).sort((x, y) => y.ts - x.ts)[0]; if (m) index(m.map); }
          if (!idx) return "Is a pack, cache or box worth more opened than sold";
          const w = rows().filter(x => !x.o.extra.length && x.sell > 0 && x.o.v > x.sell).sort((a, b) => b.r - a.r);
          return w.length ? `${w.length} worth opening · best ${w[0].name} ${pct(w[0].r - 1)}` : "Nothing pays to open right now";
        } catch (e) { return "Is a pack, cache or box worth more opened than sold"; }
      },
    };
  })());
  // =====================================================================
  // Stock payouts: every benefit block you could buy, ranked by what it pays a year per $ (like the community "Stocks 3.0"
  // sheet). Each next block of a stock takes twice the shares of the one before and pays the same, so it pays half as much
  // per $. Running totals show what buying down the list costs and pays; Torn's bank at your merits is a row too. Your
  // blocks, next payouts, and a banner when one is ready to collect (the next one doesn't start counting until you collect).
  // You buy, sell and collect at the Stock Exchange yourself.
  // =====================================================================
  HUB.add((function () {
    const H = HUB, EX = "https://www.torn.com/page.php?sid=stocks", BANKURL = "https://www.torn.com/bank.php", CAP = 2e9, SHOW = 30;
    const DESC = "Which stock blocks pay the most per $, next to the bank";
    const st = Object.assign({ alert: true, bm: "", en: "xan", hp: "edvd", sell: true, bamt: "", bterm: "", brate: {} }, H.LS.get("tah_stk", {})); delete st.nrg;
    const save = () => H.LS.set("tah_stk", st);
    let mkt = H.LS.get("tah_stk_mkt", null);   // { ts, s: [{ id, name, acr, price, type, freq, req, desc }] }
    let mine = H.LS.get("tah_stk_mine", null); // { ts, s: { id: { shares, ready, prog, freq } }, nerve, emax, bm }
    let bank = H.LS.get("tah_stk_bank", null); // { ts, r: { "1w": APR %, … "3m": … } }, Torn's own rates
    let idx = null, pts = H.LS.get("tah_pts", null), err = "", bankErr = false, busy = false, openId = null;

    const list = raw => Array.isArray(raw) ? raw : Object.entries(raw || {}).map(([id, v]) => Object.assign({ stock_id: +id }, v));
    function readMarket(d) {
      return list(d && d.stocks).map(x => { const b = x.benefit || {};
        return { id: Number(x.stock_id != null ? x.stock_id : x.id), name: String(x.name || ""), acr: String(x.acronym || ""), price: Number(x.current_price) || 0,
          type: String(b.type || "").toLowerCase(), freq: Number(b.frequency) || 0, req: Number(b.requirement) || 0, desc: String(b.description || "") };
      }).filter(x => x.id && x.acr && x.req > 0);
    }
    function readMine(d) {
      const s = {};
      list(d && d.stocks).forEach(x => { const id = Number(x.stock_id != null ? x.stock_id : x.id); if (!id) return;
        const dv = x.dividend || x.benefit || null;
        s[id] = { shares: Number(x.total_shares != null ? x.total_shares : x.shares) || 0, ready: !!(dv && Number(dv.ready)), prog: dv ? Number(dv.progress) || 0 : 0, freq: dv ? Number(dv.frequency) || 0 : 0 }; });
      return s;
    }
    // Blocks held: the first takes the requirement, each next one twice the one before (1, 3, 7 … times it in all).
    const blocksOf = (shares, req) => req > 0 && shares >= req ? Math.floor(Math.log2(shares / req + 1) + 1e-9) : 0;

    const norm = s => String(s).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    const loose = s => norm(s).split(" ").map(w => w.replace(/s$/, "")).join(" "); // "Lawyer Business Card" = "Lawyer's Business Card"
    function index(map) {
      idx = new Map();
      Object.entries(map || {}).forEach(([id, v]) => { const e = { id: +id, name: v[0], mv: Number(v[2]) || 0 }; [norm(v[0]), "~" + loose(v[0])].forEach(k => { if (!idx.has(k)) idx.set(k, e); }); });
    }
    const item = name => idx ? idx.get(norm(name)) || idx.get("~" + loose(name)) || null : null;
    // Energy and happy are priced at an item that gives them (Settings): its whole price ÷ what it gives. Xanax: 250 energy,
    // 75 happy. A Feathery Hotel Coupon: refills your energy bar, 500 happy. An Erotic DVD: 2,500 happy.
    const GIVES = { xan: ["Xanax", "Xanax", { energy: 250, happy: 75 }], fhc: ["Feathery Hotel Coupon", "FHC", { happy: 500 }], edvd: ["Erotic DVD", "Erotic DVD", { happy: 2500 }] };
    const enBy = () => st.en === "fhc" ? "fhc" : "xan", hpBy = () => ["fhc", "xan", "mix"].includes(st.hp) ? st.hp : "edvd";
    // Jump mix: the candy and eDVDs set in Gym → Happy jump (it saves them as tah_hmix), at today's market values.
    function mixRate() {
      let c = 0, h = 0;
      ((H.LS.get("tah_hmix", null) || {}).items || []).forEach(x => { const it = item(x.name), n = Number(x.n) || 0, a = Number(x.amt) || 0; if (it && it.mv && n > 0 && a > 0) { c += n * it.mv; h += n * a; } });
      return h > 0 ? c / h : 0;
    }
    function priced(n, kind) {
      const r = kind === "happy" && hpBy() === "mix" ? mixRate() : 0;
      if (r) return { v: n * r, what: `${H.fmt(n)} happy`, est: true, nosell: true, how: `${H.fmt(n)} happy from your happy jump mix (${H.money(r)} each)` };
      const by = kind === "energy" ? enBy() : hpBy() === "mix" ? "edvd" : hpBy(), g = GIVES[by], it = item(g[0]), per = kind === "energy" && by === "fhc" ? (mine && mine.emax) || 150 : g[2][kind], q = per ? n / per : 0;
      return it && it.mv && q ? { v: q * it.mv, what: `${H.fmt(n)} ${kind}`, est: true, nosell: true, how: `${+q.toFixed(2)} ${g[1]}${q > 1 && by !== "xan" ? "s" : ""}` } : { v: 0, what: `${H.fmt(n)} ${kind}`, miss: true };
    }
    // One payout in $: cash; an item at its market value; points at the points market; energy, nerve and happy at what
    // buying them costs (≈): energy and happy as above, nerve at a refill (30 points fills your nerve bar).
    function payout(desc) {
      const t = String(desc).trim().replace(/\.$/, ""), num = s => Number(String(s).replace(/,/g, "")) || 0; let m;
      if ((m = t.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(k|m|b|thousand|million|billion)?\b/i))) {
        const u = (m[2] || "").toLowerCase()[0]; return { v: num(m[1]) * ({ k: 1e3, t: 1e3, m: 1e6, b: 1e9 }[u] || 1), what: "cash" };
      }
      if ((m = t.match(/^([\d,]+)\s*(points?|energy|nerve|happy|happiness)\b/i))) {
        const n = num(m[1]), k = m[2].toLowerCase();
        if (/^point/.test(k)) return pts && pts.px ? { v: n * pts.px, what: `${H.fmt(n)} points` } : { v: 0, what: `${H.fmt(n)} points`, miss: true };
        if (k === "energy") return priced(n, "energy");
        if (k === "nerve") { const nb = mine && mine.nerve; return nb && pts && pts.px ? { v: n * 30 * pts.px / nb, what: `${H.fmt(n)} nerve`, est: true, nosell: true, how: `${H.fmt(n)}/${H.fmt(nb)} of a nerve refill (30 points)` } : { v: 0, what: `${H.fmt(n)} nerve`, miss: true }; }
        return priced(n, "happy");
      }
      if ((m = t.match(/^(?:([\d,]+)\s*x\s*|an?\s+)?(.+)$/i))) {
        const q = m[1] ? num(m[1]) : 1, it = item(m[2]);
        if (it && it.mv) return { v: q * it.mv, what: `${q > 1 ? q + "× " : ""}${it.name}` };
      }
      return { v: 0, what: t, miss: true };
    }
    function rowsAll() {
      const m = (mine && mine.s) || {};
      return (mkt ? mkt.s : []).map(x => {
        const h = m[x.id] || null, shares = h ? h.shares : 0, own = blocksOf(shares, x.req), active = x.type === "active";
        const p = active ? payout(x.desc) : null, capped = x.acr === "MCS" && own >= 10; // MCS pays for 10 blocks at most
        const cost = x.req * Math.pow(2, own) * x.price, perYear = p && p.v > 0 && x.freq > 0 ? p.v * 365 / x.freq : 0;
        return { x, h, shares, own, active, p, capped, cost, perYear, roi: !capped && cost > 0 && perYear > 0 ? perYear / cost : 0 };
      });
    }
    const pct = r => (r * 100 >= 10 ? Math.round(r * 100) : (r * 100).toFixed(1)) + "%";
    const days = n => n >= 365 ? `${(n / 365).toFixed(1)} years` : `${Math.round(n)} day${Math.round(n) === 1 ? "" : "s"}`;
    const ord = k => k + (k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] || "th");
    const readyOnes = () => rowsAll().filter(r => r.h && r.h.ready && r.active && r.own > 0);

    // Torn's bank: each term's APR (Torn's figure) +5% of it per Bank Interest merit, and the bank stock's perk (+10%, read
    // from its text) on top if you hold that stock; or the rates typed in Settings, used as typed. The term you lock your
    // money for (Best = the best rate now) and how much you have in it come from Settings too. Up to $2b ($3b, 10★ Oil Rig).
    const TERM = { "1w": "1 week", "2w": "2 weeks", "1m": "1 month", "2m": "2 months", "3m": "3 months" }, TERMS = Object.keys(TERM);
    const TDAYS = { "1w": 7, "2w": 14, "1m": 30, "2m": 60, "3m": 90 };
    const merits = () => mine && mine.bm != null ? mine.bm : Math.min(10, Math.max(0, Math.round(Number(st.bm) || 0)));
    function bankInfo(R) {
      const p = R.find(r => !r.active && /bank\s*interest/i.test(r.x.desc)) || null, m = merits();
      const pp = p ? Number((p.x.desc.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1]) || 10 : 0, own = !!(p && p.own > 0), perk = own ? 1 + pp / 100 : 1;
      const torn = t => bank && bank.r && bank.r[t] > 0 ? bank.r[t] / 100 * (1 + 0.05 * m) * perk : 0;
      const typed = t => Number((st.brate || {})[t]) > 0 ? Number(st.brate[t]) / 100 : 0, rate = t => typed(t) || torn(t), ok = TERMS.filter(t => rate(t) > 0);
      if (!ok.length) return null;
      const term = ok.includes(st.bterm) ? st.bterm : ok.slice().sort((a, b) => rate(b) - rate(a))[0], eff = rate(term);
      return { term, apr: (bank && bank.r && bank.r[term]) || 0, typed: !!typed(term), m, known: !!(mine && mine.bm != null), perk: p, pp, own,
        base: eff / perk, eff, amt: Number(st.bamt) > 0 ? Number(st.bamt) * 1e6 : 0, torn };
    }
    // Every block you could buy next, best % first. Block k of a stock takes req × 2^(k−1) shares and pays the same as the
    // first, so it pays half as much per $ as the block before. Blocks you hold are left out. The bank stock's perk counts as
    // the extra interest on a full bank. Total and Overall: buying every block down to that row (the bank row not counted).
    // Only payouts you can sell (Settings): stocks paying energy, nerve or happy are left out and named under the list.
    function ladder() {
      const R = rowsAll(), b = bankInfo(R), out = [], miss = [], unsold = [];
      R.forEach(r => {
        const x = r.x;
        if (r.active) {
          if (st.sell && r.p && (r.p.nosell || (r.p.miss && /energy|nerve|happ/i.test(r.p.what)))) { unsold.push(x.acr); return; }
          if (!(r.perYear > 0)) { if (r.p && r.p.miss) miss.push(x.acr); return; }
          for (let k = r.own + 1; k <= (x.acr === "MCS" ? 10 : 40); k++) {
            const cost = x.req * Math.pow(2, k - 1) * x.price; if (!(cost > 0)) break;
            out.push({ r, k, cost, perYear: r.perYear, roi: r.perYear / cost });
            if (r.perYear / cost < 0.001) break;
          }
        } else if (b && r === b.perk && !b.own) {
          const cost = x.req * x.price, perYear = (b.amt || CAP) * b.base * b.pp / 100;
          if (cost > 0 && perYear > 0) out.push({ r, k: 1, cost, perYear, roi: perYear / cost, perk: true, bk: b });
        }
      });
      if (b) out.push({ bank: b, cost: 0, roi: b.eff });
      out.sort((a, z) => z.roi - a.roi || a.cost - z.cost);
      let c = 0, y = 0;
      out.forEach(o => { if (o.bank) return; c += o.cost; y += o.perYear; o.cum = c; o.cumRoi = y / c; });
      return { out, miss, unsold, b };
    }

    async function loadMarket(force) {
      if (!force && mkt && Date.now() - mkt.ts < 15 * 60e3) return;
      let s = [];
      try { s = readMarket(await H.api("torn/?selections=stocks", "low", "Stocks")); } catch (e) { if (e.code === 2 || e.code === -1) throw e; }
      if (!s.length) s = readMarket(await H.api("v2/torn/stocks", "low", "Stocks"));
      if (s.length) { mkt = { ts: Date.now(), s }; H.LS.set("tah_stk_mkt", mkt); }
    }
    async function loadMine() {
      let d; // merits for the bank row; a key that can't read them still gets your stocks
      try { d = await H.api("user/?selections=stocks,bars,merits", "low", "Stocks"); }
      catch (e) { if (e.code !== 16) throw e; d = await H.api("user/?selections=stocks,bars", "low", "Stocks"); }
      const bi = d.merits ? Object.entries(d.merits).find(([k]) => /bank\s*interest/i.test(k)) : null;
      mine = { ts: Date.now(), s: readMine(d), nerve: Number(d.nerve && d.nerve.maximum) || (mine && mine.nerve) || 0, emax: Number(d.energy && d.energy.maximum) || (mine && mine.emax) || 0,
        bm: d.merits ? (bi ? Math.min(10, Number(bi[1]) || 0) : 0) : mine && mine.bm != null ? mine.bm : null };
      H.LS.set("tah_stk_mine", mine); notify();
    }
    async function loadBank(force) {
      if (!force && bank && Date.now() - bank.ts < 6 * 36e5) return;
      try {
        const d = await H.api("torn/?selections=bank", "low", "Stocks"), r = {};
        Object.entries((d && d.bank) || {}).forEach(([k, v]) => { const n = Number(v); if (/^\d+[wm]$/.test(k) && n > 0) r[k] = n; });
        if (Object.keys(r).length) { bank = { ts: Date.now(), r }; H.LS.set("tah_stk_bank", bank); bankErr = false; } else bankErr = !bank;
      } catch (e) { bankErr = !bank; }
    }
    async function load(force) {
      if (busy) return; busy = true; err = ""; H.rerender("stocks");
      try {
        index(await H.itemList(!!force));
        if (force || !pts || Date.now() - pts.ts > 36e5) try {
          const d = await H.api("market/?selections=pointsmarket", "low", "Stocks");
          const c = Object.values(d.pointsmarket || {}).map(x => Number(x.cost) || 0).filter(x => x > 0);
          if (c.length) { pts = { ts: Date.now(), px: Math.min(...c) }; H.LS.set("tah_pts", pts); }
        } catch (e) {}
        await loadMarket(force);
        await loadBank(force);
        try { await loadMine(); } catch (e) { if (!mine) err = "Couldn't read your stocks: " + e.message; }
        if (!mkt) err = err || "Torn didn't send the stock list.";
      } catch (e) { err = e.message; }
      busy = false; H.rerender("stocks");
    }

    // ---------- Payout ready: one banner per set of payouts; closed = stays closed for that set ----------
    function notify() {
      const r = st.alert && mkt ? readyOnes() : [];
      if (!r.length) return H.banner("stk", null);
      const sig = r.map(x => x.x.acr).sort().join(",") + "@" + new Date(mine.ts).toISOString().slice(0, 10);
      if (H.LS.get("tah_stk_bn", "") === sig) return;
      H.banner("stk", `<span class="t">📈 Stock payout ready: ${H.esc(r.map(x => x.x.acr).join(", "))}<small>Collect it at the <a href="${EX}">Stock Exchange</a>: the next one doesn't start until you do.</small></span>`,
        { onDismiss: () => H.LS.set("tah_stk_bn", sig) });
    }

    function worth(p) {
      if (!p || p.miss) return " No market value found for it.";
      return p.what === "cash" ? "" : ` ${p.est ? "≈" : "="} ${H.money(p.v)}${p.how ? `, the price of ${p.how}` : ""}.`;
    }
    function detail(o) {
      if (o.bank) { const b = o.bank, d = TDAYS[b.term] || 90;
        return `<div class="bzl"><p class="msg"><b>${TERM[b.term]}</b>${st.bterm === b.term ? "" : " (the best term now)"} at ${pct(b.eff)} a year${b.typed ? ", your rate" : `: Torn's ${b.apr}%${b.m ? `, +${b.m * 5}% of that from ${b.known ? "your " : ""}${b.m} Bank Interest merit${b.m === 1 ? "" : "s"}` : ""}${b.own ? `, +${b.pp}% more from your ${H.esc(b.perk.x.acr)}` : ""}`}.${b.amt ? ` Your ${H.money(b.amt)} makes ${H.money(b.amt * b.eff * d / 365)} every ${d} days, ${H.money(b.amt * b.eff)} a year.` : ""}
          Up to $2b ($3b with a 10★ Oil Rig job). Blocks below it pay less than the bank while it has room. <a href="${BANKURL}">Bank ›</a></p></div>`; }
      const r = o.r, x = r.x, day = o.perYear / 365, sh = x.req * Math.pow(2, o.k - 1), need = x.req * (Math.pow(2, o.k) - 1) - r.shares;
      return `<div class="bzl"><p class="msg">${H.esc(x.name)}: <b>${H.esc(x.desc)}</b>${o.perk ? `. On ${o.bk.amt ? `your ${H.money(o.bk.amt)}` : "a full $2b"} in the bank (${TERM[o.bk.term]} at ${pct(o.bk.base)}) that's ${H.money(o.perYear)} more a year.` : ` every ${days(x.freq)}.${worth(r.p)}`}</p>
        <p class="msg">${ord(o.k)} block: ${H.fmt(sh)} shares at ${H.money(x.price)}${o.k === r.own + 1 && need < sh ? ` (${H.fmt(need)} more than you hold)` : ""}. ${H.money(day)} a day; pays for itself in ${days(o.cost / day)}.</p></div>`;
    }
    function render() {
      if (!mkt) return err ? `<p class="msg err">${H.esc(err)}</p>` : `<p class="msg">${busy ? "Loading stocks…" : "Tap Refresh to load Torn's stocks."}</p>`;
      const R = rowsAll(), L = ladder(), top = L.out.slice(0, SHOW), rest = L.out.length - top.length, first = L.out.find(o => !o.bank);
      const pas = R.filter(r => !r.active).sort((a, b) => a.cost - b.cost), ready = readyOnes(), held = R.filter(r => r.shares > 0).sort((a, b) => b.shares * b.x.price - a.shares * a.x.price);
      const tr = o => { const k = o.bank ? "bank" : o.r.x.id + "-" + o.k, on = openId === k, est = o.perk || (o.r && o.r.p && o.r.p.est);
        return (o.bank ? `<tr class="bzr" data-a="row" data-id="bank"><td>${on ? "▾" : "▸"} <b>🏦 Bank</b></td><td>${o.bank.amt ? H.money(o.bank.amt) : `≤ ${H.money(CAP)}`}</td><td class="pos">${pct(o.roi)}</td><td colspan="2">${TERM[o.bank.term] || ""}</td></tr>`
          : `<tr class="bzr" data-a="row" data-id="${k}"><td>${on ? "▾" : "▸"} ${H.esc(o.r.x.acr)} ${ord(o.k)}</td><td>${H.money(o.cost)}</td><td class="pos">${est ? "≈" : ""}${pct(o.roi)}</td><td>${H.money(o.cum)}</td><td>${pct(o.cumRoi)}</td></tr>`)
          + (on ? `<tr class="bzx"><td colspan="5">${detail(o)}</td></tr>` : ""); };
      const pay = h => !h || !h.freq ? "—" : h.ready ? '<b style="color:var(--ok)">Ready</b>' : `in ${Math.max(0, h.freq - h.prog)}d`;
      return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}
        ${ready.length ? `<div class="card"><p class="msg"><b style="color:var(--ok)">Payout ready:</b> ${H.esc(ready.map(r => r.x.acr).join(", "))}. <a class="go grn" href="${EX}">Stock Exchange ›</a></p></div>` : ""}
        <div class="card"><p class="msg">${first ? `Best buy: <b>${H.esc(first.r.x.acr)} ${ord(first.k)} block</b>, ${pct(first.roi)} a year` : "No stock with a known payout"}${L.b ? ` · bank ${pct(L.b.eff)}` : ""}</p>
          <div style="overflow-x:auto"><table><thead><tr><th>Block</th><th>Cost</th><th>A year</th><th>Total</th><th>Overall</th></tr></thead><tbody>${top.map(tr).join("")}</tbody></table></div>
          ${rest > 0 || L.miss.length || L.unsold.length || bankErr ? `<p class="msg">${rest > 0 ? `${rest} more, each under ${pct(top[top.length - 1].roi)}. ` : ""}${L.unsold.length ? `Left out (can't be sold): ${H.esc(L.unsold.join(", "))}. ` : ""}${L.miss.length ? `No value found for ${H.esc(L.miss.join(", "))}. ` : ""}${bankErr ? "Torn didn't send its bank rates." : ""}</p>` : ""}</div>
        ${held.length ? `<div class="card"><b>Yours</b><div style="overflow-x:auto"><table><thead><tr><th>Stock</th><th>Blocks</th><th>Payout</th><th>Worth</th></tr></thead><tbody>
          ${held.map(r => `<tr><td>${H.esc(r.x.acr)}</td><td>${r.own}</td><td>${r.active ? pay(r.h) : r.own ? (r.h && r.h.ready ? "Perk on" : `Perk in ${Math.max(0, (r.h ? r.h.freq - r.h.prog : 7))}d`) : "—"}</td><td>${H.money(r.shares * r.x.price)}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
        <div class="card"><details data-k="stkperks"><summary><b>Perks</b> <span class="msg">no payout</span></summary><div style="overflow-x:auto;margin-top:6px"><table><thead><tr><th>Stock</th><th>Perk</th><th>Cost</th></tr></thead><tbody>
          ${pas.map(r => `<tr><td>${H.esc(r.x.acr)}${r.own ? " ✓" : ""}</td><td>${H.esc(r.x.desc)}</td><td>${H.money(r.x.req * r.x.price)}</td></tr>`).join("")}</tbody></table></div></details></div>
        <div class="card"><details data-k="stkset"><summary><b>Settings</b></summary>
          <div class="fg" style="margin-top:8px">
          <label for="tah-ss">Only payouts you can sell<span class="h">Leaves out energy, nerve and happy</span></label><input id="tah-ss" type="checkbox" data-f="sell"${st.sell ? " checked" : ""}>
          <label style="grid-column:1/-1">Energy priced at<span class="h">Xanax gives 250, an FHC refills your bar</span></label><div style="grid-column:1/-1">${H.seg("en", enBy(), [["xan", "Xanax"], ["fhc", "FHC"]])}</div>
          <label style="grid-column:1/-1">Happy priced at<span class="h">${hpBy() !== "mix" ? "eDVD 2,500, FHC 500, Xanax 75, or your boosts in Gym → Happy jump" : mixRate() ? `Your boosts in Gym → Happy jump: ${H.money(mixRate())} a happy` : "No boosts set in Gym → Happy jump yet, so eDVD"}</span></label><div style="grid-column:1/-1">${H.seg("hp", hpBy(), [["edvd", "eDVD"], ["fhc", "FHC"], ["xan", "Xanax"], ["mix", "Jump mix"]])}</div>
          <label for="tah-bamt">In the bank ($m)<span class="h">What you keep in Torn's bank</span></label><input id="tah-bamt" class="n" type="number" min="0" step="any" inputmode="decimal" data-f="bamt" value="${H.esc(st.bamt)}">
          <label style="grid-column:1/-1">Locked for<span class="h">Best = the best rate now</span></label><div style="grid-column:1/-1">${H.seg("bterm", TERMS.includes(st.bterm) ? st.bterm : "", [["", "Best"]].concat(TERMS.map(t => [t, t])))}</div>
          <label style="grid-column:1/-1">Bank interest, % a year<span class="h">As Torn's bank shows you; blank = Torn's rate with your merits (grey)</span></label>
          <div style="grid-column:1/-1"><table style="width:100%;table-layout:fixed"><thead><tr>${TERMS.map(t => `<th>${t}</th>`).join("")}</tr></thead><tbody><tr>${TERMS.map(t => { const g = L.b ? L.b.torn(t) : 0;
            return `<td><input class="n" style="width:100%;min-width:0;padding:7px 4px;text-align:left" type="number" min="0" step="any" inputmode="decimal" data-f="brate" data-t="${t}" placeholder="${g ? (g * 100).toFixed(1) : "%"}" value="${H.esc((st.brate || {})[t] || "")}" aria-label="${TERM[t]} % a year"></td>`; }).join("")}</tr></tbody></table></div>
          ${mine && mine.bm != null ? "" : `<label for="tah-sb">Bank Interest merits<span class="h">Torn didn't send yours</span></label><input id="tah-sb" class="n" type="number" min="0" max="10" inputmode="numeric" data-f="bm" value="${H.esc(st.bm)}">`}
          <label for="tah-sa">Alert when a payout is ready<span class="h">One banner; closed stays closed</span></label><input id="tah-sa" type="checkbox" data-f="alert"${st.alert ? " checked" : ""}>
        </div></details></div>`;
    }

    return {
      id: "stocks", name: "Stock payouts", icon: "📈", desc: "Which stock blocks pay the most per $, next to the bank",
      init() {
        // Payouts become ready at Torn's midnight; check your stocks every few hours while Torn is open (1 call).
        const tick = async () => {
          if (!st.alert || document.hidden) return;
          const held = mine && Object.values(mine.s || {}).some(h => h.shares > 0), every = (held || !mine ? 3 : 24) * 36e5;
          if (!mine || Date.now() - mine.ts > every) { try { await loadMarket(false); await loadMine(); } catch (e) {} }
          else notify();
        };
        setTimeout(tick, 9000); setInterval(tick, 10 * 60e3);
      },
      open() {
        H.panel({ id: "stocks", title: "Stock <b>Payouts</b>", render, refresh: () => load(true), guide: "stocks",
          onAction(act, el) {
            if (act === "row") { const id = String(el.dataset.id); openId = openId === id ? null : id; H.rerender("stocks"); }
            if (act === "seg" && ["en", "hp", "bterm"].includes(el.dataset.f)) { st[el.dataset.f] = el.dataset.v; save(); H.rerender("stocks"); }
          },
          onChange(f, el) {
            if (f === "alert") { st.alert = el.checked; save(); notify(); }
            if (f === "sell") { st.sell = el.checked; save(); H.rerender("stocks"); }
            if (f === "bamt") { const v = Number(el.value); st.bamt = v > 0 ? String(v) : ""; save(); H.rerender("stocks"); }
            if (f === "brate") { const v = Number(el.value); st.brate = Object.assign({}, st.brate); if (v > 0) st.brate[el.dataset.t] = String(v); else delete st.brate[el.dataset.t]; save(); H.rerender("stocks"); }
            if (f === "bm") { st.bm = el.value === "" ? "" : String(Math.min(10, Math.max(0, Math.round(Number(el.value) || 0)))); save(); H.rerender("stocks"); }
          } });
        load(false);
      },
      status() {
        try {
          if (!mkt) return DESC;
          if (!idx) { const a = H.LS.get("tah_items", null), b = H.LS.get("ttp_items", null), m = [a, b].filter(x => x && x.map).sort((x, y) => y.ts - x.ts)[0]; if (m) index(m.map); }
          const r = readyOnes(); if (r.length) return `Payout ready: ${r.map(x => x.x.acr).join(", ")}`;
          const f = ladder().out.find(o => !o.bank);
          return f ? `Best buy: ${f.r.x.acr} ${ord(f.k)} block, ${pct(f.roi)} a year` : DESC;
        } catch (e) { return DESC; }
      },
    };
  })());
  // ---------- Menu ----------
  const css = `
  #tah-btn{position:fixed;right:calc(12px + env(safe-area-inset-right,0px));bottom:calc(112px + env(safe-area-inset-bottom,0px));z-index:999990;
    width:48px;height:48px;padding:0;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;
    background:radial-gradient(circle at 35% 30%,#2c2f33,#17191b 70%)!important;border:1.5px solid #e2b04a;box-shadow:0 3px 12px rgba(0,0,0,.55),inset 0 0 0 3px rgba(226,176,74,.12)}
  #tah-btn svg{width:22px;height:22px;display:block}
  #tah-btn:active{transform:scale(.94)}
  #tah-btn.dock{right:0;bottom:auto;width:44px;height:40px;border-radius:10px 0 0 10px;border-right:0;box-shadow:0 2px 8px rgba(0,0,0,.5)}
  #tah-btn.dock svg{width:62%;height:62%} #tah-btn.dock i{top:-6px;right:auto;left:-6px;min-width:16px;height:16px;font-size:10px;line-height:16px;padding:0 4px}
  #tah-btn i{position:absolute;top:-4px;right:-4px;min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:#e5534b;color:#fff;
    font:700 11px/19px ${FONT};font-style:normal;text-align:center;box-shadow:0 0 0 2px #17191b}
  #tmt-btn,#ttp-btn,#tmda-btn{display:none!important}
  #tah-stack{position:fixed;left:calc(8px + env(safe-area-inset-left,0px));right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px));
    z-index:999989;display:flex;flex-direction:column;gap:6px;pointer-events:none}
  #tah-stack>*{pointer-events:auto}
  #tah-stack #tmt-nb,#tah-stack #ttp-shopbar,#tah-stack #ttp-depbar,#tah-stack #tmda-toasts{position:static!important;left:auto!important;right:auto!important;top:auto!important;bottom:auto!important;transform:none!important;width:auto!important}
  #tah-stack #tmda-toasts:empty{display:none}
  .tah-bn{display:flex;align-items:center;gap:10px;padding:9px 8px 9px 12px;border-radius:12px;background:#1d2023!important;border:1px solid #32373c;color:#eceae6!important;
    font:600 13px/1.35 ${FONT};box-shadow:0 4px 16px rgba(0,0,0,.5);text-align:left}
  .tah-bn.war{background:#2e1c1c!important;border-color:#6b2a2a} .tah-bn.loot{background:#1d2a1f!important;border-color:#2f5a3a}
  .tah-bn .t{flex:1;min-width:0;color:#eceae6!important} .tah-bn .t small{display:block;color:#a7adb4!important;font-weight:500}
  .tah-bn a{white-space:nowrap;background:#e2b04a!important;color:#141516!important;border-radius:999px;padding:5px 11px;text-decoration:none!important;font-weight:700;font-size:12px}
  .tah-bn.war a{background:#ff7b6b!important} .tah-bn.loot a{background:#6cc28e!important}
  .tah-bz{display:flex!important;flex-wrap:wrap;gap:4px 6px;align-items:center;margin-top:4px;font:600 11px/1.3 ${FONT}!important;color:#a7adb4!important;width:100%;flex:0 0 100%;min-width:0;box-sizing:border-box}
  .tah-bz.cmp{width:auto!important;flex:0 0 auto!important;flex-wrap:nowrap!important;margin:0 0 0 6px!important;gap:4px!important}
  .tah-bz .bad{color:#ff7b6b!important} .tah-bz button{font:700 11px ${FONT}!important;padding:3px 8px!important;border-radius:999px!important;border:0!important;background:#e2b04a!important;color:#141516!important;cursor:pointer;line-height:1.2!important;height:auto!important;width:auto!important}
  .tah details.cmpd{display:block} .tah details.cmpd>summary{font-size:14px;color:var(--ink)} .tah details.cmpd>summary .cv{float:right;color:var(--ac);font-weight:700}
  .tah button.cmpb{padding:3px 8px;font-size:12px;margin-left:4px} .tah table.cmp td{vertical-align:top}
  .tah button.bzput{padding:4px 8px;border-radius:999px;border:0;background:var(--ac);color:#141516;font-weight:700;font-size:12px;white-space:nowrap} .tah button.bzput.bad{background:var(--bad);color:#fff}
  .tah-bz button[data-tahlist]{background:#32373c!important;color:#eceae6!important}
  .tah-bz button,.tah-bzq button{touch-action:manipulation;position:relative;z-index:2}
  .tah-bzq{display:block!important;margin-top:6px;text-align:left}
  .tah-bzq button{font:700 11px ${FONT}!important;padding:3px 8px!important;border-radius:999px!important;border:0!important;background:#32373c!important;color:#eceae6!important;cursor:pointer;line-height:1.2!important;height:auto!important;width:auto!important;white-space:nowrap}
  .tah-bn-x{background:none!important;border:0;color:#9a9da3!important;font-size:15px;padding:4px 6px;cursor:pointer;line-height:1}

  .tah-best{outline:2px solid #e2b04a!important;outline-offset:-2px;border-radius:6px}
  .tah-pt{display:block!important;margin-top:2px;font:700 11.5px/1.3 ${FONT}!important;color:#9fd3ff!important;text-align:center}
  .tah-pt.b{color:#e2b04a!important}
  .tah-pt .dl{color:#5fd38d!important}
  .tah tr.hi td{color:var(--ac)!important;font-weight:700}
  .tah{--bg:#131516;--sf:#1d2023;--sf2:#262a2e;--ln:#32373c;--ink:#eceae6;--mu:#99a0a8;--ac:#e2b04a;--acd:#2e2716;--ok:#6cc28e;--warn:#e2b04a;--bad:#ff7b6b;--bl:#6db8ea;
    position:fixed;inset:0;z-index:999995;background:var(--bg);color:var(--ink);font:14px/1.45 ${FONT};display:flex;flex-direction:column;text-align:left;-webkit-text-size-adjust:100%;
    padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
  .tah *{box-sizing:border-box}
  .tah .tah-hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--ln);background:var(--sf)}
  .tah .tah-hd h2{margin:0;flex:1;font:800 17px/1.1 ${FONT};text-transform:uppercase;letter-spacing:.04em;color:var(--ink)} .tah .tah-hd h2 b{color:var(--ac)}
  .tah button{font:600 13px ${FONT};border-radius:6px;padding:7px 11px;border:1px solid var(--ln);background:transparent;color:var(--ink);cursor:pointer}
  .tah button.pri{background:var(--ac);border-color:var(--ac);color:#141516}
  .tah button:focus-visible,.tah a:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
  .tah .tah-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 12px 40px;display:flex;flex-direction:column;gap:12px}
  .tah .msg{margin:0;font-size:13px;color:var(--mu)} .tah .err{color:var(--bad)} .tah b{color:var(--ink)}
  .tah input,.tah select{font:14px ${FONT};color:var(--ink);background:var(--sf);border:1px solid var(--ln);border-radius:6px;padding:7px 9px;min-width:0}
  .tah .card{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .tah .card h3{margin:0;font-size:15px}
  .tah h3.sec{margin:4px 0 -4px;font-size:11px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.09em}
  .tah .list{display:flex;flex-direction:column;gap:8px}
  .tah .row{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px}
  .tah .row.hot{border-color:#6b2a2a;background:#241a1a} .tah .row.dim{opacity:.6}
  .tah .r1{display:flex;justify-content:space-between;gap:10px;align-items:center}
  .tah .r1 .nm{font-weight:700;min-width:0;overflow-wrap:anywhere} .tah .r1 .v{font-weight:800;color:var(--ac);white-space:nowrap;font-variant-numeric:tabular-nums}
  .tah .r2{font-size:12.5px;color:var(--mu);margin-top:3px;font-variant-numeric:tabular-nums} .tah .r2 b{font-weight:600}
  .tah .chips{display:flex;flex-wrap:wrap;gap:6px}
  .tah .chip{font-size:12px;color:var(--mu);background:var(--sf2);border-radius:999px;padding:3px 9px;font-variant-numeric:tabular-nums} .tah .chip b{font-weight:600}
  .tah .tag{display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:1px;background:var(--sf2);color:var(--mu)}
  .tah .tag.ok{background:#1f3328;color:var(--ok)} .tah .tag.warn{background:#3a3120;color:var(--warn)} .tah .tag.bad{background:#3a2222;color:var(--bad)}
  .tah .seg{display:flex;background:var(--sf);border:1px solid var(--ln);border-radius:9px;padding:3px;gap:3px}
  .tah .seg button{flex:1 1 auto;border:0;border-radius:7px;padding:7px 6px;font-size:13px;color:var(--mu);min-width:0;white-space:nowrap}
  .tah .seg button.on{background:var(--sf2);color:var(--ink);box-shadow:inset 0 0 0 1px var(--ln)}
  .tah .hero{display:flex;gap:14px;align-items:center;padding:14px;border-radius:12px;background:linear-gradient(135deg,#2a2416,#1d2023 70%);border:1px solid #4a3c1c}
  .tah .hero .big{font-size:28px;font-weight:800;color:var(--ac);font-variant-numeric:tabular-nums;line-height:1;letter-spacing:-.02em}
  .tah .hero .sub{font-size:13px;color:var(--mu);line-height:1.45}
  .tah .fg{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;align-items:center}
  .tah .fg label{font-size:13px} .tah .fg .h{font-size:11.5px;color:var(--mu);display:block}
  .tah .fg input.n{width:96px;text-align:right;font-variant-numeric:tabular-nums}
  .tah .acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  .tah a.go{display:inline-block;font-size:12px;font-weight:700;color:#141516!important;background:var(--ac);border-radius:999px;padding:4px 12px;text-decoration:none!important;white-space:nowrap}
  .tah a.go.red{background:var(--bad)} .tah a.go.grn{background:var(--ok)}
  .tah a.lnk{color:var(--bl)!important;font-size:12.5px}
  .tah table{width:100%;border-collapse:collapse}
  .tah table td,.tah table th{padding:6px 4px!important;border:0!important;border-bottom:1px solid var(--ln)!important;background:transparent!important;color:var(--ink)!important;
    font:12.5px/1.35 ${FONT}!important;font-variant-numeric:tabular-nums!important;text-align:left;vertical-align:top!important;height:auto!important}
  .tah table th:nth-child(even),.tah table td:nth-child(even){background:rgba(255,255,255,.045)!important}
  .tah table th{font-size:10.5px!important;font-weight:700!important;color:var(--mu)!important;text-transform:uppercase;letter-spacing:.05em}
  .tah table td:first-child,.tah table th:first-child{text-align:left}
  .tah table td.pos{color:var(--ok)!important} .tah table td.neg{color:var(--bad)!important} .tah table td.warn{color:var(--warn)!important}
  .tah tr.bzr{cursor:pointer} .tah tr.bzx>td{background:rgba(0,0,0,.18)!important;white-space:normal!important;padding:8px 6px!important}
  .tah .bzl>b{display:inline-block;margin:2px 0 4px;font-size:12px} .tah .bzl table{margin-bottom:8px} .tah .bzl a{color:#e2b04a!important;text-decoration:none!important} .tah table td .msg{font-size:11.5px;color:var(--mu)!important}
  .tah details summary{cursor:pointer;color:var(--mu);font-size:13px}
  .tah table.bt td,.tah table.bt th{padding:6px 3px!important} .tah table.bt td{vertical-align:middle!important} .tah table.bt td:first-child{min-width:96px}
  .tah details.gd{border-top:1px solid var(--ln);padding-top:9px} .tah details.gd>summary{font-size:14px;font-weight:700;color:var(--ink)}
  .tah details.gd>.msg{margin:8px 0 2px} .tah details.gd>details.gs{margin-left:10px}
  .tah details.gs{margin-top:8px} .tah details.gs>summary{font-size:13.5px;font-weight:600;color:var(--ac)}
  .tah .gb{display:flex;flex-direction:column;gap:8px;margin:8px 0 4px} .tah .gb .msg{color:var(--ink);line-height:1.5}
  .tah table.gl td{white-space:normal!important;font-size:12.5px!important} .tah table.gl td:first-child{width:34%;font-weight:600!important;color:var(--ac)!important}
  .tah .tah-hd .gi,.tmt .hd .gi,.ttp .hd .gi{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;font-size:17px;color:var(--mu)}
  .tah .pips{display:flex;gap:4px} .tah .pips i{flex:1;height:6px;border-radius:3px;background:var(--sf2)} .tah .pips i.on{background:var(--ok)} .tah .pips i.goal{box-shadow:inset 0 0 0 1px var(--ac)}
  .tah button.tool{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px 14px;border-radius:12px;background:var(--sf);border:1px solid var(--ln);min-width:0}
  .tah .tool .ic{font-size:24px;line-height:1;flex:none;width:30px;text-align:center}
  .tah div.tool{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border-radius:12px;background:var(--sf);border:1px solid var(--ln);min-width:0}
  .tah div.tool b{font-weight:900} .tah div.tool .seg{margin-top:8px} .tah div.tool .seg button{padding:6px 4px}
  .tah .tool .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px} .tah .tool b{font-size:15px}
  .tah .tool small{font-size:12.5px;color:var(--mu);font-weight:500;line-height:1.3;overflow-wrap:anywhere}
  .tah .tool .ch{color:var(--mu);font-size:20px;flex:none} .tah .tool.off{opacity:.5}
  .tah .tool .bd{font-style:normal;background:#e5534b;color:#fff;border-radius:10px;padding:2px 8px;font-size:12px;font-weight:700;flex:none}
  .tah button.setbtn{align-self:flex-start;color:var(--mu);font-size:13px}
  .tah .tos table td:first-child{color:var(--mu)!important;white-space:nowrap;font-weight:600!important}
  .tah .tos table td{text-align:left!important}
  .tah .keybox{display:flex;flex-wrap:wrap;gap:8px} .tah .keybox input{flex:1 1 180px;font-family:ui-monospace,Menlo,monospace;letter-spacing:.1em}
  .tah .tick{font-variant-numeric:tabular-nums}
  `;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  const hubBtn = document.createElement("button");
  hubBtn.id = "tah-btn"; hubBtn.type = "button"; hubBtn.setAttribute("aria-label", "Torn Addons menu");
  const ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="#e2b04a"><rect x="3" y="3" width="8" height="8" rx="2.2"/><rect x="13" y="3" width="8" height="8" rx="2.2" opacity=".75"/><rect x="3" y="13" width="8" height="8" rx="2.2" opacity=".75"/><rect x="13" y="13" width="8" height="8" rx="2.2"/></g></svg>`;
  document.body.appendChild(hubBtn);
  // Sit just under the green "FF" tab (FF Scouter) on the right edge, at the same size. Without it,
  // stay where it was last seen (or about a third of the way down).
  let ffEl = null, lastDock = HUB.LS.get("tah_dock2", null);
  function findFF() {
    if (ffEl && ffEl.isConnected) return ffEl;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.trim() === "FF" ? 1 : 3 });
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      for (let el = n.parentElement, k = 0; el && el !== document.body && k < 4; el = el.parentElement, k++) {
        if (getComputedStyle(el).position === "fixed") { const r = el.getBoundingClientRect(); if (r.width && r.width < 120 && r.right > innerWidth - 4) return (ffEl = el); }
      }
    }
    return null;
  }
  function dock() {
    const ff = lastDock ? null : findFF(), r = ff && ff.getBoundingClientRect();
    let d = lastDock;
    if (!lastDock && r && r.height) {
      d = { top: Math.round(r.bottom + 6), w: Math.round(r.width), h: Math.round(r.height), rad: getComputedStyle(ff).borderRadius || "" };
      if (!lastDock || JSON.stringify(d) !== JSON.stringify(lastDock)) { lastDock = d; HUB.LS.set("tah_dock2", d); }
    }
    hubBtn.classList.add("dock");
    // Fixed spot in the lower half of the screen, clear of the FF tab (only its size is copied).
    hubBtn.style.top = Math.round(innerHeight * 0.62) + "px";
    hubBtn.style.width = d ? d.w + "px" : ""; hubBtn.style.height = d ? d.h + "px" : "";
    hubBtn.style.borderRadius = d && d.rad && d.rad !== "0px" ? d.rad : "";
  }
  // Static: place it once. Look for the FF tab only until it has been found one time (up to 30 s), then
  // keep that spot for good, so the button never moves around under your thumb.
  dock();
  if (!lastDock) { let tries = 0; const t = setInterval(() => { dock(); if (lastDock || ++tries > 15) clearInterval(t); }, 2000); }
  function badgeTotal() { return mods.filter(enabled).reduce((n, m) => { try { return n + (Number(m.badge && m.badge()) || 0); } catch (e) { return n; } }, 0); }
  let hubBtnHTML = "";
  function updateHubBtn() { const n = badgeTotal(), h = ICON + (n ? `<i>${n > 99 ? "99+" : n}</i>` : ""); if (h !== hubBtnHTML) hubBtn.innerHTML = hubBtnHTML = h; } // only when it changes
  HUB.updateBadge = updateHubBtn;
  setInterval(updateHubBtn, 3000);

  const TOS = [["Data Storage", "No / Only locally (this browser)"], ["Data Sharing", "Nobody"],
    ["Purpose of Use", "Personal gain and competitive advantage (merit and nerve planning, trip planning, gym planning, bazaar pricing)"],
    ["Key Storage & Sharing", "Not stored / Not shared (saved only in this browser, sent only to api.torn.com)"], ["Key Access Level", "Limited (some tools work with Public)"]];
  const tosHTML = () => `<details class="tos"><summary>API key terms (ToS)</summary><table><tbody>${TOS.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</tbody></table>
    <p class="msg" style="margin-top:6px">The travel planner downloads public abroad stock from YATA (yata.yt), Prombot (api.prombot.co.uk) and your stock log on GitHub. The Bazaar helper asks weav3r.dev for other bazaars' prices by item ID only. Your key is never sent to any of them. No tool clicks, buys, travels or attacks for you: Fill buttons only type into Torn's boxes.</p></details>`;

  // ---------- Guide: how each tool works and what its numbers mean, in one place ----------
  // Menu → Settings → 📖 Guide (a drop-down per tool), or ⓘ in a tool's header for just that tool.
  const gP = t => `<p class="msg">${t}</p>`;
  const gT = rows => `<table class="gl"><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</tbody></table>`;
  const GUIDE = [
    { id: "start", icon: "👋", name: "Getting started",
      intro: "Tap the round button on the right edge of any Torn page to open this menu. Each row is a tool: the grey line under its name is its live status, and a red number means something needs you.",
      s: [
        ["Your API key", gP("Torn PDA hands the tools its own key. In a browser, paste a 16-character key from Torn → Settings → API Keys. A <b>Limited</b> key unlocks every tool; <b>Public</b> works for some parts.")
          + gP("The key is kept only in this browser and only sent to api.torn.com. YATA, Prombot, weav3r.dev, FF Scouter and GitHub never see it.")],
        ["What the tools never do", gP("No tool clicks, buys, attacks, travels, leases or lists anything for you. The shop and bazaar helpers only type a number into Torn's box; you press Torn's button.")],
        ["Reading the numbers", gT([["$900k", "$900,000. Money is rounded to keep it short; amounts under $10k are exact"], ["$1.1m", "$1,100,000"], ["Times", "Your phone's time, unless a tool says TCT (Torn time)"], ["—", "Not known, or doesn't apply"]])],
        ["API calls", gP("All tools share one queue and stay under 75 calls a minute. Torn allows 100 a minute per player, shared with Torn PDA. Settings → API use shows the last minute.")],
        ["Settings", gT([["Tools", "Switch a tool off. It stops completely after the page reloads"], ["Pop-ups", "⚡ Nerve full reminder: a banner when your nerve bar is full, checked at most every 5 minutes. Never in hospital, jail, flying or abroad"], ["Reminders", "🔑 GitHub token expires: the date your token for the stock and war logs runs out (GitHub → Settings → Developer settings → Personal access tokens). From a week before, one banner until you close it; set the new date after renewing"], ["ⓘ", "In a tool's header: opens that tool's part of this guide"]])],
      ] },
    { id: "merits", icon: "🏅", name: "Merit tracker",
      intro: "Finds the honors and medals you can still earn for merits, plans your nerve around them, tracks crime skills and suggests what to spend merits on. It also shows up on Torn's Awards page.",
      s: [
        ["Awards tab", gP("The tiles count the honors and medals you have, awards still to earn, ones at 75%+ and your goals; tap one to list them. The list next to Filters picks which awards show. Filters sorts them (ease, progress, least nerve, recent progress, most holders, name), hides event and legacy awards, and copies the list as CSV.")
          + gP("Tap an award for how to get it. ☆ makes it a goal: goals are listed first.")],
        ["Numbers on an award", gT([
          ["Big number", "Ease score, 0–100: 60% your progress plus 40% how common the award is. With no progress known it's 75% of the commonness score. Money awards lose 10 points; event awards score 0. Change the mix in ⚙"],
          ["% have", "Share of players who hold it"],
          ["120 / 500", "Your count from your personal stats against the requirement. If it reads the wrong stat, open the award and pick the right one under Wrong stat?"],
          ["▲ 12", "Progress since your first refresh today, or over the last few days"],
          ["⚡ 1.2k nerve", "Nerve still needed at your success rate (min = if every attempt succeeds), and the days of natural regen that is"],
          ["HAVE", "Earned, with the date"],
        ])],
        ["Tags", gT([["Passive", "Comes with time. Just keep playing"], ["Grind", "Repeat an action until you hit the number"], ["Money", "Mostly spending, buying or holding money"], ["Event", "Only during a yearly event or competition, or no longer available"], ["Legacy", "Old Crimes 1.0 award. Crimes 2.0 doesn't count toward it"]])],
        ["Nerve plan tab", gP("The big number is the days to earn every merit that nerve can buy, at your Nerve / day. Under it: merits by week 1, month 1 and so on.")
          + gP("The plan uses the least total nerve for every merit. Skill honors need many attempts at one crime anyway, and those count toward its category's medals and Total offenses too, so they're used for them. What's left goes on the cheapest crime per success. Then it orders those attempts so the quickest merits come first.")
          + gP("Crimes at skill 100 have nothing left to train, so medals are filled with crimes still under 100 first. What can only be done past 100 comes last and says so. This can cost more nerve; ⚙ → Past skill 100 → Least nerve turns it off.")
          + gT([
            ["Your nerve use", "Nerve a day all time, lately, and natural regen (1 every 5 minutes, 288 a day). Use plans with that number. Busts count as 5 nerve each"],
            ["Where the nerve goes", "Each crime's share of the plan. Off leaves a crime out; awards only that crime counts toward drop out too"],
            ["?", "Under 20 attempts at that crime: assumes every attempt succeeds and guesses its nerve cost, so expect more nerve"],
            ["The path", "Steps in order, grouped by week and month: the day you get there, attempts, nerve and running total. Go opens the crime. Tap an award's bubble for what it's for"],
          ])
          + gP("Each step picks the crime that earns merits for the least nerve. One attempt counts toward its offense category, Total offenses and its own skill, so overlapping awards come together. Nerve cost and success rate are your own once you've done 20+ attempts since an earlier refresh. Skill honors use your measured skill gain, which slows as skill rises, so those steps are rough.")],
        ["Crime skills tab", gP("Skill gain per attempt slows as skill rises. The tracker learns how fast from your own crimes (your all-time attempts against your recent gain) and uses that curve for attempts to skill 100, in skill honors and the Nerve plan.")
          + gP("Each crime's skill out of 100 from your personal stats, with attempts, success rate, nerve per attempt (the wiki's cheapest option until you've done 5) and skill gained per attempt. The honor line estimates attempts, nerve and days to skill 100: rough and usually low, since gains slow down. The last line says which missing medals the crime feeds; Go opens it. Numbers refresh every 6 hours or on Refresh.")],
        ["Merits tab", gP("Unspent merits come from Torn. When Torn doesn't give them, it's an estimate (awards held + merits bought − merits used): type the real number from Torn's Merits page and it stays corrected.")
          + gT([
            ["Focus", "Balanced, Fight, Crimes or Money: what each upgrade is worth to you. Balanced and Crimes put Nerve Bar first; Fight favours the four battle stat upgrades. Crime Experience only helps Crimes 1.0, so it's never suggested"],
            ["Main weapon", "Auto = the type you've landed the most finishing hits with"],
            ["Suggested buys", "Keeps buying the level with the most value per merit (level n costs n), so cheap early levels come first"],
            ["Pips", "Levels bought, out of 10"],
          ])],
        ["Settings (⚙)", gT([
          ["Nerve / day", "What the plan spends each day. Raise it if you use refills"],
          ["Estimate", "My success rate, or All succeed (the minimum)"],
          ["Past skill 100", "Last resort: crimes at skill 100 are only used when nothing under 100 counts. Least nerve: the cheapest crimes, whatever their skill"],
          ["Crimes to plan with", "Same as Off in Where the nerve goes"],
          ["Awards list", "Progress weight, the score with no progress known, the money penalty, and the player count behind % have"],
          ["Copy debug data", "Award wording and your stat names, to fix progress matching. No API key in it"],
        ])],
      ] },
    { id: "travel", icon: "✈️", name: "Travel planner",
      intro: "Finds the most profitable trips abroad, plans your day of flying, and learns when each foreign shop restocks. Abroad stock comes from YATA and Prombot, shared by other players' scripts; flight times from torntravel.com. Black Market prices (Bearer Bonds and other contraband, which change several times a day) come from Torn's own item list when it has them, re-read every 10 minutes; Settings shows whether they were found.",
      s: [
        ["Top line", gT([["In Torn, ✈ 32m to 🇲🇽", "Where you are, from Torn"], ["stock 4m", "Age of the abroad stock. A country only updates when a player who shares stock is there, so Refresh can't make it newer. Countries not seen for 20+ minutes are named; the planner allows for older stock"], ["Agency", "Opens Torn's travel agency"]])],
        ["Destinations", gP("The flag buttons pick countries on every tab; the time under each is the one-way flight. From ALL, tapping a country shows only it; tap more to add them, ALL to reset.")],
        ["Overview tab", gP("One row per country, best first. Tap a row for its shop.")
          + gT([
            ["$/hr", "Profit per hour of the round trip, comparable across countries"],
            ["$ a trip", "A full load's profit after market tax (and the ticket on a standard flight). With exports on: export + import"],
            ["costs", "Cash to bring"],
            ["Expect", "Profit counting the chance the main item is sold out when you land (Safe ranking)"],
            ["Tags", "Likely there, May sell out, Likely gone (at landing); Learning = not enough stock history yet; Wait ~Xm = wait at the shop for a restock; Low stock"],
          ])],
        ["A country's shop", gP("Stock outlook says whether the main item should still be there. 🔔 Alert when back on a sold-out item rings when fresh stock shows up (and sends a phone notification in Torn PDA).")
          + gT([
            ["Blue name", "In your plan. Tap a name for the Item Market"],
            ["2× $1.2m → +$300k", "Load, cash to bring and profit; then profit each"],
            ["Stock", "In stock now; out = sold out"],
            ["Restock", "Next expected restock (~ = irregular). Tap it for the stock chart: the last 36 hours, and how often it's in stock by hour. Under it, when sold out: when it's usually back, or, once that's passed, how long it's been out. \"Lately N of its last M restocks were gone within 5 min\" means restocks can come and go between the log's checks unseen"],
            ["Buy", "The abroad price"],
            ["Market", "Item Market: average of the 5 cheapest listings. With Sell through my bazaar on, bz = what it sells for in your bazaar instead, when that pays more than the market after its fee"],
            ["City", "What a shop back in Torn pays (no fee); — = no shop buys it. Bright = the better place to sell"],
            ["/hr", "That load's profit per hour"],
            ["Your 5 flower slots", "With the Flower / Toy Shop special: what fills them on any trip there. The rows above compare items on your other slots, so flowers don't look better just for getting 5 more"],
            ["hide", "Leaves the item out (unhide in ⚙)"],
          ])
          + gP("<b>Export</b> (Count exports on): buy on the Item Market, sell to this country's shop on the way out. Only listings cheaper than the shop pays count, so Market is your real average cost. Unchecked = a guess until you tap Refresh market prices, and isn't counted; neither is an export only one cheap listing pays for. Checked listings count for 5 minutes.")],
        ["Timing tab", gP("When to leave so the item is most likely there when you land, for the best two items per country: Leave now, Leave 3:40, In stock, You're here or Can't time yet. The % is measured on your log: of the past times it sold out, how often it was in stock that long after. That's often some way after the expected restock, since restocks come early or late. When something sells out within minutes and waiting makes it at least 10 points surer, it says to land early and <b>wait there</b>, for how long at most (Wait abroad in ⚙ is the limit), how long on average, and the odds with and without waiting. Land after restock: blank does this; a number lands that many minutes after the expected restock instead (below 0 = land early and wait). Alert me when it's time puts a banner on any Torn page (Departure alert lead in ⚙ sets how early) and adds the trip to the Plan. Times are estimates from your stock history.")],
        ["Hidden restock cycle", gP("Some items sell out within minutes of a restock (Xanax in Japan), so the stock log, which reads the stock every 2 minutes (every 5 until Dec 27), sees only some of their restocks and their timing looks random. When the gaps between the restocks it did see are whole multiples of one cycle (Japan Xanax: about 2h06m), the planner predicts the next restocks from the last one seen, with an error (±N min) measured on your log, and only as far ahead as that stays within 15 minutes (about 4 cycles). The Timing tab and the Plan then land you that error plus 3 minutes before the restock, to wait for it in the shop. When a restock is small and gone within about 2 minutes (Neumune Tablets in Switzerland: 3 at a time), someone else nearly always gets it first, so the Plan and the Timing tab leave it out.")],
        ["Plan tab", gP("Your trips from From until Fly until, back to back: the total, profit per hour of flying, time in the air and the most cash a trip needs. Last trip lands: In Torn = every trip is home by Fly until; Abroad = the last trip only has to land abroad by then (you fly home after, overnight say, and sell when you're back), so a long trip can end the day. The Timing tab's take-off times follow the same choice.")
          + gT([
            ["Each trip", "Leave → home, what to buy, profit (expected, with Safe ranking), $/hr and cost. Tap it for every item there"],
            ["Heads up", "The main item may be gone when you land, and the backup to buy instead"],
            ["Safer option", "A trip more likely to have stock: Switch plans the day around it, Undo goes back"],
            ["Alert set", "Timed to a Timing alert's restock; the rest of the day fits around it"],
            ["Left out", "Better items skipped because they're unlikely to be there, or because a restock is tiny and gone within a minute or two"],
            ["Amounts", "Never more than the biggest recent restock in your log, even when you have room for more"],
            ["🗑 Trash", "With ⚙ You bring set: trashing (or using) what you brought frees its slot, so the trip buys 1 more of its best item when that earns more than a new one costs (its market price, less what the shop pays if it sells it back). No line = keep it. Overview and Timing loads say (trash your …) when they count it"],
          ])
          + gP("Each trip only buys items at least <b>Plan: how sure</b> likely to be in stock when you land (or after a short wait), timed to restocks where an item has a pattern. The odds come from the log: how fast it's selling now, and how often it was in stock that long after selling out. The further ahead, the closer they get to the item's average, except for a trip timed to a steady restock (like Bearer Bonds): it keeps those odds, since you time each one from the latest sell-out when you go. Later take-off times are estimates.")
          + gP("Prices: opening the Plan looks up live Item Market prices (the average of the five cheapest listings) for what it buys, the best other trips and anything that would beat the plan at 10% over Torn's average, then plans again: up to 10 calls a round, at most 3 rounds, each item again after 15 minutes at the earliest. Anything not looked up uses Torn's market value, an average that trails the live price. The market fee is taken off either way. With Sell through my bazaar on it also asks weav3r.dev (item ID only, one at a time) for the cheapest listing in other players' bazaars, for the same items.")],
        ["In the foreign shop", gP("Only on the shop page. The shop helper follows the Plan tab's Buy here step: it outlines the planned items (Plan: buy N), shows a plan box at the top and can fill in the quantity; you still tap Torn's Buy. It reads the stock off the shelf first. When the plan waits for a restock, the box says how long and the item reads After restock: N. The top of the planner also lists your bazaar's sold-out items (from the Bazaar tool). With ⚙ You bring set, the box says whether to trash it first for 1 more of the plan, or keep it.")],
        ["Restock predictions", gP("With Learn stock trends on, the planner logs abroad stock every 10 minutes while a Torn page is open (10 days kept), and your GitHub stock log keeps logging while Torn is closed. Restocks can come at any minute (checked on 3,710 of them), not on quarter hours. Each item uses whichever source has predicted its restocks best: your log, Prombot, or RussianRob's community restock model. ⚙ → Stock trends shows the history and which feeds loaded.")],
        ["Log check", gP("The stock and war logs on GitHub check themselves after every run: readings missing in the last day, a country or feed that went quiet, runs that didn't save, a missing daily summary, restock predictions that got worse, and a war log that stopped or can't read. A problem that lasts about half an hour shows as one 📉 banner on any Torn page (looked up at most every 3 hours). Close it and it stays closed until something new goes wrong. ⚙ → Stock feeds shows the current state.")],
        ["Settings (⚙)", gT([
          ["Travel method", "Auto reads your perks: standard, airstrip, private (WLT) or business. Mailing Yourself Abroad = 25% shorter flights"],
          ["Carry capacity", "Auto = the method's base + your perks. Flower / Toy Shop special adds 5; Tourism Day doubles it. The special's 5 slots take only flowers (or plushies): every trip fills them with that country's best, so a country's item rows compare items on your other slots and show the 5 on their own line"],
          ["You bring", "Medical items you take abroad, in case you're hospitalized before you can shop. Since Torn's June 2026 travel change everything you take uses a travel slot, so trips plan that many fewer (in the shop, the page counts them). Weapons and armor you take use slots too: lower Carry capacity for those"],
          ["Max cash per trip", "What every trip may spend. Blank = no limit (in the shop abroad, your cash on hand)"],
          ["Market tax %", "Taken off Item Market sell prices"],
          ["Wait abroad", "How long a trip may wait at the shop for a restock, only for items your log predicts well. 0 = never"],
          ["Plan: how sure", "Each Plan trip only buys items at least this likely to be there (70% by default). If nothing is, the Plan takes the best of what's at least 50% likely and says so"],
          ["Safe ranking", "Rank trips by expected profit, counting the chance the main item is gone. Off = assume everything is in stock"],
          ["Count exports", "Add the best export to each trip"],
          ["Sell through my bazaar", "Value imports at what they'd sell for in your bazaar, with no market fee, when that pays more: like the Bazaar tool's Fill, the cheapest listing in other bazaars (weav3r.dev, seen in the last hour) or on the Item Market, minus your Undercut by. Looked up with the Plan's live prices and by Refresh market prices; until then your own listed price, if it's in your bazaar. Works with nothing listed or sold out"],
          ["Count shop sales", "Value an item at a Torn shop's price when that beats the market after tax"],
          ["Nikeh shop unlocked", "Off = value Nikeh items at market. Set from your education until you change it"],
          ["Only buy what's in stock", "Off = assume a full load is always there"],
          ["Timing follows plan hours", "Off = Timing also suggests take-offs outside your flying hours"],
          ["Item types, Hidden items", "Leave whole types or single items out"],
        ])],
      ] },
    { id: "jump", icon: "🏋️", name: "Gym",
      intro: "Train says which stat to train next for your build. Happy jump plans a jump (stack energy, raise happy, train it all at once) and prices it.",
      s: [
        ["Train tab", gP("Train next is the stat furthest behind your build's target. With Look ahead on, it plans the next days so each stat trains in the best gym it will have: the stat that gains least by waiting for better gyms goes first, and the ones that gain more wait for their jumps, unless they fall too far behind (Most behind target). So a stat whose dots rise soon can still go first when the others rise more later. The gain shown is against always training the stat furthest behind; each stat gets the same energy, only the order changes.")
          + gT([
            ["Of target", "Your stat against where your build wants it. Red = under 95%, green = on target"],
            ["Dots now", "That stat's gym gains in the best gym you have"],
            ["Next gym", "Its dots there. Under the table: energy and days until it opens (Torn wiki estimate; gym EXP comes from all energy, whatever you train)"],
            ["✓ / ✗", "Specialist gym rules: a stat (or pair) 25% above others. ✗ shows how much more it needs; they also need their standard gym unlocked"],
          ])],
        ["Builds", gT([["Baldr's ratio", "Main 100, its partner 78, the other two 70"], ["Hank's ratio", "Main 100, the other pair 78 each, the partner 22"], ["Balanced", "All four equal; no specialist gyms"]])
          + gP("Targets sit a little inside the specialist gyms' 25% rules, so a day's training never breaks them.")],
        ["Happy jump tab", gP("The top number is the jump's stat gain, against the same energy at your base happy, and the cost per extra point.")
          + gT([
            ["Best jump", "For the Xanax and Ecstasy you pick, tries every number of Erotic DVDs with the cheapest candy and energy drink that fit your booster cooldown, ranked by gain per $1m. Use this mix fills it in below. Assumes your booster cooldown starts empty"],
            ["Now", "Energy, the stat, drug and booster cooldowns and gym perks, from Torn"],
            ["Energy", "Full bar, From 0 or current, +250 per Xanax, drinks and other energy (capped at 1,000). A full bar + 4 Xanax is 1,150, so the 4th Xanax adds only 100: start from 0 (train your bar down first) or take 3"],
            ["Refill after the stack", "A points refill (30 points, once a day) fills your bar to its max, so it can't go on top of the stack. It's used right after training the stack, in the same 15-minute happy window. Refill = what it adds to the jump; a point = its cost per stat point; Xanax = a Xanax's cost per stat point trained at base happy, to compare; Normal day = the same refill at base happy"],
            ["Happy", "Base (your property's max) + happy boosts + other, ×2 with Ecstasy taken last"],
            ["Happy boosts", "Every item whose Torn text adds happy: candy, Erotic DVDs (+2,500) and other boosters. Drugs are left out: they share the drug cooldown with Ecstasy. The booster cooldown line turns red past your limit (Booster cooldown max in Best jump): boosters only go in while your cooldown is under it"],
            ["$/happy, $/energy, Cd", "Price per point and booster cooldown of each candy and drink"],
            ["Cost", "Market value of everything used"],
            ["Save to compare", "Keeps the setup above. Compare lists your saved setups with the current one (Now), worked out with today's prices: gain, cost and gain per $1m, best marked. A From 0 setup counts the bar you train first (at base happy). Load puts a setup back; ✕ removes it. Up to 6. Tap Compare to fold it away"],
            ["Steps", "What to take and when, with the OD insurance messages if you picked a cover"],
          ])
          + gP("Gains use Vladar's gym formula from the Torn community, with about half of each train's energy lost as happy: estimates. Candy and drink amounts come from Torn's item text. Xanax or Ecstasy rules out the Sports Science Lab gym.")],
        ["OD insurance", gP("Prices weav3r's overdose cover for the jump you set up. A Xanax OD ends the jump and wastes the Xanax taken so far. An Ecstasy OD empties your energy and happy, so it wastes the whole jump.")
          + gT([
            ["OD chance", "Chance of any overdose in this jump"],
            ["Xanax OD loses", "What an OD on the 1st, 2nd… Xanax wastes"],
            ["Average OD loss", "Each overdose's loss times its chance, added up"],
            ["Fee, Pays, Avg", "What a cover costs, what it pays, and what you get back on average minus the fee, at your odds"],
            ["Ecstasy cover size", "✓ = the size that pays about what's at risk"],
          ])
          + gP("Covers pay in Xanax and every size scales: 2× costs and pays twice as much. The odds are community estimates (2–3% a Xanax, 4–6% Ecstasy), cut by the faction Overdosing upgrade and halved in a 7* Nightclub; change them under Cover terms and odds.")],
        ["Settings", gT([["Build, Main stat", "What Train next aims for"], ["Highest gym unlocked", "Default: your active gym"], ["Progress to next gym", "Read from Torn's gym page when you open it; type to override"], ["Xanax a day", "For days to the next gym"], ["Look ahead", "Days to plan the order for, up to 365. 0 = off"], ["Most behind target", "A waiting stat trains anyway past this"]])],
      ] },
    { id: "isle", icon: "🏝️", name: "Island lease",
      intro: "Lists Private Islands for rent from Torn's rental market and compares them with your lease: cost per day, per happy, and on your happy jump. You lease on Torn yourself.",
      s: [
        ["An island's card", gT([
          ["4,525 happy", "The island's happy plus your staff"],
          ["$/day", "Rent + upkeep (the tenant pays it) + your staff. ~ = the island's base upkeep when Torn doesn't list it"],
          ["per happy/day", "Daily cost for each point of happy"],
          ["12 days · $2.8m", "Lease length and its total rent"],
          ["✈", "Has an airstrip. No ✈ = doesn't; ✈ ? = Torn's data didn't list its upgrades, so check it on the rental market"],
          ["vs yours", "Happy and $/day against your lease: better or worse on both, or what each extra happy costs a day"],
          ["Jump", "With Use my happy jump on: jump happy and stat gain on that island; vs yours = the extra gain and $ per extra stat point"],
        ])],
        ["Your staff", gP("Staff (butler, maid, guard, doctor, pilot) belong to you, not the island, so the staff you pick are added to every island to compare like for like. Your lease's happy from Torn already includes them; their daily cost is added. Upgrades like the airstrip or a pool come with each island and are in its listed happy.")
          + gP("Cheapest happy first lists staff steps by cost per extra happy, with running totals. From the Torn wiki; the Doctor and Pilot happy values are less certain. A pilot is needed to fly from an airstrip.")],
        ["Your lease", gP("Read from Torn. Under Edit, grey numbers are Torn's; type to change them. Days left are already paid for: a new lease doesn't refund them.")],
        ["Happy jump", gP("Each island's happy becomes your jump's base; your Gym jump adds its candy, Erotic DVDs and other happy, and Ecstasy doubles it all, so 500 more base happy is 1,000 more on the jump. Jump every (days) spreads the lease's daily cost over each jump. Best value = the cheapest island per extra stat point over yours.")],
        ["Sort and filters", gT([["Sort", "Most happy, $ per day, $ per happy, or $ per jump happy"], ["Airstrip only", "Hides islands known to have none"], ["Lease at least", "Days"], ["Most per day", "Rent + upkeep"], ["Happy at least", "With your staff"]])],
        ["🔔 Alert", gP("Off until you turn it on (say, when your lease is nearly up). While on, the rental market is checked every 15 minutes while a Torn page is open, and one banner on any Torn page lists the islands that match your filters (Most per day or Happy at least must be set), cheapest per happy first. × closes it for those islands; it only comes back for a listing it hasn't shown you. Turning the alert on again shows every match again.")],
      ] },
    { id: "baz", icon: "🏪", name: "Bazaar",
      intro: "Checks your bazaar against the market, guards your prices on Torn's bazaar pages, and logs your sales and what has sold out.",
      s: [
        ["Your bazaar", gT([
          ["Yours", "Your price. Red ⚠ = under the warn % of market value (a typo?). Amber = 5%+ above the lowest listing, so it may not sell"],
          ["Lowest", "The cheapest Item Market listing (Torn's data can be up to an hour old) or another player's bazaar seen by weav3r.dev in the last hour"],
          ["Set", "The exact price Fill types in: lowest − your undercut, or market value (Settings)"],
          ["▸ item", "Tap for its 5 cheapest bazaar and Item Market listings, with sellers. Faded = not seen in the last hour, so not used for Lowest"],
        ])],
        ["On Torn's bazaar pages", gP("On Manage and Add, each price box gets a Fill button with the Set price and turns red when a price is under the warn %. On Add, All N types the whole amount you hold into Qty. Fill and All only type; you press Torn's button. A banner warns if a listed item is underpriced.")
          + gT([["Lowest $31k", "The cheapest listing found (Manage looks up your listed items by itself)"], ["Mkt $15k", "Market value, when no lookup has been done or nothing was found (· none found)"], ["5 lowest", "Opens the item's 5 cheapest bazaars, with sellers, and Item Market listings. Looks the item up first if it hasn't been in the last 10 minutes"], ["Fill ▾ beside the box", "Where a line under the price box wouldn't fit (Manage on a phone: the item's menu has a fixed height, and the line pushed Torn's own buttons out of sight), Fill and ▾ (the 5 lowest) sit beside the box instead"], ["−$1 buttons", "In 5 lowest: that listing's price minus your Undercut by. Tap one to type it into the price box. Red = under your warn %"]])],
        ["Sales", gP("Read from your last 100 events (Torn's log has no entry for bazaar sales) and kept here for 30 days. Profit = sale price minus the cheapest abroad price the travel planner knows; — = not sold abroad.")
          + gT([["Fee saved", "What the Item Market's fee (Market tax % in the travel planner, 5%) would have taken from your bazaar sales, added up since your first logged sale. Bazaar sales pay no fee"]])],
        ["Sold out", gP("Items that sold out of your bazaar, since when, and where they're cheapest abroad. The travel planner shows them too, and with Sell through my bazaar on it values imports at what they sell for in bazaars.")],
        ["Settings and key", gT([["Set price to", "Lowest − your undercut, or market value"], ["Undercut by", "Dollars under a listing for Set, Fill and the 5 lowest buttons. Default $1"], ["Warn under", "% of market value for the red box and banner"], ["Other bazaars", "weav3r.dev; sends item IDs only, never your key"], ["Check every 10 minutes", "Warns on any page if something is underpriced and keeps sales current"]])
          + gP("Your bazaar and events need a Limited key; a Public key sees a copy of your bazaar up to ~3 days old.")],
      ] },
    { id: "mug", icon: "💰", name: "Mug finder",
      intro: "Finds players selling items worth at least your price each (or the items you pick) whose stats look like yours or less and who can be attacked now. What you pay lands on their hand, so after buying you can attack and mug some of it back. You buy and attack on Torn yourself.",
      s: [
        ["The table", gT([
          ["Seller", "Tap for their listings, the mug estimate, stats, faction and profile. 👕 = works at a clothing store (at 7★ its staff keep 75% of a mug)"],
          ["Selling", "What their items over your price each (or your items) add up to, at or under Price up to (% of market value). Only sellers with at least Min spend show"],
          ["Stats", "FF Scouter's estimate of their total battle stats, as a % of yours. ? = no estimate"],
          ["Seen", "now = online, idle, or how long since their last action. Offline sellers can't bank what you pay before you hit"],
          ["Buy · Hit", "Buy opens their bazaar in a new tab, Hit the attack page. You press Torn's buttons"],
        ])],
        ["The mug", gP("A mug takes 5–10% of their cash on hand (the higher end is rarer), plus 5% of that per Masterful Looting merit level (7.5–15% at 10). You have to win and choose Mug at the end, and an attack costs 25 energy.")
          + gP("Less comes back if they were mugged recently (what they held then stays protected for a while; new money isn't), work at a 7★ clothing store (75% less), or bank it or go to hospital before you hit. Their faction may hit back.")],
        ["Who shows", gP("Searched when you tap Refresh, through both Torn and weav3r.dev (which only has bazaars whose owners signed up there; asked with item IDs only, one at a time). Anything over a price: the open bazaars in Torn's bazaar directory (its weekly lists: top grossing, bulk, advanced items, busiest, most popular, trending, bargains, $1 sales); the first 20 within your stats limit are read, then the 15 items over your price listed most in them get weav3r's sellers too. These items: weav3r's sellers of each item (biggest first) and Torn's directory for each item.")
          + gP("Either way, up to 40 sellers within your stats limit (FF Scouter's estimates) get their profile and bazaar read from Torn, so prices and totals are Torn's. Tap a seller to see where they were found.")
          + gP("Only players who are Okay (not in hospital, jail, flying or abroad) are listed; the rest are counted under Not shown. Statuses change fast: Refresh just before you buy.")],
        ["Stats", gP("From FF Scouter: its cache on this phone if its script is installed, War Radar's saved estimates, or your FF Scouter key (shared with War Radar; only sent to ffscouter.com, along with the sellers' IDs). Your own total comes from Torn, or from Settings if you type one.")],
        ["API use", gP("Per search: 1 call for you, the directory (1 call, or 1 per item for These items), 1 per seller read (up to 40) and Torn's company list once a week. weav3r: up to 15 items (Anything) or 1 per item; FF Scouter: 1 or 2 calls.")],
      ] },
    { id: "armv", icon: "🛡️", name: "Gear value",
      intro: "Open an armor or weapon on the Item Market: each listing card gets its price per point under it, and the best of the cards shown (after Torn's armor, price or other filters) is outlined and named in a banner. The panel covers all listings. You buy on Torn yourself.",
      s: [
        ["Points", gT([
          ["Armor", "The armor number"],
          ["Weapons", "Damage + accuracy (default), or damage or accuracy only: pick in the panel"],
          ["$/pt", "Price ÷ points. Lowest = the most for your money"],
        ])],
        ["Panel", gT([
          ["Cheapest at each level", "Each row is the cheapest listing with more points than the row above. Listings that cost more for less are left out"],
          ["Over best", "What each extra point costs compared with the best $/pt listing (the orange row). Lower = more armor for the extra money"],
          ["Bonus", "For gear with bonuses. $/pt doesn't count the bonus"],
          ["Underpriced", "Listings well below their usual price: each is compared with the 8 listings nearest in points with the same bonus (by $/pt). 20% or more below shows here, and as a green −% on Torn's card. Listings nobody would buy (over twice the price of one with at least as many points) don't count toward the usual price. Needs 9+ comparable listings"],
          ["Upgrades for you (armor)", "The listings of this armor that would block more damage than the piece you wear in its slot, with the rest of your gear: how much more (+%) and the cost per +1%. Each row is cheaper than any that blocks as much. At most 8 rows: always the cheapest, the best value (highlighted) and the biggest upgrade, with the rest spread evenly between. Reads what you wear once (needs a Limited key), kept 10 minutes; same damage model as Best set and Upgrade"],
        ])],
        ["Bonus tab", gP("Pick Primary, Secondary, Melee or Armor, a bonus (armor: any bonus, or one) and an optional top price, then Find. The bonuses and the items each one appears on come from Torn's own list (kept 12 hours), so only items that can carry the bonus are read: one call per item, kept 10 minutes. Torn's API filters weapons by bonus; armor is read whole and filtered here. It ranks them by price ÷ bonus %. If Torn's list can't be read, the tab says so and falls back to the built-in weapon list (every item of the type) and armor worth $5m+ with any bonus. What the % means depends on the bonus (a chance for some, a strength for others), so compare within one bonus.")],
        ["Best set", gP("Type a budget for the whole set and tap Find. It picks the helmet, body, pants, gloves and boots that protect you most for that money, from the Item Market's listings now. Protection = armor × the share of damage covered, body part by body part. Hits to the head, throat or heart are critical and do 3.5× damage, chest, stomach and groin 2×, arms and legs 1×, hands and feet 0.7× (Torn wiki, from attack data). About 12% of hits are critical (more if the attacker has crit merits, education or an Expose weapon); the rest are spread by body area, or by your own counts from the Hits tab. Blocks = the share of all damage the set stops (an armor of 40 stops 40% of a hit it covers). Damage = the share of damage each piece covers on its own. Where two pieces cover the same part, only the better armor counts there, as in Torn. If a set costing at least 10% less gets 98% or more of that protection, a second button shows it. More money buys: for each slot, the cheapest listing that would block more than the set's piece, and how much over your budget the set would then be. Set bonuses aren't counted. ~ marks a typical coverage where Torn's item details had none. One call per armor item within 1.5× your budget (kept 10 minutes, also when you change pages), then up to 40 more for further pages of listings, only where a dearer listing could still change the answer, plus Torn's item list once a day. At most 75 calls a minute: if it needs more, the button shows how long it waits.")],
        ["Upgrade", gP("Reads the armor you're wearing from Torn and finds the one purchase within your limit that blocks the most extra damage, scored like Best set (damage by body part, the better armor where pieces overlap). Blocks = how much more of all damage you'd block, in % (an armor of 40 stops 40% of a hit it covers). Each step up is the cheapest purchase that beats every cheaper one; the orange row is the most extra blocking per $. Reading your gear is one call (v2/user/equipment), plus the same listing calls as Best set (further pages too), skipping items that couldn't beat what you wear.")],
        ["Hits", gP("Counts where hits land in your fights, from Torn's attack logs: your attacks and defends, and anyone else's hits in them. One call per fight, 100 fights per tap (newest first, then older ones), counts kept on this device; needs a Limited key. Attacking / Defending = hits on you in fights you started / were attacked in; Land = how many of their swings hit you. Best set and Upgrade use your counts once 200 hits are in: your crit rate from hits on you while defending (once 100; the players you pick to attack are usually weaker), and where hits land from all of them. Used = the share of hits each part gets in those tools now.")],
        ["API use", gP("Up to 10 calls when you open an armor or weapon (Torn's listings, page by page), at most once a minute per item; any key works. Each card's $/pt comes from the card's own price and stats, checked against those listings. Closing the banner keeps it closed for that item until you reload; More, or the menu, opens the panel.")],
      ] },
    { id: "open", icon: "🎁", name: "Open or sell",
      intro: "Is a pack, cache, box or wallet worth more opened than sold? Uses the odds Torn publishes (Rules → Odds disclosure) and Torn's market values. You open and sell on Torn yourself.",
      s: [
        ["The table", gT([
          ["Sell", "The item's market value, less the Item Market fee (the travel planner's Market tax %, 5%)"],
          ["Open", "What opening one gives on average: each item's chance × amount × market value, less the fee. Cash and points pay no fee; points at the points market's lowest price"],
          ["Gain", "Open − Sell for one item, and as a %. Green = opening pays on average. Sorted best first"],
          ["~", "Some contents have no market value, or their name didn't match Torn's item list, so Open is a little low. They show as — in the details"],
        ])],
        ["Details (tap a row)", gT([
          ["Beats selling", "For boxes with one item inside: how often that item is worth more than selling the box. A box can pay on average and still lose most of the time (an Armor Cache's red pieces are 1 in 100)"],
          ["Check live prices", "Looks up the cheapest Item Market listing of the box and of what's inside (the number = calls, one each; at most 13), then uses those for 15 minutes, marked live. Also shows what buying one to open makes. Weapons and armor inside keep Torn's market value: their cheapest listing is the worst quality"],
          ["Inside", "Each item's chance of at least one (×N = how many when it drops), what you'd keep for one after the market fee and what it adds to Open, biggest first. A box inside a box counts at whichever is worth more, opened or sold"],
        ])],
        ["Good to know", gP("Market value is Torn's average sale price, so it trails the live price: tap Check live prices before you decide. Weapons and armor from caches have random quality, so one result can be worth far more or less. Some clothing rarely sells, so its market value can be old. Keg of Beer counts about 79 glasses (1 in 80 uses finds it empty). Christmas Cracker: you win half the time; the loser loses 5% happy. Collectible Cache draws from the 50 least-circulated collectibles, read from Torn once a day.")],
        ["Not comparable", gP("Donator Pack, Lottery Voucher, Casino Pass, Resupply Box and the Arca Fortunae give things that can't be sold (donator days, lotto tickets, casino tokens, ammo, Halloween treats), so they're listed with what opening gives instead of a gain.")],
        ["Rewards", gP("What a referral reward (each time a player you referred reaches level 10, 20 … 100) and the monthly subscriber items are worth on average at today's prices. Packs among them count opened when that's worth more.")],
        ["API use", gP("Torn's item list (shared with the other tools, every 6 hours), the points market every hour and collectible circulation once a day (3 calls). Check live prices is 1 call per item.")],
      ] },
    { id: "stocks", icon: "📈", name: "Stock payouts",
      intro: "Every stock block you could buy, ranked by what it pays a year per $ at today's share prices and market values (like the community Stocks 3.0 sheet), with Torn's bank as a yardstick, and when your payouts are ready. You buy, sell and collect at the Stock Exchange yourself.",
      s: [
        ["The list", gT([
          ["Block", "MCS 2nd = MCS's second benefit block. Each next block takes twice the shares of the one before and pays the same, so it pays half as much per $. Blocks you hold are left out. Tap a row for what it pays, the shares, $ a day and how long it takes to pay for itself"],
          ["Cost", "That block's shares × today's price"],
          ["A year", "A year of its payouts ÷ Cost, best first. ≈ = valued at what buying it costs: energy and happy at the item picked in Settings (see Prices), nerve at a refill (30 points fills your nerve bar). Items count at their market value, points at the points market"],
          ["Total, Overall", "Buying every block from the top down to that row costs Total and pays Overall a year on it (the bank row not counted)"],
          ["🏦 Bank", "The term you lock your money for (Settings → Locked for; Best = the best rate now) at Torn's rate, +5% of it per Bank Interest merit and +10% more if you hold the bank stock, or at the rate you type in Settings for that term (used as typed). With In the bank set, its details say what your money makes, and the bank stock's row counts its +10% on that amount instead of a full $2b. Blocks below it pay less than the bank while it has room: up to $2b ($3b with a 10★ Oil Rig job), locked in for the term"],

        ])],
        ["Prices", gP("Energy and happy have no market price, so Settings prices each at an item that gives it: the item's whole price ÷ what it gives. Energy: Xanax (250, the default) or a Feathery Hotel Coupon (refills your energy bar, 150 for donators). Happy: an Erotic DVD (2,500, the default), an FHC (500), Xanax (75), or Jump mix: the candy and eDVDs set in Gym → Happy jump, their market value ÷ the happy they give (eDVD until you set some). Only payouts you can sell (on to start) leaves out the stocks that pay energy, nerve or happy (MCS, CBD, EVL), so the list only counts cash, items at their market value, and points. Xanax's price is mostly for its energy and an FHC's for its refill, so pricing happy with them makes happy stocks (EVL) look far better. The Stocks 3.0 sheet prices MCS's energy at an FHC, which puts MCS at the top.")],
        ["Good to know", gP("Payouts count as collected on time: they wait for you, and the next one doesn't start counting until you collect. Share prices move, and selling shares costs 0.1%. MCS pays for 10 blocks at most. Payouts with no market value yet (a random property, an ammo pack …) are named under the list.")],
        ["Yours", gP("Your blocks, when the next payout is due and what your shares are worth now. Ready = collect it at the Stock Exchange: payouts wait for you, and the next one doesn't start counting until you collect. A perk starts after you've held its shares for 7 days.")],
        ["Perks", gP("Stocks whose block gives a lasting perk (a discount, bank interest, free courses …) instead of payouts, with what one block costs. ✓ = yours.")],
        ["Alert", gP("Checks your stocks every 3 hours while Torn is open (1 call; once a day if you hold none) and shows one banner when a payout is ready. Closing it keeps it closed for those payouts.")],
        ["API use", gP("Opening: Torn's stock list (kept 15 minutes), your stocks and merits, Torn's bank rates (every 6 hours), the points market (hourly) and Torn's item list (shared, every 6 hours).")],
      ] },
    { id: "radar", icon: "🎯", name: "War Radar",
      intro: "A separate script for wars. On the war page, faction pages and enemy profiles it covers Torn's Status column with live timers, and adds alerts. It never attacks for you.",
      s: [
        ["Mode", gT([["Wars only", "Asleep until your faction has a war or one is coming: one check every 30 minutes. It wakes by itself and sleeps again after the war. While asleep, your faction's pages keep a small bar with War plan, for the Summary"], ["Always", "On all the time"], ["Off", "No calls at all"]])
          + gP("Switch it on the 🎯 row in this menu, or in the radar's ⚙.")],
        ["Status column", gT([["4:32", "In hospital, live countdown (red in the last minute)"], ["🇲🇽 18:02", "Flying to Mexico, lands in 18:02"], ["↩ 1h12", "Flying home, lands in 1h12"], ["🇯🇵", "In Japan"], ["J 3:10", "In jail"], ["ready", "Out and attackable"], ["~ or ?", "Landing time estimated from their last action, or not known"]])
          + gP("Landing times are estimates: the radar has to see them take off, then adds the flight time (airstrip time if they live on a Private Island). Profiles also show may leave early and revivable.")],
        ["Top bar", gP("Counts each side: ready, in hospital, away, jail and online, plus the war score and when it last checked.")],
        ["☆ watch and alerts", gP("☆ at the left edge watches an enemy (gold ★). Green ★ = starred automatically because they're online; it goes when they go offline. Tap a green ★ to keep it, a gold ★ to remove it.")
          + gP("With Alerts on, a banner and sound appear on any Torn page before someone leaves hospital or lands back in Torn (Seconds of warning), and when someone leaves hospital early (meds or a revive). Each alert can be Off, ★ watched or Every enemy. Alerts switch off after 3 hours.")
          + gP("💊3 next to an enemy = they've left hospital early 3 times (meds or a revive) in the last 14 days: likely to come back fast after a hit.")
          + gP("T / E next to an enemy = on your Targets / Enemies list in Torn, read every 30 minutes (needs a Limited key); the Hit list also shows your note on them. ⚙ says how many were read.")],
        ["War plan", gT([["War", "Online now: members online (any action in the last 6 minutes) at each check, as a 30-minute average or every check. Active per hour: members active in each past hour, from the hourly log, which goes back to the first day logged. In hospital / Away: how many members were in hospital, or traveling or abroad, at each check (from 1.13.0 on), to see their waves. Both factions, over the last 24 hours or everything logged"],
            ["Score", "Ranked wars: the score, your lead and the lead needed to win now. The needed lead starts at the war's target and, after 24 hours, drops 1% of that target every hour. Each side's score per hour over the last 3 hours, and at that pace who wins and about when. Chart: your lead (orange) against the lead needed either way (dashed); dotted = this pace ahead"],
            ["Plan", "Each faction's most and least active hours; best push time (the 3 hours with the most of us v the fewest of them); best turtle time (the 3 hours when we're most outnumbered: a time to sit in hospital so hits on you give them little); the next 12 hours, hour by hour"],
            ["Hit list", "Enemies in Torn and attackable now. Coming online: the ones most likely to come online in the next 2 hours first (% = share of logged days they were active then; ~17:00 = the next hour they're usually on), so a hit now has them come online in hospital. Fair fight: highest FF first (more respect per hit). Online ones last, greyed"],
            ["Enemy", "Their hours by member; sort by Stats, Level or Offline now"],
            ["Ours", "The same for your own faction; sort by Active now or Level. On top, the Revive list: your members in hospital who have revives turned on, soonest out first, with why and a link to their profile (you press Revive there). From the last check of your faction (every 2 minutes in a war)"],
            ["Coverage", "Both sides hour by hour, your thinnest hours, and who of yours is usually on then and in the push window"],
            ["Summary", "This war, or a finished one with data: saved in your repo, or one this phone logged (online hours, attacks or score). Older wars with no data aren't listed. Result, score and length. Yours: On h (hours active during the war), Hits, Chain (hits that counted toward a chain), +Resp (respect from your attacks), −Resp (respect lost when you were hit) and Net. Theirs: On h, and 💊 early exits. Score = each member's war score from Torn's war report, added once the war ends"],
            ["⚙ Settings", "The radar's settings, also opened by ⚙ in the bar"]])
          + gP("Summary hits, chain and respect come from your faction's attacks. That needs a Limited key and faction API access for your position (your leader sets it). They're read every 2 minutes during the war while Torn is open, and for a finished war when you open its Summary; they stay on this phone. Without access the Summary still shows hours, early exits and (after the war) Torn's war report.")
          + gP("Times: TCT (Torn time) or your time, in Settings, for every tab. During a war (or while one is coming) both factions are checked every 2 minutes on any Torn page, and around the clock by the always-on log; each check also shows when every member last did anything, so hours you're away fill in too. Numbers in Plan and Coverage = members usually active in that hour. Each member: brighter = more often active; off = their usual offline hours.")
          + gP("Next out: once a war has started, a small box at the bottom-left of any Torn page lists the 5 enemies leaving hospital soonest, with a countdown, stat estimate (or level) and Attack, plus how many are ready now. One box, updated in place, no sound. × closes it for the rest of that war; Next out in the War Radar bar brings it back. Hidden on the attack page and when nobody is in hospital. While it's open the enemy is checked every 30 seconds.")
          + gP("Sort: Stats = strongest first by FF Scouter's battle stat estimate (gold, e.g. 2.4b); members with no estimate follow by level (grey L90). Level = like Torn's faction page. Offline now = most likely offline right now first.")
          + gP("Always-on log (optional): a GitHub job checks both factions every 2 minutes around the clock with its own Public Only key, and the radar adds those hours, the score and early exits. When a war ends it's kept in the repo's wars folder with Torn's war report, for the Summary. Your repo is public, so anyone who finds it can see both factions' hours.")],
        ["Settings (⚙)", gT([["Times", "TCT or your time, for every tab"], ["Push / turtle reminder", "Off by default. Push, Turtle or Both: one banner on any Torn page the set Minutes before that window starts (it stays up to 10 minutes after). × keeps it closed for that window"], ["Enemy faction ID", "Blank = your current war"], ["Auto-★", "Star enemies who are online"], ["Check every", "Seconds between checks (15+): one call per faction"], ["FFScouter key", "Optional. Blank = estimates FF Scouter has already shown on this device (no calls). With the key you registered at ffscouter.com, the whole enemy faction is fetched at most every 6 hours. Only sent to ffscouter.com"], ["API key", "Not needed in Torn PDA; only sent to api.torn.com"]])],
      ] },
  ];
  const guideBody = g => (g.intro ? gP(g.intro) : "") + g.s.map(([h, t], i) => `<details class="gs" data-k="gs-${g.id}-${i}"><summary>${h}</summary><div class="gb">${t}</div></details>`).join("");
  const guideList = () => GUIDE.filter(g => g.id === "radar" ? document.documentElement.dataset.twr : g.id === "start" || mods.some(m => m.id === g.id));
  const guideCard = () => `<div class="card"><b>📖 Guide</b>${guideList().map(g => `<details class="gd" data-k="gd-${g.id}"><summary>${g.icon} ${esc(g.name)}</summary>${guideBody(g)}</details>`).join("")}</div>`;
  // One tool's guide over whatever is open; Back returns to it.
  function openGuide(id) {
    const g = GUIDE.find(x => x.id === id); if (!g) return;
    const old = document.getElementById("tah-guide"); if (old) old.remove();
    const el = document.createElement("div"); el.id = "tah-guide"; el.className = "tah";
    el.innerHTML = `<div class="tah-hd"><h2>${g.icon} ${esc(g.name)} <b>guide</b></h2><button type="button" data-a="gback">‹ Back</button></div><div class="tah-body">${guideBody(g)}</div>`;
    el.addEventListener("click", e => {
      if (!e.target.closest('[data-a="gback"]')) return;
      el.remove();
      if (!document.querySelector(".tah, .tmt.overlay, .ttp")) document.documentElement.style.overflow = "";
    });
    document.body.appendChild(el); document.documentElement.style.overflow = "hidden";
  }
  HUB.openGuide = openGuide;

  let showSettings = false;
  // War Radar is its own script; it keeps its settings in localStorage. This row shows whether your faction is at
  // war and switches the radar's mode (the radar picks it up at once from the "twr-mode" event).
  function radarRow() {
    if (!document.documentElement.dataset.twr) return ""; // War Radar 1.8.0+ not installed
    const c = LS.get("twr_cfg", {}) || {}, md = ["war", "always", "off"].includes(c.mode) ? c.mode : "war";
    const w = LS.get("twr_war", null), t = Date.now() / 1000;
    const live = !!(w && !w.none && w.enemy && w.enemy.id && (!w.end || w.end > t));
    const hm = x => { x = Math.max(0, x); const h = Math.floor(x / 3600), m = Math.floor(x % 3600 / 60); return h >= 24 ? Math.floor(h / 24) + "d " + h % 24 + "h" : h ? h + "h " + m + "m" : m + "m"; };
    const kind = live && w.kind ? w.kind[0].toUpperCase() + w.kind.slice(1) + " war" : "War";
    const warTxt = live ? `${kind} vs ${esc(w.enemy.name || "faction " + w.enemy.id)}${w.start > t ? ` starts in ${hm(w.start - t)}` : ""}` : "";
    const msg = md === "off" ? "Off: no checks at all"
      : md === "always" ? (warTxt ? warTxt + " · on" : "On all the time")
      : live ? warTxt + " · on" : "Asleep: no war right now";
    return `<div class="tool radar"><span class="ic">🎯</span><span class="tx"><b>War Radar</b><small>${msg}</small>
      <span class="seg" role="radiogroup" aria-label="War Radar">${[["war", "Wars only"], ["always", "Always"], ["off", "Off"]].map(([k, l]) => `<button type="button" data-a="twr" data-v="${k}" class="${md === k ? "on" : ""}" role="radio" aria-checked="${md === k}">${l}</button>`).join("")}</span></span></div>`;
  }
  // Each tool's status line. Some take a while (Travel plans the whole day), so the menu shows at once with the last ones
  // and they're filled in after, one tool at a time; read again after a minute or once you've opened that tool.
  const stC = {}; let stBusy = false;
  function fillStatus() {
    if (stBusy) return;
    const m = mods.find(x => enabled(x) && x.status && !(stC[x.id] && Date.now() - stC[x.id].t < 60e3)); if (!m) return;
    stBusy = true;
    setTimeout(() => {
      stBusy = false; if (!document.querySelector(".tah .tool")) return; // menu closed
      let st = ""; try { st = m.status() || ""; } catch (e) {}
      stC[m.id] = { t: Date.now(), st };
      const el = document.querySelector(`.tah .tool[data-id="${m.id}"] small`); if (el && !m.error) el.textContent = st || m.desc;
      fillStatus();
    }, 30);
  }
  function menuHTML() {
    const key = getKey(); fillStatus();
    const row = m => {
      const on = enabled(m), st = !on ? "Off" : (stC[m.id] && stC[m.id].st) || m.desc;
      const b = on && m.badge ? Number(m.badge()) || 0 : 0;
      return `<button type="button" class="tool ${on ? "" : "off"}" data-a="open" data-id="${m.id}"><span class="ic">${m.icon}</span><span class="tx"><b>${esc(m.name)}</b><small>${m.error ? "Error: " + esc(m.error) : esc(st || m.desc)}</small></span>${b ? `<i class="bd">${b}</i>` : `<span class="ch">›</span>`}</button>`;
    };
    return `${key ? "" : `<div class="card"><b>Add your API key</b><div class="keybox"><input id="tah-key" type="password" maxlength="16" placeholder="16-character API key" autocomplete="off"><button type="button" class="pri" data-a="savekey">Save</button></div>
        <p class="msg">Create one under Settings → API Keys in Torn. A Limited key unlocks every tool. Stored in this browser only, sent only to api.torn.com.</p>${tosHTML()}</div>`}
      <div class="list">${mods.map(row).join("")}${radarRow()}</div>
      <button type="button" class="setbtn" data-a="settings" aria-expanded="${showSettings}">${showSettings ? "Hide settings" : "Settings"}</button>
      ${showSettings ? `${guideCard()}<div class="card"><b>Tools</b><div class="fg">${mods.map(m => `<label for="tah-m-${m.id}">${m.icon} ${esc(m.name)}<span class="h">${esc(m.desc)}</span></label><input id="tah-m-${m.id}" type="checkbox" data-f="mod" data-id="${m.id}"${enabled(m) ? " checked" : ""}>`).join("")}</div></div>
      ${mods.some(m => m.id === "merits" && enabled(m)) ? `<div class="card"><b>Pop-ups</b><div class="fg"><label for="tah-nb">⚡ Nerve full reminder<span class="h">A banner when your nerve bar is full</span></label><input id="tah-nb" type="checkbox" data-f="nervebanner"${(LS.get("tmt_filters", {}) || {}).nerveBanner !== false ? " checked" : ""}></div></div>` : ""}
      <div class="card"><b>Reminders</b><div class="fg"><label for="tah-tok">🔑 GitHub token expires<span class="h">The token cron-job.org uses for the stock and war logs. One banner a week before.</span></label><input id="tah-tok" type="date" data-f="tokexp" value="${esc(LS.get("tah_tokexp", ""))}"></div></div>
      <div class="card"><b>API use</b><p class="msg">${HUB.usage()} calls in the last minute (these tools stay under 75 of Torn's 100).</p>${LS.full ? `<p class="msg err">This browser's storage for Torn is full, so some settings and saved data aren't being kept.</p>` : ""}
        ${key && !isPda() ? `<div class="acts"><button type="button" data-a="forgetkey">Forget my API key</button></div>` : ""}${key ? tosHTML() : ""}</div>
      <p class="msg">Torn Addons ${GM_VERSION}. No tool clicks, buys, attacks or travels for you.</p>` : ""}`;
  }
  // #106 The GitHub token on cron-job.org runs the stock and war logs; when it expires they stop. From a week before:
  // one banner, closed for good once closed (for that date).
  function tokenNag() {
    const d = String(LS.get("tah_tokexp", "") || ""), m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d);
    if (!m || LS.get("tah_tokexp_shut", "") === d) return banner("tokexp", null);
    const days = Math.ceil((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.now()) / 864e5);
    if (days > 7) return banner("tokexp", null);
    banner("tokexp", `<span class="t">🔑 ${days > 0 ? `Your GitHub token for the stock and war logs expires in <b>${days} day${days === 1 ? "" : "s"}</b>` : days === 0 ? "Your GitHub token for the stock and war logs <b>expires today</b>" : "Your GitHub token for the stock and war logs <b>has expired</b>: the logs have stopped"}.<small>Make a new one on GitHub, paste it into cron-job.org, then set the new date in Settings.</small></span>`,
      { onDismiss: () => LS.set("tah_tokexp_shut", d) });
  }
  const GM_VERSION = "1.96.0";
  function openMenu() {
    panel({ id: "menu", title: "Torn <b>Addons</b>", render: menuHTML,
      onAction(act, el) {
        if (act === "open") openTool(mods.find(x => x.id === el.dataset.id));
        else if (act === "settings") { showSettings = !showSettings; rerender("menu"); }
        else if (act === "savekey") { const v = document.getElementById("tah-key").value.trim(); if (v.length === 16) { setKey(v); location.reload(); } }
        else if (act === "forgetkey") { dropKey(); rerender("menu"); }
        else if (act === "twr") {
          const c = LS.get("twr_cfg", {}) || {}; c.mode = el.dataset.v; LS.set("twr_cfg", c);
          document.dispatchEvent(new Event("twr-mode"));
          rerender("menu"); setTimeout(() => rerender("menu"), 3000); // shows the war once the radar has checked
        }
      },
      onChange(f, el) { if (f === "nervebanner") { const fl = LS.get("tmt_filters", {}) || {}; fl.nerveBanner = el.checked; LS.set("tmt_filters", fl); window.dispatchEvent(new CustomEvent("tah-nerve-banner", { detail: el.checked })); }
        else if (f === "mod") { modOn[el.dataset.id] = el.checked; LS.set("tah_mods", modOn); rerender("menu"); }
        else if (f === "tokexp") { LS.set("tah_tokexp", el.value); tokenNag(); } },
    });
  }
  // Open a tool from the menu (or the daily plan); its Back button returns to the menu.
  function openTool(m) {
    if (!m) return;
    if (!enabled(m)) { modOn[m.id] = true; LS.set("tah_mods", modOn); try { m.init && m.init(); m.started = true; } catch (e) { m.error = e.message; } }
    closePanel(); if (stC[m.id]) stC[m.id].t = 0; // read its status line again after
    HUB._fromMenu = true;
    try { m.open(); } catch (e) { m.error = e.message; HUB._fromMenu = false; openMenu(); return; }
    HUB._fromMenu = false;
    if (m.sel) watchLegacy(m.sel);
  }
  // The three original tools draw their own screens: relabel their Close as Back, and reopen the menu when they close.
  function watchLegacy(sel) {
    const el = document.querySelector(sel); if (!el) return;
    const b = el.querySelector('[data-a="close"]'); if (b) b.textContent = "‹ Back";
    const obs = new MutationObserver(() => { if (!document.body.contains(el)) { obs.disconnect(); openMenu(); } });
    obs.observe(document.body, { childList: true });
  }
  hubBtn.addEventListener("click", openMenu);
  HUB.openMenu = openMenu;
  HUB.openTool = openTool;

  // ---------- Start every switched-on tool (each one fails on its own) ----------
  mods.forEach(m => {
    if (!enabled(m)) return;
    try { m.init && m.init(); m.started = true; } catch (e) { m.error = e.message; console.error("[Torn Addons] " + m.name, e); }
  });
  started = true;
  updateHubBtn();
  HUB.changed = () => { updateHubBtn(); rerender("menu"); };
  HUB.version = GM_VERSION;
  // Tools installed as their own scripts (the split build in split/) queue a start function in __tahQ, before or after
  // this runs. They get the hub without its key (they read their own Torn PDA key, or the stored one).
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const shared = Object.create(HUB, { PDA_KEY: { value: "" }, getKey: { value: undefined }, isPda: { value: undefined } });
  const join = fn => { try { fn(shared); } catch (e) { console.error("[Torn Addons] add-on", e); } };
  (Array.isArray(W.__tahQ) ? W.__tahQ : []).forEach(join);
  W.__tahQ = { push: join };
  setTimeout(tokenNag, 3000);
})();

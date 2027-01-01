// ==UserScript==
// @name         Torn Addons Core
// @namespace    torn-addons-alan
// @version      1.96.0
// @description  The base for the separate Torn Addons tools: API key, shared API budget, menu, Guide and Settings. Install it plus the tools you want.
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-core.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-core.user.js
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

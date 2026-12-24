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


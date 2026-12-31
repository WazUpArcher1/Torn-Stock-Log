// ==UserScript==
// @name         Torn Addons: Mug finder
// @namespace    torn-addons-alan
// @version      1.93.0
// @description  Bazaar sellers you can beat, to buy from and then mug. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-mug.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-mug.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Mug finder, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/65-mug.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.93.0";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Mug finder ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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

  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

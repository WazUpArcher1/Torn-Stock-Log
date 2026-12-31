// ==UserScript==
// @name         Torn Addons: Travel planner
// @namespace    torn-addons-alan
// @version      1.93.0
// @description  Best trips, a day plan, stock trends and the abroad shop helper. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-travel.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-travel.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Travel planner, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/30-travel.js by build.mjs; don't edit this file.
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
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Travel planner ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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


  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

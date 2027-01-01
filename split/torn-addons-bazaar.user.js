// ==UserScript==
// @name         Torn Addons: Bazaar
// @namespace    torn-addons-alan
// @version      1.93.1
// @description  Your bazaar against the market, price fill and typo guard, sales and what's sold out. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-bazaar.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-bazaar.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Bazaar, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/60-bazaar.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.93.1";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Bazaar ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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


  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

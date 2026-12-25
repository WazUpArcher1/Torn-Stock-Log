// ==UserScript==
// @name         Torn Addons: Gear value
// @namespace    torn-addons-alan
// @version      1.85.0
// @description  Price per armor, damage or accuracy point on the Item Market. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-gear.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-gear.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Gear value, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/70-gear.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.85.0";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Gear value ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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


  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

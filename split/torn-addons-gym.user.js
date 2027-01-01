// ==UserScript==
// @name         Torn Addons: Gym
// @namespace    torn-addons-alan
// @version      1.95.0
// @description  Which stat to train next, and happy jump planning. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-gym.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-gym.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Gym, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/40-gym.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.95.0";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Gym ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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


  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

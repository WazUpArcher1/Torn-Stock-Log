// ==UserScript==
// @name         Torn Addons: Island lease
// @namespace    torn-addons-alan
// @version      1.78.1
// @description  Private Islands for rent with an airstrip: cost per day and per happy. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-island.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-island.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Island lease, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/50-island.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.78.1";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Island lease ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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


  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

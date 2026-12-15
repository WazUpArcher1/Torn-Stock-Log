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
    const kindT = t => /^(Defensive|Armor)$/i.test(t || "") ? "armor" : /^(Primary|Secondary|Melee)$/i.test(t || "") ? "weapon" : "";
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
        const label = `${H.money(per(l))}/pt`;
        if (!g) { g = document.createElement("span"); g.className = "tah-pt"; card.appendChild(g); }
        if (g.textContent !== label) g.textContent = label;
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
    const parseMoney = v => { const m = String(v || "").replace(/[$,\s]/g, "").match(/^(\d*\.?\d+)([kmb]?)$/i); return m ? Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] || 1) : 0; };
    // Armor items with their slot and coverage: [{ id, name, mv, slot, cov, est }], from Torn's item list, kept a day.
    async function armorCat() {
      const c0 = H.LS.get("tah_armcat", null);
      if (c0 && Date.now() - c0.ts < 864e5 && c0.list && c0.list.length) return c0.list;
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
        list.push({ id: Number(i.id), name, mv: Number((i.value && i.value.market_price) || i.market_value || 0), slot, cov: full || COV0[slot], est: !full });
      });
      H.LS.set("tah_armcat", { ts: Date.now(), list });
      return list;
    }
    let SET = null; // { budget, busy, done, total, err, ts, best: { cost, val, picks: [...] }, n }
    const firstPage = {}; // id: { ts, L: [{ p, a }] }
    async function findSet(budget) {
      if (SET && SET.busy) return;
      SET = { budget, busy: true, done: 0, total: 0 }; H.rerender("armv");
      try {
        const cat = (await armorCat()).filter(x => x.mv > 0 && x.mv <= budget * 1.5).sort((x, y) => x.mv - y.mv).slice(0, 90);
        SET.total = cat.length; H.rerender("armv");
        const opts = { helmet: [], body: [], pants: [], gloves: [], boots: [] };
        for (const it of cat) {
          let L = cache[it.id] && Date.now() - cache[it.id].ts < 10 * 60e3 ? cache[it.id].L : firstPage[it.id] && Date.now() - firstPage[it.id].ts < 10 * 60e3 ? firstPage[it.id].L : null;
          if (!L) {
            try {
              const d = await H.api(`v2/market/${it.id}/itemmarket`, "low"), m = d && d.itemmarket;
              L = ((m && Array.isArray(m.listings)) ? m.listings : []).map(x => ({ p: Number(x.price) || 0, a: Number(((x.item_details || {}).stats || {}).armor) || 0 })).filter(l => l.p > 0 && l.a > 0);
              firstPage[it.id] = { ts: Date.now(), L };
            } catch (e) { L = []; }
          }
          // this item's useful listings: cheapest first, each with more armor than every cheaper one, within the budget
          let top = 0;
          L.filter(l => l.p <= budget).sort((x, y) => x.p - y.p || y.a - x.a).forEach(l => { if (l.a > top + 1e-9) { top = l.a; opts[it.slot].push({ cost: l.p, val: it.cov * l.a / 100, it, a: l.a }); } });
          SET.done++; H.rerender("armv");
        }
        // Combine slot by slot; keep only mixes no cheaper mix beats (exact for the best within the budget).
        const prune = xs => { const out = []; xs.sort((x, y) => x.cost - y.cost || y.val - x.val).forEach(x => { if (x.cost <= budget && (!out.length || x.val > out[out.length - 1].val + 1e-9)) out.push(x); }); return out; };
        let mix = [{ cost: 0, val: 0, picks: [] }];
        SLOTS.forEach(([sl]) => {
          const o = prune(opts[sl].slice());
          const next = mix.slice();
          mix.forEach(m => o.forEach(x => { if (m.cost + x.cost <= budget) next.push({ cost: m.cost + x.cost, val: m.val + x.val, picks: m.picks.concat([Object.assign({ slot: sl }, x)]) }); }));
          mix = prune(next);
        });
        SET.best = mix[mix.length - 1]; SET.ts = Date.now(); SET.n = Object.values(opts).reduce((t, x) => t + x.length, 0);
      } catch (e) { SET.err = e.message || "Couldn't read the listings."; }
      SET.busy = false; H.rerender("armv");
    }
    function setHTML() {
      const b = Number(st.budget) || 10e6;
      const top = `<div class="card"><div class="fg"><label for="armv-bud">Budget for the whole set</label><input id="armv-bud" type="text" inputmode="decimal" data-f="budget" value="${H.money(b)}"></div>
        <div class="acts" style="margin-top:8px"><button type="button" class="pri" data-a="findset"${SET && SET.busy ? " disabled" : ""}>${SET && SET.busy ? `Reading listings ${SET.done}/${SET.total || "…"}` : "Find the best set"}</button></div></div>`;
      if (!SET) return top + `<div class="card"><p class="msg">Picks the helmet, body, pants, gloves and boots that protect you most for your budget, from the Item Market's listings now.</p></div>`;
      if (SET.busy) return top;
      if (SET.err) return top + `<div class="card"><p class="msg err">${H.esc(SET.err)}</p></div>`;
      const B = SET.best;
      if (!B || !B.picks.length) return top + `<div class="card"><p class="msg">No armor listed within ${H.money(SET.budget)}.</p></div>`;
      const covSum = B.picks.reduce((t, x) => t + x.it.cov, 0), avg = covSum ? B.val * 100 / covSum : 0;
      const bySlot = Object.fromEntries(B.picks.map(x => [x.slot, x]));
      const url = it => `https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=${it.id}&itemName=${encodeURIComponent(it.name)}&itemType=Defensive`;
      const rows = SLOTS.map(([sl, lab]) => { const x = bySlot[sl];
        return x ? `<tr><td>${lab}</td><td>${H.esc(x.it.name)}</td><td>${x.a.toFixed(2)}</td><td>${px2(x.cost)}</td><td>${x.it.est ? "~" : ""}${x.it.cov.toFixed(1)}%</td><td><a class="go" href="${url(x.it)}">Go</a></td></tr>`
          : `<tr><td>${lab}</td><td class="msg" colspan="5">nothing (spend it elsewhere)</td></tr>`; }).join("");
      const ago = Math.max(0, Math.round((Date.now() - SET.ts) / 60e3));
      return top + `<div class="hero"><div class="big">${px2(B.cost)}</div><div class="sub">for <b>${Math.min(100, Math.round(covSum))}%</b> of hits covered${covSum > 100 ? " (pieces overlap)" : ""}, average armor <b>${avg.toFixed(1)}</b><br>budget ${H.money(SET.budget)} · ${SET.total} armor item${SET.total === 1 ? "" : "s"}, ${SET.n} listing${SET.n === 1 ? "" : "s"} · ${ago < 1 ? "just now" : ago + " min ago"}</div></div>
        <div class="card"><b>Best set</b><div style="overflow-x:auto"><table><thead><tr><th>Slot</th><th>Item</th><th>Armor</th><th>Price</th><th>Covers</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        ${B.picks.some(x => x.it.est) ? `<p class="msg">~ = typical coverage for that slot (Torn's item details had none).</p>` : ""}</div>`;
    }

    // ---------- Panel ----------
    function render() {
      const view = `<div class="card">${H.seg("view", st.view === "set" ? "set" : "list", [["list", "Listings"], ["set", "Best set"]])}</div>`;
      if (st.view === "set") return view + setHTML();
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
      return sel + hero + `<div class="card"><b>Cheapest at each ${arm ? "armor" : what(c)} level</b><div style="overflow-x:auto"><table><thead><tr>${arm ? "<th>Armor</th>" : "<th>Dmg</th><th>Acc</th>"}<th>Price</th><th>$/pt</th><th>Over best</th>${c.bon ? "<th>Bonus</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
    function open() {
      pid = pid || (kindOf(hashId()) ? hashId() : 0);
      H.panel({ id: "armv", title: "Gear <b>Value</b>", render, guide: "armv", refresh: () => pid && check(pid, true),
        onAction(act, el) {
          if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); lastHtml = ""; H.rerender("armv"); tag(); show(); }
          if (act === "findset") { const inp = document.getElementById("armv-bud"); const b = parseMoney(inp && inp.value) || Number(st.budget) || 10e6; st.budget = b; save(); findSet(b); }
        },
        onChange(f, el) {
          if (f === "item" && el.value) { pid = Number(el.value); H.rerender("armv"); check(pid); }
          if (f === "budget") { const b = parseMoney(el.value); if (b > 0) { st.budget = b; save(); } }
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


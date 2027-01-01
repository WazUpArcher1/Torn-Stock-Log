// ==UserScript==
// @name         Torn Addons: Stock payouts
// @namespace    torn-addons-alan
// @version      1.96.0
// @description  Which stock blocks pay the most per $, next to the bank. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-stocks.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-stocks.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Stock payouts, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/77-stocks.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.96.0";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Stock payouts ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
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

  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

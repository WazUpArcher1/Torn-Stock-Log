// ==UserScript==
// @name         Torn Addons: Stock payouts
// @namespace    torn-addons-alan
// @version      1.90.0
// @description  Which stocks pay the most per $ for their benefit block. Needs Torn Addons Core (or the all-in-one Torn Addons).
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
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.90.0";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Stock payouts ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
  // =====================================================================
  // Stock payouts: what each stock's benefit block pays per $ a year, at today's share prices and market values, and the
  // next block for stocks you hold (each one costs double). Your blocks, next payouts, and a banner when one is ready
  // to collect (the next one doesn't start counting until you collect). You buy, sell and collect at the Stock Exchange yourself.
  // =====================================================================
  HUB.add((function () {
    const H = HUB, EX = "https://www.torn.com/page.php?sid=stocks";
    const st = Object.assign({ alert: true }, H.LS.get("tah_stk", {}));
    const save = () => H.LS.set("tah_stk", st);
    let mkt = H.LS.get("tah_stk_mkt", null);   // { ts, s: [{ id, name, acr, price, type, freq, req, desc }] }
    let mine = H.LS.get("tah_stk_mine", null); // { ts, s: { id: { shares, ready, prog, freq } }, nerve }
    let idx = null, pts = H.LS.get("tah_pts", null), err = "", busy = false, openId = null;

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
    // One payout in $: cash; an item at its market value; points at the points market; energy, nerve and happy at what
    // buying them costs (≈): Xanax for energy (250 each), a nerve refill (30 points fills your nerve bar), an Erotic DVD (2,500 happy).
    function payout(desc) {
      const t = String(desc).trim().replace(/\.$/, ""), num = s => Number(String(s).replace(/,/g, "")) || 0; let m;
      if ((m = t.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(k|m|b|thousand|million|billion)?\b/i))) {
        const u = (m[2] || "").toLowerCase()[0]; return { v: num(m[1]) * ({ k: 1e3, t: 1e3, m: 1e6, b: 1e9 }[u] || 1), what: "cash" };
      }
      if ((m = t.match(/^([\d,]+)\s*(points?|energy|nerve|happy|happiness)\b/i))) {
        const n = num(m[1]), k = m[2].toLowerCase();
        if (/^point/.test(k)) return pts && pts.px ? { v: n * pts.px, what: `${H.fmt(n)} points` } : { v: 0, what: `${H.fmt(n)} points`, miss: true };
        if (k === "energy") { const x = item("Xanax"); return x && x.mv ? { v: n * x.mv / 250, what: `${H.fmt(n)} energy`, est: true } : { v: 0, what: `${H.fmt(n)} energy`, miss: true }; }
        if (k === "nerve") { const nb = mine && mine.nerve; return nb && pts && pts.px ? { v: n * 30 * pts.px / nb, what: `${H.fmt(n)} nerve`, est: true } : { v: 0, what: `${H.fmt(n)} nerve`, miss: true }; }
        const e = item("Erotic DVD"); return e && e.mv ? { v: n * e.mv / 2500, what: `${H.fmt(n)} happy`, est: true } : { v: 0, what: `${H.fmt(n)} happy`, miss: true };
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
        return { x, h, shares, own, active, p, capped, cost, perYear, roi: !capped && cost > 0 && perYear > 0 ? perYear / cost : 0,
          more: Math.max(0, x.req * (Math.pow(2, own + 1) - 1) - shares) };
      });
    }
    const pct = r => (r * 100 >= 10 ? Math.round(r * 100) : (r * 100).toFixed(1)) + "%";
    const days = n => n >= 365 ? `${(n / 365).toFixed(1)} years` : `${Math.round(n)} day${Math.round(n) === 1 ? "" : "s"}`;
    const readyOnes = () => rowsAll().filter(r => r.h && r.h.ready && r.active && r.own > 0);

    async function loadMarket(force) {
      if (!force && mkt && Date.now() - mkt.ts < 15 * 60e3) return;
      let s = [];
      try { s = readMarket(await H.api("torn/?selections=stocks", "low", "Stocks")); } catch (e) { if (e.code === 2 || e.code === -1) throw e; }
      if (!s.length) s = readMarket(await H.api("v2/torn/stocks", "low", "Stocks"));
      if (s.length) { mkt = { ts: Date.now(), s }; H.LS.set("tah_stk_mkt", mkt); }
    }
    async function loadMine() {
      const d = await H.api("user/?selections=stocks,bars", "low", "Stocks");
      mine = { ts: Date.now(), s: readMine(d), nerve: Number(d.nerve && d.nerve.maximum) || (mine && mine.nerve) || 0 };
      H.LS.set("tah_stk_mine", mine); notify();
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

    function detail(r) {
      const x = r.x, h = r.h;
      return `<div class="bzl"><p class="msg">${H.esc(x.name)}: <b>${H.esc(x.desc)}</b>${x.freq ? ` every ${days(x.freq)}` : ""}.${r.p && r.p.est ? " Valued at what buying it costs." : ""}${r.p && r.p.miss ? " No market value found for it." : ""}</p>
        <p class="msg">${r.own ? `You hold ${r.own} block${r.own === 1 ? "" : "s"} (${H.fmt(r.shares)} shares). ` : ""}${r.capped ? "Pays for 10 blocks at most, so no more." : `${r.own ? "Next block" : "One block"}: ${H.fmt(x.req * Math.pow(2, r.own))} shares at ${H.money(x.price)}${r.more && r.own ? ` (${H.fmt(r.more)} more needed)` : ""}. ${r.perYear ? `Pays for itself in ${days(r.cost / (r.perYear / 365))}.` : ""}`}</p>
        ${h && h.freq && r.own ? `<p class="msg">${h.ready ? `<b>Ready to collect</b> at the <a href="${EX}">Stock Exchange</a>.` : `Next payout in ${days(Math.max(0, h.freq - h.prog))}.`}</p>` : ""}</div>`;
    }
    function render() {
      if (!mkt) return err ? `<p class="msg err">${H.esc(err)}</p>` : `<p class="msg">${busy ? "Loading stocks…" : "Tap Refresh to load Torn's stocks."}</p>`;
      const R = rowsAll(), act = R.filter(r => r.active).sort((a, b) => b.roi - a.roi || a.cost - b.cost), pas = R.filter(r => !r.active).sort((a, b) => a.cost - b.cost);
      const best = act.find(r => r.roi > 0), ready = readyOnes(), held = R.filter(r => r.shares > 0).sort((a, b) => b.shares * b.x.price - a.shares * a.x.price);
      const tr = r => `<tr class="bzr" data-a="row" data-id="${r.x.id}"><td>${openId === r.x.id ? "▾" : "▸"} ${H.esc(r.x.acr)}${r.own ? ` ×${r.own}` : ""}</td>
        <td>${r.p && !r.p.miss ? `${r.p.est ? "≈" : ""}${H.money(r.p.v)}` : "—"}</td><td>${r.x.freq ? r.x.freq + "d" : "—"}</td><td>${r.capped ? "max" : H.money(r.cost)}</td>
        <td class="${r.roi > 0 ? "pos" : ""}">${r.roi > 0 ? pct(r.roi) : "—"}</td></tr>` + (openId === r.x.id ? `<tr class="bzx"><td colspan="5">${detail(r)}</td></tr>` : "");
      const pay = h => !h || !h.freq ? "—" : h.ready ? '<b style="color:var(--ok)">Ready</b>' : `in ${Math.max(0, h.freq - h.prog)}d`;
      return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}
        ${ready.length ? `<div class="card"><p class="msg"><b style="color:var(--ok)">Payout ready:</b> ${H.esc(ready.map(r => r.x.acr).join(", "))}. <a class="go grn" href="${EX}">Stock Exchange ›</a></p></div>` : ""}
        <div class="card">${best ? `<p class="msg">Best per $: <b>${H.esc(best.x.acr)}</b> ${pct(best.roi)} a year</p>` : ""}
          <div style="overflow-x:auto"><table><thead><tr><th>Stock</th><th>Pays</th><th>Every</th><th>Cost</th><th>A year</th></tr></thead><tbody>${act.map(tr).join("")}</tbody></table></div></div>
        ${held.length ? `<div class="card"><b>Yours</b><div style="overflow-x:auto"><table><thead><tr><th>Stock</th><th>Blocks</th><th>Payout</th><th>Worth</th></tr></thead><tbody>
          ${held.map(r => `<tr><td>${H.esc(r.x.acr)}</td><td>${r.own}</td><td>${r.active ? pay(r.h) : r.own ? (r.h && r.h.ready ? "Perk on" : `Perk in ${Math.max(0, (r.h ? r.h.freq - r.h.prog : 7))}d`) : "—"}</td><td>${H.money(r.shares * r.x.price)}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
        <div class="card"><details data-k="stkperks"><summary><b>Perks</b> <span class="msg">no payout</span></summary><div style="overflow-x:auto;margin-top:6px"><table><thead><tr><th>Stock</th><th>Perk</th><th>Cost</th></tr></thead><tbody>
          ${pas.map(r => `<tr><td>${H.esc(r.x.acr)}${r.own ? " ✓" : ""}</td><td>${H.esc(r.x.desc)}</td><td>${H.money(r.x.req * r.x.price)}</td></tr>`).join("")}</tbody></table></div></details></div>
        <div class="card"><details data-k="stkset"><summary><b>Settings</b></summary><div class="fg" style="margin-top:8px">
          <label for="tah-sa">Alert when a payout is ready<span class="h">One banner; closed stays closed</span></label><input id="tah-sa" type="checkbox" data-f="alert"${st.alert ? " checked" : ""}>
        </div></details></div>`;
    }

    return {
      id: "stocks", name: "Stock payouts", icon: "📈", desc: "Which stocks pay the most per $ for their benefit block",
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
          onAction(act, el) { if (act === "row") { const id = Number(el.dataset.id); openId = openId === id ? null : id; H.rerender("stocks"); } },
          onChange(f, el) { if (f === "alert") { st.alert = el.checked; save(); notify(); } } });
        load(false);
      },
      status() {
        try {
          if (!mkt) return "Which stocks pay the most per $ for their benefit block";
          if (!idx) { const a = H.LS.get("tah_items", null), b = H.LS.get("ttp_items", null), m = [a, b].filter(x => x && x.map).sort((x, y) => y.ts - x.ts)[0]; if (m) index(m.map); }
          const r = readyOnes(); if (r.length) return `Payout ready: ${r.map(x => x.x.acr).join(", ")}`;
          const best = rowsAll().filter(x => x.active && x.roi > 0).sort((a, b) => b.roi - a.roi)[0];
          return best ? `Best per $: ${best.x.acr} ${pct(best.roi)} a year` : "Which stocks pay the most per $ for their benefit block";
        } catch (e) { return "Which stocks pay the most per $ for their benefit block"; }
      },
    };
  })());

  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

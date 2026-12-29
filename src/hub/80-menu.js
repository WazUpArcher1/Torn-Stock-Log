  // ---------- Menu ----------
  const css = `
  #tah-btn{position:fixed;right:calc(12px + env(safe-area-inset-right,0px));bottom:calc(112px + env(safe-area-inset-bottom,0px));z-index:999990;
    width:48px;height:48px;padding:0;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;
    background:radial-gradient(circle at 35% 30%,#2c2f33,#17191b 70%)!important;border:1.5px solid #e2b04a;box-shadow:0 3px 12px rgba(0,0,0,.55),inset 0 0 0 3px rgba(226,176,74,.12)}
  #tah-btn svg{width:22px;height:22px;display:block}
  #tah-btn:active{transform:scale(.94)}
  #tah-btn.dock{right:0;bottom:auto;width:44px;height:40px;border-radius:10px 0 0 10px;border-right:0;box-shadow:0 2px 8px rgba(0,0,0,.5)}
  #tah-btn.dock svg{width:62%;height:62%} #tah-btn.dock i{top:-6px;right:auto;left:-6px;min-width:16px;height:16px;font-size:10px;line-height:16px;padding:0 4px}
  #tah-btn i{position:absolute;top:-4px;right:-4px;min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:#e5534b;color:#fff;
    font:700 11px/19px ${FONT};font-style:normal;text-align:center;box-shadow:0 0 0 2px #17191b}
  #tmt-btn,#ttp-btn,#tmda-btn{display:none!important}
  #tah-stack{position:fixed;left:calc(8px + env(safe-area-inset-left,0px));right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px));
    z-index:999989;display:flex;flex-direction:column;gap:6px;pointer-events:none}
  #tah-stack>*{pointer-events:auto}
  #tah-stack #tmt-nb,#tah-stack #ttp-shopbar,#tah-stack #ttp-depbar,#tah-stack #tmda-toasts{position:static!important;left:auto!important;right:auto!important;top:auto!important;bottom:auto!important;transform:none!important;width:auto!important}
  #tah-stack #tmda-toasts:empty{display:none}
  .tah-bn{display:flex;align-items:center;gap:10px;padding:9px 8px 9px 12px;border-radius:12px;background:#1d2023!important;border:1px solid #32373c;color:#eceae6!important;
    font:600 13px/1.35 ${FONT};box-shadow:0 4px 16px rgba(0,0,0,.5);text-align:left}
  .tah-bn.war{background:#2e1c1c!important;border-color:#6b2a2a} .tah-bn.loot{background:#1d2a1f!important;border-color:#2f5a3a}
  .tah-bn .t{flex:1;min-width:0;color:#eceae6!important} .tah-bn .t small{display:block;color:#a7adb4!important;font-weight:500}
  .tah-bn a{white-space:nowrap;background:#e2b04a!important;color:#141516!important;border-radius:999px;padding:5px 11px;text-decoration:none!important;font-weight:700;font-size:12px}
  .tah-bn.war a{background:#ff7b6b!important} .tah-bn.loot a{background:#6cc28e!important}
  .tah-bz{display:flex!important;flex-wrap:wrap;gap:4px 6px;align-items:center;margin-top:4px;font:600 11px/1.3 ${FONT}!important;color:#a7adb4!important;width:100%;flex:0 0 100%;min-width:0;box-sizing:border-box}
  .tah-bz.cmp{width:auto!important;flex:0 0 auto!important;flex-wrap:nowrap!important;margin:0 0 0 6px!important;gap:4px!important}
  .tah-bz .bad{color:#ff7b6b!important} .tah-bz button{font:700 11px ${FONT}!important;padding:3px 8px!important;border-radius:999px!important;border:0!important;background:#e2b04a!important;color:#141516!important;cursor:pointer;line-height:1.2!important;height:auto!important;width:auto!important}
  .tah details.cmpd{display:block} .tah details.cmpd>summary{font-size:14px;color:var(--ink)} .tah details.cmpd>summary .cv{float:right;color:var(--ac);font-weight:700}
  .tah button.cmpb{padding:3px 8px;font-size:12px;margin-left:4px} .tah table.cmp td{vertical-align:top}
  .tah button.bzput{padding:4px 8px;border-radius:999px;border:0;background:var(--ac);color:#141516;font-weight:700;font-size:12px;white-space:nowrap} .tah button.bzput.bad{background:var(--bad);color:#fff}
  .tah-bz button[data-tahlist]{background:#32373c!important;color:#eceae6!important}
  .tah-bz button,.tah-bzq button{touch-action:manipulation;position:relative;z-index:2}
  .tah-bzq{display:block!important;margin-top:6px;text-align:left}
  .tah-bzq button{font:700 11px ${FONT}!important;padding:3px 8px!important;border-radius:999px!important;border:0!important;background:#32373c!important;color:#eceae6!important;cursor:pointer;line-height:1.2!important;height:auto!important;width:auto!important;white-space:nowrap}
  .tah-bn-x{background:none!important;border:0;color:#9a9da3!important;font-size:15px;padding:4px 6px;cursor:pointer;line-height:1}

  .tah-best{outline:2px solid #e2b04a!important;outline-offset:-2px;border-radius:6px}
  .tah-pt{display:block!important;margin-top:2px;font:700 11.5px/1.3 ${FONT}!important;color:#9fd3ff!important;text-align:center}
  .tah-pt.b{color:#e2b04a!important}
  .tah-pt .dl{color:#5fd38d!important}
  .tah tr.hi td{color:var(--ac)!important;font-weight:700}
  .tah{--bg:#131516;--sf:#1d2023;--sf2:#262a2e;--ln:#32373c;--ink:#eceae6;--mu:#99a0a8;--ac:#e2b04a;--acd:#2e2716;--ok:#6cc28e;--warn:#e2b04a;--bad:#ff7b6b;--bl:#6db8ea;
    position:fixed;inset:0;z-index:999995;background:var(--bg);color:var(--ink);font:14px/1.45 ${FONT};display:flex;flex-direction:column;text-align:left;-webkit-text-size-adjust:100%;
    padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
  .tah *{box-sizing:border-box}
  .tah .tah-hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--ln);background:var(--sf)}
  .tah .tah-hd h2{margin:0;flex:1;font:800 17px/1.1 ${FONT};text-transform:uppercase;letter-spacing:.04em;color:var(--ink)} .tah .tah-hd h2 b{color:var(--ac)}
  .tah button{font:600 13px ${FONT};border-radius:6px;padding:7px 11px;border:1px solid var(--ln);background:transparent;color:var(--ink);cursor:pointer}
  .tah button.pri{background:var(--ac);border-color:var(--ac);color:#141516}
  .tah button:focus-visible,.tah a:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
  .tah .tah-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 12px 40px;display:flex;flex-direction:column;gap:12px}
  .tah .msg{margin:0;font-size:13px;color:var(--mu)} .tah .err{color:var(--bad)} .tah b{color:var(--ink)}
  .tah input,.tah select{font:14px ${FONT};color:var(--ink);background:var(--sf);border:1px solid var(--ln);border-radius:6px;padding:7px 9px;min-width:0}
  .tah .card{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .tah .card h3{margin:0;font-size:15px}
  .tah h3.sec{margin:4px 0 -4px;font-size:11px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.09em}
  .tah .list{display:flex;flex-direction:column;gap:8px}
  .tah .row{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px}
  .tah .row.hot{border-color:#6b2a2a;background:#241a1a} .tah .row.dim{opacity:.6}
  .tah .r1{display:flex;justify-content:space-between;gap:10px;align-items:center}
  .tah .r1 .nm{font-weight:700;min-width:0;overflow-wrap:anywhere} .tah .r1 .v{font-weight:800;color:var(--ac);white-space:nowrap;font-variant-numeric:tabular-nums}
  .tah .r2{font-size:12.5px;color:var(--mu);margin-top:3px;font-variant-numeric:tabular-nums} .tah .r2 b{font-weight:600}
  .tah .chips{display:flex;flex-wrap:wrap;gap:6px}
  .tah .chip{font-size:12px;color:var(--mu);background:var(--sf2);border-radius:999px;padding:3px 9px;font-variant-numeric:tabular-nums} .tah .chip b{font-weight:600}
  .tah .tag{display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:1px;background:var(--sf2);color:var(--mu)}
  .tah .tag.ok{background:#1f3328;color:var(--ok)} .tah .tag.warn{background:#3a3120;color:var(--warn)} .tah .tag.bad{background:#3a2222;color:var(--bad)}
  .tah .seg{display:flex;background:var(--sf);border:1px solid var(--ln);border-radius:9px;padding:3px;gap:3px}
  .tah .seg button{flex:1 1 auto;border:0;border-radius:7px;padding:7px 6px;font-size:13px;color:var(--mu);min-width:0;white-space:nowrap}
  .tah .seg button.on{background:var(--sf2);color:var(--ink);box-shadow:inset 0 0 0 1px var(--ln)}
  .tah .hero{display:flex;gap:14px;align-items:center;padding:14px;border-radius:12px;background:linear-gradient(135deg,#2a2416,#1d2023 70%);border:1px solid #4a3c1c}
  .tah .hero .big{font-size:28px;font-weight:800;color:var(--ac);font-variant-numeric:tabular-nums;line-height:1;letter-spacing:-.02em}
  .tah .hero .sub{font-size:13px;color:var(--mu);line-height:1.45}
  .tah .fg{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;align-items:center}
  .tah .fg label{font-size:13px} .tah .fg .h{font-size:11.5px;color:var(--mu);display:block}
  .tah .fg input.n{width:96px;text-align:right;font-variant-numeric:tabular-nums}
  .tah .acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  .tah a.go{display:inline-block;font-size:12px;font-weight:700;color:#141516!important;background:var(--ac);border-radius:999px;padding:4px 12px;text-decoration:none!important;white-space:nowrap}
  .tah a.go.red{background:var(--bad)} .tah a.go.grn{background:var(--ok)}
  .tah a.lnk{color:var(--bl)!important;font-size:12.5px}
  .tah table{width:100%;border-collapse:collapse}
  .tah table td,.tah table th{padding:6px 4px!important;border:0!important;border-bottom:1px solid var(--ln)!important;background:transparent!important;color:var(--ink)!important;
    font:12.5px/1.35 ${FONT}!important;font-variant-numeric:tabular-nums!important;text-align:left;vertical-align:top!important;height:auto!important}
  .tah table th:nth-child(even),.tah table td:nth-child(even){background:rgba(255,255,255,.045)!important}
  .tah table th{font-size:10.5px!important;font-weight:700!important;color:var(--mu)!important;text-transform:uppercase;letter-spacing:.05em}
  .tah table td:first-child,.tah table th:first-child{text-align:left}
  .tah table td.pos{color:var(--ok)!important} .tah table td.neg{color:var(--bad)!important} .tah table td.warn{color:var(--warn)!important}
  .tah tr.bzr{cursor:pointer} .tah tr.bzx>td{background:rgba(0,0,0,.18)!important;white-space:normal!important;padding:8px 6px!important}
  .tah .bzl>b{display:inline-block;margin:2px 0 4px;font-size:12px} .tah .bzl table{margin-bottom:8px} .tah .bzl a{color:#e2b04a!important;text-decoration:none!important} .tah table td .msg{font-size:11.5px;color:var(--mu)!important}
  .tah details summary{cursor:pointer;color:var(--mu);font-size:13px}
  .tah table.bt td,.tah table.bt th{padding:6px 3px!important} .tah table.bt td{vertical-align:middle!important} .tah table.bt td:first-child{min-width:96px}
  .tah details.gd{border-top:1px solid var(--ln);padding-top:9px} .tah details.gd>summary{font-size:14px;font-weight:700;color:var(--ink)}
  .tah details.gd>.msg{margin:8px 0 2px} .tah details.gd>details.gs{margin-left:10px}
  .tah details.gs{margin-top:8px} .tah details.gs>summary{font-size:13.5px;font-weight:600;color:var(--ac)}
  .tah .gb{display:flex;flex-direction:column;gap:8px;margin:8px 0 4px} .tah .gb .msg{color:var(--ink);line-height:1.5}
  .tah table.gl td{white-space:normal!important;font-size:12.5px!important} .tah table.gl td:first-child{width:34%;font-weight:600!important;color:var(--ac)!important}
  .tah .tah-hd .gi,.tmt .hd .gi,.ttp .hd .gi{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;font-size:17px;color:var(--mu)}
  .tah .pips{display:flex;gap:4px} .tah .pips i{flex:1;height:6px;border-radius:3px;background:var(--sf2)} .tah .pips i.on{background:var(--ok)} .tah .pips i.goal{box-shadow:inset 0 0 0 1px var(--ac)}
  .tah button.tool{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px 14px;border-radius:12px;background:var(--sf);border:1px solid var(--ln);min-width:0}
  .tah .tool .ic{font-size:24px;line-height:1;flex:none;width:30px;text-align:center}
  .tah div.tool{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border-radius:12px;background:var(--sf);border:1px solid var(--ln);min-width:0}
  .tah div.tool b{font-weight:900} .tah div.tool .seg{margin-top:8px} .tah div.tool .seg button{padding:6px 4px}
  .tah .tool .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px} .tah .tool b{font-size:15px}
  .tah .tool small{font-size:12.5px;color:var(--mu);font-weight:500;line-height:1.3;overflow-wrap:anywhere}
  .tah .tool .ch{color:var(--mu);font-size:20px;flex:none} .tah .tool.off{opacity:.5}
  .tah .tool .bd{font-style:normal;background:#e5534b;color:#fff;border-radius:10px;padding:2px 8px;font-size:12px;font-weight:700;flex:none}
  .tah button.setbtn{align-self:flex-start;color:var(--mu);font-size:13px}
  .tah .tos table td:first-child{color:var(--mu)!important;white-space:nowrap;font-weight:600!important}
  .tah .tos table td{text-align:left!important}
  .tah .keybox{display:flex;flex-wrap:wrap;gap:8px} .tah .keybox input{flex:1 1 180px;font-family:ui-monospace,Menlo,monospace;letter-spacing:.1em}
  .tah .tick{font-variant-numeric:tabular-nums}
  `;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  const hubBtn = document.createElement("button");
  hubBtn.id = "tah-btn"; hubBtn.type = "button"; hubBtn.setAttribute("aria-label", "Torn Addons menu");
  const ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="#e2b04a"><rect x="3" y="3" width="8" height="8" rx="2.2"/><rect x="13" y="3" width="8" height="8" rx="2.2" opacity=".75"/><rect x="3" y="13" width="8" height="8" rx="2.2" opacity=".75"/><rect x="13" y="13" width="8" height="8" rx="2.2"/></g></svg>`;
  document.body.appendChild(hubBtn);
  // Sit just under the green "FF" tab (FF Scouter) on the right edge, at the same size. Without it,
  // stay where it was last seen (or about a third of the way down).
  let ffEl = null, lastDock = HUB.LS.get("tah_dock2", null);
  function findFF() {
    if (ffEl && ffEl.isConnected) return ffEl;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.trim() === "FF" ? 1 : 3 });
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      for (let el = n.parentElement, k = 0; el && el !== document.body && k < 4; el = el.parentElement, k++) {
        if (getComputedStyle(el).position === "fixed") { const r = el.getBoundingClientRect(); if (r.width && r.width < 120 && r.right > innerWidth - 4) return (ffEl = el); }
      }
    }
    return null;
  }
  function dock() {
    const ff = lastDock ? null : findFF(), r = ff && ff.getBoundingClientRect();
    let d = lastDock;
    if (!lastDock && r && r.height) {
      d = { top: Math.round(r.bottom + 6), w: Math.round(r.width), h: Math.round(r.height), rad: getComputedStyle(ff).borderRadius || "" };
      if (!lastDock || JSON.stringify(d) !== JSON.stringify(lastDock)) { lastDock = d; HUB.LS.set("tah_dock2", d); }
    }
    hubBtn.classList.add("dock");
    // Fixed spot in the lower half of the screen, clear of the FF tab (only its size is copied).
    hubBtn.style.top = Math.round(innerHeight * 0.62) + "px";
    hubBtn.style.width = d ? d.w + "px" : ""; hubBtn.style.height = d ? d.h + "px" : "";
    hubBtn.style.borderRadius = d && d.rad && d.rad !== "0px" ? d.rad : "";
  }
  // Static: place it once. Look for the FF tab only until it has been found one time (up to 30 s), then
  // keep that spot for good, so the button never moves around under your thumb.
  dock();
  if (!lastDock) { let tries = 0; const t = setInterval(() => { dock(); if (lastDock || ++tries > 15) clearInterval(t); }, 2000); }
  function badgeTotal() { return mods.filter(enabled).reduce((n, m) => { try { return n + (Number(m.badge && m.badge()) || 0); } catch (e) { return n; } }, 0); }
  let hubBtnHTML = "";
  function updateHubBtn() { const n = badgeTotal(), h = ICON + (n ? `<i>${n > 99 ? "99+" : n}</i>` : ""); if (h !== hubBtnHTML) hubBtn.innerHTML = hubBtnHTML = h; } // only when it changes
  HUB.updateBadge = updateHubBtn;
  setInterval(updateHubBtn, 3000);

  const TOS = [["Data Storage", "No / Only locally (this browser)"], ["Data Sharing", "Nobody"],
    ["Purpose of Use", "Personal gain and competitive advantage (merit and nerve planning, trip planning, gym planning, bazaar pricing)"],
    ["Key Storage & Sharing", "Not stored / Not shared (saved only in this browser, sent only to api.torn.com)"], ["Key Access Level", "Limited (some tools work with Public)"]];
  const tosHTML = () => `<details class="tos"><summary>API key terms (ToS)</summary><table><tbody>${TOS.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</tbody></table>
    <p class="msg" style="margin-top:6px">The travel planner downloads public abroad stock from YATA (yata.yt), Prombot (api.prombot.co.uk) and your stock log on GitHub. The Bazaar helper asks weav3r.dev for other bazaars' prices by item ID only. Your key is never sent to any of them. No tool clicks, buys, travels or attacks for you: Fill buttons only type into Torn's boxes.</p></details>`;


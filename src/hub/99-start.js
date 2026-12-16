  // ---------- Start every switched-on tool (each one fails on its own) ----------
  mods.forEach(m => {
    if (!enabled(m)) return;
    try { m.init && m.init(); m.started = true; } catch (e) { m.error = e.message; console.error("[Torn Addons] " + m.name, e); }
  });
  started = true;
  updateHubBtn();
  HUB.changed = () => { updateHubBtn(); rerender("menu"); };
  HUB.version = GM_VERSION;
  // Tools installed as their own scripts (the split build in split/) queue a start function in __tahQ, before or after
  // this runs. They get the hub without its key (they read their own Torn PDA key, or the stored one).
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const shared = Object.create(HUB, { PDA_KEY: { value: "" }, getKey: { value: undefined }, isPda: { value: undefined } });
  const join = fn => { try { fn(shared); } catch (e) { console.error("[Torn Addons] add-on", e); } };
  (Array.isArray(W.__tahQ) ? W.__tahQ : []).forEach(join);
  W.__tahQ = { push: join };
  setTimeout(tokenNag, 3000);
})();

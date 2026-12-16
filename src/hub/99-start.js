  // ---------- Start every switched-on tool (each one fails on its own) ----------
  mods.forEach(m => {
    if (!enabled(m)) return;
    try { m.init && m.init(); m.started = true; } catch (e) { m.error = e.message; console.error("[Torn Addons] " + m.name, e); }
  });
  updateHubBtn();
  setTimeout(tokenNag, 3000);
})();

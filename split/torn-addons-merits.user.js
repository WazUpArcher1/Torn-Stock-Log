// ==UserScript==
// @name         Torn Addons: Merit tracker
// @namespace    torn-addons-alan
// @version      1.86.1
// @description  Awards you have and need, nerve plan, crime skills, merit spending. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-merits.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-merits.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Merit tracker, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/20-merit.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.86.1";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Merit tracker ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
  // =====================================================================
  // Merit tracker (was a separate script)
  // =====================================================================
  HUB.add({
    id: "merits", name: "Merit tracker", icon: "🏅", desc: "Awards you have and need, nerve plan, crime skills, merit spending",
    init() {
      (function () {
        "use strict";
        if (window.__tmtLoaded) return;
        window.__tmtLoaded = true;

        const VERSION = "3.1.3";
        const PDA_KEY = HUB.PDA_KEY;
        const LS = {
          get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
          set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { HUB.LS.full = Date.now(); } },
          del(k) { try { localStorage.removeItem(k); } catch (e) {} },
        };
        const getKey = HUB.getKey;

        // ---------- API ----------
        async function rawGet(url) { return HUB.fetchTorn(url, "normal"); } // shared API queue
        async function api(path) {
          const key = getKey(); if (!key) throw new Error("NOKEY");
          const d = await rawGet("https://api.torn.com/" + path + (path.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key) + "&comment=MeritTracker");
          if (d && d.error) {
            const c = d.error.code;
            const e = new Error("Torn API error " + c + ": " + d.error.error + (c === 2 ? ". Check your key." : c === 5 ? ". Too many requests; wait a minute." : c === 16 ? ". This needs a Limited access key." : ""));
            e.code = c; throw e;
          }
          return d;
        }

        // ---------- Helpers ----------
        const MEDAL_CAT = { ATK: "Combat", CMT: "Commitment", LVL: "Level", NTW: "Networth", CRM: "Crimes", OTR: "Other", HON: "Honor", RNK: "Rank" };
        const toList = o => !o ? [] : Array.isArray(o) ? o : Object.entries(o).map(([id, v]) => Object.assign({ id: +id }, v));
        const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
        const fmt = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 });
        const short = n => n >= 1e4 ? HUB.sig(n) : fmt(n);
        const pctTxt = p => p == null ? "—" : (p < 0.1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : Math.round(p)) + "%";
        const daysTxt = d => { if (d < 1) return Math.max(1, Math.round(d * 24)) + " h"; const n = d < 100 ? Math.round(d * 10) / 10 : Math.round(d); return n + (n === 1 ? " day" : " days"); };
        // Sort key for "least nerve": known amounts first (smallest first), then nerve-based but unknown, then everything else.
        const nerveKey = a => a.nerve && a.nerve.min != null ? nerveNeed(a.nerve) : a.nerve ? 1e15 : 1e16;
        const dateTxt = ts => ts ? new Date(ts * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";

        // Award id lists may be [1,2,3], [{id, timestamp}], or {id: …}. Returns Map(id -> timestamp|0).
        function awardedMap(ids, times) {
          const m = new Map();
          if (Array.isArray(ids)) ids.forEach((x, i) => {
            if (x && typeof x === "object") m.set(+x.id, +(x.timestamp || x.time || 0));
            else m.set(+x, Array.isArray(times) ? +(times[i] || 0) : 0);
          });
          else if (ids && typeof ids === "object") Object.entries(ids).forEach(([id, v]) => m.set(+id, +(typeof v === "number" ? v : (v && v.timestamp) || 0)));
          return m;
        }

        // First number in a requirement: handles "1,000", "$5,000,000", "10k", "2.5 million".
        function firstNum(s) {
          const m = s.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k|m|b|thousand|million|billion)?\b/i);
          if (!m) return null;
          const mult = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 }[(m[2] || "").toLowerCase()] || 1;
          return parseFloat(m[1]) * mult;
        }

        // ---------- #1 Progress: requirement text -> your personal stat ----------
        // Each rule: [pattern that must match, optional second pattern, how to read your current value, label]
        // Current values come from v1 personalstats (flat keys) and your profile.
        const P = k => c => c.ps ? c.ps[k] : undefined;
        const PROGRESS_RULES = [
          // Specific rules must come before general ones (first match wins).
          [/racing (skill|level)/, null, P("racingskill"), "Racing skill"],
          [/\blevel\b/, null, c => c.prof.level, "Level"],
          [/net ?worth/, null, P("networth"), "Networth"],
          [/donator/, null, P("daysbeendonator"), "Days as donator"],
          [/faction/, /\bdays?\b/, c => c.prof.faction && c.prof.faction.days_in_faction, "Days in faction"],
          [/\byears?\b/, /torn|age|old|play|live|been/, c => c.prof.age != null ? c.prof.age / 365 : undefined, "Years in Torn"],
          [/mexico/, null, P("mextravel"), "Trips to Mexico"],
          [/cayman/, null, P("caytravel"), "Trips to Cayman Islands"],
          [/canada/, null, P("cantravel"), "Trips to Canada"],
          [/hawaii/, null, P("hawtravel"), "Trips to Hawaii"],
          [/united kingdom|london|\buk\b/, null, P("lontravel"), "Trips to the UK"],
          [/argentina/, null, P("argtravel"), "Trips to Argentina"],
          [/switzerland|zurich/, null, P("switravel"), "Trips to Switzerland"],
          [/japan|tokyo/, null, P("japtravel"), "Trips to Japan"],
          [/china|beijing/, null, P("chitravel"), "Trips to China"],
          [/emirates|\buae\b|dubai/, null, P("dubtravel"), "Trips to the UAE"],
          [/south africa|johannesburg/, null, P("soutravel"), "Trips to South Africa"],
          [/abroad|overseas|import/, /item|bought|buy|purchas/, P("itemsboughtabroad"), "Items bought abroad"],
          [/abroad/, /win|won|attack/, P("attackswonabroad"), "Attacks won abroad"],
          [/travel|\bfly\b|flights?|trips?/, null, P("traveltimes"), "Trips abroad"],
          [/xanax/, null, P("xantaken"), "Xanax used"],
          [/ecstasy/, null, P("exttaken"), "Ecstasy used"],
          [/ketamine/, null, P("kettaken"), "Ketamine used"],
          [/\blsd\b/, null, P("lsdtaken"), "LSD used"],
          [/opium/, null, P("opitaken"), "Opium used"],
          [/shroom/, null, P("shrtaken"), "Shrooms used"],
          [/\bspeed\b/, /take|taken|use|dose/, P("spetaken"), "Speed used"],
          [/\bpcp\b/, null, P("pcptaken"), "PCP used"],
          [/vicodin/, null, P("victaken"), "Vicodin used"],
          [/cannabis/, null, P("cantaken"), "Cannabis used"],
          [/overdose/, null, P("overdosed"), "Overdoses"],
          [/drugs?/, null, P("drugsused"), "Drugs used"],
          [/rehab/, null, P("rehabs"), "Rehabs"],
          [/bail|buy .*out of jail|bought out/, null, P("peoplebought"), "People bailed"],
          [/bust/, null, P("peoplebusted"), "Jail busts"],
          [/revive/, null, P("revives"), "Revives"],
          [/bount/, /place/, P("bountiesplaced"), "Bounties placed"],
          [/bount/, null, P("bountiescollected"), "Bounties collected"],
          [/medical/, null, P("medicalitemsused"), "Medical items used"],
          [/blood/, null, P("bloodwithdrawn"), "Blood bags filled"],
          [/candy/, null, P("candyused"), "Candy used"],
          [/alcohol|booze|beer/, null, P("alcoholused"), "Alcohol used"],
          [/energy drink/, null, P("energydrinkused"), "Energy drinks used"],
          [/stat enhancer/, null, P("statenhancersused"), "Stat enhancers used"],
          [/\bbooks?\b/, null, P("booksread"), "Books read"],
          [/nerve refill/, null, P("nerverefills"), "Nerve refills"],
          [/refill/, null, P("refills"), "Energy refills"],
          [/dump/, /find|found/, P("dumpfinds"), "Dump finds"],
          [/\bfind|found\b/, /city|street|item/, P("cityfinds"), "City finds"],
          [/racing skill|racing level/, null, P("racingskill"), "Racing skill"],
          [/race/, /win|won/, P("raceswon"), "Races won"],
          [/race/, null, P("racesentered"), "Races entered"],
          [/mission/, null, P("missionscompleted"), "Missions completed"],
          [/critical/, null, P("attackcriticalhits"), "Critical hits"],
          [/one.?hit kill/, null, P("onehitkills"), "One-hit kills"],
          [/kill ?streak/, null, P("bestkillstreak"), "Best killstreak"],
          [/stealth/, null, P("attacksstealthed"), "Stealthed attacks"],
          [/unarmou?red/, null, P("unarmoredwon"), "Unarmored wins"],
          [/assist/, null, P("attacksassisted"), "Attack assists"],
          [/stalemate/, null, P("attacksdraw"), "Stalemates"],
          [/defend/, null, P("defendswon"), "Defends won"],
          [/mug/, null, P("moneymugged"), "Money mugged"],
          [/respect/, null, P("respectforfaction"), "Respect earned"],
          [/escape|run away|flee/, null, P("yourunaway"), "Escapes"],
          [/pistol/, null, P("pishits"), "Pistol finishing hits"],
          [/shotgun/, null, P("shohits"), "Shotgun finishing hits"],
          [/sub.?machine|\bsmg/, null, P("smghits"), "SMG finishing hits"],
          [/machine gun/, null, P("machits"), "Machine gun finishing hits"],
          [/rifle/, null, P("rifhits"), "Rifle finishing hits"],
          [/heavy artillery/, null, P("heahits"), "Heavy artillery finishing hits"],
          [/temporary|grenade/, null, P("grehits"), "Temporary weapon finishing hits"],
          [/piercing/, null, P("piehits"), "Piercing finishing hits"],
          [/slashing/, null, P("slahits"), "Slashing finishing hits"],
          [/clubbing/, null, P("axehits"), "Clubbing finishing hits"],
          [/mechanical/, null, P("chahits"), "Mechanical finishing hits"],
          [/hand.to.hand|fists|kicks?\b/, null, P("h2hhits"), "Hand-to-hand finishing hits"],
          [/damage/, null, P("attackdamage"), "Total damage"],
          [/attacks?|fights?|opponents?|defeat/, /win|won|defeat|beat/, P("attackswon"), "Attacks won"],
          // Faction (organized) crimes must come before the general "crimes" rule below.
          [/organi[sz]ed crimes?|faction crimes?|\boc\b/, null, P("organisedcrimes"), "Organized crimes"],
          [/vandal/, null, P("vandalism"), "Vandalism offenses"],
          [/theft/, null, P("theft"), "Theft offenses"],
          [/counterfeit/, null, P("counterfeiting"), "Counterfeiting offenses"],
          [/fraud/, null, P("fraud"), "Fraud offenses"],
          [/illicit/, null, P("illicitservices"), "Illicit services offenses"],
          [/cyber/, null, P("cybercrime"), "Cybercrime offenses"],
          [/extortion/, null, P("extortion"), "Extortion offenses"],
          [/illegal production/, null, P("illegalproduction"), "Illegal production offenses"],
          [/crimes?|offen[cs]es?/, null, P("criminaloffenses"), "Criminal offenses"],
          [/job points?/, null, P("jobpointsused"), "Job points used"],
          [/virus/, null, P("virusescoded"), "Viruses coded"],
          [/points?/, /sold|sell/, P("pointssold"), "Points sold"],
          [/points?/, /bought|buy/, P("pointsbought"), "Points bought"],
          [/merits?/, /bought|buy|purchas/, P("meritsbought"), "Merits bought"],
          [/auction/, /won|win/, P("auctionswon"), "Auctions won"],
          [/trades?\b/, null, P("trades"), "Trades"],
          [/items?/, /sent|send/, P("itemssent"), "Items sent"],
          [/\bawards?\b|honors and medals/, null, P("awards"), "Awards"],
        ];
        // ---------- Exact rules per award ID (built from real Torn data, Oct 2026) ----------
        // Every honor/medal up to these IDs is covered explicitly: listed here = tracked, not listed = no
        // progress bar (it isn't a simple count). Only awards newer than this use the keyword rules above.
        const KNOWN_MAX = { honor: 1387, medal: 376 };
        const STAT_LABELS = {};
        const ps = (k, label) => { if (!STAT_LABELS[k]) STAT_LABELS[k] = label; return { get: c => c.ps && c.ps[k], label, stat: k }; };
        // Your own fixes from "Wrong stat?" in a card: award key -> personal stat name, or "none".
        const overrides = LS.get("tmt_overrides", {});
        const saveOverrides = () => LS.set("tmt_overrides", overrides);
        const fn = (get, label, extra) => Object.assign({ get, label }, extra || {});
        const RULES = {};
        const def = (kind, ids, spec) => ids.forEach(id => { RULES[kind + id] = spec; });
        const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
        const H = (ids, spec) => def("honor", ids, spec), M = (ids, spec) => def("medal", ids, spec);
        const FINISH_KEYS = ["heahits", "machits", "rifhits", "smghits", "shohits", "pishits", "grehits", "piehits", "slahits", "axehits", "chahits", "h2hhits"];
        const RANKS = ["Beginner", "Inexperienced", "Rookie", "Novice", "Below Average", "Average", "Reasonable", "Above Average", "Competent", "Highly Competent", "Veteran", "Distinguished", "Highly Distinguished", "Professional", "Star", "Master", "Outstanding", "Celebrity", "Supreme", "Idolized", "Champion", "Heroic", "Legendary", "Elite", "Invincible"];
        const rankIndex = r => { if (!r) return undefined; const s = String(r); const m = RANKS.slice().sort((a, b) => b.length - a.length).find(n => s.startsWith(n)); return m ? RANKS.indexOf(m) + 1 : undefined; };
        const married = c => c.prof.married && c.prof.married.spouse_id ? Number(c.prof.married.duration) || 0 : 0;

        // Honors
        H([1], ps("cityfinds", "City finds"));
        H([3], ps("networthstockmarket", "Current stock market holdings ($)"));
        H([4, 164, 742], ps("jobpointsused", "Job points used"));
        H([7], ps("medicalitemsused", "Medical items used"));
        H([10], ps("networthbank", "Current city bank investment ($)"));
        H([11, 165], ps("traveltimes", "Trips abroad"));
        H([13, 18, 259, 264, 265], fn(c => c.prof.level, "Level"));
        H([15, 16, 17], ps("bestkillstreak", "Best killstreak"));
        H([20, 227], ps("attackcriticalhits", "Critical hits"));
        H([22], ps("defendswon", "Defends won"));
        H([23, 267], ps("revives", "Revives"));
        H([27], ps("attacksstealthed", "Stealthed attacks"));
        H([28], ps("chahits", "Mechanical finishing hits"));
        H([29], ps("cantaken", "Cannabis used")); H([30], ps("exttaken", "Ecstasy used")); H([31], ps("kettaken", "Ketamine used"));
        H([32], ps("lsdtaken", "LSD used")); H([33], ps("opitaken", "Opium used")); H([34], ps("shrtaken", "Shrooms used"));
        H([35], ps("spetaken", "Speed used")); H([36], ps("pcptaken", "PCP used")); H([37], ps("xantaken", "Xanax used")); H([38], ps("victaken", "Vicodin used"));
        H(range(39, 49), ps("attackswon", "Attacks won"));
        H([50, 51, 52], ps("huntingskill", "Hunting skill"));
        H([130], ps("argtravel", "Trips to Argentina")); H([131], ps("mextravel", "Trips to Mexico")); H([132], ps("dubtravel", "Trips to the UAE"));
        H([133], ps("hawtravel", "Trips to Hawaii")); H([134], ps("japtravel", "Trips to Japan")); H([135], ps("lontravel", "Trips to the UK"));
        H([136], ps("soutravel", "Trips to South Africa")); H([137], ps("switravel", "Trips to Switzerland")); H([138], ps("chitravel", "Trips to China"));
        H([139], ps("cantravel", "Trips to Canada")); H([272], ps("caytravel", "Trips to the Cayman Islands"));
        H([140, 151, 834, 836], ps("roundsfired", "Rounds fired"));
        H([141], ps("heahits", "Heavy artillery finishing hits")); H([142], ps("axehits", "Clubbing finishing hits"));
        H([143], ps("grehits", "Temporary weapon finishing hits")); H([144], ps("machits", "Machine gun finishing hits"));
        H([145], ps("pishits", "Pistol finishing hits")); H([146], ps("rifhits", "Rifle finishing hits"));
        H([147], ps("shohits", "Shotgun finishing hits")); H([148], ps("smghits", "SMG finishing hits"));
        H([149], ps("piehits", "Piercing finishing hits")); H([150], ps("slahits", "Slashing finishing hits"));
        H([515], ps("h2hhits", "Fist/kick finishing hits"));
        H([162, 163, 166], fn(married, "Days married"));
        H([216], ps("virusescoded", "Viruses coded"));
        H([228], fn(c => c.ps && Math.min(c.ps.attackswon, c.ps.defendswon), "Lower of attacks won / defends won"));
        H([229, 606, 614], ps("awards", "Total awards"));
        H([232], ps("bountiescollected", "Bounties collected"));
        H([236], ps("totalbountyreward", "Bounty money earned ($)"));
        H([238], ps("dumpfinds", "Dump finds"));
        H([239], ps("bazaarcustomers", "Bazaar customers"));
        H([240, 497, 498, 640], ps("defense", "Defense"));
        H([241, 629, 635, 638], ps("dexterity", "Dexterity"));
        H([242, 505, 506, 550], ps("speed", "Speed"));
        H([243, 643, 646, 647], ps("strength", "Strength"));
        H([245], fn(c => c.ps && c.ps.useractivity / 3600, "Hours active"));
        H([247], ps("largestmug", "Largest single mugging ($)"));
        H([248, 249, 250], ps("peoplebusted", "Jail busts"));
        H([251], ps("criminaloffenses", "Criminal offenses"));
        H([252], ps("peoplebought", "Bails"));
        H([266], ps("refills", "Energy refills")); H([566], ps("nerverefills", "Nerve refills")); H([334], ps("tokenrefills", "Casino token refills"));
        H([268], ps("pointssold", "Points sold"));
        H([270], fn(c => c.ps && (c.ps.attacksdraw || 0) + (c.ps.defendsstalemated || 0), "Stalemates"));
        H([271], ps("itemsdumped", "Items trashed"));
        H([273], ps("auctionswon", "Auctions won"));
        H([274], ps("raceswon", "Races won (all cars; this award needs them in one car)"));
        H([398, 418], ps("bloodwithdrawn", "Blood bags filled"));
        H([490], ps("attacksassisted", "Attack assists"));
        H([517], ps("onehitkills", "One-hit kills"));
        H([525], ps("endurance", "Endurance")); H([530], ps("intelligence", "Intelligence")); H([533], ps("manuallabor", "Manual labor"));
        H([844], fn(c => c.ps && Math.max(c.ps.manuallabor, c.ps.intelligence, c.ps.endurance), "Highest working stat"));
        H([527], fn(c => c.ps && c.ps.statenhancersused, "Stat enhancers used", { target: 1 }));
        H([534], ps("alcoholused", "Alcohol used")); H([537], ps("candyused", "Candy used"));
        H([538], ps("energydrinkused", "Energy drinks used")); H([539], ps("booksread", "Books read"));
        H([541, 542, 543], ps("itemsboughtabroad", "Items imported from abroad"));
        H([546], ps("stockpayouts", "Stock payouts"));
        H([549, 557, 567], fn(c => c.ps && c.ps.traveltime / 86400, "Days in the air"));
        H([552], ps("organisedcrimes", "Organized crimes"));
        H([571], ps("raceswon", "Races won")); H([572], ps("racingskill", "Racing skill")); H([581], ps("racingpointsearned", "Racing points"));
        H([601], ps("attackhits", "Hits"));
        H([611], fn(c => c.ps && Math.min(...FINISH_KEYS.map(k => c.ps[k] || 0)), "Lowest finishing-hit category", { target: 1000 }));
        H([636], ps("missioncreditsearned", "Mission credits earned"));
        H([651, 653, 656, 659], fn(c => Array.isArray(c.prof.education_completed) ? c.prof.education_completed.length : undefined, "Education courses completed"));
        // "Complete all classes in X": courses done in that subject, from Torn's course list.
        H(range(53, 64), { label: "Courses completed in this subject", custom: (c, a) => {
          const subj = (a.desc.match(/classes in (.+)$/i) || [])[1]; const e = subj && eduSubject(c, subj);
          return e ? { cur: e.done, target: e.total, label: `${e.name} courses completed` } : null; } });
        H([607, 244, 620], fn(c => c.perksCount, "Personal perks"));
        H([664], ps("contractscompleted", "Contracts completed"));
        H([679, 686, 687, 690, 694, 704, 708, 720, 721, 723], ps("totalstats", "Total battle stats"));
        H([740, 741, 786], ps("bestdamage", "Best single-hit damage"));
        H([763], ps("unarmoredwon", "Unarmored wins"));
        H([791, 793, 800], ps("specialammoused", "Special ammo used"));
        H([942], ps("hollowammoused", "Hollow point rounds used")); H([943], ps("piercingammoused", "Piercing rounds used"));
        H([944], ps("incendiaryammoused", "Incendiary rounds used")); H([945], ps("tracerammoused", "Tracer rounds used"));
        H([846], ps("attackswonabroad", "Attacks won abroad"));
        H([873], ps("bestactivestreak", "Best daily activity streak (days)"));
        H([903], ps("hospital", "Times hospitalized")); H([906], ps("jailed", "Times jailed"));
        H([1001, 1002, 1003, 1004], ps("attackdamage", "Total damage"));
        H([1005], ps("stockprofits", "Stock market profits ($)")); H([1006], ps("stocklosses", "Stock market losses ($)"));
        H([1014], ps("searchforcashskill", "Search for Cash skill")); H([1025], ps("bootleggingskill", "Bootlegging skill"));
        H([1029], ps("shopliftingskill", "Shoplifting skill")); H([1034], ps("graffitiskill", "Graffiti skill"));
        H([1053], ps("cardskimmingskill", "Card Skimming skill")); H([1064], ps("burglaryskill", "Burglary skill"));
        H([1078], ps("pickpocketingskill", "Pickpocketing skill")); H([1083], ps("hustlingskill", "Hustling skill"));
        H([1104], ps("disposalskill", "Disposal skill")); H([1118], ps("crackingskill", "Cracking skill"));
        H([1130], ps("forgeryskill", "Forgery skill")); H([1277], ps("scammingskill", "Scamming skill")); H([1374], ps("arsonskill", "Arson skill"));

        // Medals
        M(range(1, 25), fn(c => rankIndex(c.prof.rank), "Rank (step on the rank ladder)", { target: a => RANKS.indexOf(a.desc.replace(/^Reach the rank of /i, "").trim()) + 1 }));
        M([26, 27, 28, 29, 108, 109, 148, 149, 150, 151], fn(c => c.prof.faction && c.prof.faction.days_in_faction, "Days in current faction"));
        M([30, 31, 32, 33, 105, 106, 107], ps("peoplebusted", "Jail busts"));
        M(range(34, 53), fn(c => c.prof.level, "Level", { target: a => (a.id - 33) * 5 }));
        M([...range(74, 80), ...range(110, 116), ...range(156, 162)], fn(married, "Days married to your current spouse"));
        // Networth medals: reach the amount, then hold it for the stated days (tracked from daily readings).
        M([...range(89, 96), ...range(236, 241)], { label: "Networth", custom: (c, a) => {
          if (!c.ps || c.ps.networth == null) return null;
          const amount = firstNum(a.desc.replace(/^[^$]*/, "")), days = +((a.desc.match(/(\d+)\s*days/) || [])[1] || 0);
          if (!amount) return null;
          if (c.ps.networth < amount || !days) return { cur: c.ps.networth, target: amount, label: `Networth ($)${days ? `, then hold it ${days} days` : ""}` };
          return { cur: networthDaysHeld(amount), target: days, label: `Days held at $${short(amount)}+ (counted from the tracker's daily readings)`, days: true };
        } });
        M(range(174, 178), ps("attackswon", "Attacks won"));
        M(range(179, 183), ps("defendswon", "Defends won"));
        M(range(184, 186), ps("yourunaway", "Times you escaped"));
        M(range(187, 189), ps("theyrunaway", "Enemies who escaped from you"));
        M(range(190, 194), ps("bestkillstreak", "Best killstreak"));
        M(range(195, 197), ps("attackcriticalhits", "Critical hits"));
        M(range(198, 200), ps("medicalitemsused", "Medical items used"));
        M(range(201, 203), ps("bountiescollected", "Bounties collected"));
        M(range(204, 206), ps("cityfinds", "City finds"));
        M(range(207, 209), ps("traveltimes", "Trips abroad"));
        M(range(210, 214), ps("daysbeendonator", "Days as donator"));
        M(range(215, 224), ps("respectforfaction", "Respect earned for faction"));
        M(range(225, 235), fn(c => c.prof.age != null ? c.prof.age / 365 : undefined, "Years in Torn"));
        M(range(242, 256), ps("criminaloffenses", "Criminal offenses"));
        M(range(257, 271), ps("vandalism", "Vandalism offenses"));
        M(range(272, 286), ps("theft", "Theft offenses"));
        M(range(287, 301), ps("counterfeiting", "Counterfeiting offenses"));
        M(range(302, 316), ps("fraud", "Fraud offenses"));
        M(range(317, 331), ps("illicitservices", "Illicit services offenses"));
        M(range(332, 346), ps("cybercrime", "Cybercrime offenses"));
        M(range(347, 361), ps("extortion", "Extortion offenses"));
        M(range(362, 376), ps("illegalproduction", "Illegal production offenses"));

        // ---------- Nerve: crimes, rates and what each award needs ----------
        // Every Crimes 2.0 crime, its offense category (checked against real stats: Theft = Search for Cash +
        // Shoplifting + Pickpocketing, etc.), its skill stat and its page. "def" = nerve per attempt from the
        // Torn wiki for the cheapest repeatable option, used until your own history gives a measured cost.
        const NERVE_PER_DAY = 288; // natural regen: 1 nerve every 5 minutes
        const CRIMES = {
          1: { k: "sfc", name: "Search for Cash", cat: "theft", skill: "searchforcashskill", route: "searchforcash", def: 2 },
          2: { k: "bootleg", name: "Bootlegging", cat: "counterfeiting", skill: "bootleggingskill", route: "bootlegging", def: 2 },
          3: { k: "graffiti", name: "Graffiti", cat: "vandalism", skill: "graffitiskill", route: "graffiti", def: 3 },
          4: { k: "shoplift", name: "Shoplifting", cat: "theft", skill: "shopliftingskill", route: "shoplifting", def: 4 },
          5: { k: "pickpocket", name: "Pickpocketing", cat: "theft", skill: "pickpocketingskill", route: "pickpocketing", def: 5 },
          6: { k: "cardskim", name: "Card Skimming", cat: "fraud", skill: "cardskimmingskill", route: "cardskimming", def: 6 },
          7: { k: "burglary", name: "Burglary", cat: "theft", skill: "burglaryskill", route: "burglary", def: 6 },
          8: { k: "hustle", name: "Hustling", cat: "fraud", skill: "hustlingskill", route: "hustling", def: 2 },
          9: { k: "disposal", name: "Disposal", cat: "illicitservices", skill: "disposalskill", route: "disposal", def: 6 },
          10: { k: "cracking", name: "Cracking", cat: "cybercrime", skill: "crackingskill", route: "cracking", def: 5 },
          11: { k: "forgery", name: "Forgery", cat: "counterfeiting", skill: "forgeryskill", route: "forgery", def: 5 },
          12: { k: "scamming", name: "Scamming", cat: "fraud", skill: "scammingskill", route: "scamming", def: 10 },
          13: { k: "arson", name: "Arson", cat: null, skill: "arsonskill", route: "arson", def: 10 },
        };
        const CRIME_IDS = Object.fromEntries(Object.entries(CRIMES).map(([id, c]) => [id, c.name]));
        const CRIME_URL = r => "https://www.torn.com/loader.php?sid=crimes#/" + r;
        const JAIL_URL = "https://www.torn.com/jailview.php";
        const CAT_NAME = { theft: "Theft", vandalism: "Vandalism", counterfeiting: "Counterfeiting", fraud: "Fraud", illicitservices: "Illicit Services", cybercrime: "Cybercrime" };
        const BUST_NERVE = 5;
        // def = rough nerve per attempt (forum guides) for crimes you haven't done 5 times; your own cost replaces it after that.
        const MIN_ATTEMPTS_FOR_RATE = 20;

        // Award -> the counter it needs (offense categories, total offenses, busts, crime skills).
        const NERVE = {};
        const nv = (kind, ids, counter) => ids.forEach(id => { NERVE[kind + id] = { counter }; });
        nv("honor", [251], "criminaloffenses");
        nv("medal", range(242, 256), "criminaloffenses");
        nv("medal", range(272, 286), "theft");
        nv("medal", range(257, 271), "vandalism");
        nv("medal", range(287, 301), "counterfeiting");
        nv("medal", range(302, 316), "fraud");
        nv("medal", range(317, 331), "illicitservices");
        nv("medal", range(332, 346), "cybercrime");
        nv("honor", [248, 249, 250], "peoplebusted");
        nv("medal", [30, 31, 32, 33, 105, 106, 107], "peoplebusted");
        const SKILL_HONOR = { 1014: 1, 1025: 2, 1029: 4, 1034: 3, 1053: 6, 1064: 7, 1078: 5, 1083: 8, 1104: 9, 1118: 10, 1130: 11, 1277: 12, 1374: 13 };
        Object.entries(SKILL_HONOR).forEach(([hid, cid]) => { NERVE["honor" + hid] = { counter: "skill:" + CRIMES[cid].k, skill: true }; });
        const NERVE_UNKNOWN = {};
        [...range(347, 361)].forEach(id => { NERVE_UNKNOWN["medal" + id] = "No current crime counts as Extortion, so this can't be progressed right now."; });
        [...range(362, 376)].forEach(id => { NERVE_UNKNOWN["medal" + id] = "No current crime counts as Illegal Production, so this can't be progressed right now."; });
        NERVE_UNKNOWN.honor552 = "Organized crimes don't use your nerve.";

        // Per-crime stats for all 13 crimes (13 calls, cached 6 h), plus snapshots over time so rates can follow
        // your skill: recent success rate and skill gain are used once you've done 20+ attempts since a snapshot.
        async function loadRates(ctx, hH, hM, force) {
          let cache = LS.get("tmt_crimes13", null);
          // Your offense count and crime skills right now: if they moved since the crime stats were read, read those again
          // too, so skill, attempts and success rates all describe the same moment (a stale attempt count next to a fresh
          // skill made the skill gain, and so the plan, jump around between opens).
          const ps1 = ctx.ps || {}, sig = (Number(ps1.criminaloffenses) || 0) + "|" + Object.values(CRIMES).map(c => Number(ps1[c.skill]) || 0).join(",");
          if (force || !cache || Date.now() - cache.ts > 216e5 || cache.sig !== sig) {
            const crimes = {}, old = (cache && cache.crimes) || {};
            let ok = true, missed = 0;
            const readOne = async id => {
              if (!ok) return;
              try {
                const d = await api("v2/user/" + id + "/crimes");
                const c = d.crimes || d, at = c.attempts || {};
                crimes[id] = { success: Number(at.success) || 0, total: Number(at.total) || 0, nerve: Number(c.nerve_spent) || 0, skill: c.skill != null ? Number(c.skill) : undefined };
              } catch (e) { if (e.code === 2 || e.code === 5 || e.code === 16) { ok = false; return; } if (old[id]) crimes[id] = old[id]; missed++; }
            };
            // The first on its own (a key that can't read them stops here), then the rest together.
            const ids = Object.keys(CRIMES); await readOne(ids[0]); await Promise.all(ids.slice(1).map(readOne));
            // a crime that couldn't be read keeps its last numbers (instead of dropping out of the plan until the next read)
            // "retry": read again next time, up to 3 times (a crime Torn never answers for would cost 13 calls on every open)
            const tries = missed ? (cache && cache.want === sig ? Number(cache.tries) || 0 : 0) + 1 : 0;
            if (ok || !cache) { cache = { ts: Date.now(), crimes, sig: missed && tries < 3 ? "retry" : sig, want: sig, tries }; LS.set("tmt_crimes13", cache); }
          }
          const crimes = cache.crimes || {};
          const ps0 = ctx.ps || {};
          // Snapshot history: [t, {id: [success, total, nerve, skill]}], one every 6 h at most, 30 days kept.
          let hist = LS.get("tmt_crime_hist", []).filter(h => cache.ts - h.t < 30 * 864e5);
          const snap = {};
          // Skill: Torn's crime stats give it with decimals, your personal stats may give a whole number; the decimals win
          // when they agree (a whole number moves too seldom to measure gains over a few dozen attempts).
          const skillOf = (c, x) => { const pv = Number(ps0[c.skill]) || 0, cv = x && x.skill != null ? Number(x.skill) : NaN;
            return cv % 1 && (!pv || (cv >= pv - 0.01 && cv < pv + 1)) ? cv : pv || (cv > 0 ? cv : 0); };
          Object.entries(CRIMES).forEach(([id, c]) => { const x = crimes[id]; if (x) snap[id] = [x.success, x.total, x.nerve, skillOf(c, x)]; });
          if (!hist.length || cache.ts - hist[hist.length - 1].t > 216e5) { hist.push({ t: cache.ts, c: snap }); LS.set("tmt_crime_hist", hist.slice(-120)); }
          const model = {};
          Object.entries(CRIMES).forEach(([id, c]) => {
            const x = crimes[id] || { success: 0, total: 0, nerve: 0 };
            const skill = skillOf(c, x);
            const per = x.total >= 5 && x.nerve > 0 ? x.nerve / x.total : (c.def || null);
            let rate = x.total >= MIN_ATTEMPTS_FOR_RATE && x.success > 0 ? x.success / x.total : null, rateSrc = rate ? "all-time" : null;
            let gain = x.total >= MIN_ATTEMPTS_FOR_RATE && skill > 1 ? (skill - 1) / x.total : null, gainSrc = gain ? "all-time" : null, gainR = null, sMid = null, dS = 0;
            // Recent success rate: since the newest snapshot 20+ attempts back. Recent skill gain: since the newest snapshot
            // far enough back for the skill to have moved measurably (1+ point when both readings have decimals, else 5+)
            // over 50+ attempts. Before Dec 19 it used the same 20 attempts, and a stretch like that, whose skill moved by a
            // whole-number tick or hardly at all, made skill honors jump (Pay Dirt: from next up to day 150 between opens).
            let rateDone = false, gainDone = false;
            for (let i = hist.length - 1; i >= 0 && !(rateDone && gainDone); i--) {
              const b = hist[i].c[id]; if (!b) continue;
              const dT = x.total - b[1], d = skill - b[3];
              if (!rateDone && dT >= MIN_ATTEMPTS_FOR_RATE) { rateDone = true; if (x.success - b[0] > 0) { rate = (x.success - b[0]) / dT; rateSrc = "recent"; } }
              if (!gainDone && dT >= 50 && d >= (skill % 1 && b[3] % 1 ? 1 : 5)) { gainDone = true; gain = d / dT; gainSrc = "recent"; gainR = gain; sMid = (skill + b[3]) / 2; dS = d; }
            }
            model[c.k] = { id: +id, k: c.k, name: c.name, cat: c.cat, route: c.route, skill, per, measured: x.total >= 5 && x.nerve > 0, rate, rateSrc, gain, gainSrc, gainR, sMid, dS, total: x.total, success: x.success, nerve: x.nerve };
          });
          // #68 Skill gain slows as skill rises: gain per attempt = g·e^(−k·skill). k from your crimes: the k that makes
          // your all-time attempts fit both your skill and your recent gain; the median over your crimes.
          const ks = [];
          Object.values(model).forEach(m => {
            if (!m.gainR || m.dS < 1 || m.skill < 10 || m.skill >= 100 || m.total < 100) return;
            const sk = m.skill, sm = m.sMid, g = m.gainR, T = m.total;
            const f = k => k < 1e-9 ? (sk - 1) / g : (Math.exp(k * (sk - sm)) - Math.exp(k * (1 - sm))) / (k * g);
            if (T >= f(0)) { ks.push(0); return; }
            let lo = 0, hi = 0.3;
            if (T <= f(hi)) { ks.push(hi); return; }
            for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (f(mid) > T) lo = mid; else hi = mid; }
            ks.push((lo + hi) / 2);
          });
          ks.sort((p, q) => p - q);
          const K = ks.length ? (ks[(ks.length - 1) >> 1] + ks[ks.length >> 1]) / 2 : null;
          Object.values(model).forEach(m => {
            if (!m.gain || m.skill >= 100) return;
            m.gainSeen = m.gain;
            if (K == null) return;
            const sk = m.skill;
            // your gain at your skill now, then attempts to 100 along the curve; "gain" becomes the average to 100
            const gs = m.gainR ? m.gainR * Math.exp(-K * (sk - m.sMid)) : K < 1e-9 ? m.gain : (1 - Math.exp(-K * (sk - 1))) / (K * m.total);
            if (!(gs > 0)) return;
            const to = K < 1e-9 ? (100 - sk) / gs : (Math.exp(K * (100 - sk)) - 1) / (K * gs);
            m.gainNow = gs; m.toMax = to; m.gain = (100 - sk) / to;
          });
          ctx.skillK = K; ctx.skillKn = ks.length;
          const bt = (ps0.peoplebusted || 0) + (ps0.failedbusts || 0);
          model.bust = { k: "bust", name: "Jail busts", per: BUST_NERVE, rate: bt >= MIN_ATTEMPTS_FOR_RATE ? (ps0.peoplebusted || 0) / bt : null, rateSrc: bt >= MIN_ATTEMPTS_FOR_RATE ? "all-time" : null, total: bt, success: ps0.peoplebusted || 0, url: JAIL_URL };
          ctx.nerveUse = nerveUse(ctx, crimes, bt, cache.ts);
          return model;
        }

        // Lifetime average from account age; recent averages from snapshots the script saves on each refresh.
        function nerveUse(ctx, crimes, bustAttempts, ts) {
          const byCrime = Object.entries(crimes).map(([id, c]) => ({ name: CRIME_IDS[id], nerve: c.nerve })).filter(c => c.nerve > 0);
          const bustNerve = bustAttempts * BUST_NERVE;
          if (bustNerve) byCrime.push({ name: "Jail busts", nerve: bustNerve, approx: true });
          byCrime.sort((a, b) => b.nerve - a.nerve);
          const total = byCrime.reduce((n, c) => n + c.nerve, 0);
          if (!Object.keys(crimes).length) return null;
          const ageDays = Math.max(1, Number(ctx.prof.age) || 1);
          let hist = LS.get("tmt_nerve_hist", []).filter(h => ts - h.t < 120 * 864e5 && h.t <= ts);
          const last = hist[hist.length - 1];
          if (!last || (ts - last.t > 36e5 && last.n !== total) || ts - last.t > 864e5) hist.push({ t: ts, n: total });
          else if (last.n !== total) { last.t = ts; last.n = total; }
          hist = hist.slice(-200);
          LS.set("tmt_nerve_hist", hist);
          const windowAvg = days => {
            const cutoff = ts - days * 864e5;
            const older = hist.filter(h => h.t <= ts - 864e5);
            if (!older.length) return null;
            const base = older.filter(h => h.t >= cutoff)[0] || older[older.length - 1];
            const span = (ts - base.t) / 864e5;
            return span >= 1 ? { perDay: (total - base.n) / span, days: span } : null;
          };
          return { total, byCrime, ageDays, lifetime: total / ageDays, week: windowAvg(7), month: windowAvg(30), firstSnap: hist[0] && hist[0].t };
        }

        const useRate = () => state.nerveMode !== "min";
        // What one attempt of each action does to each counter. Offense counters move by your success rate
        // (or 1 if "every attempt succeeds"); skill counters by your skill gain per attempt.
        function actions(ctx, forceMin) {
          const m = ctx && ctx.rates; if (!m) return {};
          const out = {};
          Object.values(m).forEach(x => {
            if (!x.per) return;
            const r = !forceMin && useRate() && x.rate ? x.rate : 1;
            const counters = {};
            if (x.k === "bust") counters.peoplebusted = r;
            else {
              if (x.cat) { counters[x.cat] = r; counters.criminaloffenses = r; }
              if (x.gain) counters["skill:" + x.k] = x.gain;
            }
            out[x.k] = { k: x.k, name: x.name, per: x.per, counters, x, url: x.url || CRIME_URL(x.route) };
          });
          return out;
        }
        const counterValue = (ctx, c) => c.startsWith("skill:") ? ((ctx.rates[c.slice(6)] || {}).skill || 0) : (Number(ctx.ps && ctx.ps[c]) || 0);

        function nerveFor(a, ctx) {
          if (a.have) return null;
          const spec = NERVE[a.key];
          if (!spec || !a.prog) return NERVE_UNKNOWN[a.key] ? { unknown: NERVE_UNKNOWN[a.key] } : null;
          const remaining = Math.max(0, a.prog.target - a.prog.cur);
          const opts = mode => Object.values(actions(ctx, mode === "min")).filter(o => o.counters[spec.counter] > 0).map(o => {
            const attempts = Math.ceil(remaining / o.counters[spec.counter]);
            return { o, attempts, cost: Math.ceil(attempts * o.per) };
          }).sort((p, q) => p.cost - q.cost);
          const mn = opts("min"), rl = opts("rate");
          if (!mn.length) {
            if (spec.skill) return { unknown: "Uses nerve, but you need about " + MIN_ATTEMPTS_FOR_RATE + " attempts at this crime before skill gain per attempt can be measured." };
            return null;
          }
          const best = rl[0], cheap = mn[0];
          return {
            remaining: Math.ceil(remaining), skill: !!spec.skill,
            min: cheap.cost, minVia: cheap.o.name, real: best.cost, realVia: best.o.name, attempts: best.attempts,
            action: best.o.k, url: best.o.url, per: best.o.per, rate: best.o.x.rate, rateSrc: best.o.x.rateSrc, rateInfo: best.o.x,
            gainSrc: spec.skill ? best.o.x.gainSrc : null,
          };
        }
        const nerveNeed = n => n && n.min != null ? (useRate() ? n.real : n.min) : null;

        // ---------- Nerve plan ----------
        // The least total nerve for every merit, worked out exactly, then ordered so the quickest merits come first.
        // One attempt moves every counter it touches (its offense category, Total offenses and its skill).
        //   least(): skill honors and busts first (only one crime moves each, so those attempts are needed anyway), then
        //   each offense category's shortfall on its cheapest crime per success, then Total offenses' shortfall on the
        //   cheapest crime per success overall. Each crime gets that many attempts, no more.
        //   run(): each step picks the stop that costs the least nerve per merit, looking 2 awards ahead, within those
        //   attempts. Without caps it's the old order: quickest merits, but it can spend nerve twice (theft medals
        //   filled with Search for Cash, then Pickpocketing's skill-honor attempts overshoot them).
        // Skill honors use your measured skill gain per attempt (rough: gains usually slow down at higher skill).
        // Alan, Dec 25: don't train past skill 100 if possible. Attempts at a crime already at 100 raise no skill, so (unless
        // "Past skill 100" is set to Least nerve) every medal is filled with crimes still under 100 first, and what can't be
        // comes at the very end. soft = attempts left to skill 100 per crime. A crime without a measured gain counts as taking
        // as many attempts in all as your other crimes do.
        function toHundred(acts) {
          const xs = Object.values(acts).map(o => o.x).filter(x => x.k !== "bust"), left = x => Math.max(0, Math.ceil((100 - x.skill) / x.gain - 1e-9));
          const all = xs.filter(x => x.gain && x.skill < 100).map(x => (x.total || 0) + left(x)).sort((a, b) => a - b), mid = all.length ? all[all.length >> 1] : null;
          const soft = { bust: Infinity };
          xs.forEach(x => { soft[x.k] = x.skill >= 100 ? 0 : x.gain ? left(x) : mid == null ? Infinity : Math.max(0, mid - (x.total || 0)); });
          return soft;
        }
        function leastNerve(acts, pending, cnt, soft) {
          const n = {}, need = {};
          Object.keys(acts).forEach(k => { n[k] = 0; });
          pending.forEach(p => { need[p.counter] = Math.max(need[p.counter] || 0, p.target - cnt[p.counter]); });
          const got = c => Object.entries(n).reduce((t, [k, v]) => t + v * (acts[k].counters[c] || 0), 0);
          const movers = c => Object.values(acts).filter(o => o.counters[c] > 0);
          Object.keys(need).forEach(c => { const m = movers(c); if (m.length === 1 && need[c] > 0) n[m[0].k] = Math.max(n[m[0].k], Math.ceil(need[c] / m[0].counters[c] - 1e-9)); });
          const fill = c => {
            let short = need[c] - got(c); const m = movers(c).sort((a, b) => a.per / a.counters[c] - b.per / b.counters[c]); if (short <= 1e-9 || !m.length) return;
            if (soft) for (const o of m) {
              const k = Math.min(Math.max(0, soft[o.k] - n[o.k]), Math.ceil(short / o.counters[c] - 1e-9));
              if (k > 0) { n[o.k] += k; short -= k * o.counters[c]; }
              if (short <= 1e-9) return;
            }
            n[m[0].k] += Math.ceil(short / m[0].counters[c] - 1e-9);
          };
          Object.keys(need).filter(c => c !== "criminaloffenses" && movers(c).length > 1).forEach(fill);
          if (need.criminaloffenses) fill("criminaloffenses");
          return n;
        }
        function buildPlan() {
          const ctx = lastCtx; if (!ctx || !ctx.ps || !ctx.rates) return null;
          const all = actions(ctx), skip = new Set(state.skipCrimes || []);
          const acts = Object.fromEntries(Object.entries(all).filter(([k]) => !skip.has(k)));
          const cnt0 = {};
          Object.values(acts).forEach(o => Object.keys(o.counters).forEach(c => { cnt0[c] = counterValue(ctx, c); }));
          const pending0 = awards.filter(a => !a.have && NERVE[a.key] && a.prog && Object.values(acts).some(o => o.counters[NERVE[a.key].counter] > 0))
            .map(a => ({ a, counter: NERVE[a.key].counter, target: a.prog.target }));
          const soft = state.past100 === "any" ? null : toHundred(acts);
          // With soft: first everything that still raises a skill, then what's left past 100.
          function run(caps, soft) {
            const cnt = Object.assign({}, cnt0), done = {};
            let pending = pending0.slice();
            const steps = [], byAction = {};
            let cum = 0, merits = 0, guard = 0, late = !soft, pastCost = 0;
            const roomOf = o => { const d = done[o.k] || 0, r = caps ? (caps[o.k] || 0) - d : Infinity; return late ? r : Math.min(r, Math.max(0, soft[o.k] - d)); };
            // Do `attempts` of crime o: move its counters, collect the awards it finishes, add or extend a step.
            const apply = (o, attempts) => {
              const cost = Math.ceil(attempts * o.per), past = !!soft && (done[o.k] || 0) >= soft[o.k];
              if (past) pastCost += cost;
              done[o.k] = (done[o.k] || 0) + attempts;
              Object.entries(o.counters).forEach(([c, g]) => { cnt[c] += attempts * g; });
              const earned = pending.filter(p => cnt[p.counter] >= p.target - 1e-6);
              pending = pending.filter(p => !earned.includes(p));
              cum += cost; merits += earned.length;
              const x = o.x;
              const ba = byAction[o.k] || (byAction[o.k] = { name: o.name, attempts: 0, cost: 0, merits: 0, per: o.per, rate: x.rate, known: !!x.rate, measured: x.measured !== false });
              ba.attempts += attempts; ba.cost += cost; ba.merits += earned.length;
              let last = steps[steps.length - 1];
              if (!last || last.k !== o.k || last.past !== past) steps.push(last = { k: o.k, past, action: o.name, url: o.url, attempts: 0, cost: 0, cum, merits, earned: [], at: {} });
              // the attempt in this step where each award lands
              earned.forEach(p => { const g = o.counters[p.counter] || 1; last.at[p.a.key] = last.attempts + Math.max(1, Math.min(attempts, Math.ceil((attempts * g - (cnt[p.counter] - p.target)) / g - 1e-9))); });
              last.attempts += attempts; last.cost += cost; last.cum = cum; last.merits = merits; last.earned.push(...earned.map(p => p.a));
            };
            while (pending.length && guard++ < 3000) {
              let best = null;
              for (const o of Object.values(acts)) {
                const room = roomOf(o);
                if (room <= 0) continue;
                const gaps = pending.filter(p => o.counters[p.counter] > 0).map(p => Math.max(0, Math.ceil((p.target - cnt[p.counter]) / o.counters[p.counter] - 1e-9)));
                if (!gaps.length) continue;
                const stops = [...new Set(gaps)].filter(g => g <= room).sort((x, y) => x - y).slice(0, 2);
                for (const st0 of stops) {
                  const n = gaps.filter(g => g <= st0).length, cost = Math.ceil(st0 * o.per), ratio = cost / n;
                  if (!best || ratio < best.ratio - 1e-9 || (Math.abs(ratio - best.ratio) < 1e-9 && cost < best.cost)) best = { o, attempts: st0, cost, ratio };
                }
              }
              if (best) { apply(best.o, best.attempts); continue; }
              // Within the shares no crime finishes an award on its own (Total offenses medals): finish the cheapest one
              // with several crimes, cheapest per success first.
              let combo = null;
              for (const p of pending) {
                let need = p.target - cnt[p.counter], cost = 0; const use = [];
                const os = Object.values(acts).filter(o => o.counters[p.counter] > 0 && roomOf(o) > 0)
                  .sort((x, y) => x.per / x.counters[p.counter] - y.per / y.counters[p.counter]);
                for (const o of os) {
                  if (need <= 1e-9) break;
                  const n = Math.min(roomOf(o), Math.ceil(need / o.counters[p.counter] - 1e-9));
                  use.push([o, n]); need -= n * o.counters[p.counter]; cost += Math.ceil(n * o.per);
                }
                if (need <= 1e-9 && (!combo || cost < combo.cost)) combo = { use, cost };
              }
              if (!combo && !late) {
                // Nothing more can be finished under 100: use up those attempts (they count toward the rest), then go past it.
                Object.values(acts).forEach(o => { const n = roomOf(o); if (n > 0 && isFinite(n) && pending.some(p => o.counters[p.counter] > 0)) apply(o, n); });
                late = true; continue;
              }
              if (!combo) break;
              combo.use.forEach(([o, n]) => { if (n > 0) apply(o, n); });
            }
            return { steps, total: cum, merits, byAction, left: pending.length, pastCost };
          }
          const quick = run(null), least = run(leastNerve(acts, pending0, cnt0));
          let use = least.left <= quick.left && least.total <= quick.total ? least : quick, extra = 0;
          if (soft) { const u = run(leastNerve(acts, pending0, cnt0, soft), soft); if (u.left <= use.left) { extra = Math.max(0, u.total - use.total); use = u; } }
          const blocked = awards.filter(a => !a.have && NERVE[a.key] && a.prog && !Object.values(acts).some(o => o.counters[NERVE[a.key].counter] > 0) && Object.values(all).some(o => o.counters[NERVE[a.key].counter] > 0)).length;
          return Object.assign({}, use, { blocked, all, extra, saved: Math.max(0, quick.total - use.total) });
        }

        const segHTML = (f, opts) => `<div class="seg" role="group">${opts.map(([v, label]) => { const on = String(state[f] == null || state[f] === "" ? opts[0][0] : state[f]) === v; return `<button type="button" data-a="set" data-f="${f}" data-v="${v}" class="${on ? "on" : ""}" aria-pressed="${on}">${label}</button>`; }).join("")}</div>`;
        const det = (id, summary, inner) => `<details data-d="${id}"${openDetails.has(id) ? " open" : ""}><summary>${summary}</summary>${inner}</details>`;

        // ---------- Crime skills (#39) ----------
        function skillsHTML() {
          const ctx = lastCtx;
          if (!ctx || !ctx.rates || !ctx.rates.sfc) return `<p class="msg">Tap Refresh to load your crime stats. Your key needs Limited access for per-crime numbers.</p>`;
          const inv = Object.fromEntries(Object.entries(SKILL_HONOR).map(([h, c]) => [c, +h]));
          const rows = Object.entries(CRIMES).map(([id, c]) => {
            const x = ctx.rates[c.k] || { skill: 0 };
            const hon = awards.find(a => a.key === "honor" + inv[id]);
            const feeds = c.cat ? awards.filter(a => !a.have && NERVE[a.key] && NERVE[a.key].counter === c.cat).length : 0;
            const est = hon && !hon.have && hon.nerve && hon.nerve.min != null ? hon.nerve : null;
            const merits = feeds + (hon && !hon.have ? 1 : 0);
            return { id: +id, c, x, hon, feeds, est, merits };
          });
          const sorts = {
            merits: (a, b) => b.merits - a.merits || (b.x.skill || 0) - (a.x.skill || 0),
            skill: (a, b) => (b.x.skill || 0) - (a.x.skill || 0) || a.id - b.id,
            nerve: (a, b) => (a.est ? a.est.real : 1e12) - (b.est ? b.est.real : 1e12) || (b.x.skill || 0) - (a.x.skill || 0),
          };
          rows.sort(sorts[state.skillSort] || sorts.merits);
          const done = rows.filter(r => r.hon && r.hon.have).length;
          const card = r => {
            const x = r.x, sk = Math.min(100, Number(x.skill) || 0);
            const rate = x.rate != null ? `${Math.round(x.rate * 100)}% succeed` : x.total ? `${fmt(x.total)} of ${MIN_ATTEMPTS_FOR_RATE} attempts for a rate` : "not tried yet";
            const honLine = !r.hon ? "" : r.hon.have ? `<div class="sk-h got">✓ ${esc(r.hon.name)} (skill 100)</div>`
              : r.est ? `<div class="sk-h"><b>${esc(r.hon.name)}</b> at skill 100: about ${fmt(r.est.attempts)} attempts, ${short(r.est.real)} nerve, ${daysTxt(r.est.real / Math.max(1, Number(state.nerveBudget) || NERVE_PER_DAY))}</div>`
              : `<div class="sk-h"><b>${esc(r.hon.name)}</b> at skill 100: ${x.total >= MIN_ATTEMPTS_FOR_RATE ? "no skill gain measured yet" : `needs ${MIN_ATTEMPTS_FOR_RATE} attempts to estimate`}</div>`;
            return `<div class="sk">
              <div class="sk-top"><b>${esc(r.c.name)}</b><span class="sk-lv">${fmt(Math.round(sk * 100) / 100)}<small>/100</small></span></div>
              <div class="pb"><span class="bar"><i class="${sk >= 100 ? "full" : ""}" style="width:${sk}%"></i></span></div>
              <div class="sk-sub">${r.c.cat ? esc(CAT_NAME[r.c.cat]) : "No offense category"} · ${fmt(x.total || 0)} attempts · ${rate}${x.per ? ` · ${fmt(Math.round(x.per * 10) / 10)} nerve each${x.measured ? "" : " (wiki)"}` : ""}${x.gain ? ` · +${(x.gainNow || x.gain).toFixed(3)} skill/attempt` : ""}</div>
              ${honLine}
              <div class="sk-f"><span>${r.feeds ? `Feeds ${r.feeds} missing ${esc(CAT_NAME[r.c.cat])} medal${r.feeds === 1 ? "" : "s"} and Total offenses` : r.c.cat ? `All ${esc(CAT_NAME[r.c.cat])} medals done` : "Counts toward no offense medals yet"}</span>
                <a class="go" href="${CRIME_URL(r.c.route)}">Go</a></div>
            </div>`;
          };
          return `<div class="plan">
            <div class="hero"><div class="hero-main"><span class="big">${done}</span><span class="unit">/ 13</span></div>
              <div class="hero-sub">crime skill honors earned</div></div>
            <p class="msg">${ctx.skillK != null ? `Skill gain per attempt: ${slowTxt(ctx.skillK)} (learned from ${ctx.skillKn} of your crimes). Attempts to 100 follow that.` : "Attempts to 100 assume today's skill gain; it learns how much gains slow once a crime has 100+ attempts and a recent gain from your refreshes."}</p>
            <div class="pset"><div class="fld"><span>Sort</span>${segHTML("skillSort", [["merits", "Most merits"], ["nerve", "Least nerve"], ["skill", "Skill"]])}</div></div>
            <div class="sks">${rows.map(card).join("")}</div>
          </div>`;
        }

        // How much gains slow per 10 skill, from k.
        const slowTxt = K => K < 0.001 ? "barely slowing" : `about ${Math.round((1 - Math.exp(-10 * K)) * 100)}% slower every 10 skill`;

        // ---------- Spend merits (#12) ----------
        function meritsHTML() {
          const info = meritInfo();
          if (!info) return `<p class="msg">Tap Refresh to load your merits.</p>`;
          if (!info.has) return `<p class="msg">Your key couldn't read your merit upgrades. A Limited key, or a key with the "merits" selection, fixes this.</p>`;
          const plan = meritPlan(info);
          const spentAll = MERIT_UP.length * 55;
          const srcTxt = { torn: "from Torn", corrected: "estimate, corrected by you", estimate: "estimate" }[info.src];
          const buys = plan.buys.length ? plan.buys.map(b => `<li><div class="tl-top"><b>${esc(b.u.name)}</b><span class="day">${b.cost} merit${b.cost === 1 ? "" : "s"}</span></div>
              <div class="tl-sub">Level ${b.from} → ${b.to} · ${meritEffect(b.u, b.to)} in total</div></li>`).join("")
            : `<li><div class="tl-sub">${info.avail ? "Nothing affordable left for this focus. Save up for the next level." : "No unspent merits right now."}</div></li>`;
          const groups = ["General", "Battle stats", "Combat", "Weapon mastery"];
          const table = groups.map(g => `<h3 class="sec">${g}</h3><div class="split">${MERIT_UP.filter(u => u.grp === g).map(u => {
              const l = info.levels[u.key] || 0;
              return `<div class="mr"><div class="mr-top"><span class="sp-name">${esc(u.name)}${u.name === plan.main ? ' <span class="q" title="Main weapon">★</span>' : ""}</span><span class="mr-l">${l}/10</span></div>
                <div class="pips">${Array.from({ length: 10 }, (_, i) => `<i class="${i < l ? "on" : ""}"></i>`).join("")}</div>
                <div class="sp-sub">${l ? meritEffect(u, l) : "Not started"}${l < 10 ? ` · next level costs ${l + 1}` : " · maxed"}</div></div>`;
            }).join("")}</div>`).join("");
          const weapons = Object.keys(MASTERY_STAT);
          return `<div class="plan">
            <div class="hero"><div class="hero-main"><span class="big">${fmt(info.avail)}</span><span class="unit">unspent</span></div>
              <div class="hero-sub">merits (${srcTxt})<br><b>${fmt(info.used)}</b> of ${fmt(spentAll)} spent on upgrades</div></div>
            <div class="pset">
              <label class="fld" for="tmt-mavail"><span>Unspent</span><input id="tmt-mavail" class="num" type="number" min="0" inputmode="numeric" data-f="meritAvail" value="${info.avail}"></label>
              <div class="fld"><span>Focus</span>${segHTML("meritFocus", Object.entries(FOCUS).map(([k, f]) => [k, f.label]))}</div>
              <label class="fld" for="tmt-mw"><span>Main weapon</span><select id="tmt-mw" data-f="mainWeapon"><option value="">Auto: ${esc(mainWeapon())}</option>${weapons.map(w => `<option value="${w}" ${state.mainWeapon === w ? "selected" : ""}>${w}</option>`).join("")}</select></label>
            </div>
            ${info.src !== "torn" ? `<p class="msg">Estimate: Torn didn't return your unspent merits. If it's off, type the number from Torn's Merits page.</p>` : ""}
            <h3 class="sec">Suggested buys, in order${plan.buys.length ? ` · ${info.avail - plan.left} merits` : ""}</h3>
            <ol class="tl">${buys}</ol>
            ${table}
          </div>`;
        }

        function useHTML(budget) {
          const u = lastCtx && lastCtx.nerveUse;
          if (!u) return "";
          const tile = (val, label, sub) => {
            const v = val == null ? null : Math.round(val);
            const on = v != null && v === Math.round(budget);
            return `<div class="u${on ? " on" : ""}"><b>${v == null ? "—" : fmt(v)}</b><small>${label}</small>${sub ? `<span class="ds">${sub}</span>` : ""}
              ${v != null && v > 0 ? `<button type="button" data-a="set" data-f="nerveBudget" data-v="${v}" ${on ? 'aria-pressed="true"' : ""}>${on ? "In use" : "Use"}</button>` : ""}</div>`;
          };
          const recent = u.week || u.month;
          const recentLabel = recent ? (recent.days >= 6.5 ? "last 7 days" : `last ${recent.days < 2 ? Math.round(recent.days * 24) + " h" : Math.round(recent.days) + " days"}`) : "recent";
          const pctRegen = Math.round(u.lifetime / NERVE_PER_DAY * 100);
          const top = u.byCrime.slice(0, 4).map(c => `${esc(c.name)} ${fmt(c.nerve)}`).join(" · ");
          return `<h3 class="sec">Your nerve use</h3>
            <div class="use">
              ${tile(u.lifetime, "per day, all time", `${fmt(u.total)} in ${fmt(u.ageDays)} days`)}
              ${tile(recent ? recent.perDay : null, "per day, " + recentLabel, recent ? "" : "builds up from your refreshes")}
              ${tile(NERVE_PER_DAY, "natural regen", "1 every 5 min")}
            </div>
            <p class="msg">You use <b>${pctRegen}%</b> of your natural regen. Spent so far: ${top}${u.byCrime.length > 4 ? ", and more" : ""}.</p>`;
        }

        // What an award on the path is for
        const awInfo = a => `<div class="awi"><div class="awi-h"><b>${esc(a.name)}</b><span>${a.kind === "medal" ? "Medal" : "Honor"}${a.cat ? ` · ${esc(a.cat)}` : ""}</span></div>
          <div>${esc(a.desc || "Torn doesn't list the requirement. Check the wiki.")}</div>
          <div class="awi-s">${[a.prog ? `You: ${fmt(Math.floor(a.prog.cur))} of ${fmt(a.prog.target)}` : "", a.pctPlayers != null ? `${pctTxt(a.pctPlayers)} of players have it` : ""].filter(Boolean).join(" · ")}</div></div>`;
        function planHTML() {
          const plan = buildPlan();
          if (!plan) return `<p class="msg">Tap Refresh to load your stats first.</p>`;
          if (!plan.steps.length && !(state.skipCrimes || []).length) return `<p class="msg">No nerve-based awards left to plan.</p>`;
          const budget = Math.max(1, Number(state.nerveBudget) || NERVE_PER_DAY);
          const full = state.planScope !== "next";
          const dayOf = n => Math.max(1, Math.ceil(n / budget));

          // Headline + milestones
          const totalDays = dayOf(plan.total);
          const meritsBy = d => { let m = 0; plan.steps.forEach(s => { if (s.cum <= d * budget) m = s.merits; }); return m; };
          const MILES = [[7, "Week 1"], [30, "Month 1"], [90, "Month 3"], [365, "Year 1"]].filter(([d]) => d < totalDays);
          const miles = MILES.map(([d, label]) => `<div class="ms"><b>${meritsBy(d)}</b><small>${label}</small></div>`).join("") +
            `<div class="ms all"><b>${plan.merits}</b><small>Day ${fmt(totalDays)}</small></div>`;

          // Where the nerve goes
          const acts = Object.values(plan.byAction).sort((a, b) => b.cost - a.cost);
          const maxCost = Math.max(1, ...acts.map(a => a.cost));
          const skipped = (state.skipCrimes || []).map(k => plan.all[k]).filter(Boolean);
          const tog = (k, on) => `<button type="button" class="sw-b${on ? " on" : ""}" data-a="skipcrime" data-k="${esc(k)}" aria-pressed="${on}" title="${on ? "Leave out of the plan" : "Use in the plan"}">${on ? "On" : "Off"}</button>`;
          const anyUnknown = acts.some(a => (!a.known && useRate()) || !a.measured);
          const split = acts.map(a => `<div class="sp">
              <div class="sp-top"><span class="sp-name">${tog(Object.keys(plan.byAction).find(k => plan.byAction[k] === a), true)}${esc(a.name)}${(!a.known && useRate()) || !a.measured ? '<span class="q" title="' + (!a.measured ? "Not tried enough yet: nerve cost is a rough guess" : "") + (!a.known && useRate() ? (!a.measured ? "; " : "") + "fewer than " + MIN_ATTEMPTS_FOR_RATE + " attempts: assumes every attempt succeeds" : "") + '">?</span>' : ""}</span>
                <span class="sp-val"><b>${short(a.cost)}</b><span>${Math.round(a.cost / plan.total * 100)}%</span></span></div>
              <div class="sp-bar"><i style="width:${Math.max(2, a.cost / maxCost * 100)}%"></i></div>
              <div class="sp-sub">${fmt(a.attempts)} attempts${a.known && a.rate < 1 ? ` · ${Math.round(a.rate * 100)}% succeed` : ""} · ${a.merits} merit${a.merits === 1 ? "" : "s"}</div>
            </div>`).join("") + skipped.map(o => `<div class="sp off"><div class="sp-top"><span class="sp-name">${tog(o.k, false)}${esc(o.name)}</span><span class="sp-val"><span>skipped</span></span></div></div>`).join("");

          // The path, grouped by when you'll get there
          const PHASES = [[7, "This week"], [30, "This month"], [90, "Months 2–3"], [365, "Rest of year 1"], [730, "Year 2"], [Infinity, "Year 3 and beyond"]];
          const steps = full ? plan.steps : plan.steps.filter((s, i) => i === 0 || plan.steps[i - 1].merits < 25);
          const groups = [];
          steps.forEach(s => {
            const day = dayOf(s.cum), label = PHASES.find(([d]) => day <= d)[1];
            let g = groups[groups.length - 1];
            if (!g || g.label !== label) groups.push(g = { label, steps: [], merits: 0 });
            g.steps.push(s); g.merits += s.earned.length;
          });
          const path = groups.map(g => `<div class="ph"><span>${g.label}</span><span>${g.merits} merit${g.merits === 1 ? "" : "s"}</span></div>
            <ol class="tl">${g.steps.map(s => `<li>
              <div class="tl-top"><b>${esc(s.action)}</b><span class="tl-r"><span class="day">Day ${fmt(dayOf(s.cum))}</span>${s.url ? `<a class="go" href="${esc(s.url)}">Go</a>` : ""}</span></div>
              <div class="tl-sub">${fmt(s.attempts)} attempts · ${fmt(s.cost)} nerve · ${short(s.cum)} total${s.past ? " · past skill 100" : ""}${s.earned.length ? "" : " · for the steps below"}</div>
              <div class="aw">${s.earned.map(a => { const k = s.cum + ":" + a.key; return `<button type="button" class="pill ${a.kind}${awOpen === k ? " on" : ""}" data-a="awinfo" data-k="${esc(k)}" aria-expanded="${awOpen === k}">${esc(a.name)}${s.at && s.at[a.key] && s.earned.length > 1 ? ` <small style="opacity:.7">· ${fmt(s.at[a.key])}</small>` : ""}</button>`; }).join("")}</div>
              ${(() => { const a = awOpen && s.earned.find(x => s.cum + ":" + x.key === awOpen); return a ? awInfo(a) : ""; })()}
            </li>`).join("")}</ol>`).join("");

          return `<div class="plan">
            <div class="hero">
              <div class="hero-main"><span class="big">${fmt(totalDays)}</span><span class="unit">days</span></div>
              <div class="hero-sub">to earn all <b>${plan.merits}</b> nerve merits<br><b>${short(plan.total)}</b> nerve at ${fmt(budget)}/day${plan.pastCost >= 1 ? `<br>${short(plan.pastCost)} of it is past skill 100, done last` : ""}${plan.extra >= 1 ? `<br>Avoiding skill 100 adds ${short(plan.extra)} nerve` : ""}${plan.saved >= 1 && state.past100 === "any" ? `<br>Least nerve: ${short(plan.saved)} less than chasing the next merit each step` : ""}</div>
            </div>
            <div class="miles">${miles}</div>
            ${useHTML(budget)}

            ${det("plan-split", `Where the nerve goes${skipped.length ? ` <span class="sk-n">${skipped.length} skipped</span>` : ""}`, `<div class="split">${split}</div>
            ${plan.blocked ? `<p class="msg">${plan.blocked} award${plan.blocked === 1 ? "" : "s"} left out: only a skipped crime counts toward ${plan.blocked === 1 ? "it" : "them"}.</p>` : ""}
`)}

            <h3 class="sec">${full ? "The path" : "Next 25 merits"}</h3>
            <div class="path">${path}</div>
            ${!full && steps.length < plan.steps.length ? `<button type="button" class="more" data-a="set" data-f="planScope" data-v="all">Show the full path (${plan.steps.length - steps.length} more steps)</button>` : ""}

          </div>`;
        }

        // Crimes 1.0 awards ("Computer", "Murder", "Grand theft auto", "Drug dealing", old "Theft"/"Fraud crimes").
        // Crimes 2.0 offenses don't count toward these, so they get the Legacy tag and no progress bar.
        const LEGACY = new Set([
          ...[2, 6, 24, 25, 152, 153, 154, 155, 157, 158, 159, 160, 161].map(i => "honor" + i),
          ...[...range(54, 73), ...range(81, 88), ...range(97, 104), ...range(117, 147), ...range(152, 155), ...range(163, 173)].map(i => "medal" + i),
        ]);

        // Number words used by some awards ("Reach level Twenty Five", "Live in Torn for three years").
        const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
        function wordNum(s) {
          const m = s.toLowerCase().match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine|hundred))?\b/);
          if (!m) return null;
          if (m[2] === "hundred") return WORDS[m[1]] * 100;
          return WORDS[m[1]] + (m[2] ? WORDS[m[2]] : 0);
        }

        // Education: subjects and course ids from Torn's course list (v2 torn/education), matched to your completed courses.
        const EDU_ALIAS = { "ict": ["ict", "computer", "information"], "general studies": ["general"], "health & fitness": ["health", "fitness"], "sports science": ["sport"] };
        function eduSubject(c, subj) {
          if (!c.edu || !Array.isArray(c.prof.education_completed)) return null;
          const want = subj.toLowerCase().trim();
          const keys = EDU_ALIAS[want] || [want.split(/\s+/)[0]];
          const cat = c.edu.find(x => x.name.toLowerCase() === want) || c.edu.find(x => keys.some(k => x.name.toLowerCase().includes(k)));
          if (!cat || !cat.ids.length) return null;
          const done = new Set(c.prof.education_completed.map(Number));
          return { name: cat.name, total: cat.ids.length, done: cat.ids.filter(id => done.has(id)).length };
        }
        // Networth readings: lowest value seen each day (the medal counts days your recorded networth stayed above the line).
        function recordNetworth(nw) {
          if (nw == null) return;
          const h = LS.get("tmt_nw", {}), d = new Date().toISOString().slice(0, 10);
          h[d] = h[d] == null ? nw : Math.min(h[d], nw);
          const keys = Object.keys(h).sort(); while (keys.length > 150) delete h[keys.shift()];
          LS.set("tmt_nw", h);
        }
        function networthDaysHeld(amount) {
          const h = LS.get("tmt_nw", {});
          let n = 0; const d = new Date();
          for (;;) { const k = d.toISOString().slice(0, 10); if (h[k] == null || h[k] < amount) break; n++; d.setUTCDate(d.getUTCDate() - 1); }
          return n;
        }

        function progressFor(a, ctx) {
          const t = (a.desc || "").toLowerCase();
          let spec = RULES[a.key];
          const ov = overrides[a.key];
          if (ov === "none") return null;
          if (ov && ctx.ps && ctx.ps[ov] != null) spec = { get: c => c.ps[ov], label: (STAT_LABELS[ov] || ov) + " (your choice)", stat: ov };
          if (spec && spec.custom) {
            const r = spec.custom(ctx, a);
            if (!r || !(r.target > 0) || r.cur == null || isNaN(r.cur)) return null;
            const cur = a.have ? Math.max(r.cur, r.target) : Number(r.cur);
            return { cur, target: r.target, pct: Math.min(100, cur / r.target * 100), label: r.label, days: r.days };
          }
          const known = a.id <= KNOWN_MAX[a.kind];
          if (!spec) {
            if (known || LEGACY.has(a.key)) return null;
            // Newer award not in the table: fall back to keyword rules (first match wins).
            const target = firstNum(t);
            if (!target) return null;
            const r = PROGRESS_RULES.find(([re, re2]) => re.test(t) && (!re2 || re2.test(t)));
            if (!r) return null;
            spec = { get: r[2], label: r[3] + " (best guess)" };
          }
          let target = typeof spec.target === "function" ? spec.target(a, ctx) : spec.target;
          if (!target) target = firstNum(t) || wordNum(t);
          if (!target || target <= 0) return null;
          let cur = spec.get(ctx, a);
          if (cur == null || isNaN(cur)) return null;
          cur = Number(cur);
          if (a.have) cur = Math.max(cur, target);
          return { cur, target, pct: Math.min(100, cur / target * 100), label: spec.label, stat: spec.stat };
        }

        // ---------- Guides + #4 tags ----------
        const GUIDES = [
          [/travel|fly|flight|abroad|visit|countr|mexico|canada|cayman|hawaii|kingdom|argentina|switzerland|japan|china|emirates|africa/, "Travel", ["Fly from the Travel Agency (City → Travel Agency). Each trip abroad counts.", "Buy items abroad and sell them back in Torn to pay for the trips.", "Shorter routes (Mexico, Cayman Islands, Canada) give the most flights per day."]],
          [/hunt/, "Hunting", ["Hunting is done in South Africa. Fly there and use the hunting option while abroad."]],
          [/plushie|flower|museum/, "Collecting", ["Plushies and flowers are bought abroad, or from the Item Market and bazaars.", "Complete sets can be exchanged at the Museum for points."]],
          [/bust|jail/, "Jail", ["Open the Jail list and use Bust on players. Each attempt costs nerve.", "Lower-level players with shorter sentences are easier to bust."]],
          [/revive/, "Revives", ["Revive players from the Hospital list. You need the ability to revive first."]],
          [/bount/, "Bounties", ["Open the Bounties page, pick a target you can beat, and hospitalize them to collect."]],
          [/organi[sz]ed crime|faction crime|\boc\b/, "Organized crimes", ["Organized crimes are faction crimes. You need to be in a faction that runs them.", "Join an open slot in an organized crime from your faction's Crimes tab, then wait for the planning timer to finish.", "Ask your faction leaders which crimes are planned. Some roles need a minimum success chance."]],
          [/crime|criminal|offen[cs]e|theft|fraud|counterfeit|vandal|cybercrime|illicit|shoplift|pickpocket|burglar|graffiti|scam|forger|arson|crack|extortion|search for cash|bootleg|hustl|disposal|skimm/, "Crimes", ["Commit crimes from the Crimes page. Crimes use nerve, which refills about 1 every 5 minutes.", "Only successful attempts count as offenses. Cheapest per category: Search for Cash 2 nerve (Theft), Graffiti 3 (Vandalism), Bootlegging Copy DVDs 2 (Counterfeiting), Hustling games 2 (Fraud), Disposal Abandon 6 (Illicit Services), Cracking 5 (Cybercrime).", "Repeating one crime levels up its skill and raises your success rate."]],
          [/drug|xanax|cannabis|ecstasy|ketamine|lsd|opium|shroom|pcp|vicodin|overdose|rehab/, "Drugs", ["Buy the drug on the Item Market or from bazaars and use it from your inventory.", "Watch drug cooldowns and overdose risk before using several in a row."]],
          [/attack|defeat|\bwin|hospitali|\bmug|leave|\bkill|\bhit|damage|stalemate|assist|escape|defend|finishing|weapon|critical|streak|chain/, "Combat", ["Attack players from their profile. Spend energy on fights you can win, such as inactive or lower-level players.", "Weapon-type awards count the finishing hit, so equip the matching weapon for the final blow."]],
          [/level/, "Levelling", ["Level comes from experience, mostly earned by winning attacks.", "Leaving opponents (instead of mugging or hospitalizing) gives the most experience."]],
          [/race|racing|raceway|kart/, "Racing", ["Race at the Raceway (City → Raceway). You need a car, and better parts help you win."]],
          [/educat|course|graduat/, "Education", ["Enroll in courses at Education. Keep one running at all times."]],
          [/gym|strength|speed|defen[cs]e|dexterity|battle stat|train/, "Gym", ["Train at the Gym using energy. Better gyms make each train worth more."]],
          [/job|company|director|employee|working stat|manual|intelligence|endurance/, "Jobs", ["Work in a city job or a player company. Job points are earned daily."]],
          [/donat|subscri/, "Donator", ["Donator status comes from Donator Packs, which can be bought on the Item Market."]],
          [/networth|net worth|money|cash|bank|invest|stock|dividend|\$/, "Money", ["Grow your money through trading, crimes, travel profits and the stock market.", "The City Bank pays interest on money locked in for a fixed term."]],
          [/casino|slots|roulette|poker|blackjack|lottery|spin|bookie|high-low|russian/, "Casino", ["Play at the Casino (City → Casino). Most games use casino tokens, which refill daily."]],
          [/faction|respect|war|territor|organi[sz]ed/, "Faction", ["Join an active faction. Respect comes from attacks during chains and wars."]],
          [/mission|duke/, "Missions", ["Missions come from Duke and other contacts. Check the Missions page regularly."]],
          [/book|read/, "Books", ["Buy books on the Item Market or from bazaars and read them from your inventory."]],
          [/candy|alcohol|booze|beer|energy drink|refill|medical|blood|item|find|dump|trash|search/, "Items", ["Use the item type from your inventory. Common items are cheap on the Item Market.", "Finding items: search the City map and the Dump."]],
          [/bazaar|trade|market|sell|buy|auction|point/, "Trading", ["Open a bazaar, trade with players, or use the Item Market and Points Market."]],
          [/property|house|estate|island|mansion/, "Property", ["Buy or upgrade property from the Estate Agents."]],
          [/refer|friend|recruit/, "Referrals", ["Referral awards come from inviting new players with your referral link."]],
          [/day|days|year|age|logged|login|activity|streak|week|month/, "Time", ["Time-based award. Keep logging in and it comes with account age or activity."]],
        ];
        const guideFor = a => { const t = (a.name + " " + a.desc).toLowerCase(); const h = GUIDES.find(([re]) => re.test(t)); return h ? { area: h[1], tips: h[2] } : { area: "General", tips: ["Follow the requirement above. The wiki page has exact conditions."] }; };
        const isLimited = a => a.rarity === "Limited" || a.circ === 0;
        const isDefaultBar = a => /default honor bar available to everyone/i.test(a.desc);
        const EVENT_RE = /competition|elimination|dog tag|torn of the dead|mr & ms|endurance challenge|easter egg|login on|halloween|christmas|valentine|new year|november 15|in memory of|rollback|community event|wheel of|who knows/;

        const TAGS = {
          passive: { label: "Passive", tip: "Comes with time. Just keep playing." },
          grind: { label: "Grind", tip: "Repeat an action until you hit the number." },
          money: { label: "Money", tip: "Mostly a matter of spending, buying or holding money." },
          event: { label: "Event", tip: "Only during a yearly event or competition, or no longer available." },
          legacy: { label: "Legacy", tip: "Old Crimes 1.0 award. Your Crimes 2.0 crimes don't count toward it." },
        };
        function tagFor(a) {
          const t = (a.name + " " + a.desc).toLowerCase();
          if (LEGACY.has(a.key)) return "legacy";
          if (isLimited(a) || EVENT_RE.test(t)) return "event";
          if (/net ?worth|donator|purchas|token shop|points building|invest|bank|stock market|own an? |own all|own every|own at least|lease|church|\$/.test(t) && !/abroad|bounty|mug|scam|bet|hustl|single hit/.test(t)) return "money";
          if (/\byears?\b|serve \d|days in (a |the )?faction|married|live in torn|activity on torn|online every day|education|course|classes/.test(t) || a.cat === "Commitment") return "passive";
          return "grind";
        }
        const unobtainable = a => !a.have && (a.tag === "event" || a.tag === "legacy");

        // ---------- #2 Ease score (0–100, higher = easier for you) ----------
        // Default: 60% your progress + 40% how common it is (share of most-held award) when progress is known;
        // otherwise 75% of the commonness score. Money awards −10, event awards 0. All three numbers are adjustable.
        const clampN = (v, lo, hi, d) => { const n = Number(v); return isNaN(n) || v === "" ? d : Math.max(lo, Math.min(hi, n)); };
        function easeFor(a) {
          if (unobtainable(a)) return 0;
          const wp = clampN(state.wProg, 0, 100, 60) / 100;
          let s = a.prog ? wp * a.prog.pct + (1 - wp) * a.share : clampN(state.wUnk, 0, 100, 75) / 100 * a.share;
          if (a.tag === "money") s -= clampN(state.moneyPen, 0, 100, 10);
          return Math.max(0, Math.min(100, Math.round(s)));
        }

        // ---------- Award-specific tips ----------
        // Standard one-way flight minutes (Travel 2.0), same table as the Travel planner.
        const FLIGHT = [["mexico", "Mexico", 25], ["cayman", "the Cayman Islands", 33], ["canada", "Canada", 39], ["hawaii", "Hawaii", 127], ["united kingdom", "the UK", 151],
          ["argentina", "Argentina", 158], ["switzerland", "Switzerland", 166], ["japan", "Japan", 213], ["china", "China", 229], ["emirates", "the UAE", 257], ["south africa", "South Africa", 281]];
        const hm = min => min < 60 ? Math.round(min) + " min" : Math.floor(min / 60) + " h" + (Math.round(min % 60) ? " " + Math.round(min % 60) + " min" : "");
        const WEAPON_MASTERY = { "heavy artillery": "Heavy Artillery", "machine gun": "Machine Gun", rifle: "Rifle", smg: "SMG", shotgun: "Shotgun", pistol: "Pistol", clubbing: "Club", piercing: "Piercing", slashing: "Slashing", mechanical: "Mechanical", temporary: "Temporary" };
        const NO_PACE = /level|skill|networth|streak|single|best|days|years|awards|in a row|at once/i;

        function specificTips(a, ctx) {
          const t = (a.desc || "").toLowerCase(), p = a.prog, out = [];
          const left = p && !a.have ? Math.max(0, Math.ceil(p.target - p.cur)) : null;
          let m;
          if ((m = t.match(/travel to (?:the )?(.+?) [\d,]+ times/))) {
            const f = FLIGHT.find(([k]) => m[1].includes(k));
            if (f) out.push(`A standard flight to ${f[1]} takes about ${hm(f[2])} each way.${left ? ` ${fmt(left)} more trips is about ${fmt(Math.round(left * f[2] * 2 / 60))} hours in the air. An Airstrip cuts that by 30%, a Business Class ticket by 70%.` : ""}`);
            out.push("A trip counts once you land there. The Travel planner userscript picks items that pay for the flight.");
          } else if (/^travel [\d,]+ times/.test(t)) {
            out.push(`Mexico is the quickest trip: about ${hm(50)} there and back on a standard ticket.${left ? ` ${fmt(left)} more trips is about ${fmt(Math.round(left * 50 / 60))} hours of flying.` : ""}`);
          } else if (/import [\d,]+ items from abroad/.test(t)) {
            out.push(`You can bring back 10 items per trip on a standard ticket, more with suitcases, perks or other ticket types.${left ? ` ${fmt(left)} more items is about ${fmt(Math.ceil(left / 10))} trips at 10 per trip.` : ""}`);
          }
          if (/finishing hits with/.test(t)) {
            const w = Object.keys(WEAPON_MASTERY).find(k => t.includes(k)) || (/\bclub/.test(t) ? "clubbing" : null);
            out.push("Only the hit that ends a fight counts. Fight weak targets with this weapon type equipped, or switch to it for the last hit.");
            if (w) out.push(`${WEAPON_MASTERY[w]} Mastery merits add 1% damage and 0.2 accuracy per level for this weapon type.`);
          }
          if (/^use [\d,]+ (cannabis|ecstasy|ketamine|lsd|opium|shrooms|speed|pcp|xanax|vicodin)/.test(t)) {
            out.push("Each dose starts a drug cooldown, so this takes days rather than minutes. Buy them on the Item Market and watch your overdose risk.");
          }
          if (/refill your (energy|nerve) bar|refill your casino tokens/.test(t) && left) out.push(`This refill can be bought once a day, so ${fmt(left)} more takes at least ${fmt(left)} days.`);
          if (/find [\d,]+ items in the city/.test(t)) out.push("Awareness merits raise items found in the city by 20% per level.");
          if (/bust [\d,]+ people/.test(t)) out.push("Each bust attempt costs 5 nerve (faction upgrades can lower this). Players with short sentences are easier to bust.");
          if ((m = t.match(/classes in (.+)$/)) && ctx) {
            const e = eduSubject(ctx, m[1]);
            if (e) out.push(`You've finished ${e.done} of the ${e.total} ${e.name} courses. Only one course runs at a time, and Education Length merits cut course time by 2% per level.`);
          }
          if (/personal perks/.test(t) || (p && /perks/i.test(p.label))) out.push(`Perks come from your job, property, stocks, merits, education, enhancers, company, faction and books.${ctx && ctx.perksCount != null ? ` You have ${ctx.perksCount}.` : ""}`);
          if (p && p.days) out.push("This script reads your networth each day you open it, so the day count only covers days it has seen. Open it daily to keep the count going.");
          if (/total awards/.test(t)) out.push("Every honor and medal counts. Sort by ease score to find quick ones.");
          const n = a.nerve;
          if (n && n.min != null) {
            if (n.skill) {
              const x = n.rateInfo;
              const K = lastCtx && lastCtx.skillK;
              out.push(x.gainNow && K != null
                ? `Skill rises only from attempts at ${x.name}. You're at skill ${fmt(x.skill)}, gaining about ${x.gainNow.toFixed(3)} per attempt now. Your gains slow as skill rises (${slowTxt(K)}, learned from your crimes), so it's about ${fmt(n.attempts)} more attempts, ${fmt(n.real)} nerve.`
                : `Skill rises only from attempts at ${x.name}. You're at skill ${fmt(x.skill)}, gaining about ${(x.gain || 0).toFixed(3)} per attempt (${x.gainSrc}). At that pace it's about ${fmt(n.attempts)} more attempts, ${fmt(n.real)} nerve. Gains usually slow down at higher skill, so treat this as a rough guide (it learns how much once you've done more of your crimes).`);
              out.push("Crime Progression merits add 1% crime experience and skill gain per level.");
            } else if (NERVE[a.key] && CAT_NAME[NERVE[a.key].counter]) {
              out.push(`Only successful attempts count. Your cheapest ${CAT_NAME[NERVE[a.key].counter]} crime right now is ${n.realVia} at about ${fmt(Math.round(n.per * 10) / 10)} nerve per attempt.`);
            }
          }
          // Pace: from this script's daily readings, or your all-time average for running counts.
          if (left && p && !p.days && a.tag === "grind" && !NO_PACE.test(p.label + " " + a.desc)) {
            const mv = a.moved;
            if (mv && mv.week > 0 && mv.span >= 1) out.push(`At your pace over the last ${mv.span} day${mv.span === 1 ? "" : "s"} (${fmt(Math.round(mv.week / mv.span * 10) / 10)} a day), about ${daysTxt(left / (mv.week / mv.span))} to go.`);
            else if (ctx && p.stat && p.cur > 0 && Number(ctx.prof.age) > 30) { const r = p.cur / Number(ctx.prof.age); if (r > 0) out.push(`At your all-time average (${fmt(Math.round(r * 100) / 100)} a day), about ${daysTxt(left / r)} to go.`); }
          }
          if (left && p && /days in|days$/i.test(p.label) && a.tag === "passive") out.push(`At one a day that's ${fmt(left)} days: around ${new Date(Date.now() + left * 864e5).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}.`);
          return out;
        }

        // ---------- Progress over time (#33) ----------
        // The first refresh of each day is that day's starting point; 8 days are kept on this device.
        const dayKey = (d = new Date()) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
        let progSnaps = LS.get("tmt_prog_snaps", {});
        function recordProgress() {
          const today = dayKey(), cur = {};
          awards.forEach(a => { if (a.prog && !a.have) cur[a.key] = Math.round(a.prog.cur * 100) / 100; });
          const snap = progSnaps[today] || (progSnaps[today] = {});
          Object.keys(cur).forEach(k => { if (!(k in snap)) snap[k] = cur[k]; });
          const days = Object.keys(progSnaps).sort();
          while (days.length > 8) delete progSnaps[days.shift()];
          LS.set("tmt_prog_snaps", progSnaps);
          awards.forEach(a => { a.moved = progDelta(a); });
        }
        function progDelta(a) {
          if (!a.prog || a.have) return null;
          const today = dayKey(), days = Object.keys(progSnaps).sort();
          const base = progSnaps[today] && progSnaps[today][a.key];
          const old = days.find(d => d !== today && progSnaps[d][a.key] != null);
          const span = old ? Math.max(1, Math.round((new Date(today) - new Date(old)) / 864e5)) : 0;
          return { today: base != null ? Math.max(0, a.prog.cur - base) : 0, week: old ? Math.max(0, a.prog.cur - progSnaps[old][a.key]) : 0, span };
        }
        const movedTxt = mv => !mv ? "" : mv.today > 0 ? `+${short(Math.round(mv.today * 100) / 100)} today` : mv.week > 0 ? `+${short(Math.round(mv.week * 100) / 100)} in ${mv.span} day${mv.span === 1 ? "" : "s"}` : "";
        const movedKey = a => a.moved ? (a.moved.today > 0 ? 2e9 + a.moved.today / a.prog.target : a.moved.week > 0 ? a.moved.week / a.prog.target : -1) : -1;

        // ---------- Merits: upgrades and where to spend (#12) ----------
        // Each upgrade has 10 levels; level n costs n merits (55 to max one). Effects from the Torn wiki.
        const MERIT_UP = [
          ["Nerve Bar", "General", 1, " max nerve"], ["Critical Hit Rate", "Combat", 0.5, "% critical hit rate"], ["Life Points", "Combat", 5, "% max life"],
          ["Brawn", "Battle stats", 3, "% strength"], ["Protection", "Battle stats", 3, "% defense"], ["Sharpness", "Battle stats", 3, "% speed"], ["Evasion", "Battle stats", 3, "% dexterity"],
          ["Crime Progression", "General", 1, "% crime exp and skill gain"], ["Education Length", "General", -2, "% course time"], ["Bank Interest", "General", 5, "% bank interest"],
          ["Awareness", "General", 20, "% city finds"], ["Employee Effectiveness", "General", 1, " effectiveness"], ["Addiction Mitigation", "General", -2, "% addiction effects"],
          ["Stealth", "Combat", 0.2, " stealth"], ["Hospitalizing", "Combat", 5, "% hospital time"], ["Masterful Looting", "Combat", 5, "% mug money"],
          ["Crime Experience", "General", 3, "% Crimes 1.0 exp"],
          ...["Heavy Artillery", "Machine Gun", "Rifle", "SMG", "Shotgun", "Pistol", "Club", "Piercing", "Slashing", "Mechanical", "Temporary"].map(w => [w + " Mastery", "Weapon mastery", null, ""]),
        ].map(([name, grp, per, unit]) => ({ name, grp, per, unit, key: name.toLowerCase().replace(/[^a-z0-9]/g, "") }));
        const MASTERY_STAT = { "Heavy Artillery": "heahits", "Machine Gun": "machits", Rifle: "rifhits", SMG: "smghits", Shotgun: "shohits", Pistol: "pishits", Club: "axehits", Piercing: "piehits", Slashing: "slahits", Mechanical: "chahits", Temporary: "grehits" };
        const meritEffect = (u, lvl) => u.per == null ? `+${lvl}% damage, +${Math.round(lvl * 2) / 10} accuracy` : `${u.per > 0 ? "+" : "−"}${Math.round(Math.abs(u.per) * lvl * 10) / 10}${u.unit}`;
        // How much each focus values a level of each upgrade (higher = buy sooner). "main" = your main weapon's mastery.
        const FOCUS = {
          balanced: { label: "Balanced", w: { "Nerve Bar": 10, "Critical Hit Rate": 8, Brawn: 7, Protection: 7, Sharpness: 7, Evasion: 7, "Life Points": 6, "Crime Progression": 5, "Education Length": 5, "Bank Interest": 5, main: 4, Stealth: 2, Hospitalizing: 2, "Masterful Looting": 2, Awareness: 2, "Addiction Mitigation": 2, "Employee Effectiveness": 1, other: 0.5 } },
          fight: { label: "Fight", w: { Brawn: 10, Protection: 10, Sharpness: 10, Evasion: 10, "Critical Hit Rate": 9, "Life Points": 8, main: 7, "Nerve Bar": 5, Hospitalizing: 4, "Masterful Looting": 4, Stealth: 3, "Addiction Mitigation": 3, "Education Length": 2, "Bank Interest": 2, "Crime Progression": 2, Awareness: 1, "Employee Effectiveness": 1, other: 1 } },
          crime: { label: "Crimes", w: { "Nerve Bar": 10, "Crime Progression": 9, "Education Length": 4, Awareness: 4, "Bank Interest": 3, Brawn: 3, Protection: 3, Sharpness: 3, Evasion: 3, "Critical Hit Rate": 3, "Life Points": 2, main: 2, Stealth: 1, Hospitalizing: 1, "Masterful Looting": 1, "Addiction Mitigation": 1, "Employee Effectiveness": 1, other: 0.3 } },
          money: { label: "Money", w: { "Bank Interest": 10, "Nerve Bar": 7, "Education Length": 6, "Employee Effectiveness": 5, "Masterful Looting": 5, "Crime Progression": 4, Awareness: 3, Brawn: 3, Protection: 3, Sharpness: 3, Evasion: 3, "Critical Hit Rate": 3, "Life Points": 2, main: 2, Stealth: 1, Hospitalizing: 1, "Addiction Mitigation": 1, other: 0.3 } },
        };

        // Upgrade levels from the v1 merits selection; unspent merits from v2 if Torn returns them,
        // otherwise estimated as awards held + merits bought − merits used (you can correct it).
        async function loadMerits(u) {
          const levels = {};
          let has = false, avail = null;
          const take = (name, lvl) => { const k = String(name).toLowerCase().replace(/[^a-z0-9]/g, ""); if (k && !isNaN(lvl)) { levels[k] = Number(lvl); has = true; } };
          if (u.merits && typeof u.merits === "object" && !Array.isArray(u.merits)) Object.entries(u.merits).forEach(([k, v]) => { if (typeof v === "number") take(k, v); });
          const off = LS.get("tmt_v2merits_off", 0);
          if (Date.now() - off > 7 * 864e5) try {
            const d = await api("v2/user/merits");
            const m = d.merits || d;
            const pick = o => { if (!o || typeof o !== "object") return null; for (const [k, v] of Object.entries(o)) if (/^(available|unspent|unused|remaining|free)$/i.test(k) && typeof v === "number") return v; return null; };
            avail = pick(m) != null ? pick(m) : pick(m.points) != null ? pick(m.points) : pick(m.merits);
            const ups = Array.isArray(m.upgrades) ? m.upgrades : Array.isArray(m) ? m : null;
            if (ups) ups.forEach(x => { if (x && x.name != null && (x.level != null || x.value != null)) take(x.name, x.level != null ? x.level : x.value); });
            else if (m.upgrades && typeof m.upgrades === "object") Object.entries(m.upgrades).forEach(([k, v]) => { if (typeof v === "number") take(k, v); });
          } catch (e) { if (e.code === 4 || e.code === 16 || e.code === 22 || e.code === 23) LS.set("tmt_v2merits_off", Date.now()); }
          const used = Object.values(levels).reduce((n, l) => n + l * (l + 1) / 2, 0);
          return { levels, has, apiAvail: avail, used };
        }
        function meritInfo() {
          const m = lastCtx && lastCtx.merits; if (!m) return null;
          const earned = awards.filter(a => a.have).length + (Number(lastCtx.ps && lastCtx.ps.meritsbought) || 0);
          const est = earned - m.used, fix = LS.get("tmt_merit_fix", null);
          let avail = Math.max(0, est), src = "estimate";
          if (m.apiAvail != null) { avail = m.apiAvail; src = "torn"; }
          else if (fix && typeof fix.offset === "number") { avail = Math.max(0, est + fix.offset); src = "corrected"; }
          return { levels: m.levels, has: m.has, used: m.used, earned, est, avail, src };
        }
        function mainWeapon() {
          if (state.mainWeapon && MASTERY_STAT[state.mainWeapon]) return state.mainWeapon;
          const ps0 = (lastCtx && lastCtx.ps) || {};
          return Object.keys(MASTERY_STAT).sort((x, y) => (Number(ps0[MASTERY_STAT[y]]) || 0) - (Number(ps0[MASTERY_STAT[x]]) || 0))[0];
        }
        // Greedy: buy the next level with the most value per merit until the merits run out.
        function meritPlan(info) {
          const f = FOCUS[state.meritFocus] || FOCUS.balanced, main = mainWeapon() + " Mastery";
          const lv = {}; MERIT_UP.forEach(u => { lv[u.key] = info.levels[u.key] || 0; });
          const wOf = u => u.grp === "Weapon mastery" ? (u.name === main ? f.w.main : f.w.other) : (f.w[u.name] || 0);
          let left = info.avail; const buys = {};
          for (let guard = 0; guard < 400; guard++) {
            let best = null;
            MERIT_UP.forEach(u => {
              const l = lv[u.key], cost = l + 1, w = wOf(u);
              if (l >= 10 || cost > left || w <= 0) return;
              const r = w / cost;
              if (!best || r > best.r + 1e-9 || (Math.abs(r - best.r) < 1e-9 && cost < best.cost)) best = { u, cost, r };
            });
            if (!best) break;
            const b = buys[best.u.key] || (buys[best.u.key] = { u: best.u, from: lv[best.u.key], to: lv[best.u.key], cost: 0, order: Object.keys(buys).length });
            b.to++; b.cost += best.cost; lv[best.u.key]++; left -= best.cost;
          }
          return { buys: Object.values(buys).sort((a, b) => a.order - b.order), left, main };
        }

        // ---------- Nerve-full reminder (#55) ----------
        // Checks your nerve bar at most every 5 minutes (and not before it could be full), on any Torn page.
        function nerveBanner() {
          let el = null;
          const hide = () => { if (el) { el.remove(); el = null; } };
          const draw = s => {
            // No crimes while flying or abroad, so no reminder there (Torn marks the page body when you are).
            const away = () => { const d = (document.body && document.body.dataset) || {}; return d.traveling === "true" || d.abroad === "true" || !!document.querySelector(".content-wrapper.travelling"); };
            if (!state.nerveBanner || !s.full || s.dismissed || overlay || away() || (s.busy && (!s.until || Date.now() < s.until)) || /sid=crimes/.test(location.href)) return hide();
            const next = LS.get("tmt_next", null);
            if (!el) {
              el = document.createElement("div"); el.id = "tmt-nb"; el.setAttribute("role", "status");
              el.addEventListener("click", e => {
                const b = e.target.closest("[data-nb]"); if (!b) return;
                if (b.dataset.nb === "x") { const st = LS.get("tmt_nb", {}); st.dismissed = true; LS.set("tmt_nb", st); hide(); }
                else if (b.dataset.nb === "plan") { e.preventDefault(); state.status = "plan"; saveFilters(); hide(); btn.click(); }
              });
              HUB.stack().appendChild(el);
            }
            el.innerHTML = `<span class="nb-t">⚡ Nerve full${s.max ? ` (${fmt(s.cur)}/${fmt(s.max)})` : ""}. Regen is being wasted.</span>
              ${next && next.url ? `<a class="nb-b" href="${esc(next.url)}">${esc(next.name)}</a>` : `<a class="nb-b" href="#" data-nb="plan">Nerve plan</a>`}
              <button type="button" class="nb-x" data-nb="x" aria-label="Dismiss">✕</button>`;
          };
          const tick = async () => {
            if (!state.nerveBanner || !getKey()) return hide();
            const s = LS.get("tmt_nb", { next: 0 });
            if (Date.now() >= (s.next || 0)) {
              s.next = Date.now() + 3e5; LS.set("tmt_nb", s); // claim this check so other open tabs skip it
              try {
                const d = await api("user/?selections=bars,basic");
                const n = d.nerve || {}, stt = d.status || {};
                // Hospital, jail, flying or abroad: no crimes, so no reminder until that ends.
                const busy = /hospital|jail|travel|abroad|federal/i.test(String(stt.state || ""));
                const until = busy && Number(stt.until) > 0 ? Number(stt.until) * 1000 : 0;
                const full = Number(n.maximum) > 0 && Number(n.current) >= Number(n.maximum);
                if (!full) s.dismissed = false;
                // While nerve is full, look again sooner: to catch you landing in hospital or jail, or getting out.
                const wait = !full ? Math.max(3e5, (Number(n.fulltime) || 0) * 1000) : busy && until ? Math.min(3e5, Math.max(3e4, until + 5000 - Date.now())) : 12e4;
                Object.assign(s, { full, busy, until, cur: Number(n.current) || 0, max: Number(n.maximum) || 0, t: Date.now(), next: Date.now() + wait });
              } catch (e) { s.next = Date.now() + 9e5; }
              LS.set("tmt_nb", s);
            }
            draw(s);
          };
          tick();
          setInterval(tick, 6e4);
          // The combined script's Settings has the same switch.
          window.addEventListener("tah-nerve-banner", e => { state.nerveBanner = !!e.detail; saveFilters(); const st = LS.get("tmt_nb", {}); st.next = 0; st.dismissed = false; LS.set("tmt_nb", st); tick(); });
          window.addEventListener("storage", e => { if (e.key === "tmt_nb") draw(LS.get("tmt_nb", {})); });
        }

        // ---------- State ----------
        let awards = [], player = null, loading = false, popInfo = { n: 0, src: "" };
        let awOpen = null; // Nerve plan: the award bubble that's open ("<step>:<award key>")
        const SAVED = ["status", "kind", "tag", "sort", "hideLimited", "customPop", "nerveMode", "nerveBudget", "planScope", "past100", "wProg", "wUnk", "moneyPen", "nerveBanner", "meritFocus", "mainWeapon", "showFilters", "skillSort", "lastView", "skipCrimes"];
        const state = Object.assign({ status: "missing", kind: "all", tag: "all", sort: "ease", hideLimited: true, q: "", customPop: 0, nerveMode: "rate", nerveBudget: 288, planScope: "all", past100: "last",
          wProg: 60, wUnk: 75, moneyPen: 10, nerveBanner: true, meritFocus: "balanced", mainWeapon: "", showFilters: false, skillSort: "merits", skipCrimes: [] }, LS.get("tmt_filters", {}));
        state.q = "";
        if (state.status === "settings") state.status = "plan";
        let prevStatus = "plan";
        // New tab or Settings: start at the top rather than keeping the old page's scroll position.
        const toTop = () => document.querySelectorAll(".tmt .body").forEach(b => { b.scrollTop = 0; });
        const openDetails = new Set();
        const PLANNERS = ["plan", "skills", "merits"];
        const VIEWS = [["missing", "Missing"], ["close", "Almost done (75%+)"], ["goals", "Goals"], ["moving", "Moving lately"], ["recent", "Recently earned"], ["have", "Have"], ["all", "All"]];
        const TABS = [["awards", "Awards"], ["plan", "Nerve plan"], ["skills", "Crime skills"], ["merits", "Merits"]];
        const SORTS = [["ease", "Ease score"], ["progress", "Your progress"], ["nerve", "Least nerve to finish"], ["moved", "Recent progress"], ["holders", "Most holders"], ["name", "Name"]];
        const expanded = new Set(LS.get("tmt_expanded", []));
        const goals = new Set(LS.get("tmt_goals", []));
        let msg = { text: "", err: false };
        const saveFilters = () => LS.set("tmt_filters", Object.fromEntries(SAVED.map(k => [k, state[k]])));
        const saveExpanded = () => LS.set("tmt_expanded", [...expanded].slice(-1000));
        const saveGoals = () => LS.set("tmt_goals", [...goals]);

        // ---------- #3 Player population ----------
        // Tries Torn's stats selection for a total-player figure (cached 24 h); falls back to the
        // most-held award's holder count. A number you enter in the panel overrides both.
        async function loadPopulation(force) {
          let p = LS.get("tmt_pop", null);
          if (!force && p && Date.now() - p.ts < 864e5) return p;
          p = { ts: Date.now(), n: 0 };
          try {
            const d = await api("torn/?selections=stats");
            const s = d.stats || d;
            const key = Object.keys(s).find(k => /^(users_?total|total_?users|users)$/i.test(k));
            if (key && Number(s[key]) > 0) p = { ts: Date.now(), n: Number(s[key]), field: key };
          } catch (e) { /* not available: use fallback */ }
          LS.set("tmt_pop", p);
          return p;
        }
        function applyPopulation(stored) {
          const maxCirc = Math.max(1, ...awards.map(a => a.circ));
          if (state.customPop > 0) popInfo = { n: state.customPop, src: "your number" };
          else if (stored && stored.n > maxCirc) popInfo = { n: stored.n, src: "Torn's total player count (includes inactive accounts)" };
          else popInfo = { n: maxCirc, src: "estimate: holders of the most common award" };
          awards.forEach(a => { a.share = a.circ / maxCirc * 100; a.pctPlayers = a.circ / popInfo.n * 100; a.ease = easeFor(a); });
        }

        // ---------- Debug export: real data for improving the progress matching ----------
        // Copies award wording, your raw stat names/values and what the script matched. Never includes your API key.
        let lastCtx = null;
        async function copyDebug() {
          setMsg("Gathering debug data (1 extra API call)…"); renderMsg();
          let v2stats = null;
          try { v2stats = await api("v2/user/personalstats?cat=all"); } catch (e) { v2stats = { error: e.message }; }
          const prof = lastCtx ? lastCtx.prof : {};
          const data = {
            script: "Torn Merit Tracker " + VERSION,
            created: new Date().toISOString(),
            profile: { level: prof.level, age: prof.age, rank: prof.rank, faction_days: prof.faction && prof.faction.days_in_faction, awards: prof.awards,
              married_days: prof.married && prof.married.duration, education_completed: Array.isArray(prof.education_completed) ? prof.education_completed.length : null },
            personalstats_v1: lastCtx ? lastCtx.ps : null,
            personalstats_v2: v2stats,
            awards: awards.map(a => ({ k: a.kind[0], id: a.id, name: a.name, desc: a.desc, cat: a.cat, rarity: a.rarity, circ: a.circ, have: a.have ? 1 : 0, tag: a.tag,
              match: a.prog ? [a.prog.label, Math.round(a.prog.cur * 100) / 100, a.prog.target] : null })),
          };
          const json = JSON.stringify(data);
          let ok = false;
          try { await navigator.clipboard.writeText(json); ok = true; }
          catch (e) {
            const ta = document.createElement("textarea"); ta.value = json; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
            document.body.appendChild(ta); ta.select(); try { ok = document.execCommand("copy"); } catch (e2) {} ta.remove();
          }
          setMsg(ok ? `Copied debug data (${Math.round(json.length / 1024)} KB). Paste it into your chat with Claude.` : "Couldn't copy to the clipboard.", !ok);
          renderMsg();
        }

        // ---------- Load ----------
        // Honor categories: v2 honors carry a type title that the v1 list doesn't (cached with the catalog).
        async function honorTypes() {
          try {
            const d = await api("v2/torn/honors");
            const out = {};
            toList(d.honors).forEach(h => { const t = h.type; const title = t && typeof t === "object" ? (t.title || t.name) : (typeof t === "string" && isNaN(t) ? t : null); if (title) out[h.id] = title; });
            return out;
          } catch (e) { return {}; }
        }
        async function eduList() {
          let c = LS.get("tmt_edu", null);
          if (c && Date.now() - c.ts < 7 * 864e5) return c.list;
          try {
            const d = await api("v2/torn/education");
            const list = toList(d.education).map(x => ({ name: String(x.name || ""), ids: toList(x.courses).map(k => +k.id) })).filter(x => x.name && x.ids.length);
            if (list.length) LS.set("tmt_edu", { ts: Date.now(), list });
            return list;
          } catch (e) { return c ? c.list : null; }
        }
        const PERK_LISTS = ["job_perks", "property_perks", "stock_perks", "merit_perks", "education_perks", "enhancer_perks", "company_perks", "faction_perks", "book_perks"];

        async function loadAll(force) {
          if (loading) return;
          loading = true; setMsg("Loading…"); renderAll();
          try {
            let catalog = LS.get("tmt_catalog", null);
            if (force || !catalog || Date.now() - catalog.ts > 864e5 || !catalog.htypes) {
              const t = await api("torn/?selections=honors,medals");
              catalog = { ts: Date.now(), honors: t.honors, medals: t.medals, htypes: await honorTypes() };
              LS.set("tmt_catalog", catalog);
            }
            // One call: profile (level, rank, age, faction, marriage), awards, personal stats, education, perks, merits.
            let u;
            for (const sel of ["profile,honors,medals,personalstats,education,perks,merits", "profile,honors,medals,personalstats,education", "profile,honors,medals,personalstats", "profile,honors,medals"]) {
              try { u = await api("user/?selections=" + sel); break; }
              catch (e) { if (e.code !== 16 && e.code !== 4) throw e; }
            }
            if (!u) throw new Error("Couldn't read your awards with this key.");
            const hH = awardedMap(u.honors_awarded, u.honors_time), hM = awardedMap(u.medals_awarded, u.medals_time);
            player = { name: u.name, id: u.player_id };
            const [edu, merits] = await Promise.all([eduList(), loadMerits(u)]);
            const ctx = { ps: u.personalstats || null, prof: u, edu };
            ctx.perksCount = PERK_LISTS.some(l => Array.isArray(u[l])) ? PERK_LISTS.reduce((n, l) => n + (Array.isArray(u[l]) ? u[l].length : 0), 0) : undefined;
            ctx.merits = merits;
            if (ctx.ps) recordNetworth(ctx.ps.networth);
            lastCtx = ctx;
            ctx.rates = ctx.ps ? await loadRates(ctx, hH, hM, force) : {};
            const norm = (a, kind) => {
              const tt = (a.type && typeof a.type === "object") ? (a.type.title || a.type.name) : null;
              const map = kind === "honor" ? hH : hM;
              const o = {
                id: +a.id, kind, key: kind + a.id, name: (a.name || ("#" + a.id)).replace(/\s+/g, " ").trim(), desc: (a.description || "").trim(),
                cat: kind === "medal" ? (MEDAL_CAT[a.type] || tt || a.type || "") : (catalog.htypes[a.id] || tt || ""),
                rarity: a.rarity || "", circ: Number(a.circulation) || 0,
                have: map.has(+a.id), earned: map.get(+a.id) || 0,
              };
              if (!o.cat) o.cat = guideFor(o).area;
              o.tag = tagFor(o);
              o.prog = o.tag === "legacy" && !o.have ? null : progressFor(o, ctx);
              return o;
            };
            // Default honor bars (country flags etc.) are free for everyone and aren't awards, so they're left out.
            awards = toList(catalog.honors).map(a => norm(a, "honor")).filter(a => !isDefaultBar(a))
              .concat(toList(catalog.medals).map(a => norm(a, "medal")));
            awards.forEach(o => { o.nerve = o.tag === "legacy" ? null : nerveFor(o, ctx); });
            recordProgress();
            applyPopulation(await loadPopulation(force));
            const plan = buildPlan();
            LS.set("tmt_next", plan && plan.steps.length ? { name: plan.steps[0].action, url: plan.steps[0].url } : null);
            const open = awards.filter(a => !a.have && !unobtainable(a));
            const known = open.filter(a => a.prog).length;
            setMsg(ctx.ps ? `Progress shown for ${known} of the ${open.length} awards you can still earn. The rest need a one-off action, not a count.` : "Your key can't read personal stats, so progress isn't shown. A Limited key fixes this.");
          } catch (e) {
            setMsg(e.message === "NOKEY" ? "" : e.message, true);
          }
          loading = false; renderAll();
        }

        // Re-run progress after a "Wrong stat?" change, without new API calls.
        function rematch(a) {
          if (!lastCtx) return;
          Object.values(progSnaps).forEach(d => { delete d[a.key]; });
          LS.set("tmt_prog_snaps", progSnaps);
          a.prog = a.tag === "legacy" && !a.have ? null : progressFor(a, lastCtx);
          a.nerve = a.tag === "legacy" ? null : nerveFor(a, lastCtx);
          a.ease = easeFor(a);
          a.moved = progDelta(a);
        }

        // ---------- Filtering / sorting ----------
        function visible() {
          const q = state.q.trim().toLowerCase();
          let list = awards.filter(a => {
            if (state.status === "missing" && a.have) return false;
            if (state.status === "have" && !a.have) return false;
            if (state.status === "goals" && !goals.has(a.key)) return false;
            if (state.status === "recent" && !a.have) return false;
            if (state.status === "close" && (a.have || !a.prog || a.prog.pct < 75)) return false;
            if (state.status === "moving" && !movedTxt(a.moved)) return false;
            if (state.kind !== "all" && a.kind !== state.kind) return false;
            if (state.tag === "nerve") { if (!a.nerve) return false; }
            else if (state.tag !== "all" && a.tag !== state.tag) return false;
            if (state.hideLimited && unobtainable(a) && state.status !== "goals") return false;
            if (q && !a.name.toLowerCase().includes(q) && !a.desc.toLowerCase().includes(q)) return false;
            return true;
          });
          const by = {
            ease: (a, b) => b.ease - a.ease || b.circ - a.circ,
            progress: (a, b) => (b.prog ? b.prog.pct : -1) - (a.prog ? a.prog.pct : -1) || b.circ - a.circ,
            holders: (a, b) => b.circ - a.circ,
            nerve: (a, b) => nerveKey(a) - nerveKey(b) || b.ease - a.ease,
            moved: (a, b) => movedKey(b) - movedKey(a) || b.ease - a.ease,
            name: (a, b) => a.name.localeCompare(b.name),
          }[state.status === "moving" ? "moved" : state.sort] || ((a, b) => b.ease - a.ease);
          if (state.status === "recent") list.sort((a, b) => b.earned - a.earned || a.name.localeCompare(b.name));
          else list.sort((a, b) => (goals.has(b.key) - goals.has(a.key)) || by(a, b));
          return list;
        }

        // ---------- #11 CSV ----------
        function toCSV(list) {
          const cols = ["type", "id", "name", "requirement", "tag", "rarity", "holders", "pct_players", "progress_current", "progress_target", "progress_pct", "min_nerve_to_finish", "nerve_at_my_rate", "ease_score", "status", "earned_date", "goal"];
          const q = v => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
          return [cols.join(",")].concat(list.map(a => [
            a.kind, a.id, a.name, a.desc, TAGS[a.tag].label, a.rarity, a.circ, a.pctPlayers.toFixed(3),
            a.prog ? Math.round(a.prog.cur * 100) / 100 : "", a.prog ? a.prog.target : "", a.prog ? a.prog.pct.toFixed(1) : "",
            a.nerve && a.nerve.min != null ? a.nerve.min : "", a.nerve && a.nerve.min != null ? a.nerve.real : "", a.ease, a.have ? "have" : "need", a.earned ? new Date(a.earned * 1000).toISOString().slice(0, 10) : "", goals.has(a.key) ? "yes" : "",
          ].map(q).join(","))).join("\n");
        }
        async function copyCSV() {
          const csv = toCSV(visible());
          try { await navigator.clipboard.writeText(csv); setMsg("Copied " + visible().length + " rows as CSV. Paste into a spreadsheet."); }
          catch (e) {
            const ta = document.createElement("textarea"); ta.value = csv; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0"; document.body.appendChild(ta); ta.select();
            let ok = false; try { ok = document.execCommand("copy"); } catch (e2) {}
            ta.remove(); setMsg(ok ? "Copied CSV." : "Couldn't copy. Try Download instead.", !ok);
          }
          renderMsg();
        }
        function downloadCSV() {
          const blob = new Blob([toCSV(visible())], { type: "text/csv" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob); a.download = "torn-awards-" + new Date().toISOString().slice(0, 10) + ".csv";
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          setMsg("Download started. If nothing happens (some in-app browsers block downloads), use Copy CSV."); renderMsg();
        }

        // ---------- UI ----------
        const css = `
        #tmt-btn{position:fixed;left:calc(10px + env(safe-area-inset-left,0px));bottom:calc(70px + env(safe-area-inset-bottom,0px));z-index:999990;
          font:700 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;letter-spacing:.08em;background:#1f2124;color:#e2b04a;border:1px solid #e2b04a;border-radius:18px;padding:9px 13px;box-shadow:0 2px 10px rgba(0,0,0,.5);cursor:pointer}
        .tmt{--bg:#141516;--sf:#1e2022;--sf2:#26292c;--ln:#33363a;--ink:#ecebe7;--mu:#9a9da3;--ac:#e2b04a;--ho:#7ea3dc;--me:#d79a64;--ok:#6cc28e;--bad:#ff7b6b;
          background:var(--bg);color:var(--ink);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-align:left;-webkit-text-size-adjust:100%}
        .tmt *{box-sizing:border-box}
        .tmt.overlay{position:fixed;inset:0;z-index:999995;display:flex;flex-direction:column;
          padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
        .tmt.inline{border:1px solid var(--ln);border-radius:6px;margin:0 0 12px;overflow:hidden}
        .tmt .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--ln);background:var(--sf)}
        .tmt .hd h2{margin:0;flex:1;font:800 17px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:var(--ink)}
        .tmt .hd h2 b{color:var(--ac)}
        .tmt .hd .cog{display:inline-flex;align-items:center;justify-content:center;width:40px;height:36px;padding:0;color:var(--mu)}
        .tmt .hd .cog.on{background:#2e2716;border-color:var(--ac);color:var(--ac)}
        .tmt .sett h3.sec:first-child{margin-top:4px} .tmt .crl{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px} .tmt .crl .sw-b{margin:0;padding:4px 10px;font-size:13px}
        .tmt button{font:600 13px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;border-radius:6px;padding:7px 11px;border:1px solid var(--ln);background:transparent;color:var(--ink);cursor:pointer}
        .tmt button:focus-visible,.tmt .card:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
        .tmt button.pri{background:var(--ac);border-color:var(--ac);color:#141516}
        .tmt .body{padding:12px;display:flex;flex-direction:column;gap:12px}
        .tmt.overlay .body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-bottom:30px}
        .tmt.inline .body{max-height:75vh;overflow-y:auto}
        .tmt .msg{font-size:13px;color:var(--mu);margin:0} .tmt .msg.err{color:var(--bad)}
        .tmt .tiles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
        .tmt button.ti{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:8px 2px 7px;border-radius:10px;background:var(--sf);border:1px solid var(--ln);min-width:0;line-height:1.1}
        .tmt .ti .tv{white-space:nowrap;font-variant-numeric:tabular-nums}
        .tmt .ti b{font-size:17px;color:var(--ink)} .tmt .ti .tv span{font-size:11px;color:var(--mu);font-weight:500}
        .tmt .ti small{font-size:9.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.05em;margin-top:4px;font-weight:600}
        .tmt button.ti.on{border-color:#4a3c1c;background:#221f18} .tmt .ti.on b{color:var(--ac)}
        .tmt .seg.tabs button{padding:9px 4px;font-size:13px;font-weight:600}
        .tmt.overlay .seg.tabs{position:sticky;top:-12px;z-index:3;box-shadow:0 -12px 0 var(--bg),0 6px 10px -6px rgba(0,0,0,.6)}
        .tmt .bar{display:flex;gap:8px;align-items:stretch}
        .tmt .bar select.view{flex:1;font-weight:600;padding:9px 10px;border-radius:8px;font-size:15px}
        .tmt button.fbtn{display:inline-flex;align-items:center;gap:6px;border-radius:8px;background:var(--sf)}
        .tmt button.fbtn.on{background:var(--sf2);border-color:#4a3c1c;color:var(--ac)}
        .tmt .fbtn i{font-style:normal;font-size:11px;background:var(--ac);color:#141516;border-radius:999px;padding:1px 6px;font-weight:700}
        .tmt .pset select{min-width:0;max-width:100%}
        .tmt .pset .acts{display:flex;flex-wrap:wrap;gap:6px}
        .tmt .inl{display:flex;align-items:center;gap:8px;min-width:0} .tmt .inl small{color:var(--mu);font-size:12px;line-height:1.3}
        .tmt .fld>*{min-width:0}
        .tmt .pset .inl input.num{width:68px;flex:none}
        .tmt .inl small{min-width:0}
        .tmt button.lnk{border:0;padding:0;color:var(--ac);background:none;justify-self:start;font-size:12.5px}
        .tmt .cat{font-size:10px;color:var(--mu);letter-spacing:.05em;padding:1px 2px;text-transform:uppercase;font-weight:600}
        .tmt .mv{color:var(--ok);font-weight:700;white-space:nowrap}
        .tmt a.go,.tmt .gd .lk a.go{display:inline-block;font-size:12px;font-weight:700;color:#141516 !important;background:var(--ac);border:0;border-radius:999px;padding:3px 11px;text-decoration:none !important;line-height:1.35;white-space:nowrap}
        .tmt .tl-r{display:flex;align-items:center;gap:8px}
        .tmt .ov{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12px;color:var(--mu)} .tmt .ov select{flex:1;font-size:13px;padding:5px 7px}
        .tmt .sks{display:flex;flex-direction:column;gap:8px}
        .tmt .sk{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px}
        .tmt .sk-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
        .tmt .sk-lv{font-weight:800;font-size:18px;font-variant-numeric:tabular-nums} .tmt .sk-lv small{font-size:11px;color:var(--mu);font-weight:600}
        .tmt .sk .pb{margin-top:4px}
        .tmt .sk-sub{font-size:12px;color:var(--mu);margin-top:5px;font-variant-numeric:tabular-nums}
        .tmt .sk-h{font-size:12.5px;margin-top:6px;font-variant-numeric:tabular-nums}
        .tmt .sk-f{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px;font-size:12px;color:var(--mu)}
        .tmt .mr{padding:9px 0;border-bottom:1px solid var(--ln)} .tmt .mr:last-child{border-bottom:0}
        .tmt .mr-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
        .tmt .mr-l{font-variant-numeric:tabular-nums;font-weight:700;font-size:13px}
        .tmt .pips{display:grid;grid-template-columns:repeat(10,1fr);gap:3px;margin:6px 0 4px}
        .tmt .pips i{height:5px;border-radius:2px;background:var(--sf2)} .tmt .pips i.on{background:var(--ac)}
        .tmt input,.tmt select{font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:var(--sf);border:1px solid var(--ln);border-radius:4px;padding:7px 9px;min-width:0}
        .tmt input[type=search]{width:100%;border-radius:8px;padding:9px 10px;font-size:15px}
        .tmt input.num{width:120px}
        .tmt .acts{display:flex;flex-wrap:wrap;gap:6px}
        .tmt .acts button{padding:5px 9px;font-size:12px}
        .tmt .list{display:flex;flex-direction:column;gap:8px}
        .tmt .list .count{margin-bottom:-2px}
        .tmt .card{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;cursor:pointer}
        .tmt .card.have{opacity:.62}
        .tmt .card.goal{border-color:var(--ac)}
        .tmt .top{display:flex;gap:10px;align-items:flex-start}
        .tmt .star{border:0;background:none;padding:0 2px;font-size:18px;line-height:1;color:var(--mu)}
        .tmt .star.on{color:var(--ac)}
        .tmt .nm{flex:1;min-width:0;font-weight:700}
        .tmt .ds{color:var(--mu);font-size:13px;font-weight:400}
        .tmt .rt{text-align:right;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;display:flex;flex-direction:column;gap:2px;align-items:flex-end}
        .tmt .ease{font-weight:700;font-size:15px;color:var(--ac)}
        .tmt .chips{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:3px}
        .tmt .tag{font-weight:700;font-size:10px;letter-spacing:.07em;text-transform:uppercase;border:1px solid currentColor;border-radius:3px;padding:1px 5px}
        .tmt .tag.honor{color:var(--ho)} .tmt .tag.medal{color:var(--me)} .tmt .tag.t{color:var(--mu)}
        .tmt .tag.event{color:var(--bad)} .tmt .tag.money{color:var(--ok)}
        .tmt .nv{margin-top:4px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--ac)}
        .tmt .plan{display:flex;flex-direction:column;gap:10px}
        .tmt .pset{display:grid;grid-template-columns:auto 1fr;gap:10px 12px;align-items:center;background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:12px}
        .tmt .fld{display:contents}
        .tmt .fld>span{font-size:12px;color:var(--mu);white-space:nowrap}
        .tmt .pset input.num{width:100%;max-width:110px;font-variant-numeric:tabular-nums}
        .tmt .seg{display:flex;background:var(--bg);border:1px solid var(--ln);border-radius:8px;padding:2px;gap:2px;min-width:0}
        .tmt .seg button{flex:1 1 auto;border:0;border-radius:6px;padding:7px 5px;font-size:12.5px;color:var(--mu);background:transparent;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
        .tmt .seg button.on{background:var(--sf2);color:var(--ink);box-shadow:inset 0 0 0 1px var(--ln)}
        .tmt .hero{display:flex;align-items:center;gap:16px;padding:16px;border-radius:12px;background:linear-gradient(135deg,#2a2416,#1e2022 70%);border:1px solid #4a3c1c}
        .tmt .hero-main{display:flex;align-items:baseline;gap:6px}
        .tmt .hero .big{font-size:40px;font-weight:800;line-height:1;color:var(--ac);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
        .tmt .hero .unit{font-size:15px;font-weight:700;color:var(--ac)}
        .tmt .hero-sub{font-size:13px;color:var(--mu);line-height:1.5}
        .tmt .hero-sub b{color:var(--ink)}
        .tmt .miles{display:grid;grid-template-columns:repeat(auto-fit,minmax(60px,1fr));gap:6px}
        .tmt .ms{background:var(--sf);border:1px solid var(--ln);border-radius:8px;padding:8px 6px;text-align:center}
        .tmt .ms b{display:block;font-size:18px;font-variant-numeric:tabular-nums}
        .tmt .ms small{display:block;font-size:10.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.05em;margin-top:2px}
        .tmt .ms.all{border-color:#4a3c1c} .tmt .ms.all b{color:var(--ac)}
        .tmt h3.sec{margin:8px 0 0;font-size:11px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.09em}
        .tmt .split{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:4px 12px}
        .tmt .sp{padding:10px 0;border-bottom:1px solid var(--ln)} .tmt .sp:last-child{border-bottom:0}
        .tmt .sp-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
        .tmt .sp-name{font-weight:600;min-width:0}
        .tmt .sw-b{margin-right:8px;padding:1px 8px;border-radius:10px;border:1px solid var(--ln);background:transparent;color:var(--mu);font:600 11px/18px inherit;cursor:pointer;vertical-align:1px}
        .tmt .sw-b.on{border-color:var(--ac);color:var(--ac)} .tmt .sp.off .sp-name{color:var(--mu);font-weight:500} .tmt .sk-n{margin-left:6px;font-size:12px;font-weight:500;color:var(--mu)}
        .tmt .sp-val{white-space:nowrap;font-variant-numeric:tabular-nums} .tmt .sp-val b{font-size:15px} .tmt .sp-val span{color:var(--mu);font-size:12px;margin-left:6px;display:inline-block;min-width:30px;text-align:right}
        .tmt .sp-bar{height:5px;background:var(--sf2);border-radius:3px;margin:6px 0 4px;overflow:hidden}
        .tmt .sp-bar i{display:block;height:100%;background:var(--ac);border-radius:3px}
        .tmt .sp-sub{font-size:12px;color:var(--mu);font-variant-numeric:tabular-nums}
        .tmt .q{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:var(--sf2);color:var(--mu);font-size:10px;font-weight:700;margin-left:6px;vertical-align:1px}
        .tmt .path{display:flex;flex-direction:column}
        .tmt .ph{display:flex;justify-content:space-between;align-items:baseline;padding:12px 0 2px;font-weight:700;font-size:14px}
        .tmt .ph span:last-child{font-weight:400;font-size:12px;color:var(--mu)}
        .tmt ol.tl{list-style:none;margin:0;padding:0 0 0 20px;position:relative}
        .tmt ol.tl::before{content:"";position:absolute;left:5px;top:16px;bottom:16px;width:2px;background:var(--ln);border-radius:1px}
        .tmt ol.tl li{position:relative;padding:9px 0}
        .tmt ol.tl li::before{content:"";position:absolute;left:-19px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--bg);border:2px solid var(--ac)}
        .tmt .tl-top{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
        .tmt .tl-top b{font-size:14px;min-width:0}
        .tmt .day{font-size:12px;font-weight:700;color:var(--ac);white-space:nowrap;font-variant-numeric:tabular-nums}
        .tmt .tl-sub{font-size:12px;color:var(--mu);margin-top:1px;font-variant-numeric:tabular-nums}
        .tmt .aw{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
        .tmt .pill{font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--sf);border:1px solid var(--ln);color:var(--ink);line-height:1.3}
        .tmt .pill.medal{border-color:#5a4632} .tmt .pill.honor{border-color:#33435c}
        .tmt .aw button.pill{font:500 11.5px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:3px 8px;border-radius:999px;background:var(--sf);color:var(--ink);cursor:pointer}
        .tmt .aw button.pill.on{background:var(--ac);border-color:var(--ac);color:#141516}
        .tmt .awi{margin-top:6px;padding:8px 10px;border-radius:10px;background:var(--sf);border:1px solid var(--ln);font-size:12.5px;line-height:1.45;display:flex;flex-direction:column;gap:3px}
        .tmt .awi-h{display:flex;justify-content:space-between;gap:8px} .tmt .awi-h span,.tmt .awi-s{color:var(--mu)}
        .tmt .use{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
        .tmt .u{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:10px 8px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:2px;min-width:0}
        .tmt .u.on{border-color:#4a3c1c}
        .tmt .u b{font-size:20px;font-variant-numeric:tabular-nums} .tmt .u.on b{color:var(--ac)}
        .tmt .u small{font-size:10.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.04em;line-height:1.25}
        .tmt .u .ds{font-size:11px;line-height:1.3}
        .tmt .u button{margin-top:auto;padding:4px 12px;font-size:12px;border-radius:999px}
        .tmt .u small,.tmt .u .ds{margin-bottom:4px}
        .tmt .u button[aria-pressed="true"]{background:var(--sf2);color:var(--ac);border-color:#4a3c1c}
        .tmt button.more{width:100%;padding:10px}
        .tmt .got{color:var(--ok);font-weight:700}
        .tmt .pb{margin-top:6px;display:flex;align-items:center;gap:8px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--mu)}
        .tmt .pb .bar{flex:1;height:6px;background:var(--sf2);border-radius:3px;overflow:hidden}
        .tmt .pb .bar i{display:block;height:100%;background:var(--ac)}
        .tmt .pb .bar i.full{background:var(--ok)}
        .tmt .gd{margin-top:10px;padding-top:10px;border-top:1px solid var(--ln);font-size:13px}
        .tmt .gd h4{margin:0 0 6px;color:var(--ac);font-size:13px;text-transform:uppercase;letter-spacing:.05em}
        .tmt .gd ul{margin:6px 0;padding-left:18px} .tmt .gd li{margin-bottom:3px}
        .tmt .gd .lk{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
        .tmt .gd a{color:var(--ink) !important;border:1px solid var(--ln);border-radius:6px;padding:4px 9px;text-decoration:none !important;font-weight:700;font-size:12px}
        .tmt .warn{color:var(--me);font-weight:700}
        .tmt .keybox{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--sf);border:1px solid var(--ln);border-radius:6px;padding:12px}
        .tmt .keybox input{font-family:ui-monospace,Menlo,monospace;letter-spacing:.1em;flex:1 1 180px}
        .tmt details.tos{flex-basis:100%;background:var(--bg)}
        .tmt .tos table{width:100%;border-collapse:collapse;margin-top:8px}
        .tmt .tos td{padding:5px 4px!important;border:0!important;border-bottom:1px solid var(--ln)!important;background:transparent!important;color:var(--ink)!important;font-size:12.5px!important;vertical-align:top!important;text-align:left!important}
        .tmt .tos td:first-child{color:var(--mu)!important;white-space:nowrap;font-weight:600!important}
        .tmt details{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:9px 12px}
        .tmt summary{cursor:pointer;color:var(--mu);font-size:13px}
        .tmt details .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
        #tmt-nb{position:fixed;left:calc(8px + env(safe-area-inset-left,0px));right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px));z-index:999989;
          display:flex;align-items:center;gap:10px;padding:9px 8px 9px 12px;border-radius:12px;background:#2a2416 !important;border:1px solid #6b5626;color:#ecebe7 !important;
          font:600 13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5);text-align:left}
        #tmt-nb .nb-t{flex:1;min-width:0;color:#ecebe7 !important}
        #tmt-nb .nb-b{white-space:nowrap;background:#e2b04a !important;color:#141516 !important;border-radius:999px;padding:5px 11px;text-decoration:none !important;font-weight:700;font-size:12px}
        #tmt-nb .nb-x{background:none !important;border:0;color:#9a9da3 !important;font-size:15px;padding:4px 6px;cursor:pointer;line-height:1}
        `;
        const style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);

        const views = []; // {el, mode}

        function makeView(mode) {
          const el = document.createElement("div");
          el.className = "tmt " + mode;
          el.innerHTML = `<div class="hd"><h2>Merit <b>Tracker</b></h2><button type="button" class="gi" data-a="guide" aria-label="Guide" title="Guide">ⓘ</button>
            <button type="button" class="cog" data-a="cog" aria-label="Settings" title="Settings"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
            <button type="button" data-a="refresh">Refresh</button>
            ${mode === "overlay" ? '<button type="button" data-a="close">Close</button>' : '<button type="button" data-a="fold"></button>'}</div><div class="body"></div>`;
          el.addEventListener("click", onClick);
          el.addEventListener("input", onInput);
          el.addEventListener("change", onInput);
          el.addEventListener("toggle", e => { const d = e.target; if (d && d.dataset && d.dataset.d) d.open ? openDetails.add(d.dataset.d) : openDetails.delete(d.dataset.d); }, true);
          el.addEventListener("keydown", e => {
            const c = e.target.closest(".card");
            if (c && e.target === c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleCard(c.dataset.k); }
          });
          const v = { el, mode };
          views.push(v);
          return v;
        }

        // Floating button + overlay (every page)
        const btn = document.createElement("button");
        btn.id = "tmt-btn"; btn.textContent = "MERITS"; btn.type = "button";
        document.body.appendChild(btn);
        let overlay = null;
        btn.addEventListener("click", () => {
          if (overlay) return;
          overlay = makeView("overlay");
          document.body.appendChild(overlay.el);
          document.documentElement.style.overflow = "hidden";
          renderView(overlay);
          if (getKey() && !awards.length) loadAll(false);
        });
        function closeOverlay() {
          if (!overlay) return;
          overlay.el.remove(); views.splice(views.indexOf(overlay), 1); overlay = null;
          document.documentElement.style.overflow = "";
        }

        // #20 Inline box on Torn's Awards page
        if (/^\/awards\.php/.test(location.pathname)) {
          const tryMount = (n) => {
            const host = document.querySelector(".content-wrapper") || document.querySelector("#mainContainer") || document.querySelector(".content");
            if (!host && n < 20) return setTimeout(() => tryMount(n + 1), 250);
            const v = makeView("inline");
            const parent = host || document.body;
            const anchor = host ? (host.querySelector(".content-title") || null) : null;
            if (anchor && anchor.nextSibling) parent.insertBefore(v.el, anchor.nextSibling); else parent.insertBefore(v.el, parent.firstChild);
            renderView(v);
            if (getKey() && !awards.length && LS.get("tmt_inline_open", true)) loadAll(false);
          };
          setTimeout(() => tryMount(0), 0);
        }

        function setMsg(t, err) { msg = { text: t, err: !!err }; }
        function renderMsg() { views.forEach(v => { const m = v.el.querySelector(".msg.main"); if (m) { m.textContent = msg.text; m.className = "msg main" + (msg.err ? " err" : ""); } }); }
        function renderAll() { views.forEach(renderView); }


        function settingsHTML() {
          const num = (f, id, min, max, ph) => `<input id="${id}" class="num" type="number" min="${min}" max="${max}" inputmode="numeric" data-f="${f}" value="${state[f] === 0 || state[f] ? state[f] : ""}" placeholder="${ph}">`;
          const skip = new Set(state.skipCrimes || []);
          const crimes = [...Object.values(CRIMES).map(c => [c.k, c.name]), ["bust", "Jail busts"]];
          const budget = Math.max(1, Number(state.nerveBudget) || NERVE_PER_DAY);
          return `<div class="sett">
            <h3 class="sec">Nerve plan</h3>
            <div class="pset">
              <label class="fld" for="tmt-budget"><span>Nerve / day</span><input id="tmt-budget" class="num" type="number" min="1" inputmode="numeric" data-f="nerveBudget" value="${budget}"></label>
              <div class="fld"><span>Estimate</span>${segHTML("nerveMode", [["rate", "My success rate"], ["min", "All succeed"]])}</div>
              <div class="fld"><span>Past skill 100</span>${segHTML("past100", [["last", "Last resort"], ["any", "Least nerve"]])}</div>
              <div class="fld"><span>Show</span>${segHTML("planScope", [["all", "Full path"], ["next", "Next 25"]])}</div>
            </div>
            <p class="msg" style="margin-top:8px">Crimes to plan with:</p>
            <div class="crl">${crimes.map(([k, n]) => `<button type="button" class="sw-b${skip.has(k) ? "" : " on"}" data-a="skipcrime" data-k="${esc(k)}" aria-pressed="${!skip.has(k)}">${esc(n)}</button>`).join("")}</div>
            <h3 class="sec">Awards list</h3>
            <div class="pset">
              <label class="fld" for="tmt-wp"><span>Progress weight</span><span class="inl">${num("wProg", "tmt-wp", 0, 100, "60")}<small>%</small></span></label>
              <label class="fld" for="tmt-wu"><span>No progress known</span><span class="inl">${num("wUnk", "tmt-wu", 0, 100, "75")}<small>%</small></span></label>
              <label class="fld" for="tmt-mp"><span>Money penalty</span><span class="inl">${num("moneyPen", "tmt-mp", 0, 100, "10")}<small>points</small></span></label>
              <label class="fld" for="tmt-pop"><span>Player count</span><span class="inl"><input id="tmt-pop" class="num" type="number" min="0" inputmode="numeric" data-f="customPop" value="${state.customPop || ""}" placeholder="auto"><small>now ${fmt(popInfo.n)}</small></span></label>
            </div>
            <h3 class="sec">Pop-ups</h3>
            <div class="pset"><div class="fld"><span>Nerve-full banner</span>${segHTML("nerveBanner", [["true", "On"], ["false", "Off"]])}</div></div>
            <div class="row"><button type="button" data-a="debug">Copy debug data</button><span class="msg">Award wording + your stat names, to fix progress matching. Your API key is not included.</span></div>
          </div>`;
        }

        // Torn's API terms ask for this table wherever you enter a key (torn.com/api.html).
        function tosHTML() {
          const rows = [["Data Storage", "No / Only locally (this browser)"], ["Data Sharing", "Nobody"], ["Purpose of Use", "Personal gain (tracking your own awards, merits and nerve)"],
            ["Key Storage & Sharing", "Not stored / Not shared (saved only in this browser, sent only to api.torn.com)"], ["Key Access Level", "Limited (Public works with fewer features)"]];
          return `<details class="tos"><summary>API key terms (ToS)</summary><table><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</tbody></table></details>`;
        }
        function renderView(v) {
          const body = v.el.querySelector(".body");
          if (v.mode === "inline") {
            const open = LS.get("tmt_inline_open", true);
            v.el.querySelector('[data-a="fold"]').textContent = open ? "Hide" : "Show";
            body.hidden = !open;
            if (!open) return;
          }
          if (!getKey()) {
            body.innerHTML = `<div class="keybox"><input class="tmt-key" type="password" maxlength="16" placeholder="16-character API key" autocomplete="off"><button type="button" class="pri" data-a="savekey">Save key</button>
              <p class="msg" style="flex-basis:100%">Create a key under Settings → API Keys in Torn. A Limited key shows your progress; Public works without it. Stored in this browser only, sent only to api.torn.com.</p>${tosHTML()}</div>`;
            return;
          }
          const pool = awards.filter(a => a.have || !unobtainable(a));
          const n = f => pool.filter(f).length;
          const planner = PLANNERS.includes(state.status) || state.status === "settings", tab = state.status === "settings" ? "" : planner ? state.status : "awards";
          v.el.querySelectorAll(".hd .cog").forEach(c => c.classList.toggle("on", state.status === "settings"));
          const nFilt = (state.kind !== "all") + (state.tag !== "all") + (!state.hideLimited) + (state.sort !== "ease");
          const tile = (s, val, sub, label) => `<button type="button" class="ti${state.status === s ? " on" : ""}" data-a="show" data-s="${s}"><span class="tv"><b>${fmt(val)}</b>${sub ? `<span>/${fmt(sub)}</span>` : ""}</span><small>${label}</small></button>`;
          body.innerHTML = `
            <div class="seg tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-a="tab" data-v="${k}" class="${tab === k ? "on" : ""}" aria-selected="${tab === k}">${l}</button>`).join("")}</div>
            ${planner && !msg.err ? "" : `<p class="msg main${msg.err ? " err" : ""}">${esc(msg.text)}</p>`}
            ${awards.length && !planner ? `<div class="tiles">
              ${tile("have", n(a => a.kind === "honor" && a.have), n(a => a.kind === "honor"), "Honors")}
              ${tile("have", n(a => a.kind === "medal" && a.have), n(a => a.kind === "medal"), "Medals")}
              ${tile("missing", n(a => !a.have), "", "To earn")}
              ${tile("close", n(a => !a.have && a.prog && a.prog.pct >= 75), "", "75%+")}
              ${tile("goals", awards.filter(a => goals.has(a.key) && !a.have).length, "", "Goals")}
            </div>` : ""}
            ${planner ? "" : `<div class="bar">
              <select class="view" data-f="status" aria-label="Which awards">${VIEWS.map(([val, label]) => `<option value="${val}">${label}</option>`).join("")}</select>
              <button type="button" class="fbtn${state.showFilters ? " on" : ""}" data-a="filters" aria-expanded="${!!state.showFilters}">Filters${nFilt ? `<i>${nFilt}</i>` : ""}</button>
            </div>`}
            ${planner ? "" : `<input type="search" data-f="q" placeholder="Search ${fmt(awards.length || 0)} awards" value="${esc(state.q)}" aria-label="Search awards">`}
            ${!planner && state.showFilters ? `<div class="pset">
              <label class="fld" for="tmt-sort"><span>Sort</span><select id="tmt-sort" data-f="sort">${SORTS.map(([val, label]) => `<option value="${val}">${label}</option>`).join("")}</select></label>
              <div class="fld"><span>Type</span>${segHTML("kind", [["all", "Both"], ["honor", "Honors"], ["medal", "Medals"]])}</div>
              <label class="fld" for="tmt-tag"><span>Tag</span><select id="tmt-tag" data-f="tag"><option value="all">Any tag</option><option value="nerve">Uses nerve</option>${Object.entries(TAGS).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join("")}</select></label>
              <div class="fld"><span>Event &amp; legacy</span>${segHTML("hideLimited", [["true", "Hide"], ["false", "Show"]])}</div>
              <div class="fld"><span>List</span><div class="acts">
                <button type="button" data-a="expandall">Expand all</button><button type="button" data-a="collapseall">Collapse all</button>
                <button type="button" data-a="copycsv">Copy CSV</button><button type="button" data-a="dlcsv">Download CSV</button></div></div>
              ${nFilt ? `<div class="fld"><span></span><button type="button" class="lnk" data-a="resetf">Reset filters</button></div>` : ""}
            </div>` : ""}
            <div class="list"></div>
            ${player ? `<p class="msg">Signed in as ${esc(player.name)} [${player.id}].</p>` : ""}`;
          ["status", "sort", "tag"].forEach(f => { const el = body.querySelector(`[data-f="${f}"]`); if (el) el.value = state[f]; });
          renderList(v);
        }

        function overrideHTML(a) {
          const ps0 = lastCtx && lastCtx.ps;
          if (!ps0 || a.have) return "";
          const cur = overrides[a.key] || "";
          const keys = Object.keys(ps0).filter(k => typeof ps0[k] === "number").sort((x, y) => (STAT_LABELS[x] || x).localeCompare(STAT_LABELS[y] || y));
          return `<label class="ov" for="ov-${a.key}"><span>Wrong stat?</span><select id="ov-${a.key}" data-f="override" data-k="${a.key}">
            <option value="">Automatic${!cur && a.prog ? ": " + esc(a.prog.label) : !cur ? " (none found)" : ""}</option>
            <option value="none"${cur === "none" ? " selected" : ""}>No progress bar</option>
            ${keys.map(k => `<option value="${k}"${cur === k ? " selected" : ""}>${esc(STAT_LABELS[k] || k)} (${short(ps0[k])})</option>`).join("")}</select></label>`;
        }

        function cardHTML(a, i) {
          const open = expanded.has(a.key), g = guideFor(a), isGoal = goals.has(a.key);
          const wiki = "https://wiki.torn.com/index.php?title=Special:Search&go=Go&search=" + encodeURIComponent(a.name);
          const p = a.prog, mv = movedTxt(a.moved);
          const pbar = p && !a.have ? `<div class="pb"><span class="bar"><i class="${p.pct >= 100 ? "full" : ""}" style="width:${p.pct}%"></i></span><span>${short(p.cur)} / ${short(p.target)}${p.days ? " days" : ""}</span>${mv ? `<span class="mv">▲ ${mv}</span>` : ""}</div>` : "";
          const nn = a.nerve && a.nerve.min != null ? nerveNeed(a.nerve) : null;
          const nchip = nn != null ? `<div class="nv" title="Nerve to finish">⚡ ${short(nn)} nerve${a.nerve.real !== a.nerve.min ? (useRate() ? ` (min ${short(a.nerve.min)})` : ` (~${short(a.nerve.real)} at your rate)`) : ""} · ${daysTxt(nn / NERVE_PER_DAY)}</div>` : "";
          const right = a.have
            ? `<span class="got">HAVE</span><span>${a.earned ? dateTxt(a.earned) : ""}</span>`
            : `<span class="ease" title="Ease score">${a.ease}</span><span>${pctTxt(a.pctPlayers)} have</span>`;
          let body = "";
          if (open) {
            const tips = specificTips(a, lastCtx);
            const nv = a.nerve;
            const go = nv && nv.url ? `<a href="${esc(nv.url)}">Go: ${esc(nv.realVia || "crimes")}</a>` : "";
            body = `<div class="gd"><h4>How to get it</h4>
              <div><b>Requirement:</b> ${esc(a.desc || "Not listed. Check the wiki.")}</div>
              ${p ? `<div><b>Your progress:</b> ${fmt(p.cur)} of ${fmt(p.target)} ${esc(p.label.toLowerCase())} (${Math.floor(p.pct)}%)${!a.have && p.pct < 100 ? `, ${fmt(Math.max(0, Math.ceil(p.target - p.cur)))} to go` : ""}.${a.moved && (a.moved.today > 0 || a.moved.week > 0) ? ` Today +${fmt(Math.round(a.moved.today * 100) / 100)}${a.moved.span ? `, last ${a.moved.span} day${a.moved.span === 1 ? "" : "s"} +${fmt(Math.round(a.moved.week * 100) / 100)}` : ""}.` : ""}</div>` : `<div class="ds">${a.tag === "legacy" ? "Crimes 1.0 award: Torn doesn't count Crimes 2.0 crimes toward it, so there's no progress to show." : "This one needs a specific action or achievement, not a running count, so there's no progress bar."}</div>`}
              ${nv ? (nv.min != null ? `<div><b>Minimum nerve to finish:</b> ${fmt(nv.min)} (${fmt(nv.remaining)} more ${nv.skill ? "skill levels" : "successes"} via ${esc(nv.minVia)}${nv.skill ? "" : ", if every attempt succeeds"}), ${daysTxt(nv.min / NERVE_PER_DAY)} of natural regen.</div>
              ${nv.skill ? "" : `<div><b>At your success rate:</b> ${fmt(nv.real)} nerve via ${esc(nv.realVia)}, ${daysTxt(nv.real / NERVE_PER_DAY)} of natural regen. ${nv.rate ? `(${Math.round(nv.rate * 100)}% of your ${nv.rateSrc === "recent" ? "recent" : fmt(nv.rateInfo.total)} attempts succeed.)` : `(Not enough attempts yet to know your rate${nv.rateInfo ? `: ${fmt(nv.rateInfo.total)} of ${MIN_ATTEMPTS_FOR_RATE} needed` : ""}, so this assumes every attempt succeeds.)`}${nv.action === "bust" ? " Faction upgrades can cut busts to as little as 2 nerve." : ""}</div>`}` : `<div class="ds">⚡ ${esc(nv.unknown)}</div>`) : ""}
              ${unobtainable(a) ? `<div class="warn">${a.tag === "legacy" ? "Legacy Crimes 1.0 award. Likely can't be earned on Crimes 2.0." : "Event, competition or limited award. Only available at certain times, if at all."}</div>` : ""}
              <ul>${tips.concat(tips.length ? g.tips.slice(0, 1) : g.tips).map(t => `<li>${esc(t)}</li>`).join("")}</ul>
              <div class="ds">${TAGS[a.tag].label}: ${esc(TAGS[a.tag].tip)}</div>
              <div class="ds">Area: ${esc(a.cat || g.area)} · Rarity: ${esc(a.rarity || "—")} · ${fmt(a.circ)} holders (${pctTxt(a.pctPlayers)} of players) · Ease ${a.ease} · #${i + 1} in this list · ID ${a.id}</div>
              <div class="lk">${go}<a href="${wiki}" target="_blank" rel="noopener">Torn wiki</a></div>
              ${overrideHTML(a)}</div>`;
          }
          return `<div class="card ${a.have ? "have" : ""} ${isGoal ? "goal" : ""}" data-k="${a.key}" tabindex="0" aria-expanded="${open}">
            <div class="top">
              <button type="button" class="star ${isGoal ? "on" : ""}" data-a="goal" data-k="${a.key}" aria-label="${isGoal ? "Remove from" : "Add to"} goals" aria-pressed="${isGoal}">${isGoal ? "★" : "☆"}</button>
              <div class="nm"><div class="chips"><span class="tag ${a.kind}">${a.kind}</span><span class="tag t ${a.tag}">${TAGS[a.tag].label}</span>${a.cat ? `<span class="cat">${esc(a.cat)}</span>` : ""}</div>${esc(a.name)}<div class="ds">${esc(a.desc)}</div>${pbar}${nchip}</div>
              <div class="rt">${right}</div></div>
            ${body}
          </div>`;
        }

        function renderList(v) {
          const box = v.el.querySelector(".list"); if (!box) return;
          if (state.status === "settings") { box.innerHTML = settingsHTML(); return; }
          if (!awards.length) { box.innerHTML = `<p class="msg">${loading ? "Loading your awards…" : "No data yet. Tap Refresh."}</p>`; return; }
          if (state.status === "plan") { box.innerHTML = planHTML(); return; }
          if (state.status === "skills") { box.innerHTML = skillsHTML(); return; }
          if (state.status === "merits") { box.innerHTML = meritsHTML(); return; }
          const list = visible();
          if (!list.length) {
            box.innerHTML = `<p class="msg">${state.status === "goals" ? "No goals yet. Tap ☆ on any award to add it." : state.status === "close" ? "Nothing at 75% or more yet." : state.status === "moving" ? "No progress recorded yet. This fills in as you refresh on different days." : "No awards match these filters."}</p>`;
            return;
          }
          // Show every award: the first batch right away, the rest in small batches so the panel stays responsive.
          const BATCH = 120;
          const token = (v.renderToken = (v.renderToken || 0) + 1);
          box.innerHTML = `<p class="msg count">${fmt(list.length)} award${list.length === 1 ? "" : "s"}</p>` + list.slice(0, BATCH).map(cardHTML).join("");
          let i = BATCH;
          const more = () => {
            if (v.renderToken !== token || i >= list.length) return;
            box.insertAdjacentHTML("beforeend", list.slice(i, i + BATCH).map((a, j) => cardHTML(a, i + j)).join(""));
            i += BATCH;
            (window.requestAnimationFrame || setTimeout)(more);
          };
          if (list.length > BATCH) (window.requestAnimationFrame || setTimeout)(more);
        }
        const renderLists = () => views.forEach(renderList);

        function toggleCard(k) {
          expanded.has(k) ? expanded.delete(k) : expanded.add(k);
          saveExpanded(); renderLists();
          views.forEach(v => { const c = v.el.querySelector(`.card[data-k="${k}"]`); if (c && v.el.contains(document.activeElement)) c.focus({ preventScroll: true }); });
        }

        function onClick(e) {
          const a = e.target.closest("[data-a]");
          const root = e.currentTarget;
          if (a) {
            const act = a.dataset.a;
            if (act === "close") closeOverlay();
            else if (act === "guide") HUB.openGuide("merits");
            else if (act === "awinfo") { awOpen = awOpen === a.dataset.k ? null : a.dataset.k; renderAll(); }
            else if (act === "fold") { LS.set("tmt_inline_open", !LS.get("tmt_inline_open", true)); renderAll(); if (LS.get("tmt_inline_open", true) && getKey() && !awards.length) loadAll(false); }
            else if (act === "refresh") loadAll(true);
            else if (act === "savekey") {
              const v = root.querySelector(".tmt-key").value.trim();
              if (v.length !== 16) { const m = root.querySelector(".keybox .msg"); m.textContent = "An API key is 16 characters."; m.style.color = "#ff7b6b"; return; }
              HUB.setKey(v); renderAll(); loadAll(true);
            }
            else if (act === "goal") { const k = a.dataset.k; goals.has(k) ? goals.delete(k) : goals.add(k); saveGoals(); renderAll(); }
            else if (act === "show") { state.status = a.dataset.s; saveFilters(); renderAll(); }
            else if (act === "tab") { const t = a.dataset.v; if (t === "awards") state.status = state.lastView || "missing"; else { if (!PLANNERS.includes(state.status) && state.status !== "settings") state.lastView = state.status; state.status = t; } saveFilters(); renderAll(); toTop(); }
            else if (act === "filters") { state.showFilters = !state.showFilters; saveFilters(); renderAll(); }
            else if (act === "resetf") { Object.assign(state, { kind: "all", tag: "all", hideLimited: true, sort: "ease" }); saveFilters(); renderAll(); }
            else if (act === "expandall") { visible().forEach(x => expanded.add(x.key)); saveExpanded(); renderLists(); }
            else if (act === "collapseall") { expanded.clear(); saveExpanded(); renderLists(); }
            else if (act === "copycsv") copyCSV();
            else if (act === "dlcsv") downloadCSV();
            else if (act === "debug") copyDebug();
            else if (act === "cog") {
              if (state.status === "settings") state.status = prevStatus || "plan"; else { prevStatus = state.status; state.status = "settings"; }
              renderAll(); toTop();
            }
            else if (act === "skipcrime") {
              const k = a.dataset.k, sk = new Set(state.skipCrimes || []);
              sk.has(k) ? sk.delete(k) : sk.add(k); state.skipCrimes = [...sk]; saveFilters(); renderAll();
            }
            else if (act === "set") {
              const f = a.dataset.f, val = a.dataset.v;
              state[f] = val === "true" ? true : val === "false" ? false : val;
              saveFilters();
              if (f === "nerveBanner") { const st = LS.get("tmt_nb", {}); st.next = 0; LS.set("tmt_nb", st); }
              renderAll();
            }
            return;
          }
          if (e.target.closest("a, input, select, label, summary, details")) return;
          const card = e.target.closest(".card");
          if (card) toggleCard(card.dataset.k);
        }
        function onInput(e) {
          const f = e.target.dataset && e.target.dataset.f; if (!f) return;
          if (f === "q") { state.q = e.target.value; renderLists(); return; }
          if (e.target.tagName === "SELECT" && e.type !== "change") return;
          // Number boxes apply when you leave them (iOS closes its keypad on re-render otherwise).
          const numOnChange = ["nerveBudget", "customPop", "wProg", "wUnk", "moneyPen", "meritAvail"];
          if (numOnChange.includes(f) && e.type !== "change") return;
          if (f === "nerveBudget") state.nerveBudget = Math.max(1, Number(e.target.value) || 288);
          else if (f === "customPop") { state.customPop = Math.max(0, Number(e.target.value) || 0); saveFilters(); applyPopulation(LS.get("tmt_pop", null)); renderAll(); return; }
          else if (f === "wProg" || f === "wUnk" || f === "moneyPen") {
            const d = { wProg: 60, wUnk: 75, moneyPen: 10 }[f];
            state[f] = e.target.value === "" ? d : clampN(e.target.value, 0, 100, d);
            saveFilters(); awards.forEach(x => { x.ease = easeFor(x); }); renderAll(); return;
          }
          else if (f === "meritAvail") {
            const info = meritInfo(); const v = Number(e.target.value);
            if (info && e.target.value !== "" && !isNaN(v)) LS.set("tmt_merit_fix", { offset: Math.round(v) - info.est, ts: Date.now() });
            renderAll(); return;
          }
          else if (f === "override") {
            if (e.type !== "change") return;
            const k = e.target.dataset.k, val = e.target.value;
            if (val) overrides[k] = val; else delete overrides[k];
            saveOverrides();
            const aw = awards.find(x => x.key === k); if (aw) rematch(aw);
            renderAll(); return;
          }
          else if (f === "status") { if (e.type !== "change") return; state.status = e.target.value; saveFilters(); renderAll(); return; }
          else state[f] = e.target.value;
          saveFilters(); renderAll();
        }

        nerveBanner();
      })();
    },
    sel: ".tmt.overlay",
    open() { const b = document.getElementById("tmt-btn"); if (b) b.click(); },
    status() { const n = HUB.LS.get("tmt_next", null), nb = HUB.LS.get("tmt_nb", null); return (nb && nb.max ? (nb.full ? "Nerve full · " : "") : "") + (n && n.name ? "Next merit step: " + n.name : "Awards, nerve plan, crime skills, merits"); },
  });


  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

// ==UserScript==
// @name         Torn Addons: Open or sell
// @namespace    torn-addons-alan
// @version      1.84.0
// @description  Is a pack, cache or box worth more opened than sold. Needs Torn Addons Core (or the all-in-one Torn Addons).
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-open.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-open.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

/*
  Open or sell, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/75-open.js by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "1.84.0";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", `<span class="t">Torn Addons Core ${core.version} is older than Open or sell ${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
  // =====================================================================
  // Open or sell: is a pack, cache, box or wallet worth more opened than sold? Uses the odds Torn publishes
  // (Rules → Odds disclosure, Dec 2026) and Torn's market values. You open and sell on Torn yourself.
  // =====================================================================
  HUB.add((function () {
    const H = HUB;
    // A box is a list of parts:
    //   P(rows): exactly one row, weighted: [name, weight, amount]; U(names, amount): one of them, equal chance
    //   D(n, names): n items, each one of the names with equal chance
    //   E(rows): each row rolls on its own: [name, chance 0–1, average amount]
    //   F(rows): always: [name, amount];  R(names, n): one of the n least-circulated names
    //   X(text): contents that can't be sold, so not counted
    // m (optional) scales a part: the Christmas Cracker's prizes go to the winner, half the time.
    const P = (rows, m) => ({ k: "pick", rows, m: m || 1 });
    const U = (names, qty, m) => P(names.split("|").map(n => [n, 1, qty]), m);
    const W = groups => groups.flatMap(([w, s]) => s.split("|").map(n => [n, w, 1]));
    const D = (n, names) => ({ k: "draw", n, rows: names.split("|").map(x => [x, 1, 1]) });
    const E = rows => ({ k: "each", rows });
    const F = rows => ({ k: "fixed", rows });
    const R = (names, n) => ({ k: "rare", names: names.split("|"), n });
    const X = text => ({ k: "extra", text });
    const CACHE = (a, b, c, d) => [P(W([[8, a], [4, b], [2, c], [1, d]]))];
    const ALC = "Bottle of Kandy Kane|Bottle of Minty Mayhem|Bottle of Mistletoe Madness|Bottle of Pumpkin Brew|Bottle of Stinky Swamp Punch|Bottle of Wicked Witch";
    const NRG = "Can of Munster|Can of Red Cow|Can of Rockstar Rudolph|Can of Santa Shooters|Can of Taurine Elite|Can of X-MASS";
    const CANDY = "Bag of Candy Kisses|Bag of Chocolate Truffles|Bag of Sherbet|Bag of Tootsie Rolls";
    const COLL = "Pet Rock|Non-Anon Doll|Poker Doll|Yoda Figurine|Trojan Horse|Doll's Head|Rubber Ducky of Doom|Teppic Bear|RockerHead Doll|Mouser Doll|Elite Action Man|Toy Reactor|Royal Doll|Blue Dragon|China Tea Set|Mufasa Toy|Skanky Doll|Lego Hurin|Mystical Sphere|10 Ton Pacifier|Horse Toy|Uriel's Speakers|Strife Clown|Locked Teddy|Riddle's Bat|Soup Nazi Doll|Pouncer Doll|Spammer Doll|Cookie Jar|Vanity Mirror|Banana Phone|Dance Toy|Crystal Carousel|Ice Sculpture|Case of Whiskey|Purple Frog|Hooorang's Key|Patriot Whip|Statue Of Aeolus|Black Unicorn|WarPaint Kit|Official Ninja Kit|Leukaemia Teddy Bear|Chocobo Flute|Annoying Man|Barbie Doll|Cracked Crystal Ball|Rainbow Stud Earring|Hamster Toy|Crazy Cow|Legend's Urn|Dreamcatcher|Brutus Keychain|Pand0ra's Box|Mr Brownstone Doll|YouYou Yo Yo|Monkey Cuffs|Jester's Cap|Gibal's Dragonfly|Mardi Gras Beads|Devil Toy|Cookie Launcher|Cursed Moon Pendant|Sh0rty's Surfboard|Puzzle Piece|Hunny Pot|Seductive Stethoscope|Backstage Pass|Chemi's Magic Potion|Flea Collar|Dunkin's Donut|Amazon Doll|BBQ Smoker|Bag of Cheetos|Motorbike|Citrus Squeezer|Superman Shades|Kevlar Helmet|Dark Doll|Khinkeh P0rnStar Doll|Blow-Up Doll|Strawberry Milkshake|Breadfan Doll|Chaos Man|Karate Man|Burmese Flag|Bl0ndie's Dictionary|Hydroponic Grow Tent|Torn Bible|Friendly Bot Guide|Egotistical Bear|Brewery Key|Signed Jersey|Mafia Kit|Octopus Toy|Bear Skin Rug|Tractor Toy|Soapbox|Fidget Spinner|Majestic Moose|Lego Wonder Woman|CR7 Doll|Stretch Armstrong Doll|Beef Femur|Snake's Fang|Icey Igloo|Federal Jail Key";
    // Odds disclosure, Dec 2026. Cash = the middle of its range.
    const BOXES = [
      { id: 364, n: "Box of Grenades", parts: [U("Grenade|HEG", 100)] },
      { id: 365, n: "Box of Medical Supplies", parts: [P([["Empty Blood Bag", 1, 20], ["First Aid Kit", 1, 30], ["Morphine", 1, 20], ["Small First Aid Kit", 1, 50]])] },
      { id: 370, n: "Drug Pack", parts: [U("Vicodin|Xanax", 10)] },
      { id: 588, n: "Goodie Bag", parts: [D(30, CANDY + "|" + ALC + "|" + NRG + "|Jawbreaker")] },
      { id: 798, n: "Duke's Safe", note: "Needs the 3-part safe code.", parts: [U("Duke's Dog's Ashes|Duke's Gimp Mask|Duke's Herpes Medication|Duke's Poetry|Duke's Selfies|Duke's Will", 1)] },
      { id: 1298, n: "Tin of Treats", parts: [D(6, CANDY + "|Jawbreaker|Pixie Sticks")] },
      { id: 817, n: "Six-Pack of Alcohol", parts: [D(6, ALC)] },
      { id: 818, n: "Six-Pack of Energy Drink", parts: [D(6, NRG)] },
      { id: 815, n: "Keg of Beer", note: "About 79 glasses before it's found empty (1 in 80 uses).", parts: [F([["Glass of Beer", 79]])] },
      { id: 1035, n: "Anniversary Present", parts: [F([["Badge : 15th Anniversary", 1], ["Birthday Cupcake", 1], ["Party Hat '19", 1], ["Strippogram Voucher", 1]]),
        U("Dong : Effy|Dong : Greg|Dong : Holly|Dong : Jeremy|Dong : Thomas", 1),
        U("Baseball Cap|Bermudas|Blouse|Boob Tube|Bush Hat|Camisole|Capri Pants|Cardigan|Cork Hat|Crop Top|Fisherman Hat|Gym Shorts|Halterneck|Mackintosh|Pantyhose|Pencil Skirt|Peplum Top|Polo Shirt|Poncho|Puffer Vest|Raincoat|Shorts|Skirt|Travel Socks|Turtleneck|Yoga Pants", 1)] },
      { id: 1040, n: "Christmas Cracker", note: "You win half the time; the loser loses 5% happy.", parts: [U("Paper Crown : Blue|Paper Crown : Green|Paper Crown : Red|Paper Crown : Yellow", 1, 0.5),
        U("Afro Comb|Bag of Bon Bons|Bag of Chocolate Kisses|Butterfly Knife|Cannabis|Crazy Straw|Ecstasy|Gift Card|Gold Necklace|Gold Ring|Gold Watch|Ketamine|Knuckle Dusters|Lawyer's Business Card|Lollipop|Lottery Voucher|LSD|Morphine|Ninja Star|Opium|PCP|Pearl Necklace|Pepper Spray|Plastic Watch|Sapphire Ring|Shrooms|Silver Necklace|Slingshot|Speed|Stainless Steel Watch|Swiss Army Knife|Vicodin|Xanax", 1, 0.5)] },
      { id: 1078, n: "Old Wallet", parts: [E([["Cash", 1, 50], ["Driver's License", 0.6602, 1], ["Receipt", 0.3961, 1.174], ["Credit Card", 0.2641, 1.099], ["Family Photo", 0.066, 1], ["Medical Bill", 0.066, 1], ["Bank Statement", 0.0396, 1], ["Subway Pass", 0.0132, 1]])] },
      { id: 1079, n: "Cardholder", parts: [E([["Credit Card", 0.8196, 1.379], ["Driver's License", 0.7103, 1], ["Subway Pass", 0.0219, 1], ["Lawyer's Business Card", 0.0109, 1]])] },
      { id: 1080, n: "Billfold", parts: [E([["Cash", 1, 1600], ["Credit Card", 0.6897, 1.578], ["Driver's License", 0.5173, 1], ["Receipt", 0.3448, 1.174], ["Medical Bill", 0.1149, 1], ["Bank Statement", 0.069, 1], ["Business Class Ticket", 0.0011, 1], ["Feathery Hotel Coupon", 0.0011, 1]])] },
      { id: 1081, n: "Coin Purse", parts: [E([["Cash", 1, 14], ["Receipt", 0.7274, 1.578], ["Lipstick", 0.5595, 1], ["Credit Card", 0.2238, 1.099], ["Driver's License", 0.2238, 1], ["Lollipop", 0.056, 1], ["Lint", 0.000011, 1]])] },
      { id: 1082, n: "Zip Wallet", parts: [E([["Cash", 1, 225], ["Credit Card", 0.6173, 1.099], ["Driver's License", 0.5612, 1], ["Receipt", 0.4489, 1.174], ["Medical Bill", 0.0561, 1], ["Bank Statement", 0.0337, 1], ["Cannabis", 0.0337, 1], ["Ecstasy", 0.0337, 1], ["LSD", 0.0337, 1], ["Shrooms", 0.0337, 1], ["Subway Pass", 0.0112, 1]])] },
      { id: 1083, n: "Clutch", parts: [E([["Cash", 1, 850], ["Credit Card", 0.5844, 1.099], ["Driver's License", 0.5313, 1], ["Pepper Spray", 0.2125, 1], ["Receipt", 0.2125, 1.174], ["Cell Phone", 0.1594, 1], ["Lipstick", 0.1594, 1], ["Tampon", 0.1594, 1], ["Car Keys", 0.1063, 1], ["Cosmetics Case", 0.1063, 1], ["Medical Bill", 0.085, 1], ["Bank Statement", 0.0531, 1], ["Taser", 0.0531, 1], ["Butterfly Knife", 0.0106, 1]])] },
      { id: 1239, n: "Stash Box", parts: [F([["Cash", 50000]])] },
      { id: 1057, n: "Gentleman Cache", parts: CACHE("Bow Tie|Bowler Hat|Derby Shoes|Fitted Shirt|Neck Tie|Panama Hat|Suit Jacket|Suit Trousers|Waistcoat", "Braces|Sports Jacket", "Shoulder Sweater|Smoking Jacket", "Monocle|Pipe") },
      { id: 1112, n: "Elegant Cache", parts: CACHE("Cocktail Ring|Floral Dress|Fur Coat|Fur Hat|Fur Scarf|Platform Shoes|Shrug|Silver Flats|Square Sunglasses|Sun Hat", "Crystal Bracelet|Statement Necklace", "Ball Gown|Fascinator Hat", "Wedding Dress|Wedding Veil") },
      { id: 1113, n: "Naughty Cache", parts: CACHE("Assless Chaps|Booty Shorts|Chest Harness|Choker|Fishnet Stockings|Knee-high Boots|Lingerie|Maid Hat|Maid Uniform|Mini Skirt", "Blindfold|Opera Gloves", "Collar|Nipple Tassels", "Ball Gag|Mankini") },
      { id: 1114, n: "Elderly Cache", parts: CACHE("Chinos|Collared Shawl|Flip Flops|Golf Socks|Pleated Skirt|Pullover|Reading Glasses|Sandals", "Cover-ups|Head Scarf", "Bingo Visor|Nightgown", "Bathrobe|Slippers") },
      { id: 1115, n: "Denim Cache", parts: [U("Denim Cap|Denim Jacket|Denim Jeans|Denim Shirt|Denim Shoes|Denim Vest", 1)] },
      { id: 1116, n: "Wannabe Cache", parts: CACHE("Baseball Jacket|Basketball Shirt|Bucket Hat|Durag|Oversized Shirt|Puffer Jacket|Silver Hoodie|Snapback Hat|Tube Dress", "Saggy Pants|Shutter Shades", "Gold Sneakers|Parachute Pants", "Gold Chain|Onesie") },
      { id: 1117, n: "Cutesy Cache", parts: CACHE("Ballet Shoes|Bunny Ears|Cat Ears|Check Skirt|Dungarees|Hair Bow|Knee Socks|Puppy Ears|Tights", "Lolita Dress|Tutu", "Kitty Shoes|Polka Dot Dress", "Heart Sunglasses|Unicorn Horn") },
      { id: 1293, n: "Injury Cache", parts: CACHE("Head Bandage|Hospital Gown|Knee Brace|Medical Diaper|Medical Eye Patch|Neck Brace|Plaster Cast Arm|Plaster Cast Leg|Torso Bandage", "Band-Aids|Crutches|Halo Vest", "Prosthetic Arm|Prosthetic Leg", "Hook Hand") },
      { id: 1352, n: "Collectible Cache", note: "One of the 50 least-circulated collectibles.", parts: [R(COLL, 50)] },
      { id: 1118, n: "Armor Cache", note: "Yellow 90%, orange 9%, red 1%. Quality is random, so one piece can be worth far more or less than its market value.", parts: [P(W([
        [4.5, "Assault Body|Assault Boots|Assault Gloves|Assault Helmet|Assault Pants|Dune Boots|Dune Gloves|Dune Helmet|Dune Pants|Dune Vest|Riot Body|Riot Boots|Riot Gloves|Riot Helmet|Riot Pants|Spectre Body|Spectre Boots|Spectre Gloves|Spectre Helmet|Spectre Pants"],
        [0.45, "Delta Body|Delta Boots|Delta Gas Mask|Delta Gloves|Delta Pants|Marauder Body|Marauder Boots|Marauder Face Mask|Marauder Gloves|Marauder Pants|Sentinel Apron|Sentinel Boots|Sentinel Gloves|Sentinel Helmet|Sentinel Pants|Vanguard Body|Vanguard Boots|Vanguard Gloves|Vanguard Pants|Vanguard Respirator"],
        [0.2, "EOD Apron|EOD Boots|EOD Gloves|EOD Helmet|EOD Pants"]]))] },
      { id: 1119, n: "Melee Cache", parts: [U("Axe|Baseball Bat|Bo Staff|Butterfly Knife|Chain Whip|Claymore Sword|Cricket Bat|Crowbar|Dagger|Diamond Bladed Knife|Flail|Frying Pan|Guandao|Hammer|Kama|Katana|Kitchen Knife|Knuckle Dusters|Kodachi|Leather Bullwhip|Macana|Metal Nunchaku|Naval Cutlass|Ninja Claws|Pen Knife|Sai|Samurai Sword|Scimitar|Spear|Swiss Army Knife|Wooden Nunchaku|Yasukuni Sword", 1)] },
      { id: 1120, n: "Small Arms Cache", parts: [U("9mm Uzi|AK74U|Beretta 92FS|Beretta M9|BT MP9|Bushmaster Carbon 15|Cobra Derringer|Desert Eagle|Fiveseven|Glock 17|Lorcin 380|Luger|Magnum|MP 40|MP5 Navy|MP5k|P90|Qsz-92|Raven MP25|Ruger 57|S&W Revolver|Skorpion|Springfield 1911|Taurus PT92|Thompson|TMP|USP", 1)] },
      { id: 1121, n: "Medium Arms Cache", parts: [U("AK-47|ArmaLite M-15A4|Benelli M1 Tactical|Benelli M4 Super|Blunderbuss|Enfield SA-80|Heckler & Koch SL8|Ithaca 37|Jackhammer|M16 A2 Rifle|M4A1 Colt Carbine|Mag 7|Sawed-Off Shotgun|SIG 552|SKS Carbine|Steyr AUG|Tavor TAR-21|Vektor CR-21|XM8 Rifle", 1)] },
      { id: 1122, n: "Heavy Arms Cache", parts: [U("China Lake|M249 SAW|Milkor MGL|Minigun|Negev NG-5|PKM|RPG Launcher|SMAW Launcher|Stoner 96|Type 98 Anti Tank", 1)] },
      // What these give can't be sold, so there's no gain to show.
      { id: 283, n: "Donator Pack", parts: [F([["Points", 60]]), X("31 donator days")] },
      { id: 369, n: "Lottery Voucher", parts: [X("100 Lucky Shot lotto tickets")] },
      { id: 428, n: "Casino Pass", parts: [X("50 casino tokens")] },
      { id: 1548, n: "Resupply Box", parts: [X("ammo for your equipped guns")] },
      { id: 1474, n: "Lesser Arca Fortunae", parts: [X("50–75 Halloween treats")] },
      { id: 1176, n: "Greater Arca Fortunae", parts: [X("200–300 Halloween treats")] },
    ];
    // Rewards you don't open, for what they're worth on average.
    const REF_ITEMS = "Box of Grenades|Box of Medical Supplies|Drug Pack|Erotic DVD|Feathery Hotel Coupon|Keg of Beer|Lawyer's Business Card|Lottery Voucher|Six-Pack of Alcohol|Six-Pack of Energy Drink|Tin of Treats";
    const REF = { n: "Referral reward", parts: [F([["Points", 250]]), U(REF_ITEMS, 1, 2)] };
    const SUB1 = { n: "Subscriber first item", parts: [U("Box of Grenades|Box of Medical Supplies|Drug Pack|Lottery Voucher|Six-Pack of Alcohol|Six-Pack of Energy Drink|Tin of Treats", 1)] };
    const SUB2 = { n: "Subscriber second item", parts: [U("Cutesy Cache|Denim Cache|Elderly Cache|Elegant Cache|Erotic DVD|Feathery Hotel Coupon|Gentleman Cache|Injury Cache|Keg of Beer|Lawyer's Business Card|Naughty Cache|Wannabe Cache", 1)] };
    const BYID = {}; BOXES.forEach(b => { BYID[b.id] = b; });

    const st = Object.assign({ show: "all" }, H.LS.get("tah_open", {}));
    const save = () => H.LS.set("tah_open", st);
    let idx = null, idxId = {}, pts = H.LS.get("tah_pts", null), circ = H.LS.get("tah_open_circ", null), err = "", busy = false, openId = null;
    const low = {}; // cheapest Item Market listing of an item, looked up on request: { p, ts, err }
    const chk = {}; // a box's live check: { busy, done, total }
    const LIVE_MIN = 15, live = id => { const l = low[id]; return l && l.p && Date.now() - l.ts < LIVE_MIN * 60e3 ? l.p : 0; };
    // The Item Market fee you'd pay selling (the travel planner's Market tax %, 5% by default). Cash and points pay none.
    const fee = () => { const t = H.LS.get("ttp_cfg", {}).tax, n = Number(t); return t === "" || t == null || !isFinite(n) ? 0.05 : Math.max(0, Math.min(50, n)) / 100; };
    function index(map) {
      idx = {}; idxId = {};
      Object.entries(map || {}).forEach(([id, v]) => { const e = { id: +id, name: v[0], mv: Number(v[2]) || 0, gear: /^(Defensive|Armor|Primary|Secondary|Melee|Weapon)$/i.test(v[1]) }; idx[String(v[0]).toLowerCase()] = e; idxId[id] = e; });
    }
    // What one of these is worth to you after the market fee (its lowest listing if checked in the last 15 minutes, else Torn's
    // market value, an average that trails the live price), or opened if it's a box and that's worth more.
    function worth(name, depth) {
      if (name === "Cash") return { v: 1 };
      if (name === "Points") return pts && pts.px ? { v: pts.px } : { v: 0, miss: true };
      const it = idx && idx[name.toLowerCase()], lv = it ? live(it.id) : 0; if (!it || !(lv || it.mv)) return { v: 0, miss: true };
      const sell = (lv || it.mv) * (1 - fee()), b = BYID[it.id];
      if (b && depth < 2) { const o = openVal(b, depth + 1); if (!o.extra.length && o.v > sell) return { v: o.v, opened: true, id: it.id, lv }; }
      return { v: sell, id: it.id, lv };
    }
    // The 50 least-circulated collectibles right now (all of them until Torn's circulation is read).
    function rarest(p) {
      const its = p.names.map(n => idx[n.toLowerCase()]).filter(Boolean);
      if (!circ || !circ.c) return { names: its.map(i => i.name), all: true };
      return { names: its.filter(i => circ.c[i.id] != null).sort((a, b) => circ.c[a.id] - circ.c[b.id]).slice(0, p.n).map(i => i.name) };
    }
    // Opening on average: v, and each item's chance (at least one), amount when it drops, worth and what it adds.
    function openVal(b, depth) {
      const o = { v: 0, rows: [], extra: [], miss: 0, pick: b.parts.length === 1 && /^(pick|rare)$/.test(b.parts[0].k) };
      const add = (name, ch, qty) => { const w = worth(name, depth || 0), adds = qty * w.v; o.v += adds; if (w.miss) o.miss++;
        o.rows.push({ name, ch, per: ch ? qty / ch : 0, each: w.v, adds, miss: w.miss, opened: w.opened, id: w.id, lv: w.lv }); };
      b.parts.forEach(p => {
        if (p.k === "extra") o.extra.push(p.text);
        else if (p.k === "pick") { const tot = p.rows.reduce((a, r) => a + r[1], 0); p.rows.forEach(r => add(r[0], r[1] / tot * p.m, r[1] / tot * p.m * r[2])); }
        else if (p.k === "draw") { const m = p.rows.length; p.rows.forEach(r => add(r[0], 1 - Math.pow(1 - 1 / m, p.n), p.n / m)); }
        else if (p.k === "each") p.rows.forEach(r => add(r[0], r[1], r[1] * r[2]));
        else if (p.k === "fixed") p.rows.forEach(r => add(r[0], 1, r[1]));
        else if (p.k === "rare") { const r = rarest(p); o.all = r.all; r.names.forEach(n => add(n, 1 / r.names.length, 1 / r.names.length)); }
      });
      return o;
    }
    function rows() {
      return BOXES.map(b => {
        const it = idxId[b.id], mv = live(b.id) || (it ? it.mv : 0), sell = mv * (1 - fee()), o = openVal(b, 0);
        return { b, name: it ? it.name : b.n, mv, sell, o, gain: o.v - sell, r: sell > 0 ? o.v / sell : null };
      });
    }

    async function loadCirc() {
      const ids = COLL.split("|").map(n => idx[n.toLowerCase()]).filter(Boolean).map(i => i.id), c = {};
      for (let i = 0; i < ids.length; i += 50) {
        const part = ids.slice(i, i + 50).join(","); let d = null;
        for (const path of [`v2/torn/${part}/items`, `v2/torn/items?ids=${part}`]) {
          try { d = await H.api(path, "low"); break; } catch (e) { if (e.code === -1 || e.code === 2) throw e; }
        }
        const arr = !d ? [] : Array.isArray(d.items) ? d.items : Object.entries(d.items || {}).map(([id, v]) => Object.assign({ id: +id }, v));
        arr.forEach(x => { const n = Number(x.circulation); if (x.id && x.circulation != null && isFinite(n)) c[x.id] = n; });
      }
      if (Object.keys(c).length >= 50) { circ = { ts: Date.now(), c }; H.LS.set("tah_open_circ", circ); }
    }
    async function load(force) {
      if (busy) return; busy = true; err = ""; H.rerender("open");
      try {
        index(await H.itemList(!!force));
        if (force || !pts || Date.now() - pts.ts > 36e5) try {
          const d = await H.api("market/?selections=pointsmarket", "low");
          const c = Object.values(d.pointsmarket || {}).map(x => Number(x.cost) || 0).filter(x => x > 0);
          if (c.length) { pts = { ts: Date.now(), px: Math.min(...c) }; H.LS.set("tah_pts", pts); }
        } catch (e) {}
        if (!circ || Date.now() - circ.ts > 24 * 36e5) try { await loadCirc(); } catch (e) {}
      } catch (e) { err = e.message; }
      busy = false; H.rerender("open");
    }
    // What a live check looks up: the box, and the contents that make up most of its value (at most 12, one call each).
    // Not weapons and armor: their lowest listing is the worst quality, and a cache gives a random one.
    function toCheck(b) {
      const R = openVal(b, 0).rows.filter(r => r.id && !r.miss && r.adds > 0 && !(idxId[r.id] || {}).gear).sort((a, c) => c.adds - a.adds), tot = R.reduce((a, r) => a + r.adds, 0), ids = [b.id];
      let sum = 0; for (const r of R) { if (ids.length > 12 || sum > tot * 0.98) break; if (!ids.includes(r.id)) ids.push(r.id); sum += r.adds; }
      return ids;
    }
    async function checkLive(id) {
      const b = BYID[id]; if (!b || (chk[id] && chk[id].busy)) return;
      const ids = toCheck(b).filter(i => !live(i)), c = chk[id] = { busy: true, done: 0, total: ids.length }; H.rerender("open");
      await Promise.all(ids.map(async i => { await checkLow(i); c.done++; H.rerender("open"); }));
      c.busy = false; H.rerender("open");
    }
    async function checkLow(id) {
      let p = null, e2 = "";
      try {
        const d = await H.api("v2/market/" + id + "/itemmarket", "low"), m = d && d.itemmarket;
        const a = Array.isArray(m) ? m : (m && m.listings) || (d && d.listings) || [];
        const ps = a.map(l => Number(l.price != null ? l.price : l.cost) || 0).filter(x => x > 0);
        if (ps.length) p = Math.min(...ps);
      } catch (e) { e2 = e.message; }
      low[id] = { ts: Date.now(), p, err: p ? "" : e2 || "No listings right now" };
    }

    const pct = x => (x >= 0 ? "+" : "−") + Math.abs(Math.round(x * 100)) + "%";
    const sgn = x => (x >= 0 ? "+" : "−") + H.money(Math.abs(x));
    function detail(x) {
      const o = x.o, b = x.b, lw = low[b.id], lp = live(b.id), c = chk[b.id], nCall = toCheck(b).filter(i => !live(i)).length;
      const list = o.rows.filter(r => r.ch > 0).sort((a, c) => c.adds - a.adds || c.ch - a.ch), top = list.slice(0, 12), rest = list.slice(12);
      const chance = c => c >= 0.995 ? "100%" : c >= 0.0995 ? Math.round(c * 100) + "%" : c >= 0.001 ? (c * 100).toFixed(c >= 0.00995 ? 1 : 2) + "%" : "<0.1%";
      const beat = o.pick && x.sell > 0 ? o.rows.filter(r => r.each * r.per >= x.sell).reduce((a, r) => a + r.ch, 0) : null;
      const amt = r => r.per > 1.05 ? ` ×${r.per >= 10 ? H.fmt(r.per) : r.per.toFixed(1)}` : "";
      return `<div class="bzl">${b.note ? `<p class="msg">${H.esc(b.note)}</p>` : ""}
        ${beat != null ? `<p class="msg">Beats selling <b>${chance(beat)}</b> of the time.</p>` : ""}
        ${o.all ? `<p class="msg">Couldn't read circulation, so all collectibles count.</p>` : ""}
        <p class="msg">${lp ? `Lowest listing <b>${H.money(lp)}</b>: buying one to open makes <b>${sgn(o.v - lp)}</b> (${pct(o.v / lp - 1)}) on average.` : lw && lw.err ? H.esc(lw.err) + "." : ""}
          ${c && c.busy ? `Checking the Item Market ${c.done}/${c.total}…` : nCall ? `<button type="button" class="cmpb" data-a="low" data-id="${b.id}">Check live prices (${nCall})</button>` : ""} <a class="lnk" href="https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=${b.id}&itemName=${encodeURIComponent(x.name)}">Item Market ›</a></p>
        <table><thead><tr><th>Inside</th><th>Chance</th><th>Each, after fee</th><th>Adds</th></tr></thead><tbody>
        ${top.map(r => `<tr><td>${H.esc(r.name)}${amt(r)}${r.opened ? ' <span class="msg">opened</span>' : ""}</td><td>${chance(r.ch)}</td><td>${r.miss ? "—" : H.money(r.each)}${r.lv ? ' <span class="msg">live</span>' : ""}</td><td>${r.miss ? "—" : H.money(r.adds)}</td></tr>`).join("")}
        ${rest.length ? `<tr><td>${rest.length} more</td><td>${chance(rest.reduce((a, r) => a + r.ch, 0))}</td><td></td><td>${H.money(rest.reduce((a, r) => a + r.adds, 0))}</td></tr>` : ""}
        </tbody></table></div>`;
    }
    function render() {
      if (!idx) return `${err ? `<p class="msg err">${H.esc(err)}</p>` : `<p class="msg">${busy ? "Loading Torn's item values…" : "Tap Refresh to load Torn's item values."}</p>`}`;
      const all = rows(), cmp = all.filter(x => !x.o.extra.length && x.sell > 0 && x.o.v > 0).sort((a, b) => b.r - a.r);
      const shown = st.show === "win" ? cmp.filter(x => x.gain > 0) : cmp, wins = cmp.filter(x => x.gain > 0).length;
      const odd = all.filter(x => x.o.extra.length), noVal = all.filter(x => !x.o.extra.length && !(x.sell > 0 && x.o.v > 0));
      const tr = x => `<tr class="bzr" data-a="row" data-id="${x.b.id}"><td>${openId === x.b.id ? "▾" : "▸"} ${H.esc(x.name)}${x.o.miss ? " ~" : ""}</td><td>${H.money(x.sell)}</td><td>${H.money(x.o.v)}</td><td class="${x.gain > 0 ? "pos" : "neg"}">${sgn(x.gain)}<br><span class="msg">${pct(x.r - 1)}</span></td></tr>`
        + (openId === x.b.id ? `<tr class="bzx"><td colspan="4">${detail(x)}</td></tr>` : "");
      const avg = b => openVal(b, 0), ref = avg(REF), s1 = avg(SUB1), s2 = avg(SUB2), refPts = ref.rows.filter(r => r.name === "Points").reduce((a, r) => a + r.adds, 0);
      return `${err ? `<p class="msg err">${H.esc(err)}</p>` : ""}
        <div class="card"><p class="msg"><b>${wins}</b> of ${cmp.length} pay to open on average. Torn's market values after the ${Math.round(fee() * 100)}% fee${pts && pts.px ? `; points ${H.money(pts.px)}` : ""}. Tap a row for what's inside and live prices.</p>
          ${H.seg("show", st.show, [["all", "All"], ["win", "Worth opening"]])}
          <table><thead><tr><th>Item</th><th>Sell</th><th>Open</th><th>Gain</th></tr></thead><tbody>${shown.map(tr).join("") || `<tr><td colspan="4">None right now.</td></tr>`}</tbody></table></div>
        ${odd.length ? `<div class="card"><b>Not comparable</b><table><thead><tr><th>Item</th><th>Sell</th><th>Opening gives</th></tr></thead><tbody>
          ${odd.map(x => `<tr><td>${H.esc(x.name)}</td><td>${x.sell > 0 ? H.money(x.sell) : "—"}</td><td>${x.o.v > 0 ? H.money(x.o.v) + " + " : ""}${H.esc(x.o.extra.join(", "))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        <div class="card"><b>Rewards, on average</b>
          <p class="msg">Referral (every 10 levels): <b>${H.money(ref.v)}</b> (250 points ${H.money(refPts)} + 2 items ${H.money(ref.v - refPts)})</p>
          <p class="msg">Subscriber items: first <b>${H.money(s1.v)}</b>; second <b>${H.money(s2.v)}</b> when it isn't a book</p></div>
        ${noVal.length ? `<p class="msg">No market value for ${H.esc(noVal.map(x => x.name).join(", "))}.</p>` : ""}`;
    }

    return {
      id: "open", name: "Open or sell", icon: "🎁", desc: "Is a pack, cache or box worth more opened than sold",
      open() {
        H.panel({ id: "open", title: "Open <b>or Sell</b>", render, refresh: () => load(true), guide: "open",
          onAction(act, el) {
            if (act === "seg") { st[el.dataset.f] = el.dataset.v; save(); H.rerender("open"); }
            if (act === "row") { const id = Number(el.dataset.id); openId = openId === id ? null : id; H.rerender("open"); }
            if (act === "low") checkLive(Number(el.dataset.id));
          } });
        load(false);
      },
      status() {
        try {
          if (!idx) { const a = H.LS.get("tah_items", null), b = H.LS.get("ttp_items", null), m = [a, b].filter(x => x && x.map).sort((x, y) => y.ts - x.ts)[0]; if (m) index(m.map); }
          if (!idx) return "Is a pack, cache or box worth more opened than sold";
          const w = rows().filter(x => !x.o.extra.length && x.sell > 0 && x.o.v > x.sell).sort((a, b) => b.r - a.r);
          return w.length ? `${w.length} worth opening · best ${w[0].name} ${pct(w[0].r - 1)}` : "Nothing pays to open right now";
        } catch (e) { return "Is a pack, cache or box worth more opened than sold"; }
      },
    };
  })());

  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();

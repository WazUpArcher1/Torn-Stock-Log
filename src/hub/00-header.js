// ==UserScript==
// @name         Torn Addons
// @namespace    torn-addons-alan
// @version      1.92.0
// @description  Torn tools in one: merit tracker, travel planner, gym coach, island leases, bazaar helper, mug finder, gear value, open or sell and stock payouts. One button, one shared API budget.
// @downloadURL  https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/torn-addons.user.js
// @updateURL    https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/torn-addons.user.js
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @connect      yata.yt
// @connect      api.prombot.co.uk
// @connect      raw.githubusercontent.com
// @connect      api.torn.com
// @connect      weav3r.dev
// @connect      ffscouter.com
// ==/UserScript==

/*
  One script, many tools. Tap the round button for the menu; switch tools on or off there.
  A tool opened from the menu has a Back button that returns to the menu.

  API key: in Torn PDA the PDA_KEY placeholder below is replaced with your key automatically.
  Elsewhere you'll be asked once; it's stored in this browser only and only sent to api.torn.com.

  Shared API budget: Torn allows 100 calls a minute per player across all keys (Torn PDA uses some too).
  Every tool's calls go through one queue that stays under 75 a minute (the separate War Radar script
  shares it and may use up to 90; background checks only 55), and everything pauses for a minute if Torn says "too many requests".

  Rules: no tool clicks, buys, attacks or travels for you. They read the API and show links you tap.
*/

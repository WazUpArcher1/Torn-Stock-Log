# Torn-Stock-Log

Userscripts and an always-on logger for [Torn](https://www.torn.com), used in Torn PDA.

## What's here

| Path | What it is |
|---|---|
| `torn-addons.user.js` | **The hub** (the file Torn PDA installs): Merit tracker, Travel planner, Gym (train and happy jump), Island lease finder, Bazaar helper, Mug finder, Gear value, Open or sell, Stock payouts, and a Guide. **Built from `src/hub`, don't edit it by hand.** |
| `split/` | **The same hub as separate scripts**, for people who want only some tools: install `torn-addons-core.user.js` plus any of `-merits`, `-travel`, `-gym`, `-island`, `-bazaar`, `-mug`, `-gear`, `-open`, `-stocks` (each `.user.js`). Each tool joins the core's menu, whichever loads first. Built from `src/hub` too. |
| `src/hub/` | The hub's source, one file per part, joined in name order: `00-header`, `10-core` (API queue, storage, panels, banners), `20-merit`, `30-travel`, `40-gym`, `50-island`, `60-bazaar`, `65-mug`, `70-gear`, `75-open`, `77-stocks`, `80-menu`, `85-guide`, `99-start`. |
| `build.mjs` | Joins `src/hub` into `torn-addons.user.js`, and writes the separate scripts in `split/`. `node build.mjs` builds it, `node build.mjs --check` checks it's up to date. Both fail if the version in the header and `GM_VERSION` (in the Guide part) don't match. |
| `torn-war-radar.user.js` | War Radar, a separate userscript (one file). |
| `log.mjs` | The stock log: foreign shop stock, into `history.json`, `recent.json` and `archive/`. |
| `war.mjs` | The war log: both factions' online hours, score and early hospital exits during a war, into `war.json`; finished wars go to `wars/`. |
| `.github/workflows/stock-log.yml` | Runs the stock log and war log as two parallel jobs (started every 10 minutes from outside, since GitHub's own schedule is unreliable). The stock log reads the stock every 2 minutes, 5 times a run. |
| `.github/workflows/build-hub.yml` | When `src/hub` changes on main: builds and checks the hub, and saves it if it changed. |

## Changing the hub

1. Edit the files in `src/hub`.
2. Bump the version in **both** `src/hub/00-header.js` (`// @version`) and `src/hub/85-guide.js` (`GM_VERSION`).
3. `node build.mjs && node --check torn-addons.user.js`, and commit the source with the built files (`torn-addons.user.js` and `split/`).
4. Torn PDA picks up the new version when you tap Update.

## Giving someone only some tools

Send them the raw links of `split/torn-addons-core.user.js` and the tools they want, for example
`https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/split/torn-addons-gym.user.js`. In Torn PDA they add each
as a userscript from that URL (it updates from there). They use their own API key. Don't install the all-in-one and the core
together; a tool installed both ways runs once.

## Keys

No API key is in this repo. The hub uses the key Torn PDA gives it (or one stored in your browser), and only sends it to api.torn.com. The logs use a Public Only key saved as the repository secret `TORN_PUBLIC_KEY`.

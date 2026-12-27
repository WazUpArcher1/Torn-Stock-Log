# Working on this repo

## How changes ship
- Push changes straight to main (no pull requests): Torn PDA updates from main's `torn-addons.user.js` / `torn-war-radar.user.js` when the user taps Update.

## Layout
- The hub (`torn-addons.user.js`) is **built** from `src/hub/*.js` by `node build.mjs` (plain join in name order). Edit `src/hub`, never the built file. The parts aren't standalone modules: they only parse once joined (the IIFE opens in `10-core.js` and closes in `99-start.js`).
- `node build.mjs` also writes `split/`: the same hub as separate scripts (`torn-addons-core.user.js` plus one per tool, for people who want only some tools). Tool files only use `HUB`, which is what lets them run on their own; keep it that way (shared data goes through `HUB.share`). Alan uses the all-in-one.
- Every change to the hub: bump `// @version` in `00-header.js` and `GM_VERSION` in `85-guide.js` (build fails if they differ), run `node build.mjs && node --check torn-addons.user.js`, commit source and built files (`torn-addons.user.js` and `split/`) together.
- War Radar (`torn-war-radar.user.js`) is still one hand-edited file: bump `// @version` and `document.documentElement.dataset.twr` together.
- `log.mjs` / `war.mjs` run in GitHub Actions (`stock-log.yml`, two parallel jobs; `log.mjs` reads the stock every 2 minutes, 5 times a run); they commit data files every 10 minutes, so pull/rebase before pushing.
- `health.mjs` runs after `log.mjs` and checks both logs (`health.json`; the hub shows a problem as one banner). When a log's format or timing changes, check it still says ok. The jobs check out `main` itself (`ref: main`), not the commit that started them: a run that waited its turn would otherwise save over an old copy and lose its readings.
- New tools register with `HUB.add({ id, name, icon, desc, init, open, status })`; add their Guide entry in `85-guide.js`.

## Rules the scripts must keep
- The Torn API key is only ever sent to api.torn.com, never written into this public repo, never shown in debug output or exports. The logs use the `TORN_PUBLIC_KEY` Actions secret (Public Only). Third-party services get only what they need (weav3r.dev: item IDs; ffscouter.com: its own key).
- No tool clicks, buys, attacks, travels or leases for the user. Helpers may only type a value; the user presses Torn's button.
- Torn's rules: only the API or the page the user is viewing; no other requests to torn.com; stay under Torn's 100 calls/minute (the hub's queue caps at 75); drop a key Torn rejects; show the API ToS table where a key is entered.
- No downloading and running tool code at runtime.

## Style the user wants
- Brief. Short text in the tools; explanations go in the central Guide (`85-guide.js`).
- Tables left-aligned with alternating shading; money rounded (`H.money`), except where exact prices tell listings apart.
- No banner spam: one banner that stays closed once closed.
- No price history; exports off.

## Testing
- Build, check and push in one `&&` chain (or `set -e`), so a failed `node --check` never reaches main. Don't put `//` comments inside one-line statements: in the joined file they swallow the rest of the line.
- At least `node --check` on the built file. UI changes were tested with Playwright against mock Torn pages and mocked API responses (route `api.torn.com`, serve a minimal page for `www.torn.com`, inject the built script).

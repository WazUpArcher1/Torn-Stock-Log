// Builds the hub from its source in src/hub. Each file is one part of the script (header, shared core, one per tool,
// menu, Guide, start), so they only work joined.
//
// 1. torn-addons.user.js: everything in one script (what Alan installs). The files are joined in name order, nothing else
//    is changed.
// 2. split/: the same hub as separate scripts, to give people only some tools. torn-addons-core.user.js is the core
//    (key, API queue, menu, Guide, Settings); each tool file (20-…70-) becomes its own script that joins the core when
//    both are installed, in either order. A tool installed twice (the all-in-one plus its own script) runs once.
//
//   node build.mjs           write all of them
//   node build.mjs --check   fail if any differs from a fresh build
// Also fails if the version in the header (// @version) and GM_VERSION (in 85-guide.js) don't match.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";

const DIR = "src/hub", OUT = "torn-addons.user.js", SPLIT = "split";
const RAW = "https://raw.githubusercontent.com/WazUpArcher1/torn-stock-log/main/";
const files = readdirSync(DIR).filter(f => f.endsWith(".js")).sort();
const read = f => readFileSync(`${DIR}/${f}`, "utf8");
const text = files.map(read).join("");

const v1 = (text.match(/^\/\/ @version\s+(\S+)/m) || [])[1], v2 = (text.match(/const GM_VERSION = "([^"]+)"/) || [])[1];
if (!v1 || v1 !== v2) { console.error(`Version mismatch: // @version ${v1} but GM_VERSION ${v2}. Set both.`); process.exit(1); }

// ---------- split build ----------
const header = read("00-header.js"), headTop = header.slice(0, header.indexOf("// ==/UserScript==") + "// ==/UserScript==".length);
const head = (name, desc, file, tool) => headTop
  .replace(/^\/\/ @name .*$/m, `// @name         ${name}`)
  .replace(/^\/\/ @description .*$/m, `// @description  ${desc}`)
  .replace(/^\/\/ @downloadURL .*$/m, `// @downloadURL  ${RAW}${SPLIT}/${file}`)
  .replace(/^\/\/ @updateURL .*$/m, `// @updateURL    ${RAW}${SPLIT}/${file}`)
  // a tool makes no requests of its own (the core does), so it needs no permissions and runs in the page with the core
  .replace(tool ? /^\/\/ @grant[\s\S]*?(?=\/\/ ==\/UserScript==)/m : /$^/, "// @grant        none\n");
const isTool = f => /^[2-7]\d-/.test(f);
const toolInfo = f => { const t = read(f), id = (t.match(/\bid: "([a-z]+)", name: "([^"]+)", (?:icon: "[^"]*", )?desc: "([^"]*)"/) || t.match(/\bid: "([a-z]+)", name: "([^"]+)", icon: "[^"]*", desc: "([^"]*)"/));
  if (!id) throw new Error(`No id/name/desc found in ${f}`); return { id: id[1], name: id[2], desc: id[3] }; };
const outputs = {};
const core = files.filter(f => !isTool(f) && f !== "00-header.js").map(read).join("");
outputs[`${SPLIT}/torn-addons-core.user.js`] = head("Torn Addons Core",
  "The base for the separate Torn Addons tools: API key, shared API budget, menu, Guide and Settings. Install it plus the tools you want.",
  "torn-addons-core.user.js", false) + header.slice(headTop.length) + core;
for (const f of files.filter(isTool)) {
  const { id, name, desc } = toolInfo(f), file = `torn-addons-${{ jump: "gym", isle: "island", baz: "bazaar", armv: "gear" }[id] || id}.user.js`;
  outputs[`${SPLIT}/${file}`] = head(`Torn Addons: ${name}`, `${desc}. Needs Torn Addons Core (or the all-in-one Torn Addons).`, file, true) + `

/*
  ${name}, one tool of Torn Addons. Install Torn Addons Core as well: this joins its menu (in either order).
  Built from src/hub/${f} by build.mjs; don't edit this file.
*/
(function () {
  "use strict";
  const PDA_KEY = "###PDA-APIKEY###", TOOL_VERSION = "${v1}";
  const W = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  function start(core) {
    // the core's hub, with this script's own Torn PDA key (the core doesn't hand its key out)
    const isPda = () => PDA_KEY.length === 16 && !PDA_KEY.includes("#");
    const HUB = Object.create(core, { PDA_KEY: { value: PDA_KEY }, isPda: { value: isPda }, getKey: { value: () => isPda() ? PDA_KEY : core.lsKey() } });
    if (core.version && newer(TOOL_VERSION, core.version) && core.LS.get("tah_coreup", "") !== TOOL_VERSION)
      core.banner("coreup", \`<span class="t">Torn Addons Core \${core.version} is older than ${name} \${TOOL_VERSION}.<small>Update Torn Addons Core in your userscripts.</small></span>\`, { onDismiss: () => core.LS.set("tah_coreup", TOOL_VERSION) });
${read(f)}
  }
  (W.__tahQ = W.__tahQ || []).push(start);
})();
`;
}

// ---------- write or check ----------
outputs[OUT] = text;
if (process.argv.includes("--check")) {
  const stale = Object.entries(outputs).filter(([p, t]) => !existsSync(p) || readFileSync(p, "utf8") !== t).map(([p]) => p);
  if (stale.length) { console.error(`Out of date: ${stale.join(", ")}: run node build.mjs`); process.exit(1); }
  console.log(`${OUT} and ${Object.keys(outputs).length - 1} split scripts ${v1} match ${DIR} (${files.length} files)`);
} else {
  mkdirSync(SPLIT, { recursive: true });
  for (const [p, t] of Object.entries(outputs)) writeFileSync(p, t);
  console.log(`Built ${OUT} ${v1} from ${files.length} files in ${DIR}, plus ${Object.keys(outputs).length - 1} scripts in ${SPLIT}/`);
}

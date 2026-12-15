// Builds torn-addons.user.js, the one file Torn PDA installs, from the hub's source in src/hub: the files are joined
// in name order, nothing else is changed. Each file is one part of the script (header, shared core, one per tool,
// menu, Guide, start), so they only work joined.
//   node build.mjs           write torn-addons.user.js
//   node build.mjs --check   fail if torn-addons.user.js differs from a fresh build
// Also fails if the version in the header (// @version) and GM_VERSION (in 85-guide.js) don't match.
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";

const DIR = "src/hub", OUT = "torn-addons.user.js";
const files = readdirSync(DIR).filter(f => f.endsWith(".js")).sort();
const text = files.map(f => readFileSync(`${DIR}/${f}`, "utf8")).join("");

const v1 = (text.match(/^\/\/ @version\s+(\S+)/m) || [])[1], v2 = (text.match(/const GM_VERSION = "([^"]+)"/) || [])[1];
if (!v1 || v1 !== v2) { console.error(`Version mismatch: // @version ${v1} but GM_VERSION ${v2}. Set both.`); process.exit(1); }

if (process.argv.includes("--check")) {
  const cur = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
  if (cur !== text) { console.error(`${OUT} is out of date: run node build.mjs`); process.exit(1); }
  console.log(`${OUT} ${v1} matches ${DIR} (${files.length} files)`);
} else {
  writeFileSync(OUT, text);
  console.log(`Built ${OUT} ${v1} from ${files.length} files in ${DIR}`);
}

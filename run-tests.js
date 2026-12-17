// Node smoke tests for the interpreter: `node tests/run-tests.js`
const PL = require("../js/pandas-lite.js");
const { datasets, LEVELS } = require("../js/levels.js");
const g = datasets.grove;
const files = { "grove.csv": g };
let current = null;
const tables = () => (current && current.mission === "load" ? {} : { grove: PL.makeTable(g) });
const run = (src) => PL.run(src, tables(), files);
let fail = 0;
const key = (cs) => cs.map((c) => c.r + "|" + c.c).sort().join(",");
for (const [i, L] of LEVELS.entries()) {
  current = L;
  const ref = run(L.answer);
  if (!ref.ok) { console.log("LEVEL", i, "answer failed:", ref.error.toString()); fail++; continue; }
  console.log(`\n=== ${i}. ${L.title}: ${L.answer}  (${ref.cells.length} cells)\n${ref.repr}`);
  for (const alt of L.peek || []) {
    const r = run(alt);
    const same = r.ok && key(r.cells) === key(ref.cells) && (L.goal !== "value" || Math.abs(r.value.v - ref.value.v) < 1e-9);
    if (!same) { console.log("  ALT MISMATCH:", alt, r.ok ? r.repr : r.error.toString()); fail++; }
  }
}
const probes = [
  'grove["shoots"] > 5 & grove["sunny"]',
  'grove[grove["shoots"] > 5 and grove["sunny"]]',
  'grove["shots"]', "grove[shoots]", 'grove.loc[2]', 'grove.iloc["pond"]',
  'grove["kind"].mean()', 'grove.mean()', 'grove.mean(numeric_only=True)', 'grove.head', 'grove.head[3]',
  'grove.query("kind == \'black\' and shoots > 5")', 'grove.shoots.idxmax()', 'grove["kind"].value_counts()',
  'grove[grove["kind"].isin(["moso", "black"])]', 'len(grove)', 'grove.shape', 'grove.loc["pond", "shoots"]',
  'grove["height"] * 2', 'grove.iloc[-1]', 'grove.tail(2)', 'grove[grove.kind = "moso"]', 'grove.loc[grove.sunny]',
  'lunch = grove.iloc[:3, 1:3]', '3 < 4 < 5', 'grove.iloc[10]', 'grove.loc["Pond"]', 'grove["shoots"].sum() / len(grove)',
];
current = null;
for (const p of probes) {
  const r = run(p);
  console.log("\n>>>", p, "\n" + (r.ok ? r.repr : r.error.toString() + (r.error.hint ? "\n  hint: " + r.error.hint : "")));
}
console.log(fail ? `\n${fail} FAILURES` : "\nall level answers OK");
process.exit(fail ? 1 : 0);

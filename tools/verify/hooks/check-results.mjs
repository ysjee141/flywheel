// Format check for a Hook contract result file (W0-1 AC-4). Usage: node check-results.mjs <results.md>
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const file = process.argv[2];
assert.ok(file, "usage: node check-results.mjs <results.md>");
const text = readFileSync(file, "utf8");
const problems = [];
if (!/^# Hook 계약 결과 \(Claude Code \d+\.\d+\.\d+/m.test(text)) problems.push('missing title "# Hook 계약 결과 (Claude Code x.y.z"');
const rows = text.split("\n").filter((l) => /^\| (HC|H)-\d/.test(l));
if (!rows.length) problems.push("no result rows");
const seen = new Set();
for (const r of rows) {
  const cells = r.split("|").slice(1, -1).map((c) => c.trim());
  if (cells.length !== 4) { problems.push(`row needs 4 cells: ${r}`); continue; }
  const [id, , result] = cells;
  if (!/^(HC-\d{2}[a-z0-9]*|H-\d{2}[a-z]?)$/.test(id)) problems.push(`bad id: ${id}`);
  if (seen.has(id)) problems.push(`duplicate id: ${id}`);
  if (!result) problems.push(`empty result: ${id}`);
  if (result.startsWith("판정 불가")) problems.push(`not measured (rerun the case): ${id}`);
  seen.add(id);
}
// every case the two scripts produce (W0-1 AC-1, AC-2)
const REQUIRED = [
  "HC-01", "HC-01c", "HC-02", "HC-02b", "HC-02s", "HC-03", "HC-04", "HC-05", "HC-06", "HC-06b", "HC-07", "HC-08", "HC-09", "HC-10h",
  "HC-01i", "HC-01ci", "HC-02i", "HC-02bi", "HC-02si", "HC-03i", "HC-04i", "HC-05i", "HC-06i", "HC-06bi", "HC-07i", "HC-08i", "HC-09i",
  "HC-10m", "HC-10m0", "HC-10a", "HC-10a0", "H-09a", "H-09b", "H-09c", "H-09d",
];
for (const id of REQUIRED) if (!seen.has(id)) problems.push(`missing case: ${id}`);
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log(`${rows.length} rows ok`);

// Format and verdict check for an isolation result file (W0-2 AC-3~7). Usage: node check-results.mjs <results.md>
// Every required test must be present, and every row must read "통과" (pass) or "기록" (a recorded fact).
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const file = process.argv[2];
assert.ok(file, "usage: node check-results.mjs <results.md>");
const text = readFileSync(file, "utf8");
const problems = [];
if (!/^# 격리 시험 결과 \(Claude Code \d+\.\d+\.\d+/m.test(text)) problems.push('missing title "# 격리 시험 결과 (Claude Code x.y.z"');
const ID = /^[A-Z]+-\d{2}[a-z]?(~\d{2})?$/;
const rows = text.split("\n").filter((l) => /^\| [A-Z]+-\d/.test(l));
const seen = new Set();
for (const r of rows) {
  const cells = r.split("|").slice(1, -1).map((c) => c.trim());
  if (cells.length !== 4) { problems.push(`row needs 4 cells: ${r}`); continue; }
  const [id, , result] = cells;
  if (!ID.test(id)) problems.push(`bad id: ${id}`);
  if (seen.has(id)) problems.push(`duplicate id (a script printed an extra failure row?): ${id}`);
  if (!["통과", "기록"].includes(result)) problems.push(`${id}: ${result}`);
  seen.add(id);
}
const range = (p, a, b) => Array.from({ length: b - a + 1 }, (_, i) => `${p}-${String(a + i).padStart(2, "0")}`);
const REQUIRED = [
  ...range("I", 1, 8), ...range("L", 1, 12), "V-01a", "V-01b", "V-02", "V-02c", "V-03a", "V-03b", "V-04", "V-04w",
  "V-04e", "V-04t", "V-05a", "V-05b", "V-05c", "U-01", "U-02", "U-02h", "U-03", "U-04m", "U-04l", "U-04p", "U-05", ...range("C", 0, 5),
  "SB-01", "SB-02", "SB-03", "SB-04~05", "SB-06", "SB-07", "SB-08~09", "SB-10", ...range("H", 1, 9), "H-03b",
];
for (const id of REQUIRED) if (!seen.has(id)) problems.push(`missing test: ${id}`);
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log(`${rows.length} rows ok`);

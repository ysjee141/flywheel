// Runs checkers and keeps only new findings: not in the baseline, not waived (DS-05 5.1). Unused or expired
// waivers for checked files are findings themselves (§12.6 rule 2).
import type { Waiver } from "./baseline.ts";
import { fingerprint } from "../loc/count.ts";
import type { Checker, CheckReport, Finding } from "./types.ts";

export const VERSION = "0.1.0";

const covers = (w: Waiver, f: Finding) => w.rule === f.rule && w.path === f.file && (w.symbol === undefined || w.symbol === f.symbol);

/** `known` is every file the checker would look at in a full run: a waiver for any other path can never be used. */
function waiverFindings(waivers: Waiver[], used: Set<Waiver>, files: Set<string>, known: Set<string>, today: string): Finding[] {
  const out: Finding[] = [];
  for (const w of waivers.filter((x) => files.has(x.path) || !known.has(x.path))) {
    const id = `${w.rule}:${w.symbol ?? "*"}`;
    if (!known.has(w.path)) out.push({ rule: "WAIVER-UNUSED", file: w.path, line: 1, symbol: id, fingerprint: fingerprint("WAIVER-UNUSED", w.path, id), message: `waiver ${id} names a file the checker does not look at; remove it` });
    else if (w.expires < today) out.push({ rule: "WAIVER-EXPIRED", file: w.path, line: 1, symbol: id, fingerprint: fingerprint("WAIVER-EXPIRED", w.path, id), message: `waiver ${id} expired on ${w.expires}` });
    else if (!used.has(w)) out.push({ rule: "WAIVER-UNUSED", file: w.path, line: 1, symbol: id, fingerprint: fingerprint("WAIVER-UNUSED", w.path, id), message: `waiver ${id} matches no finding; remove it` });
  }
  return out;
}

export async function runChecks(checker: Checker, files: string[], known: string[], root: string, baseline: Set<string>, waivers: Waiver[],
  today = new Date().toISOString().slice(0, 10)): Promise<{ report: CheckReport; unwaived: Finding[] }> {
  const r = await checker.run(files, root);
  if (!r.ok) throw new Error(r.message);
  waivers = waivers.filter((w) => checker.rules.includes(w.rule));   // another checker's waivers are its own to judge
  const used = new Set<Waiver>();
  const fresh = r.value.filter((f) => {
    const w = waivers.find((x) => x.expires >= today && covers(x, f));
    if (w) used.add(w);
    return !w && !baseline.has(f.fingerprint);
  });
  const findings = [...fresh, ...waiverFindings(waivers, used, new Set(files), new Set(known), today)];
  return { report: { schema: 1, checker: checker.id, version: VERSION, findings, ok: findings.every((f) => f.warn) }, unwaived: fresh };
}

// The LOC checker: picks a parser by extension, judges every function, reports PARSE-ERROR for broken files.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fingerprint, judge, type Parsed } from "./count.ts";
import { parsePython } from "./python.ts";
import { parseTs } from "./ts.ts";
import type { Checker, Finding } from "../src/types.ts";

const TS = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;
export const supported = (f: string) => TS.test(f) || f.endsWith(".py");
const EXCLUDE = readFileSync(path.join(import.meta.dirname, "exclude.txt"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

const parse = (file: string, text: string): Parsed | { error: string } => file.endsWith(".py") ? parsePython(text) : parseTs(file, text);

/** Same-named functions (overloads, get/set, repeated labels) get "~2", "~3" in file order so fingerprints stay apart. */
function unique(p: Parsed): Parsed {
  const seen = new Map<string, number>();
  const ranges = p.ranges.map((r) => {
    const n = (seen.get(r.symbol) ?? 0) + 1;
    seen.set(r.symbol, n);
    return n === 1 ? r : { ...r, symbol: `${r.symbol}~${n}` };
  });
  return { ...p, ranges };
}

export function checkFile(rel: string, raw: string): Finding[] {
  const text = raw.replace(/^\uFEFF/, "");   // a BOM is not source; python's ast.parse rejects it in a str
  const parsed = parse(rel, text);
  const p = "error" in parsed ? parsed : unique(parsed);
  if ("error" in p) return [{ rule: "PARSE-ERROR", file: rel, line: Number.parseInt(p.error) || 1,
    fingerprint: fingerprint("PARSE-ERROR", rel), message: `cannot parse: ${p.error}` }];
  return p.ranges.map((r) => judge(rel, r, p)).filter((x): x is Finding => x !== null);
}

export const locChecker: Checker = {
  id: "loc",
  rules: ["LOC-26", "LOC-51", "LOC-REASON", "PARSE-ERROR"],
  supports: (f) => supported(f) && !EXCLUDE.some((p) => path.matchesGlob(f, p)),
  async run(files, root) {
    const out: Finding[] = [];
    for (const f of files.filter(supported)) out.push(...checkFile(f, readFileSync(path.join(root, f), "utf8")));
    return { ok: true, value: out };
  },
};

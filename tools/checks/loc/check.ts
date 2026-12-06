// The LOC checker: picks a parser by extension, judges every function, reports PARSE-ERROR for broken files.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fingerprint, judge, type Parsed } from "./count.ts";
import { parsePython } from "./python.ts";
import { parseTs } from "./ts.ts";
import type { Checker, Finding } from "../src/types.ts";

const TS = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;
export const supported = (f: string) => TS.test(f) || f.endsWith(".py");

const parse = (file: string, text: string): Parsed | { error: string } => file.endsWith(".py") ? parsePython(text) : parseTs(file, text);

export function checkFile(rel: string, text: string): Finding[] {
  const p = parse(rel, text);
  if ("error" in p) return [{ rule: "PARSE-ERROR", file: rel, line: Number.parseInt(p.error) || 1,
    fingerprint: fingerprint("PARSE-ERROR", rel), message: `cannot parse: ${p.error}` }];
  return p.ranges.map((r) => judge(rel, r, p)).filter((x): x is Finding => x !== null);
}

export const locChecker: Checker = {
  id: "loc",
  async run(files, root) {
    const out: Finding[] = [];
    for (const f of files.filter(supported)) out.push(...checkFile(f, readFileSync(path.join(root, f), "utf8")));
    return { ok: true, value: out };
  },
};

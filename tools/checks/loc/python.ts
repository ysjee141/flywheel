// Python: ranges and code lines from py_ranges.py (ast, tokenize) in an isolated interpreter (DS-05 5.2).
import { spawnSync } from "node:child_process";
import path from "node:path";
import type { Parsed } from "./count.ts";

const SCRIPT = path.join(import.meta.dirname, "py_ranges.py");

export function parsePython(text: string): Parsed | { error: string } {
  const r = spawnSync("python3", ["-I", SCRIPT], { input: text, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`python3 failed: ${r.stderr.trim()}`);
  const out = JSON.parse(r.stdout);
  if (out.error) return { error: out.error };
  return { ranges: out.ranges, codeLines: new Set(out.codeLines), lines: text.split("\n") };
}

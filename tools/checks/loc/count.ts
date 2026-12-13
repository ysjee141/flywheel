// One counting rule for every language (Q-08): from the signature's first line to the closing line, counting only
// lines that carry a code token. Language code finds the ranges and the code lines; it never counts.
import { createHash } from "node:crypto";
import type { Finding } from "../src/types.ts";

export type Lang = "ts" | "python";
export interface FnRange { symbol: string; startLine: number; endLine: number }
export interface Parsed { ranges: FnRange[]; codeLines: Set<number>; lines: string[] }

export function countLoc(codeLines: Set<number>, r: { startLine: number; endLine: number }): number {
  let n = 0;
  for (let l = r.startLine; l <= r.endLine; l++) if (codeLines.has(l)) n++;
  return n;
}

export const fingerprint = (rule: string, file: string, symbol = "") =>
  createHash("sha256").update(`${rule}|${file}|${symbol}`).digest("hex").slice(0, 16);

const EXCEPTION = /^\s*(?:\/\/|#|\/\*+|\*)\s*LOC-EXCEPTION:(.*?)(?:\*\/)?\s*$/;

/** §13.3: 25 or less passes; 26-50 needs a LOC-EXCEPTION comment right above with a reason of 10+ characters; 51+ fails. */
export function judge(file: string, fn: FnRange, p: Parsed): Finding | null {
  const n = countLoc(p.codeLines, fn);
  if (n <= 25) return null;
  const mk = (rule: string, message: string): Finding =>
    ({ rule, file, line: fn.startLine, symbol: fn.symbol, measured: n, fingerprint: fingerprint(rule, file, fn.symbol), message });
  if (n >= 51) return mk("LOC-51", `${fn.symbol} has ${n} lines (51 or more is not allowed)`);
  const m = EXCEPTION.exec(p.lines[fn.startLine - 2] ?? "");
  if (!m) return mk("LOC-26", `${fn.symbol} has ${n} lines; 26-50 needs a "LOC-EXCEPTION: <reason>" comment on the line above`);
  if (m[1].trim().length < 10) return mk("LOC-REASON", `${fn.symbol}: the LOC-EXCEPTION reason is shorter than 10 characters`);
  return null;
}

// DOC-INJECT: injected files stay small (plan §10.5, PL-03). shortcut: Memory index = any MEMORY.md; set the real path with DS-15 (Phase 1).
import path from "node:path";
import type { Doc, Raw } from "./check.ts";

export const LIMITS: Record<string, number> = { "AGENTS.md": 200, "MEMORY.md": 100 };

export function injectFindings(docs: Doc[]): Raw[] {
  const out: Raw[] = [];
  for (const d of docs) {
    const limit = LIMITS[path.posix.basename(d.file)];
    if (limit === undefined) continue;
    const n = d.raw.split(/\r\n|\r|\n/).length - (/(\r\n|\r|\n)$/.test(d.raw) || d.raw === "" ? 1 : 0);
    if (n > limit) out.push({ rule: "DOC-INJECT", file: d.file, line: limit + 1, symbol: "lines", measured: n, message: `${n} lines, over the ${limit}-line limit` });
  }
  return out;
}

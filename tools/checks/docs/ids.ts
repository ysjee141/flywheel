// DOC-ID-DUP and DOC-ID-UNDEF over the plan and design docs, Korean and English sets judged apart. A definition is a
// table row whose first cell is just an ID or a range (BH-01~04, H-01~H-09; English docs use an en dash), or a bold ID. Design docs cite plan IDs
// in their own tables, so duplicates count within one file only.
import type { Doc, Raw } from "./check.ts";
import { isEnglish } from "./secref.ts";

const ID = /(?<![A-Za-z0-9-])([A-Z][A-Z0-9]{0,5}(?:-[A-Z]+)*)-([0-9]+)([a-z]?)(?:[~–](?:\1-)?([0-9]+))?(?![A-Za-z0-9])/g;
const ID_ONLY = new RegExp(`^${ID.source}$`);
/** Numbered afresh in every document (open questions, acceptance criteria): defined only in the same file. */
const LOCAL = new Set(["OQ", "AC"]);
/** Standard names that look like IDs. */
const NOT_IDS = new Set(["SHA-256", "UTF-8", "P-256"]);

interface Def { prefix: string; from: number; to: number; suffix: string; file: string; line: number; range: boolean }
const inScope = (f: string) => /^plan-draft(\.en)?\.md$/.test(f) || (f.startsWith("docs/design/") && f.endsWith(".md"));

function defsOf(d: Doc): Def[] {
  const out: Def[] = [];
  d.lines.forEach((l, i) => {
    const first = /^\s*\|\s*([^|]*?)\s*\|/.exec(l);
    // bold IDs are looked for after the first cell, so a bold first cell counts once
    const bold = [...l.slice(first ? first[0].length : 0).matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]);
    for (const c of [...(first ? [first[1].replace(/^\*\*(.*)\*\*$/, "$1")] : []), ...bold]) {
      const m = ID_ONLY.exec(c);
      if (m) out.push({ prefix: m[1], from: +m[2], to: m[4] ? +m[4] : +m[2], suffix: m[3], file: d.file, line: i + 1, range: !!m[4] });
    }
  });
  return out;
}

function dupFindings(d: Doc, defs: Def[]): Raw[] {
  const seen = new Set<string>();
  const out: Raw[] = [];
  for (const x of defs.filter((y) => !y.range)) {
    const id = `${x.prefix}-${String(x.from).padStart(2, "0")}${x.suffix}`;
    const key = `${x.prefix}|${x.from}|${x.suffix}`;
    if (seen.has(key)) out.push({ rule: "DOC-ID-DUP", file: d.file, line: x.line, symbol: id, message: `${id} is defined more than once in this file` });
    seen.add(key);
  }
  return out;
}

/** Defined when a single definition, a range of the same prefix, or the ID without its letter suffix (V-03b -> V-03) covers it. */
const covers = (defs: Def[], prefix: string, n: number, suffix: string) =>
  defs.some((x) => x.prefix === prefix && n >= x.from && n <= x.to && (x.suffix === suffix || x.suffix === ""));

export function idFindings(docs: Doc[]): Raw[] {
  const out: Raw[] = [];
  for (const english of [false, true]) {
    const set = docs.filter((d) => inScope(d.file) && isEnglish(d.file) === english);
    const defs = new Map(set.map((d) => [d.file, defsOf(d)]));
    const shared = [...defs.values()].flat().filter((x) => !LOCAL.has(x.prefix));
    for (const d of set) {
      out.push(...dupFindings(d, defs.get(d.file)!));
      const local = defs.get(d.file)!.filter((x) => LOCAL.has(x.prefix));
      d.lines.forEach((l, i) => {
        for (const m of l.matchAll(ID)) {
          const id = m[0].split(/[~–]/)[0];
          if (NOT_IDS.has(id)) continue;
          const pool = LOCAL.has(m[1]) ? local : shared;
          // a range reference ("BH-01~04") needs both ends defined
          const ends = m[4] ? [+m[2], +m[4]] : [+m[2]];
          if (ends.every((n) => covers(pool, m[1], n, m[3]))) continue;
          out.push({ rule: "DOC-ID-UNDEF", file: d.file, line: i + 1, symbol: id, message: `${m[0]} is not defined${LOCAL.has(m[1]) ? " in this file" : ""}` });
        }
      });
    }
  }
  return out;
}

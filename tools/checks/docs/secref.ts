// DOC-SECREF: "§N.N" matches a plan heading; in design docs, "본문 N절" / "section N" matches the heading of that
// document, or of DS-nn when the reference names it ("DS-10 본문 5.8절"). English files use the English plan.
import path from "node:path";
import type { Doc, Raw } from "./check.ts";

const HEAD = /^#{1,6}\s+(?:부록\s+|Appendix\s+)?([A-Z]|[0-9]+)((?:\.[0-9]+)*)(?=[.\s]|$)/;
const SEC = /§\s?([A-Z]|[0-9]+)((?:\.[0-9]+)*)/g;
const BODY = /(?:(DS-[0-9]+)\s+)?(?:본문\s+([0-9]+(?:\.[0-9]+)*)절|(?<![A-Za-z])[Ss]ection\s+([0-9]+(?:\.[0-9]+)*))/g;

export const isEnglish = (f: string) => f.endsWith(".en.md") || f.startsWith("docs/design/en/");
const isPlan = (f: string) => f === "plan-draft.md" || f === "plan-draft.en.md";
const isDesign = (f: string) => f.startsWith("docs/design/");

export function headings(d: Doc): Set<string> {
  const out = new Set<string>();
  for (const l of d.lines) { const m = HEAD.exec(l); if (m) out.add(m[1] + m[2]); }
  return out;
}

export function secrefFindings(docs: Doc[]): Raw[] {
  const heads = new Map(docs.map((d) => [d.file, headings(d)]));
  const plan = (f: string) => heads.get(isEnglish(f) ? "plan-draft.en.md" : "plan-draft.md") ?? new Set<string>();
  const dsDoc = (from: string, id: string) => docs.find((d) => path.posix.dirname(d.file) === path.posix.dirname(from) && path.posix.basename(d.file).startsWith(`${id}-`));
  const out: Raw[] = [];
  for (const d of docs.filter((x) => isPlan(x.file) || isDesign(x.file))) d.lines.forEach((l, i) => {
    const bad = (ref: string, why: string) => out.push({ rule: "DOC-SECREF", file: d.file, line: i + 1, symbol: ref, message: `${ref}: ${why}` });
    for (const m of l.matchAll(SEC)) if (!plan(d.file).has(m[1] + m[2])) bad(m[0], "no such plan heading");
    if (!isDesign(d.file)) return;
    for (const m of l.matchAll(BODY)) {
      const target = m[1] ? dsDoc(d.file, m[1]) : d;
      if (!target) bad(m[0], `no ${m[1]} document beside this one`);
      else if (!heads.get(target.file)!.has(m[2] ?? m[3])) bad(m[0], `no such heading in ${target.file}`);
    }
  });
  return out;
}

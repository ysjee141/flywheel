// DOC-TERM: one concept, one term (plan §19.1 rule 5). docs/glossary.yaml is the glossary; a Korean word that starts
// with an `avoid` word and has only a particle or punctuation after it is flagged. shortcut: avoid words are single
// eojeol; match phrases when the glossary needs one.
import { existsSync } from "node:fs";
import path from "node:path";
import type { Doc, Raw } from "./check.ts";
import { hash8, PARTICLE, proseLang, sentencesOf, unquoted } from "./sentences.ts";

export interface Term { term: string; meaning: string; avoid: string[] }
export const GLOSSARY = "docs/glossary.yaml";

const isTerm = (t: unknown): t is Term => !!t && typeof t === "object" && Object.keys(t).every((k) => ["term", "meaning", "avoid"].includes(k)) &&
  typeof (t as Term).term === "string" && (t as Term).term.trim() !== "" && typeof (t as Term).meaning === "string" && (t as Term).meaning.trim() !== "" &&
  Array.isArray((t as Term).avoid) &&
  (t as Term).avoid.every((a) => typeof a === "string" && /^\S+$/.test(a));

export async function readGlossary(root: string): Promise<Term[]> {
  // yaml loads here, not at import: fwb verify's clean clone has no node_modules, and the other docs rules need none
  const { InputError, readStrictYaml } = await import("../src/baseline.ts");
  const file = path.join(root, GLOSSARY);
  if (!existsSync(file)) throw new InputError(`${GLOSSARY} is missing`);
  const g = readStrictYaml(file) as { schema?: unknown; terms?: unknown } | null;
  if (!g || g.schema !== 1 || !Array.isArray(g.terms) || !g.terms.every(isTerm) || Object.keys(g).some((k) => k !== "schema" && k !== "terms"))
    throw new InputError(`${GLOSSARY}: needs schema: 1 and terms: [{ term, meaning (both non-empty), avoid: [single words] }]`);
  return g.terms;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function termFindings(docs: Doc[], glossary: Term[]): Raw[] {
  const avoid = glossary.flatMap((t) => t.avoid.map((a) => ({ a, term: t.term, re: new RegExp(`^${esc(a)}${PARTICLE}[).,;:!?]*$`) })));
  const out: Raw[] = [];
  for (const d of docs) {
    if (proseLang(d.file) !== "ko" || !avoid.length) continue;
    for (const s of sentencesOf(d)) for (const w of unquoted(s.text).split(/\s+/).map((x) => x.replace(/^[([{'‘]+/, "")))
      for (const x of avoid.filter((v) => v.re.test(w)))
        out.push({ rule: "DOC-TERM", file: d.file, line: s.line, symbol: `${x.a}@${hash8(s.text)}`, message: `"${x.a}" is not the glossary term; use "${x.term}" (${GLOSSARY})` });
  }
  return out;
}

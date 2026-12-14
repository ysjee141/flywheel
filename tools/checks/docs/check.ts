// The docs checker (DS-05 5.3). Structure rules: DOC-LINK, DOC-SECREF, DOC-ID-DUP, DOC-ID-UNDEF, DOC-INJECT.
// Sentence rules: DOC-SENT, DOC-BANNED, DOC-TERM, DOC-NOUNCHAIN (a warning).
// It always checks its whole scope, whatever files it is given: deleting a link target or a definition breaks
// references in files the change never touched, and the baseline keeps old findings out.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fingerprint } from "../loc/count.ts";
import { fences } from "../mermaid/check.ts";
import type { Checker, Finding } from "../src/types.ts";
import { idFindings } from "./ids.ts";
import { injectFindings } from "./inject.ts";
import { linkFindings } from "./links.ts";
import { nounchainFindings } from "./nounchain.ts";
import { secrefFindings } from "./secref.ts";
import { bannedFindings, sentFindings } from "./sentences.ts";
import { readGlossary, termFindings, type Term } from "./terms.ts";

/** `lines` has fenced code blanked and inline code removed; `text` has only fenced code blanked; `raw` is the file as written. */
export interface Doc { file: string; raw: string; lines: string[]; text: string[] }
export type Raw = Omit<Finding, "fingerprint">;

export function toDoc(file: string, raw: string): Doc {
  const lines = raw.split(/\r\n|\r|\n/);
  for (const f of fences(raw)) for (let i = f.open; i <= f.close && i < lines.length; i++) lines[i] = "";
  return { file, raw, text: lines, lines: lines.map((l) => l.replace(/(`+).*?\1/g, "")) };
}

/** Every finding for the same rule, file and symbol after the first gets "~2", "~3", so one baseline entry cannot hide a copy. */
export function numbered(raws: Raw[]): Finding[] {
  const seen = new Map<string, number>();
  return raws.map((r) => {
    const key = `${r.rule}|${r.file}|${r.symbol}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const symbol = n === 1 ? r.symbol : `${r.symbol}~${n}`;
    return { ...r, symbol, fingerprint: fingerprint(r.rule, r.file, symbol) };
  });
}

export function checkDocs(docs: Doc[], exists: (rel: string) => boolean, glossary: Term[] = []): Finding[] {
  return numbered([...linkFindings(docs, exists), ...secrefFindings(docs), ...idFindings(docs), ...injectFindings(docs),
    ...sentFindings(docs), ...bannedFindings(docs), ...termFindings(docs, glossary), ...nounchainFindings(docs, glossary)]);
}

export const docsChecker: Checker = {
  id: "docs",
  rules: ["DOC-LINK", "DOC-SECREF", "DOC-ID-DUP", "DOC-ID-UNDEF", "DOC-INJECT", "DOC-SENT", "DOC-BANNED", "DOC-TERM", "DOC-NOUNCHAIN"],
  supports: (f) => f.endsWith(".md"),
  async run(_files, root) {
    const out = execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
    // a file deleted from the working tree but still in the index is skipped, as the CLI does
    const files = out.split("\0").filter((f) => f.endsWith(".md") && existsSync(path.join(root, f)));
    const glossary = await readGlossary(root);
    const docs = files.map((f) => toDoc(f, readFileSync(path.join(root, f), "utf8")));
    return { ok: true, value: checkDocs(docs, (rel) => existsSync(path.join(root, rel)), glossary) };
  },
};

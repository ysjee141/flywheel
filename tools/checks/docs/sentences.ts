// DOC-SENT and DOC-BANNED over the prose people read (plan §19.1 rules 2 and 7, §19.4 rule 1). Korean and English
// docs both get them; the glossary and noun-chain rules are Korean only (W0-13c, leader decision 2026-12-14).
import { createHash } from "node:crypto";
import type { Doc, Raw } from "./check.ts";

export type Lang = "ko" | "en";
/** One sentence: its first line, its eojeol (or English words) with inline code as one "CODE", and whether it is a directive. */
export interface Sentence { line: number; words: string[]; text: string; directive: boolean }

/** Which prose a file is: drafts, templates, result tables and the leader's own request are left out. */
export function proseLang(f: string): Lang | undefined {
  if (f === "plan-draft.en.md" || f.startsWith("docs/design/en/") || f === "CONTRIBUTING.md" || f === "SECURITY.md") return "en";
  if (f === "plan-draft.md" || (f.startsWith("docs/") && f.endsWith(".md")) || /^work\/[^/]+\/(analysis|design|retro)\.md$/.test(f)) return "ko";
  return undefined;
}

export const hash8 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 8);
/** Case particles and common endings that may follow a word (Korean). */
export const PARTICLE = "(?:은|는|이|가|을|를|의|에|에서|에게|으로|로|와|과|도|만|까지|부터|이다|이며|이고|이나)?";
/** Text in double quotes is a mention, not a use: "적절히" in a rule that bans it. */
export const unquoted = (s: string) => s.replace(/"[^"]*"|“[^”]*”/g, " ");

const SKIP = /^\s*(?:\||#{1,6}(?:\s|$)|>)/;
const ITEM = /^\s*([-*+]|\d+[.)])\s+/;
const clean = (s: string) => s.replace(/(`+).*?\1/g, "CODE").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g, "").replace(/\*\*/g, "");

/** Inline code blanked to spaces of the same length, so markers inside it are not seen but positions still match. */
const masked = (l: string) => l.replace(/(`+).*?\1/g, (m) => " ".repeat(m.length));

/** HTML comments, on one line or over several, are left out; "<!--" inside inline code is code, not a comment. */
function uncomment(lines: string[]): string[] {
  let open = false;
  return lines.map((l) => {
    let out = "";
    for (;;) {
      if (open) { const e = masked(l).indexOf("-->"); if (e < 0) return out; open = false; l = l.slice(e + 3); }
      const s = masked(l).indexOf("<!--");
      if (s < 0) return out + l;
      out += l.slice(0, s); l = l.slice(s + 4); open = true;
    }
  });
}

/** Paragraphs are runs of lines split by blank lines, list items, tables, headings and quotes. */
function blocks(d: Doc): { numbered: boolean; parts: { line: number; text: string }[] }[] {
  const out: ReturnType<typeof blocks> = [];
  let cur: (typeof out)[number] | undefined;
  uncomment(d.text).forEach((l, i) => {
    if (!l.trim() || SKIP.test(l)) { cur = undefined; return; }
    const m = ITEM.exec(l);
    if (m || !cur) out.push(cur = { numbered: !!m && /\d/.test(m[1]), parts: [] });
    cur.parts.push({ line: i + 1, text: clean(m ? l.slice(m[0].length) : l) });
  });
  return out;
}

const memo = new WeakMap<Doc, Sentence[]>();
/** A sentence ends at a word ending in ".", "?" or "!" (DS-05 5.3); a sentence may run over several lines. */
export function sentencesOf(d: Doc): Sentence[] {
  if (memo.has(d)) return memo.get(d)!;
  const out: Sentence[] = [];
  for (const b of blocks(d)) {
    let words: string[] = [], line = 0;
    const end = () => { if (words.length) out.push({ line, words, text: words.join(" "), directive: b.numbered }); words = []; };
    for (const p of b.parts) for (const w of p.text.split(/\s+/).filter(Boolean)) {
      if (!words.length) line = p.line;
      words.push(w);
      if (/[.?!]$/.test(w)) end();
    }
    end();
  }
  memo.set(d, out);
  return out;
}

/** Numbered-list sentences are directives (20), the rest statements (25): their endings cannot tell them apart (OQ-03). */
export function sentFindings(docs: Doc[]): Raw[] {
  const out: Raw[] = [];
  for (const d of docs) {
    const lang = proseLang(d.file);
    if (!lang) continue;
    for (const s of sentencesOf(d)) {
      const limit = s.directive ? 20 : 25, n = s.words.length;
      if (n > limit) out.push({ rule: "DOC-SENT", file: d.file, line: s.line, symbol: hash8(s.text), measured: n,
        message: `${n} ${lang === "en" ? "words" : "eojeol"}, over the ${limit} allowed in a ${s.directive ? "directive" : "statement"}` });
    }
  }
  return out;
}

const BANNED_KO = new RegExp(`^(?:적절히|가능하면|등[)\\]]*${PARTICLE}[).,;:!?]*$)`);
const BANNED_EN = /\b(?:appropriately|if possible)\b|\betc\./gi;

function bannedIn(s: Sentence, lang: Lang): string[] {
  const text = unquoted(s.text);
  if (lang === "en") return [...text.matchAll(BANNED_EN)].map((m) => m[0].toLowerCase());
  return text.split(/\s+/).map((w) => w.replace(/^[([{'‘]+/, "")).filter((w) => BANNED_KO.test(w)).map((w) => /^등/.test(w) ? "등" : w.slice(0, w.startsWith("적") ? 3 : 4));
}

export function bannedFindings(docs: Doc[]): Raw[] {
  const out: Raw[] = [];
  for (const d of docs) {
    const lang = proseLang(d.file);
    if (!lang) continue;
    for (const s of sentencesOf(d)) for (const w of bannedIn(s, lang))
      out.push({ rule: "DOC-BANNED", file: d.file, line: s.line, symbol: `${w}@${hash8(s.text)}`, message: `vague word "${w}": say exactly what is meant (docs/ste-ko.md)` });
  }
  return out;
}

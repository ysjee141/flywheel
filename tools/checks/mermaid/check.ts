// The Mermaid checker (DS-05 5.4): every ```mermaid block in a .md file must pass mermaid's parse. No rendering.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fingerprint } from "../loc/count.ts";
import type { Checker, Finding } from "../src/types.ts";

export interface Block { line: number; text: string }
type Parse = (text: string) => Promise<unknown>;

const OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** A fenced code block (CommonMark). `line` is the first content line (1-based); `open`/`close` are the 0-based fence
 * line indexes, `close` = line count when the fence never closes. */
export interface Fence { line: number; info: string; text: string; open: number; close: number }

export function fences(text: string): Fence[] {
  const out: Fence[] = [];
  let cur: { indent: number; fence: string; info: string; open: number; body: string[] } | null = null;
  const lines = text.split(/\r\n|\r|\n/);   // CommonMark line endings: LF, CRLF, or a lone CR
  for (let i = 0; i < lines.length; i++) {
    if (!cur) {
      const m = OPEN.exec(lines[i]);
      // a backtick fence's info string cannot hold a backtick (CommonMark 4.5)
      if (m && !(m[2][0] === "`" && m[3].includes("`"))) cur = { indent: m[1].length, fence: m[2], info: m[3].trim(), open: i, body: [] };
      continue;
    }
    const c = CLOSE.exec(lines[i]);
    if (c && c[1][0] === cur.fence[0] && c[1].length >= cur.fence.length) {
      out.push({ line: cur.open + 2, info: cur.info, text: cur.body.join("\n"), open: cur.open, close: i });
      cur = null;
    } else cur.body.push(lines[i].replace(new RegExp(`^ {0,${cur.indent}}`), ""));
  }
  // an unclosed fence runs to the end of the document
  if (cur) out.push({ line: cur.open + 2, info: cur.info, text: cur.body.join("\n"), open: cur.open, close: lines.length });
  return out;
}

/** Fenced blocks whose info string's first word is "mermaid". */
export function mermaidBlocks(text: string): Block[] {
  return fences(text).filter((f) => f.info.split(/\s+/)[0] === "mermaid").map((f) => ({ line: f.line, text: f.text }));
}

/** mermaid needs a DOM even to parse (DOMPurify hooks); jsdom supplies the globals DS-05 5.4 names. */
export async function loadMermaid(): Promise<Parse> {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM("");
  const g = globalThis as Record<string, unknown>;
  g.window = window;
  for (const k of ["document", "Element", "HTMLElement", "Node", "DOMParser"]) g[k] = (window as unknown as Record<string, unknown>)[k];
  const { default: mermaid } = await import("mermaid");
  return (text) => mermaid.parse(text);
}

async function checkFile(parse: Parse, rel: string, text: string): Promise<Finding[]> {
  const out: Finding[] = [];
  const seen = new Map<string, number>();
  for (const b of mermaidBlocks(text)) {
    try { await parse(b.text); } catch (e) {
      // the block's own hash, so moving it keeps its fingerprint
      const hash = `mermaid@${createHash("sha256").update(b.text).digest("hex").slice(0, 8)}`;
      // identical broken blocks in one file get "~2", "~3" so one baseline entry cannot hide a copy
      const n = (seen.get(hash) ?? 0) + 1;
      seen.set(hash, n);
      const symbol = n === 1 ? hash : `${hash}~${n}`;
      const why = String((e as Error)?.message ?? e).split("\n")[0];
      out.push({ rule: "MERMAID-PARSE", file: rel, line: b.line, symbol, fingerprint: fingerprint("MERMAID-PARSE", rel, symbol), message: `mermaid parse failed: ${why}` });
    }
  }
  return out;
}

export function makeMermaidChecker(load: () => Promise<Parse> = loadMermaid): Checker {
  return {
    id: "mermaid",
    rules: ["MERMAID-PARSE"],
    supports: (f) => f.endsWith(".md"),
    async run(files, root) {
      let parse: Parse;
      // loaded even with no blocks, so a broken install never passes quietly (DS-05 8)
      try { parse = await load(); } catch (e) { return { ok: false, code: 70, message: `cannot load mermaid: ${(e as Error).message}` }; }
      const out: Finding[] = [];
      for (const f of files.filter((x) => x.endsWith(".md"))) out.push(...await checkFile(parse, f, readFileSync(path.join(root, f), "utf8")));
      return { ok: true, value: out };
    },
  };
}

export const mermaidChecker = makeMermaidChecker();

// DOC-LINK: a relative inline link's target exists inside the repository. Links are never opened (DS-05 9).
import path from "node:path";
import type { Doc, Raw } from "./check.ts";

const P = "!-\\/:-@\\[-`{-~";   // ASCII punctuation: the only characters a backslash escapes (CommonMark 2.4)
const PUNCT = new RegExp(`[${P}]`);
// optional title, then the closing ")"; inside it a backslash before punctuation is an escape, any other backslash is literal
const esc = (close: string) => `(?:[^${close}\\\\]|\\\\[${P}]|\\\\(?![${P}]))*`;
const TITLE = new RegExp(`^(?:\\s+(?:"${esc('"')}"|'${esc("'")}'|\\(${esc("()")}\\)))?\\s*\\)`);

/** Inline link destinations on one line, read by CommonMark 6.3: <…> may hold spaces, a bare one may hold balanced parentheses. */
export function inlineLinks(line: string): string[] {
  const out: string[] = [];
  for (let at = line.indexOf("]("); at >= 0; at = line.indexOf("](", at + 2)) {
    let i = at + 2;
    while (line[i] === " " || line[i] === "\t") i++;
    let dest = "";
    if (line[i] === "<") {
      // up to the first unescaped ">"; an unescaped "<" or the line's end means it is not a link
      for (i++; i < line.length && line[i] !== ">" && line[i] !== "<"; i++) dest += line[i] === "\\" && PUNCT.test(line[i + 1] ?? "") ? line[++i] : line[i];
      if (line[i] !== ">") continue;
      i++;
    } else {
      for (let depth = 0; i < line.length && !/\s/.test(line[i]); i++) {
        if (line[i] === "\\" && PUNCT.test(line[i + 1] ?? "")) { dest += line[++i]; continue; }
        if (line[i] === "(") depth++;
        else if (line[i] === ")" && depth-- === 0) break;
        dest += line[i];
      }
    }
    if (dest && TITLE.test(line.slice(i))) out.push(dest);
  }
  return out;
}

/** The repository-relative path a link points at, or null when it is not a local file link. */
export function linkTarget(from: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) return null;
  let p = href.split("#")[0].split("?")[0];
  try { p = decodeURIComponent(p); } catch { /* a stray % stays as written */ }
  return p.startsWith("/") ? path.posix.normalize(p.slice(1) || ".") : path.posix.normalize(path.posix.join(path.posix.dirname(from), p));
}

export function linkFindings(docs: Doc[], exists: (rel: string) => boolean): Raw[] {
  const out: Raw[] = [];
  for (const d of docs) d.lines.forEach((l, i) => {
    for (const href of inlineLinks(l)) {
      const rel = linkTarget(d.file, href);
      if (rel === null) continue;
      const outside = rel === ".." || rel.startsWith("../") || path.posix.isAbsolute(rel);
      if (outside || !exists(rel)) out.push({ rule: "DOC-LINK", file: d.file, line: i + 1, symbol: href, message: outside ? `link ${href} leaves the repository` : `link target ${rel} does not exist` });
    }
  });
  return out;
}

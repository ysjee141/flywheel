// DOC-LINK: a relative inline link's target exists inside the repository. Links are never opened (DS-05 9).
import path from "node:path";
import type { Doc, Raw } from "./check.ts";

// a title may be "…", '…' or (…) (CommonMark 6.3)
const LINK = /\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;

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
    for (const m of l.matchAll(LINK)) {
      const rel = linkTarget(d.file, m[1]);
      if (rel === null) continue;
      const outside = rel === ".." || rel.startsWith("../") || path.posix.isAbsolute(rel);
      if (outside || !exists(rel)) out.push({ rule: "DOC-LINK", file: d.file, line: i + 1, symbol: m[1], message: outside ? `link ${m[1]} leaves the repository` : `link target ${rel} does not exist` });
    }
  });
  return out;
}

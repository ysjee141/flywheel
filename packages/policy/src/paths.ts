// Path rules shared by the hook policy (DS-03 5.5.1) and fwb (DS-02 5.4).
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

export type Result<T> = { ok: true; value: T } | { ok: false; rule: string; reason: string };
export type PathVerdict = { allow: true } | { allow: false; rule: string; reason: string };
export interface PathPolicy { writeAllow: string[] }       // glob patterns, absolute
export interface PathContext { root: string; tmp?: string }

const caseInsensitive = process.platform === "darwin" || process.platform === "win32";

export function normalizePath(input: string, cwd: string): Result<string> {
  if (input.includes("\0")) return { ok: false, rule: "PATH-NUL", reason: "path contains NUL" };
  let abs = path.resolve(cwd, input);
  // resolve symlinks on the nearest existing ancestor (P-06)
  let head = abs, tail = "";
  while (!existsSync(head)) {
    const parent = path.dirname(head);
    if (parent === head) break;
    tail = tail ? path.join(path.basename(head), tail) : path.basename(head);
    head = parent;
  }
  abs = tail ? path.join(realpathSync(head), tail) : realpathSync(head);
  return { ok: true, value: abs };
}

function globToRegExp(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") { i++; re += "(?:.*/)?"; } else re += ".*";
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, caseInsensitive ? "i" : "");
}

export function matchGlob(absPath: string, pattern: string, _ctx?: PathContext): boolean {
  return globToRegExp(pattern).test(absPath);
}

export function judgeWrite(absPath: string, policy: PathPolicy, ctx: PathContext): PathVerdict {
  const inside = (dir: string) => absPath === dir || absPath.startsWith(dir + path.sep);
  if (!inside(ctx.root) && !(ctx.tmp && inside(ctx.tmp)))
    return { allow: false, rule: "PATH-OUTSIDE", reason: `${absPath} is outside ${ctx.root}` };
  if (policy.writeAllow.some((p) => matchGlob(absPath, p, ctx))) return { allow: true };
  return { allow: false, rule: "PATH-NOT-ALLOWED", reason: `${path.relative(ctx.root, absPath)} is not in the allowed paths` };
}

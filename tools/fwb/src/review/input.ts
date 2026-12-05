// Review input folders (BH-13, DS-02 5.7, DS-13 5.1). One folder per reviewer, so neither sees the other's verdict.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizePath } from "../../../../packages/policy/src/paths.ts";
import { FwbError } from "../repo.ts";
import type { Ctx } from "../stages.ts";
import { loadTask } from "../task.ts";

export type Vendor = "claude" | "codex";
export const INSTRUCTION = /(^|\/)(AGENTS|CLAUDE|SKILL)\.md$/;
const MAX_CONTEXT = 400 * 1024;

export interface ReviewInput { dir: string; files: string[]; sha256: string }

const blob = (c: Ctx, ref: string, p: string) =>
  c.repo.gitIsolated(["cat-file", "blob", `${ref}:${p}`], { encoding: "buffer" }) as unknown as Buffer;
const diff = (c: Ctx, from: string, to: string) =>
  c.repo.gitIsolated(["diff", "--no-textconv", "--no-ext-diff", "--no-renames", from, to, "--", ".", ":!work"]);

function put(dir: string, rel: string, data: string | Buffer) {
  const f = path.join(dir, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, data);
}

/** --context checks (§11.6 rule 9): inside the repository, committed at HEAD (so no untracked or ignored file such as
 *  .env reaches a reviewer), not an instruction file, not work/ or .git/, under 400 KB. The content is read from HEAD. */
export function checkContext(c: Ctx, p: string): string {
  const root = c.repo.root;
  const n = normalizePath(p, root);
  if (!n.ok) throw new FwbError("FWB-CONTEXT", `--context ${p}: ${n.reason}`, 2);
  const rel = path.relative(root, n.value);
  if (rel.startsWith("..") || path.isAbsolute(rel) || rel === "") throw new FwbError("FWB-CONTEXT", `--context ${p} is outside the repository`, 2);
  if (INSTRUCTION.test(rel)) throw new FwbError("FWB-CONTEXT", `--context ${p} is an instruction file`, 2);
  if (rel === "work" || rel.startsWith("work/")) throw new FwbError("FWB-CONTEXT", `--context ${p} is a task record`, 2);
  if (rel === ".git" || rel.startsWith(".git/")) throw new FwbError("FWB-CONTEXT", `--context ${p} is inside .git`, 2);
  const st = existsSync(n.value) ? lstatSync(n.value) : null;
  if (!st?.isFile()) throw new FwbError("FWB-CONTEXT", `--context ${p} is not a regular file`, 2);
  let size: number;
  try { size = Number(c.repo.gitIsolated(["cat-file", "-s", `HEAD:${rel}`], { stdio: ["ignore", "pipe", "ignore"] }).trim()); }
  catch { throw new FwbError("FWB-CONTEXT", `--context ${p} is not committed at HEAD`, 2); }
  if (size >= MAX_CONTEXT) throw new FwbError("FWB-CONTEXT", `--context ${p} is ${size} bytes (limit 400 KB)`, 2);
  return rel;
}

export function buildReviewInput(c: Ctx, vendor: Vendor, o: { round: number; context: string[] }): ReviewInput {
  const root = c.repo.root, base = c.chain[0].commit, head = c.repo.rev("HEAD");
  const context = o.context.map((p) => checkContext(c, p));
  const dir = mkdtempSync(path.join(os.tmpdir(), `fwb-review-${vendor}-`));   // 0700
  put(dir, "patch.diff", diff(c, base, head));
  const { task } = loadTask(c.dir);
  put(dir, "acceptance.json", JSON.stringify({ goal: task.goal, acceptance: task.acceptance, non_goals: task.non_goals ?? [] }, null, 1) + "\n");
  for (const f of ["design.md", "verify.json"]) if (existsSync(path.join(c.dir, f))) copyFileSync(path.join(c.dir, f), path.join(dir, f));
  for (const ch of c.repo.changes(base, head)) {
    if (ch.status === "D" || ch.path.startsWith("work/") || INSTRUCTION.test(ch.path)) continue;
    put(dir, path.join("files", ch.path), blob(c, head, ch.path));
  }
  for (const rel of context) put(dir, path.join("context", rel), blob(c, head, rel));
  // earlier rounds: this vendor's own verdicts only, and what changed since its last review
  let prevHead: string | undefined;
  for (let k = 1; k < o.round; k++) {
    const f = path.join(c.dir, `review-round${k}-${vendor}.json`);
    if (!existsSync(f)) continue;
    mkdirSync(path.join(dir, "prev"), { recursive: true });
    copyFileSync(f, path.join(dir, "prev", path.basename(f)));
    const h = JSON.parse(readFileSync(f, "utf8")).head_sha;
    if (typeof h === "string" && /^[0-9a-f]{40}$/.test(h)) prevHead = h;
  }
  if (prevHead && prevHead !== head) put(dir, "fix.diff", diff(c, prevHead, head));
  const files = list(dir);
  const sha = createHash("sha256");
  for (const f of files) sha.update(`${f}\0${createHash("sha256").update(readFileSync(path.join(dir, f))).digest("hex")}\n`);
  return { dir, files, sha256: sha.digest("hex") };
}

function list(dir: string, rel = ""): string[] {
  return readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? list(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]).sort();
}

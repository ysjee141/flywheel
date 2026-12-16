// Leader confirmations: design and merge (DS-02 5.8, 6.2). Not a security boundary (§11.6 limits 1-3).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkClean, fileHash, readVerify, record, type Ctx } from "./stages.ts";
import { checkFrozenRecord, isJudged } from "./experiment.ts";
import { FwbError, sha256 } from "./repo.ts";
import { loadTask } from "./task.ts";
import { prBody, type ChangedFile, type Verdict } from "./prbody.ts";
import { runVerify } from "./verify.ts";

const FWB_REPO = path.resolve(import.meta.dirname, "../../..");
const SOURCE_DIRS = ["tools/fwb", "packages/policy"];

/** Refuses AI sessions, non-terminals and fw-agent (FWB-CONFIRM-ENV). */
export function checkEnv() {
  const why = !process.stdin.isTTY ? "stdin is not a terminal"
    : process.env.CLAUDECODE || process.env.CLAUDE_CODE_SESSION_ID ? "running inside a Claude Code session"
    : os.userInfo().username === "fw-agent" ? "running as fw-agent" : "";
  if (why) throw new FwbError("FWB-CONFIRM-ENV", `${why}. Run fwb confirm in the leader's own terminal`);
}

const gitBlob = (buf: Buffer) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");

/** The running fwb must be byte-identical to main's (BH-06). Returns a hash of the checked blob list. */
export function checkSource(c: Ctx): string {
  const lines = c.repo.git(["ls-tree", "-r", "main", "--", ...SOURCE_DIRS]).split("\n").filter(Boolean);
  if (!lines.some((l) => l.endsWith("\ttools/fwb/src/cli.ts")))
    throw new FwbError("FWB-CONFIRM-SOURCE", "main has no fwb. Merge fwb to main first");
  const bad = lines.map((l) => { const [meta, p] = l.split("\t"); return { p, blob: meta.split(" ")[2] }; })
    .filter(({ p, blob }) => { const f = path.join(FWB_REPO, p); return !existsSync(f) || gitBlob(readFileSync(f)) !== blob; });
  if (bad.length) throw new FwbError("FWB-CONFIRM-SOURCE",
    `this fwb differs from main (${bad.slice(0, 3).map((b) => b.p).join(", ")}). Run fwb from a main checkout, e.g. git worktree add ../flywheel-main main`);
  return sha256(lines.join("\n"));
}

function ask(prompt: string): string {
  process.stdout.write(prompt);
  // Not fd 0: touching process.stdin makes it non-blocking (readSync -> EAGAIN). A fresh /dev/tty open blocks.
  const fd = openSync("/dev/tty", "r"), buf = Buffer.alloc(1);
  let s = "";
  try { while (readSync(fd, buf, 0, 1, null) === 1 && buf[0] !== 10) s += String.fromCharCode(buf[0]); }
  finally { closeSync(fd); }
  return s.trim();
}

export function confirmDesign(c: Ctx) {
  checkEnv();
  if (c.stage !== "design") throw new FwbError("FWB-STAGE", `task is in ${c.stage}, not design`, 4);
  if (!existsSync(path.join(c.dir, "design.md"))) throw new FwbError("FWB-ARTIFACT", "design.md is missing");
  const { task } = loadTask(c.dir);
  console.log(`${task.title}\nrisk ${task.risk}, design.md ${fileHash(c.dir, "design.md").slice(0, 12)}, task.yaml ${fileHash(c.dir, "task.yaml").slice(0, 12)}`);
  if (ask("Confirm this design? Type yes: ") !== "yes") throw new FwbError("FWB-CONFIRM-INPUT", "not confirmed");
  const rec = { design_sha256: fileHash(c.dir, "design.md"), task_sha256: fileHash(c.dir, "task.yaml"),
    confirmed_by: os.userInfo().username, at: Date.now(), tty: true };
  writeFileSync(path.join(c.dir, "confirm-design.json"), JSON.stringify(rec, null, 2) + "\n");
  record(c, { actor: "leader", stage: "design", action: "confirm-design", files: { "confirm-design.json": fileHash(c.dir, "confirm-design.json") }, content_hash: null });
}

/** The leader's verdict on an experiment; without it there is no retro (BH-11). */
export function confirmVerdict(c: Ctx, pass: boolean, fail: boolean) {
  checkEnv();
  if (pass === fail) throw new FwbError("FWB-SPEC", "give exactly one of --pass and --fail", 2);
  const fwbBlob = checkSource(c);
  if (c.stage !== "verdict" || isJudged(c.chain)) throw new FwbError("FWB-STAGE", `task is in ${c.stage}${isJudged(c.chain) ? " and already has a verdict" : ", not verdict"}`, 4);
  checkFrozenRecord(c);
  const verdict = pass ? "pass" : "fail";
  console.log(`${loadTask(c.dir).task.title}\n\n${readFileSync(path.join(c.dir, "hypothesis.md"), "utf8")}\n${readFileSync(path.join(c.dir, "result.md"), "utf8")}`);
  if (ask(`Record the verdict "${verdict}"? Type yes: `) !== "yes") throw new FwbError("FWB-CONFIRM-INPUT", "no verdict recorded");
  const rec = { verdict, hypothesis_sha256: fileHash(c.dir, "hypothesis.md"), result_sha256: fileHash(c.dir, "result.md"),
    confirmed_by: os.userInfo().username, at: Date.now(), tty: true, fwb_blob: fwbBlob };
  writeFileSync(path.join(c.dir, "confirm-verdict.json"), JSON.stringify(rec, null, 2) + "\n");
  record(c, { actor: "leader", stage: "verdict", action: "confirm-verdict", files: { "confirm-verdict.json": fileHash(c.dir, "confirm-verdict.json") }, content_hash: null });
  console.log(`verdict ${verdict} recorded. Next: fwb retro ${c.id}`);
}

const gh = (args: string[], cwd: string, input?: string) => execFileSync("gh", args, { cwd, encoding: "utf8", input }).trim();

// Manual merge checklist (DS-06 5.5, docs/runbooks/manual-merge.md). Keep the two in step.
const CHECKLIST = `Before you type the hash, check:
  1. The task's verify commands really test the acceptance criteria
  2. You read the review verdicts; R2 has a verdict from a second vendor
  3. Re-verification passed in this terminal (above)
  4. After the PR opens: PR head = re-verified commit, checks passed (--finalize checks this)
  5. After merge: main content = re-verified content (--finalize checks this)
  6. Workflow, ruleset, policies/ or AGENTS.md changes are R2 with a confirmed design
`;

/** Re-verifies, takes the typed hash prefix, records, pushes and opens the PR. */
export function confirmMerge(c: Ctx) {
  checkEnv();
  const fwbBlob = checkSource(c);
  if (c.stage !== "merge") throw new FwbError("FWB-STAGE", `task is in ${c.stage}, not merge`, 4);
  checkClean(c);
  const { task } = loadTask(c.dir);
  const head = c.repo.rev("HEAD"), content = c.repo.contentHash(head);
  if (readVerify(c).content_hash !== content) throw new FwbError("FWB-STALE", "content changed after verification. Run fwb back --to build");
  console.log("re-verifying (verify.json is not trusted)...");
  const re = runVerify(c.repo, task, head);
  if (!re.ok) throw new FwbError("FWB-REVERIFY", "re-verification failed. verify.json does not match reality; do not merge");
  const base = c.chain[0].commit;
  const files = c.repo.changes(base, head).filter((f) => !f.path.startsWith("work/"));
  const verdicts: Verdict[] | null = existsSync(path.join(c.dir, "review.json"))
    ? JSON.parse(readFileSync(path.join(c.dir, "review.json"), "utf8")) : null;
  const review = verdicts ? verdicts.map((v) => `${v.reviewer?.vendor}: ${v.verdict}, ${v.findings?.length ?? 0} findings`).join("; ") : "none (R0)";
  console.log(`\n${task.title}\nrisk ${task.risk}, ${files.length} files changed, content ${content.slice(0, 12)}\nreview: ${review}\n`);
  console.log(CHECKLIST);
  const typed = ask("Type the first 12 characters of the content hash to merge: ");
  if (typed !== content.slice(0, 12)) throw new FwbError("FWB-CONFIRM-INPUT", "hash prefix does not match; nothing was merged");

  const branch = c.repo.git(["symbolic-ref", "--short", "HEAD"]).trim();
  if (branch === "main") throw new FwbError("FWB-STAGE", "run confirm merge on the task branch, not main", 4);
  c.repo.git(["push", "--quiet", "-u", "origin", `HEAD:refs/heads/${branch}`]);
  // body on stdin: a Korean body can pass Linux's 128 KiB per-argument limit
  const prUrl = gh(["pr", "create", "--base", "main", "--head", branch, "--title", task.title, "--body-file", "-"], c.repo.root,
    prBody({ id: c.id, task, content, base, head, files: withLines(c, base, head, files), verify: re, verdicts, chain: c.chain }));
  const rec = { content_hash: content, reverify_sha256: sha256(JSON.stringify(re)), typed_prefix: typed,
    confirmed_by: os.userInfo().username, at: Date.now(), fwb_blob: fwbBlob, commit: head, pr: prUrl };
  writeFileSync(path.join(c.dir, "confirm-merge.json"), JSON.stringify(rec, null, 2) + "\n");
  record(c, { actor: "leader", stage: "merge", action: "confirm-merge", files: { "confirm-merge.json": fileHash(c.dir, "confirm-merge.json") }, content_hash: content });
  c.repo.git(["add", "--", `work/${c.id}`]);
  c.repo.git(["commit", "--quiet", "-m", `fwb: confirm merge ${c.id}`, "--", `work/${c.id}`]);
  c.repo.git(["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`]);
  console.log(`PR: ${prUrl}\nWhen CI passes: fwb confirm merge --finalize ${c.id}`);
}

/** Adds numstat line counts to changes(); binary files show "-". */
function withLines(c: Ctx, base: string, head: string, files: { path: string; status: string }[]): ChangedFile[] {
  const n = new Map<string, [string, string]>();
  for (const rec of c.repo.git(["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, head]).split("\0")) {
    const [added, deleted, ...p] = rec.split("\t"); // a path may itself contain tabs
    if (p.length) n.set(p.join("\t"), [added, deleted]);
  }
  return files.map((f) => ({ path: f.path, status: f.status, added: n.get(f.path)?.[0] ?? "?", deleted: n.get(f.path)?.[1] ?? "?" }));
}

/** Checks PR head and CI, squash-merges, then compares main's content with the confirmed content. */
export function finalizeMerge(c: Ctx) {
  checkEnv();
  checkSource(c);
  const f = path.join(c.dir, "confirm-merge.json");
  if (!existsSync(f)) throw new FwbError("FWB-ARTIFACT", "confirm-merge.json is missing. Run fwb confirm merge first");
  const rec = JSON.parse(readFileSync(f, "utf8"));
  const pr = JSON.parse(gh(["pr", "view", rec.pr, "--json", "headRefOid,state"], c.repo.root));
  if (pr.state !== "OPEN") throw new FwbError("FWB-STAGE", `PR is ${pr.state}`, 4);
  c.repo.git(["fetch", "--quiet", "origin", "main", pr.headRefOid]);
  if (c.repo.contentHash(pr.headRefOid) !== rec.content_hash)
    throw new FwbError("FWB-STALE", "PR head content differs from the re-verified content. Verify again");
  try { c.repo.git(["merge-base", "--is-ancestor", "origin/main", pr.headRefOid]); }
  catch { throw new FwbError("FWB-STALE-BASE", "main moved since verification. Rebase, then verify and confirm again"); }
  const run = checksRun(c, pr.headRefOid);
  gh(["pr", "merge", rec.pr, "--squash", "--match-head-commit", pr.headRefOid], c.repo.root);
  c.repo.git(["fetch", "--quiet", "origin", "main"]);
  const main = c.repo.rev("origin/main");
  if (c.repo.contentHash(main) !== rec.content_hash)
    throw new FwbError("FWB-TREE", `main ${main} does not match the re-verified content. Stop all work and investigate`);
  console.log(`merged ${main} (checks: ${run.html_url}); main content matches ${rec.content_hash.slice(0, 12)}`);
}

const CHECKS_WORKFLOW = ".github/workflows/checks.yml";
interface WorkflowRun { id: number; path: string; head_sha: string; head_repository?: { full_name?: string };
  status: string; conclusion: string | null; html_url: string }

/** The latest checks.yml run for sha in this repository must have succeeded. A status or another workflow
 *  that is merely named "checks" does not count (DS-06 test 추가-2). */
function checksRun(c: Ctx, sha: string): WorkflowRun {
  const repo = gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], c.repo.root);
  const runs: WorkflowRun[] = JSON.parse(gh(["api",
    `repos/${repo}/actions/runs?head_sha=${sha}&event=pull_request&per_page=100`], c.repo.root)).workflow_runs ?? [];
  const run = runs.filter((r) => r.path === CHECKS_WORKFLOW && r.head_sha === sha && r.head_repository?.full_name === repo)
    .sort((a, b) => b.id - a.id)[0];
  if (!run) throw new FwbError("FWB-CHECKS", `no ${CHECKS_WORKFLOW} run for ${sha.slice(0, 12)} yet. Wait for CI, then run --finalize again`);
  if (run.status !== "completed" || run.conclusion !== "success")
    throw new FwbError("FWB-CHECKS", `${CHECKS_WORKFLOW} is ${run.status}/${run.conclusion ?? "-"}: ${run.html_url}`);
  return run;
}

// Stage transitions and their checks (DS-02 4, 5.4, 5.11).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { judgeWrite, matchGlob, normalizePath } from "../../../packages/policy/src/paths.ts";
import { appendChain, readChain, verifyChain, verifyEntries, type ChainEntry, type ChainInput, type Stage } from "./chain.ts";
import { advanceExperiment, experimentRecordProblem, isExperiment } from "./experiment.ts";
import { writeLedger } from "./feedback.ts";
import { applyRetro } from "./retro.ts";
import { FwbError, RepoView, sha256 } from "./repo.ts";
import { allowedPatterns, checkTask, draftTask, ID_RE, loadTask, newId, workDir, type Task } from "./task.ts";
import { runVerify, type VerifyReport } from "./verify.ts";

const RISK_ORDER = ["R0", "R1", "R2"];
const MAX_ROUNDS = 3;
// Harness, instruction and schema files: changing them needs R2 (BH-04). packages/policy is fwb's path judge.
// tools/checks: the checkers, their baseline and waivers decide what merges (DS-05 9.1)
const HARNESS = ["**/AGENTS.md", "**/CLAUDE.md", "tools/fwb/**", "tools/checks/**", "packages/policy/**", "policies/**", "**/*.schema.json", ".github/**"];
const SECTIONS: Record<string, string[]> = {
  "analysis.md": ["소개", "기존 방식", "모르는 것", "참고"],
  "design.md": ["제안 방식", "구조", "시험 계획", "작업", "되돌리기", "하지 말 것"],
  "hypothesis.md": ["가설", "통과 조건", "방법"],
  "result.md": ["결과", "근거"],
};

export interface Ctx { repo: RepoView; id: string; dir: string; chain: ChainEntry[]; stage: Stage }

const fileHash = (dir: string, f: string) => sha256(readFileSync(path.join(dir, f)));

export function listTasks(repo: RepoView): string[] {
  const w = path.join(repo.root, "work");
  return existsSync(w) ? readdirSync(w).filter((d) => ID_RE.test(d)) : [];
}

/** Opens a task; every command goes through here so a broken chain stops everything. */
export function open(repo: RepoView, id?: string): Ctx {
  if (!id) {
    // Merged tasks and judged experiments wait for a retro, and a retro rides on another task's branch: both need an explicit ID.
    const active = listTasks(repo).filter((t) => {
      const last = readChain(workDir(repo.root, t)).at(-1);
      return last && !["done", "cancelled", "retro"].includes(last.stage) && !["confirm-merge", "confirm-verdict"].includes(last.action);
    });
    if (!active.length) throw new FwbError("FWB-ID", "no active task. Start one with fwb new --risk R1 --title <title>, or see fwb status", 5);
    if (active.length > 1) throw new FwbError("FWB-ID", `${active.length} active tasks (${active.join(", ")}). Give a task ID`, 2);
    id = active[0];
  }
  const dir = workDir(repo.root, id);
  if (!existsSync(dir)) throw new FwbError("FWB-ID", `no task ${id}`, 5);
  const problems = verifyChain(dir);
  if (problems.length) throw new FwbError("FWB-CHAIN", `${problems[0]}. Run fwb doctor ${id}`);
  const chain = readChain(dir);
  return { repo, id, dir, chain, stage: chain.at(-1)!.stage };
}

function record(c: Ctx, input: Omit<ChainInput, "risk" | "commit"> & { risk?: string }): ChainEntry {
  const e = appendChain(c.dir, { risk: loadTask(c.dir).task.risk, commit: c.repo.rev("HEAD"), ...input });
  c.chain.push(e); c.stage = e.stage;
  return e;
}

export function newTask(repo: RepoView, o: { risk: string; title: string; supersedes?: string; dependsOn?: string[]; experiment?: boolean }): string {
  if (o.risk === "R3") throw new FwbError("FWB-RISK", "R3 tasks are not run with fwb (§11.6 rule 1)");
  if (!RISK_ORDER.includes(o.risk)) throw new FwbError("FWB-SPEC", `risk must be R0, R1 or R2: ${o.risk}`, 2);
  if (!o.title) throw new FwbError("FWB-SPEC", "--title is required", 2);
  const id = newId();
  const dir = workDir(repo.root, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "task.yaml"), draftTask(id, o.title, o.risk, {
    ...(o.experiment ? { mode: "experiment" as const } : {}), ...(o.supersedes ? { supersedes: o.supersedes } : {}), ...(o.dependsOn?.length ? { depends_on: o.dependsOn } : {}) }));
  appendChain(dir, { actor: "agent", stage: o.experiment ? "hypothesis" : "analysis", action: "new", files: { "task.yaml": fileHash(dir, "task.yaml") },
    content_hash: null, commit: repo.rev("HEAD"), risk: o.risk });
  return id;
}

export function requireArtifact(dir: string, f: string) {
  const p = path.join(dir, f);
  if (!existsSync(p)) throw new FwbError("FWB-ARTIFACT", `${f} is missing. Write it in work/${path.basename(dir)}/`);
  const heads = readFileSync(p, "utf8").split("\n").filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.replace(/^#+\s*/, ""));
  const missing = (SECTIONS[f] ?? []).filter((s) => !heads.some((h) => h.startsWith(s)));
  if (missing.length) throw new FwbError("FWB-ARTIFACT", `${f} lacks sections: ${missing.join(", ")} (D-25)`);
}

function specProblems(c: Ctx, task: Task) {
  const p = checkTask(task, c.repo.root);
  if (task.id !== c.id) p.push(`id ${task.id} does not match folder ${c.id}`);
  if ((task.mode === "experiment") !== isExperiment(c.chain)) p.push("mode cannot change after fwb new");
  const maxRisk = Math.max(...c.chain.map((e) => RISK_ORDER.indexOf(e.risk)));
  if (RISK_ORDER.indexOf(task.risk) < maxRisk) p.push(`risk cannot be lowered below ${RISK_ORDER[maxRisk]} (§11.6 rule 7)`);
  return p;
}

export function specCheck(c: Ctx) {
  const p = specProblems(c, loadTask(c.dir).task);
  if (p.length) throw new FwbError("FWB-SPEC", p.join("\n"), 2);
}

/** task.yaml is frozen once the task enters build (BH-08). */
function frozenTaskHash(c: Ctx): string | undefined {
  const i = c.chain.findLastIndex((e) => e.stage === "build" && e.files["task.yaml"]);
  const reopened = c.chain.findLastIndex((e) => e.stage === "analysis" || e.stage === "design");
  return i > reopened ? c.chain[i].files["task.yaml"] : undefined;
}

function checkFrozen(c: Ctx) {
  const h = frozenTaskHash(c);
  if (h && h !== fileHash(c.dir, "task.yaml"))
    throw new FwbError("FWB-SPEC-FROZEN", "task.yaml changed after build started. Go back to design (fwb back --to design) to change it");
}

function checkClean(c: Ctx) {
  const d = c.repo.dirty();
  if (d.length) throw new FwbError("FWB-DIRTY", `uncommitted changes outside work/: ${d.slice(0, 5).join(", ")}. Commit them first`);
}

/** The one way to touch another task's record (DS-02 OQ-05): the ledger, or the retro of a task already merged at base,
 *  whose chain at HEAD is the chain at base plus retro and done entries only. */
function retroChange(c: Ctx, base: string, p: string): boolean {
  if (p === "work/feedback.jsonl") return ledgerKept(c, base);
  const m = /^work\/(tsk_[0-9A-Z]{26})\/(retro\.md|chain\.jsonl)$/.exec(p);
  if (!m) return false;
  const parse = (t: string | null) => (t ?? "").split("\n").filter(Boolean).map((l) => JSON.parse(l)) as ChainEntry[];
  let before: ChainEntry[], after: ChainEntry[];
  try { before = parse(c.repo.show(base, `work/${m[1]}/chain.jsonl`)); after = parse(c.repo.show("HEAD", `work/${m[1]}/chain.jsonl`)); }
  catch { return false; }
  if (before.at(-1)?.action !== "confirm-merge" || verifyEntries(after).length) return false;
  const added = after.slice(before.length);
  if (!added.length || !before.every((e, i) => after[i]?.hash === e.hash) || !added.every((e) => e.stage === "retro" || e.stage === "done")) return false;
  // a finished retro.md must be the one its done entry recorded
  const done = added.find((e) => e.stage === "done");
  const text = c.repo.show("HEAD", `work/${m[1]}/retro.md`);
  return !done || (text !== null && done.files["retro.md"] === sha256(text));
}

/** The ledger may grow and change status, but no entry disappears and every line still parses. */
function ledgerKept(c: Ctx, base: string): boolean {
  const ids = (t: string | null) => (t ?? "").split("\n").filter(Boolean).map((l) => JSON.parse(l).id as string);
  try {
    const before = ids(c.repo.show(base, "work/feedback.jsonl")), after = ids(c.repo.show("HEAD", "work/feedback.jsonl"));
    return new Set(after).size === after.length && before.every((id) => after.includes(id));
  } catch { return false; }
}

/** Path, symlink and risk checks on base..HEAD (BH-02, BH-04). */
export function buildChecks(c: Ctx, task: Task) {
  checkClean(c);
  const base = c.chain[0].commit, root = c.repo.root;
  const allow = allowedPatterns(task).map((p) => path.join(root, p));
  for (const ch of c.repo.changes(base, "HEAD")) {
    if (ch.mode === "120000") throw new FwbError("FWB-SYMLINK", `${ch.path} is a symbolic link. Symlinks are not allowed`);
    if (ch.path.startsWith("work/") && !ch.path.startsWith(`work/${c.id}/`)) {
      if (retroChange(c, base, ch.path)) continue;
      const why = experimentRecordProblem(c, base, ch.path);
      if (why === null) continue;
      throw new FwbError("FWB-PATH", `${ch.path} belongs to another task record (${why})`);
    }
    const n = normalizePath(ch.path, root);
    if (!n.ok) throw new FwbError("FWB-PATH", `${ch.path}: ${n.reason}`);
    const v = judgeWrite(n.value, { writeAllow: allow }, { root });
    if (!v.allow) throw new FwbError("FWB-PATH", `${v.reason}. Add it to change_scope in design or revert it`);
    if (task.risk !== "R2" && HARNESS.some((p) => matchGlob(ch.path, p)))
      throw new FwbError("FWB-RISK", `${ch.path} is a harness, instruction or schema file; the task must be R2`);
  }
  checkAdr(c, base);
}

const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const NEW_PACKAGE = ["packages/*/package.json", "apps/*/package.json", "tools/*/package.json"];

/** Architecture boundary changes (a new package, changed dependencies) need an ADR path in design.md (BH-09, BH-16). */
function checkAdr(c: Ctx, base: string) {
  const why: string[] = [];
  for (const ch of c.repo.changes(base, "HEAD")) {
    if (ch.path !== "package.json" && !ch.path.endsWith("/package.json")) continue;
    if (ch.status === "A" && NEW_PACKAGE.some((p) => matchGlob(ch.path, p))) { why.push(`new package ${ch.path}`); continue; }
    if (ch.status === "D") { why.push(`removed ${ch.path}`); continue; }
    const deps = (ref: string) => {
      const t = c.repo.show(ref, ch.path);
      if (t === null) return JSON.stringify(DEP_FIELDS.map(() => null));
      try { const j = JSON.parse(t); return JSON.stringify(DEP_FIELDS.map((f) => j[f] ?? null)); } catch { return `unparsable ${sha256(t)}`; }
    };
    if (deps(base) !== deps("HEAD")) why.push(`dependencies changed in ${ch.path}`);
  }
  if (!why.length) return;
  const d = path.join(c.dir, "design.md");
  const text = existsSync(d) ? readFileSync(d, "utf8") : "";
  // the named ADR must exist in the change being verified
  const named = [...text.matchAll(/docs\/(?:adr|design)\/[^\s`)\]'"]+\.md/g)].map((m) => m[0]);
  if (!named.some((p) => c.repo.show("HEAD", p) !== null))
    throw new FwbError("FWB-ADR", `${why.join(", ")}: design.md must name an ADR that exists at HEAD (docs/adr/*.md or docs/design/*.md)${named.length ? `; not found: ${named.join(", ")}` : ""}. Go back to design (fwb back --to design)`);
}

function readVerify(c: Ctx): VerifyReport {
  const f = path.join(c.dir, "verify.json");
  if (!existsSync(f)) throw new FwbError("FWB-ARTIFACT", "verify.json is missing. Run fwb verify");
  const last = c.chain.findLast((e) => e.action === "verify");
  if (!last || last.files["verify.json"] !== fileHash(c.dir, "verify.json"))
    throw new FwbError("FWB-CHAIN", "verify.json was changed outside fwb. Run fwb verify again");
  return JSON.parse(readFileSync(f, "utf8"));
}

function checkStale(c: Ctx, v: VerifyReport) {
  if (v.content_hash !== c.repo.contentHash("HEAD")) {
    if (c.stage !== "verify") record(c, { actor: "agent", stage: "verify", action: "stale", files: {}, content_hash: c.repo.contentHash("HEAD") });
    throw new FwbError("FWB-STALE", "content changed after verification; verify and review are void. Run fwb verify");
  }
}

interface Verdict { task_id: string; head_sha: string; reviewer: { vendor: string }; verdict: string;
  checked: { criterion: string; result: string }[]; findings: { severity: string }[] }

function checkReview(c: Ctx, task: Task) {
  const f = path.join(c.dir, "review.json");
  if (!existsSync(f)) throw new FwbError("FWB-ARTIFACT", "review.json is missing (array of appendix D.4 verdicts)");
  const verdicts: Verdict[] = JSON.parse(readFileSync(f, "utf8"));
  if (!Array.isArray(verdicts) || !verdicts.length) throw new FwbError("FWB-ARTIFACT", "review.json must be a non-empty array");
  const content = c.repo.contentHash("HEAD");
  for (const v of verdicts) {
    const who = v.reviewer?.vendor ?? "?";
    if (v.task_id !== c.id) throw new FwbError("FWB-REVIEW", `${who}: task_id ${v.task_id} is not ${c.id}`);
    if (!/^[0-9a-f]{40}$/.test(v.head_sha) || c.repo.contentHash(v.head_sha) !== content)
      throw new FwbError("FWB-STALE", `${who}: reviewed ${v.head_sha}, whose content differs from HEAD. Review again`);
    if (v.verdict !== "pass") throw new FwbError("FWB-REVIEW", `${who}: verdict is ${v.verdict}`);
    const unchecked = task.acceptance.filter((a) => !v.checked?.some((x) => x.criterion === a.id && x.result === "pass"));
    if (unchecked.length) throw new FwbError("FWB-REVIEW", `${who}: not passed: ${unchecked.map((a) => a.id).join(", ")} (BH-05)`);
    const major = (v.findings ?? []).filter((x) => x.severity === "critical" || x.severity === "high");
    if (major.length) throw new FwbError("FWB-REVIEW", `${who}: ${major.length} critical/high findings`);
  }
  if (task.risk === "R2" && new Set(verdicts.map((v) => v.reviewer?.vendor)).size < 2)
    throw new FwbError("FWB-REVIEW", "R2 needs verdicts from two different vendors (BH-06)");
}

export function confirmDesignValid(c: Ctx): boolean {
  const f = path.join(c.dir, "confirm-design.json");
  if (!existsSync(f) || !existsSync(path.join(c.dir, "design.md"))) return false;
  const r = JSON.parse(readFileSync(f, "utf8"));
  return r.design_sha256 === fileHash(c.dir, "design.md") && r.task_sha256 === fileHash(c.dir, "task.yaml");
}

export function advance(c: Ctx): Stage {
  if (c.stage === "cancelled" || c.stage === "done") throw new FwbError("FWB-STAGE", `task is ${c.stage}`, 4);
  if (c.stage === "retro") {
    // after the merge the spec no longer matters; retro.md and the ledger do (DS-02 5.10)
    const ledger = applyRetro(c);
    writeLedger(c.repo, ledger);
    return record(c, { actor: "agent", stage: "done", action: "advance", content_hash: null,
      files: { "retro.md": fileHash(c.dir, "retro.md"), "feedback.jsonl": fileHash(path.join(c.repo.root, "work"), "feedback.jsonl") } }).stage;
  }
  const { task } = loadTask(c.dir);
  const p = specProblems(c, task);
  if (p.length) throw new FwbError("FWB-SPEC", p.join("\n"), 2);
  if (isExperiment(c.chain)) return advanceExperiment(c);
  checkFrozen(c);
  const agent = { actor: "agent" as const };
  switch (c.stage) {
    case "analysis": {
      requireArtifact(c.dir, "analysis.md");
      const next = task.risk === "R0" ? "build" : "design";
      const files = { "analysis.md": fileHash(c.dir, "analysis.md"), ...(next === "build" ? { "task.yaml": fileHash(c.dir, "task.yaml") } : {}) };
      return record(c, { ...agent, stage: next, action: "advance", files, content_hash: null }).stage;
    }
    case "design": {
      requireArtifact(c.dir, "design.md");
      if (task.risk === "R2" && !confirmDesignValid(c))
        throw new FwbError("FWB-CONFIRM-NEEDED", "R2 design needs the leader's confirmation of the current design.md and task.yaml: fwb confirm design");
      return record(c, { ...agent, stage: "build", action: "advance",
        files: { "design.md": fileHash(c.dir, "design.md"), "task.yaml": fileHash(c.dir, "task.yaml") }, content_hash: null }).stage;
    }
    case "build": {
      buildChecks(c, task);
      return record(c, { ...agent, stage: "verify", action: "advance", files: {}, content_hash: c.repo.contentHash("HEAD") }).stage;
    }
    case "verify": {
      checkClean(c);
      const v = readVerify(c);
      checkStale(c, v);
      if (!v.ok) throw new FwbError("FWB-VERIFY", "verification failed. Fix it: fwb back --to build");
      return record(c, { ...agent, stage: task.risk === "R0" ? "merge" : "review", action: "advance",
        files: { "verify.json": fileHash(c.dir, "verify.json") }, content_hash: v.content_hash }).stage;
    }
    case "review": {
      checkClean(c);
      checkStale(c, readVerify(c));
      checkReview(c, task);
      return record(c, { ...agent, stage: "merge", action: "advance",
        files: { "review.json": fileHash(c.dir, "review.json") }, content_hash: c.repo.contentHash("HEAD") }).stage;
    }
    case "merge": throw new FwbError("FWB-STAGE", "the leader merges with fwb confirm merge", 4);
  }
  throw new FwbError("FWB-STAGE", `cannot advance from ${c.stage}`, 4);
}

export function back(c: Ctx, to: string, reason: string): Stage {
  if (!["build", "verify", "review"].includes(c.stage)) throw new FwbError("FWB-STAGE", `back is allowed from build, verify or review, not ${c.stage}`, 4);
  if (to !== "build" && to !== "design") throw new FwbError("FWB-SPEC", "--to must be build or design", 2);
  // build -> design reopens the spec (W0-4 needed this); R2 then needs confirm design again if task.yaml or design.md change
  if (c.stage === "build" && to !== "design") throw new FwbError("FWB-SPEC", "from build, only --to design", 2);
  if (!reason) throw new FwbError("FWB-SPEC", "--reason is required", 2);
  if (to === "design" && loadTask(c.dir).task.risk === "R0") throw new FwbError("FWB-STAGE", "R0 tasks have no design stage", 4);
  // review -> build is a review round; anything else is a rollback. Each is capped at 3 (§11.6 rule 2).
  const isRound = (e: ChainEntry) => e.from === "review" && e.stage === "build";
  const kind = c.stage === "review" && to === "build" ? "review" : "rollback";
  const used = c.chain.filter((e) => e.action === "back" && (kind === "review") === isRound(e)).length;
  if (used >= MAX_ROUNDS) throw new FwbError("FWB-LIMIT", `${kind} limit (${MAX_ROUNDS}) reached. Cancel this task and create a new one with --supersedes ${c.id}`);
  return record(c, { actor: "agent", stage: to as Stage, action: "back", reason, from: c.stage, files: {}, content_hash: null }).stage;
}

export function cancel(c: Ctx, reason: string) {
  if (c.stage === "done" || c.stage === "cancelled") throw new FwbError("FWB-STAGE", `task is ${c.stage}`, 4);
  if (!reason) throw new FwbError("FWB-SPEC", "--reason is required", 2);
  record(c, { actor: "agent", stage: "cancelled", action: "cancel", reason, files: {}, content_hash: null });
}

export function verify(c: Ctx): VerifyReport {
  if (c.stage !== "verify") throw new FwbError("FWB-STAGE", `fwb verify runs in the verify stage, not ${c.stage}`, 4);
  const { task } = loadTask(c.dir);
  checkFrozen(c);
  buildChecks(c, task);
  const report = runVerify(c.repo, task, c.repo.rev("HEAD"));
  writeFileSync(path.join(c.dir, "verify.json"), JSON.stringify(report, null, 2) + "\n");
  record(c, { actor: "agent", stage: "verify", action: "verify", files: { "verify.json": fileHash(c.dir, "verify.json") }, content_hash: report.content_hash });
  return report;
}

export { record, fileHash, checkClean, readVerify };

/** Recomputes chain links and finds artifacts changed outside the chain (추가-1). */
export function doctor(repo: RepoView, id: string): string[] {
  const dir = workDir(repo.root, id);
  const problems = verifyChain(dir);
  if (problems.length) return problems;
  // analysis.md, design.md and task.yaml may change before build; the frozen check covers them after.
  const latest: Record<string, string> = {};
  for (const e of readChain(dir)) Object.assign(latest, e.files);
  for (const f of ["verify.json", "review.json", "confirm-design.json", "confirm-merge.json", "hypothesis.md", "result.md", "confirm-verdict.json", "retro.md"]) {
    if (!latest[f]) continue;
    if (!existsSync(path.join(dir, f))) problems.push(`${f} is recorded in the chain but missing`);
    else if (fileHash(dir, f) !== latest[f]) problems.push(`${f} changed outside the chain`);
  }
  return problems;
}

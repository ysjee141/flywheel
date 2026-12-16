// task.yaml: appendix D.1 fields plus fwb fields (DS-02 6.1).
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { FwbError } from "./repo.ts";

export interface Acceptance { id: string; given: string; when: string; then: string; verify: { kind: string; ref: string } }
export interface Task {
  id: string; title: string; project: string; goal: string; risk: "R0" | "R1" | "R2";
  kind: string; workflow: string; acceptance: Acceptance[]; verify: string[][];
  change_scope?: { modify?: string[]; create?: { path: string; role?: string; interface?: string }[]; allowed_dirs?: string[] };
  paths?: string[]; depends_on?: string[]; non_goals?: string[]; supersedes?: string;
  retired_ids?: string[]; budget_micro_usd?: number; token_budget?: number; model_tier?: string; plan_id?: string;
  mode?: "task" | "experiment";
}

export const ID_RE = /^tsk_[0-9A-HJKMNP-TV-Z]{26}$/;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KINDS = ["feature", "bugfix", "docs", "research", "prd", "design", "plan", "decision"];
const FIELDS = ["id", "title", "project", "goal", "risk", "kind", "workflow", "acceptance", "verify", "change_scope",
  "paths", "depends_on", "non_goals", "supersedes", "retired_ids", "budget_micro_usd", "token_budget", "model_tier", "plan_id", "mode"];

/** ULID-shaped: 10 time chars + 16 random chars. */
export function newId(now = Date.now()): string {
  let t = "", n = now;
  for (let i = 0; i < 10; i++) { t = CROCKFORD[n % 32] + t; n = Math.floor(n / 32); }
  const r = [...randomBytes(16)].map((b) => CROCKFORD[b % 32]).join("");
  return `tsk_${t}${r}`;
}

export const workDir = (root: string, id: string) => path.join(root, "work", id);

export function loadTask(dir: string): { task: Task; raw: string } {
  const f = path.join(dir, "task.yaml");
  if (!existsSync(f)) throw new FwbError("FWB-ARTIFACT", `${f} not found. Run fwb new`, 5);
  const raw = readFileSync(f, "utf8");
  let task: Task;
  try { task = YAML.parse(raw); } catch (e) { throw new FwbError("FWB-SPEC", `task.yaml is not valid YAML: ${(e as Error).message}`, 2); }
  return { task, raw };
}

const str = (v: unknown) => typeof v === "string" && v.length > 0;
const strArr = (v: unknown) => Array.isArray(v) && v.every(str);
const badRel = (p: string) => p.startsWith("/") || p.split("/").includes("..");

/** Spec check (BH-10). Returns problems; empty means valid. */
export function checkTask(task: Task, root: string): string[] {
  const p: string[] = [];
  if (!task || typeof task !== "object") return ["task.yaml is not a mapping"];
  if (JSON.stringify(task).includes("TODO")) p.push("task.yaml still has TODO placeholders");
  for (const k of Object.keys(task)) if (!FIELDS.includes(k)) p.push(`unknown field: ${k}`);
  if (!ID_RE.test(String(task.id))) p.push(`id must be tsk_ + 26 Crockford base32 chars: ${task.id}`);
  for (const k of ["title", "project", "workflow"] as const) if (!str(task[k])) p.push(`${k} is required`);
  if (!str(task.goal) || task.goal.length < 10 || task.goal.length > 1000) p.push("goal must be 10-1000 chars");
  if (task.risk === ("R3" as string)) p.push("R3 tasks are not run with fwb (§11.6 rule 1)");
  else if (!["R0", "R1", "R2"].includes(task.risk)) p.push(`risk must be R0, R1 or R2: ${task.risk}`);
  if (!KINDS.includes(task.kind)) p.push(`kind must be one of ${KINDS.join(", ")}`);
  if (task.mode !== undefined && !["task", "experiment"].includes(task.mode)) p.push(`mode must be task or experiment: ${task.mode}`);
  // an experiment's pass condition is in hypothesis.md and its code is not merged, so these three are optional there
  const exp = task.mode === "experiment";
  if (exp && task.acceptance === undefined) { /* optional */ }
  else if (!Array.isArray(task.acceptance) || !task.acceptance.length) p.push("acceptance needs at least one item");
  else {
    const seen = new Set<string>();
    for (const a of task.acceptance) {
      if (!/^AC-\d+$/.test(String(a?.id))) { p.push(`acceptance id must be AC-<number>: ${a?.id}`); continue; }
      if (seen.has(a.id)) p.push(`duplicate acceptance id: ${a.id}`);
      if (task.retired_ids?.includes(a.id)) p.push(`retired acceptance id reused: ${a.id}`);
      seen.add(a.id);
      for (const k of ["given", "when", "then"] as const) if (!str(a[k])) p.push(`${a.id}.${k} is required`);
      if (!["test", "command", "manual"].includes(a.verify?.kind) || !str(a.verify?.ref)) p.push(`${a.id}.verify needs kind (test|command|manual) and ref`);
    }
  }
  if (exp && task.verify === undefined) { /* optional */ }
  else if (!Array.isArray(task.verify) || !task.verify.length || !task.verify.every(strArr)) p.push("verify must be a list of commands, each a list of strings");
  else for (const c of task.verify) if (c.some((a) => a.includes("work/"))) p.push(`verify command must not read work/: ${c.join(" ")} (BH-15)`);
  for (const k of ["paths", "depends_on", "non_goals", "retired_ids"] as const)
    if (task[k] !== undefined && !strArr(task[k])) p.push(`${k} must be a list of strings`);
  for (const x of [...(task.paths ?? []), ...scopePaths(task)]) if (badRel(x)) p.push(`path must be relative without "..": ${x}`);
  if (!exp && task.risk !== "R0" && !task.change_scope) p.push("change_scope is required for R1 and above");
  for (const d of [...(task.depends_on ?? []), ...(task.supersedes ? [task.supersedes] : [])]) {
    if (!ID_RE.test(d)) p.push(`bad task id: ${d}`);
    else if (!existsSync(workDir(root, d))) p.push(`unknown task: ${d}`);
  }
  return p;
}

export function scopePaths(task: Task): string[] {
  const s = task.change_scope ?? {};
  return [...(s.modify ?? []), ...(s.create ?? []).map((c) => c.path), ...(s.allowed_dirs ?? [])];
}

/** Allowed write patterns, relative to the repo root. */
export function allowedPatterns(task: Task): string[] {
  const s = task.change_scope ?? {};
  return [
    ...(s.modify ?? []), ...(s.create ?? []).map((c) => c.path),
    ...(s.allowed_dirs ?? []).map((d) => `${d.replace(/\/$/, "")}/**`),
    ...(task.paths ?? []), `work/${task.id}/**`,
  ];
}

export function draftTask(id: string, title: string, risk: string, extra: Partial<Task>): string {
  if (extra.mode === "experiment") return YAML.stringify({ id, title, project: "flywheel",
    goal: "TODO: what this experiment decides (10-1000 chars)", risk, kind: "research", workflow: "fwb/experiment", ...extra });
  return YAML.stringify({
    id, title, project: "flywheel", goal: "TODO: what this task achieves (10-1000 chars)", risk,
    kind: "feature", workflow: "fwb/build",
    acceptance: [{ id: "AC-1", given: "TODO", when: "TODO", then: "TODO", verify: { kind: "test", ref: "TODO" } }],
    verify: [["TODO"]],
    ...(risk === "R0" ? {} : { change_scope: { modify: [], create: [], allowed_dirs: [] } }),
    ...extra,
  });
}

// Shared by the core tests and the child processes they kill.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { openDb } from "../../db/src/connect.ts";
import { migrate } from "../../db/src/migrate.ts";
import { firstBrokenEvent, readTask } from "../src/adapters/sqlite/store.ts";
import { STATES, type Result, type ResumeState, type TaskState } from "../src/domain/task.ts";
import { createTask, transition } from "../src/usecases/tasks.ts";

export const SPEC = { schema: 1, project: "flywheel", goal: "Ten characters or more", risk: "R0", kind: "docs", workflow: "project.docs/write",
  acceptance: [{ id: "AC-1", given: "g", when: "w", then: "t", verify: { kind: "manual", ref: "r" } }] };

export function open(file: string): DatabaseSync {
  const db = openDb(file);
  migrate(db, path.join(import.meta.dirname, "../../db/migrations"));
  return db;
}

export function tmpDb(t: TestContext): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "fw-core-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return path.join(d, "state.db");
}

export function value<T>(r: Result<T>): T {
  assert.ok(r.ok, JSON.stringify(r));
  return r.value;
}

/** Appendix D.2, written out again here so the test does not read the table it checks. */
export const ALLOWED: Record<TaskState, TaskState[]> = {
  draft: ["ready", "cancelled"],
  ready: ["running", "cancelled", "failed"],
  running: ["verifying", "ready", "blocked", "cancelled"],
  verifying: ["reviewing", "running", "ready", "blocked", "cancelled"],
  reviewing: ["ready", "awaiting_approval", "merging", "blocked", "cancelled"],
  awaiting_approval: ["merging", "cancelled", "blocked"],
  merging: ["done", "verifying", "failed", "blocked"],
  done: [], failed: [], cancelled: [],
  blocked: ["ready", "verifying", "reviewing", "awaiting_approval", "cancelled"],
};
export const PAIRS = STATES.flatMap((from) => STATES.filter((to) => to !== from).map((to) => [from, to] as const));

const PATHS: Record<TaskState, TaskState[]> = {
  draft: [], ready: ["ready"], running: ["ready", "running"], verifying: ["ready", "running", "verifying"],
  reviewing: ["ready", "running", "verifying", "reviewing"], awaiting_approval: ["ready", "running", "verifying", "reviewing", "awaiting_approval"],
  merging: ["ready", "running", "verifying", "reviewing", "awaiting_approval", "merging"],
  done: ["ready", "running", "verifying", "reviewing", "merging", "done"], failed: ["ready", "failed"], cancelled: ["cancelled"],
  blocked: ["ready", "running", "verifying", "reviewing", "awaiting_approval", "blocked"],
};

let n = 0;
/** A new task walked to `state` through real transitions. */
export function taskIn(db: DatabaseSync, state: TaskState, resumeState: ResumeState = "ready") {
  let v = value(createTask(db, SPEC, "t", `new-${process.pid}-${++n}`));
  for (const to of PATHS[state])
    v = value(transition(db, v.id, { from: v.state, to, version: v.version, actor: "t", idempotencyKey: `walk-${process.pid}-${++n}`, ...(to === "blocked" && { resumeState }) }));
  return v;
}

/** The chain is whole and every task row matches its last event. */
export function assertConsistent(db: DatabaseSync) {
  assert.equal(firstBrokenEvent(db), null);
  for (const { id } of db.prepare("SELECT id FROM task").all()) {
    const events = db.prepare("SELECT type, payload_json FROM event WHERE task_id = ? ORDER BY seq").all(String(id));
    const last = JSON.parse(String(events.at(-1)?.payload_json)), row = readTask(db, String(id))!;
    assert.deepEqual([row.state, row.resume_state, row.version], [last.to ?? "draft", last.resume_state ?? null, last.version]);
    assert.equal(events.length, row.version, "one event per version");
  }
}

/** Forks race-child.ts once per args, starts them together and returns what each reports. */
export async function race(file: string, args: string[][]): Promise<unknown[]> {
  const { fork } = await import("node:child_process");
  const kids = await Promise.all(args.map((a) => new Promise<import("node:child_process").ChildProcess>((res) => {
    const c = fork(path.join(import.meta.dirname, "race-child.ts"), [file, ...a]);
    c.once("message", () => res(c));
  })));
  const out = kids.map((c) => new Promise((res) => { c.once("message", res); c.once("exit", (code, signal) => res(signal ?? code)); }));
  kids.forEach((c) => c.send("go"));
  const r = await Promise.all(out);
  kids.forEach((c) => c.kill());
  return r;
}

/** A fake receiver kept in a file, one "<ref> <key>" line per PR: a key it has seen returns that PR and makes none. */
export function receive(file: string, key: string): string {
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean), seen = lines.find((l) => l.endsWith(` ${key}`));
  if (seen) return seen.split(" ")[0];
  const ref = `pr-${lines.length + 1}`;
  appendFileSync(file, `${ref} ${key}\n`);
  return ref;
}

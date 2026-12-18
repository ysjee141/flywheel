// W1-2b AC-1..4, AC-6: creation, transitions, triggers, events, idempotency (DS-10 5.3, 5.4, 10).
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { firstBrokenEvent, readTask } from "../src/adapters/sqlite/store.ts";
import type { ResumeState, TaskState } from "../src/domain/task.ts";
import { createTask, transition } from "../src/usecases/tasks.ts";
import { ALLOWED, assertConsistent, open, PAIRS, SPEC, taskIn, tmpDb, value } from "./helpers.ts";

function setup(t: TestContext) {
  const db = open(tmpDb(t));
  t.after(() => db.close());
  const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n;
  return { db, count };
}
const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);
const resumes: ResumeState[] = ["ready", "verifying", "reviewing", "awaiting_approval"];
const isResume = (s: TaskState): s is ResumeState => (resumes as string[]).includes(s);

test("AC-1 O-01: of the 110 state pairs only the 31 of appendix D.2 succeed", (t) => {
  const { db } = setup(t);
  let allowed = 0;
  for (const [from, to] of PAIRS) {
    const task = taskIn(db, from, isResume(to) ? to : "ready");
    const r = transition(db, task.id, { from, to, version: task.version, actor: "t", idempotencyKey: `${from}>${to}`, ...(to === "blocked" && { resumeState: "ready" }) });
    const want = ALLOWED[from].includes(to);
    assert.equal(code(r), want ? "ok" : "FW-E-TRANSITION", `${from} -> ${to}`);
    assert.deepEqual(readTask(db, task.id), want ? value(r) : task);
    if (want) allowed++;
  }
  assert.deepEqual([PAIRS.length, allowed], [110, 31]);
  assertConsistent(db);
});

test("AC-1: a blocked task resumes only to its resume state, and a state does not follow itself", (t) => {
  const { db } = setup(t);
  for (const resume of resumes) for (const to of resumes) {
    const task = taskIn(db, "blocked", resume);
    assert.equal(code(transition(db, task.id, { from: "blocked", to, version: task.version, actor: "t", idempotencyKey: `${resume}/${to}` })), resume === to ? "ok" : "FW-E-TRANSITION");
  }
  for (const s of Object.keys(ALLOWED) as TaskState[]) {
    const task = taskIn(db, s);
    assert.equal(code(transition(db, task.id, { from: s, to: s, version: task.version, actor: "t", idempotencyKey: `self-${s}`, ...(s === "blocked" && { resumeState: "ready" }) })), "FW-E-TRANSITION", s);
  }
});

test("AC-2: the resume state cannot be ahead of the state the task stopped in", (t) => {
  const { db } = setup(t);
  const want: Partial<Record<TaskState, ResumeState[]>> = { running: ["ready"], verifying: resumes.slice(0, 2), reviewing: resumes.slice(0, 3), awaiting_approval: resumes, merging: resumes };
  for (const from of Object.keys(want) as TaskState[]) for (const resumeState of [...resumes, undefined, "running" as ResumeState]) {
    const task = taskIn(db, from);
    const r = transition(db, task.id, { from, to: "blocked", version: task.version, actor: "t", idempotencyKey: `${from}~${resumeState}`, resumeState });
    assert.equal(code(r), resumeState && want[from]!.includes(resumeState) ? "ok" : "FW-E-TRANSITION", `${from} resume ${resumeState}`);
  }
  const b = taskIn(db, "blocked", "ready");
  assert.throws(() => db.prepare("UPDATE task SET resume_state = 'awaiting_approval' WHERE id = ?").run(b.id), /FW-E-TRANSITION/);
  const d = taskIn(db, "draft");
  assert.equal(code(transition(db, d.id, { from: "draft", to: "ready", version: 1, actor: "t", idempotencyKey: "extra", resumeState: "ready" })), "FW-E-TRANSITION");
});

test("AC-3: a wrong version, state or id is a conflict and changes nothing", (t) => {
  const { db, count } = setup(t);
  const task = taskIn(db, "ready"), events = count("event"), keys = count("idempotency");
  const base = { from: "ready", to: "running", version: task.version, actor: "t" } as const;
  for (const [id, req] of [[task.id, { version: 1 }], [task.id, { from: "draft", to: "ready" }], ["tsk_none", {}]] as const)
    assert.equal(code(transition(db, id, { ...base, ...req, idempotencyKey: "k" })), "FW-E-CONFLICT");
  assert.equal(code(transition(db, task.id, { ...base, idempotencyKey: "k", payload: { x: 0.5 } })), "FW-E-INPUT");
  assert.deepEqual([readTask(db, task.id), count("event"), count("idempotency")], [task, events, keys]);
  assert.equal(code(transition(db, task.id, { ...base, idempotencyKey: "k" })), "ok", "a refused key can be used again");
});

test("AC-3: a database held by another writer is a conflict, not a crash", (t) => {
  const file = tmpDb(t), db = open(file), other = open(file);
  t.after(() => { db.close(); other.close(); });
  db.exec("PRAGMA busy_timeout = 1");
  other.exec("BEGIN IMMEDIATE");
  assert.equal(code(createTask(db, SPEC, "t", "k")), "FW-E-CONFLICT");
  other.exec("ROLLBACK");
  assert.equal(code(createTask(db, SPEC, "t", "k")), "ok");
});

test("AC-4 NFR-07: the same key returns the first result; another request with it is a conflict", (t) => {
  const { db, count } = setup(t);
  const made = value(createTask(db, SPEC, "t", "c"));
  assert.deepEqual(value(createTask(db, SPEC, "t", "c")), made);
  assert.equal(code(createTask(db, { ...SPEC, goal: "Another goal entirely" }, "t", "c")), "FW-E-CONFLICT");
  const req = { from: "draft", to: "ready", version: 1, actor: "t", idempotencyKey: "r", payload: { a: 1, b: 2 } } as const;
  const first = value(transition(db, made.id, req));
  value(transition(db, made.id, { from: "ready", to: "running", version: 2, actor: "t", idempotencyKey: "r2" }));
  assert.deepEqual(value(transition(db, made.id, { ...req, payload: { b: 2, a: 1 } })), first, "key order does not matter, later changes do not show");
  for (const other of [{ payload: { a: 1 } }, { actor: "u" }, { version: 2 }, { to: "cancelled" }] as const)
    assert.equal(code(transition(db, made.id, { ...req, ...other })), "FW-E-CONFLICT");
  assert.equal(code(createTask(db, SPEC, "t", "r")), "FW-E-CONFLICT");
  assert.deepEqual([count("task"), count("event")], [1, 3]);
});

test("AC-5: createTask checks the spec, and starts the task's events", (t) => {
  const { db, count } = setup(t);
  const ac = SPEC.acceptance[0];
  for (const [spec, msg] of [[{ ...SPEC, goal: "short" }, /\/goal/], [{ ...SPEC, extra: 1 }, /\/extra/], [{ ...SPEC, acceptance: [ac, { ...ac, id: "AC-2" }, ac] }, /AC-1 is used twice/],
    [{ ...SPEC, depends_on: ["tsk_none"] }, /no task: tsk_none/], [null, /must be object/], [{ ...SPEC, goal: "unpaired \ud800 surrogate" }, /surrogate/]] as const) {
    const r = createTask(db, spec, "t", "k");
    assert.ok(!r.ok && r.code === "FW-E-INPUT" && msg.test(r.message), JSON.stringify(r));
  }
  assert.deepEqual([count("task"), count("event")], [0, 0]);
  const a = value(createTask(db, { ...SPEC, plan_id: "plan_x", budget_micro_usd: 5 }, "t", "a")), b = value(createTask(db, { ...SPEC, depends_on: [a.id, a.id] }, "t", "b"));
  assert.match(a.id, /^tsk_0[0-9A-HJKMNP-TV-Z]{25}$/);
  const row = db.prepare("SELECT * FROM task WHERE id = ?").get(a.id)!;
  assert.deepEqual([row.state, row.version, row.project_id, row.plan_id, row.kind, row.workflow_id, row.risk, row.budget_micro_usd, row.tainted, row.attempt, row.review_round], ["draft", 1, "flywheel", "plan_x", "docs", "project.docs/write", "R0", 5, 0, 0, 0]);
  assert.deepEqual(JSON.parse(String(row.spec_json)), { ...SPEC, plan_id: "plan_x", budget_micro_usd: 5 });
  assert.deepEqual(db.prepare("SELECT * FROM task_dependency").all().map((r) => ({ ...r })), [{ task_id: b.id, depends_on: a.id }]);
  assertConsistent(db);
});

test("AC-6: the chain finds a changed, removed or reordered event", (t) => {
  for (const [sql, broken] of [["UPDATE event SET payload_json = '{}' WHERE seq = 2", 2], ["UPDATE event SET actor = 'x' WHERE seq = 3", 3], ["UPDATE event SET at = at + 1 WHERE seq = 1", 1],
    ["DELETE FROM event WHERE seq = 2", 3], ["DELETE FROM event WHERE seq = 1", 2], ["UPDATE event SET task_id = NULL WHERE seq = 2", 2], ["UPDATE event SET type = 'x' WHERE seq = 4", 4], ["UPDATE event SET prev_hash = hash WHERE seq = 2", 2]] as const) {
    const { db } = setup(t);
    taskIn(db, "verifying");
    assert.equal(firstBrokenEvent(db), null);
    // only someone who drops the triggers can do this
    db.exec("DROP TRIGGER event_no_update; DROP TRIGGER event_no_delete");
    db.exec(sql);
    assert.equal(firstBrokenEvent(db), broken, sql);
  }
});

test("AC-6: the hash is the documented formula", async (t) => {
  const { db } = setup(t);
  const { createHash } = await import("node:crypto");
  taskIn(db, "ready");
  let prev = "0".repeat(64);
  for (const e of db.prepare("SELECT * FROM event ORDER BY seq").all()) {
    // canonical JSON: keys in code-unit order, no spaces; payload_json is stored in that form
    const text = `{"actor":${JSON.stringify(e.actor)},"at":${e.at},"payload":${e.payload_json},"task_id":${JSON.stringify(e.task_id)},"type":${JSON.stringify(e.type)}}`;
    assert.equal(e.hash, prev = createHash("sha256").update(prev + text).digest("hex"));
  }
});

// W1-2c AC-8, AC-9: start-up recovery (DS-10 5.7, plan 8.8).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { readTask } from "../src/adapters/sqlite/store.ts";
import { acquireLeases } from "../src/usecases/leases.ts";
import { IDEMPOTENCY_DAYS, processStart, recover } from "../src/usecases/recovery.ts";
import { transition } from "../src/usecases/tasks.ts";
import { assertConsistent, open, taskIn, tmpDb, value } from "./helpers.ts";

const DAY = 86_400_000;
const setPid = (db: ReturnType<typeof open>, id: string, pid: number | null, start: number | null) =>
  db.prepare("UPDATE task SET pid = ?, pid_started_at = ? WHERE id = ?").run(pid, start, id);

test("AC-8: running tasks whose process is gone or reused go back to ready with one more attempt; live ones stay", (t) => {
  const db = open(tmpDb(t));
  const gone = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim();
  const tasks = { none: taskIn(db, "running"), exited: taskIn(db, "running"), unknown: taskIn(db, "running"), reused: taskIn(db, "running"), live: taskIn(db, "running") };
  setPid(db, tasks.exited.id, Number(gone), 1);
  setPid(db, tasks.unknown.id, Number(gone), null);
  setPid(db, tasks.reused.id, process.pid, processStart(process.pid)! - 1);
  setPid(db, tasks.live.id, process.pid, processStart(process.pid));
  const verifying = taskIn(db, "verifying"), reviewing = taskIn(db, "reviewing");
  const r = value(recover(db));
  assert.deepEqual([r.requeued, r.restart], [[tasks.none.id, tasks.exited.id, tasks.unknown.id, tasks.reused.id].sort(), [verifying.id, reviewing.id].sort()]);
  for (const k of ["none", "exited", "unknown", "reused"] as const)
    assert.deepEqual({ ...db.prepare("SELECT state, attempt FROM task WHERE id = ?").get(tasks[k].id) }, { state: "ready", attempt: 1 }, k);
  assert.equal(readTask(db, tasks.live.id)!.state, "running");
  const ev = JSON.parse(String(db.prepare("SELECT payload_json FROM event ORDER BY seq DESC LIMIT 1").get()!.payload_json));
  assert.deepEqual([ev.from, ev.to, ev.retry, ev.data], ["running", "ready", true, { reason: "process_gone" }]);
  assertConsistent(db);
  assert.deepEqual(value(recover(db)).requeued, [], "a second run changes nothing more");
  db.close();
});

test("AC-9: tasks are requeued in id order, whatever their update times", (t) => {
  const db = open(tmpDb(t)), [first, second] = [taskIn(db, "running"), taskIn(db, "running")].sort((x, y) => (x.id < y.id ? -1 : 1));
  db.prepare("UPDATE task SET updated_at = 2 WHERE id = ?").run(first.id);
  db.prepare("UPDATE task SET updated_at = 1 WHERE id = ?").run(second.id); // the index on (state, updated_at) puts it first
  assert.deepEqual(value(recover(db)).requeued, [first.id, second.id]);
  db.close();
});

test("AC-8: recovery drops expired leases, returns sending rows to pending and drops idempotency keys past 30 days", (t) => {
  const db = open(tmpDb(t)), now = Date.now(), task = taskIn(db, "ready");
  value(acquireLeases(db, task.id, ["old"], now - 60_000)); // expires exactly now
  value(acquireLeases(db, task.id, ["fresh"], now));
  value(transition(db, task.id, { from: "ready", to: "running", version: task.version, actor: "t", idempotencyKey: "q", outbox: [{ kind: "k", payload: {} }, { kind: "k", payload: {} }] }));
  setPid(db, task.id, process.pid, processStart(process.pid));
  db.exec("UPDATE outbox SET status = 'sending' WHERE idempotency_key = 'q#0'");
  db.exec(`INSERT INTO idempotency VALUES ('ancient', 'x', '{}', ${now - IDEMPOTENCY_DAYS * DAY - 1}), ('recent', 'x', '{}', ${now - IDEMPOTENCY_DAYS * DAY + 60_000})`);
  assert.deepEqual(value(recover(db, now)), { readonly: false, brokenEvent: null, requeued: [], restart: [], leases: 1, outbox: 1, idempotency: 1 });
  assert.deepEqual(db.prepare("SELECT resource FROM lease").all().map((l) => l.resource), ["fresh"]);
  assert.deepEqual(db.prepare("SELECT status FROM outbox ORDER BY idempotency_key").all().map((o) => o.status), ["pending", "pending"]);
  assert.deepEqual(db.prepare("SELECT key FROM idempotency WHERE key IN ('ancient', 'recent')").all().map((k) => k.key), ["recent"]);
  db.close();
});

test("AC-9: a broken event chain makes recovery report read-only and write nothing", (t) => {
  const db = open(tmpDb(t)), run = taskIn(db, "running");
  db.exec("DROP TRIGGER event_no_update; UPDATE event SET actor = 'forged' WHERE seq = 2");
  const before = db.prepare("SELECT count(*) AS n FROM event").get()!.n;
  assert.deepEqual(value(recover(db)), { readonly: true, brokenEvent: 2, requeued: [], restart: [], leases: 0, outbox: 0, idempotency: 0 });
  assert.equal(readTask(db, run.id)!.state, "running");
  assert.equal(db.prepare("SELECT count(*) AS n FROM event").get()!.n, before);
  db.close();
});

test("AC-9: an event payload that is not JSON counts as a broken chain, not a crash", (t) => {
  const db = open(tmpDb(t));
  taskIn(db, "ready");
  db.exec("PRAGMA ignore_check_constraints = ON");
  db.exec("INSERT INTO event(task_id, type, actor, idempotency_key, payload_json, prev_hash, hash, at) VALUES (NULL, 'x', 'x', 'bad', 'not json', 'p', 'h', 0)");
  db.exec("PRAGMA ignore_check_constraints = OFF");
  const seq = Number(db.prepare("SELECT max(seq) AS s FROM event").get()!.s);
  assert.deepEqual(value(recover(db)), { readonly: true, brokenEvent: seq, requeued: [], restart: [], leases: 0, outbox: 0, idempotency: 0 });
  db.close();
});

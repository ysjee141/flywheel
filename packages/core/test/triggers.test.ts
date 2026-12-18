// W1-2b AC-7, AC-8: what the database refuses when SQL goes around the functions (DS-10 10: O-07, extra-2).
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { open, taskIn, tmpDb } from "./helpers.ts";

const dump = (db: DatabaseSync) => JSON.stringify(["task", "event", "task_transition", "idempotency"].map((x) => db.prepare(`SELECT * FROM ${x}`).all()));
const NEW_TASK = "(id, project_id, kind, workflow_id, state, risk, tainted, spec_json, attempt, review_round, budget_micro_usd, version, created_at, updated_at)";
const row = (id: string, rest = "'draft', 'R0', 0") => `('${id}', 'p', 'docs', 'w', ${rest}, '{}', 0, 0, 0, 1, 1, 1)`;

test("AC-7 O-07: REPLACE, UPDATE and DELETE cannot change an event, the taint mark, a task's counters, the transition table or a stored response", (t) => {
  const db = open(tmpDb(t));
  t.after(() => db.close());
  const a = taskIn(db, "ready"), b = taskIn(db, "draft");
  db.prepare("UPDATE task SET tainted = 1, risk = 'R2' WHERE id = ?").run(a.id);
  const ev = "(seq, type, actor, idempotency_key, payload_json, prev_hash, hash, at)", before = dump(db);
  const events = ["'1', 'x', 'x', 'new', '{}', '', 'new', 1", "99, 'x', 'x', (SELECT idempotency_key FROM event WHERE seq = 1), '{}', '', 'new', 1", "99, 'x', 'x', 'new', '{}', '', (SELECT hash FROM event WHERE seq = 1), 1"];
  const sqls = [
    ...events.flatMap((v) => [`INSERT OR REPLACE INTO event${ev} VALUES (${v})`, `REPLACE INTO event${ev} VALUES (${v})`, `INSERT INTO event${ev} VALUES (${v}) ON CONFLICT DO UPDATE SET type = 'x'`]),
    "UPDATE event SET type = 'x'", "UPDATE OR REPLACE event SET seq = 1 WHERE seq = 2", "DELETE FROM event",
    `INSERT OR REPLACE INTO task${NEW_TASK} VALUES ${row(a.id)}`, `INSERT INTO task${NEW_TASK} VALUES ${row(a.id)} ON CONFLICT DO UPDATE SET tainted = 0`,
    `UPDATE OR REPLACE task SET id = '${a.id}' WHERE id = '${b.id}'`, `UPDATE OR REPLACE task SET rowid = 1 WHERE id = '${b.id}'`, "DELETE FROM task",
    "UPDATE task SET tainted = 0", "UPDATE OR REPLACE task SET tainted = NULL",
    ...["version", "attempt", "review_round", "budget_micro_usd"].map((c) => `UPDATE OR REPLACE task SET ${c} = NULL`), "UPDATE task SET spec_json = '{\"a\":1}'", `UPDATE task SET parent_id = '${a.id}' WHERE id = '${b.id}'`,
    "INSERT INTO task_transition VALUES ('draft', 'merging')", "REPLACE INTO task_transition VALUES ('draft', 'ready')", "UPDATE task_transition SET to_state = 'merging' WHERE from_state = 'draft' AND to_state = 'ready'", "DELETE FROM task_transition",
    "INSERT OR REPLACE INTO idempotency SELECT key, request_sha256, '{}', created_at FROM idempotency LIMIT 1", "UPDATE idempotency SET response_json = '{}'",
  ];
  for (const sql of sqls) { assert.throws(() => db.exec(sql), /FW-E-|no such column: rowid|NOT NULL constraint failed/, sql); assert.equal(dump(db), before, sql); }
});

test("AC-8 extra-2: risk only goes up, taint only goes on, a task starts as a draft", (t) => {
  const db = open(tmpDb(t));
  t.after(() => db.close());
  const a = taskIn(db, "draft"), set = (sql: string) => db.prepare(`UPDATE task SET ${sql} WHERE id = ?`).run(a.id);
  set("risk = 'R2'"); set("tainted = 1"); set("risk = 'R2', tainted = 1");
  for (const r of ["R0", "R1"]) assert.throws(() => set(`risk = '${r}'`), /FW-E-RISK-LOWER/);
  assert.throws(() => set("tainted = 0"), /FW-E-TAINT/);
  set("risk = 'R3'");
  assert.throws(() => db.exec(`INSERT INTO task${NEW_TASK} VALUES ${row("x", "'ready', 'R0', 0")}`), /FW-E-CONFLICT/);
});

test("AC-8: taint reaches every descendant, at once and for later children", (t) => {
  const db = open(tmpDb(t));
  t.after(() => db.close());
  const add = (id: string, parent: string | null) => db.prepare(`INSERT INTO task(parent_id, ${NEW_TASK.slice(1)} VALUES (?, ${row(id).slice(1)}`).run(parent);
  for (const [id, p] of [["a", null], ["b", "a"], ["c", "b"], ["d", "c"], ["other", null]] as const) add(id, p);
  db.exec("UPDATE task SET tainted = 1 WHERE id = 'b'");
  add("e", "d"); add("f", "a");
  const tainted = db.prepare("SELECT id FROM task WHERE tainted = 1 ORDER BY id").all().map((r) => r.id);
  assert.deepEqual(tainted, ["b", "c", "d", "e"]);
});

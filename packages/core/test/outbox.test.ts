// W1-2c AC-4..AC-7: the outbox (DS-10 5.3 step 5, 5.5, O-03).
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { backoff, drainOutbox } from "../src/outbox/worker.ts";
import { recover } from "../src/usecases/recovery.ts";
import { transition } from "../src/usecases/tasks.ts";
import { assertConsistent, open, race, receive, taskIn, tmpDb, value } from "./helpers.ts";

type Db = ReturnType<typeof open>;
const rows = (db: Db) => db.prepare("SELECT * FROM outbox ORDER BY idempotency_key").all().map((r) => ({ ...r }));
/** A ready task moved to running with one outbox row per payload. */
function queue(db: Db, n = 1, key = `q-${Math.random()}`) {
  const t = taskIn(db, "ready");
  return value(transition(db, t.id, { from: "ready", to: "running", version: t.version, actor: "t", idempotencyKey: key,
    outbox: Array.from({ length: n }, (_, i) => ({ kind: "test.pr", payload: { n: i } })) }));
}

test("AC-4: a transition queues its outbox rows in the same transaction, once per key", (t) => {
  const db = open(tmpDb(t));
  queue(db, 2, "k");
  const [a, b] = rows(db), seq = db.prepare("SELECT max(seq) AS s FROM event").get()!.s;
  assert.deepEqual([a.status, a.attempts, a.event_seq, a.idempotency_key, a.payload_json], ["pending", 0, seq, "k#0", '{"n":0}']);
  assert.equal(b.idempotency_key, "k#1");
  const t2 = taskIn(db, "ready");
  const req = { from: "ready" as const, to: "running" as const, version: t2.version, actor: "t", idempotencyKey: "k2", outbox: [{ kind: "test.pr", payload: { n: 1.5 } }] };
  assert.equal(transition(db, t2.id, req).ok, false, "a payload the event chain cannot hold");
  assert.equal(transition(db, t2.id, { ...req, version: 99, outbox: [{ kind: "test.pr", payload: {} }] }).ok, false, "a refused transition");
  assert.equal(rows(db).length, 2, "a refused transition queues nothing");
  value(transition(db, t2.id, { ...req, outbox: [{ kind: "test.pr", payload: {} }] }));
  value(transition(db, t2.id, { ...req, outbox: [{ kind: "test.pr", payload: {} }] }));
  assert.equal(rows(db).length, 3, "a replayed key queues nothing more");
  assertConsistent(db);
  db.close();
});

test("AC-5: the worker sends due rows with their key and records sent", async (t) => {
  const db = open(tmpDb(t));
  queue(db, 1, "k");
  const got: unknown[] = [];
  assert.equal(await drainOutbox(db, { "test.pr": async (p, key) => { got.push([p, key]); return "pr-7"; } }), 1);
  assert.deepEqual(got, [[{ n: 0 }, "k#0"]]);
  assert.deepEqual([rows(db)[0].status, rows(db)[0].remote_ref], ["sent", "pr-7"]);
  assert.equal(await drainOutbox(db, {}), 0, "sent is final");
  db.close();
});

test("AC-5: a failure waits 1, 2, 4, 8 minutes ±20%; the 5th is dead with an event", async (t) => {
  const db = open(tmpDb(t));
  queue(db, 1, "f");
  let now = 1e15;
  const fail = { "test.pr": async () => { throw new Error("FW-E-RATE"); } }, row = () => rows(db).find((r) => r.idempotency_key === "f#0")!;
  for (let attempt = 1; attempt <= 4; attempt++) {
    assert.equal(await drainOutbox(db, fail, () => now), 1);
    const wait = Number(row().next_at) - now, base = 60_000 * 2 ** (attempt - 1);
    assert.deepEqual([row().status, row().attempts, row().last_error], ["pending", attempt, "FW-E-RATE"]);
    assert.ok(wait >= base * 0.8 && wait <= base * 1.2, `${attempt}: ${wait}`);
    assert.equal(await drainOutbox(db, fail, () => now + wait - 1), 0, "not due yet");
    now += wait;
  }
  assert.equal(await drainOutbox(db, {}, () => now), 1, "no sender for the kind is a failure too");
  assert.deepEqual([row().status, row().attempts], ["dead", 5]);
  const ev = db.prepare("SELECT type, payload_json FROM event ORDER BY seq DESC LIMIT 1").get()!;
  assert.deepEqual([ev.type, JSON.parse(String(ev.payload_json))], ["outbox.dead", { outbox_id: row().id, kind: "test.pr" }]);
  assert.deepEqual([backoff(1, 0), backoff(4, 1)], [48_000, 576_000]);
  assertConsistent(db);
  db.close();
});

test("AC-6 O-03: a worker killed after sending sends again after recovery; the receiver's key keeps one PR", async (t) => {
  const file = tmpDb(t), db = open(file), receiver = `${file}.recv`;
  writeFileSync(receiver, "");
  queue(db, 1, "k");
  assert.deepEqual(await race(file, [["die", receiver]]), ["SIGKILL"]);
  assert.equal(rows(db)[0].status, "sending");
  assert.equal(value(recover(db)).outbox, 1);
  const keys: string[] = [];
  await drainOutbox(db, { "test.pr": async (_p, key) => { keys.push(key); return receive(receiver, key); } });
  assert.deepEqual(keys, ["k#0"], "sent again with the same key");
  assert.equal(readFileSync(receiver, "utf8"), "pr-1 k#0\n", "the receiver kept the one PR the killed worker made");
  assert.deepEqual([rows(db)[0].status, rows(db)[0].remote_ref], ["sent", "pr-1"]);
  db.close();
});

test("AC-6: two workers draining the same 200 rows never send one twice", async (t) => {
  const file = tmpDb(t), db = open(file), receiver = `${file}.recv`;
  writeFileSync(receiver, "");
  queue(db, 200);
  const counts = await race(file, [["drain", "w1", receiver], ["drain", "w2", receiver]]) as number[];
  const lines = readFileSync(receiver, "utf8").trim().split("\n");
  assert.equal(new Set(lines.map((l) => l.split(" ")[1])).size, 200);
  assert.equal(lines.length, 200);
  assert.ok(counts[0] > 0 && counts[1] > 0, `both workers took rows: ${counts}`);
  assert.ok(rows(db).every((r) => r.status === "sent"));
  db.close();
});

test("AC-7: REPLACE, UPDATE and DELETE cannot resend, revive, hurry or rewrite an outbox row", async (t) => {
  const db = open(tmpDb(t));
  queue(db, 2, "k");
  await drainOutbox(db, { "test.pr": async (_p, key) => { if (key === "k#1") throw new Error("down"); } });
  const [{ id, event_seq }] = rows(db), before = JSON.stringify(rows(db));
  for (const sql of [
    `REPLACE INTO outbox VALUES ('${id}', ${event_seq}, 'test.pr', 'k#0', '{}', 'pending', 0, 0, NULL, NULL)`,
    `INSERT OR REPLACE INTO outbox VALUES ('${id}', ${event_seq}, 'test.pr', 'k#0', '{}', 'pending', 0, 0, NULL, NULL)`,
    `INSERT INTO outbox VALUES ('new', ${event_seq}, 'test.pr', 'k#0', '{}', 'pending', 0, 0, NULL, NULL)`,
    `INSERT INTO outbox VALUES ('new', ${event_seq}, 'test.pr', 'k#9', '{}', 'sent', 0, 0, NULL, NULL)`,
    `INSERT INTO outbox VALUES ('new', ${event_seq}, 'test.pr', 'k#9', '{}', 'pending', 3, 0, NULL, NULL)`,
    "UPDATE outbox SET status = 'pending'", "UPDATE outbox SET status = 'sending'", "UPDATE outbox SET attempts = 0 WHERE idempotency_key = 'k#1'",
    "UPDATE outbox SET next_at = 0 WHERE idempotency_key = 'k#1'", "UPDATE outbox SET remote_ref = 'other' WHERE idempotency_key = 'k#0'",
    "UPDATE outbox SET last_error = NULL WHERE idempotency_key = 'k#1'", "UPDATE outbox SET attempts = 5 WHERE idempotency_key = 'k#1'",
    "UPDATE outbox SET status = 'sending', attempts = 3 WHERE idempotency_key = 'k#1'",
    "UPDATE outbox SET payload_json = '{}'", "UPDATE outbox SET idempotency_key = 'x'", "UPDATE OR REPLACE outbox SET id = 'x'",
    "DELETE FROM outbox",
  ]) assert.throws(() => db.exec(sql), /FW-E-CONFLICT/, sql);
  assert.equal(JSON.stringify(rows(db)), before);
  db.close();
});

test("AC-7: tries only go up on a failure, a live row has fewer than 5 and a dead one exactly 5", async (t) => {
  const db = open(tmpDb(t));
  queue(db, 1, "k");
  for (const sql of [
    "UPDATE outbox SET status = 'sending', attempts = 1", // a claim is no try
    "UPDATE outbox SET status = 'sending'; UPDATE outbox SET status = 'sent', attempts = 1",
    "UPDATE outbox SET status = 'sending'; UPDATE outbox SET status = 'dead'",
  ]) {
    assert.throws(() => db.exec(`BEGIN; ${sql}`), /FW-E-CONFLICT/, sql);
    db.exec("ROLLBACK");
  }
  db.exec("BEGIN");
  for (let i = 0; i < 4; i++) db.exec("UPDATE outbox SET status = 'sending'; UPDATE outbox SET status = 'pending', attempts = attempts + 1");
  db.exec("UPDATE outbox SET status = 'sending'");
  assert.throws(() => db.exec("UPDATE outbox SET status = 'pending', attempts = 5"), /FW-E-CONFLICT/, "the 5th failure is dead");
  db.exec("ROLLBACK");
  assert.deepEqual({ ...rows(db)[0] }.status, "pending");
  db.close();
});

test("AC-5: a sender that throws something other than an Error still counts as a failure", async (t) => {
  const db = open(tmpDb(t));
  queue(db, 1, "k");
  assert.equal(await drainOutbox(db, { "test.pr": async () => { throw null; } }), 1);
  assert.deepEqual([rows(db)[0].status, rows(db)[0].attempts, rows(db)[0].last_error], ["pending", 1, "null"]);
  db.close();
});

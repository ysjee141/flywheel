// W1-2c AC-1..AC-3: leases and fencing (DS-10 5.6, plan 8.7, O-04, appendix E.4).
import assert from "node:assert/strict";
import { test } from "node:test";
import { acquireLeases, LEASE_MS, releaseLeases, renewLeases } from "../src/usecases/leases.ts";
import { open, race, taskIn, tmpDb, value } from "./helpers.ts";

const counter = (db: ReturnType<typeof open>, r: string) => db.prepare("SELECT value FROM fence_counter WHERE resource = ?").get(r)?.value;

test("AC-1: one holder per resource; expiry or release hands it over with a higher fence; all or none", (t) => {
  const db = open(tmpDb(t)), a = taskIn(db, "ready").id, b = taskIn(db, "ready").id;
  const [l1] = value(acquireLeases(db, a, ["merge:p"], 0));
  assert.deepEqual(l1, { resource: "merge:p", fence: 1, expires_at: LEASE_MS });
  assert.equal(acquireLeases(db, b, ["merge:p"], LEASE_MS - 1).ok, false, "held until it expires");
  assert.equal(value(acquireLeases(db, b, ["merge:p"], LEASE_MS))[0].fence, 2, "expired: the next task gets a higher fence");
  value(releaseLeases(db, b));
  assert.equal(value(acquireLeases(db, a, ["merge:p"], LEASE_MS + 1))[0].fence, 3, "released: the counter stays and goes on");
  const r = acquireLeases(db, b, ["path:p:x", "merge:p", "db:t"], LEASE_MS + 2);
  assert.deepEqual(r.ok ? r : { ok: r.ok, code: r.code }, { ok: false, code: "FW-E-CONFLICT" });
  assert.equal(counter(db, "db:t"), undefined, "nothing taken when one resource is held");
  const all = value(acquireLeases(db, b, ["path:p:x", "db:t", "db:t"], LEASE_MS + 2));
  assert.deepEqual(all.map((l) => l.resource), ["db:t", "path:p:x"], "key order, each once");
  db.close();
});

test("AC-2 O-04: after expiry and a new lease, the old fence can neither renew nor write", (t) => {
  const db = open(tmpDb(t)), a = taskIn(db, "ready").id, b = taskIn(db, "ready").id;
  const old = value(acquireLeases(db, a, ["db:x"], 0));
  assert.equal(value(renewLeases(db, a, old, 20_000))[0].expires_at, 20_000 + LEASE_MS, "renewed before expiry");
  assert.equal(renewLeases(db, a, old, 20_000 + LEASE_MS).ok, false, "not at or after expiry, even with no new holder");
  const fresh = value(acquireLeases(db, b, ["db:x"], 20_000 + LEASE_MS));
  const r = renewLeases(db, a, old, 20_000 + LEASE_MS + 1);
  assert.equal(r.ok || r.code, "FW-E-CONFLICT", "the old holder learns it lost the lease");
  assert.equal(renewLeases(db, b, fresh, 20_000 + LEASE_MS + 1).ok, true);
  // a receiver keeps the highest fence it has seen and refuses lower ones (plan 8.7 rule 4)
  let seen = 0;
  const write = (fence: number) => fence >= seen && (seen = fence, true);
  assert.equal(write(fresh[0].fence), true);
  assert.equal(write(old[0].fence), false);
  const [after] = value(acquireLeases(db, a, ["db:x"], 10 * LEASE_MS));
  assert.ok(after.fence > fresh[0].fence);
  db.close();
});

test("AC-3: REPLACE, UPDATE and DELETE cannot lower a fence or take a held lease", (t) => {
  const db = open(tmpDb(t)), a = taskIn(db, "ready").id, b = taskIn(db, "ready").id;
  value(acquireLeases(db, a, ["m"], 0));
  value(releaseLeases(db, a));
  value(acquireLeases(db, a, ["m"], 0));
  const rows = (table: string) => JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all());
  const counters = rows("fence_counter"), leases = rows("lease");
  for (const sql of [
    "REPLACE INTO fence_counter VALUES ('m', 1)", "INSERT OR REPLACE INTO fence_counter VALUES ('m', 1)",
    "INSERT INTO fence_counter VALUES ('m', 1) ON CONFLICT (resource) DO UPDATE SET value = 1",
    "UPDATE fence_counter SET value = 1", "UPDATE fence_counter SET value = value + 2", "UPDATE OR REPLACE fence_counter SET resource = 'n'",
    "DELETE FROM fence_counter", "INSERT INTO fence_counter VALUES ('new', 5)",
    `REPLACE INTO lease VALUES ('m', '${b}', 2, 9e15)`, `INSERT OR REPLACE INTO lease VALUES ('m', '${b}', 2, 9e15)`,
    `INSERT INTO lease VALUES ('m', '${b}', 2, 9e15) ON CONFLICT (resource) DO UPDATE SET task_id = excluded.task_id`,
    `UPDATE lease SET task_id = '${b}'`, "UPDATE lease SET fence = 1", "UPDATE OR REPLACE lease SET resource = 'z'",
  ]) assert.throws(() => db.exec(sql), /FW-E-CONFLICT|constraint/, sql);
  assert.equal(rows("lease"), leases);
  db.exec("DELETE FROM lease");
  assert.throws(() => db.exec("DELETE FROM fence_counter"), /FW-E-CONFLICT/, "no lease holds the counter now");
  assert.throws(() => db.exec(`INSERT INTO lease VALUES ('m', '${b}', 1, 9e15)`), /FW-E-CONFLICT/, "an old fence");
  assert.throws(() => db.exec(`INSERT INTO lease VALUES ('none', '${b}', 1, 9e15)`), /FW-E-CONFLICT|FOREIGN KEY/, "no counter");
  assert.equal(rows("fence_counter"), counters);
  db.close();
});

test("AC-3 appendix E.4: 50 processes lease one resource at once, 5 times; one wins each time", async (t) => {
  const file = tmpDb(t), db = open(file), id = taskIn(db, "ready").id;
  for (let round = 1; round <= 5; round++) {
    const won = await race(file, Array.from({ length: 50 }, () => ["lease", id]));
    assert.equal(won.filter((w) => w === 1).length, 1, `round ${round}: ${won}`);
    assert.equal(won.filter((w) => w === 0).length, 49);
    assert.equal(counter(db, "merge:p"), round);
    value(releaseLeases(db, id));
  }
  db.close();
});

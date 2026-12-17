// W1-2 AC-3..5: connection rules, migrations, single-writer lock (DS-10 5.1, 5.2, 6).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { openDb } from "../src/connect.ts";
import { acquireLock } from "../src/lock.ts";
import { migrate } from "../src/migrate.ts";

function tmp(t: TestContext) {
  const d = mkdtempSync(path.join(os.tmpdir(), "fw-db-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

function setup(t: TestContext, files: Record<string, string>) {
  const d = tmp(t), dir = path.join(d, "migrations");
  mkdirSync(dir);
  const write = (f: Record<string, string>) => { for (const [n, sql] of Object.entries(f)) writeFileSync(path.join(dir, n), sql); };
  write(files);
  const db = openDb(path.join(d, "state.db"));
  t.after(() => db.close());
  const tables = () => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map((r) => r.name);
  return { db, dir, write, tables };
}

const A = { "0001_a.sql": "CREATE TABLE a (id INTEGER PRIMARY KEY) STRICT;" };
const B = { "0002_b.sql": "CREATE TABLE b (a_id INTEGER NOT NULL REFERENCES a(id)) STRICT;" };

test("AC-3: openDb sets the four PRAGMAs", (t) => {
  const db = openDb(path.join(tmp(t), "state.db"));
  const get = (p: string) => Object.values(db.prepare(`PRAGMA ${p}`).get()!)[0];
  assert.deepEqual(["journal_mode", "foreign_keys", "busy_timeout", "synchronous"].map(get), ["wal", 1, 5000, 2]);
  db.close();
});

test("AC-3: openDb refuses a database that cannot use WAL", () => {
  assert.throws(() => openDb(":memory:"), /journal_mode is memory, not wal/);
});

test("AC-4: migrations run once, in order, and are recorded", (t) => {
  const { db, dir, write, tables } = setup(t, A);
  assert.deepEqual(migrate(db, dir), [1]);
  write(B);
  assert.deepEqual(migrate(db, dir), [2]);
  assert.deepEqual(migrate(db, dir), []);
  assert.deepEqual(tables(), ["a", "b", "schema_migrations"]);
  assert.throws(() => db.exec("INSERT INTO b VALUES (9)"), /FOREIGN KEY/);
  const rows = db.prepare("SELECT * FROM schema_migrations").all();
  assert.deepEqual(rows.map((r) => r.version), [1, 2]);
  for (const r of rows) { assert.match(String(r.sha256), /^[0-9a-f]{64}$/); assert.ok(Math.abs(Date.now() - Number(r.applied_at)) < 60_000); }
});

test("AC-4: a changed or missing applied file is refused before anything new runs", (t) => {
  const { db, dir, write, tables } = setup(t, A);
  migrate(db, dir);
  write({ "0001_a.sql": `${A["0001_a.sql"]} -- edited`, ...B });
  assert.throws(() => migrate(db, dir), /0001_a\.sql changed after it was applied/);
  for (const n of ["0001_a.sql", "0002_b.sql"]) rmSync(path.join(dir, n));
  assert.throws(() => migrate(db, dir), /migration 1 is applied but its file is missing/);
  assert.deepEqual(tables(), ["a", "schema_migrations"]);
});

test("AC-4: a gap, a duplicate number or another file name is refused", (t) => {
  for (const extra of ["0003_c.sql", "0001_z.sql", "0002-c.sql", "notes.txt"]) {
    const { db, dir, tables } = setup(t, { ...A, [extra]: "SELECT 1;" });
    assert.throws(() => migrate(db, dir), /expected 000\d_<name>\.sql/, extra);
    assert.deepEqual(tables(), [], extra);
  }
});

test("AC-4: a failed migration leaves nothing behind and can run again", (t) => {
  for (const bad of ["CREATE TABLE b (id INTEGER) STRICT; SELECT * FROM missing;", "CREATE TABLE b (id INTEGER) STRICT; COMMIT; SELECT 1;"]) {
    const { db, dir, write, tables } = setup(t, { ...A, "0002_b.sql": bad });
    assert.throws(() => migrate(db, dir), /migration 0002_b\.sql failed/);
    assert.deepEqual(tables(), ["a", "schema_migrations"], bad);
    write(B);
    assert.deepEqual(migrate(db, dir), [2]);
  }
});

/** Another process that takes the lock, drops the release function, collects garbage and waits. */
function holder(t: TestContext, file: string) {
  const code = `import { acquireLock } from ${JSON.stringify(path.join(import.meta.dirname, "../src/lock.ts"))};
    const got = acquireLock(${JSON.stringify(file)}) !== null; globalThis.gc(); console.log(got); if (got) setInterval(() => {}, 1000);`;
  const p = spawn(process.execPath, ["--expose-gc", "--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => p.kill("SIGKILL"));
  return { p, got: once(p.stdout, "data").then(([b]) => String(b).trim() === "true") };
}

test("AC-5: a second process is refused until the first one releases or dies", async (t) => {
  const file = path.join(tmp(t), "core.lock");
  const first = holder(t, file);
  assert.equal(await first.got, true);
  assert.equal(await holder(t, file).got, false);
  assert.equal(acquireLock(file), null);
  first.p.kill("SIGKILL");
  await once(first.p, "exit");
  const release = acquireLock(file);
  assert.ok(release);
  assert.equal(acquireLock(file), null, "also within one process");
  release();
  release();
  acquireLock(file)!();
});

test("AC-5: an error other than a held lock is not reported as one", (t) => {
  assert.throws(() => acquireLock(path.join(tmp(t), "missing", "core.lock")), /unable to open/);
  const notDb = path.join(tmp(t), "core.lock");
  writeFileSync(notDb, "not a database\n".repeat(100));
  assert.throws(() => acquireLock(notDb), /not a database/);
});

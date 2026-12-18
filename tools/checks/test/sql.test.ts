// W1-2b AC-7: the REPLACE checker (DS-10 5.2, O-07).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { sqlChecker } from "../sql/check.ts";

async function check(t: TestContext, text: string) {
  const d = mkdtempSync(path.join(os.tmpdir(), "fw-sql-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  writeFileSync(path.join(d, "a.sql"), text);
  const r = await sqlChecker.run(["a.sql"], d);
  assert.ok(r.ok);
  return r.value;
}

test("AC-7: every form of REPLACE is found, in any case and across lines", async (t) => {
  const bad = ["INSERT OR REPLACE INTO t VALUES (1)", "insert or\n  replace into t values (1)", "UPDATE OR REPLACE t SET a = 1", "REPLACE INTO t VALUES (1)", "CREATE TABLE t (a TEXT UNIQUE ON CONFLICT REPLACE)"];
  for (const sql of bad) assert.deepEqual((await check(t, `SELECT 1;\n${sql};`)).map((f) => [f.rule, f.line]), [["SQL-REPLACE", 2]], sql);
});

test("AC-7: other SQL and the replace function pass", async (t) => {
  for (const sql of ["INSERT INTO t VALUES (1) ON CONFLICT(a) DO UPDATE SET a = 1", "SELECT replace(a, 'x', 'y') FROM t", "CREATE OR REPLACE FUNCTION f() RETURNS int", "INSERT OR IGNORE INTO t VALUES (1)"])
    assert.deepEqual(await check(t, sql), [], sql);
});

test("AC-7: a second statement in a file gets its own fingerprint", async (t) => {
  const found = await check(t, "REPLACE INTO t VALUES (1);\nREPLACE INTO t VALUES (1);");
  assert.equal(new Set(found.map((f) => f.fingerprint)).size, 2);
});

test("AC-7: code and SQL files are checked, test folders are not", () => {
  for (const f of ["packages/db/migrations/0001_init.sql", "packages/core/src/a.ts", "x/a.mjs", "x/a.py", "latest/a.ts"]) assert.ok(sqlChecker.supports(f), f);
  for (const f of ["packages/core/test/a.ts", "test/a.sql", "docs/a.md"]) assert.ok(!sqlChecker.supports(f), f);
});

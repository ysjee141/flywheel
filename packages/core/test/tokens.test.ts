import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256 } from "../src/domain/event.ts";
import { issueToken, revokeToken, tokenTask } from "../src/usecases/tokens.ts";
import { open, taskIn, tmpDb, value } from "./helpers.ts";

test("AC-7: a token is 256 random bits kept only as its hash; a new one revokes the task's old one", (t) => {
  const db = open(tmpDb(t)), a = taskIn(db, "running"), b = taskIn(db, "running");
  const t1 = value(issueToken(db, a.id)), t2 = value(issueToken(db, a.id)), tb = value(issueToken(db, b.id));
  assert.equal(Buffer.from(t1, "base64url").length, 32);
  const rows = db.prepare("SELECT * FROM task_token").all();
  assert.ok(!JSON.stringify(rows).includes(t1) && !JSON.stringify(db.prepare("SELECT * FROM event").all()).includes(t1), "no token text in the database");
  assert.deepEqual([tokenTask(db, t1), tokenTask(db, t2), tokenTask(db, tb), tokenTask(db, "x")], [undefined, a.id, b.id, undefined]);
  value(revokeToken(db, a.id));
  assert.equal(tokenTask(db, t2), undefined);
  assert.deepEqual(issueToken(db, "tsk_none"), { ok: false, code: "FW-E-INPUT", message: "no task tsk_none" });
});

test("AC-7: REPLACE, UPDATE and DELETE cannot revive, move, rewrite or remove a token", (t) => {
  const db = open(tmpDb(t)), a = taskIn(db, "running"), b = taskIn(db, "running"), c = taskIn(db, "running"); // c has no token
  const old = value(issueToken(db, a.id)), live = value(issueToken(db, a.id));
  value(issueToken(db, b.id));
  const [h0, h1] = [sha256(old), sha256(live)], before = JSON.stringify(db.prepare("SELECT * FROM task_token ORDER BY token_sha256").all());
  for (const sql of [
    `REPLACE INTO task_token VALUES ('${h0}', '${c.id}', 1, NULL)`, // a used hash
    `INSERT OR REPLACE INTO task_token VALUES ('${h1}', '${b.id}', 1, NULL)`,
    `INSERT INTO task_token VALUES ('${"f".repeat(64)}', '${a.id}', 1, NULL)`, // a second live token
    `INSERT INTO task_token VALUES ('${"e".repeat(64)}', '${c.id}', 1, 2)`, // born revoked
    `UPDATE task_token SET revoked_at = NULL WHERE token_sha256 = '${h0}'`,
    `UPDATE task_token SET revoked_at = 5 WHERE token_sha256 = '${h0}'`,
    `UPDATE task_token SET task_id = '${c.id}', revoked_at = 9 WHERE token_sha256 = '${h1}'`,
    `UPDATE task_token SET token_sha256 = '${"d".repeat(64)}', revoked_at = 9 WHERE token_sha256 = '${h1}'`,
    `UPDATE task_token SET issued_at = 0, revoked_at = 9 WHERE token_sha256 = '${h1}'`,
    `UPDATE OR REPLACE task_token SET token_sha256 = '${h0}' WHERE token_sha256 = '${h1}'`,
    "DELETE FROM task_token",
  ]) assert.throws(() => db.exec(sql), /FW-E-CONFLICT/, sql);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM task_token ORDER BY token_sha256").all()), before);
  db.exec(`UPDATE task_token SET revoked_at = 9 WHERE token_sha256 = '${h1}'`); // revoking a live token is the one change
  assert.equal(tokenTask(db, live), undefined);
});

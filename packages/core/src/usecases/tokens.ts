// Task tokens (DS-10 5.8, plan 5.4.6 rule 1): 256 random bits, handed out once, kept only as a hash.
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { appendEvent, write } from "../adapters/sqlite/store.ts";
import { sha256 } from "../domain/event.ts";
import { FwError, type Result } from "../domain/task.ts";
import { newId } from "./tasks.ts";

/** A new token for the task's run; the task's earlier token stops working. */
export function issueToken(db: DatabaseSync, task: string, now = Date.now()): Result<string> {
  return write(db, () => {
    if (!db.prepare("SELECT 1 FROM task WHERE id = ?").get(task)) throw new FwError("FW-E-INPUT", `no task ${task}`);
    const token = randomBytes(32).toString("base64url");
    db.prepare("UPDATE task_token SET revoked_at = ? WHERE task_id = ? AND revoked_at IS NULL").run(now, task);
    db.prepare("INSERT INTO task_token(token_sha256, task_id, issued_at) VALUES (?, ?, ?)").run(sha256(token), task, now);
    appendEvent(db, newId("evk", now), { type: "agent.token_issued", actor: "fw-core", task_id: task, payload: {}, at: now });
    return token;
  });
}

export function revokeToken(db: DatabaseSync, task: string, now = Date.now()): Result<void> {
  return write(db, () => { db.prepare("UPDATE task_token SET revoked_at = ? WHERE task_id = ? AND revoked_at IS NULL").run(now, task); });
}

/** The task whose live token this is, or undefined. */
export function tokenTask(db: DatabaseSync, token: string): string | undefined {
  const r = db.prepare("SELECT task_id FROM task_token WHERE token_sha256 = ? AND revoked_at IS NULL").get(sha256(token));
  return r ? String(r.task_id) : undefined;
}

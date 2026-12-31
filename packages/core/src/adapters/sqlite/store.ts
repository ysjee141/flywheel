// Every SQL statement of the control plane's core tables (DS-10 4.1). The caller opens db with packages/db openDb and migrate.
import type { DatabaseSync } from "node:sqlite";
import { canonical, eventHash, GENESIS, sha256, type EventBody } from "../../domain/event.ts";
import { ERROR_CODES, FwError, type FwErrorCode, type Result, type TaskView, type TransitionRequest } from "../../domain/task.ts";

const SQLITE_BUSY = 5;
const BUSY_RETRIES = 3;

/** Runs fn in one write transaction. A rule's refusal rolls back and becomes a Result; anything else is thrown on. */
export function write<T>(db: DatabaseSync, fn: () => T): Result<T> {
  try {
    begin(db);
    const value = fn();
    db.exec("COMMIT");
    return { ok: true, value };
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    return refused(e);
  }
}

/** Runs fn in one write transaction, once per key: the same key and request returns the first value, the same key with
 *  another request is FW-E-CONFLICT. Only a success is recorded, so a refused call can be retried with its key. */
export function once<T>(db: DatabaseSync, key: string, request: unknown, fn: () => T): Result<T> {
  return write(db, () => {
    const hash = sha256(canonical(request));
    const seen = db.prepare("SELECT request_sha256, response_json FROM idempotency WHERE key = ?").get(key);
    if (seen && seen.request_sha256 !== hash) throw new FwError("FW-E-CONFLICT", `idempotency key ${key} was used for another request`);
    if (seen) return JSON.parse(String(seen.response_json)) as T;
    const value = fn();
    db.prepare("INSERT INTO idempotency(key, request_sha256, response_json, created_at) VALUES (?, ?, ?, ?)").run(key, hash, JSON.stringify(value), Date.now());
    return value;
  });
}

function begin(db: DatabaseSync) {
  for (let i = 0; ; i++) {
    try { return db.exec("BEGIN IMMEDIATE"); } catch (e) {
      if ((e as { errcode?: number }).errcode !== SQLITE_BUSY) throw e;
      if (i === BUSY_RETRIES) throw new FwError("FW-E-CONFLICT", "the database stayed locked");
    }
  }
}

export const TRIGGER_REFUSAL = "refused by a database trigger";

/** A rule's refusal becomes a Result; anything else is a fault and is thrown on. */
function refused(e: unknown): { ok: false; code: FwErrorCode; message: string } {
  if (e instanceof FwError) return { ok: false, code: e.code, message: e.message };
  // a trigger's RAISE message is the bare code
  const code = ERROR_CODES.find((c) => c === (e as Error).message);
  if (code) return { ok: false, code, message: TRIGGER_REFUSAL };
  throw e;
}

/** Returns the new event's seq. */
export function appendEvent(db: DatabaseSync, key: string, e: EventBody): number {
  const prev = String(db.prepare("SELECT hash FROM event ORDER BY seq DESC LIMIT 1").get()?.hash ?? GENESIS);
  return Number(db.prepare("INSERT INTO event(task_id, type, actor, idempotency_key, payload_json, prev_hash, hash, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(e.task_id, e.type, e.actor, key, canonical(e.payload), prev, eventHash(prev, e), e.at).lastInsertRowid);
}

export const hasEvent = (db: DatabaseSync, key: string) => db.prepare("SELECT 1 FROM event WHERE idempotency_key = ?").get(key) !== undefined;

export interface NewTask { id: string; project: string; plan_id?: string; kind: string; workflow: string; risk: string; budget_micro_usd?: number; spec_json: string; depends_on?: string[] }

export function insertTask(db: DatabaseSync, t: NewTask, at: number) {
  db.prepare(`INSERT INTO task(id, project_id, plan_id, kind, workflow_id, state, risk, tainted, budget_micro_usd, spec_json, attempt, review_round, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'draft', ?, 0, ?, ?, 0, 0, 1, ?, ?)`)
    .run(t.id, t.project, t.plan_id ?? null, t.kind, t.workflow, t.risk, t.budget_micro_usd ?? 0, t.spec_json, at, at);
  for (const d of new Set(t.depends_on)) {
    if (!db.prepare("SELECT 1 FROM task WHERE id = ?").get(d)) throw new FwError("FW-E-INPUT", `depends_on names no task: ${d}`);
    db.prepare("INSERT INTO task_dependency(task_id, depends_on) VALUES (?, ?)").run(t.id, d);
  }
}

/** False when the task is not in that state and version any more. */
export function updateState(db: DatabaseSync, id: string, r: TransitionRequest, at: number): boolean {
  return db.prepare("UPDATE task SET state = ?, resume_state = ?, attempt = attempt + ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND state = ?")
    .run(r.to, r.resumeState ?? null, r.retry ? 1 : 0, at, id, r.version, r.from).changes === 1;
}

export function readTask(db: DatabaseSync, id: string): TaskView | undefined {
  const row = db.prepare("SELECT id, state, resume_state, version FROM task WHERE id = ?").get(id);
  return row && { ...row } as unknown as TaskView;
}

export interface TaskRow extends TaskView { project_id: string; kind: string; risk: string; updated_at: number }
export const listTasks = (db: DatabaseSync): TaskRow[] =>
  db.prepare("SELECT id, project_id, kind, risk, state, resume_state, version, updated_at FROM task ORDER BY id").all().map((r) => ({ ...r }) as unknown as TaskRow);

export interface EventRow { seq: number; type: string; actor: string; at: number; payload: unknown }
export const taskEvents = (db: DatabaseSync, task: string): EventRow[] =>
  db.prepare("SELECT seq, type, actor, at, payload_json FROM event WHERE task_id = ? ORDER BY seq").all(task)
    .map((r) => ({ seq: Number(r.seq), type: String(r.type), actor: String(r.actor), at: Number(r.at), payload: JSON.parse(String(r.payload_json)) }));

/** The seq of the first event that breaks the chain, or null. A cut-off tail is found only by the exported daily hash. */
export function firstBrokenEvent(db: DatabaseSync): number | null {
  let prev = GENESIS;
  for (const r of db.prepare("SELECT * FROM event ORDER BY seq").iterate()) {
    let payload;
    try { payload = JSON.parse(String(r.payload_json)); } catch { return Number(r.seq); }
    const body = { type: String(r.type), actor: String(r.actor), task_id: r.task_id as string | null, payload, at: Number(r.at) };
    if (r.prev_hash !== prev || r.hash !== eventHash(prev, body)) return Number(r.seq);
    prev = String(r.hash);
  }
  return null;
}

export function insertOutbox(db: DatabaseSync, row: { id: string; event_seq: number; kind: string; key: string; payload: unknown }, at: number) {
  db.prepare("INSERT INTO outbox(id, event_seq, kind, idempotency_key, payload_json, status, attempts, next_at) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)")
    .run(row.id, row.event_seq, row.kind, row.key, canonical(row.payload), at);
}

export interface OutboxRow { id: string; kind: string; idempotency_key: string; payload_json: string; attempts: number }

/** Takes the next due row for this worker; undefined when none is due. Another worker never gets the same row. */
export function claimOutbox(db: DatabaseSync, now: number): OutboxRow | undefined {
  for (const r of db.prepare("SELECT id FROM outbox WHERE status = 'pending' AND next_at <= ? ORDER BY next_at, id").iterate(now))
    if (db.prepare("UPDATE outbox SET status = 'sending' WHERE id = ? AND status = 'pending'").run(String(r.id)).changes === 1)
      return { ...db.prepare("SELECT id, kind, idempotency_key, payload_json, attempts FROM outbox WHERE id = ?").get(String(r.id)) } as unknown as OutboxRow;
  return undefined;
}

export function finishOutbox(db: DatabaseSync, id: string, status: "sent" | "pending" | "dead", f: { attempts: number; next_at?: number; remote_ref?: string | null; last_error?: string | null }) {
  db.prepare("UPDATE outbox SET status = ?, attempts = ?, next_at = coalesce(?, next_at), remote_ref = ?, last_error = ? WHERE id = ? AND status = 'sending'")
    .run(status, f.attempts, f.next_at ?? null, f.remote_ref ?? null, f.last_error ?? null, id);
}

export interface Lease { resource: string; fence: number; expires_at: number }

/** Undefined when another task holds a lease on resource that has not expired. */
export function insertLease(db: DatabaseSync, task: string, resource: string, now: number, expires: number): Lease | undefined {
  db.prepare("DELETE FROM lease WHERE resource = ? AND expires_at <= ?").run(resource, now);
  if (db.prepare("SELECT 1 FROM lease WHERE resource = ?").get(resource)) return undefined;
  if (db.prepare("UPDATE fence_counter SET value = value + 1 WHERE resource = ?").run(resource).changes === 0)
    db.prepare("INSERT INTO fence_counter(resource, value) VALUES (?, 1)").run(resource);
  db.prepare("INSERT INTO lease(resource, task_id, fence, expires_at) SELECT resource, ?, value, ? FROM fence_counter WHERE resource = ?").run(task, expires, resource);
  return { resource, fence: Number(db.prepare("SELECT value FROM fence_counter WHERE resource = ?").get(resource)!.value), expires_at: expires };
}

/** False when the lease expired or another task took it over with a newer fence. */
export function extendLease(db: DatabaseSync, task: string, l: Lease, now: number, expires: number): boolean {
  return db.prepare("UPDATE lease SET expires_at = ? WHERE resource = ? AND task_id = ? AND fence = ? AND expires_at > ?")
    .run(expires, l.resource, task, l.fence, now).changes === 1;
}

export const deleteLeases = (db: DatabaseSync, task: string) => db.prepare("DELETE FROM lease WHERE task_id = ?").run(task);

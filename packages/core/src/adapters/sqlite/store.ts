// Every SQL statement of the control plane's core tables (DS-10 4.1). The caller opens db with packages/db openDb and migrate.
import type { DatabaseSync } from "node:sqlite";
import { canonical, eventHash, GENESIS, sha256, type EventBody } from "../../domain/event.ts";
import { ERROR_CODES, FwError, type FwErrorCode, type Result, type TaskView, type TransitionRequest } from "../../domain/task.ts";

const SQLITE_BUSY = 5;
const BUSY_RETRIES = 3;

/** Runs fn in one write transaction, once per key: the same key and request returns the first value, the same key with
 *  another request is FW-E-CONFLICT. Only a success is recorded, so a refused call can be retried with its key. */
export function once<T>(db: DatabaseSync, key: string, request: unknown, fn: () => T): Result<T> {
  try {
    const hash = sha256(canonical(request));
    begin(db);
    const seen = db.prepare("SELECT request_sha256, response_json FROM idempotency WHERE key = ?").get(key);
    if (seen && seen.request_sha256 !== hash) throw new FwError("FW-E-CONFLICT", `idempotency key ${key} was used for another request`);
    const value = seen ? JSON.parse(String(seen.response_json)) as T : fn();
    if (!seen) db.prepare("INSERT INTO idempotency(key, request_sha256, response_json, created_at) VALUES (?, ?, ?, ?)").run(key, hash, JSON.stringify(value), Date.now());
    db.exec("COMMIT");
    return { ok: true, value };
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    return refused(e);
  }
}

function begin(db: DatabaseSync) {
  for (let i = 0; ; i++) {
    try { return db.exec("BEGIN IMMEDIATE"); } catch (e) {
      if ((e as { errcode?: number }).errcode !== SQLITE_BUSY) throw e;
      if (i === BUSY_RETRIES) throw new FwError("FW-E-CONFLICT", "the database stayed locked");
    }
  }
}

/** A rule's refusal becomes a Result; anything else is a fault and is thrown on. */
function refused(e: unknown): { ok: false; code: FwErrorCode; message: string } {
  if (e instanceof FwError) return { ok: false, code: e.code, message: e.message };
  // a trigger's RAISE message is the bare code
  const code = ERROR_CODES.find((c) => c === (e as Error).message);
  if (code) return { ok: false, code, message: "refused by a database trigger" };
  throw e;
}

export function appendEvent(db: DatabaseSync, key: string, e: EventBody) {
  const prev = String(db.prepare("SELECT hash FROM event ORDER BY seq DESC LIMIT 1").get()?.hash ?? GENESIS);
  db.prepare("INSERT INTO event(task_id, type, actor, idempotency_key, payload_json, prev_hash, hash, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(e.task_id, e.type, e.actor, key, canonical(e.payload), prev, eventHash(prev, e), e.at);
}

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
  return db.prepare("UPDATE task SET state = ?, resume_state = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND state = ?")
    .run(r.to, r.resumeState ?? null, at, id, r.version, r.from).changes === 1;
}

export function readTask(db: DatabaseSync, id: string): TaskView | undefined {
  const row = db.prepare("SELECT id, state, resume_state, version FROM task WHERE id = ?").get(id);
  return row && { ...row } as unknown as TaskView;
}

/** The seq of the first event that breaks the chain, or null. A cut-off tail is found only by the exported daily hash. */
export function firstBrokenEvent(db: DatabaseSync): number | null {
  let prev = GENESIS;
  for (const r of db.prepare("SELECT * FROM event ORDER BY seq").iterate()) {
    const body = { type: String(r.type), actor: String(r.actor), task_id: r.task_id as string | null, payload: JSON.parse(String(r.payload_json)), at: Number(r.at) };
    if (r.prev_hash !== prev || r.hash !== eventHash(prev, body)) return Number(r.seq);
    prev = String(r.hash);
  }
  return null;
}

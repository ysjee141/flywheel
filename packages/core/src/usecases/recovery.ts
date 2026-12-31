// Start-up recovery (DS-10 5.7, plan 8.8). Steps 2 (vault links) and 6 (merging tasks) and the approval half of
// step 4 belong to DS-15, the Executor and gateway.ts. Restarting verifying and reviewing runs belongs to the code that runs tasks.
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { firstBrokenEvent, write } from "../adapters/sqlite/store.ts";
import type { Result } from "../domain/task.ts";
import { transition } from "./tasks.ts";

export const IDEMPOTENCY_DAYS = 30;

/** Linux: the process start time in clock ticks after boot, field 22 of /proc/<pid>/stat; null when there is no such process. */
export function processStart(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
  } catch { return null; }
}

export interface Recovery {
  /** The database failed quick_check or the event chain; nothing was written. */
  readonly: boolean;
  brokenEvent: number | null;
  /** running tasks whose process is gone, now ready with one more attempt. */
  requeued: string[];
  /** verifying and reviewing tasks to start again in the same state with a new run ID. */
  restart: string[];
  leases: number;
  outbox: number;
  idempotency: number;
}

export function recover(db: DatabaseSync, now = Date.now(), started: (pid: number) => number | null = processStart): Result<Recovery> {
  const check = db.prepare("PRAGMA quick_check").all().map((r) => Object.values(r)[0]);
  const brokenEvent = firstBrokenEvent(db), none = { requeued: [], restart: [], leases: 0, outbox: 0, idempotency: 0 };
  if (check.join() !== "ok" || brokenEvent !== null) return { ok: true, value: { readonly: true, brokenEvent, ...none } };
  const requeued: string[] = [];
  for (const t of db.prepare("SELECT id, version, pid, pid_started_at FROM task WHERE state = 'running' ORDER BY id").all()) {
    // an unknown start time cannot rule out a reused PID, so it counts as gone
    if (t.pid !== null && t.pid_started_at !== null && started(Number(t.pid)) === t.pid_started_at) continue;
    const r = transition(db, String(t.id), { from: "running", to: "ready", version: Number(t.version), actor: "fw-core", retry: true,
      idempotencyKey: `recover:${t.id}:${t.version}`, payload: { reason: "process_gone" } });
    if (!r.ok) return r;
    requeued.push(String(t.id));
  }
  const restart = db.prepare("SELECT id FROM task WHERE state IN ('verifying','reviewing') ORDER BY id").all().map((r) => String(r.id));
  return write(db, () => ({ readonly: false, brokenEvent, requeued, restart,
    leases: Number(db.prepare("DELETE FROM lease WHERE expires_at <= ?").run(now).changes),
    outbox: Number(db.prepare("UPDATE outbox SET status = 'pending' WHERE status = 'sending'").run().changes),
    idempotency: Number(db.prepare("DELETE FROM idempotency WHERE created_at < ?").run(now - IDEMPOTENCY_DAYS * 86_400_000).changes) }));
}

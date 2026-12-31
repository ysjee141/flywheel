// SQL of the approval table (DS-10 5.9, appendix D.2). Call the writes inside write() of store.ts.
import type { DatabaseSync } from "node:sqlite";

export interface NewApproval {
  id: string; task_id: string; task_version: number; action: string; payload_json: string; payload_hash: string;
  view_json: string; nonce: string; requested_at: number; expires_at: number;
}
export interface ApprovalRow extends NewApproval { status: "pending" | "approved" }
export type Decision = { status: "expired" } | { status: "denied"; decided_at: number; decided_by: string }
  | { status: "approved"; decided_at: number; decided_by: string; credential_id: string; signature: string };

export function insertApproval(db: DatabaseSync, a: NewApproval) {
  db.prepare(`INSERT INTO approval(id, task_id, task_version, action, payload_json, payload_hash, view_json, nonce, status, requested_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
    .run(a.id, a.task_id, a.task_version, a.action, a.payload_json, a.payload_hash, a.view_json, a.nonce, a.requested_at, a.expires_at);
}

/** Requests that can still change, oldest ID first. */
export const openApprovals = (db: DatabaseSync): ApprovalRow[] =>
  db.prepare("SELECT * FROM approval WHERE status IN ('pending','approved') ORDER BY id").all().map((r) => ({ ...r }) as unknown as ApprovalRow);

/** Requests made since then, whatever became of them; of one task when given. */
export const countApprovals = (db: DatabaseSync, since: number, task: string | null = null): number =>
  Number(db.prepare("SELECT count(*) AS n FROM approval WHERE requested_at >= ? AND task_id = coalesce(?, task_id)").get(since, task)!.n);

/** False when the request is no longer in the state it was read in. */
export function decideApproval(db: DatabaseSync, a: ApprovalRow, d: Decision): boolean {
  if (d.status === "expired") return db.prepare("UPDATE approval SET status = 'expired' WHERE id = ? AND status = ?").run(a.id, a.status).changes === 1;
  const signed = d.status === "approved" ? d : { credential_id: null, signature: null };
  return db.prepare("UPDATE approval SET status = ?, decided_at = ?, decided_by = ?, credential_id = ?, signature = ? WHERE id = ? AND status = ?")
    .run(d.status, d.decided_at, d.decided_by, signed.credential_id, signed.signature, a.id, a.status).changes === 1;
}

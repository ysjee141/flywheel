// Leases and fencing (DS-10 5.6, plan 8.7). The 20-second renewal timer belongs to the code that runs the task.
import type { DatabaseSync } from "node:sqlite";
import { deleteLeases, extendLease, insertLease, write, type Lease } from "../adapters/sqlite/store.ts";
import { FwError, type Result } from "../domain/task.ts";

export const LEASE_MS = 60_000;
export type { Lease };

/** All of resources or none, taken in key order so two tasks never wait on each other. */
export function acquireLeases(db: DatabaseSync, task: string, resources: string[], now = Date.now()): Result<Lease[]> {
  return write(db, () => [...new Set(resources)].sort().map((r) => {
    const l = insertLease(db, task, r, now, now + LEASE_MS);
    if (!l) throw new FwError("FW-E-CONFLICT", `${r} is leased to another task`);
    return l;
  }));
}

/** FW-E-CONFLICT, and nothing renewed, once any lease expired or has a newer fence: the task must stop writing (plan 8.7 rule 4). */
export function renewLeases(db: DatabaseSync, task: string, leases: Lease[], now = Date.now()): Result<Lease[]> {
  return write(db, () => leases.map((l) => {
    if (!extendLease(db, task, l, now, now + LEASE_MS)) throw new FwError("FW-E-CONFLICT", `lease on ${l.resource} with fence ${l.fence} is lost`);
    return { ...l, expires_at: now + LEASE_MS };
  }));
}

export function releaseLeases(db: DatabaseSync, task: string): Result<void> {
  return write(db, () => { deleteLeases(db, task); });
}

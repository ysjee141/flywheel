// Single-writer lock (DS-10 5.1). Node has no flock, so a SQLite file holds an exclusive transaction: the OS drops it
// when the process dies, and a child process does not inherit it.
import { DatabaseSync } from "node:sqlite";

const SQLITE_BUSY = 5;
// a garbage-collected connection would drop the lock
const held = new Set<DatabaseSync>();

/** Returns the release function, or null when another holder has the lock. */
export function acquireLock(file: string): (() => void) | null {
  const db = new DatabaseSync(file, { timeout: 0 });
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (e) {
    db.close();
    if ((e as { errcode?: number }).errcode === SQLITE_BUSY) return null;
    throw e;
  }
  held.add(db);
  return () => { if (held.delete(db)) db.close(); };
}

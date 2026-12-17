// The one way to open state.db (DS-10 5.2).
import { DatabaseSync } from "node:sqlite";

// busy_timeout first: switching to WAL can itself wait for a lock
const PRAGMAS = [["busy_timeout", "5000", 5000], ["journal_mode", "WAL", "wal"], ["foreign_keys", "ON", 1], ["synchronous", "FULL", 2]] as const;

export function openDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    for (const [name, value, want] of PRAGMAS) {
      db.exec(`PRAGMA ${name} = ${value}`);
      // SQLite ignores a PRAGMA it cannot apply, so read it back
      const got = Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0];
      if (got !== want) throw new Error(`PRAGMA ${name} is ${got}, not ${want}: ${file}`);
    }
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

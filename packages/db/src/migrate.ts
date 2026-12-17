// Numbered SQL files, applied once each (DS-10 6). There is no down migration.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { constants, type DatabaseSync } from "node:sqlite";

interface Migration { version: number; name: string; sql: string; sha256: string }

function readMigrations(dir: string): Migration[] {
  return readdirSync(dir).sort().map((name, i) => {
    const version = Number(/^(\d{4})_[a-z0-9_]+\.sql$/.exec(name)?.[1]);
    if (version !== i + 1) throw new Error(`migration ${name}: expected ${String(i + 1).padStart(4, "0")}_<name>.sql`);
    const bytes = readFileSync(path.join(dir, name));
    return { version, name, sql: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex") };
  });
}

function apply(db: DatabaseSync, m: Migration) {
  db.exec("BEGIN IMMEDIATE");
  try {
    // a COMMIT inside the file would leave half a migration behind
    db.setAuthorizer((action) => (action === constants.SQLITE_TRANSACTION ? constants.SQLITE_DENY : constants.SQLITE_OK));
    try { db.exec(m.sql); } finally { db.setAuthorizer(null); }
    db.prepare("INSERT INTO schema_migrations(version, applied_at, sha256) VALUES (?, ?, ?)").run(m.version, Date.now(), m.sha256);
    db.exec("COMMIT");
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw new Error(`migration ${m.name} failed: ${(e as Error).message}`, { cause: e });
  }
}

/** Applies the files in dir that db does not have yet and returns their versions. Refuses a changed or missing applied file. */
export function migrate(db: DatabaseSync, dir: string): number[] {
  const files = readMigrations(dir);
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL, sha256 TEXT NOT NULL) STRICT");
  const applied = db.prepare("SELECT version, sha256 FROM schema_migrations ORDER BY version").all();
  for (const a of applied) {
    const f = files[Number(a.version) - 1];
    if (!f) throw new Error(`migration ${a.version} is applied but its file is missing`);
    if (f.sha256 !== a.sha256) throw new Error(`migration ${f.name} changed after it was applied`);
  }
  const pending = files.slice(applied.length);
  for (const m of pending) apply(db, m);
  return pending.map((m) => m.version);
}

// fw-core (DS-10 5.1): the single writer of $FW_DATA/state.db. Exit codes as plan 10.12 rule 1: 2 input, 4 already
// running, 70 internal.
import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDb } from "../../../packages/db/src/connect.ts";
import { acquireLock } from "../../../packages/db/src/lock.ts";
import { migrate } from "../../../packages/db/src/migrate.ts";
import { startControlSocket } from "../../../packages/core/src/adapters/socket/control-server.ts";
import { drainOutbox, type Sender } from "../../../packages/core/src/outbox/worker.ts";
import { syncApprovals } from "../../../packages/core/src/usecases/gateway.ts";
import { recover } from "../../../packages/core/src/usecases/recovery.ts";

const LOOP_MS = 1000;
// no kind has a sender yet: a row of a kind without one counts as a failed send (DS-10 5.5)
const SENDERS: Record<string, Sender> = {};

function die(code: number, message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

/** $FW_DATA/run, 0700. A link or a file in its place is refused. */
function runDir(data: string): string {
  const dir = path.join(data, "run");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error(`${dir} is not a directory`);
  chmodSync(dir, 0o700);
  return dir;
}

/** Syncs approvals and drains the outbox every LOOP_MS until stop(), which waits for a send in flight. The first sync is
 *  done when this returns (DS-10 5.7 step 4). */
function startLoop(db: DatabaseSync, approvals: string): () => Promise<void> {
  let timer: NodeJS.Timeout | undefined, stopping = false, draining = Promise.resolve();
  const work = async () => {
    for (const e of syncApprovals(db, approvals)) process.stderr.write(`approval ${e}\n`);
    await drainOutbox(db, SENDERS);
  };
  const loop = () => {
    draining = work().catch((e: unknown) => void process.stderr.write(`loop: ${(e as Error | null)?.message}\n`))
      .then(() => { if (!stopping) timer = setTimeout(loop, LOOP_MS); });
  };
  loop();
  return () => { stopping = true; clearTimeout(timer); return draining; };
}

async function main() {
  const data = process.env.FW_DATA;
  if (!data || !path.isAbsolute(data)) die(2, "FW-E-INPUT: set FW_DATA to an absolute path");
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const release = acquireLock(path.join(data, "core.lock"));
  if (!release) die(4, "FW-E-CONFLICT: fw-core is already running");
  const db = openDb(path.join(data, "state.db"));
  migrate(db, path.join(import.meta.dirname, "../../../packages/db/migrations"));
  const r = recover(db);
  if (!r.ok) throw new Error(`recovery failed: ${r.code} ${r.message}`);
  const readonly = r.value.readonly;
  const run = runDir(data);
  const sock = await startControlSocket({ db, path: path.join(run, "control.sock"), readonly });
  const stopLoop = readonly ? async () => {} : startLoop(db, path.join(run, "approvals"));
  const stop = async () => {
    await Promise.all([sock.close(), stopLoop()]); // a send in flight finishes before the database closes
    db.close();
    release();
    process.exit(0);
  };
  process.once("SIGTERM", stop).once("SIGINT", stop);
  process.stdout.write(`${JSON.stringify({ ready: sock.path, readonly, recovery: r.value })}\n`);
}

main().catch((e: unknown) => die(70, `fw-core: ${(e as Error | null)?.message}`));

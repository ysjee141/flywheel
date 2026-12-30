// Run by leases.test.ts and outbox.test.ts. Waits for "go" so all children start together, then:
// `lease <task>`: tries to lease merge:p and reports 1 or 0. `drain <name> <receiver>`: sends due rows, writing
// "<name> <key>" to the receiver file. `die <receiver>`: sends one row to the fake receiver (helpers.ts receive) and is
// killed before it records sent.
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { drainOutbox } from "../src/outbox/worker.ts";
import { acquireLeases } from "../src/usecases/leases.ts";
import { open, receive } from "./helpers.ts";

const [file, mode, a, b] = process.argv.slice(2);
const db = open(file);
process.once("message", async () => {
  if (mode === "lease") return process.send!(acquireLeases(db, a, ["merge:p"]).ok ? 1 : 0);
  if (mode === "drain") return process.send!(await drainOutbox(db, { "test.pr": async (_p, key) => { appendFileSync(b, `${a} ${key}\n`); await sleep(1); } }));
  await drainOutbox(db, { "test.pr": async (_p, key) => { receive(a, key); process.kill(process.pid, "SIGKILL"); } });
});
process.send!("ready");

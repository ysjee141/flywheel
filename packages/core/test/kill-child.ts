// Run by kill.test.ts. `at <point>`: does one call and kills itself there. `loop`: transitions until it is killed.
import { writeSync } from "node:fs";
import { createTask, transition } from "../src/usecases/tasks.ts";
import { open, SPEC, value } from "./helpers.ts";

const [file, point, arg] = process.argv.slice(2);
const db = open(file);
const die = () => { process.kill(process.pid, "SIGKILL"); return 0; };

if (point === "loop") {
  let t = JSON.parse(arg);
  for (let i = 0; ; i++) {
    t = value(transition(db, t.id, { from: t.state, to: t.state === "ready" ? "running" : "ready", version: t.version, actor: "t", idempotencyKey: `v${t.version}` }));
    writeSync(1, `${t.version}\n`);
  }
}
db.function("die", die);
// TEMP triggers belong to this connection only
const after: Record<string, string> = { update: "UPDATE ON main.task", insert: "INSERT ON main.task", event: "INSERT ON main.event", key: "INSERT ON main.idempotency" };
if (after[point]) db.exec(`CREATE TEMP TRIGGER die_here AFTER ${after[point]} BEGIN SELECT die(); END`);
if (point === "before") die();
const req = JSON.parse(arg);
if (req) transition(db, req.id, req.request); else createTask(db, SPEC, "t", "create");
die();

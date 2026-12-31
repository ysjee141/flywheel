import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { openDb } from "../../../packages/db/src/connect.ts";
import { proposeApproval } from "../../../packages/core/src/usecases/gateway.ts";
import { transition } from "../../../packages/core/src/usecases/tasks.ts";
import { tmpData, startCore } from "./start.ts";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const SPEC = "schema: 1\nproject: flywheel\ngoal: Ten characters or more\nrisk: R0\nkind: docs\nworkflow: project.docs/write\n"
  + "acceptance:\n  - { id: AC-1, given: g, when: w, then: t, verify: { kind: manual, ref: r } }\n";
const CLI = path.join(import.meta.dirname, "../../cli/src/main.ts");
const fw = (data: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: { FW_DATA: data }, encoding: "utf8" });

test("AC-1: a second fw-core exits with code 4 and the first keeps answering (extra-1)", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t), first = await startCore(t, { FW_DATA: data });
  assert.equal(JSON.parse(first.stdout).readonly, false);
  const second = await startCore(t, { FW_DATA: data });
  assert.equal(await second.exit, 4);
  assert.match(second.stderr, /FW-E-CONFLICT/);
  assert.equal(fw(data, "status").status, 0);
  first.child.kill("SIGTERM");
  assert.equal(await first.exit, 0);
  assert.equal(existsSync(path.join(data, "run/control.sock")), false);
  const third = await startCore(t, { FW_DATA: data }); // the lock went with the first process
  assert.equal(JSON.parse(third.stdout).readonly, false);
});

test("AC-2: run/ is 0700 even when it was there with another mode, and a link in its place is refused", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t);
  mkdirSync(path.join(data, "run"), { recursive: true, mode: 0o755 });
  const core = await startCore(t, { FW_DATA: data });
  assert.equal(statSync(path.join(data, "run")).mode & 0o777, 0o700);
  assert.equal(statSync(path.join(data, "run/control.sock")).mode & 0o777, 0o600);
  core.child.kill("SIGTERM");
  await core.exit;
  const linked = tmpData(t), other = tmpData(t);
  mkdirSync(linked, { recursive: true });
  mkdirSync(other, { recursive: true });
  symlinkSync(other, path.join(linked, "run"));
  const refused = await startCore(t, { FW_DATA: linked });
  assert.equal(await refused.exit, 70);
  assert.match(refused.stderr, /not a directory/);
});

test("AC-2: FW_DATA unset or relative exits with code 2", { timeout: 20_000 }, async (t) => {
  for (const FW_DATA of [undefined, "relative/data"]) assert.equal(await (await startCore(t, { FW_DATA })).exit, 2);
});

test("AC-6: a broken event chain starts fw-core read-only: reads work, writes are refused", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t);
  const core = await startCore(t, { FW_DATA: data });
  const spec = path.join(data, "t.yaml");
  writeFileSync(spec, SPEC);
  const id = fw(data, "task", "create", "--file", spec).stdout.split(" ")[0];
  core.child.kill("SIGTERM");
  await core.exit;
  const db = openDb(path.join(data, "state.db"));
  // a queued send: a running worker would claim it before fw-core reports ready
  transition(db, id, { from: "draft", to: "ready", version: 1, actor: "t", idempotencyKey: "k1", outbox: [{ kind: "notify.discord", payload: {} }] });
  db.exec("DROP TRIGGER event_no_update; UPDATE event SET actor = 'forged' WHERE seq = 1");
  proposeApproval(db, id, { action: "policy.change", target: "p", artifact: Buffer.from("a"), view: { what: "w", why: "y", undo: "u", risk: "r" } }, 1);
  const ro = await startCore(t, { FW_DATA: data });
  assert.equal(JSON.parse(ro.stdout).readonly, true);
  assert.deepEqual({ ...db.prepare("SELECT status, attempts FROM outbox").get() }, { status: "pending", attempts: 0 });
  assert.equal(db.prepare("SELECT status FROM approval").get()!.status, "pending", "an expired request is left alone too");
  db.close();
  assert.equal(fw(data, "status").status, 0);
  const r = fw(data, "task", "create", "--file", spec);
  assert.deepEqual([r.status, r.stderr.startsWith("FW-E-READONLY")], [3, true]);
});

test("AC-8: fw-core settles approvals before it reports ready, then follows them while it runs", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t), first = await startCore(t, { FW_DATA: data }), db = openDb(path.join(data, "state.db"));
  t.after(() => db.close());
  const spec = path.join(data, "t.yaml"), ask = (target: string, now?: number) => {
    const r = proposeApproval(db, id, { action: "policy.change", target, artifact: Buffer.from("a"), view: { what: "w", why: "y", undo: "u", risk: "r" } }, now);
    assert.ok(r.ok);
    return r.value.id;
  };
  writeFileSync(spec, SPEC);
  const id = fw(data, "task", "create", "--file", spec).stdout.split(" ")[0];
  first.child.kill("SIGTERM");
  await first.exit;
  const old = ask("old", 1), kept = ask("kept"), file = (a: string) => path.join(data, "run/approvals", a, "payload.json");
  await startCore(t, { FW_DATA: data });
  assert.equal(db.prepare("SELECT status FROM approval WHERE id = ?").get(old)!.status, "expired");
  assert.ok(existsSync(file(kept)));
  const live = ask("live");
  while (!existsSync(file(live))) await sleep(20); // the test's own time limit ends this
});

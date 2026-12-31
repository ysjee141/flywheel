import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { startControlSocket } from "../src/adapters/socket/control-server.ts";
import { frame, Framer, MAX_MESSAGE } from "../src/adapters/socket/protocol.ts";
import { open, SPEC, taskIn, tmpDb } from "./helpers.ts";

async function setup(t: TestContext, readonly = false) {
  const db = open(tmpDb(t)), dir = mkdtempSync(path.join(os.tmpdir(), "fw-ctl-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sock = await startControlSocket({ db, path: path.join(dir, "control.sock"), readonly });
  t.after(() => sock.close());
  return { db, sock };
}

/** Sends raw bytes and resolves with the first response, or null when the core hangs up first. */
function send(p: string, bytes: Buffer): Promise<Record<string, unknown> | null> {
  return new Promise((res) => {
    const c = net.connect(p), framer = new Framer();
    c.on("data", (b: Buffer) => { const m = framer.push(b)?.[0]; if (m) { res(JSON.parse(m.toString())); c.destroy(); } });
    c.on("close", () => res(null)).on("error", () => {});
    c.write(bytes);
  });
}
const call = (p: string, req: object) => send(p, frame({ id: "r1", params: {}, ...req }));
let k = 0;
const key = () => `key-${++k}`;

test("AC-3: control.sock is 0600 from the start and close() removes it", async (t) => {
  const { sock } = await setup(t);
  assert.equal(statSync(sock.path).mode & 0o777, 0o600);
  await sock.close();
  assert.equal(existsSync(sock.path), false);
});

test("AC-4: task.create, task.ready, task.list and task.events through control.sock", async (t) => {
  const { sock } = await setup(t);
  const created = await call(sock.path, { method: "task.create", params: { spec: SPEC }, idempotency_key: key() });
  assert.equal(created?.ok, true, JSON.stringify(created));
  const id = (created!.value as { id: string }).id;
  assert.deepEqual(created!.value, { id, state: "draft", resume_state: null, version: 1 });
  const ready = await call(sock.path, { method: "task.ready", params: { id }, idempotency_key: key() });
  assert.deepEqual(ready?.value, { id, state: "ready", resume_state: null, version: 2 });
  const list = await call(sock.path, { method: "task.list" });
  assert.deepEqual((list!.value as { id: string; state: string }[]).map((r) => [r.id, r.state]), [[id, "ready"]]);
  const events = await call(sock.path, { method: "task.events", params: { id } });
  assert.deepEqual((events!.value as { type: string }[]).map((e) => e.type), ["task.created", "task.transition"]);
});

test("AC-5: refusals carry their code, retryable and next; the connection stays open", async (t) => {
  const { db, sock } = await setup(t);
  const running = taskIn(db, "running");
  const cases: [object, string][] = [
    [{ method: "task.create", params: { spec: { ...SPEC, goal: "short" } }, idempotency_key: key() }, "FW-E-INPUT"],
    [{ method: "task.create", params: { spec: SPEC } }, "FW-E-INPUT"], // a write without an idempotency key
    [{ method: "task.ready", params: { id: "tsk_00000000000000000000000000" }, idempotency_key: key() }, "FW-E-NOTFOUND"],
    [{ method: "task.ready", params: { id: "../x" }, idempotency_key: key() }, "FW-E-INPUT"],
    [{ method: "task.ready", params: { id: running.id }, idempotency_key: key() }, "FW-E-TRANSITION"],
    [{ method: "task.events", params: { id: "tsk_00000000000000000000000000" } }, "FW-E-NOTFOUND"],
    [{ method: "hook.event" }, "FW-E-INPUT"],
  ];
  for (const [req, code] of cases) {
    const r = await call(sock.path, req);
    assert.equal(r?.code, code, JSON.stringify([req, r]));
    assert.equal(r?.retryable, false);
    assert.equal(typeof r?.next, "string");
  }
  assert.equal((await send(sock.path, Buffer.from([0, 0, 0, 2, 0x7b, 0x7d])))?.code, "FW-E-INPUT"); // {} lacks every field
  const head = Buffer.alloc(4);
  head.writeUInt32BE(MAX_MESSAGE + 1);
  assert.equal(await send(sock.path, head), null, "over 1 MiB closes before the body");
});

test("AC-6: a read-only core answers reads and refuses writes with FW-E-READONLY", async (t) => {
  const { db, sock } = await setup(t, true);
  const draft = taskIn(db, "draft");
  for (const req of [{ method: "task.create", params: { spec: SPEC } }, { method: "task.ready", params: { id: draft.id } }]) {
    const r = await call(sock.path, { ...req, idempotency_key: key() });
    assert.deepEqual([r?.code, r?.retryable], ["FW-E-READONLY", false]);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM task").get()!.n, 1);
  assert.equal((await call(sock.path, { method: "task.list" }))?.ok, true);
  assert.equal((await call(sock.path, { method: "task.events", params: { id: draft.id } }))?.ok, true);
});

test("AC-7: a trigger refusal is answered with its code and recorded as core.trigger_refused", async (t) => {
  const { db, sock } = await setup(t);
  db.exec("CREATE TEMP TRIGGER refuse BEFORE INSERT ON task BEGIN SELECT RAISE(ABORT, 'FW-E-TAINT'); END");
  const r = await call(sock.path, { method: "task.create", params: { spec: SPEC }, idempotency_key: key() });
  assert.equal(r?.code, "FW-E-TAINT");
  const e = db.prepare("SELECT task_id, actor, payload_json FROM event WHERE type = 'core.trigger_refused'").all();
  assert.deepEqual(e.map((x) => ({ ...x })), [{ task_id: null, actor: "fw-core", payload_json: '{"code":"FW-E-TAINT","method":"task.create"}' }]);
});

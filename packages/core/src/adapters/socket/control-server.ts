// The leader's control.sock (DS-10 5.8): the fw CLI and the Console. Only the file mode guards it (0600 in a 0700
// folder): Node cannot read the peer's UID (OQ-01).
import net from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { appendEvent, listTasks, readTask, taskEvents, TRIGGER_REFUSAL, write } from "../sqlite/store.ts";
import type { FwErrorCode, Result } from "../../domain/task.ts";
import { createTask, newId, transition } from "../../usecases/tasks.ts";
import { listenPrivate, removeStaleSocket } from "./listen.ts";
import { Framer, frame, parseRequest, reply, type Request } from "./protocol.ts";

export const CONTROL_METHODS = ["task.create", "task.ready", "task.list", "task.events"] as const;
const WRITES = new Set<string>(["task.create", "task.ready"]);

export interface ControlSocketOptions { db: DatabaseSync; path: string; /** Start-up recovery found damage: writes are refused. */ readonly?: boolean }
export interface ControlSocket { path: string; close(): Promise<void> }

const fail = (code: FwErrorCode, message: string) => ({ ok: false as const, code, message });
const isId = (v: unknown): v is string => typeof v === "string" && /^tsk_[0-9A-Z]{26}$/.test(v);

/** Listens on o.path, 0600. close() stops it and removes the file. */
export async function startControlSocket(o: ControlSocketOptions): Promise<ControlSocket> {
  await removeStaleSocket(o.path);
  const conns = new Set<net.Socket>();
  const server = net.createServer((c) => {
    conns.add(c);
    c.on("close", () => conns.delete(c)).on("error", () => c.destroy());
    const framer = new Framer();
    let chain = Promise.resolve();
    c.on("data", (chunk: Buffer) => {
      const bodies = framer.push(chunk);
      if (!bodies) return void c.destroy();
      for (const b of bodies) chain = chain.then(() => answer(o, c, b)).catch(() => void c.destroy());
    });
  });
  await listenPrivate(server, o.path);
  let closing: Promise<void> | undefined;
  return { path: o.path, close: () => closing ??= new Promise<void>((res) => { server.close(() => res()); conns.forEach((c) => c.destroy()); }) };
}

async function answer(o: ControlSocketOptions, c: net.Socket, body: Buffer) {
  const req = parseRequest(body);
  const r = req.ok ? handle(o, req.value) : req;
  c.write(frame(reply(req.ok ? req.value.id : "", r)));
}

function handle(o: ControlSocketOptions, req: Request): Result<unknown> {
  if (!(CONTROL_METHODS as readonly string[]).includes(req.method)) return fail("FW-E-INPUT", `unknown method ${req.method}`);
  if (o.readonly && WRITES.has(req.method)) return fail("FW-E-READONLY", "fw-core is read-only");
  if (WRITES.has(req.method) && !req.idempotency_key) return fail("FW-E-INPUT", `${req.method} needs an idempotency_key`);
  const r = run(o.db, req);
  if (!r.ok && r.message === TRIGGER_REFUSAL) {
    const at = Date.now();
    write(o.db, () => appendEvent(o.db, newId("evk", at), { type: "core.trigger_refused", actor: "fw-core", task_id: null, payload: { method: req.method, code: r.code }, at }));
  }
  return r;
}

function run(db: DatabaseSync, { method, params, idempotency_key: key = "" }: Request): Result<unknown> {
  if (method === "task.create") return createTask(db, params.spec, "leader", key);
  if (method === "task.list") return { ok: true, value: listTasks(db) };
  if (!isId(params.id)) return fail("FW-E-INPUT", "params.id is not a task ID");
  const t = readTask(db, params.id);
  if (!t) return fail("FW-E-NOTFOUND", `no task ${params.id}`);
  if (method === "task.events") return { ok: true, value: taskEvents(db, t.id) };
  if (t.state !== "draft") return fail("FW-E-TRANSITION", `${t.id} is ${t.state}, not draft`);
  return transition(db, t.id, { from: "draft", to: "ready", version: t.version, actor: "leader", idempotencyKey: key });
}

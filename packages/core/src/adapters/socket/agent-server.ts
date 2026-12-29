// One task's agent.sock (DS-10 5.8, plan 5.4.6): the task's token on every request, then rate limits, then the method.
// Each method's work belongs to its owner (DS-03, DS-11, DS-12, DS-15, the Gateway); a method without one is refused.
import { lstatSync, unlinkSync, chmodSync, chownSync } from "node:fs";
import net from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { appendEvent, readTask, TRIGGER_REFUSAL, write } from "../sqlite/store.ts";
import type { Result } from "../../domain/task.ts";
import { newId, transition } from "../../usecases/tasks.ts";
import { revokeToken, tokenTask } from "../../usecases/tokens.ts";
import { Framer, frame, parseRequest, reply, type Request } from "./protocol.ts";

export const AGENT_METHODS = ["hook.event", "memory.search", "memory.propose", "checkpoint.put", "artifact.put", "approval.propose"] as const;
export type AgentMethod = (typeof AGENT_METHODS)[number];
export type Handler = (params: Record<string, unknown>, task: string) => Result<unknown> | Promise<Result<unknown>>;

/** Plan 5.4.6 rule 4 and DS-10 8. */
export const AGENT_LIMITS = { hookPerSecond: 200, perSecond: 10, proposals: 20, connections: 8, idleMs: 30_000, authFailures: 3 };

export interface AgentSocketOptions {
  db: DatabaseSync; task: string; path: string; handlers?: Partial<Record<AgentMethod, Handler>>;
  /** The socket file's group (fw-sock); the file is 0660 with it and 0600 without. */
  gid?: number; now?: () => number; idleMs?: number;
}
export interface AgentSocket { path: string; close(): Promise<void> }

const fail = (code: "FW-E-AUTH" | "FW-E-RATE" | "FW-E-INPUT" | "FW-E-UNSUPPORTED", message: string) => ({ ok: false as const, code, message });

/** Listens on o.path. close() stops it, removes the file and revokes the task's token: call it when the run ends. */
export async function startAgentSocket(o: AgentSocketOptions): Promise<AgentSocket> {
  await removeStaleSocket(o.path);
  const s = new Session(o), server = net.createServer((c) => s.serve(c));
  server.maxConnections = AGENT_LIMITS.connections;
  await listenPrivate(server, o.path);
  if (o.gid !== undefined) {
    try { chownSync(o.path, process.getuid!(), o.gid); chmodSync(o.path, 0o660); } catch (e) {
      await new Promise((res) => server.close(res)); // removes the file; a server left open would keep the process alive
      throw e;
    }
  }
  let closing: Promise<void> | undefined;
  const close = () => closing ??= new Promise<void>((res) => {
    server.close(() => res());
    s.conns.forEach((c) => c.destroy()); // server.close() also removes the socket file
    revokeToken(o.db, o.task);
  });
  s.close = close;
  return { path: o.path, close };
}

/** A socket left by a crash is removed. A socket that may still have a server, or any other file, is refused. */
async function removeStaleSocket(path: string) {
  let st;
  try { st = lstatSync(path); } catch { return; }
  if (!st.isSocket()) throw new Error(`${path} exists and is not a socket`);
  // only a refused connection proves no server; any other error (EACCES) or no answer in 1 second is taken as in use
  const dead = await new Promise<boolean>((res) => {
    const c = net.connect(path).once("connect", () => { c.destroy(); res(false); })
      .once("error", (e: NodeJS.ErrnoException) => res(e.code === "ECONNREFUSED"));
    c.setTimeout(1000, () => { c.destroy(); res(false); });
  });
  if (!dead) throw new Error(`${path} is in use`);
  unlinkSync(path);
}

/** Binds with umask 0177, so the file is 0600 from the moment it exists. The bind is synchronous inside listen(). */
function listenPrivate(server: net.Server, path: string) {
  return new Promise<void>((res, rej) => {
    const old = process.umask(0o177);
    try { server.once("error", rej).listen(path, () => res()); } finally { process.umask(old); }
  });
}

class Session {
  conns = new Set<net.Socket>();
  close: () => Promise<void> = async () => {};
  #rate = new Map<string, { second: number; n: number }>();
  #proposals = 0;
  /** Set when the task is blocked: the refusal is answered, then the socket closes. */
  #shutdown = false;
  o: AgentSocketOptions;
  #now: () => number;
  constructor(o: AgentSocketOptions) { this.o = o; this.#now = o.now ?? Date.now; }

  serve(c: net.Socket) {
    this.conns.add(c);
    c.on("close", () => this.conns.delete(c)).on("error", () => c.destroy());
    c.setTimeout(this.o.idleMs ?? AGENT_LIMITS.idleMs, () => c.destroy());
    const framer = new Framer();
    let chain = Promise.resolve();
    c.on("data", (chunk: Buffer) => {
      const bodies = framer.push(chunk);
      if (!bodies) return void c.destroy();
      for (const b of bodies) chain = chain.then(() => this.#answer(c, b)).catch(() => void c.destroy());
    });
  }

  async #answer(c: net.Socket, body: Buffer) {
    if (this.#shutdown) return void c.destroy(); // the task is blocked: later requests are not handled
    const req = parseRequest(body);
    const id = req.ok ? req.value.id : "";
    const r = req.ok ? await this.#handle(req.value) : req;
    c.write(frame(reply(id, r))); // on a closed connection this is an 'error', handled in serve()
    if (!this.#shutdown) return;
    // end() does not call back on a destroyed connection; 'close' comes either way, unless it already came
    if (c.closed) void this.close();
    else c.once("close", () => void this.close()).end();
  }

  async #handle(req: Request): Promise<Result<unknown>> {
    if (!req.task_token || tokenTask(this.o.db, req.task_token) !== this.o.task) return this.#authFailed(req.task_token ? "mismatch" : "missing");
    if (!(AGENT_METHODS as readonly string[]).includes(req.method)) return fail("FW-E-INPUT", `unknown method ${req.method}`);
    if (!this.#allow(req.method)) return fail("FW-E-RATE", `${req.method} is over its rate limit`);
    if (req.method.endsWith(".propose") && ++this.#proposals > AGENT_LIMITS.proposals) return fail("FW-E-RATE", "this task has used its proposals");
    const h = this.o.handlers?.[req.method as AgentMethod];
    if (!h) return fail("FW-E-UNSUPPORTED", `${req.method} is not available yet`);
    const r = await h(req.params, this.o.task);
    if (!r.ok && r.message === TRIGGER_REFUSAL) this.#event("core.trigger_refused", { method: req.method, code: r.code });
    return r;
  }

  /** A fixed one-second window per method. */
  #allow(method: string): boolean {
    const second = Math.floor(this.#now() / 1000), w = this.#rate.get(method);
    const n = w?.second === second ? w.n + 1 : 1;
    this.#rate.set(method, { second, n });
    return n <= (method === "hook.event" ? AGENT_LIMITS.hookPerSecond : AGENT_LIMITS.perSecond);
  }

  /** Records the failure; the 3rd since the task's token was issued blocks the task and closes the socket. */
  #authFailed(reason: "missing" | "mismatch") {
    const { db, task } = this.o;
    this.#event("agent.auth_failed", { reason });
    const since = db.prepare("SELECT coalesce(max(seq), 0) AS s FROM event WHERE task_id = ? AND type = 'agent.token_issued'").get(task)!.s;
    const n = Number(db.prepare("SELECT count(*) AS n FROM event WHERE task_id = ? AND type = 'agent.auth_failed' AND seq > ?").get(task, since)!.n);
    if (n >= AGENT_LIMITS.authFailures) this.#block();
    return fail("FW-E-AUTH", "refused");
  }

  #block() {
    const t = readTask(this.o.db, this.o.task);
    // a task that cannot go to blocked from its state is left as it is; its socket still closes
    if (t) transition(this.o.db, t.id, { from: t.state, to: "blocked", version: t.version, actor: "fw-core", resumeState: "ready",
      idempotencyKey: `agent.auth_block:${t.id}:${t.version}`, payload: { reason: "agent_auth_failed" } });
    revokeToken(this.o.db, this.o.task); // at once; the socket closes after the refusal is answered
    this.#shutdown = true;
  }

  #event(type: string, payload: Record<string, unknown>) {
    const at = this.#now();
    write(this.o.db, () => appendEvent(this.o.db, newId("evk", at), { type, actor: "fw-core", task_id: this.o.task, payload, at }));
  }
}

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { AGENT_METHODS, startAgentSocket, type AgentSocketOptions } from "../src/adapters/socket/agent-server.ts";
import { write } from "../src/adapters/sqlite/store.ts";
import { frame, Framer, MAX_MESSAGE } from "../src/adapters/socket/protocol.ts";
import { issueToken } from "../src/usecases/tokens.ts";
import { open, taskIn, tmpDb, value } from "./helpers.ts";

const FW_SOCK = Number(readFileSync("/etc/group", "utf8").split("\n").find((l) => l.startsWith("fw-sock:"))?.split(":")[2] ?? NaN);

async function setup(t: TestContext, o: Partial<AgentSocketOptions> = {}) {
  const db = open(tmpDb(t)), a = taskIn(db, "running"), b = taskIn(db, "running");
  const dir = mkdtempSync(path.join(os.tmpdir(), "fw-sock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sock = await startAgentSocket({ db, task: a.id, path: path.join(dir, "agent.sock"), ...o });
  t.after(() => sock.close());
  return { db, a, b, sock, dir, tokenA: value(issueToken(db, a.id)), tokenB: value(issueToken(db, b.id)) };
}

/** A client that sends raw bytes and collects whole responses; `closed` resolves when the core hangs up. */
async function client(p: string) {
  const c = net.connect(p), framer = new Framer(), got: unknown[] = [], waiters: (() => void)[] = [];
  const closed = new Promise<void>((res) => c.on("close", () => res()));
  c.on("data", (b: Buffer) => { for (const m of framer.push(b)!) got.push(JSON.parse(m.toString())); waiters.splice(0).forEach((w) => w()); });
  c.on("error", () => {});
  await new Promise((res) => c.once("connect", res));
  const next = async (n: number) => { while (got.length < n) await Promise.race([new Promise<void>((res) => waiters.push(res)), closed]).then(() => { if (c.destroyed && got.length < n) throw new Error("closed"); }); return got.slice(0, n); };
  const call = async (req: object) => { const n = got.length + 1; c.write(frame(req)); return (await next(n))[n - 1] as Record<string, unknown>; };
  return { c, call, next, closed, got };
}

/** True once the socket file is gone, waiting up to 2 seconds. */
async function gone(file: string) {
  for (let i = 0; i < 100 && existsSync(file); i++) await new Promise((res) => setTimeout(res, 20));
  return !existsSync(file);
}

const events = (db: DatabaseSync, type: string) => db.prepare("SELECT payload_json FROM event WHERE type = ?").all(type).map((r) => JSON.parse(String(r.payload_json)));
const req = (token: string | undefined, method = "hook.event", id = "1") => ({ id, method, params: {}, ...(token && { task_token: token }) });

test("AC-2: a message of exactly 1 MiB is read; a longer length closes the connection before its body is read", async (t) => {
  const { sock, tokenA } = await setup(t, { idleMs: 60_000 });
  const big = await client(sock.path);
  const pad = MAX_MESSAGE - Buffer.byteLength(JSON.stringify({ ...req(tokenA), params: { p: "" } }));
  const r = await big.call({ ...req(tokenA), params: { p: "x".repeat(pad) } });
  assert.equal(r.code, "FW-E-UNSUPPORTED");
  const over = await client(sock.path), head = Buffer.alloc(4);
  head.writeUInt32BE(MAX_MESSAGE + 1);
  over.c.write(head);
  const t0 = Date.now();
  await over.closed;
  assert.ok(Date.now() - t0 < 2000, "closed at once, not by the idle limit");
});

test("AC-2: messages split across or packed into chunks are each answered; malformed ones are FW-E-INPUT", async (t) => {
  const { sock, tokenA } = await setup(t);
  const k = await client(sock.path), two = Buffer.concat([frame(req(tokenA, "hook.event", "a")), frame(req(tokenA, "memory.search", "b"))]);
  k.c.write(two.subarray(0, 3)); k.c.write(two.subarray(3, 40)); k.c.write(two.subarray(40));
  assert.deepEqual((await k.next(2)).map((r) => (r as { id: string }).id), ["a", "b"]);
  const badUtf8 = Buffer.concat([Buffer.from(`{"id":"1","method":"hook.event","task_token":"${tokenA}","params":{"x":"`), Buffer.from([0xff, 0xfe]), Buffer.from('"}}')]);
  for (const bad of [badUtf8, Buffer.from("{"), Buffer.from("[]"), Buffer.from(JSON.stringify({ ...req(tokenA), extra: 1 })), Buffer.from(JSON.stringify({ id: "1", method: "hook.event" }))]) {
    const head = Buffer.alloc(4); head.writeUInt32BE(bad.length);
    const before = k.got.length;
    k.c.write(Buffer.concat([head, bad]));
    const r = (await k.next(before + 1))[before] as Record<string, unknown>;
    assert.deepEqual([r.ok, r.code, r.retryable], [false, "FW-E-INPUT", false], bad.toString());
  }
});

test("AC-3: the socket is 0600 when created, 0660 with group fw-sock, and gone with a revoked token after close", async (t) => {
  const plain = await setup(t);
  assert.equal(statSync(plain.sock.path).mode & 0o777, 0o600);
  await plain.sock.close();
  assert.equal(existsSync(plain.sock.path), false);
  assert.equal(plain.db.prepare("SELECT count(*) AS n FROM task_token WHERE task_id = ? AND revoked_at IS NULL").get(plain.a.id)!.n, 0);
  // a sandbox may list the group in /etc/group without the process being in it
  if (!process.getgroups!().includes(FW_SOCK)) return t.skip("this process is not in group fw-sock");
  const grouped = await setup(t, { gid: FW_SOCK }), st = statSync(grouped.sock.path);
  assert.deepEqual([st.mode & 0o777, st.gid], [0o660, FW_SOCK]);
});

test("AC-3: a second start on a live socket's path is refused and the live socket keeps working", async (t) => {
  const { db, a, sock, tokenA } = await setup(t);
  await assert.rejects(startAgentSocket({ db, task: a.id, path: sock.path }), /in use/);
  assert.equal((await (await client(sock.path)).call(req(tokenA))).code, "FW-E-UNSUPPORTED");
});

test("AC-3: a live socket that refuses the test connection (EACCES) is not taken over", async (t) => {
  if (process.getuid!() === 0) return t.skip("root connects to any socket");
  const { db, a, sock, tokenA } = await setup(t), ino = statSync(sock.path).ino;
  chmodSync(sock.path, 0);
  await assert.rejects(startAgentSocket({ db, task: a.id, path: sock.path }), /in use/);
  assert.equal(statSync(sock.path).ino, ino, "the live server's file is still there");
  chmodSync(sock.path, 0o600);
  assert.equal((await (await client(sock.path)).call(req(tokenA))).code, "FW-E-UNSUPPORTED");
});

test("AC-3: a group the process cannot give the socket refuses the start and leaves no socket behind", async (t) => {
  if (process.getuid!() === 0) return t.skip("root can give any group");
  const { db, a, dir } = await setup(t), p = path.join(dir, "nogroup.sock");
  await assert.rejects(startAgentSocket({ db, task: a.id, path: p, gid: 0 }));
  assert.equal(existsSync(p), false);
});

test("AC-3: a socket left by a killed process is replaced; any other file at the path is refused", async (t) => {
  const { db, a, dir } = await setup(t), left = path.join(dir, "left.sock");
  spawnSync(process.execPath, ["-e", `require("net").createServer().listen(${JSON.stringify(left)}, () => process.kill(process.pid, "SIGKILL"))`]);
  assert.equal(statSync(left).isSocket(), true);
  const s = await startAgentSocket({ db, task: a.id, path: left });
  assert.equal((await (await client(left)).call(req("bad"))).code, "FW-E-AUTH");
  await s.close();
  writeFileSync(path.join(dir, "file"), "x");
  await assert.rejects(startAgentSocket({ db, task: a.id, path: path.join(dir, "file") }), /not a socket/);
  assert.equal(readFileSync(path.join(dir, "file"), "utf8"), "x");
});

test("AC-4 extra-4: another task's, a revoked, a random or no token is refused; the 3rd failure blocks the task", async (t) => {
  const { db, a, b, sock, tokenA, tokenB } = await setup(t);
  const k = await client(sock.path);
  const ok = await k.call(req(tokenA));
  assert.equal(ok.code, "FW-E-UNSUPPORTED", "the right token reaches the method");
  for (const token of [tokenB, "x".repeat(43)]) {
    const r = await k.call(req(token));
    assert.deepEqual([r.ok, r.code], [false, "FW-E-AUTH"]);
    assert.ok(!JSON.stringify(r).includes(b.id) && !JSON.stringify(r).includes(sock.path), "no other task or path in the answer");
  }
  assert.deepEqual(events(db, "agent.auth_failed").map((p) => p.reason), ["mismatch", "mismatch"]);
  assert.equal(db.prepare("SELECT state FROM task WHERE id = ?").get(a.id)!.state, "running");
  const third = await k.call(req(undefined));
  assert.equal(third.code, "FW-E-AUTH");
  // checked before the socket's close runs: the token stops working with the refusal, not later
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_token WHERE task_id = ? AND revoked_at IS NULL").get(a.id)!.n, 0);
  await k.closed;
  assert.deepEqual({ ...db.prepare("SELECT state, resume_state FROM task WHERE id = ?").get(a.id) }, { state: "blocked", resume_state: "ready" });
  assert.ok(await gone(sock.path), "socket closed");
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_token WHERE task_id = ? AND revoked_at IS NULL").get(a.id)!.n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_token WHERE task_id = ? AND revoked_at IS NULL").get(b.id)!.n, 1, "b's token still works");
});

test("AC-4: a client that hangs up right after its 3rd failure still gets the task blocked and the socket closed", async (t) => {
  const { db, a, sock } = await setup(t);
  const k = await client(sock.path);
  await k.call(req("bad")); await k.call(req("bad"));
  k.c.end(frame(req("bad")));
  k.c.destroy();
  assert.ok(await gone(sock.path), "socket closed");
  assert.equal(db.prepare("SELECT state FROM task WHERE id = ?").get(a.id)!.state, "blocked");
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_token WHERE task_id = ? AND revoked_at IS NULL").get(a.id)!.n, 0);
});

test("AC-4: requests after the 3rd failure are not handled, whether packed with it or sent later", async (t) => {
  const { db, sock } = await setup(t);
  const k = await client(sock.path);
  k.c.write(Buffer.concat([1, 2, 3, 4].map((i) => frame(req("bad", "hook.event", `${i}`)))));
  await k.closed;
  assert.deepEqual(k.got.map((r) => (r as { id: string }).id), ["1", "2", "3"]);
  assert.equal(events(db, "agent.auth_failed").length, 3);
  assert.ok(await gone(sock.path), "socket closed");
});

test("AC-4: a client that keeps its connection open after the 3rd failure is cut off", async (t) => {
  const { db, sock } = await setup(t);
  const k = await client(sock.path);
  k.c.on("end", () => k.c.write(frame(req("bad", "hook.event", "late")))); // answers the core's end() with more requests
  k.c.allowHalfOpen = true;
  for (const id of ["1", "2", "3"]) await k.call(req("bad", "hook.event", id));
  assert.ok(await gone(sock.path), "socket closed"); // the half-open client itself never sees a close
  assert.equal(events(db, "agent.auth_failed").length, 3, "the late request was not handled");
  assert.equal(k.got.length, 3);
  k.c.destroy();
});

test("AC-4: a new token resets the failure count and the old one stops working", async (t) => {
  const { db, a, sock, tokenA } = await setup(t);
  const k = await client(sock.path);
  await k.call(req("bad")); await k.call(req("bad"));
  const fresh = value(issueToken(db, a.id));
  assert.equal((await k.call(req(tokenA))).code, "FW-E-AUTH", "the old token is revoked");
  assert.equal((await k.call(req(fresh))).code, "FW-E-UNSUPPORTED", "two failures since the new token: not blocked");
  assert.equal(db.prepare("SELECT state FROM task WHERE id = ?").get(a.id)!.state, "running");
});

test("AC-5: hook.event 200 a second, other methods 10 a second each, 20 proposals a task", async (t) => {
  let now = 1_000_000;
  const { sock, tokenA } = await setup(t, { now: () => now, handlers: Object.fromEntries(AGENT_METHODS.map((m) => [m, () => ({ ok: true, value: m })])) });
  const k = await client(sock.path), codes = async (method: string, n: number) => {
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) out.push((await k.call(req(tokenA, method, `${method}${now}${i}`))).code ?? "ok");
    return out;
  };
  assert.deepEqual(await codes("hook.event", 201), [...Array(200).fill("ok"), "FW-E-RATE"]);
  assert.deepEqual(await codes("memory.search", 11), [...Array(10).fill("ok"), "FW-E-RATE"]);
  assert.deepEqual(await codes("checkpoint.put", 10), Array(10).fill("ok"), "each method has its own window");
  now += 1000;
  assert.deepEqual(await codes("hook.event", 1), ["ok"], "a new second");
  const proposals: unknown[] = [];
  for (const m of ["memory.propose", "approval.propose", "memory.propose"]) { proposals.push(...await codes(m, 8)); now += 1000; }
  assert.deepEqual(proposals, [...Array(20).fill("ok"), ...Array(4).fill("FW-E-RATE")]);
  const r = await k.call(req(tokenA, "memory.search", "late"));
  assert.equal(r.ok, true, "proposals are capped, other methods are not");
});

test("AC-5: at most 8 connections; an idle connection is closed", async (t) => {
  const { sock, tokenA } = await setup(t, { idleMs: 200 });
  const ks = await Promise.all(Array.from({ length: 8 }, () => client(sock.path)));
  const ninth = await client(sock.path);
  await ninth.closed;
  assert.equal((await ks[7].call(req(tokenA))).code, "FW-E-UNSUPPORTED");
  const started = Date.now();
  await ks[0].closed;
  assert.ok(Date.now() - started < 2000);
});

test("AC-6: an unknown method is FW-E-INPUT, one without a handler FW-E-UNSUPPORTED, a handler's value is returned", async (t) => {
  const { sock, tokenA } = await setup(t, { handlers: { "hook.event": (p, task) => ({ ok: true, value: { p, task } }) } });
  const k = await client(sock.path);
  const unknown = await k.call(req(tokenA, "task.transition"));
  assert.deepEqual([unknown.code, unknown.retryable], ["FW-E-INPUT", false]);
  for (const m of AGENT_METHODS.filter((m) => m !== "hook.event")) {
    const r = await k.call(req(tokenA, m));
    assert.deepEqual([r.code, r.retryable, typeof r.next], ["FW-E-UNSUPPORTED", false, "string"], m);
  }
  const r = await k.call({ ...req(tokenA), params: { x: 1 } }) as { value: { task: string } };
  assert.deepEqual(r, { id: "1", ok: true, value: { p: { x: 1 }, task: r.value.task } });
});

test("AC-6: a trigger's refusal is answered with its code and recorded as an event", async (t) => {
  const { db, sock, tokenA } = await setup(t, { handlers: { "hook.event": (_p, task) => {
    db.prepare("UPDATE task SET risk = 'R2' WHERE id = ?").run(task);
    return write(db, () => db.prepare("UPDATE task SET risk = 'R0' WHERE id = ?").run(task)); // lowering: refused
  } } });
  const r = await (await client(sock.path)).call(req(tokenA));
  assert.deepEqual([r.code, r.retryable], ["FW-E-RISK-LOWER", false]);
  assert.deepEqual(events(db, "core.trigger_refused"), [{ method: "hook.event", code: "FW-E-RISK-LOWER" }]);
});

test("AC-6: a handler that throws drops only that connection; the server takes the next one", async (t) => {
  const { sock, tokenA } = await setup(t, { handlers: { "hook.event": () => { throw new Error("bug"); }, "memory.search": () => ({ ok: true, value: 1 }) } });
  const k = await client(sock.path);
  k.c.write(frame(req(tokenA)));
  await k.closed;
  assert.equal((await (await client(sock.path)).call(req(tokenA, "memory.search"))).value, 1);
});

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { frame } from "../../../packages/core/src/adapters/socket/protocol.ts";
import { startCore, tmpData } from "../../core/test/start.ts";
import { call } from "../src/main.ts";

const CLI = path.join(import.meta.dirname, "../src/main.ts");
const fw = (data: string | undefined, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: { FW_DATA: data }, encoding: "utf8" });
const SPEC = "schema: 1\nproject: flywheel\ngoal: Ten characters or more\nrisk: R0\nkind: docs\nworkflow: project.docs/write\n"
  + "acceptance:\n  - { id: AC-1, given: g, when: w, then: t, verify: { kind: manual, ref: r } }\n";

test("AC-8: fw creates a task from YAML, makes it ready and shows it in status and events", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t);
  await startCore(t, { FW_DATA: data });
  const file = path.join(data, "task.yaml");
  writeFileSync(file, SPEC);
  const created = fw(data, "task", "create", "--file", file);
  assert.equal(created.status, 0, created.stderr);
  const [id, state] = created.stdout.trim().split(" ");
  assert.match(id, /^tsk_[0-9A-Z]{26}$/);
  assert.equal(state, "draft");
  assert.equal(fw(data, "task", "ready", id).stdout.trim(), `${id} ready v2`);
  assert.equal(fw(data, "status").stdout.trim(), `${id} ready v2`);
  const json = JSON.parse(fw(data, "status", "--json").stdout);
  assert.deepEqual([json[0].id, json[0].state, json[0].version], [id, "ready", 2]);
  const events = fw(data, "events", id).stdout.trim().split("\n");
  assert.deepEqual(events.map((l) => l.split(" ")[2]), ["task.created", "task.transition"]);
});

/** Each failing command with its exit code and the start of its stderr. */
function failures(data: string, id: string): [string[], number, RegExp][] {
  const bad = path.join(data, "bad.yaml"), anchor = path.join(data, "anchor.yaml");
  return [
    [["task", "create", "--file", bad], 2, /^FW-E-INPUT/],
    [["task", "create", "--file", anchor], 2, /^FW-E-INPUT: .*anchors/],
    [["task", "create", "--file", path.join(data, "missing.yaml")], 2, /^FW-E-INPUT/],
    [["task", "ready"], 2, /^usage/],
    [["task", "ready", id, "extra"], 2, /^usage/],
    [["run"], 2, /^usage/],
    [["task", "ready", id], 4, /^FW-E-TRANSITION/],
    [["task", "ready", "tsk_00000000000000000000000000"], 5, /^FW-E-NOTFOUND/],
    [["events", "tsk_00000000000000000000000000"], 5, /^FW-E-NOTFOUND/],
  ];
}

test("AC-9: fw exit codes: 2 input, 4 conflict, 5 not found, 6 fw-core unreachable", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t);
  assert.equal(fw(data, "status").status, 6, "before fw-core starts");
  await startCore(t, { FW_DATA: data });
  const good = path.join(data, "good.yaml"), bad = path.join(data, "bad.yaml"), anchor = path.join(data, "anchor.yaml");
  writeFileSync(good, SPEC);
  writeFileSync(bad, SPEC.replace("risk: R0", "risk: R9"));
  writeFileSync(anchor, `${SPEC}extra: &a 1\n`);
  const id = fw(data, "task", "create", "--file", good).stdout.split(" ")[0];
  fw(data, "task", "ready", id);
  for (const [args, code, err] of failures(data, id)) {
    const r = fw(data, ...args);
    assert.equal(r.status, code, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stderr, err);
  }
  assert.equal(fw(undefined, "status").status, 2, "FW_DATA unset");
});

/** A fake fw-core on FW_DATA's control.sock that answers every request with `answer` (bytes, a function, or never for null). */
async function fakeCore(t: import("node:test").TestContext, data: string, answer: Buffer | null | ((c: net.Socket) => void)): Promise<string> {
  mkdirSync(path.join(data, "run"), { recursive: true });
  const sock = path.join(data, "run", "control.sock");
  const server = net.createServer((c) => c.on("data", () => { if (typeof answer === "function") answer(c); else if (answer) c.write(answer); }).on("error", () => {}));
  await new Promise<void>((res) => server.listen(sock, res));
  t.after(() => new Promise<void>((res) => { server.close(() => res()); server.unref(); }));
  return sock;
}

test("AC-9: a response over 1 MiB ends fw with code 70 instead of waiting", { timeout: 20_000 }, async (t) => {
  const data = tmpData(t);
  await fakeCore(t, data, frame({ id: "1", ok: true, value: [{ id: "x".repeat(1 << 20) }] }));
  // not spawnSync: the fake core runs in this process and must answer while fw waits
  const c = spawn(process.execPath, [CLI, "status"], { env: { FW_DATA: data } });
  let stderr = "";
  c.stderr.on("data", (b: Buffer) => { stderr += b; });
  const [code] = await once(c, "exit");
  assert.equal(code, 70, stderr);
  assert.match(stderr, /over 1 MiB/);
});

test("AC-9: no answer in time is code 6", { timeout: 20_000 }, async (t) => {
  const sock = await fakeCore(t, tmpData(t), null);
  await assert.rejects(call(sock, "task.list", {}, false, 200), (e: { code: number; message: string }) => e.code === 6 && /no answer/.test(e.message));
});

test("AC-9: a response trickled a byte at a time still ends at the time limit with code 6", { timeout: 20_000 }, async (t) => {
  // a 4-byte length near 1 MiB, then one byte every 50 ms: never a whole message, never 200 ms of silence
  const sock = await fakeCore(t, tmpData(t), (c) => {
    c.write(Buffer.from([0, 0x0f, 0xff, 0xff]));
    const tick = setInterval(() => c.write("x"), 50);
    c.on("close", () => clearInterval(tick));
  });
  const started = Date.now();
  await assert.rejects(call(sock, "task.list", {}, false, 200), (e: { code: number }) => e.code === 6);
  assert.ok(Date.now() - started < 2000, "the limit counts from the request, not from the last byte");
});

test("AC-9: a framed response that is not JSON is code 70", { timeout: 20_000 }, async (t) => {
  const sock = await fakeCore(t, tmpData(t), Buffer.from([0, 0, 0, 3, 0x61, 0x62, 0x63]));
  await assert.rejects(call(sock, "task.list", {}, false), (e: { code: number; message: string }) => e.code === 70 && /not JSON/.test(e.message));
});

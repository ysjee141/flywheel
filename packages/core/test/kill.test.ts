// W1-2b AC-9, AC-10: SIGKILL around every transition, and 100 times in a running writer (O-02, NFR-02).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { test } from "node:test";
import { readTask } from "../src/adapters/sqlite/store.ts";
import { createTask, transition } from "../src/usecases/tasks.ts";
import { ALLOWED, assertConsistent, open, PAIRS, SPEC, taskIn, tmpDb, value } from "./helpers.ts";

const CHILD = path.join(import.meta.dirname, "kill-child.ts");
const child = (file: string, point: string, arg: unknown) => spawn(process.execPath, [CHILD, file, point, JSON.stringify(arg)], { stdio: ["ignore", "pipe", "inherit"] });

async function killedAt(file: string, point: string, arg: unknown) {
  const p = child(file, point, arg);
  p.stdout.resume();
  const [, signal] = await once(p, "exit");
  assert.equal(signal, "SIGKILL", point);
}

test("AC-9 O-02: a kill before, inside or after a transition leaves state and events in step", { concurrency: 8 }, async (t) => {
  const pairs = PAIRS.filter(([from, to]) => ALLOWED[from].includes(to));
  assert.equal(pairs.length, 31);
  await Promise.all(pairs.map(([from, to]) => t.test(`${from} -> ${to}`, async (t) => {
    const file = tmpDb(t), db = open(file);
    t.after(() => db.close());
    const task = taskIn(db, from, from === "blocked" && to !== "cancelled" ? to as "ready" : "ready");
    const request = { from, to, version: task.version, actor: "t", idempotencyKey: "k", ...(to === "blocked" && { resumeState: "ready" as const }) };
    for (const point of ["before", "update", "event", "key", "after"]) {
      await killedAt(file, point, { id: task.id, request });
      assert.equal(readTask(db, task.id)!.state, point === "after" ? to : from, point);
      assertConsistent(db);
    }
    const again = value(transition(db, task.id, request));
    assert.deepEqual(again, readTask(db, task.id));
    assert.equal(again.version, task.version + 1, "the retry after the restart does not run twice");
    assertConsistent(db);
  })));
});

test("AC-9 O-02: the same for creating a task", async (t) => {
  const file = tmpDb(t), db = open(file);
  t.after(() => db.close());
  const count = () => db.prepare("SELECT (SELECT count(*) FROM task) + (SELECT count(*) FROM event) AS n").get()!.n;
  for (const point of ["before", "insert", "event", "key", "after"]) {
    await killedAt(file, point, null);
    assert.equal(count(), point === "after" ? 2 : 0, point);
    assertConsistent(db);
  }
  value(createTask(db, SPEC, "t", "create"));
  assert.equal(count(), 2);
});

test("AC-10 NFR-02: 100 kills of a running writer lose no finished transition", { concurrency: 4 }, async (t) => {
  await Promise.all([0, 1, 2, 3].map((w) => t.test(`writer ${w}`, async (t) => {
    const file = tmpDb(t), db = open(file);
    t.after(() => db.close());
    const { id } = taskIn(db, "ready");
    for (let i = 0; i < 25; i++) {
      const p = child(file, "loop", readTask(db, id));
      let out = "";
      p.stdout.setEncoding("utf8").on("data", (s) => { out += s; });
      await once(p.stdout, "data");
      setTimeout(() => p.kill("SIGKILL"), Math.random() * 20);
      const [, signal] = await once(p, "close");
      assert.equal(signal, "SIGKILL");
      const done = Number(out.slice(0, out.lastIndexOf("\n")).split("\n").at(-1)), { version } = readTask(db, id)!;
      // the one it finished but had no time to report may be there too
      assert.ok(version === done || version === done + 1, `reported ${done}, stored ${version}`);
      assertConsistent(db);
    }
  })));
});

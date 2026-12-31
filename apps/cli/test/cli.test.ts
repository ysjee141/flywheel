import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { startCore, tmpData } from "../../core/test/start.ts";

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

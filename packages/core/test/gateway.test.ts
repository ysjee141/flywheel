// W1-2f: approval requests, the daily limits, the files and the approval table (DS-10 5.9, DS-04 4.1, plan 9.5).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { create, getAssertion, newKey } from "../../approval-verify/test/fake-authenticator.ts";
import { acceptCandidate, newRegistration } from "../../../apps/approval-web/src/admin.ts";
import { post, req, serve } from "../../../apps/approval-web/test/helpers.ts";
import { firstBrokenEvent, readTask } from "../src/adapters/sqlite/store.ts";
import { ACTIONS, dayStart } from "../src/domain/approval.ts";
import { sha256 } from "../src/domain/event.ts";
import { type ApprovalProposal, proposeApproval, syncApprovals } from "../src/usecases/gateway.ts";
import { open, taskIn, tmpDb, value } from "./helpers.ts";

const H = 3_600_000, NOON = Date.UTC(2027, 0, 5, 3); // 12:00 in Seoul
const VIEW = { what: "w", why: "y", undo: "u", risk: "r" };
const prop = (o: Partial<ApprovalProposal> = {}): ApprovalProposal => ({ action: "policy.change", target: "policy", artifact: Buffer.from("a"), view: VIEW, ...o });
const FIELDS = { plan_hash: "a".repeat(64), self_mod_paths: [], commit_sha: "b".repeat(40), max_spend_micro_usd: 0 };

function setup(t: TestContext) {
  const file = tmpDb(t), db = open(file), root = path.join(path.dirname(file), "approvals");
  t.after(() => db.close());
  const row = (id: string) => ({ ...db.prepare("SELECT * FROM approval WHERE id = ?").get(id) }) as Record<string, any>;
  const events = (id: string) => db.prepare("SELECT type FROM event WHERE type LIKE 'approval.%' AND json_extract(payload_json, '$.approval_id') = ? ORDER BY seq").all(id).map((e) => e.type);
  const drop = (id: string, name: string, o: object) => writeFileSync(path.join(root, id, name),
    JSON.stringify({ schema: 1, approval_id: id, payload_hash: row(id).payload_hash, decided_at: NOON + 1, ...o }));
  const ask = (task: string, o: Partial<ApprovalProposal> = {}, now = NOON) => value(proposeApproval(db, task, prop(o), now)).id;
  const sync = (now = NOON + 2, gid?: number) => syncApprovals(db, root, { now, gid });
  return { db, file, root, row, events, drop, ask, sync };
}
const SIGNED = { credential_id: "c", signature: "s", precheck: { ok: true } }, DENIED = { reason: "no" };
const code = (r: { ok: boolean }) => (r as { code?: string }).code;

test("AC-1 extra-3: the 11th request of a day and a task's 3rd are FW-E-FATIGUE until midnight in Seoul", (t) => {
  const { db, ask, row } = setup(t), tasks = Array.from({ length: 6 }, () => taskIn(db, "running").id);
  const midnight = Date.UTC(2027, 0, 5, 15);
  assert.deepEqual([dayStart(midnight - 1), dayStart(midnight)], [midnight - 24 * H, midnight]);
  const at = (task: string, target: string, now: number) => proposeApproval(db, task, prop({ target }), now);
  ask(tasks[0], { target: "late" }, midnight - 24 * H - 1); // yesterday's does not count
  for (const task of tasks.slice(0, 5)) for (const target of ["x", "y"]) ask(task, { target }, midnight - 24 * H);
  const eleventh = at(tasks[5], "x", midnight - 1);
  assert.deepEqual([code(eleventh), (eleventh as { message: string }).message.endsWith("2027-01-05T15:00:00.000Z")], ["FW-E-FATIGUE", true]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM approval").get()!.n, 11, "nothing recorded");
  for (const target of ["x2", "y2"]) assert.equal(row(ask(tasks[5], { target }, midnight)).status, "pending");
  assert.equal(code(at(tasks[5], "z2", midnight)), "FW-E-FATIGUE", "the task's own limit, with 8 left for the day");
  assert.equal(at(tasks[0], "z2", midnight).ok, true);
});

test("AC-1: a decided request still counts; a batch counts once; asking again for the same thing does not count", (t) => {
  const { db, ask, row, drop, sync } = setup(t), task = taskIn(db, "running").id;
  const batch = [1, 2, 3].map((n) => ({ target: `m${n}`, artifact: Buffer.from(String(n)) }));
  const first = ask(task, { action: "memory.promote", batch });
  assert.deepEqual(JSON.parse(row(first).payload_json).params.batch, batch.map((b) => ({ target: b.target, artifact_sha256: sha256(b.artifact.toString()) })));
  sync();
  drop(first, "denial.json", DENIED);
  sync();
  const second = ask(task);
  assert.equal(ask(task, { view: { ...VIEW, why: "again" } }), second, "still waiting: the same ID");
  assert.equal(code(proposeApproval(db, task, prop({ artifact: Buffer.from("b") }), NOON)), "FW-E-FATIGUE", "other bytes are another request");
  assert.equal(code(proposeApproval(db, task, prop(), NOON + 24 * H - 1)), undefined, "not after its end");
  assert.notEqual(ask(task, {}, NOON + 24 * H), second, "an expired request is not handed out again");
});

test("AC-2: each action has its expiry and required fields; bad requests are FW-E-INPUT", (t) => {
  const { db, row } = setup(t), hours: Record<string, number> = { "plan.approve": 72, "design.approve": 72, "deploy.production": 2, "db.migrate": 1,
    "message.send": 4, "ads.spend": 1, "store.submit": 24, "marketplace.publish": 24, "price.change": 4, "legal.publish": 24, "brand.publish": 24,
    "trademark.file": 24, "refund.issue": 4, "policy.change": 24, "secret.rotate": 1, "prd.approve": 72, "project.start": 72, "service.advance": 72,
    "memory.promote": 168, "plan.resume": 24 };
  assert.deepEqual(Object.keys(ACTIONS).sort(), Object.keys(hours).sort());
  const batched = ["prd.approve", "project.start", "memory.promote", "plan.resume"], item = { target: "i", artifact: Buffer.from("i") };
  let day = 0;
  for (const [action, h] of Object.entries(hours)) {
    const now = NOON + ++day * 24 * H, task = taskIn(db, "running").id, r = row(value(proposeApproval(db, task, prop({ action, ...FIELDS }), now)).id);
    assert.equal(r.expires_at - now, h * H, action);
    assert.equal(code(proposeApproval(db, task, prop({ action, ...FIELDS, batch: [item] }), now)), batched.includes(action) ? undefined : "FW-E-INPUT", action);
  }
  const task = taskIn(db, "running").id, later = NOON + ++day * 24 * H;
  const bad: [string, Partial<ApprovalProposal>][] = [
    ["no such action", { action: "x" }], ["inherited name", { action: "constructor" }], ["no plan_hash", { action: "plan.approve" }],
    ["no self_mod_paths", { action: "design.approve" }], ["no commit", { action: "deploy.production" }], ["no commit", { action: "db.migrate" }],
    ["no limit", { action: "ads.spend" }], ["bad plan_hash", { action: "plan.approve", plan_hash: "A" }], ["no target", { target: "" }],
    ["fraction", { params: { a: 0.5 } }], ["batch in params", { params: { batch: [] } }], ["empty batch", { action: "prd.approve", batch: [] }],
    ["6 items", { action: "memory.promote", batch: Array(6).fill(item) }], ["item without target", { action: "prd.approve", batch: [{ ...item, target: "" }] }],
  ];
  for (const [name, o] of bad) assert.equal(code(proposeApproval(db, task, prop(o), later)), "FW-E-INPUT", name);
  assert.equal(code(proposeApproval(db, "tsk_none", prop(), later)), "FW-E-NOTFOUND");
});

test("AC-3: the approval page reads the Gateway's file as it is, and its signature or an expiry comes back", async (t) => {
  const { port, dir, clock } = await serve(), { db, row, events } = setup(t), root = path.join(dir, "approvals");
  const origin = `http://localhost:${port}`, enc = (b: Buffer) => b.toString("base64url"), k = newKey();
  const token = newRegistration(dir, "iPhone", clock.now), o = (await post(port, `/api/register/${token}/options`, {})).json;
  const r = create(k, { challenge: Buffer.from(o.challenge, "base64url"), origin });
  const reg = await post(port, `/api/register/${token}/complete`, { credentialId: r.credentialId, clientDataJSON: enc(r.clientDataJSON),
    authenticatorData: enc(r.authenticatorData), publicKey: enc(r.publicKey), publicKeyAlgorithm: r.publicKeyAlgorithm });
  acceptCandidate(dir, reg.json.candidate);

  const task = taskIn(db, "awaiting_approval");
  const { id } = value(proposeApproval(db, task.id, prop({ params: { 나: 1 }, agentNote: "<b>note</b>" }), clock.now));
  assert.deepEqual(syncApprovals(db, root, { now: clock.now }), []);
  const page = await req(port, "GET", `/api/approvals/${id}`);
  assert.deepEqual([page.status, page.json.payload_hash, page.json.view], [200, row(id).payload_hash, { ...VIEW, agent_note: "<b>note</b>" }]);
  assert.deepEqual(page.json.payload, { schema: 1, approval_id: id, action: "policy.change", task_id: task.id, target: "policy", params: { 나: 1 },
    artifact_sha256: sha256("a"), nonce: row(id).nonce, expires_at: clock.now + 24 * H });
  const c = (await post(port, `/api/approvals/${id}/options`, {})).json;
  const s = getAssertion(k, { challenge: Buffer.from(c.challenge, "base64url"), origin });
  assert.equal((await post(port, `/api/approvals/${id}/assertion`, { credentialId: s.credentialId, clientDataJSON: enc(s.clientDataJSON),
    authenticatorData: enc(s.authenticatorData), signature: enc(s.signature) })).status, 200);
  assert.deepEqual(syncApprovals(db, root, { now: clock.now }), []);
  assert.deepEqual([row(id).status, row(id).credential_id, row(id).signature, row(id).decided_at], ["approved", k.id, enc(s.signature), clock.now]);
  assert.deepEqual(readTask(db, task.id), task, "approved is only shown: the task waits for the Executor");
  assert.deepEqual(syncApprovals(db, root, { now: clock.now + 24 * H }), []);
  assert.deepEqual([row(id).status, readTask(db, task.id)!.state, events(id)], ["expired", "blocked", ["approval.requested", "approval.approved", "approval.expired"]]);
});

test("AC-4: a stop before the file, or with half a file, leaves the same request to the next start", (t) => {
  const { db, file, root, ask, row } = setup(t), id = ask(taskIn(db, "running").id), before = row(id);
  mkdirSync(path.join(root, id), { recursive: true });
  writeFileSync(path.join(root, id, ".payload.json.tmp"), "{ half");
  const again = open(file);
  assert.deepEqual(syncApprovals(again, root, { now: NOON }), []);
  again.close();
  const f = JSON.parse(readFileSync(path.join(root, id, "payload.json"), "utf8"));
  assert.deepEqual([f.payload.nonce, f.payload_hash, readdirSync(path.join(root, id))], [before.nonce, before.payload_hash, ["payload.json"]]);
  rmSync(root, { recursive: true });
  syncApprovals(db, root, { now: NOON });
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, id, "payload.json"), "utf8")), f, "a wiped run folder gets the same file");
});

test("AC-4: a planted link is not written through; modes without and with a group", (t) => {
  const { db, root, ask, sync } = setup(t), id = ask(taskIn(db, "running").id), dir = path.join(root, id), victim = path.join(root, "victim");
  const mode = (p: string) => (statSync(p).mode & 0o7777).toString(8);
  mkdirSync(dir, { recursive: true });
  writeFileSync(victim, "keep");
  symlinkSync(victim, path.join(dir, ".payload.json.tmp"));
  assert.deepEqual(sync(), []);
  assert.equal(readFileSync(victim, "utf8"), "keep");
  assert.deepEqual([root, dir, path.join(dir, "payload.json")].map(mode), ["700", "700", "600"]);
  rmSync(path.join(dir, "payload.json"));
  assert.deepEqual(sync(NOON + 2, process.getgid!()), []);
  assert.deepEqual([root, dir, path.join(dir, "payload.json")].map(mode), ["2750", "3770", "640"]);
});

test("AC-5: a denial cancels and an expiry blocks the task that waits for it, and no other", (t) => {
  const { db, ask, row, drop, sync, events } = setup(t);
  const end = (task: string, how: "deny" | "expire") => {
    const id = ask(task, { target: task });
    sync();
    if (how === "deny") drop(id, "denial.json", DENIED);
    assert.deepEqual(sync(how === "deny" ? NOON + 2 : NOON + 24 * H), []);
    assert.deepEqual([row(id).status, events(id).at(-1)], how === "deny" ? ["denied", "approval.denied"] : ["expired", "approval.expired"]);
    const { state, resume_state } = readTask(db, task)!;
    return [state, resume_state];
  };
  assert.deepEqual(end(taskIn(db, "awaiting_approval").id, "deny"), ["cancelled", null]);
  assert.deepEqual(end(taskIn(db, "running").id, "deny"), ["running", null]);
  assert.deepEqual(end(taskIn(db, "awaiting_approval").id, "expire"), ["blocked", "awaiting_approval"]);
  assert.deepEqual(end(taskIn(db, "running").id, "expire"), ["running", null]);
  const hook = taskIn(db, "reviewing"), id = ask(hook.id); // asked before the task began to wait: not the answer it waits for
  db.prepare("UPDATE task SET state = 'awaiting_approval', version = version + 1 WHERE id = ?").run(hook.id);
  sync(NOON + 24 * H);
  assert.deepEqual([row(id).status, readTask(db, hook.id)!.state], ["expired", "awaiting_approval"]);
});

test("AC-5: a stop between the task and the request is finished by the next sync", (t) => {
  const { db, root, ask, row, drop, sync } = setup(t), task = taskIn(db, "awaiting_approval"), id = ask(task.id);
  sync();
  drop(id, "denial.json", DENIED);
  const other = ask(taskIn(db, "running").id);
  db.exec("CREATE TEMP TRIGGER stop_here BEFORE UPDATE ON main.approval BEGIN SELECT RAISE(ABORT, 'stopped'); END");
  assert.deepEqual(sync(), [`${id}: stopped`]);
  assert.deepEqual([readTask(db, task.id)!.state, row(id).status], ["cancelled", "pending"]);
  assert.ok(existsSync(path.join(root, other, "payload.json")), "the next request is not held up");
  db.exec("DROP TRIGGER stop_here");
  assert.deepEqual(sync(), []);
  assert.deepEqual([readTask(db, task.id)!.version, row(id).status], [task.version + 1, "denied"]);
  assert.equal(firstBrokenEvent(db), null);
});

test("AC-6: a decision file that is not one for this request changes nothing and is recorded once", (t) => {
  const { db, root, ask, row, drop, sync, events } = setup(t);
  const whole = (id: string, more = "") => `{"schema":1,"approval_id":"${id}","payload_hash":"${row(id).payload_hash}","decided_at":${NOON + 1},"credential_id":"c","signature":"s","precheck":{"ok":true}${more}}`;
  const cases: [string, (f: string, id: string) => void][] = [
    ["broken JSON", (f) => writeFileSync(f, "{")], ["duplicate key", (f, id) => writeFileSync(f, whole(id, ',"schema":1'))], ["null", (f) => writeFileSync(f, "null")],
    ["not UTF-8", (f, id) => writeFileSync(f, Buffer.from(whole(id, ',"x":"\xff"'), "latin1"))], ["too large", (f, id) => writeFileSync(f, whole(id) + " ".repeat(64 * 1024))],
    ["link", (f, id) => { writeFileSync(`${f}.x`, whole(id)); symlinkSync(`${f}.x`, f); }], ["folder", (f) => mkdirSync(f)],
    ["other schema", (_, id) => drop(id, "assertion.json", { ...SIGNED, schema: 2 })], ["other ID", (_, id) => drop(id, "assertion.json", { ...SIGNED, approval_id: "apr_1" })],
    ["other hash", (_, id) => drop(id, "assertion.json", { ...SIGNED, payload_hash: "0".repeat(64) })],
    ["from the future", (_, id) => drop(id, "assertion.json", { ...SIGNED, decided_at: NOON + 3 })],
    ["before the request", (_, id) => drop(id, "assertion.json", { ...SIGNED, decided_at: NOON - 1 })],
    ["time is text", (_, id) => drop(id, "assertion.json", { ...SIGNED, decided_at: String(NOON + 1) })],
    ["precheck failed", (_, id) => drop(id, "assertion.json", { ...SIGNED, precheck: { ok: false } })], ["no precheck", (_, id) => drop(id, "assertion.json", { ...SIGNED, precheck: null })],
    ["no signature", (_, id) => drop(id, "assertion.json", { ...SIGNED, signature: "" })], ["no credential", (_, id) => drop(id, "assertion.json", { ...SIGNED, credential_id: 1 })],
  ];
  cases.forEach(([name, make], i) => {
    const id = ask(taskIn(db, "running").id, { action: "project.start" }, i < 10 ? NOON - 24 * H : NOON); // 10 a day
    sync(NOON);
    make(path.join(root, id, "assertion.json"), id);
    assert.deepEqual([sync(), sync(), row(id).status, events(id)], [[], [], "pending", ["approval.requested", "approval.assertion_refused"]], name);
  });
});

test("AC-6: a changed payload.json stops the request", (t) => {
  const { db, root, ask, row, drop, sync, events } = setup(t);
  const fresh = () => { const id = ask(taskIn(db, "running").id); sync(); return id; };
  const forged = fresh();
  writeFileSync(path.join(root, forged, "payload.json"), "{}");
  drop(forged, "assertion.json", SIGNED);
  assert.deepEqual([sync(), sync(), row(forged).status, events(forged)], [[], [], "pending", ["approval.requested", "approval.tamper_suspected"]]);
  assert.equal(readFileSync(path.join(root, forged, "payload.json"), "utf8"), "{}", "kept as evidence");
  const folder = fresh();
  rmSync(path.join(root, folder, "payload.json"));
  mkdirSync(path.join(root, folder, "payload.json"));
  assert.deepEqual([sync(), events(folder)], [[], ["approval.requested", "approval.tamper_suspected"]]);
});

test("AC-6: a denial wins; a refused file can be put right; a reason is 1 to 500 characters; a decision is final", (t) => {
  const { db, ask, row, drop, sync, events } = setup(t);
  const fresh = () => { const id = ask(taskIn(db, "running").id); sync(); return id; };
  const both = fresh();
  drop(both, "assertion.json", SIGNED);
  drop(both, "denial.json", DENIED);
  sync();
  assert.equal(row(both).status, "denied");
  const fixed = fresh();
  for (const reason of ["", "x".repeat(501), 1]) { drop(fixed, "denial.json", { reason }); sync(); assert.equal(row(fixed).status, "pending"); }
  drop(fixed, "denial.json", { reason: "x".repeat(500) });
  sync();
  assert.deepEqual([row(fixed).status, events(fixed)], ["denied", ["approval.requested", "approval.denial_refused", "approval.denied"]]);
  const signed = fresh();
  drop(signed, "assertion.json", SIGNED);
  sync();
  drop(signed, "denial.json", DENIED);
  assert.deepEqual([sync(), row(signed).status], [[], "approved"], "a decision is final");
  assert.notEqual(ask(row(signed).task_id), signed, "only a waiting request is handed out again");
});

const SET: Record<string, string> = { approved: ", decided_at = 1, decided_by = 'l', credential_id = 'c', signature = 's'", denied: ", decided_at = 1, decided_by = 'l'", consumed: ", consumed_at = 2, outcome = 'succeeded'" };
const goSql = (id: string, to: string) => `UPDATE approval SET status = '${to}'${SET[to] ?? ""} WHERE id = '${id}'`;

test("AC-7: the table allows only the plan's 7 steps", (t) => {
  const { db, ask, row } = setup(t), states = ["pending", "approved", "denied", "expired", "consumed", "revoked"];
  const allowed: Record<string, string[]> = { pending: ["approved", "denied", "expired", "revoked"], approved: ["consumed", "expired", "revoked"] };
  const go = (id: string, to: string) => db.exec(goSql(id, to));
  let day = 0;
  for (const from of states) for (const to of states) {
    const id = ask(taskIn(db, "running").id, {}, NOON + ++day * 24 * H);
    if (from === "consumed") go(id, "approved");
    if (from !== "pending") go(id, from);
    if (allowed[from]?.includes(to)) { go(id, to); assert.equal(row(id).status, to); }
    else assert.throws(() => go(id, to), /FW-E-CONFLICT/, `${from} -> ${to}`);
  }
});

test("AC-7: the table keeps bound values and decisions and refuses REPLACE and DELETE", (t) => {
  const { db, ask } = setup(t), a = ask(taskIn(db, "running").id), b = ask(taskIn(db, "running").id), task = taskIn(db, "ready").id;
  db.exec(goSql(b, "approved"));
  const rows = () => JSON.stringify(db.prepare("SELECT * FROM approval ORDER BY id").all()), before = rows();
  const copy = (id: string, nonce: string) => `INTO approval SELECT ${id}, task_id, task_version, action, payload_json, payload_hash, view_json, ${nonce}, 'pending', requested_at, expires_at, NULL, NULL, NULL, NULL, NULL, NULL FROM approval WHERE id = '${a}'`;
  for (const sql of [
    `REPLACE ${copy("id", "'nonce-nonce-nonce-nonce'")}`, `REPLACE ${copy("'apr_x'", "nonce")}`, `INSERT ${copy("id", "nonce")} `,
    `INSERT ${copy("'apr_x'", "'nonce-nonce-nonce-nonce'").replace("'pending'", "'expired'")}`,
    `INSERT ${copy("'apr_x'", "'nonce-nonce-nonce-nonce'").replace("NULL", "1")}`, `INSERT ${copy("'apr_x'", "'short'")}`,
    ...[`task_id = '${task}'`, "task_version = 9", "action = 'x'", "payload_json = '{}'", `payload_hash = '${"0".repeat(64)}'`, "view_json = '{}'",
      "nonce = 'nonce-nonce-nonce-nonce'", "requested_at = 1", "expires_at = expires_at + 1", "id = 'apr_y'"].map((s) => `UPDATE OR REPLACE approval SET status = 'expired', ${s} WHERE id = '${a}'`),
    ...["decided_at = 9", "decided_by = 'x'", "credential_id = 'x'", "signature = 'x'"].map((s) => `UPDATE approval SET status = 'revoked', ${s} WHERE id = '${b}'`),
    ...["decided_at = NULL", "decided_by = NULL", "credential_id = NULL", "signature = NULL"].map((s) => `UPDATE approval SET status = 'approved'${SET.approved}, ${s} WHERE id = '${a}'`),
    `UPDATE approval SET status = 'denied' WHERE id = '${a}'`, `UPDATE approval SET status = 'consumed', consumed_at = 2 WHERE id = '${b}'`,
    `UPDATE approval SET status = 'consumed', outcome = 'failed' WHERE id = '${b}'`, `UPDATE approval SET status = 'expired', outcome = 'failed' WHERE id = '${b}'`,
    "DELETE FROM approval",
  ]) assert.throws(() => db.exec(sql), /FW-E-CONFLICT|constraint|set more than once|duplicate/i, sql);
  assert.equal(rows(), before);
});

test("AC-2: a request whose file would be over 64 KiB is FW-E-INPUT; one at the limit is not taken for a changed file", (t) => {
  const { db, root, row, sync, events } = setup(t), task = taskIn(db, "running").id;
  const size = (n: number, now = NOON) => proposeApproval(db, task, prop({ params: { x: "x".repeat(n) } }), now);
  const id = value(size(0)).id;
  sync();
  const room = 64 * 1024 - statSync(path.join(root, id, "payload.json")).size;
  assert.equal(code(size(room + 1)), "FW-E-INPUT");
  const full = value(size(room)).id;
  assert.deepEqual([sync(), sync(), row(full).status, events(full)], [[], [], "pending", ["approval.requested"]]);
});

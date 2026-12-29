// Task creation and state transitions (DS-10 5.3, 7). Each call is one transaction: task row, event, idempotency record.
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { validate, type Task } from "../../../schemas/src/index.ts";
import { appendEvent, insertOutbox, insertTask, once, readTask, updateState } from "../adapters/sqlite/store.ts";
import { canonical, sha256 } from "../domain/event.ts";
import { FwError, type Result, type TaskView, type TransitionRequest } from "../domain/task.ts";

const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A prefix + ULID: 48 bits of time, 80 random bits. */
export function newId(prefix: string, now: number): string {
  let n = (BigInt(now) << 80n) | BigInt(`0x${randomBytes(10).toString("hex")}`), s = "";
  for (let i = 0; i < 26; i++, n >>= 5n) s = B32[Number(n & 31n)] + s;
  return `${prefix}_${s}`;
}

function checkSpec(spec: unknown): Task {
  const r = validate("task", spec);
  if (!r.ok) throw new FwError("FW-E-INPUT", r.issues.map((i) => `${i.path || "/"} ${i.message}`).join("; "));
  const ids = (spec as Task).acceptance.map((a) => a.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new FwError("FW-E-INPUT", `acceptance id ${dup} is used twice`);
  return spec as Task;
}

export function createTask(db: DatabaseSync, spec: unknown, actor: string, key: string): Result<TaskView> {
  return once(db, key, { op: "createTask", spec, actor }, () => {
    const t = checkSpec(spec), at = Date.now(), id = newId("tsk", at), spec_json = canonical(t);
    insertTask(db, { ...t, id, spec_json }, at);
    appendEvent(db, key, { type: "task.created", actor, task_id: id, payload: { version: 1, spec_sha256: sha256(spec_json) }, at });
    return readTask(db, id)!;
  });
}

export function transition(db: DatabaseSync, id: string, req: TransitionRequest): Result<TaskView> {
  const { idempotencyKey: key, resumeState = null, payload = {}, ...rest } = req;
  return once(db, key, { op: "transition", id, ...rest, resumeState, payload }, () => {
    const at = Date.now();
    if (!updateState(db, id, req, at)) throw new FwError("FW-E-CONFLICT", `${id} is not ${req.from} at version ${req.version}`);
    const seq = appendEvent(db, key, { type: "task.transition", actor: req.actor, task_id: id, at,
      payload: { from: req.from, to: req.to, resume_state: resumeState, version: req.version + 1, data: payload, ...(req.retry && { retry: true }) } });
    req.outbox?.forEach((o, i) => insertOutbox(db, { id: newId("obx", at), event_seq: seq, kind: o.kind, key: `${key}#${i}`, payload: o.payload }, at));
    return readTask(db, id)!;
  });
}

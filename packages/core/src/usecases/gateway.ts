// The HITL Gateway (DS-10 5.9, plan 9.5): makes approval requests and follows them to approved, denied or expired.
// `approved` is a display state and moves nothing: the Executor (W1-8) checks the signature and consumes the approval.
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parseStrict, payloadHash, type ApprovalPayload } from "../../../approval-verify/src/index.ts";
import { MAX_FILE, readShared, writePayload } from "../adapters/approval-files.ts";
import { type ApprovalRow, countApprovals, decideApproval, insertApproval, openApprovals, type Decision } from "../adapters/sqlite/approvals.ts";
import { appendEvent, hasEvent, readTask, write } from "../adapters/sqlite/store.ts";
import { ACTIONS, DAILY, dayStart, nextDay } from "../domain/approval.ts";
import { canonical } from "../domain/event.ts";
import { FwError, type Result } from "../domain/task.ts";
import { newId, transition } from "./tasks.ts";

/** Made by core code. An artifact is given as bytes and hashed here: no caller, and no agent, hands in a hash of one. */
export interface ApprovalProposal {
  action: string; target: string; artifact: Uint8Array; params?: Record<string, unknown>;
  batch?: { target: string; artifact: Uint8Array }[];
  commit_sha?: string; plan_hash?: string; self_mod_paths?: string[]; max_spend_micro_usd?: number;
  /** The facts on the approval page, written by core code. */
  view: { what: string; why: string; undo: string; risk: string; cost?: string };
  /** The agent's own words, shown apart from the facts as plain text. */
  agentNote?: string;
}

const input = (message: string) => new FwError("FW-E-INPUT", message);
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The payload without the fields each request gets anew: what the leader is asked to approve. */
function content(task: string, p: ApprovalProposal) {
  const rule = Object.hasOwn(ACTIONS, p.action) ? ACTIONS[p.action] : undefined;
  if (!rule) throw input(`unknown action ${p.action}`);
  const missing = rule.needs?.find((f) => p[f as keyof ApprovalProposal] === undefined);
  if (missing) throw input(`${p.action} needs ${missing}`);
  if (p.params && Object.hasOwn(p.params, "batch")) throw input("give batch items as batch, not in params");
  if (p.batch && !rule.batch) throw input(`${p.action} is approved one at a time`);
  if (p.batch && (p.batch.length === 0 || p.batch.length > rule.batch!.max)) throw input(`${p.batch.length} batch items are not allowed for ${p.action}`);
  if (p.batch?.some((b) => !b.target)) throw input("a batch item has no target");
  const batch = p.batch?.map((b) => ({ target: b.target, artifact_sha256: hash(b.artifact) }));
  const { commit_sha, plan_hash, self_mod_paths, max_spend_micro_usd } = p;
  return { hours: rule.hours, fields: { schema: 1, action: p.action, task_id: task, target: p.target, params: { ...p.params, ...(batch && { batch }) },
    artifact_sha256: hash(p.artifact), ...defined({ commit_sha, plan_hash, self_mod_paths, max_spend_micro_usd }) } };
}

function checkLimits(db: DatabaseSync, task: string, now: number) {
  const since = dayStart(now), again = new Date(nextDay(now)).toISOString();
  if (countApprovals(db, since) >= DAILY.all) throw new FwError("FW-E-FATIGUE", `${DAILY.all} approvals were requested today; ask again from ${again}`);
  if (countApprovals(db, since, task) >= DAILY.perTask) throw new FwError("FW-E-FATIGUE", `${task} has requested ${DAILY.perTask} approvals today; ask again from ${again}`);
}

/** Records a request and returns its ID; the same content still waiting returns the ID it has. A task that waits for the
 *  answer goes to awaiting_approval first. syncApprovals writes the file. */
export function proposeApproval(db: DatabaseSync, task: string, p: ApprovalProposal, now = Date.now()): Result<{ id: string }> {
  return write(db, () => {
    const { hours, fields } = content(task, p), t = readTask(db, task);
    if (!t) throw new FwError("FW-E-NOTFOUND", `no task ${task}`);
    const same = openApprovals(db).find((a) => a.status === "pending" && a.expires_at > now && sameContent(a, fields));
    if (same) return { id: same.id };
    checkLimits(db, task, now);
    const id = newId("apr", now), nonce = randomBytes(16).toString("base64url"), expires_at = now + hours * 3_600_000;
    const payload = { ...fields, approval_id: id, nonce, expires_at }, h = payloadHash(payload);
    if (!h.ok) throw input(h.message);
    const row = { id, task_id: task, task_version: t.version, action: p.action, payload_json: canonical(payload), payload_hash: h.value,
      view_json: canonical({ ...defined(p.view), ...(p.agentNote !== undefined && { agent_note: p.agentNote }) }), nonce, requested_at: now, expires_at };
    if (Buffer.byteLength(payloadFile(row)) > MAX_FILE) throw input("the request is larger than 64 KiB");
    insertApproval(db, row);
    event(db, id, "requested", task, { action: p.action, payload_hash: h.value, expires_at }, now);
    return { id };
  });
}

function sameContent(a: ApprovalRow, fields: object): boolean {
  const { approval_id, nonce, expires_at, ...rest } = JSON.parse(a.payload_json) as ApprovalPayload;
  return canonical(rest) === canonical(fields);
}

/** At most one event of a type per approval. IDs, hashes and numbers only (plan 10.11 rule 5). */
function event(db: DatabaseSync, id: string, type: string, task: string, payload: Record<string, unknown>, at: number) {
  const key = `approval.${type}:${id}`;
  if (!hasEvent(db, key)) appendEvent(db, key, { type: `approval.${type}`, actor: "fw-core", task_id: task, payload: { approval_id: id, ...payload }, at });
}

export const payloadFile = (a: Pick<ApprovalRow, "payload_json" | "payload_hash" | "view_json">) =>
  `${JSON.stringify({ payload: JSON.parse(a.payload_json), payload_hash: a.payload_hash, view: JSON.parse(a.view_json) }, null, 2)}\n`;

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** The decision in a file the approval page wrote, or null when there is no file. Throws when it is not one for this request. */
function decisionIn(root: string, a: ApprovalRow, name: "denial" | "assertion", now: number): Decision | null {
  const text = readShared(root, a.id, `${name}.json`);
  if (text === null) return null;
  const r = parseStrict(text), f = (r.ok ? r.value : null) as Record<string, unknown> | null;
  if (typeof f !== "object" || f === null || f.schema !== 1) throw new Error("not a decision");
  if (f.approval_id !== a.id || f.payload_hash !== a.payload_hash) throw new Error("for another request");
  const at = f.decided_at;
  if (!Number.isSafeInteger(at) || Number(at) < a.requested_at || Number(at) > now) throw new Error("bad decided_at");
  const decided = { decided_at: Number(at), decided_by: "leader" };
  if (name === "denial") {
    if (!isStr(f.reason) || f.reason.length > 500) throw new Error("bad reason");
    return { status: "denied", ...decided };
  }
  if (!isStr(f.credential_id) || !isStr(f.signature) || (f.precheck as { ok?: unknown } | null)?.ok !== true) throw new Error("not a checked signature");
  return { status: "approved", ...decided, credential_id: f.credential_id, signature: f.signature };
}

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.value;
}

/** Moves the task that waits for this request, then the request. A stop in between is finished by the next call:
 *  the task has moved on by then and only the request is left. */
function decide(db: DatabaseSync, a: ApprovalRow, d: Decision, now: number) {
  const t = readTask(db, a.task_id)!, to = d.status === "denied" ? "cancelled" : "blocked";
  if (d.status !== "approved" && t.state === "awaiting_approval" && t.version === a.task_version)
    value(transition(db, t.id, { from: t.state, to, version: t.version, actor: d.status === "denied" ? "leader" : "fw-core",
      idempotencyKey: `approval.${d.status}.task:${a.id}`, ...(to === "blocked" && { resumeState: "awaiting_approval" as const }),
      payload: { reason: `approval_${d.status}`, approval_id: a.id } }));
  value(write(db, () => { if (decideApproval(db, a, d)) event(db, a.id, d.status, a.task_id, {}, now); }));
}

function syncOne(db: DatabaseSync, root: string, a: ApprovalRow, now: number, gid?: number) {
  if (now >= a.expires_at) return decide(db, a, { status: "expired" }, now);
  if (a.status !== "pending") return;
  const refuse = (type: string, payload = {}) => { value(write(db, () => event(db, a.id, type, a.task_id, payload, now))); };
  let found: string | null;
  try { found = readShared(root, a.id, "payload.json"); } catch { found = ""; }
  if (found === null) writePayload(root, a.id, payloadFile(a), gid);
  else if (found !== payloadFile(a)) return refuse("tamper_suspected");
  for (const name of ["denial", "assertion"] as const) { // a denial wins over a signature
    let d: Decision | null;
    try { d = decisionIn(root, a, name, now); } catch { refuse(`${name}_refused`); continue; }
    if (d) return decide(db, a, d, now);
  }
}

/** Brings every open request in step with its files and the clock. One that fails does not hold up the rest: its error is returned. */
export function syncApprovals(db: DatabaseSync, root: string, o: { now?: number; gid?: number } = {}): string[] {
  const errors: string[] = [];
  for (const a of openApprovals(db)) {
    try { syncOne(db, root, a, o.now ?? Date.now(), o.gid); } catch (e) { errors.push(`${a.id}: ${(e as Error | null)?.message}`); }
  }
  return errors;
}

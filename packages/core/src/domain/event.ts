// Event hash chain (DS-10 5.4): SHA256(prev_hash || canonical_json(type, actor, task_id, payload, at)).
import { createHash } from "node:crypto";
import { canonicalize } from "../../../approval-verify/src/index.ts";
import { FwError } from "./task.ts";

export interface EventBody { type: string; actor: string; task_id: string | null; payload: unknown; at: number }

export const GENESIS = "0".repeat(64);
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function canonical(value: unknown): string {
  const r = canonicalize(value);
  if (!r.ok) throw new FwError("FW-E-INPUT", r.message);
  return r.value;
}

export const eventHash = (prev: string, e: EventBody) =>
  sha256(prev + canonical({ type: e.type, actor: e.actor, task_id: e.task_id, payload: e.payload, at: e.at }));

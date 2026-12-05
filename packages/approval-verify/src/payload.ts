// Approval payload (plan appendix D.3, DS-04 5.1). Field shapes only: which conditional fields each action
// needs is the HITL Gateway's check (DS-10).
import { createHash } from "node:crypto";
import { canonicalize } from "./canonicalize.ts";
import { fail, ok, type Result } from "./result.ts";

export type Hex64 = string;
export interface ApprovalPayload {
  schema: 1; approval_id: string; action: string; task_id: string; target: string;
  params: Record<string, unknown>; artifact_sha256: Hex64; nonce: string; expires_at: number;
  commit_sha?: string; plan_hash?: Hex64; self_mod_paths?: string[]; max_spend_micro_usd?: number;
}

const HEX64 = /^[0-9a-f]{64}$/, HEX40 = /^[0-9a-f]{40}$/, B64URL22 = /^[A-Za-z0-9_-]{22,}$/;
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const CHECKS: Record<string, [required: boolean, test: (v: unknown) => boolean]> = {
  schema: [true, (v) => v === 1],
  approval_id: [true, (v) => isStr(v) && /^apr_[A-Za-z0-9]{1,64}$/.test(v)],
  action: [true, isStr], task_id: [true, isStr], target: [true, isStr],
  params: [true, isObj],
  artifact_sha256: [true, (v) => isStr(v) && HEX64.test(v)],
  nonce: [true, (v) => isStr(v) && B64URL22.test(v)],          // base64url, 22+ chars = 128+ bits
  expires_at: [true, (v) => Number.isSafeInteger(v) && (v as number) > 0],
  commit_sha: [false, (v) => isStr(v) && HEX40.test(v)],
  plan_hash: [false, (v) => isStr(v) && HEX64.test(v)],
  self_mod_paths: [false, (v) => Array.isArray(v) && v.every(isStr)],
  max_spend_micro_usd: [false, (v) => Number.isSafeInteger(v) && (v as number) >= 0],
};

/** Shape check: every required field, no undefined field (appendix D preamble). */
export function checkPayload(p: unknown): Result<ApprovalPayload> {
  if (!isObj(p)) return fail("APV_SCHEMA", "payload is not an object");
  for (const k of Object.keys(p)) if (!Object.hasOwn(CHECKS, k)) return fail("APV_SCHEMA", `undefined field ${k}`);
  for (const [k, [req, test]] of Object.entries(CHECKS)) {
    if (!Object.hasOwn(p, k)) { if (req) return fail("APV_SCHEMA", `missing ${k}`); continue; }
    if (!test(p[k])) return fail("APV_SCHEMA", `bad ${k}`);
  }
  return ok(p as unknown as ApprovalPayload);
}

/** SHA-256 of the canonical form, 64 lowercase hex. */
export function payloadHash(p: unknown): Result<Hex64> {
  const c = checkPayload(p);
  if (!c.ok) return c;
  const s = canonicalize(p);
  return s.ok ? ok(createHash("sha256").update(s.value, "utf8").digest("hex")) : s;
}

// The core sockets' wire format (DS-10 5.8, 7; plan 5.4.6 rule 2): a 4-byte big-endian length, then that many bytes of JSON.
import type { FwErrorCode, Result } from "../../domain/task.ts";

export const MAX_MESSAGE = 1 << 20;

export interface Request { id: string; method: string; params: Record<string, unknown>; idempotency_key?: string; task_token?: string }
export type Response = { id: string; ok: true; value: unknown }
  | { id: string; ok: false; code: FwErrorCode; retryable: boolean; message: string; next: string };

const NEXT: Record<FwErrorCode, [retryable: boolean, next: string]> = {
  "FW-E-CONFLICT": [true, "read again and retry, at most 3 times"],
  "FW-E-INPUT": [false, "fix the request"],
  "FW-E-TRANSITION": [false, "read the task's state; this transition is not allowed"],
  "FW-E-RISK-LOWER": [false, "a risk level is never lowered"],
  "FW-E-TAINT": [false, "a taint mark is never removed"],
  "FW-E-AUTH": [false, "use this task's token on this task's socket"],
  "FW-E-RATE": [true, "wait 1 second and retry"],
  "FW-E-UNSUPPORTED": [false, "this method is not available yet"],
  "FW-E-NOTFOUND": [false, "check the ID with fw status"],
  "FW-E-READONLY": [false, "fw-core started read-only; follow the database damage runbook (plan 16.3)"],
  "FW-E-FATIGUE": [false, "ask again after midnight (Asia/Seoul)"],
};

export function frame(msg: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(msg), "utf8"), head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
}

/** Splits a byte stream into message bodies. */
export class Framer {
  #buf = Buffer.alloc(0);
  /** The whole messages so far; null once a length is over MAX_MESSAGE, before its body is read (the caller closes). */
  push(chunk: Buffer): Buffer[] | null {
    this.#buf = Buffer.concat([this.#buf, chunk]);
    const out: Buffer[] = [];
    while (this.#buf.length >= 4) {
      const n = this.#buf.readUInt32BE(0);
      if (n > MAX_MESSAGE) return null;
      if (this.#buf.length < 4 + n) break;
      out.push(this.#buf.subarray(4, 4 + n));
      this.#buf = this.#buf.subarray(4 + n);
    }
    return out;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
const FIELDS: Record<string, [required: boolean, test: (v: unknown) => boolean]> = {
  id: [true, (v) => isText(v, 128)], method: [true, (v) => isText(v, 64)], params: [true, isObj],
  idempotency_key: [false, (v) => isText(v, 256)], task_token: [false, (v) => isText(v, 256)],
};

/** FW-E-INPUT for anything but a request object with only the defined fields. */
export function parseRequest(body: Buffer): Result<Request> {
  let msg: unknown;
  // fatal: invalid UTF-8 is refused, not turned into U+FFFD
  try { msg = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); } catch { return { ok: false, code: "FW-E-INPUT", message: "the message is not UTF-8 JSON" }; }
  if (!isObj(msg)) return { ok: false, code: "FW-E-INPUT", message: "the message is not an object" };
  for (const k of Object.keys(msg)) if (!Object.hasOwn(FIELDS, k)) return { ok: false, code: "FW-E-INPUT", message: `undefined field ${k}` };
  for (const [k, [req, test]] of Object.entries(FIELDS))
    if (Object.hasOwn(msg, k) ? !test(msg[k]) : req) return { ok: false, code: "FW-E-INPUT", message: `bad or missing ${k}` };
  return { ok: true, value: msg as unknown as Request };
}

export function reply(id: string, r: Result<unknown>): Response {
  if (r.ok) return { id, ok: true, value: r.value };
  const [retryable, next] = NEXT[r.code];
  return { id, ok: false, code: r.code, retryable, message: r.message, next };
}

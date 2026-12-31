// Task states and errors (plan 8.3, 8.6). Which transitions are allowed is data in packages/db/migrations, not code.
export const STATES = ["draft", "ready", "running", "verifying", "reviewing", "awaiting_approval", "merging", "done", "failed", "cancelled", "blocked"] as const;
export type TaskState = (typeof STATES)[number];
export type ResumeState = "ready" | "verifying" | "reviewing" | "awaiting_approval";

export const ERROR_CODES = ["FW-E-CONFLICT", "FW-E-INPUT", "FW-E-TRANSITION", "FW-E-RISK-LOWER", "FW-E-TAINT",
  "FW-E-AUTH", "FW-E-RATE", "FW-E-UNSUPPORTED", "FW-E-NOTFOUND", "FW-E-READONLY", "FW-E-FATIGUE"] as const;
export type FwErrorCode = (typeof ERROR_CODES)[number];
export type Result<T> = { ok: true; value: T } | { ok: false; code: FwErrorCode; message: string };
export class FwError extends Error {
  code: FwErrorCode;
  constructor(code: FwErrorCode, message: string) { super(message); this.code = code; }
}

export interface TaskView { id: string; state: TaskState; resume_state: ResumeState | null; version: number }
export interface TransitionRequest {
  from: TaskState; to: TaskState; version: number; actor: string; idempotencyKey: string;
  /** Required when `to` is blocked, refused otherwise. */
  resumeState?: ResumeState;
  /** IDs and numbers only, no personal data (plan 10.11 rule 5). */
  payload?: Record<string, unknown>;
  /** Adds one to the task's attempt count (start-up recovery of a dead run, plan 8.8). */
  retry?: boolean;
  /** External work, queued in the same transaction (DS-10 5.3 step 5, 5.5). */
  outbox?: { kind: string; payload: Record<string, unknown> }[];
}

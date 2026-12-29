// The outbox worker (DS-10 5.5): at least once, so every receiver gets the row's idempotency key and drops a repeat.
// The loop that calls drainOutbox, and stopping it during fw freeze, belong to fw-core (W1-2d).
import type { DatabaseSync } from "node:sqlite";
import { appendEvent, claimOutbox, finishOutbox, write, type OutboxRow } from "../adapters/sqlite/store.ts";

/** Returns the receiver's reference for the work done, such as a PR number. Throws on failure. */
export type Sender = (payload: unknown, idempotencyKey: string) => Promise<string | void>;

export const MAX_ATTEMPTS = 5;
/** 1, 2, 4, 8 minutes, ±20% (plan 8.6), after the 1st to 4th failure. */
export const backoff = (attempts: number, rand = Math.random()) => Math.round(60_000 * 2 ** (attempts - 1) * (0.8 + 0.4 * rand));

function value<T>(r: { ok: true; value: T } | { ok: false; code: string; message: string }): T {
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.value;
}

async function send(db: DatabaseSync, row: OutboxRow, senders: Record<string, Sender>, now: () => number) {
  try {
    const sender = senders[row.kind];
    if (!sender) throw new Error(`no sender for ${row.kind}`);
    const ref = await sender(JSON.parse(row.payload_json), row.idempotency_key);
    value(write(db, () => finishOutbox(db, row.id, "sent", { attempts: row.attempts, remote_ref: ref ?? null })));
  } catch (e) {
    const attempts = row.attempts + 1, at = now(), last_error = String((e as Error | null)?.message ?? e).slice(0, 500);
    value(write(db, () => {
      if (attempts < MAX_ATTEMPTS) return finishOutbox(db, row.id, "pending", { attempts, next_at: at + backoff(attempts), last_error });
      finishOutbox(db, row.id, "dead", { attempts, last_error });
      appendEvent(db, `outbox.dead:${row.id}`, { type: "outbox.dead", actor: "fw-core", task_id: null, payload: { outbox_id: row.id, kind: row.kind }, at });
    }));
  }
}

/** Sends every row due now, one at a time, and returns how many it took. */
export async function drainOutbox(db: DatabaseSync, senders: Record<string, Sender>, now = Date.now): Promise<number> {
  let n = 0;
  for (let row; (row = value(write(db, () => claimOutbox(db, now())))); n++) await send(db, row, senders, now);
  return n;
}

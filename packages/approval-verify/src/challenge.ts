// DS-04 5.2. Never random: always derived, so any process recomputes it from the payload without state.
import { createHash } from "node:crypto";
import type { Hex64 } from "./payload.ts";

const derive = (label: string, ...parts: Buffer[]) =>
  new Uint8Array(createHash("sha256").update(Buffer.concat([Buffer.from(label, "utf8"), Buffer.from([0]), ...parts])).digest());

/** SHA-256("fw-approval-v1" || 0x00 || payload hash, 32 raw bytes || UTF-8(nonce)) */
export function challengeFor(payloadHash: Hex64, nonce: string): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(payloadHash)) throw new Error("payload hash must be 64 lowercase hex");
  return derive("fw-approval-v1", Buffer.from(payloadHash, "hex"), Buffer.from(nonce, "utf8"));
}

/** Registration: SHA-256("fw-register-v1" || 0x00 || UTF-8(one-time token)). Stateless like approvals. */
export function registrationChallenge(token: string): Uint8Array {
  return derive("fw-register-v1", Buffer.from(token, "utf8"));
}

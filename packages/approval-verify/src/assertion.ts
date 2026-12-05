// verifyAssertion (DS-04 5.4): plan §9.5.1 order plus the payload-hash step; stops at the first failure.
import { createHash, createPublicKey, verify } from "node:crypto";
import { FLAG_UP, FLAG_UV, parseAuthData } from "./authdata.ts";
import { challengeFor } from "./challenge.ts";
import { checkClientData } from "./client-data.ts";
import type { StoredCredential } from "./credential.ts";
import { checkPayload, payloadHash, type ApprovalPayload, type Hex64 } from "./payload.ts";
import { fail, ok, type Result } from "./result.ts";

export interface AssertionInput {
  credentialId: string;        // base64url
  clientDataJSON: Uint8Array;
  authenticatorData: Uint8Array;
  signature: Uint8Array;       // DER
}
export interface VerifyContext {
  expectedOrigin: string;      // "http://localhost:7710" in production; tests use other ports
  rpId: string;                // "localhost"
  payload: unknown;            // the verifier's own copy, never the browser's
  expectedPayloadHash: Hex64;
  credentials: ReadonlyMap<string, StoredCredential>;
  now: number;                 // epoch ms, injected
}
export interface VerifiedApproval { approvalId: string; payloadHash: Hex64; credentialId: string; newSignCount: number }

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export function verifyAssertion(input: AssertionInput, ctx: VerifyContext): Result<VerifiedApproval> {
  // 0. the payload must have the D.3 shape before any field of it is trusted (expires_at, nonce)
  const shape = checkPayload(ctx.payload);
  if (!shape.ok) return shape;
  const p: ApprovalPayload = shape.value;
  // 1. known, not revoked
  const cred = ctx.credentials.get(input.credentialId);
  if (!cred || cred.id !== input.credentialId) return fail("APV_CREDENTIAL", "unknown credential");
  if (cred.revoked_at !== null) return fail("APV_CREDENTIAL", "credential is revoked");
  // 2. not expired
  if (!(ctx.now < p.expires_at)) return fail("APV_EXPIRED", `expired at ${p.expires_at}`);
  // 3. the payload the verifier holds is the one that was approved
  const h = payloadHash(p);
  if (!h.ok) return h;
  if (h.value !== ctx.expectedPayloadHash) return fail("APV_PAYLOAD", "payload hash differs from the expected hash");
  // 4-6. type, origin, challenge
  const cd = checkClientData(input.clientDataJSON, "webauthn.get", ctx.expectedOrigin, challengeFor(h.value, p.nonce));
  if (!cd.ok) return cd;
  // 7-9. authenticator data
  const ad = parseAuthData(input.authenticatorData);
  if (!ad) return fail("APV_AUTHDATA", "authenticatorData is shorter than 37 bytes");
  if (!ad.rpIdHash.equals(sha256(ctx.rpId))) return fail("APV_RPID", "rpIdHash does not match");
  if ((ad.flags & (FLAG_UP | FLAG_UV)) !== (FLAG_UP | FLAG_UV)) return fail("APV_FLAGS", "user presence and verification are both required");
  // 10. signature over authenticatorData || SHA-256(clientDataJSON)
  let good = false;
  try {
    const key = createPublicKey({ key: Buffer.from(cred.spki_der, "base64url"), format: "der", type: "spki" });
    good = verify("sha256", Buffer.concat([input.authenticatorData, sha256(input.clientDataJSON)]), { key, dsaEncoding: "der" }, input.signature);
  } catch { good = false; }
  if (!good) return fail("APV_SIGNATURE", "signature is not valid");
  // 11. counter: synced passkeys always send 0, so only compare when both are non-zero
  if (cred.sign_count !== 0 && ad.signCount !== 0 && ad.signCount <= cred.sign_count)
    return fail("APV_COUNTER", `sign count ${ad.signCount} is not above ${cred.sign_count}`);
  return ok({ approvalId: p.approval_id, payloadHash: h.value, credentialId: cred.id, newSignCount: ad.signCount });
}

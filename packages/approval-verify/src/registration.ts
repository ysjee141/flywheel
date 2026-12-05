// verifyRegistration (DS-04 5.3). The browser gives the SPKI via getPublicKey(), so no CBOR is parsed here.
import { createHash, createPublicKey } from "node:crypto";
import { FLAG_UP, FLAG_UV, parseAuthData } from "./authdata.ts";
import { registrationChallenge } from "./challenge.ts";
import { checkClientData } from "./client-data.ts";
import type { StoredCredential } from "./credential.ts";
import { fail, ok, type Result } from "./result.ts";

export interface RegistrationInput {
  credentialId: string;        // base64url rawId
  clientDataJSON: Uint8Array;
  authenticatorData: Uint8Array;  // response.getAuthenticatorData()
  publicKey: Uint8Array;       // response.getPublicKey(), SPKI DER
  publicKeyAlgorithm: number;  // response.getPublicKeyAlgorithm()
}
export interface RegistrationContext { expectedOrigin: string; rpId: string; token: string; label: string; now: number }

export const fingerprint = (spki: Uint8Array) => createHash("sha256").update(spki).digest("hex").slice(0, 16);

export function verifyRegistration(input: RegistrationInput, ctx: RegistrationContext): Result<StoredCredential> {
  const cd = checkClientData(input.clientDataJSON, "webauthn.create", ctx.expectedOrigin, registrationChallenge(ctx.token));
  if (!cd.ok) return cd;
  const ad = parseAuthData(input.authenticatorData);
  if (!ad) return fail("APV_AUTHDATA", "authenticatorData is shorter than 37 bytes");
  if (!ad.rpIdHash.equals(createHash("sha256").update(ctx.rpId).digest())) return fail("APV_RPID", "rpIdHash does not match");
  if ((ad.flags & (FLAG_UP | FLAG_UV)) !== (FLAG_UP | FLAG_UV)) return fail("APV_FLAGS", "user presence and verification are both required");
  if (input.publicKeyAlgorithm !== -7) return fail("APV_SIGNATURE", `algorithm ${input.publicKeyAlgorithm} is not ES256 (-7)`);
  try {
    const k = createPublicKey({ key: Buffer.from(input.publicKey), format: "der", type: "spki" });
    if (k.asymmetricKeyType !== "ec" || k.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("not P-256");
  } catch { return fail("APV_SIGNATURE", "public key is not a P-256 EC key"); }
  if (!/^[A-Za-z0-9_-]{16,}$/.test(input.credentialId)) return fail("APV_CREDENTIAL", "credential ID is not base64url");
  const spki = Buffer.from(input.publicKey);
  return ok({ id: input.credentialId, label: ctx.label, spki_der: spki.toString("base64url"), sign_count: ad.signCount,
    created_at: ctx.now, revoked_at: null, fingerprint: fingerprint(spki) });
}

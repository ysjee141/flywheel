// A software WebAuthn authenticator for tests (DS-04 11: test keys from Node crypto, no real device).
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

export interface FakeKey { privateKey: KeyObject; spki: Buffer; id: string }
export function newKey(curve = "prime256v1"): FakeKey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: curve });
  return { privateKey, spki: publicKey.export({ format: "der", type: "spki" }), id: randomBytes(16).toString("base64url") };
}

export interface Options { type?: string; origin?: string; challenge: Uint8Array; rpId?: string; flags?: number;
  signCount?: number; crossOrigin?: boolean }

export function authData(rpId: string, flags: number, signCount: number): Buffer {
  const b = Buffer.alloc(37);
  createHash("sha256").update(rpId).digest().copy(b, 0);
  b[32] = flags; b.writeUInt32BE(signCount, 33);
  return b;
}
export function clientData(o: Options, defType: string): Buffer {
  return Buffer.from(JSON.stringify({ type: o.type ?? defType, challenge: Buffer.from(o.challenge).toString("base64url"),
    origin: o.origin ?? "http://localhost:7710", ...(o.crossOrigin === undefined ? {} : { crossOrigin: o.crossOrigin }) }));
}

/** navigator.credentials.get() result */
export function getAssertion(k: FakeKey, o: Options) {
  const clientDataJSON = clientData(o, "webauthn.get");
  const authenticatorData = authData(o.rpId ?? "localhost", o.flags ?? 0x05, o.signCount ?? 0);
  const signature = sign("sha256", Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]),
    { key: k.privateKey, dsaEncoding: "der" });
  return { credentialId: k.id, clientDataJSON, authenticatorData, signature };
}

/** navigator.credentials.create() result, as getPublicKey()/getAuthenticatorData() give it */
export function create(k: FakeKey, o: Options, alg = -7) {
  return { credentialId: k.id, clientDataJSON: clientData(o, "webauthn.create"),
    authenticatorData: authData(o.rpId ?? "localhost", o.flags ?? 0x45, o.signCount ?? 0), publicKey: k.spki, publicKeyAlgorithm: alg };
}

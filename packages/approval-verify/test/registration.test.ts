import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprint, registrationChallenge, verifyRegistration, type RegistrationContext } from "../src/index.ts";
import { create, newKey, type Options } from "./fake-authenticator.ts";

const ctx: RegistrationContext = { expectedOrigin: "http://localhost:7710", rpId: "localhost", token: "T".repeat(43), label: "iPhone", now: 1 };
const k = newKey();
const reg = (o: Partial<Options> = {}, alg?: number) => create(k, { challenge: registrationChallenge(ctx.token), ...o }, alg);
const code = (r: ReturnType<typeof verifyRegistration>) => (r.ok ? "ok" : r.code);

test("a good registration returns the key and its fingerprint", () => {
  const r = verifyRegistration(reg(), ctx);
  assert.ok(r.ok);
  assert.equal(r.value.spki_der, k.spki.toString("base64url"));
  assert.equal(r.value.fingerprint, fingerprint(k.spki)); assert.match(r.value.fingerprint, /^[0-9a-f]{16}$/);
  assert.deepEqual([r.value.id, r.value.label, r.value.revoked_at, r.value.sign_count], [k.id, "iPhone", null, 0]);
});

test("wrong type, origin, challenge, rpId, flags, algorithm or curve is rejected", () => {
  assert.equal(code(verifyRegistration(reg({ type: "webauthn.get" }), ctx)), "APV_TYPE");
  assert.equal(code(verifyRegistration(reg({ origin: "http://127.0.0.1:7700" }), ctx)), "APV_ORIGIN");
  assert.equal(code(verifyRegistration(reg({ challenge: registrationChallenge("other") }), ctx)), "APV_CHALLENGE");
  assert.equal(code(verifyRegistration(reg({ rpId: "evil.example" }), ctx)), "APV_RPID");
  assert.equal(code(verifyRegistration(reg({ flags: 0x41 }), ctx)), "APV_FLAGS");
  assert.equal(code(verifyRegistration(reg({}, -257), ctx)), "APV_SIGNATURE");
  const p384 = newKey("secp384r1");
  assert.equal(code(verifyRegistration(create(p384, { challenge: registrationChallenge(ctx.token) }), ctx)), "APV_SIGNATURE");
  assert.equal(code(verifyRegistration({ ...reg(), publicKey: Buffer.from("junk") }, ctx)), "APV_SIGNATURE");
  assert.equal(code(verifyRegistration({ ...reg(), credentialId: "../x" }, ctx)), "APV_CREDENTIAL");
});

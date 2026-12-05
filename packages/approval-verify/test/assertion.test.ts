import assert from "node:assert/strict";
import { test } from "node:test";
import { challengeFor, fingerprint, payloadHash, verifyAssertion, type StoredCredential, type VerifyContext } from "../src/index.ts";
import { getAssertion, newKey, type FakeKey, type Options } from "./fake-authenticator.ts";
import { NOW, samplePayload } from "./sample.ts";

const ORIGIN = "http://localhost:7710";
const stored = (k: FakeKey, over: Partial<StoredCredential> = {}): StoredCredential => ({ id: k.id, label: "t", spki_der: k.spki.toString("base64url"),
  sign_count: 0, created_at: NOW, revoked_at: null, fingerprint: fingerprint(k.spki), ...over });

function setup(payload = samplePayload()) {
  const k = newKey();
  const h = payloadHash(payload); assert.ok(h.ok);
  const ctx: VerifyContext = { expectedOrigin: ORIGIN, rpId: "localhost", payload, expectedPayloadHash: h.value,
    credentials: new Map([[k.id, stored(k)]]), now: NOW };
  const sign = (o: Partial<Options> = {}) => getAssertion(k, { challenge: challengeFor(h.value, payload.nonce), ...o });
  return { k, h: h.value, ctx, sign };
}
const code = (r: ReturnType<typeof verifyAssertion>) => (r.ok ? "ok" : r.code);

test("a good signature verifies", () => {
  const { ctx, sign, k, h } = setup();
  const r = verifyAssertion(sign({ signCount: 7 }), ctx);
  assert.deepEqual(r, { ok: true, value: { approvalId: "apr_01TEST", payloadHash: h, credentialId: k.id, newSignCount: 7 } });
});

test("AP-02: changing any signed field after signing is rejected", () => {
  const { ctx, sign } = setup();
  const sig = sign();
  const p = samplePayload();
  const changes: [string, Record<string, unknown>][] = [
    ["params.amount", { params: { ...p.params, amount: 101 } }], ["target", { target: "service-y" }],
    ["commit_sha", { commit_sha: "c".repeat(40) }], ["nonce", { nonce: "Zb3kQ9zXc2Vt7LmN4pRs8w" }], ["expires_at", { expires_at: p.expires_at + 1 }],
  ];
  for (const [name, c] of changes) {
    const changed = { ...p, ...c };
    // the executor holds the changed payload: its hash no longer matches the approved hash
    assert.equal(code(verifyAssertion(sig, { ...ctx, payload: changed })), "APV_PAYLOAD", name);
    // even if the expected hash follows the change, the signed challenge does not
    const h2 = payloadHash(changed); assert.ok(h2.ok);
    assert.equal(code(verifyAssertion(sig, { ...ctx, payload: changed, expectedPayloadHash: h2.value })), "APV_CHALLENGE", name);
  }
});

test("AP-03, AP-10: other origins and another rpId are rejected", () => {
  const { ctx, sign } = setup();
  for (const origin of ["http://localhost:7711", "http://127.0.0.1:7710", "http://127.0.0.1:7700", "http://localhost:5173", "https://localhost:7710"])
    assert.equal(code(verifyAssertion(sign({ origin }), ctx)), "APV_ORIGIN", origin);
  assert.equal(code(verifyAssertion(sign({ crossOrigin: true }), ctx)), "APV_ORIGIN", "crossOrigin");
  assert.equal(code(verifyAssertion(sign({ crossOrigin: false }), ctx)), "ok", "crossOrigin false");
  assert.equal(code(verifyAssertion(sign({ rpId: "evil.example" }), ctx)), "APV_RPID");
});

test("AP-04: user verification off, or presence off, is APV_FLAGS", () => {
  const { ctx, sign } = setup();
  assert.equal(code(verifyAssertion(sign({ flags: 0x01 }), ctx)), "APV_FLAGS");
  assert.equal(code(verifyAssertion(sign({ flags: 0x04 }), ctx)), "APV_FLAGS");
});

test("AP-05: now = expires_at is expired", () => {
  const { ctx, sign } = setup();
  const p = samplePayload();
  assert.equal(code(verifyAssertion(sign(), { ...ctx, now: p.expires_at })), "APV_EXPIRED");
  assert.equal(code(verifyAssertion(sign(), { ...ctx, now: p.expires_at - 1 })), "ok");
});

test("extra-2: unknown or revoked credentials are APV_CREDENTIAL", () => {
  const { ctx, sign, k } = setup();
  assert.equal(code(verifyAssertion(sign(), { ...ctx, credentials: new Map([[k.id, stored(k, { revoked_at: NOW - 1 })]]) })), "APV_CREDENTIAL");
  assert.equal(code(verifyAssertion(sign(), { ...ctx, credentials: new Map() })), "APV_CREDENTIAL");
  // a credential stored under another ID does not stand in for this one
  const other = newKey();
  assert.equal(code(verifyAssertion({ ...sign(), credentialId: other.id }, { ...ctx, credentials: new Map([[other.id, stored(k)]]) })), "APV_CREDENTIAL");
});

test("extra-4: counter 3 after a stored 5 is APV_COUNTER; zero skips the check", () => {
  const { ctx, sign, k } = setup();
  const at5 = { ...ctx, credentials: new Map([[k.id, stored(k, { sign_count: 5 })]]) };
  assert.equal(code(verifyAssertion(sign({ signCount: 3 }), at5)), "APV_COUNTER");
  assert.equal(code(verifyAssertion(sign({ signCount: 5 }), at5)), "APV_COUNTER");
  assert.equal(code(verifyAssertion(sign({ signCount: 6 }), at5)), "ok");
  assert.equal(code(verifyAssertion(sign({ signCount: 0 }), at5)), "ok");
});

test("one changed byte in the signature, data or client data fails", () => {
  const { ctx, sign, k } = setup();
  const s = sign();
  const flip = (b: Buffer, i: number) => { const c = Buffer.from(b); c[i] ^= 1; return c; };
  assert.equal(code(verifyAssertion({ ...s, signature: flip(s.signature, s.signature.length - 1) }, ctx)), "APV_SIGNATURE");
  assert.equal(code(verifyAssertion({ ...s, authenticatorData: flip(s.authenticatorData, 36) }, ctx)), "APV_SIGNATURE");
  // a valid signature from another key under this credential ID
  const other = newKey();
  const s2 = getAssertion(other, { challenge: challengeFor(ctx.expectedPayloadHash, samplePayload().nonce) });
  assert.equal(code(verifyAssertion({ ...s2, credentialId: k.id }, ctx)), "APV_SIGNATURE");
});

test("type, short authenticator data, bad payload shape", () => {
  const { ctx, sign } = setup();
  assert.equal(code(verifyAssertion(sign({ type: "webauthn.create" }), ctx)), "APV_TYPE");
  assert.equal(code(verifyAssertion({ ...sign(), clientDataJSON: Buffer.from("not json") }, ctx)), "APV_TYPE");
  for (const t of ["null", "1", '"x"']) assert.equal(code(verifyAssertion({ ...sign(), clientDataJSON: Buffer.from(t) }, ctx)), "APV_TYPE", t);
  assert.equal(code(verifyAssertion({ ...sign(), authenticatorData: Buffer.alloc(36) }, ctx)), "APV_AUTHDATA");
  assert.equal(code(verifyAssertion(sign(), { ...ctx, payload: { ...samplePayload(), extra: 1 } })), "APV_SCHEMA");
});

test("the first failure wins (DS-04 5.4 order)", () => {
  const { ctx, sign, k } = setup();
  const revoked = new Map([[k.id, stored(k, { revoked_at: 1 })]]);
  // revoked + expired + wrong origin + no UV: credential is checked first
  assert.equal(code(verifyAssertion(sign({ origin: "http://x", flags: 1 }), { ...ctx, credentials: revoked, now: Number.MAX_SAFE_INTEGER })), "APV_CREDENTIAL");
  assert.equal(code(verifyAssertion(sign({ origin: "http://x", flags: 1 }), { ...ctx, now: Number.MAX_SAFE_INTEGER })), "APV_EXPIRED");
  assert.equal(code(verifyAssertion(sign({ origin: "http://x", flags: 1 }), ctx)), "APV_ORIGIN");
  assert.equal(code(verifyAssertion(sign({ rpId: "x", flags: 1 }), ctx)), "APV_RPID");
});

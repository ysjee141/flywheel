import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { create, getAssertion, newKey } from "../../../packages/approval-verify/test/fake-authenticator.ts";
import { acceptCandidate, newRegistration, newSample, recheck, TOKEN_TTL } from "../src/admin.ts";
import { loadCredentials, paths } from "../src/files.ts";
import { post, req, serve } from "./helpers.ts";

const enc = (b: Buffer) => b.toString("base64url");
const regBody = (r: ReturnType<typeof create>) => ({ credentialId: r.credentialId, clientDataJSON: enc(r.clientDataJSON),
  authenticatorData: enc(r.authenticatorData), publicKey: enc(r.publicKey), publicKeyAlgorithm: r.publicKeyAlgorithm });

async function register(port: number, dir: string, now: number, k = newKey()) {
  const token = newRegistration(dir, "iPhone", now);
  const o = await post(port, `/api/register/${token}/options`, {});
  assert.equal(o.status, 200);
  assert.deepEqual([o.json.rp, o.json.pubKeyCredParams, o.json.authenticatorSelection.userVerification, o.json.attestation],
    [{ id: "localhost", name: "Flywheel" }, [{ type: "public-key", alg: -7 }], "required", "none"]);
  const r = create(k, { challenge: Buffer.from(o.json.challenge, "base64url"), origin: `http://localhost:${port}` });
  return { k, token, r, res: await post(port, `/api/register/${token}/complete`, regBody(r)) };
}

test("registration writes a candidate only; the token is one-time and expires", async () => {
  const { port, dir, clock } = await serve();
  const { k, token, r, res } = await register(port, dir, clock.now);
  assert.equal(res.status, 200, res.body);
  assert.match(res.json.fingerprint, /^[0-9a-f]{16}$/);
  assert.ok(existsSync(paths(dir).candidate(res.json.candidate)));
  assert.deepEqual(loadCredentials(dir), [], "the effective list is untouched");
  // a second use of the same token
  assert.equal((await post(port, `/api/register/${token}/complete`, regBody(r))).status, 404);
  assert.equal((await req(port, "GET", `/api/register/${token}`)).status, 404);
  // the terminal step makes it effective
  assert.equal(acceptCandidate(dir, res.json.candidate).id, k.id);
  assert.equal(loadCredentials(dir).length, 1);
  assert.throws(() => acceptCandidate(dir, res.json.candidate), /no candidate/);
  // expiry: exactly 10 minutes later is too late
  const t2 = newRegistration(dir, "Android", clock.now);
  clock.now += TOKEN_TTL;
  assert.equal((await post(port, `/api/register/${t2}/options`, {})).status, 410);
  // a failed verification does not use up the token
  clock.now -= 1;
  const bad = create(newKey(), { challenge: Buffer.alloc(32), origin: `http://localhost:${port}` });
  assert.equal((await post(port, `/api/register/${t2}/complete`, regBody(bad))).json.error, "APV_CHALLENGE");
  assert.equal((await req(port, "GET", `/api/register/${t2}`)).status, 200);
});

test("approval: a good signature is stored with precheck ok, a tampered one is kept as an attempt", async () => {
  const { port, dir, clock } = await serve();
  const { k, res } = await register(port, dir, clock.now);
  acceptCandidate(dir, res.json.candidate);
  const id = newSample(dir, clock.now);
  const view = await req(port, "GET", `/api/approvals/${id}`);
  assert.equal(view.status, 200);
  assert.deepEqual([view.json.expired, view.json.decided], [false, false]);
  const o = await post(port, `/api/approvals/${id}/options`, {});
  assert.deepEqual(o.json.allowCredentials, [{ type: "public-key", id: k.id, transports: ["hybrid"] }]);
  assert.equal(o.json.userVerification, "required");
  const s = getAssertion(k, { challenge: Buffer.from(o.json.challenge, "base64url"), origin: `http://localhost:${port}` });
  const body = { credentialId: s.credentialId, clientDataJSON: enc(s.clientDataJSON), authenticatorData: enc(s.authenticatorData), signature: enc(s.signature) };

  // a signature made on another origin (Console, a dev server) is refused and recorded
  const other = getAssertion(k, { challenge: Buffer.from(o.json.challenge, "base64url"), origin: "http://127.0.0.1:7700" });
  const r1 = await post(port, `/api/approvals/${id}/assertion`, { ...body, clientDataJSON: enc(other.clientDataJSON), signature: enc(other.signature) });
  assert.deepEqual([r1.status, r1.json.error], [422, "APV_ORIGIN"]);
  const att = readdirSync(paths(dir).attempts(id));
  assert.equal(att.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(`${paths(dir).attempts(id)}/${att[0]}`, "utf8")).precheck, { ok: false, code: "APV_ORIGIN" });
  assert.ok(!existsSync(paths(dir).assertion(id)));

  const r2 = await post(port, `/api/approvals/${id}/assertion`, body);
  assert.equal(r2.status, 200, r2.body);
  const saved = JSON.parse(readFileSync(paths(dir).assertion(id), "utf8"));
  assert.deepEqual(saved.precheck, { ok: true, checked_at: clock.now });
  assert.equal(saved.signature, body.signature);
  assert.equal((await post(port, `/api/approvals/${id}/assertion`, body)).status, 409, "decided once");
  assert.equal((await req(port, "GET", `/api/approvals/${id}`)).json.decided, true);

  // the executor-side re-check passes on the stored bytes, and one changed byte fails
  const c = recheck(dir, id, port);
  assert.equal(c.original.ok, true);
  assert.equal(c.tampered.ok ? "ok" : c.tampered.code, "APV_SIGNATURE");
});

test("a payload file whose content no longer matches its hash is never offered for signing", async () => {
  const { port, dir, clock } = await serve();
  const id = newSample(dir, clock.now);
  const f = JSON.parse(readFileSync(paths(dir).payload(id), "utf8"));
  f.payload.target = "prod/everything";
  writeFileSync(paths(dir).payload(id), JSON.stringify(f));
  assert.equal((await req(port, "GET", `/api/approvals/${id}`)).json.error, "tamper");
  assert.equal((await post(port, `/api/approvals/${id}/options`, {})).status, 409);
  assert.equal((await post(port, `/api/approvals/${id}/assertion`, {})).status, 409);
  assert.equal((await req(port, "GET", "/api/approvals/apr_missing")).status, 404);
});

test("an expired approval shows as expired and refuses options and signatures", async () => {
  const { port, dir, clock } = await serve();
  const id = newSample(dir, clock.now);
  clock.now += 3_600_000;
  assert.equal((await req(port, "GET", `/api/approvals/${id}`)).json.expired, true);
  assert.equal((await post(port, `/api/approvals/${id}/options`, {})).status, 410);
});

test("round 1: the terminal recomputes the fingerprint; a candidate with a swapped key is refused", async () => {
  const { port, dir, clock } = await serve();
  const { res } = await register(port, dir, clock.now);
  const cand = res.json.candidate, file = paths(dir).candidate(cand);
  const good = JSON.parse(readFileSync(file, "utf8"));
  // an attacker's key under the good key's fingerprint and file name
  writeFileSync(file, JSON.stringify({ ...good, spki_der: newKey().spki.toString("base64url") }));
  assert.throws(() => acceptCandidate(dir, cand), /does not match its key/);
  assert.deepEqual(loadCredentials(dir), []);
  writeFileSync(file, JSON.stringify({ ...good, fingerprint: "0".repeat(16) }));
  assert.throws(() => acceptCandidate(dir, cand), /does not match its key/);
  writeFileSync(file, JSON.stringify(good));
  assert.equal(acceptCandidate(dir, cand).fingerprint, cand);
});

test("round 1: registering the same key again is 409 and leaves the token usable", async () => {
  const { port, dir, clock } = await serve();
  const k = newKey();
  await register(port, dir, clock.now, k);
  const again = await register(port, dir, clock.now, k);
  assert.equal(again.res.status, 409);
  assert.equal((await req(port, "GET", `/api/register/${again.token}`)).status, 200);
});

test("round 1: writes never go through a symbolic link inside --dir", async () => {
  const { port, dir, clock } = await serve();
  const { k, res } = await register(port, dir, clock.now);
  acceptCandidate(dir, res.json.candidate);
  const id = newSample(dir, clock.now);
  const outside = mkdtempSync(join(tmpdir(), "outside-"));
  symlinkSync(outside, paths(dir).attempts(id));
  const o = await post(port, `/api/approvals/${id}/options`, {});
  const s = getAssertion(k, { challenge: Buffer.from(o.json.challenge, "base64url"), origin: "http://127.0.0.1:7700" });
  const r = await post(port, `/api/approvals/${id}/assertion`, { credentialId: s.credentialId, clientDataJSON: enc(s.clientDataJSON),
    authenticatorData: enc(s.authenticatorData), signature: enc(s.signature) });
  assert.equal(r.status, 500);
  assert.deepEqual(readdirSync(outside), []);
  rmSync(outside, { recursive: true });
});

// Terminal-side steps (DS-04 5.3, 10). In production these belong to fw-core and fw-executor.
import { randomBytes, createHash } from "node:crypto";
import { unlinkSync } from "node:fs";
import { payloadHash, verifyAssertion, type StoredCredential } from "../../../packages/approval-verify/src/index.ts";
import { CAND_RE, ID_RE, loadCredentials, paths, readJson, writeJson } from "./files.ts";

export const TOKEN_TTL = 10 * 60_000;
export const origin = (port: number) => `http://localhost:${port}`;

/** one-time registration token, valid 10 minutes */
export function newRegistration(dir: string, label: string, now = Date.now()) {
  if (!label.trim() || label.length > 100) throw new Error("label must be 1-100 characters");
  const token = randomBytes(32).toString("base64url");
  writeJson(paths(dir).token(token), { label, expires_at: now + TOKEN_TTL }, true);
  return token;
}

/** a test approval for the prototype run */
export function newSample(dir: string, now = Date.now()) {
  const id = "apr_" + randomBytes(12).toString("hex");
  const payload = { schema: 1, approval_id: id, action: "deploy.production", task_id: "tsk_W05PROTOTYPE", target: "prototype/sample",
    params: { note: "W0-5 시제품 시험 승인. 실제로 실행되는 것은 없다" },
    artifact_sha256: createHash("sha256").update(id).digest("hex"), commit_sha: randomBytes(20).toString("hex"),
    nonce: randomBytes(16).toString("base64url"), expires_at: now + 3_600_000 };
  const h = payloadHash(payload);
  if (!h.ok) throw new Error(h.message);
  writeJson(paths(dir).payload(id), { payload, payload_hash: h.value,
    view: { what: "시험 배포(아무것도 실행하지 않음)", why: "W0-5 시제품 확인", undo: "없음(실행 없음)", risk: "없음" } }, true);
  return id;
}

/** stands in for `fw-executor credential accept` (sudo, OS password): candidate -> credentials.json */
export function acceptCandidate(dir: string, cand: string): StoredCredential {
  if (!CAND_RE.test(cand)) throw new Error("candidate ID is 16 hex characters");
  const c = readJson(paths(dir).candidate(cand)) as StoredCredential | null;
  if (!c) throw new Error(`no candidate ${cand}`);
  const list = loadCredentials(dir);
  if (list.some((x) => x.id === c.id)) throw new Error("credential is already accepted");
  writeJson(paths(dir).credentials, { schema: 1, credentials: [...list, c] });
  unlinkSync(paths(dir).candidate(cand));
  return c;
}

/** re-verify a stored assertion as the Executor would, then show that one changed byte fails */
export function recheck(dir: string, id: string, port: number) {
  if (!ID_RE.test(id)) throw new Error("bad approval ID");
  const f = readJson(paths(dir).payload(id)) as { payload: unknown; payload_hash: string } | null;
  const a = readJson(paths(dir).assertion(id)) as Record<string, string> & { decided_at: number } | null;
  if (!f || !a) throw new Error("payload or assertion missing");
  const input = { credentialId: a.credential_id, clientDataJSON: Buffer.from(a.client_data_json, "base64url"),
    authenticatorData: Buffer.from(a.authenticator_data, "base64url"), signature: Buffer.from(a.signature, "base64url") };
  // expiry is checked at first consumption (DS-04 5.4); re-check at the decision time
  const ctx = { expectedOrigin: origin(port), rpId: "localhost", payload: f.payload, expectedPayloadHash: f.payload_hash,
    credentials: new Map(loadCredentials(dir).map((c) => [c.id, c])), now: a.decided_at };
  const sig = Buffer.from(input.signature); sig[sig.length - 1] ^= 1;
  return { original: verifyAssertion(input, ctx), tampered: verifyAssertion({ ...input, signature: sig }, ctx) };
}

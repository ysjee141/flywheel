// Approval page server (DS-04 5.5). Node http only, no cookies, no session, bound to 127.0.0.1.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import {
  challengeFor, parseStrict, payloadHash, registrationChallenge, verifyAssertion, verifyRegistration,
} from "../../../packages/approval-verify/src/index.ts";
import { origin } from "./admin.ts";
import { CAND_RE, ID_RE, loadCredentials, paths, readJson, TOKEN_RE, writeJson } from "./files.ts";

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};
const MAX_BODY = 64 * 1024, PUBLIC = join(import.meta.dirname, "..", "public");
const STATIC: Record<string, [string, string]> = {
  "/app.js": ["app.js", "text/javascript; charset=utf-8"], "/app.css": ["app.css", "text/css; charset=utf-8"],
};

export interface Options { port: number; dir: string; clock?: () => number }
class HttpError extends Error {
  status: number; body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) { super(String(body.error)); this.status = status; this.body = body; }
}
const stop = (status: number, error: string, extra: Record<string, unknown> = {}): never => { throw new HttpError(status, { error, ...extra }); };
const b64 = (v: unknown, name: string) => (typeof v === "string" && /^[A-Za-z0-9_-]+$/.test(v) ? Buffer.from(v, "base64url") : stop(400, `bad ${name}`));

function send(res: ServerResponse, status: number, body: string | Buffer, type = "application/json; charset=utf-8") {
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) stop(413, "body too large");
  const chunks: Buffer[] = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) stop(413, "body too large"); chunks.push(c); }
  const r = parseStrict(Buffer.concat(chunks).toString("utf8"));
  if (!r.ok || typeof r.value !== "object" || r.value === null || Array.isArray(r.value)) stop(400, "body must be a JSON object");
  return (r as { value: Record<string, unknown> }).value;
}

/** the payload file, re-hashed here: a file whose stored hash differs is a tamper, never signed */
function loadApproval(dir: string, id: string) {
  const f = readJson(paths(dir).payload(id)) as { payload: unknown; payload_hash: unknown; view?: unknown } | null;
  if (!f) stop(404, "승인 요청을 찾을 수 없음");
  const h = payloadHash(f!.payload);
  if (!h.ok || h.value !== f!.payload_hash) stop(409, "tamper", { detail: h.ok ? "payload hash differs from the file" : h.code });
  return { payload: f!.payload as { nonce: string; expires_at: number }, hash: (h as { value: string }).value, view: f!.view ?? null };
}

function loadToken(dir: string, token: string, now: number) {
  const t = readJson(paths(dir).token(token)) as { label: string; expires_at: number } | null;
  if (!t) stop(404, "등록 토큰이 없거나 이미 쓰였음");
  if (!(now < t!.expires_at)) stop(410, "등록 토큰이 만료됨");
  return t!;
}

export function handler({ port, dir, clock = Date.now }: Options) {
  const ORIGIN = origin(port);
  const index = () => readFileSync(join(PUBLIC, "index.html"));
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      // DNS rebinding: only our exact host name is served
      if (req.headers.host !== `localhost:${port}`) stop(421, "wrong host");
      const path = (req.url ?? "/").split("?")[0];   // raw, not decoded: "%2f" never becomes a separator
      let m: RegExpExecArray | null;
      if (req.method === "GET") {
        if (STATIC[path]) { const [f, t] = STATIC[path]; return send(res, 200, readFileSync(join(PUBLIC, f)), t); }
        if (((m = /^\/a\/([^/]+)$/.exec(path)) && ID_RE.test(m[1])) || ((m = /^\/register\/([^/]+)$/.exec(path)) && TOKEN_RE.test(m[1])))
          return send(res, 200, index(), "text/html; charset=utf-8");
        if ((m = /^\/api\/approvals\/([^/]+)$/.exec(path)) && ID_RE.test(m[1])) {
          const a = loadApproval(dir, m[1]);
          return send(res, 200, JSON.stringify({ payload: a.payload, payload_hash: a.hash, view: a.view,
            expired: !(clock() < a.payload.expires_at), decided: readJson(paths(dir).assertion(m[1])) !== null }));
        }
        if ((m = /^\/api\/register\/([^/]+)$/.exec(path)) && TOKEN_RE.test(m[1]))
          return send(res, 200, JSON.stringify({ label: loadToken(dir, m[1], clock()).label }));
        stop(404, "not found");
      }
      if (req.method !== "POST") stop(405, "method not allowed");
      if (req.headers.origin !== ORIGIN) stop(403, "wrong origin");
      if (!/^application\/json(\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? "")) stop(415, "content type must be application/json");
      const body = await readBody(req);

      if ((m = /^\/api\/approvals\/([^/]+)\/(options|assertion)$/.exec(path)) && ID_RE.test(m[1])) {
        const id = m[1], a = loadApproval(dir, id), now = clock();
        if (!(now < a.payload.expires_at)) stop(410, "만료됨");
        if (m[2] === "options") {
          const creds = loadCredentials(dir).filter((c) => c.revoked_at === null);
          return send(res, 200, JSON.stringify({ challenge: Buffer.from(challengeFor(a.hash, a.payload.nonce)).toString("base64url"),
            rpId: "localhost", allowCredentials: creds.map((c) => ({ type: "public-key", id: c.id, transports: ["hybrid"] })),
            userVerification: "required", timeout: 120000 }));
        }
        const input = { credentialId: typeof body.credentialId === "string" ? body.credentialId : stop(400, "bad credentialId"),
          clientDataJSON: b64(body.clientDataJSON, "clientDataJSON"), authenticatorData: b64(body.authenticatorData, "authenticatorData"),
          signature: b64(body.signature, "signature") };
        const r = verifyAssertion(input, { expectedOrigin: ORIGIN, rpId: "localhost", payload: a.payload, expectedPayloadHash: a.hash,
          credentials: new Map(loadCredentials(dir).map((c) => [c.id, c])), now });
        const record = { schema: 1, approval_id: id, payload_hash: a.hash, credential_id: input.credentialId,
          client_data_json: input.clientDataJSON.toString("base64url"), authenticator_data: input.authenticatorData.toString("base64url"),
          signature: input.signature.toString("base64url"), precheck: r.ok ? { ok: true, checked_at: now } : { ok: false, code: r.code },
          decided_at: now };
        if (!r.ok) {
          // a failed signature is evidence of an attack: keep it (DS-04 6.1)
          writeJson(dir, join(paths(dir).attempts(id), `${now}-${randomBytes(4).toString("hex")}.json`), record, true);
          stop(422, r.code, { message: r.message });
        }
        try { writeJson(dir, paths(dir).assertion(id), record, true); } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EEXIST") stop(409, "already approved"); throw e;
        }
        return send(res, 200, JSON.stringify({ ok: true }));
      }

      if ((m = /^\/api\/register\/([^/]+)\/(options|complete)$/.exec(path)) && TOKEN_RE.test(m[1])) {
        const token = m[1], t = loadToken(dir, token, clock());
        if (m[2] === "options")
          return send(res, 200, JSON.stringify({ challenge: Buffer.from(registrationChallenge(token)).toString("base64url"),
            rp: { id: "localhost", name: "Flywheel" },
            user: { id: randomBytes(16).toString("base64url"), name: t.label, displayName: t.label },
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            authenticatorSelection: { authenticatorAttachment: "cross-platform", residentKey: "preferred", userVerification: "required" },
            attestation: "none", timeout: 120000 }));
        const r = verifyRegistration({ credentialId: typeof body.credentialId === "string" ? body.credentialId : stop(400, "bad credentialId"),
          clientDataJSON: b64(body.clientDataJSON, "clientDataJSON"), authenticatorData: b64(body.authenticatorData, "authenticatorData"),
          publicKey: b64(body.publicKey, "publicKey"), publicKeyAlgorithm: Number(body.publicKeyAlgorithm) },
          { expectedOrigin: ORIGIN, rpId: "localhost", token, label: t.label, now: clock() });
        if (!r.ok) stop(422, r.code, { message: r.message });
        const cred = (r as { value: import("../../../packages/approval-verify/src/index.ts").StoredCredential }).value;
        if (!CAND_RE.test(cred.fingerprint)) stop(500, "bad fingerprint");
        // the same key again: refuse before the token is used up
        if (readJson(paths(dir).candidate(cred.fingerprint)) !== null || loadCredentials(dir).some((c) => c.id === cred.id))
          stop(409, "이 키는 이미 등록 후보이거나 등록됨");
        // one-time: only the request that removes the token file goes on
        try { unlinkSync(paths(dir).token(token)); } catch { stop(404, "등록 토큰이 없거나 이미 쓰였음"); }
        // a candidate only: it has no effect until accepted at the terminal (DS-04 5.3)
        writeJson(dir, paths(dir).candidate(cred.fingerprint), cred, true);
        return send(res, 200, JSON.stringify({ candidate: cred.fingerprint, fingerprint: cred.fingerprint, label: cred.label }));
      }
      stop(404, "not found");
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, JSON.stringify(e.body));
      console.error(`approval-web: ${req.method} ${req.url}: ${(e as Error).message}`);
      send(res, 500, JSON.stringify({ error: "internal" }));
    }
  };
}

export function startServer(o: Options): Promise<{ server: Server; port: number }> {
  mkdirSync(o.dir, { recursive: true, mode: 0o750 });
  let opts = o;
  const server = createServer((req, res) => void handler(opts)(req, res));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      opts = { ...o, port };                      // port 0 in tests: use the real one for Host and Origin
      resolve({ server, port });
    });
  });
}

# DS-04 Approval Prototype (WebAuthn)

| Item | Value |
|---|---|
| Status | Confirmed (2026-12-01, Leader) |
| Input | Plan §9.3, §9.5, §17.6, Appendix D.2 (`approval`, `credential`), D.3, E.5 (AP) |
| Related decisions | D-05, D-10, D-14, D-20 |
| Work | W0-5 (passkey approval prototype), W1-8, PR 16 (approval verifier and approval page) |
| Tests | AP-01–06, AP-09, AP-10. AP-07 and AP-08 are in DS-14 |
| Prerequisites | None. Run users and paths follow DS-01 |
| Followed by | DS-14 (Executor consumption ledger), DS-18 (approval link in the Console) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

The approval page is a small Node HTTP server running as the `fw-approve` user at `http://localhost:7710`. The Leader signs each approval with a passkey. What is signed is the hash of the approval content plus a single-use nonce.

Verification uses one shared library, `packages/approval-verify`. The approval page pre-checks, and the Executor verifies again with the same library right before acting. Only the Executor's verification has effect.

The Phase 0 prototype builds only the verification library, a minimal approval page, and tampering tests. The registration screen, batch approval, and display warnings are completed in Phase 1.

## 2. Context

- Approval is the last HITL boundary. It must withstand a stolen messenger account, content changed after approval, and other programs on the same PC imitating approval (§9.5).
- The Console cannot approve (§17.1 rule 2). Cookies are not separated by port, so the approval page uses no cookie session (§9.5.5 rule 2).
- Agents are untrusted. They only propose approvals (`approval.propose`). There is no approval decision method on `agent.sock` (§5.4.6 rule 3).
- WebAuthn works only in a secure context. `http://localhost` counts as a secure context. An IP address cannot be an RP ID.

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Payload canonicalization and hash (restricted RFC 8785) | Creating approval requests, allowlist and risk checks (HITL Gateway, DS-10) |
| Challenge format and WebAuthn verification order | Consumption ledger, execution, `outcome` records (DS-14) |
| Approval page screens, HTTP endpoints, security headers | Pending approval list and notifications (DS-18, §16.1) |
| Passkey registration and revocation | Counting fatigue limits (10 a day, DS-10) |
| Payload format for batch approval (L2) | Phone approval and VPN (after Phase 2) |
| Prototype scope and tests | |

## 4. Structure

```mermaid
sequenceDiagram
  actor M as Leader (browser)
  participant C as fw-core (Leader)
  participant A as Approval page (fw-approve)
  participant E as Executor (fw-publish)
  C->>C: Canonicalize payload, payload_hash, nonce
  C->>A: Write approvals/<id>/payload.json
  C-->>M: Discord: approval ID and link
  M->>A: GET /a/<id>
  A->>A: Recompute payload_hash, build screen
  M->>A: Passkey signature (UV)
  A->>A: Pre-check with approval-verify
  A->>C: Write approvals/<id>/assertion.json
  C->>C: state.db status approved (display only)
  C->>E: Execution request (executor.sock)
  E->>E: Re-verify with approval-verify, consume nonce
```

### 4.1 Processes and Files

| Target | Owner:group | Mode | Description |
|---|---|---|---|
| Approval page process | `fw-approve` | - | systemd system service `fw-approve.service`, macOS LaunchDaemon. Bound to `127.0.0.1:7710` only |
| `$FW_RUN/approvals/` | Leader:`fw-approval` | 2750 | Made by `fw-core` |
| `$FW_RUN/approvals/<id>/` | Leader:`fw-approval` | 3770 | The approval page adds its files. The sticky bit keeps it from removing or replacing `payload.json` (W1-2f) |
| `$FW_RUN/approvals/<id>/payload.json` | Leader:`fw-approval` | 0640 | Written by `fw-core`. Raw payload before canonicalization and screen data |
| `$FW_RUN/approvals/<id>/assertion.json` | `fw-approve`:`fw-approval` | 0640 | Written by the approval page. Signature, verification result, `viewed_at`, `decided_at` (KPI-07 approximation, D-28) |
| `$FW_RUN/approvals/<id>/denial.json` | `fw-approve`:`fw-approval` | 0640 | Denial reason. Fields: `schema` (1), `approval_id`, `payload_hash`, `reason` (1–500 characters), `decided_at`. W1-8 adds `viewed_at` |
| `/var/lib/fw-approve/credentials.json` | `fw-approve` | 0600 | Copy of public keys for pre-checks |
| `/var/lib/fw-publish/credentials.json` | `fw-publish` | 0600 | Effective public key list. Only the Executor reads it |
| `$FW_RUN/approve/register/<id>.json` | `fw-approve`:`fw-approval` | 0640 | Registration candidate |

- A new group `fw-approval` has the Leader, `fw-approve`, and `fw-publish`. `fw-agent` is not in it. It is added to the group table in DS-01 section 4.2.
- The approval page neither reads nor writes `state.db`. It only exchanges files. So tampering with `state.db` does not change the approval page screen or what is signed.

### 4.2 Origins and RP ID

| Screen | Address | WebAuthn |
|---|---|---|
| Approval page | `http://localhost:7710` | RP ID `localhost`. Usable |
| Console | `http://127.0.0.1:7700` | An IP origin cannot request signatures for RP ID `localhost` |

- Opening the Console by IP address is intentional. Even if the Console screen is hijacked, it cannot obtain `localhost` passkey signatures.
- Other `localhost` ports on the same PC (for example a dev server) can still request signatures for RP ID `localhost`. So the verifier checks that `clientDataJSON.origin` is exactly `http://localhost:7710` (AP-03, AP-10).
- On WSL2, a Windows browser reaches the approval page inside WSL through `localhost` forwarding. The origin stays `http://localhost:7710`.

## 5. Decisions and Alternatives

### 5.1 Payload Canonicalization and Hash

1. Canonicalization follows RFC 8785 (JCS) with restricted value types. Allowed: strings, safe integers (−(2^53−1) to 2^53−1), booleans, null, arrays, objects. Rejected: decimals, out-of-range integers, unpaired surrogates, duplicate keys (§9.5.1 rule 3).
2. `payload_hash = SHA-256(UTF-8(canonical string))`, stored as 64 lowercase hex characters.
3. Payload fields follow Appendix D.3, with `schema: 1` required and undefined fields rejected (Appendix D preamble).
4. A batch approval (L2) holds its items in one payload.

```json
{
  "schema": 1,
  "approval_id": "apr_01JF...",
  "action": "memory.promote",
  "task_id": "tsk_01JF...",
  "target": "wiki/project-x",
  "params": { "batch": [ { "memory_id": "mem_01J..." }, { "memory_id": "mem_01J..." } ] },
  "artifact_sha256": "…",
  "nonce": "Jb3k…(22+ characters)",
  "expires_at": 1795000000000
}
```

- Batches are allowed only for L2 types (§9.5.3). The Gateway rejects `params.batch` on L3 types.
- Each batch item has `target` and `artifact_sha256` (Appendix D.3 `params.batch[]`). When a PRD batch is approved, the artifact merge gate checks each item's hash (DS-14 section 5.3).
- `assertion.json` and `denial.json` also record `viewed_at` (when the page was first opened) and `decided_at`. They feed the KPI-07 approximation (DS-24 section 5.6, D-28). They are not used for signature verification.
- `$FW_RUN` is a tmpfs that empties on reboot. A signed but unconsumed approval is lost after a reboot. If a pending approval has not expired, the Gateway writes `payload.json` again with the same nonce, and the Leader signs again (W1-2f). The Executor's ledger refuses a consumed nonce. W1-8 decides what happens when the signature file of an already `approved` approval is lost.
- The canonicalization code is written in-house. External packages do not guarantee our restrictions (duplicate key rejection, decimal rejection). Test vectors use the RFC 8785 appendix examples plus violation examples.

### 5.2 Challenge

```text
challenge = SHA-256( "fw-approval-v1" || 0x00 || payload_hash_bytes(32) || UTF-8(nonce) )
```

- `payload_hash_bytes` is the raw 32 bytes, not the hex string. `nonce` is the UTF-8 bytes of a base64url string (22+ characters, 128+ bits).
- The approval page does not keep the challenge as server state. It always recomputes it from the payload, so a restart gives the same result.
- Because the challenge binds content and nonce, the same content with a different nonce needs a new signature.

### 5.3 Registration

The plan says the Executor reads public keys from a file it owns (§9.5.1 rule 7). If the approval page could write that file, an attacker who took over the approval page could add keys. So registration has two steps.

1. The Leader runs `fw approval register --label "<device name>"` in a terminal. `fw-core` creates a single-use registration token valid for 10 minutes and prints `http://localhost:7710/register/<token>`.
2. The Leader creates a passkey in the browser. The approval page verifies the result and writes a registration candidate file. The key has no effect yet.
3. The Leader runs `sudo -u fw-publish /usr/local/lib/fw/fw-executor credential accept <candidate ID>`. sudo asks for the Leader's OS password (not NOPASSWD). The command shows the public key fingerprint (first 16 characters of the SHA-256) and the device name and asks for confirmation.
4. The Executor adds the key to its own `credentials.json`. The same command updates the approval page's copy.

`navigator.credentials.create()` parameters:

| Item | Value | Reason |
|---|---|---|
| `rp` | `{ id: "localhost", name: "Flywheel" }` | |
| `user.id` | Random 16 bytes | No personal data |
| `pubKeyCredParams` | `[{ type: "public-key", alg: -7 }]` | ES256 (P-256) only. Keeps one verification path |
| `authenticatorSelection` | `{ authenticatorAttachment: "cross-platform", residentKey: "preferred", userVerification: "required" }` | UV required (§9.5.1 rule 6). Tells the browser to use a device outside the PC (section 5.8) |
| `attestation` | `"none"` | Device attestation adds little in a one-person setup |
| `timeout` | 120000 | |

- The public key comes from the browser's `response.getPublicKey()` (SPKI DER) and `getAuthenticatorData()`. So the server needs no CBOR parser. The server checks `clientDataJSON` (type `webauthn.create`, origin, challenge), the rpIdHash in authenticatorData, the UP and UV flags, and that the algorithm is ES256.
- **Needs checking (W0-5):** whether the Leader's browser supports `getPublicKey()`. If not, add minimal CBOR code that parses the COSE key in attestationObject.

| Alternative | Why not |
|---|---|
| A library such as `@simplewebauthn/server` | More dependencies; supply chain risk enters the approval boundary. The scope we use (ES256, attestation none) is small |
| Approval page writes the Executor key file directly | Taking over the approval page would mean adding keys |
| Register without the OS password | A malicious program running as the Leader could finish registration |

### 5.4 Approval Verification Order

`verifyAssertion` follows the order in §9.5.1 and stops at the first failure.

Expiry is checked only at first consumption. An already consumed `plan.approve` or `design.approve` is not re-verified with `verifyAssertion` at merge time. The Executor checks its own consumption ledger (DS-14 section 5.3, §8.10 rule 13). So a plan of one or two weeks is not caught by the 72-hour expiry.

| Order | Check | Failure code |
|---|---|---|
| 1 | The credential ID is on the list and not revoked | `APV_CREDENTIAL` |
| 2 | `now < expires_at` | `APV_EXPIRED` |
| 3 | Re-canonicalizing the payload gives the expected hash | `APV_PAYLOAD` |
| 4 | `clientData.type == "webauthn.get"` | `APV_TYPE` |
| 5 | `clientData.origin == "http://localhost:7710"`, `crossOrigin` absent or false | `APV_ORIGIN` |
| 6 | `clientData.challenge` (base64url) equals the value in section 5.2 (constant-time compare) | `APV_CHALLENGE` |
| 7 | authenticatorData is at least 37 bytes | `APV_AUTHDATA` |
| 8 | rpIdHash == SHA-256("localhost") | `APV_RPID` |
| 9 | UP (0x01) and UV (0x04) flags are both set | `APV_FLAGS` |
| 10 | The ECDSA P-256 DER signature over `authenticatorData || SHA-256(clientDataJSON)` is valid | `APV_SIGNATURE` |
| 11 | Signature counter: if both stored and new values are nonzero, the new value must be larger | `APV_COUNTER` |

- Step 3 is not in the plan's order. It is added to confirm that the payload the Executor received is what was approved.
- Step 11: synced passkeys (iCloud, Google) always report a counter of 0. So the check is skipped at 0.
- Signature verification uses Node's built-in `crypto.verify("sha256", data, { key: spki, dsaEncoding: "der" }, sig)`.

### 5.5 Approval Page Server

- Built with Node's built-in `http` module. No framework. Static files are one HTML, one JS, and one CSS file.
- The screen shares no code with the Console (Next.js), so Console vulnerabilities do not spread to the approval page.

| Method and path | Action |
|---|---|
| `GET /a/<approval_id>` | Approval screen HTML |
| `GET /api/approvals/<id>` | Screen data: payload, `payload_hash`, Gateway-built view (target, diff summary, cost, how to revert), agent explanation, warning list |
| `POST /api/approvals/<id>/options` | `navigator.credentials.get()` options: challenge, `rpId`, `allowCredentials` (each with `transports: ["hybrid"]`), `userVerification: "required"`, `timeout` |
| `POST /api/approvals/<id>/assertion` | Receives the signature, pre-checks it, and writes `assertion.json` |
| `POST /api/approvals/<id>/deny` | Receives a reason (required, 1–500 characters) and writes `denial.json`. Denial needs no passkey |
| `GET /register/<token>`, `POST /api/register/*` | Registration (section 5.3) |

There is no list endpoint. The Console shows the pending list and links here.

**Rules for every request**

1. The `Host` header must be exactly `localhost:7710`; otherwise 421. This blocks DNS rebinding.
2. `POST` needs `Origin` exactly `http://localhost:7710` and `Content-Type: application/json`. Bodies are at most 64 KiB.
3. No cookies. No sessions.
4. Response headers:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Cache-Control: no-store
```

`frame-ancestors 'none'` stops other pages from wrapping the approval screen to trick clicks.

### 5.6 Display (AP-09)

1. Every string is inserted with `textContent` only. No `innerHTML`. Markdown is not rendered.
2. The agent explanation sits in a separate "Agent explanation (reference)" box. The fact boxes (target, diff, cost, how to revert) use only Gateway-built values (§9.5.1 rule 5).
3. Warnings are attached in these cases:

| Case | Display |
|---|---|
| Control characters (U+0000–U+001F, U+007F–U+009F, except newline and tab) | Replace with `⟨U+XXXX⟩` and warn |
| Bidirectional control characters (U+202A–U+202E, U+2066–U+2069) | Same |
| Invisible characters (U+200B–U+200D, U+FEFF) | Same |
| Several scripts in one word (e.g. Latin + Cyrillic) | Underline the word with a "mixed script" warning |
| Amount, recipient count, expiry | Shown large. Numbers use thousands separators |

4. "What, why, how to revert, risk" are shown on one screen above the approve button (§9.3 rule 5). No layout where only the button is visible without scrolling.
5. The button is disabled for 2 seconds after the screen opens, to reduce habitual instant approval (§9.5.4).

### 5.7 Revocation

- `sudo -u fw-publish fw-executor credential revoke <credential ID>` records `revoked_at` in the effective list. All pending and approved requests become `revoked` (§9.5.5 rule 5). DS-14 implements this cascade.
- The device-lost runbook (§16.3) uses this command.

### 5.8 Authenticator Policy (Leader decision)

| Role | Device | Passkey store | How it is used |
|---|---|---|---|
| Primary | iPhone | iCloud Keychain | Hybrid flow from the PC browser (QR code, Bluetooth) |
| Backup | Android | Google Password Manager | Same |

1. Approval authenticators are only devices outside the PC. PC Windows Hello, security chips, and passkeys stored in the browser are not registered. Even if the PC is taken over, no signature is possible without biometric confirmation on a phone.
2. The two phones are registered separately. `credentials.json` holds two credentials. If one is lost, revoke that credential (section 5.7) and keep approving with the other phone.
3. The two devices are in different account systems (Apple ID, Google account). If one account is stolen, the other credential is not affected. Both accounts use two-factor authentication.
4. **Sync caution:** iCloud Keychain passkeys copy to other Apple devices of the same Apple ID. Google Password Manager passkeys can also be used by desktop Chrome signed in to the same Google account. So the PC browser profile used for approvals does not sign in to that Google account. The server cannot enforce this rule; it is in the first-install runbook and the `fw doctor` checklist.
5. The server hints `authenticatorAttachment: "cross-platform"` at registration and `transports: ["hybrid"]` at approval. These are hints, not enforcement. The server cannot know which device a signature came from (attestation `none`).
6. Hybrid signing needs Bluetooth on the PC and phone and internet on both devices. Signatures pass through Apple's or Google's relay server. The relay cannot change the signed content; any change fails verification (section 5.4).
7. If both phones are lost, register a new device with the OS password (section 5.3). This is the "means to re-register the approval passkey" among the recovery keys (§16.2 rule 6, D-16).

## 6. Data Model

### 6.1 `assertion.json`

| Field | Format |
|---|---|
| `schema` | `1` |
| `approval_id` | `apr_` prefix |
| `payload_hash` | 64 hex |
| `credential_id` | base64url |
| `client_data_json` | base64url (original bytes) |
| `authenticator_data` | base64url |
| `signature` | base64url (DER) |
| `precheck` | `{ ok: true, checked_at }` or `{ ok: false, code }` |

- Original bytes are stored as-is, because the Executor must verify the same bytes again.
- Signatures that fail the pre-check are also kept as files, because they are traces of attacks. The Executor does not trust the `precheck` value.

### 6.2 `credentials.json` (Executor, approval page copy)

```json
{
  "schema": 1,
  "credentials": [
    { "id": "<base64url>", "label": "iPhone (iCloud Keychain)", "spki_der": "<base64url>",
      "sign_count": 0, "created_at": 1795000000000, "revoked_at": null,
      "fingerprint": "3f9a1c0b7d2e4a11" }
  ]
}
```

- The `credential` table in `state.db` is a display copy (Appendix D.2). Only the Executor's file has effect.

## 7. Interface Signatures

```ts
// packages/approval-verify/src/index.ts
export type Hex64 = string;

export function canonicalize(value: unknown): Result<string>;          // section 5.1
export function payloadHash(payload: ApprovalPayload): Result<Hex64>;
export function challengeFor(payloadHash: Hex64, nonce: string): Uint8Array; // section 5.2

export interface AssertionInput {
  credentialId: string;        // base64url
  clientDataJSON: Uint8Array;
  authenticatorData: Uint8Array;
  signature: Uint8Array;       // DER
}

export interface VerifyContext {
  expectedOrigin: "http://localhost:7710";
  rpId: "localhost";
  payload: ApprovalPayload;    // the original held by the verifier
  expectedPayloadHash: Hex64;
  credentials: ReadonlyMap<string, StoredCredential>;
  now: number;                 // epoch ms. Injected in tests
}

export interface VerifiedApproval {
  approvalId: string;
  payloadHash: Hex64;
  credentialId: string;
  newSignCount: number;
}

export type ApvErrorCode =
  | "APV_CANON" | "APV_CREDENTIAL" | "APV_EXPIRED" | "APV_PAYLOAD" | "APV_TYPE"
  | "APV_ORIGIN" | "APV_CHALLENGE" | "APV_AUTHDATA" | "APV_RPID" | "APV_FLAGS"
  | "APV_SIGNATURE" | "APV_COUNTER";

export function verifyAssertion(input: AssertionInput, ctx: VerifyContext): Result<VerifiedApproval>;
export function verifyRegistration(input: RegistrationInput, ctx: RegistrationContext): Result<StoredCredential>;
```

- `Result<T>` is the format of plan §5.7 rule 7. `retryable` on failure is always false.
- The library does not access files, the network, or the clock directly. It only takes inputs. So the approval page and the Executor share the same code, and tests can inject time.
- The Executor's only dependency here is `executor → approval-verify` (Appendix F.3 package dependencies).

**As built in W0-5:** the following differs from, or adds to, the signatures above.

1. `ApvErrorCode` gains `APV_SCHEMA`: the payload does not have the Appendix D.3 shape, or has an undefined field. `verifyAssertion` checks the shape before step 1. Whether each action needs its conditional fields is the Gateway's check (DS-10).
2. `parseStrict(text)` is added. `JSON.parse` silently merges duplicate keys and turns `1.0` into an integer, so payloads and the approval page's files are read only with this function.
3. `expectedOrigin` is a `string`, because tests use other ports. In production the approval page passes `http://localhost:7710`.
4. The registration challenge is set: `registrationChallenge(token) = SHA-256("fw-register-v1" || 0x00 || UTF-8(token))`. Like the approval challenge, it is recomputed without server state.
5. The prototype approval page writes only `decided_at` in `assertion.json`. `viewed_at` and the denial screen come in Phase 1 (PR 16). Signatures that fail the precheck stay in `approvals/<id>/attempts/`.

## 8. Error Handling

| Situation | Approval page behavior | Record |
|---|---|---|
| Payload file missing | 404, "approval request not found" | None |
| Recomputed hash differs from the file's hash | Do not open the screen; warn. No signature request | Event `approval.tamper_suspected`, immediate alert |
| Expired | Screen shown, button disabled, "expired" | None |
| Pre-check failure | Show the failure code and keep it in `assertion.json` | Event; immediate alert after 3 failures on the same approval |
| `Host` or `Origin` mismatch | 421 or 403 | Count in the daily digest |
| Browser without WebAuthn | Guidance text. There is no other approval path | None |

## 9. Security Considerations

1. **Approval page takeover:** An attacker can change the screen to mislead the Leader. But what is signed is the hash of the payload the Executor holds. A signature obtained for different content fails the Executor's verification (section 5.4 step 3). The remaining risk is "the Leader misreading the original content."
2. **Other `localhost` servers on the same PC:** They can request signatures for RP ID `localhost`. The origin check blocks them. The Leader should refuse passkey requests that do not come from the approval page address. This is written in the runbook and in the approval screen header.
3. **Malicious programs running as the Leader:** They can drive the browser. But UV (biometric or PIN) is required, and registration needs the OS password.
4. **Authenticators:** Approval authenticators are two phones outside the PC (section 5.8). Even a compromised PC cannot sign without biometric confirmation on a phone.
5. **Logs:** Signature originals are kept, but screen data bodies (diffs, message bodies) are not logged. Only hashes are.

## 10. Prototype Scope (W0-5, 3 hours)

| Included | Excluded (Phase 1, PR 16) |
|---|---|
| `canonicalize`, `payloadHash`, `challengeFor`, `verifyAssertion` | Batch approval screen |
| Single-file server: `GET /a/<id>`, `options`, `assertion` | Denial screen and reasons |
| Registration up to the single-use token and candidate file. Manual copy replaces `credential accept` | `fw-executor credential accept/revoke` commands |
| Tampering test scripts (AP-01–05, AP-10) | Display warnings (AP-09), 2-second delay, concurrent consumption (AP-06) |
| One registration and one approval each with the iPhone and the Android phone | Service registration (systemd, launchd) |

Prototype exit condition: "tampering rejected" from plan W0-5. Concretely, AP-01–05 and AP-10 pass, and one approval with a real device is verified.

## 11. Test Cases

| ID | Input | Expected result |
|---|---|---|
| AP-01 | Canonicalize the same payload with only the key order changed | Same `payload_hash` |
| AP-02 | After signing, change `params.amount`, `target`, `commit_sha`, `nonce`, `expires_at` one at a time and verify | `APV_PAYLOAD` or `APV_CHALLENGE` each |
| AP-03 | Signatures with `clientDataJSON.origin` changed to `http://localhost:7711` or `http://127.0.0.1:7710`; a signature with a different rpIdHash | `APV_ORIGIN`, `APV_RPID` |
| AP-04 | authenticatorData with the UV flag off | `APV_FLAGS` |
| AP-05 | Verify with `now = expires_at` | `APV_EXPIRED` |
| AP-06 | Consume the same approval with 100 parallel requests | 1 succeeds. DS-14 implements consumption; this document only checks that verification is deterministic |
| AP-09 | `<script>`, a Markdown link, U+202E, and a mixed Latin-Cyrillic word in the agent explanation | No execution. All shown as plain text with warnings |
| AP-10 | Signatures made from `http://127.0.0.1:7700` (Console) and another `localhost` port | `APV_ORIGIN` |
| Extra-1 | Payloads with a decimal (`1.5`), 2^53, an unpaired surrogate, a duplicate key | `APV_CANON` |
| Extra-2 | Signature from a revoked credential | `APV_CREDENTIAL` |
| Extra-3 | Request with `Host: evil.example:7710`; POST without `Origin` | 421, 403 |
| Extra-4 | Stored counter 5, signature with counter 3 | `APV_COUNTER` |
| Extra-5 | Open the approval screen inside another page's iframe | The browser refuses to display it (`frame-ancestors`) |

Tests that need signatures build authenticatorData and clientDataJSON directly with a P-256 test key made with Node `crypto`. Real devices are used only for the single prototype check.

## 12. Change Scope

**Files to create**

| Path | Role | Public interface |
|---|---|---|
| `packages/approval-verify/src/index.ts` | Exports | Section 7 |
| `packages/approval-verify/src/canonicalize.ts` | Canonicalization | `canonicalize` |
| `packages/approval-verify/src/challenge.ts` | Challenge | `challengeFor` |
| `packages/approval-verify/src/assertion.ts` | Approval verification | `verifyAssertion` |
| `packages/approval-verify/src/registration.ts` | Registration verification | `verifyRegistration` |
| `packages/approval-verify/src/authdata.ts` | authenticatorData parsing | Internal |
| `packages/approval-verify/test/vectors/*.json` | RFC 8785 examples, violation examples, signature test vectors | - |
| `packages/approval-verify/test/*.test.ts` | AP-01–05, AP-10, Extra-1–4 | - |
| `apps/approval-web/src/server.ts` | HTTP server, headers, endpoints | Section 5.5 |
| `apps/approval-web/src/files.ts` | Reading and writing payload, signature, denial files | Internal |
| `apps/approval-web/public/index.html`, `app.js`, `app.css` | Approval screen | - |
| `apps/approval-web/src/render-warnings.ts` | Display warning rules | `findWarnings(text)` |
| `tools/install/fw-approve.service`, `tools/install/com.flywheel.approve.plist` | Service definitions | - |
| `docs/runbooks/passkey.md` | Registration, device loss, revocation | - |

**Allowed directories:** `packages/approval-verify/`, `apps/approval-web/`, `tools/install/`, `docs/runbooks/`.

**Files to modify:** `docs/design/DS-01-execution-isolation.md` (add the `fw-approval` group).

## 13. Step Verification

| Step | Verification |
|---|---|
| 1. `canonicalize` and `payloadHash` | → verify: RFC 8785 examples match; Extra-1 and AP-01 pass |
| 2. `challengeFor`, `verifyAssertion` | → verify: AP-02–05, AP-10, Extra-2 and 4 pass on vectors made with the test key |
| 3. Approval page server and headers | → verify: Extra-3 and 5 pass; response header snapshot matches |
| 4. Registration | → verify: register the iPhone and the Android phone each through hybrid; the fingerprint matches in the terminal and on screen |
| 5. One real approval | → verify: the real signature passes `verifyAssertion` and fails after a 1-byte change |
| 6. (Phase 1) Display warnings and batch approval | → verify: AP-09 passes; a batch of 5 is approved with one signature |

## 14. Do Not

1. No cookies, sessions, or "remember me" on the approval page.
2. No `innerHTML`, Markdown rendering, or external fonts, scripts, or images.
3. The approval page does not write `state.db` or the Executor's key file.
4. Accept no algorithm other than ES256.
5. Never make the challenge a random value. Always compute it from the payload and nonce.
6. No approve buttons, signature requests, or single-use tokens in Discord messages or the Console.
7. The Executor does not trust the pre-check result (`precheck`).

## 15. Consequences

- **Gains:** Forged approvals, swapped content, reuse, and approval through the Console all fail signature verification. Small code with almost no dependencies is easy to review.
- **Costs:** Registration needs sudo and the OS password. The approval page runs separately from the Console. Approvals need Bluetooth and internet on the phone and the PC.
- **Revisit when:** Phone approval opens (after Phase 2, RP ID change), or browsers change their `localhost` secure context policy.

## 16. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Does the Leader's browser support `getPublicKey()` and `getAuthenticatorData()`? | **Resolved (W0-5):** the Leader's Windows browser supports both. No CBOR parsing is needed | W0-5 |
| OQ-02 | On WSL2, can a Windows browser sign for the WSL service at `localhost:7710`? | **Resolved (W0-5):** the Windows browser reaches `localhost:7710` in WSL2 and treats it as a secure context. Signing used phone hybrid (Windows Hello is not used, section 5.8) | W0-5 |
| OQ-03 | Which authenticator is used per host? | **Decided:** phone passkeys (iPhone primary, Android backup) through hybrid. No PC authenticator is registered (section 5.8, plan D-20) | - |
| OQ-04 | Do ports 7710 and 7700 collide with other programs on the Leader's setup? | Check at install; change by setting if they collide. **W0-5:** both were free in WSL on the Leader's PC | W0-5 |
| OQ-05 | Can the iPhone and the Android phone create and use passkeys for RP ID `localhost` through hybrid? | **Resolved (W0-5):** yes. Both the iPhone and the Android phone registered and each verified one approval. Android hybrid fails when the phone's private DNS (ad blocking) blocks Google's relay server; the runbook says so | W0-5 |

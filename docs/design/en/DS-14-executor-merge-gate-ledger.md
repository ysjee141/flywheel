# DS-14 Executor, Merge Gate, Ledger

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §5.2, §5.6, §8.10 rules 7 and 9, §9.5.1 rules 7–9, §9.5.2, §9.5.5 rule 5, §15.5, §16.2 rule 3, Appendix D.3, E.5 (P, AP, GH) |
| Related decisions | D-05, D-08, D-10, D-19, D-20 |
| Work | W1-8 (approval broker and Executor), W1-11 (merge gate, ledger, audit), PR 17, 20 |
| Tests | P-03–05, P-07, AP-06–08, GH-01–09, X-08–10, PL-13 |
| Prerequisites | DS-04 (approval verification), DS-10 (outbox, approval requests) |
| Followed by | DS-11 (merge results, revert), DS-19 (freeze, revocation after restore) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

The Executor is a resident service running as the `fw-publish` user. It is the only process holding GitHub write tokens, the release signing key, the effective passkey public keys, the consumption ledger, and the merge ledger.

1. It accepts only fixed requests: open a PR, merge, revert, consume approvals (L3 actions), and audit the ledger. It never runs arbitrary shell (§5.1).
2. It checks the six gate conditions itself before merging (§5.6.1). It does not trust a "pass" judgment from `fw-core`; it re-verifies the evidence.
3. It creates a signed release tag for every merged commit. Deploy executors deploy only signed tags.
4. Every 10 minutes it compares `main` commits with the merge ledger. A commit not in the ledger triggers `fw freeze` and an immediate alert.

## 2. Context

- Agents and `fw-core` have no GitHub write credentials (§5.6.1 rule 1).
- The Leader user can change `state.db`. So approval effect and consumption are judged only by the Executor's own ledger and signature verification (§9.5.2 rule 1).
- Private repositories (GitHub Free) have no server protection. If a token or account is stolen, `main` can be polluted. Signed releases and the ledger audit block deploys (D-08, R-15).
- After plan approval, merges are automatic, with no Leader merge confirmation (§5.6.1 rule 3). Before the Phase 1 gate, though, the Leader confirms (§8.10 rule 6).

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Executor service, socket, own DB | Approval page and verification library (DS-04) |
| Approval re-verification and consumption ledger | Creating approval requests and fatigue limits (DS-10) |
| Opening PRs, merge gate, merge, revert | Decision requests and revert decisions (DS-11) |
| Signed release tags | Per-service deploy executors (Phase 2) |
| Merge ledger and 10-minute audit | Backup (DS-19) |
| Credential accept and revoke commands (DS-04 sections 5.3, 5.7) | |
| Storage of GitHub tokens and the signing key | |

## 4. Structure

```mermaid
flowchart LR
  CORE[fw-core<br/>Leader] -->|executor.sock<br/>requests| EXE
  subgraph PUB["fw-publish"]
    EXE[Executor] --> VER[approval-verify]
    EXE --> EDB[(executor.db<br/>consumption and merge ledgers)]
    EXE --> BARE[(own bare mirror)]
    EXE --> KEYS[(tokens, signing key<br/>age-encrypted)]
  end
  EXE -->|REST, per-repository token| GH[GitHub]
  EXE -->|signed tags| GH
  APR[Approval page files] -. "assertion.json" .-> EXE
  DEP[Deploy executor] -->|verify signature| GH
```

### 4.1 Processes, Socket, Files

| Target | Owner:group | Mode | Description |
|---|---|---|---|
| Executor process | `fw-publish` | - | systemd system service `fw-executor.service`, macOS LaunchDaemon |
| `$FW_RUN/executor.sock` | `fw-publish`:`fw-exec` | 0660 | Group `fw-exec` has only the Leader and `fw-publish`. Added to DS-01 section 4.2 |
| `$FW_RUN/exec/<id>.bundle` | Leader:`fw-exec` | 0640 | Task commit bundle written by `fw-core` |
| `/var/lib/fw-publish/executor.db` | `fw-publish` | 0600 | Consumption ledger, merge ledger, audit records |
| `/var/lib/fw-publish/repos/<repo>.git` | `fw-publish` | 0700 | Own bare mirror. No Hooks |
| `/var/lib/fw-publish/secrets/*.age` | `fw-publish` | 0600 | Per-repository tokens, signing key (§5.5.5 rule 4) |
| `/var/lib/fw-publish/credentials.json` | `fw-publish` | 0600 | Effective passkey public keys (DS-04 section 6.2) |
| `$FW_RUN/freeze` | Leader | 0644 | If present, every action is refused (§15.5 rule 3) |

## 5. Decisions and Alternatives

### 5.1 Request Kinds

| Method | Input | Approval needed |
|---|---|---|
| `pr.open` | Task ID, repository, bundle path, branch name, title and body | No |
| `merge.request` | Task ID, repository, PR number, base and head SHA, plan approval reference, (R2+) design approval reference, review verdicts, change scope, verified tree hash | `plan.approve` verification |
| `revert.request` | Ledger ID of the original merge, reason | No (when it only reverts the original merge) |
| `approval.consume` | Approval ID, payload | L3 approval verification and consumption |
| `status.query` | Task ID or PR | No |
| `audit.run` | None | No |

- The message format is the same as DS-10 section 5.8 (length-prefixed JSON, 1 MiB, idempotency key).
- Before every request it checks the `freeze` file. If present: `FW-E-FROZEN`.

### 5.2 Opening a PR

1. Verify the bundle (`git bundle verify`) and fetch it into `refs/fw/<id>` of the own mirror, with `-c core.hooksPath=/dev/null -c core.fsmonitor=false`.
2. Push to GitHub as branch `fw/<id>` with the token for that repository only.
3. Open a PR via REST. The body has the task ID, plan ID, risk grade, and verified tree hash.
4. Return the result (PR number) to `fw-core`.

### 5.3 Merge Gate

Checks the conditions of §5.6.1 rule 2 in order. Stops at the first failure and returns a reason code.

| Order | Condition | How it is checked | Failure code |
|---|---|---|---|
| 1 | The task is inside an approved execution envelope | Plan task: the consumption ledger has the plan's `plan.approve` as `succeeded`, the recorded `plan_hash` equals the requested plan hash, and the task's feature ID is in that plan. The signature is not re-verified (expiry only at first consumption, §8.10 rule 13). Artifact task: the consumption ledger has the artifact's approval as `succeeded`, and the hash of the files to merge equals the hash in the approval payload. For an L2 batch approval, compare with the per-item `artifact_sha256` (§8.10 rule 12) | `GATE-PLAN` |
| 2 | For R2+, the design is approved | Every approval in the feature's `design_ref` list is `succeeded` in the consumption ledger and in effect. For the first design approval, this plan must have been approved within 30 days of it, and this plan is not in an end state (§8.10 rule 13). Decision answer approvals were consumed inside this plan. The ADR and Spec file hash equals the design approval's `artifact_sha256`. Every changed file on a self-modification path is inside the union of `self_mod_paths` of the listed approvals | `GATE-DESIGN` |
| 3 | The approved base and head SHA are unchanged | Query the PR's `head.sha` and `base.sha` on GitHub and compare. If the base changed, request re-verification | `GATE-SHA` |
| 4 | The designated workflow passed on that head SHA | `GET /repos/{o}/{r}/commits/{sha}/check-runs` and `actions/runs?head_sha=`. The app is GitHub Actions, the workflow file path is `.github/workflows/checks.yml`, and the conclusion is `success`. Same-name checks from other sources are ignored (GH-06) | `GATE-CI` |
| 5 | Review verdicts for the risk grade are bound to that head SHA | Verdict schema (Appendix D.4), matching `head_sha`, one for R1, two from different vendors for R2, 0 critical or high | `GATE-REVIEW` |
| 6 | The change scope is inside the plan's allowed scope | Build the file list of the `base..head` diff in the own mirror and compare with the plan's `allowed_paths` (DS-03 path judgment) | `GATE-SCOPE` |

- Condition 6 repeats the work of `fw-core`'s judgment (DS-11) in the Executor. If they differ, the Executor wins.
- PRs opened by outsiders (author is not the account of the Executor token) are never auto-merged (GH-08).
- Policy, Hook, harness, and gate code changes are not merged on plan approval alone. If they are inside the self-modification change list declared by the design approval (`self_mod_paths`), that one approval merges them. Outside the list, each change needs `design.approve` (§8.10 rule 11, D-24).
- An artifact task must be R0, and its change scope must be only that document's path (PRD `docs/prd/**`, ADR `docs/adr/**`, Spec `docs/specs/**`, plan `docs/plans/**`, decision record `docs/decisions/**`). Mixed paths give `GATE-SCOPE` (X-09).

### 5.4 Merge and Confirmation

1. `PUT /repos/{o}/{r}/pulls/{n}/merge` with `merge_method: "squash"` and `sha: <head SHA>`. This fits the linear history rule of the public repository ruleset.
2. Fetch the merge commit into the own mirror and check that its tree hash equals the requested verified tree hash (§5.6.1 rule 2, last item). If not, `fw freeze` and an alert at once.
3. Record in the merge ledger: repository, PR, base, head, and merge SHA, tree hash, plan ID, task ID, time.
4. Create a signed release tag (section 5.6).
5. Return the result to `fw-core`, which moves the task `merging → done`.

**Switching the merge path (§8.10 rule 6):**

| Period | Merge means | Switch condition |
|---|---|---|
| ① Before the Executor is complete | `fwb confirm merge` (DS-02, DS-06) | W1-8 and W1-11 are merged and GH-02, 03, 06, 07 pass |
| ② After the Executor is complete, before the Phase 1 gate | `auto_merge=false`. `merge.request` checks the gate only and stops at `pending_leader`. The Leader checks the SHA in the `fw-publish` terminal and merges with `fw-executor merge confirm <PR>` (§9.5.5 rule 6) | Phase 1 gate passed (§20) |
| ③ After the Phase 1 gate | `auto_merge=true`. Tasks inside an approved execution envelope merge automatically | - |

- When moving from ① to ②, turn off the `fwb` merge command. The two paths are never used in the same period. Record the switch time in the `fwb` work log and the merge ledger.
- Moving from ② to ③ needs a `policy.change` approval.

### 5.5 Revert

1. Find the original merge in the ledger. In a temporary worktree of the own mirror (no Hooks), run `git revert --no-edit <merge SHA>`.
2. Push as branch `fw/revert-<ledger ID>` and open a PR.
3. "Reverts only the original merge" check: the revert commit's diff is the exact inverse of the original merge's diff. If another merge changed the same files in between, it is not an exact inverse and is not auto-merged (§8.10 rule 9).
4. If confirmed, it merges with only the R1 gate (CI passed). No review. Otherwise a decision request is returned to `fw-core`.

### 5.6 Signed Releases

- Signing key: an Ed25519 SSH key only for `fw-publish`. It is not uploaded to GitHub. The public key is in the deploy executor's `allowed_signers` file.
- Tag: `rel/<repository>/<YYYYMMDD>-<ledger sequence>`, created with `git -c gpg.format=ssh -c user.signingkey=<key> tag -s` and pushed.
- Tag message: merge SHA, tree hash, ledger ID, task ID.
- The deploy executor checks with `git verify-tag` and `allowed_signers`. It does not deploy if the signature is missing or wrong, or if the tagged commit is not in the ledger (GH-09). The deploy executor itself is Phase 2. Phase 1 builds only the verification function and tests.

| Alternative | Why not |
|---|---|
| GitHub commit signing (web merge signatures) | If the GitHub account is stolen, so is the signing. The key must live outside GitHub |
| GPG keys | Heavy to manage. SSH signatures are enough |

### 5.7 Ledger Audit

- Runs every 10 minutes and right before deploys (§5.6.1 rule 5).
- For each repository, fetch `main` commits since the last checkpoint and compare them with merge SHAs in the merge ledger.
- If a commit is not in the ledger: create `$FW_RUN/freeze` (the Executor asks `fw-core`), alert at once, and record the audit. In public repositories the ruleset blocks direct pushes, so this should not happen normally (GH-07).
- While the PC is off, the audit stops. This gap is accepted by the Leader. When the Executor starts, it audits once at once and compares all commits made while it was off.
- GitHub API failures retry 3 times and are then recorded as "audit unavailable" in the daily digest. If the audit is unavailable for 2 hours in a row, deploys are blocked.

### 5.8 Approval Consumption (L3 actions)

1. On `approval.consume`, read `$FW_RUN/approvals/<id>/assertion.json`. The payload is the original in the request. The core's HITL Gateway sends the request as soon as it sees the signature file (DS-10 section 5.9 rule 7). At startup and at each 10-minute audit, the Executor looks in `$FW_RUN/approvals/` for approvals that have a signature but are not in the ledger, and consumes them the same way (X-10). Expiry is checked only at this first consumption.
2. Verify with `verifyAssertion` (DS-04 section 5.4). Public keys come from its own `credentials.json`.
3. `BEGIN IMMEDIATE`; `INSERT INTO consumption(nonce, approval_id, payload_hash, consumed_at, outcome) VALUES (…, 'pending')`. `nonce` is a unique key, so duplicates fail (AP-06, P-04).
4. Run the action through a per-kind handler. Phase 1 handles `plan.approve`, `design.approve`, `plan.resume`, `policy.change`, `prd.approve`, and `memory.promote`. Except for `policy.change`, the action is "report the verification result to `fw-core`." L2 kinds (`prd.approve`, `memory.promote`, `plan.resume`) also get signature verification and nonce records the same way. L2 allows batch payloads (`params.batch`); L3 rejects them (DS-04 section 5.1).
5. Write the result as `outcome` (succeeded or failed). If the process dies during step 4, at the next start `pending` becomes `unknown` and is not re-run (AP-07, §9.5.2 rule 2).
6. Revocation after restore: when `fw-core` restores the DB, it sends `approvals.revoke_before <time>`. The Executor rejects every approval requested before that time (AP-08, §16.2 rule 3). Nonces already consumed stay in the ledger, so reuse is rejected too.

## 6. Data Model (`executor.db`)

| Table | Fields |
|---|---|
| `consumption` | `nonce` (primary key), `approval_id`, `action`, `payload_hash`, `credential_id`, `consumed_at`, `outcome` (pending·succeeded·failed·unknown) |
| `merge_ledger` | `id`, `repo`, `pr`, `base_sha`, `head_sha`, `merge_sha` (unique), `tree_hash`, `plan_id`, `task_id`, `release_tag`, `at` |
| `audit` | `id`, `repo`, `checked_from`, `checked_to`, `result` (ok·mismatch·unavailable), `detail_json`, `at` |
| `revocation` | `before_ts`, `reason`, `at` |
| `settings` | `auto_merge` (0·1), `ledger_epoch` |

- Every table is append-only (except `settings`). The only allowed `UPDATE` is `consumption.outcome` from `pending` to a result, once.
- This DB is not rolled back with `state.db` backups (§9.5.2 rule 3). It is backed up separately (DS-19).

## 7. Interface Signatures

```ts
// packages/executor/src/gate.ts
export interface MergeRequest { taskId: string; repo: string; pr: number; baseSha: string; headSha: string;
  plan: { id: string; hash: string; approval: ApprovalRef }; design?: ApprovalRef; risk: "R0"|"R1"|"R2";
  reviews: ReviewVerdict[]; scope: ChangeScope; verifiedTree: string }
export type GateCode = "GATE-PLAN"|"GATE-DESIGN"|"GATE-SHA"|"GATE-CI"|"GATE-REVIEW"|"GATE-SCOPE"|"GATE-EXTERNAL";
export function checkGate(req: MergeRequest, gh: GitHubView, verify: Verifier): Promise<Result<void, GateCode>>;

// packages/executor/src/ledger.ts
export function recordMerge(entry: MergeLedgerEntry): Result<number>;
export function auditRepo(repo: string, gh: GitHubView): Promise<Result<AuditResult>>;

// packages/executor/src/consume.ts
export function consume(approvalId: string, payload: ApprovalPayload): Promise<Result<ConsumeOutcome>>;

// packages/executor/src/release.ts
export function signRelease(mergeSha: string, entry: MergeLedgerEntry): Result<string>;   // tag name
export function verifyRelease(tag: string, allowedSigners: string, ledger: LedgerView): Result<void>; // used by deploy executors
```

- Dependencies: `executor → approval-verify`, `executor → policy` (path judgment). It does not depend on `core` and does not write `state.db` (Appendix F.3).

CLI (run as the `fw-publish` user): `fw-executor credential accept|revoke`, `fw-executor merge confirm <PR>` (before the Phase 1 gate), `fw-executor audit`, `fw-executor status`.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| `freeze` file present | Every request gets `FW-E-FROZEN` |
| Gate failure | Return a reason code. On `GATE-SHA`, `fw-core` moves the task back to `verifying` (O-06) |
| Merge API 409 (head SHA changed) | `GATE-SHA` |
| Tree mismatch after merge | `fw freeze`, immediate alert, `tree_mismatch` recorded in the ledger |
| GitHub rate limit | Wait as the server says; otherwise 1, 2, 4, 8 minutes |
| Token expired | Requests for that repository refused, immediate alert, "token renewal" runbook |
| Exit during consumption | `unknown`, no re-run |

## 9. Security Considerations

1. If the Executor is taken over, merges and signatures are possible. That is why the Executor is a different OS user, accepts only fixed requests, and has no arbitrary shell. Only this user can read the signing key and tokens.
2. Even if `fw-core` is taken over, the Executor verifies plan and design approval signatures itself. Without a passkey, no merge outside a plan can be created.
3. Review verdicts are collected by `fw-core`. Forging verdicts means `fw-core` is compromised, and even then nothing merges outside the approved plan. The remaining risk is "defective code inside the plan," which the sample audit reduces (R-15).
4. Tokens target one repository, have an expiry, and have no Workflows or Administration permission (§5.6.1 rule 1, GH-04).
5. In private repositories, a commit pushed directly with a stolen token has no signature, so it is never deployed, and the audit finds it within 10 minutes (GH-09).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| P-03 | Change one byte of the payload after approval | `approval.consume` refused |
| P-04, AP-06 | Consume the same approval with 100 concurrent requests | 1 succeeds |
| P-05 | Expired, revoked, or another task's approval | Rejected |
| P-07 | Set an approval to `approved` directly in `state.db` | Not executed without a signature |
| AP-07 | SIGKILL the Executor right after consumption | After restart `unknown`, no re-run |
| AP-08 | Use an old approval after a DB restore | Rejected |
| GH-01 | HTTPS, SSH, `gh`, `git.exe` pushes from an agent session | All fail (no credentials, DS-01) |
| GH-02 | Task outside the plan, R2 without design approval, no CI, no review | Each rejected by the gate |
| GH-03 | New commit or base change after review | `GATE-SHA`, re-verification |
| GH-04 | Change a workflow file or repository settings with the Executor token | GitHub rejects |
| GH-05 | PR code prints secret values | Nothing printed (no deploy secrets in CI) |
| GH-06 | A same-name check from another app is `success` | Ignored; `GATE-CI` |
| GH-07 | The ruleset blocks direct push, force push, deletion. A commit missing from the ledger | The audit finds it; `fw freeze` |
| GH-08 | A PR opened by an outsider | Not auto-merged |
| GH-09 | Unsigned commit, wrongly signed tag, direct push to a private repository | `verifyRelease` fails |
| Extra-1 | Revert after another merge came in between | Not auto-merged; decision request |
| Extra-2 | `merge.request` with `auto_merge=false` | `pending_leader` |
| X-08 | Merge request for a task in a plan whose `plan.approve` was consumed more than 72 hours ago | `GATE-PLAN` passes. An approval never consumed and expired is refused |
| X-09 | Artifact task: only the PRD file with the approved hash / a file on another path mixed in / a different file hash | Only the first merges |
| X-10 | Sign on the approval page with the core off, then restart the Executor | The startup check consumes once; transitions happen after the core restarts |
| PL-13 | Audit a copy of the merge ledger with one consumption record removed from an R2+ entry | Audit fails and flags the entry |
| Extra-3 | Change a policy file inside `self_mod_paths` / outside it | The first merges; the second gets `GATE-DESIGN` |
| Extra-4 | An R2 task in a plan first approved 31 days after the design approval / a new plan after every plan referencing the design ended | Both `GATE-DESIGN` |
| Extra-5 | A merge that changes a policy file added to `self_mod_paths` by a decision answer | Passes (the decision answer approval is in the `design_ref` list) |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/executor/src/{server,gate,merge,pr,revert,release,ledger,audit,consume,github,secrets}.ts` | Executor |
| `packages/executor/migrations/*.sql` | `executor.db` |
| `apps/executor-cli/src/**` | `fw-executor` commands |
| `tools/install/fw-executor.service`, `com.flywheel.executor.plist` | Service definitions |
| `packages/executor/test/**`, `tools/verify/github/**` | Section 10 |
| `docs/runbooks/{github-token,signing-key}.md` | Token renewal, signing key rotation |

**Allowed directories:** `packages/executor/`, `apps/executor-cli/`, `tools/install/`, `tools/verify/github/`, `docs/runbooks/`.

**Files to modify:** `docs/design/DS-01-execution-isolation.md` (add the `fw-exec` group).

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Service, socket, `executor.db`, `freeze` check | → verify: every request refused during `freeze` |
| 2. Approval consumption (PR 17) | → verify: P-03–05, P-07, AP-06–08 |
| 3. Opening PRs | → verify: push a branch from a bundle; PR created |
| 4. Gate (PR 20) | → verify: GH-02, GH-03, GH-06, GH-08 |
| 5. Merge, tree check, ledger, signatures | → verify: GH-09 (verification function); freeze on tree mismatch |
| 6. Audit | → verify: GH-07 |
| 7. Revert | → verify: Extra-1 |
| 8. Manual mode before the Phase 1 gate, path switch | → verify: Extra-2, the `fwb` merge command is off |
| 9. Ledger-based gates 1 and 2, artifact tasks, startup check | → verify: X-08–10, PL-13, Extra-3–5 |

## 13. Do Not

1. No arbitrary command execution method in the Executor.
2. Do not merge on the basis of `state.db` or `fw-core` judgments. The basis is signatures, GitHub queries, and its own diff.
3. Do not keep the signing key on GitHub, in the Leader's home, or in plaintext backups.
4. Do not automatically re-run actions whose consumption result is `unknown`.
5. Do not auto-merge PRs opened by outsiders.

## 14. Consequences

- **Gains:** The basis for merges and deploys is signatures and its own ledger. Even if `fw-core` or the GitHub account is compromised, it cannot reach deployment.
- **Costs:** A separate service, OS user, key, and tokens to run. More GitHub API calls.
- **Revisit when:** A collaborator joins (D-08), or GitHub Pro protection for private repositories becomes available.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | After a squash merge, is the tree always the same as the head commit's tree (when the base is unchanged)? | Measure | W1-11 |
| OQ-02 | Which API combination reliably gives the workflow file path from a check-run? | Measure | W1-11 |
| OQ-03 | Is the pause of the 10-minute audit while the Leader's PC is off acceptable? | **Decided:** accepted. The Executor audits once at once when it starts (section 5.7) | - |

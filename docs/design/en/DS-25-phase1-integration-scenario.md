# DS-25 Phase 1 Integration Scenario

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §8.3, §8.10, §8.12, §9.4, §9.5, §20 (Phase 1 gate), Appendix E.5 (X) |
| Related decisions | D-23, D-24, D-25, D-26 |
| Work | W1-22 |
| Tests | X-08–12, Phase 1 gate |
| Prerequisites | DS-10–24 |
| Followed by | Phase 1 gate verdict record |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

This document sets no new code. It follows one request in a single line from PRD → ADR and Spec → plan → tasks → merge → retro, and records which document, which approval, and which state transition handle each step.

1. It is a table for checking the seams between documents. It confirms that the breaks found in this review (approval expiry, merging pre-plan artifacts, starting approval consumption, steps versus states) have not come back.
2. It is the procedure for the Phase 1 gate rehearsal (W1-22). The scenario is actually run, and evidence is kept for each step.
3. When a design document changes, the tables here change with it. If a table and a document differ, the document check fails (section 5.4).

## 2. Context

- Each DS is complete within its own scope, but documents can make different assumptions at scope boundaries. The full review on 2026-12-01 found 4 such breaks.
- The Phase 1 gate requires "one plan (3+ tasks) runs to the end after approval with no Leader merge intervention" (§20). A fixed scenario is needed to confirm this.

## 3. Scope

| In scope | Out of scope |
|---|---|
| Owning document, approval, and transition for each step from request to retro | Internal design of each step (the owning DS) |
| Seam checklist | Phase 2 flows (service lifecycle, deploy) |
| Gate rehearsal procedure and evidence | Performance targets |

## 4. Structure

```mermaid
sequenceDiagram
  participant L as Leader
  participant C as fw-core (Orchestrator)
  participant A as Agent session
  participant P as Approval page
  participant E as Executor
  L->>C: fw request create
  C->>A: prd task make
  A-->>C: PRD draft → polish → checks
  C->>P: prd.approve request
  L->>P: passkey signature
  C->>E: approval.consume
  E-->>C: consumed
  C->>E: merge.request (PRD, artifact scope)
  C->>A: design task (ADR, Spec)
  Note over C,E: design.approve the same way, with self_mod_paths
  C->>A: plan task, core registers the plan after checks
  Note over C,E: plan.approve consumed → plan approved
  loop one task per feature
    C->>A: make → check → review
    C->>E: merge.request (consumption ledger, plan_hash)
    E-->>C: merge confirmed → done
  end
  C-->>L: plan done, retro report job, daily digest
```

## 5. Decisions and Alternatives

### 5.1 Scenario Steps

| # | Step | Owning document | Approval | Task state and transitions | Evidence |
|---|---|---|---|---|---|
| 1 | The Leader makes a request | DS-11 section 5.10, DS-18 section 5.8 | - | `prd` task `draft → ready → running` | Event |
| 2 | Write, polish, and check the PRD | DS-21 sections 5.5 and 5.7, DS-05 `DOC-TEMPLATE` | - | `running` (2 make steps) → `verifying` → passes `reviewing` (R0) | 3 `task_step` rows, template check result |
| 3 | PRD approval | DS-10 section 5.9, DS-04, DS-14 section 5.8 | `prd.approve` L2 | `awaiting_approval` → consumed → `merging` | Consumption ledger `succeeded` |
| 4 | PRD merge | DS-14 section 5.3 gate 1 (artifact) | The approval above | `merging → done` | Merge ledger; file hash = approved hash |
| 5 | Write ADR and Spec | DS-11 section 5.10, DS-21 | - | `design` task, 3 make steps → check | The Spec's `change_scope` and `self_mod_paths` |
| 6 | Design approval and merge | DS-14 gates 1 and 2 | `design.approve` L3 | Same flow | `self_mod_paths` in the consumption ledger |
| 7 | Write and register the plan file | DS-11 sections 5.1 and 5.10 | - | `plan` task make → check → core registration → 2 reviews | `plan` row `draft`, 2 review verdicts |
| 8 | Plan approval | DS-10, DS-14 section 5.8 | `plan.approve` L3 | Consumed → plan `draft → approved`, task `merging → done` | Consumption ledger |
| 9 | Create feature tasks | DS-11 section 5.3 | - | One task per feature, `draft → ready` | `plan_id`, `workflow_id` |
| 10 | Build | DS-12, DS-01, DS-03, DS-15, DS-20 | - | `running`, `task_step` (implement) | Session record, patch, judgment records |
| 11 | Checks and acceptance | DS-12, DS-21 section 5.2 | - | `verifying → running` (acceptance) → `verifying` | Verification results |
| 12 | Review | DS-13 | - | `reviewing` | Verdict (`head_sha` matches) |
| 13 | Merge | DS-14 gates 1–6 | Consumed `plan.approve` (still valid after 72 hours) | `reviewing → merging → done` | Merge ledger, signed tag |
| 14 | Decision request (if any) | DS-11 section 5.5, DS-18 decision screen | `design.approve` (decision answer) | Only that task `blocked`; decision record artifact task | `decision_request`, `docs/decisions/` |
| 15 | Plan complete | DS-11 section 5.2 | - | Plan `running → done` | Retro report job, daily digest |
| 16 | Alerts and metrics | DS-24 | - | - | 3 Discord channels, autonomous completion |

### 5.2 Seam Checklist

| Seam | Earlier document → later document | What must match | Check test |
|---|---|---|---|
| Approval signature → start of consumption | DS-04 → DS-10 → DS-14 | The Gateway sends `approval.consume`. If the core was off, the Executor startup check consumes it | X-10 |
| Consumed plan approval → merge | DS-14 section 5.8 → 5.3 | Gate 1 reads the consumption ledger, not the signature. Merges still happen after 72 hours | X-08 |
| Artifact approval → artifact merge | DS-11 section 5.10 → DS-14 | File hash = approved hash, document path only | X-09 |
| Workflow step → task state | DS-21 → DS-11 → DS-10 | The step kind sets the state. 31 transitions | X-11 |
| Design declaration → decision request exception | DS-21 Spec → DS-11 section 5.5 → DS-14 gate 2 | `self_mod_paths` is used with the same value in all three places | X-12 |
| Launcher → Hook and Memory auth | DS-01 → DS-03, DS-15 | `FW_TASK_TOKEN` is in the environment and hidden from the sandbox | DS-01 V-03 |
| Adapter → usage observation | DS-12 → DS-16 | `rate_limit_event` in `stream-json` | PL-02 |
| Patch → core-only repository | DS-12 → DS-14 | Worktrees only from `$FW_DATA/repos/<repo>.git` | S-08 |
| Merge path switch | DS-02 and 06 → DS-14 | One path per period | DS-14 Extra-2 |
| Module disable → calls stop | DS-17 → DS-11, DS-12 | Removed from bundles and Workflows | PL-12 |
| Ledgers → approval record audit | DS-14 → DS-24 | A consumption record for every R2+ entry and L3 action | PL-13 |
| Restore → ledger reconciliation | DS-19 → DS-14 | After a restore, approvals, plans, and tasks are brought up to date from the consumption and merge ledgers | DS-19 Extra-6 |
| Design approval → plan feature | DS-11 → DS-14 gate 2 | Per-feature `design_ref`, 30-day effect | DS-14 Extra-4 |

### 5.3 Gate Rehearsal Procedure

1. Setup: a PC that finished `fw install` (DS-23), `fw doctor` passing, one test repository.
2. Pick 3 real features. One is R2 (including a self-modification path), one is R1, and one is an R0 document.
3. For each feature, go through the steps in section 5.1. For each step, keep the records in the evidence column in `docs/status/phase1-gate/<feature>.md`.
4. For one of them, a plan (3+ tasks), the Leader does not touch merges after plan approval. If a decision request appears, the Leader answers it but does not confirm merges.
5. At the end, run all the tests in the seam checklist.
6. Verdict: the gate passes when every step has evidence, all checklist tests pass, and X-01–12 and PL-01–06, PL-09–15 pass. The Leader records the verdict as a `policy.change` approval (`auto_merge=true`) (DS-14 section 5.4).

### 5.4 Keeping Documents and Tables in Sync

- The document check (DS-05 `DOC-SECREF`, `DOC-ID-UNDEF`) checks the references in the "owning document" column of the tables in sections 5.1 and 5.2.
- When another DS changes and a seam changes with it, the Spec for that change lists this document in its change scope.

| Alternative | Why not |
|---|---|
| Keep only integration test code, no document | Tests cannot show people "what must match" in readable form. A table finds breaks faster during reviews |
| Split the seams across each DS | In this review, the breaks came from exactly those split places |

## 6. Data Model

No new tables. Evidence is in existing tables (`task_step`, `approval`, consumption ledger, merge ledger, `metric_daily`) and the `docs/status/phase1-gate/` records.

## 7. Interface Signatures

No new interfaces. Only rehearsal helper commands.

```ts
// tools/scenario/phase1-gate.ts
export function collectEvidence(featureId: string): Promise<GateEvidence>;  // gathers the evidence column of table 5.1
export function checkSeams(): Promise<SeamReport>;                        // runs the tests of table 5.2
```

## 8. Error Handling

| Situation | Action |
|---|---|
| A step has no evidence | Rehearsal fails. Record it as a defect against that step's owning document (DS-22) |
| A seam test fails | Gate verdict on hold; decision request |
| Automatic loop stop during the rehearsal | Normal behavior. Record the cause and continue with `plan.resume` |

## 9. Security Considerations

1. The rehearsal uses real approvals too. No test bypass settings are turned on.
2. The R2 feature must include a self-modification path. Both cases, inside and outside the declaration, are checked (X-12).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| Extra-1 | The full rehearsal of section 5.3 | All 3 features have full evidence; one plan has 0 Leader merge interventions |
| Extra-2 | The 13 tests of the seam checklist | All pass |
| Extra-3 | Merge the last task 73 hours after plan approval | Merged (X-08) |

## 11. Change Scope

| Path | Role |
|---|---|
| `tools/scenario/phase1-gate.ts` | Evidence collection, running seam tests |
| `docs/status/phase1-gate/**` | Rehearsal records |
| `tests/acceptance/phase1-gate/**` | Extra-1–3 |

**Allowed directories:** `tools/scenario/`, `docs/status/phase1-gate/`, `tests/acceptance/phase1-gate/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Evidence collection tool | → verify: fills the 16 cells of table 5.1 for one test plan |
| 2. Seam test bundle | → verify: Extra-2 |
| 3. Rehearsal | → verify: Extra-1, Extra-3 |

## 13. Do Not

1. Never turn off approval, merge, or stop rules in the rehearsal.
2. Never mark a step "passed" without evidence.
3. Never put new design into this document. Change the design in the owning DS and align this table.

## 14. Consequences

- **Gains:** breaks between documents are seen in one place. The gate verdict ends in a list of evidence.
- **Costs:** this table must be updated whenever another DS changes.
- **Revisit when:** Phase 2 flows (service lifecycle) come in. Then a separate Phase 2 integration scenario is written.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Which 3 real features will the rehearsal use? Are they picked from the remaining Phase 1 work? | The Leader picks them mid-Phase 1 | W1-22 |

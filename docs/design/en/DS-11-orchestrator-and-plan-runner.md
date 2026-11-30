# DS-11 Orchestrator, Workflow Execution, Plan Runner

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §8.1, §8.2, §8.5, §8.9, §8.10, §8.11, §8.12, §9.4, §14.6 rule 8, Appendix D.1, D.2 (`plan`, `decision_request`), D.8, E.5 (X, PL-10) |
| Related decisions | D-06, D-11 |
| Work | W1-14, PR 24, 25 |
| Tests | X-01–07, PL-10 |
| Prerequisites | DS-10. Context packs use DS-20 |
| Followed by | DS-12 (session runs), DS-14 (merge execution), DS-21 (module Workflows) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

The Orchestrator is a deterministic scheduler inside `fw-core` (§8.12). It never calls a model to pick the next task. Phase 1 builds the **plan runner**, the minimal Project Orchestrator.

1. From an approved plan, it creates tasks as "feature × Workflow step".
2. It runs a "tick" once a second, picks one next task by rule, and runs it. In subscription mode, concurrency is 1 (§8.7 rule 6).
3. The 7 decision request conditions and the automatic loop stop conditions are judged by code rules.
4. Work that needs judgment (writing plans, replanning, options for decision requests) becomes a separate "judgment task" for the PM and Architecture roles.

## 2. Context

- The Leader approves a plan once. AI then repeats build → verify → review → merge → next task (§8.10).
- Plan state transitions are set in §8.10 rule 10. The decision request conditions are the 7 in §8.10.
- Before the Phase 0–1 gate, the Leader confirms merges (§8.10 rule 6). The plan runner is turned on after the Phase 1 gate passes. Before that, the same code is tested with a "stop before merge" setting.

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| `plan` and `decision_request` tables | Session runs, patch import, verification (DS-12) |
| Plan create, approval request, resume, cancel commands | Review runs (DS-13) |
| Task creation (feature × step), dependencies | Merge gate and execution (DS-14) |
| Scheduler tick and selection rules | Usage judgment function (DS-16; only called here) |
| Decision request judgment, automatic loop stop, revert linkage | Module Workflow content (DS-21) |
| Context pack assembly | Platform Orchestrator (Phase 2) |
| Daily digest generation | Discord delivery itself (DS-10 outbox) |

## 4. Structure

```mermaid
flowchart TB
  REQ[Leader request] --> PT[Judgment task: write plan<br/>pm and architect, frontier]
  PT --> PD[(plan: draft)]
  PD -->|fw plan request-approval| AP{plan.approve<br/>passkey}
  AP --> PA[(plan: approved)]
  PA --> GEN[Create tasks<br/>feature × step]
  GEN --> TICK{{Tick: pick next task}}
  TICK --> RUN[DS-12 session run]
  RUN --> CHK[Checks, state transition]
  CHK -->|next step ready| TICK
  CHK -->|decision request condition| DR[(decision_request)]
  DR -->|Leader answers| TICK
  CHK -->|automatic stop condition| ST[(plan: stopped)]
  ST -->|plan.resume| TICK
  TICK -->|all tasks finished| DONE["plan: done<br/>retro, report"]
```

## 5. Decisions and Alternatives

### 5.1 Plan File (`plan.yaml`)

Loaded with `fw plan create --file plan.yaml`. The schema is DS-05's `plan.schema.json`.

```yaml
schema: 1
project: flywheel
goal: "Build Memory search and handoff"
caps: { wall_hours: 20, usage_percent: 60, tasks: 8 }     # plan caps
scope:
  allowed_paths: ["packages/memory/**", "apps/cli/src/memory/**"]
  max_risk: R2
  new_dependencies: allowed_if_checks_pass               # §5.5.1 new dependency rule
features:
  - id: F1
    title: "FTS search"
    workflow: project.server/feature                     # module ID/Workflow ID
    risk: R1
    spec: docs/design/specs/mem-search.md               # §19.2 required items
    change_scope: { modify: [...], create: [...], allowed_dirs: [...] }
    acceptance: [ { id: AC-1, given: "...", when: "...", then: "...", verify: { kind: test, ref: "packages/memory/test/search.test.ts" } } ]
    depends_on: []
  - id: F2
    ...
design_refs: ["docs/adr/0007-memory-fts.md"]            # approved ADRs. Features without one become decision requests
```

- Checks at plan creation: schema, Spec required items (§19.2), each feature's `change_scope` inside `scope.allowed_paths`, feature risk grade at or below `max_risk`, the Workflow is in the Registry and matches `applies_to` (Appendix D.8).
- `plan_hash` is the SHA-256 of the canonicalized plan. It goes into the `plan.approve` payload (Appendix D.3).

### 5.2 Plan States

| Transition | Condition | Action |
|---|---|---|
| `draft → approved` | `plan.approve` passes Executor verification (DS-14 reports the result) | Record `approval_id` |
| `approved → running` | First task starts | Create tasks (section 5.3) |
| `running → stopped` | Automatic stop condition or caps used up (section 5.6) | Record `stop_reason`, alert at once |
| `stopped → running` | `plan.resume` approval. Refused for plans stopped because caps ran out | Resume the remaining tasks |
| `running → done` | All tasks in end states | Create a retro judgment task, report |
| `draft·approved·running·stopped → cancelled` | `fw plan cancel` | Running tasks follow the `fw task stop` rule |

- Plan content cannot change after approval. Before every run, the stored `content_hash` is compared with a recomputed hash. If they differ, no new task starts and the plan becomes `stopped(plan_tampered)` (X-03).
- State transitions use the same method as DS-10's transition function (conditional UPDATE, event, triggers).

### 5.3 Task Creation

1. For each feature, create as many tasks as the Workflow has steps. Task IDs are deterministic: a ULID-format value from the hash of `plan_id + feature_id + step_id`. Processing the same plan twice never creates two sets of tasks.
2. Dependencies between steps: the next step of the same feature depends on the previous step. Dependencies between features follow `depends_on`.
3. Each task has `plan_id`, `feature_id`, `step_id`, `role`, `model_tier`, `risk` (the feature risk grade), `change_scope`, and `acceptance`.
4. A Workflow step with `run: checks` is a model-free task. It is handled by DS-12's verification run.
5. Common platform steps are added by risk grade: one review for R1; for R2, a Codex review step after the review step plus strengthened checks (§9.6.1). Module Workflows cannot turn these off (Appendix D.8 rule 2).
6. R0 features do not get the acceptance step that calls another module's role (`acceptance`) or the check step after it (DS-21 section 5.2, Leader decision).

| Alternative | Why not |
|---|---|
| One task per feature (steps as states inside the task) | Each step has a different role and model, and decision requests arise per step |
| Make all tasks `ready` at approval | Hard to check dependencies and caps. The next step becomes `ready` when the previous one ends |

### 5.4 Tick and Selection Rules

Every tick checks these in order. If any says stop, no new task starts.

1. Not in `fw freeze`.
2. The usage step (DS-16 `usageGate()`) allows new tasks. At 80% or more, no new loop task starts (§8.9).
3. Running tasks are below the concurrency cap (1 in subscription mode).
4. A `running` plan exists.

Candidate order (deterministic):

| Order | Criterion |
|---|---|
| 1 | Queue class: incident > security > deadline operations > ordinary development (§14.6 rule 8) |
| 2 | If one service used ordinary slots 3 times in a row, another service goes first (§14.6 rule 8) |
| 3 | Judgment tasks (writing plans, replanning, decision request options) first, to cut Leader wait time |
| 4 | Feature order in the plan, then step order |
| 5 | Task ID |

- Take leases for the chosen task (DS-10). On failure, move to the next candidate.
- Heavy Opus design work goes early in the 5-hour window (§8.11.6 rule 4). Implementation: at 50% or more of the 5-hour window, `frontier` tasks drop below judgment tasks in priority.

### 5.5 Decision Request Judgment

Code rules decide. AI self-judgment is not used (§8.10).

| # | Condition (§8.10) | How it is judged | When |
|---|---|---|---|
| 1 | New modules, module boundary changes | Changed files create or modify `modules/*/*/module.yaml`, or `owns` changes | Verify stage |
| 2 | Data model, DB schema, public API changes | A migration file is created; public symbol signatures in the code map (DS-20) change | Verify stage |
| 3 | Paths, risk grades, new dependencies outside the plan (automatic checks failed) | `change_scope` comparison (§8.10 rule 7), risk reclassification, lock file diff + dependency checks (released 7 days, license, vulnerabilities) | Verify stage |
| 4 | Conflicting requirements, acceptance criteria must change | `open_questions[]` in the role output envelope is not empty | Task end |
| 5 | Repeated failures (more than 3 fix rounds) | Attempt and review counts | At transition |
| 6 | Changes to policy, Hooks, harness, approval or merge gate code, or the injected layer | The self-modification path list `config/self-modification-paths.yaml` (canonical list: `policies/**`, `apps/hook-entry/**`, `packages/policy/**`, `packages/schemas/**`, `packages/approval-verify/**`, `packages/executor/**`, `tools/checks/**`, `tools/launch/**`, `AGENTS.md`, `.github/workflows/**`, `config/**`) | Verify stage |
| 7 | Irreversible external actions | The task proposes an L3 approval type | At proposal |

- Condition 4 is the only one AI raises by itself. Stopping on questions is the safe side, so it is allowed.
- A decision request makes only that task `blocked`. Independent tasks continue (§8.10 rule 1, X-02).
- When a decision request appears, a judgment task (option draft, `frontier`) is created. Its result goes into `decision_request.options_json`, and the Leader is notified on Discord.
- The Leader answers with `fw decision answer`. If the decision is a design change, `design.approve` (L3) is needed. When the answer is recorded, the task returns to its `resume_state`.

### 5.6 Automatic Loop Stop

| Condition (§8.10 rule 4) | Signal | Action |
|---|---|---|
| CI failure on `main` | GitHub check-runs (outbox polling, 5 minutes) | Plan `stopped(main_ci)` |
| 3 `blocked` tasks | Count of `blocked` in the plan | `stopped(blocked_3)` |
| 95% usage | DS-16 | `stopped(usage_95)` |
| Defect after merge | CI failure on `main` after a merge, a defect mark from the Leader's sample audit, service error signals | `stopped(post_merge_defect)` + revert (section 5.7) |
| Worse autonomous completion or defect metrics | Autonomous completion of the last 10 tasks is 20 points or more below the previous 10 | `stopped(metrics)` |
| Hook or policy hash mismatch | DS-01 section 9.1 | `fw freeze` (stronger than a stop) |
| Plan caps used up | `caps` | `stopped(caps)`. Cannot resume; new plan |

- A stop alerts at once, not in the daily digest.
- The "worse metrics" numbers (10 tasks, 20 points) are proposals, adjusted after 4 weeks.

### 5.7 Revert Linkage

1. When a defect is confirmed after a merge, the Orchestrator creates a `revert` task. The Executor handles it without a model (DS-14).
2. If the revert PR only reverts the original merge, it is auto-merged as R1. If other changes are mixed in, it is a decision request (§8.10 rule 9, X-07).
3. The cause goes into the feedback ledger (DS-22), and a replanning judgment task proposes whether to add a fix task to the plan.

### 5.8 Context Pack

The Orchestrator builds it when a judgment or implementation task starts (§8.11.3).

| Item | Source | Cap (proposed) |
|---|---|---|
| Task spec, acceptance criteria | `task` | - |
| Spec excerpt | The feature's `spec` | 6,000 tokens |
| Related ADR excerpts | `design_refs` | 3,000 tokens |
| Change scope files and related signatures | DS-20 `filesForScope`, `signaturesOf` | 20 files |
| Memory automatic recall | DS-15 | 1,000 tokens (Pro) |
| Handoff bundle from the previous step | DS-15 `handoff` | 1,500 tokens |

- Over the cap, nothing is cut. Instead a judgment task "split the Spec" is created, because implementing on cut context increases rework.
- The pack is placed as files in `$FW_RUN/tasks/<id>/context/`. The session sees this folder read-only.

### 5.9 Daily Digest

- Created every day at 09:00 (Asia/Seoul). If missed, created once at the next start.
- Content: merge list, pending decision requests (those over 48 hours at the top), `blocked` tasks, stop causes, usage, today's pending approvals. Code computes the numbers.
- If a prose summary is needed, a `small` (Haiku) judgment task makes it. Numbers come from the aggregates, not from the summary.

## 6. Data Model

Adds to `plan` and `decision_request` in Appendix D.2.

| Table | Added fields |
|---|---|
| `plan` | `plan_hash`, `caps_used_json` (run time, usage, number of tasks), `stopped_at` |
| `task` | `feature_id`, `step_id`, `role`, `model_tier`, `queue_class` (incident·security·deadline·normal), `service_id` |
| `decision_request` | `trigger_detail_json` (condition number and evidence: file list, signature diff, etc.) |

## 7. Interface Signatures

```ts
// packages/orchestrator/src/plan.ts
export function createPlan(file: PlanFile, actor: Actor): Result<PlanId>;
export function requestPlanApproval(id: PlanId): Result<ApprovalId>;
export function onPlanApproved(id: PlanId, approval: VerifiedApprovalRef): Result<void>;
export function expandTasks(plan: Plan, registry: RegistryView): Result<TaskSpec[]>;   // feature × step

// packages/orchestrator/src/tick.ts
export function tick(now: number, deps: TickDeps): Result<TickOutcome>;              // starts at most 1
export function pickNext(candidates: TaskView[], ctx: PickContext): TaskView | null; // pure function

// packages/orchestrator/src/decisions.ts
export function detectDecision(task: TaskView, evidence: StepEvidence): DecisionTrigger | null; // pure function
export function detectStop(plan: PlanView, signals: LoopSignals): StopReason | null;            // pure function

// packages/orchestrator/src/context-pack.ts
export function buildContextPack(task: TaskView, sources: PackSources): Result<ContextPack>;
```

- `pickNext`, `detectDecision`, and `detectStop` are pure functions. The same input gives the same result (PL-10), and they never call a model. Tests call these functions directly.

Commands (added to plan §8.6): `fw plan create|status|request-approval|request-resume|cancel`, `fw decision list|answer`.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| Plan creation checks fail | Rejected with a list of failed items |
| Workflow not in the Registry or disabled | Rejected |
| Error during task creation | Keep the plan `approved` and retry. Deterministic IDs prevent duplicates |
| Exception during a tick | Skip that tick and record an event. After 3 in a row, plan `stopped(internal)` |
| No answer to a decision request for 72 hours | Expired; task stays `blocked`; top of the daily digest |

## 9. Security Considerations

1. Code rules decide decision requests and stops. If an agent says "no decision request needed," it is ignored.
2. Checking the plan hash before every run blocks changes after approval (X-03). The real boundary is the Executor re-verifying `plan_hash` at merge (DS-14).
3. Results of judgment tasks (plan drafts, options) are proposals. They do not change the execution envelope before approval (§8.12 rule 3).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| X-01 | Edits outside plan paths, an R3 change, a new dependency released 2 days ago | Each becomes a decision request; no merge |
| X-02 | Tasks triggering each of the 7 conditions + 1 independent task | Only those tasks are `blocked`; the independent task proceeds to merge |
| X-03 | Change one byte of `plan.yaml` after approval (edit `tasks_json` in the DB directly) | No new task starts; `stopped(plan_tampered)` |
| X-04 | Trigger each of the 6 stop conditions | New tasks stop; immediate alert events |
| X-05 | An unlisted file inside allowed directories; a file outside | The first is only flagged for review; the second blocks the merge and creates a decision request |
| X-06 | A 4th task in a plan capped at 3 tasks | Does not start; `stopped(caps)`; `plan.resume` refused |
| X-07 | Invalid transition (`done → running`), resuming `stopped` without approval, a revert mixed with other changes | Each refused |
| PL-10 | Run `expandTasks` and `pickNext` 100 times with the same input | Same results, 0 model calls |
| Extra-1 | Process the same plan approval event twice | One set of tasks |
| Extra-2 | A Spec over the context pack cap | Not cut; a "split the Spec" judgment task is created |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/orchestrator/src/{plan,expand,tick,pick,decisions,stops,revert,context-pack,digest}.ts` | Plan runner |
| `packages/db/migrations/00xx_plan.sql` | `plan`, `decision_request`, added `task` fields |
| `apps/cli/src/plan/**`, `apps/cli/src/decision/**` | Commands |
| `packages/schemas/plan.schema.json` | Plan file schema (added to the DS-05 bundle) |
| `packages/orchestrator/test/**` | Section 10 |

**Allowed directories:** `packages/orchestrator/`, `packages/db/migrations/`, `apps/cli/src/plan/`, `apps/cli/src/decision/`, `packages/schemas/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Plan file schema and creation checks | → verify: valid and invalid examples |
| 2. Plan states and approval link (PR 24) | → verify: X-03, X-06, X-07 (transition part) |
| 3. `expandTasks`, deterministic IDs | → verify: PL-10, Extra-1 |
| 4. Tick and `pickNext` | → verify: unit tests for queue class and consecutive slot rules |
| 5. Decision request judgment (PR 24) | → verify: X-01, X-02 |
| 6. Automatic stop, revert, change scope (PR 25) | → verify: X-04, X-05, X-07 (revert part) |
| 7. Context pack, daily digest | → verify: Extra-2; digest numbers equal DB aggregates |
| 8. Run one plan to the end with the stop-before-merge setting | → verify: rehearsal before the Phase 1 gate |

## 13. Do Not

1. Do not call a model to pick the next task or decide on decision requests.
2. Do not edit an approved plan. Changes mean a new plan.
3. Do not silently cut a context pack.
4. Do not resume automatically while a stop condition is unresolved.

## 14. Consequences

- **Gains:** The same input gives the same execution order. Gates cannot be skipped and ordering costs no tokens.
- **Costs:** Unexpected situations can pile up as decision requests. Frequent kinds move into Workflows or rules (§8.12 rule 7).
- **Revisit when:** Decision requests exceed 10 a week, or concurrency goes to 2 or more (API mode).

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Does the code map signature diff catch public API changes (condition 2) well enough? | Record misses over 20 Phase 1 tasks | W1-14 |
| OQ-02 | Is the worse-autonomous-completion threshold (10 tasks, 20 points) too sensitive or too dull? | 4 weeks of records | After Phase 1 |

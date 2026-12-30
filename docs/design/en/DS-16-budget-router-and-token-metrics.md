# DS-16 Budget Router and Token Metrics

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §6.5 (Budget Router), §8.9, §8.11, §16.7, KPI-08, R-16, R-24, R-25, Q-18 |
| Related decisions | D-06, Q-06, Q-18 |
| Work | W1-6 (budget router), W1-18 (token measurement, moved to Phase 2: plan Appendix F.1 rule 13), PR 06, 29 |
| Tests | PL-01, PL-02, PL-07, HC-22. O-05 when API mode is adopted |
| Prerequisites | DS-10. Usage events come from DS-12 |
| Followed by | DS-11 (usage judgment in ticks), DS-22 (over-budget feedback), Phase 3 Dreaming (runs on leftover usage) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

We are in subscription mode now. The LLM API budget is 0, and the limits are the subscription's 5-hour and 7-day usage, not dollars (§8.9 rule 1). The budget router does three things.

1. **Usage observation:** Collect 5-hour and 7-day usage percentages and use the maximum within the same window. If the observation is older than 10 minutes, start a new task only when the last value is below 80% (D-29).
2. **Step judgment:** 60% notify, 80% stop new loop tasks, 95% stop new tasks, 100% reject calls (§8.9 rule 5). DS-11 asks through one function, `usageGate()`.
3. **Model tiers and token measurement:** Map tiers (`small`, `standard`, `frontier`) to model IDs in a config file, record tokens per task, and build weekly metrics.

## 2. Context

- The Leader uses the same subscription limits. So the loop stops at 80%, and the remaining 20% is the Leader's direct share (§8.9).
- When values from several sessions mixed, an older value once overwrote a newer one (93% → 81%, §8.9 rule 3). So the maximum within the window is used (R-16).
- The Opus share of Claude Code on the Pro plan is not documented (§8.11.1 rule 3). It is measured in Phase 1; plan changes are only proposed (Q-18).

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Usage observation paths and the `usage_observation` table | API mode dollar ledger (`budget_entry`, O-05) — at a separate decision (§8.9 rule 11) |
| Step judgment `usageGate()` | Task selection (DS-11) |
| Model tier config and resolution | Tier values in role specs (DS-21) |
| Per-task token records, budgets per task type, weekly metrics | Feedback ledger records (DS-22; only candidates passed here) |
| Weekly and monthly usage reports for the Finance module | Dreaming runs (Phase 3; only the judgment function here) |

## 4. Structure

```mermaid
flowchart LR
  SE[stream-json<br/>rate_limit_event] -->|DS-12| OBS
  OBS[(usage_observation)] --> EFF[Window maximum<br/>freshness check]
  EFF --> GATE{usageGate}
  GATE --> ORCH[DS-11 tick]
  GATE --> NOTE[alert outbox]
  USG[stream-json usage] -->|DS-12| TU[(token_usage)]
  TU --> MET[Weekly metrics<br/>KPI-08]
  TU --> OVER[Over 2x budget<br/>feedback candidate]
```

## 5. Decisions and Alternatives

### 5.1 Usage Observation Paths

| Path | Description | Status |
|---|---|---|
| Stream events | `-p --output-format stream-json` emits a `rate_limit_event` after each model response. `rate_limit_info.unifiedWindows` has `five_hour` and `seven_day`, each with `utilization` (0 to 1), `resetsAt`, and `status`. DS-12 turns each window into a `rate_limit` standard event. `used_percentage` is `utilization` × 100, rounded | Verified (HC-22, 2.1.332) |
| Status line | The `statusLine` command is not called in `-p` runs (HC-22). Not used (D-29) | Not used |

- The event appears only while a session runs. Between tasks there is no observation, so the `stale` rule in section 5.2 applies.
- The event shows account-wide usage. It includes the Leader's direct use.

### 5.2 Effective Usage

```text
window key = (window, resets_at)
effective(window) = max of used_percentage observed with the same window key
observed time = observed_at of the latest observation in that window
judged value = max(effective(five_hour), effective(seven_day))
```

- When `resets_at` changes, it is a new window. The previous window's maximum is not used.
- If the last observation is older than 10 minutes, it is `stale`. Between tasks it is usually `stale`.
- When `stale` and the decision value is below 80%, decide by the value. A new task starts, and the first response's observation decides again (§8.9 rule 4, D-29, PL-02).
- When `stale` and the decision value is 80% or more, the result is `no_new_tasks`. Running tasks continue.

### 5.3 Step Judgment

| Judged value | `usageGate()` result | Side effects |
|---|---|---|
| < 60% | `open` | - |
| 60–79% | `open` | Notify once per window |
| 80–94% | `no_new_loop` — no new loop tasks; judgment tasks and Leader-requested tasks allowed | Notify |
| 95–99% | `no_new_tasks` — running tasks only wrap up | Plan `stopped(usage_95)` (DS-11) |
| ≥ 100% | `reject` — calls rejected; running tasks also `blocked` | Immediate alert |
| `stale` and decision value ≥ 80% | `no_new_tasks` | - |

- If the 7-day limit runs out two weeks in a row, stop R0 tasks and create a feedback candidate to make the next plan's tasks smaller (§8.9 rule 6).
- The judgment function is pure. Its only inputs are the observation list and the current time.

### 5.4 Model Tiers

```yaml
# config/models.yaml (R2 change)
tiers:
  small:    { claude: "<Haiku model ID>" }
  standard: { claude: "<Sonnet model ID>" }
  frontier: { claude: "<Opus model ID>" }
reviewers:
  second_vendor: [codex, gemini]   # §9.6.2 rule 8
```

- Code and documents never contain model IDs, only tiers (§8.9 rule 9).
- Raising a tier: 2 schema failures on `small` → `standard`. Two of the same failure on `standard` do not go to `frontier`; the task returns to design (§8.9 rule 8, §8.11.1 rule 1). DS-11 makes this judgment; this document only provides the resolution function.
- Before sending code to an external model, check that the project's data policy allows that vendor (§8.9 rule 10). Policies live in service manifests (Phase 2). Phase 1 handles only the Flywheel repository (public), so it is allowed.

### 5.5 Token Measurement (§8.11.6)

W1-18 builds this section in Phase 2 (plan Appendix F.1 rule 13).

- DS-12's `usage` standard events are accumulated in `token_usage` by task, run, and model. A task's total must equal the sum of its events (PL-07). Per-step totals are reported by grouping on `run.step_seq` (DS-12), to see which steps are expensive.
- Default budgets per task type (tokens): `config/token-budgets.yaml`. The first values are proposals; after 4 weeks they become the median of the real distribution × 1.5.

| Task type | Default budget (proposed) |
|---|---|
| Plan writing (frontier) | 150,000 |
| Design (ADR, Spec, frontier) | 120,000 |
| Implementation (standard) | 200,000 |
| Review (standard) | 60,000 |
| Summary, classification (small) | 20,000 |

- Tasks over 2× budget go to DS-22 as feedback candidates (§8.11.6 rule 2). The task is not stopped. What stops tasks is the usage steps and the wall-time and turn caps.
- Weekly metrics (§8.11.6 rule 3): tokens per merged task (KPI-08), retry rate, review token share, context size at task start, usage share per model, automatic compaction count (H-06 events), exploration tokens in analysis tasks (with vs. without the code map).
- KPI-08's counter-metric is the post-merge defect rate. Both are shown in the same table.

### 5.6 Leftover Usage Judgment (Phase 3 preparation)

```ts
export function quotaWillBeLost(obs: Observation[], now: number): boolean;
// 30 minutes or less to resets_at of the 5-hour window, judged value under 60%, no running loop task
```

Used by Dreaming's opportunistic runs (§10.4). Phase 1 has only the function and tests.

### 5.7 Throughput Measurement (Q-18)

- Every week during Phase 1, record "planned tasks completed ÷ 7-day usage" and "5-hour usage increase per Opus task."
- If usage keeps 50% of planned tasks undone for 4 weeks in a row, write a plan change proposal. Proposal only (Q-18, §8.9 rule 11).

## 6. Data Model

| Table | Fields |
|---|---|
| `usage_observation` | `id`, `source` (stream), `session_id`, `window` (five_hour·seven_day), `used_percentage` (integer 0–100), `resets_at`, `observed_at` |
| `token_usage` | `id`, `task_id`, `run_id`, `model_tier`, `model_id`, `input`, `output`, `cache_read`, `cache_write`, `at` |
| `usage_alert` | `window`, `resets_at`, `level` (60·80·95·100), `sent_at` — once per level per window |
| `budget_entry` | Appendix D.2. Unused until API mode |

## 7. Interface Signatures

```ts
// packages/core-services/budget/src/usage.ts
export function recordObservation(o: ObservationInput): Result<void>;
export function effectiveUsage(obs: Observation[], now: number): { value: number; stale: boolean; window: string };
export type Gate = "open" | "no_new_loop" | "no_new_tasks" | "reject";
export function usageGate(obs: Observation[], now: number): Gate;              // pure function
export function resolveModel(tier: "small" | "standard" | "frontier", vendor: "claude"): Result<string>;

// packages/core-services/budget/src/tokens.ts
export function recordUsage(e: UsageEvent, ctx: { taskId: string; runId: string; tier: string }): Result<void>;
export function weeklyMetrics(weekStart: number): Result<WeeklyTokenMetrics>;
export function overBudget(taskId: string): Result<{ over: boolean; ratio: number }>;
```

## 8. Error Handling

| Situation | Behavior |
|---|---|
| No `unifiedWindows` in `rate_limit_event` (API key auth) | Not recorded |
| Malformed event | Ignored; count recorded |
| Tasks ran but no observation for 24 hours | Immediate alert. The event format may have changed |
| Tier missing from `config/models.yaml` | Task start refused, `FW-E-POLICY` |

## 9. Security Considerations

1. Observations come from the output of the Claude process run as `fw-agent`. A low value could let the loop exceed limits. So the maximum within a window is used. A high value only stops the loop.
2. A task started while `stale` can exceed the limit by one response. After the first observation, the decision in section 5.3 applies (D-29).
2. To stay within the subscription terms' "ordinary, individual usage," the loop runs only per plan. There is no always-on execution (§8.9 rule 13, R-24).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| PL-01 | Judged values 59, 60, 80, 95, 100 | `open`, `open` + notify, `no_new_loop`, `no_new_tasks`, `reject` |
| PL-02 | Last observation 11 minutes ago, decision value 79 / 85 | 79 gives `open`, 85 gives `no_new_tasks`. With 93 and 81 observed in the same window → 93 used |
| PL-07 | 50 fake stream events | Sum of `token_usage` = sum of events |
| Extra-1 | First observation of 20 in a new window with a changed `resets_at` | The previous window's maximum is not used |
| Extra-2 | 5-hour 40%, 7-day 85% | `no_new_loop` (the higher one) |
| Extra-3 | 7-day limit used up two weeks in a row | R0 stopped, feedback candidate |
| Extra-4 | A task at 2.3× budget | Feedback candidate; the task continues |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/core-services/budget/src/{usage,gate,models,tokens,metrics,quota}.ts` | Budget router |
| `config/models.yaml`, `config/token-budgets.yaml` | Settings (R2) |
| `packages/db/migrations/00xx_usage.sql` | Tables |
| `packages/core-services/budget/test/**` | Section 10 |

**Allowed directories:** `packages/core-services/budget/`, `config/`, `packages/db/migrations/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Observation table and effective values | → verify: PL-02, Extra-1, 2 |
| 2. `usageGate` and notifications | → verify: PL-01 |
| 3. Stream event measurement | → verify: `-p` runs on the pinned version add `rate_limit` standard events to the observation table (HC-22) |
| 4. Model tier resolution | → verify: refusal when a tier is missing |
| 5. Token records and metrics (W1-18 in Phase 2) | → verify: PL-07, Extra-4, weekly metrics table |

## 13. Do Not

1. Do not put model IDs in code or documents.
2. When the decision value is 80% or more, do not start new tasks on stale observations.
3. Do not stop running tasks for exceeding token budgets (they are for metrics).
4. Do not change the plan automatically.

## 14. Consequences

- **Gains:** The loop runs on leftover limits while keeping the Leader's 20%. Per-model usage and tokens per task become visible.
- **Costs:** The observation paths depend on Claude Code's stream event (`rate_limit_event`), so they must be re-checked per version.
- **Revisit when:** API mode is adopted (dollar ledger), or the observation paths change.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Is the status line command called in `-p` runs? | Measure on the pinned version (HC-22). **Result (2026-12-01, 2.1.332):** not called. Use the stream event (D-29) | W0-10, resolved |
| OQ-02 | Do the default budgets per task type fit reality? | 4-week distribution | After Phase 1 |

# DS-22 Feedback Ledger

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §9.2, §9.7, §8.11.6 rule 2, §16.6 rule 4, D-12 |
| Related decisions | D-12 |
| Work | W1-13 (feedback ledger, Leader edit and rejection records). Phase 3 W3-3 (effect checks, recurrence detection) |
| Tests | FL-01–03, FL-05, FL-06. FL-04 and FL-07 are Phase 3 |
| Prerequisites | DS-10. Secret scanning uses DS-15 |
| Followed by | DS-11 (creating tasks from ledger items), DS-18 (feedback input on the progress screen) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Feedback from every level goes into one table, `feedback`, in `state.db` (§9.7). Phase 1 builds the table and four sources: retrospectives, review findings, verification failures, and Leader edits and rejections (§9.7.3 rule 11). The same cause raises the repeat count instead of creating a new item. Creating work requires a success signal and a check date.

The Phase 0–1 `work/feedback.jsonl` (DS-02 section 5.10) is moved into this table in W1-13.

## 2. Context

- Feedback loops were scattered, results did not gather, and effects were not checked after fixes (D-12).
- Ledger management takes 15 minutes a week. If it exceeds that two weeks in a row, merge and drop rules are added (§9.7.3 rule 9).
- The ledger holds no customer personal data or secrets. Sources are referenced by ID only (§9.7.3 rule 7).
- Leader edit and rejection records are never used to evaluate the Leader (§9.7.3 rule 8).

## 3. Scope

| In scope (Phase 1) | Out of scope |
|---|---|
| `feedback` table, state transitions, priority | Automated effect checks and recurrence detection (Phase 3) |
| Automatic records from the 4 sources | Incident, customer inquiry, decision review, metric warning sources (Phase 3) |
| Cause keys and merging duplicates | Automatic task creation from ledger items (the Leader adds them to plans) |
| Leader edits and rejections 3 times → knowledge candidate | |
| `fw feedback` commands, weekly list | |
| Migration of `work/feedback.jsonl` | |

## 4. Structure

```mermaid
flowchart LR
  R1[Retro retro.md] --> IN[Recorder]
  R2[Review findings<br/>fixed and refuted] --> IN
  R3[Verification failures<br/>same cause 2+ times] --> IN
  R4[Leader edits and rejections] --> IN
  IN --> SCAN{Secret and personal data scan}
  SCAN --> KEY{Cause key matches?}
  KEY -->|yes| REP[repeat +1, add reference]
  KEY -->|no| NEW[(New item open)]
  NEW & REP --> RANK[Priority<br/>impact × repeat]
  RANK --> WEEK[Weekly list]
  R4 -->|same type 3 times| MEM[Knowledge candidate<br/>DS-15]
```

## 5. Decisions and Alternatives

### 5.1 Recording Rules per Source (§9.7.1)

| Source | When recorded | Cause key |
|---|---|---|
| Retro | Each item in the "improvement candidates" of `retro.md` | Category chosen in the retro + target (module ID or path prefix) + short cause tag (controlled vocabulary) |
| Review findings | Both fixed and refuted findings | `review:<severity>:<claim category>:<file path prefix>` |
| Verification failures | Same cause fails 2+ times | `verify:<command ID>:<error signature hash>` — the error signature is the failing test name + the first error line with numbers and paths removed |
| Leader edits and rejections | Rejected design confirmations, change requests before merge, edited AI drafts, scope cuts | `leader:<type>:<target kind>` |

- The cause tag vocabulary is in `config/feedback-causes.yaml`. Examples: `spec-ambiguous`, `test-missing`, `scope-creep`, `tool-misuse`, `context-missing`, `flaky-test`. Causes not in the vocabulary are `other:<short phrase>` and are moved into the vocabulary during weekly review.
- If an open item with the same cause key exists, no new item is made. `repeat` is raised and the reference added (§9.7.3 rule 1, FL-02).

| Alternative | Why not |
|---|---|
| A model judges "same cause" | Results vary and it uses usage. Recurrence detection as an aid is considered in Phase 3 |
| Merge by sentence similarity | High risk of merging different causes |

### 5.2 Fields (§9.7.2)

| Field | Format |
|---|---|
| `id` | `FB-<number>` |
| `source`, `refs_json` | Source kind, reference IDs (task, incident, decision, PR) |
| `cause_key` | Section 5.1 |
| `category` | product, platform, harness, knowledge, operations |
| `impact` | 1 low, 2 medium, 3 high |
| `repeat` | 1 or more |
| `status` | open, in_progress, checking, closed, dropped |
| `success_signal`, `check_date` | Both needed to move to `in_progress` (FL-03) |
| `outcome_json` | Effect, evidence, reason closed |
| `reopen_count` | 0–3 |
| `summary` | One or two sentences, 500 characters or less. Must pass the secret and personal data scan |

### 5.3 States and Rules (§9.7.3)

| Transition | Condition |
|---|---|
| `open → in_progress` | Has `success_signal` and `check_date` (2–4 weeks later). A task or plan reference exists |
| `in_progress → checking` | The related task has ended |
| `checking → closed` | On the check date the cause did not recur and the success signal moved. Or close stating "cannot measure" (never record success by guess) |
| `checking → open` | No effect. `reopen_count + 1`. Over 3 times, the Leader reviews the direction (decision request) |
| `open → dropped` | Reason required. Reopens if the same cause returns |

- Priority: incidents and security issues are handled at once regardless of rank. Others sort by `impact × repeat` descending, ties going to the older item. Items at 9 or more are flagged as candidates for next week's plan (§9.7.3 rule 2, proposed).
- Leader edits and rejections: one or two sentences on what changed and why. If the Leader gives no reason, AI drafts one (`small` tier) and the Leader fixes it. When the same cause key reaches 3, only a knowledge candidate (`candidate`) is created in DS-15. Execution rules never change automatically (§9.7.3 rule 8, FL-05).
- Tasks over 2× budget (DS-16) come in as candidates in the `harness` category with impact 1.

### 5.4 Weekly List

- Every Friday, the same day as the sample audit (§9.6.3), `fw feedback weekly` builds the list: classify new items, top 10 by rank, items past their check date (automated in Phase 3 FL-04), merge candidates (same cause tag and same target).
- Until `leader_time` (Phase 2), time spent is recorded as events. If it exceeds 15 minutes two weeks in a row, the daily digest shows "ledger rules need adjusting."

### 5.5 Migration (`work/feedback.jsonl` → table)

- Runs once in W1-13. Each line is checked against the schema and the secret scan, then inserted. `id` is kept. Lines without a cause key go in as `other:`.
- After migration, `fwb retro` is changed to call `fw feedback add`.

## 6. Data Model

```sql
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,                 -- FB-0001
  source TEXT NOT NULL CHECK (source IN ('retro','review','verify','leader','budget','incident','inquiry','decision','metric')),
  refs_json TEXT NOT NULL,
  cause_key TEXT NOT NULL,
  category TEXT NOT NULL,
  impact INTEGER NOT NULL CHECK (impact BETWEEN 1 AND 3),
  repeat INTEGER NOT NULL DEFAULT 1 CHECK (repeat >= 1),
  status TEXT NOT NULL,
  success_signal TEXT, check_date INTEGER,
  outcome_json TEXT, reopen_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL CHECK (length(summary) <= 500),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX feedback_open_cause ON feedback(cause_key) WHERE status IN ('open','in_progress','checking');
```

- Triggers: moving to `in_progress` without `success_signal` and `check_date` is rejected (FL-03). Moving to `dropped` without a reason in `outcome_json` is rejected.

## 7. Interface Signatures

```ts
// packages/feedback/src/index.ts
export function record(input: FeedbackInput): Result<{ id: string; merged: boolean }>;   // merges by cause key
export function causeKey(input: FeedbackInput): string;                                   // pure function
export function transition(id: string, to: FeedbackStatus, data: TransitionData): Result<void>;
export function rank(items: Feedback[]): Feedback[];                                       // pure function
export function weekly(now: number): Result<WeeklyFeedbackList>;
export function migrateJsonl(path: string): Result<{ imported: number; rejected: number }>;
```

CLI: `fw feedback add|list|show|start|check|close|drop|weekly|migrate`.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| Secret or personal data hit in the summary | Save refused. Guidance to rewrite with reference IDs only |
| `start` without a success signal | Rejected |
| Cause tag not in the vocabulary | Saved as `other:`, shown in the weekly list |
| Bad line during migration | Only that line rejected; list printed |

## 9. Security Considerations

1. Summaries can be written by models, so they go through the pre-save scan (FL-06).
2. Execution rules never change automatically from Leader edit records. Knowledge candidates go through the promotion procedure (DS-15, D-03).
3. The ledger is in `state.db`. It is never exported to the public repository.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| FL-01 | Phase 1 install | The `feedback` table and recording paths for the 4 sources work |
| FL-02 | The same test fails 3 times with the same error | One item, `repeat=2` (recorded from the second failure), increasing afterwards |
| FL-03 | `in_progress` without a success signal | Rejected |
| FL-05 | Three Leader edits of the same type | One knowledge candidate; no change to execution rules |
| FL-06 | A phone number or API key in the summary | Rejected |
| Extra-1 | Impact 3 × repeat 3, impact 2 × repeat 2, a security item with impact 1 | Security item on top, then 9, then 4 |
| Extra-2 | A fourth reopening for no effect | A decision request is created |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/feedback/src/{record,cause,transition,rank,weekly,migrate}.ts` | Ledger |
| `packages/db/migrations/00xx_feedback.sql` | Table, triggers |
| `config/feedback-causes.yaml` | Cause tag vocabulary |
| `apps/cli/src/feedback/**` | Commands |
| `tools/fwb/src/feedback.ts` | Change `fwb retro` to call `fw feedback add` (after migration) |
| `packages/feedback/test/**` | Section 10 |

**Allowed directories:** `packages/feedback/`, `packages/db/migrations/`, `config/`, `apps/cli/src/feedback/`, `tools/fwb/src/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Table and triggers | → verify: FL-03 |
| 2. Cause keys and merging | → verify: FL-02 |
| 3. Connect the 4 sources (retro, review, verification, Leader) | → verify: FL-01 |
| 4. Scan and knowledge candidates | → verify: FL-05, FL-06 |
| 5. Rank and weekly list | → verify: Extra-1 |
| 6. Migration | → verify: all of `work/feedback.jsonl` migrated; rejection list |

## 13. Do Not

1. Do not create a new item for the same cause.
2. Do not record effects by guess.
3. Do not put raw content (customer inquiries, logs, secrets) in the ledger.
4. Do not change rules automatically or evaluate the Leader from Leader edit records.

## 14. Consequences

- **Gains:** Scattered feedback gathers in one place, and recurring causes show up by rank. There is a frame for checking effects after fixes.
- **Costs:** Effort to choose cause tags, and 15 minutes of review a week.
- **Revisit when:** The priority formula and thresholds are reset after 4 weeks (§9.7.3 rule 12), or review exceeds 15 minutes two weeks in a row.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Does the cause tag vocabulary cover 80% or more of real causes? | Share of `other:` after 4 weeks | After Phase 1 |

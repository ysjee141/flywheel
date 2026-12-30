# DS-24 Alerts and Metrics

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §2.3, §8.10 rules 4 and 5, §9.5.1 rule 4, §16.1, §16.7, Appendix E.5 (PL-15) |
| Related decisions | D-17, D-28 |
| Work | W1-21 |
| Tests | PL-15 |
| Prerequisites | DS-10 (events, outbox), DS-16 (usage, token measurement) |
| Followed by | DS-11 (uses autonomous completion), DS-18 (metric display), DS-25, Phase 2 dashboards |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Alerts and metrics come from the same events. The core gathers events into metrics and sends to Discord only what matches a rule.

1. There are 3 Discord channels: immediate, daily digest, and log. Each channel has its own webhook (§16.1 rule 4).
2. Messages hold only a summary, IDs, and severity. No code, secrets, customer data, or approval tokens.
3. The outbox (DS-10) sends them. Failures are retried, and failures longer than 24 hours go into the daily digest and the Console.
4. Metrics are stored in 2 tables in `state.db`: raw values (`metric_sample`) and daily rollups (`metric_daily`).
5. The KPI baseline is measured for 4 weeks after the Phase 1 install. Measured values are frozen, and targets are set afterward (§2.3).

## 2. Context

- The plan set the Discord channel split, content limits, metric names (§16.1), and KPIs (§2.3, §16.7). It did not set storage, calculation, or send-failure handling.
- DS-11's automatic loop stop uses the "autonomous completion rate". That value needs a definition.
- The Leader does not watch live. Immediate alerts must be few (§8.10 rule 5).

## 3. Scope

| In scope | Out of scope (owning document) |
|---|---|
| Discord sender, channels, message format, rate limits, failure handling | Approval flow (DS-04, DS-10) |
| Alert rules (§16.1 table), quiet hours | Aggregation of daily digest content (DS-11 section 5.9) |
| Metric tables, calculation times, autonomous completion definition | Token measurement itself (DS-16) |
| KPI baseline measurement and freezing | Dashboard screens (Phase 2) |

## 4. Structure

```mermaid
flowchart LR
  EV[(event)] --> AGG[Metric calculation<br/>every minute, daily 00:10]
  AGG --> MS[(metric_sample)]
  AGG --> MD[(metric_daily)]
  MS --> RULE{Alert rules<br/>§16.1}
  RULE -->|match| OB[(outbox<br/>notify.discord)]
  DIG[Daily digest<br/>DS-11] --> OB
  OB --> RED[Redaction check]
  RED --> D1[Immediate channel]
  RED --> D2[Digest channel]
  RED --> D3[Log channel]
  MD --> KPI[(kpi_baseline)]
```

## 5. Decisions and Alternatives

### 5.1 Channels and What They Carry

| Channel | Carries | When |
|---|---|---|
| Immediate | SEV1, `fw freeze`, automatic loop stop, new decision request, approval request (DS-10 Gateway), repeated service failure (3 times in 5 minutes), backup over 26 hours, Hook fail-open | At once. During quiet hours, only SEV1 and `freeze` |
| Daily digest | The daily digest of DS-11 section 5.9, immediate alerts held during quiet hours | Daily at 09:00 (Asia/Seoul) |
| Log | Daily last hash of the event hash chain (DS-10), install, upgrade, and policy deploy records | Daily at 00:00, and when they happen |

- Quiet hours are 23:00–07:00 (a setting). Immediate alerts in that time send only SEV1 and `freeze`. The rest are bundled into one message at 07:00 (§16.1 rule 1).
- Approval requests are also held during quiet hours. An approval request that expires before 07:00 is sent at once.
- An approval request alert sends only the approval ID and the approval page address (`http://localhost:7710/a/<id>`). No token (§9.5.1 rule 4).

### 5.2 Message Format

```text
[SEV2][loop_stop] plan pln_01J… stopped: blocked_3
tasks: tsk_01J…, tsk_01J…, tsk_01J…
fw plan status pln_01J…
```

1. The first line is `[severity][kind] target ID and a one-line summary`. It is at most 200 characters.
2. From the second line on, only related IDs and the next command to type. At most 10 lines in total.
3. Content is values put into templates set by the core. No sentences written by AI. The only exception is the prose summary of the daily digest (DS-11), which goes through the redaction check.
4. Before sending, run the redaction check: secret formats (tokens, keys, secret parts of URLs), phone numbers, email addresses. A match is replaced with `[redacted]` and an event is recorded.
5. Turn off Discord mentions (`@everyone`, `@here`) and link previews (`allowed_mentions: {parse: []}`, `flags: SUPPRESS_EMBEDS`).

### 5.3 Sending and Failures

1. The outbox kind `notify.discord` sends. The idempotency key is the event ID and the channel.
2. Each channel is limited to 20 messages per minute. Beyond that, messages are bundled into one.
3. HTTP 429 respects `retry_after`. 5xx and connection errors are retried at 1, 2, 4, … minute intervals (at most 60 minutes apart).
4. After more than 24 hours of failure, the row becomes `dead`, and "alert delivery failed" goes into the daily digest and the Console progress screen. If `fw_outbox_oldest_seconds` exceeds 600, that itself is an immediate alert (§16.1). If the immediate channel is dead, the alert goes once to the digest channel.
5. Webhook URLs are secrets (§5.5.5 rule 4). They are stored `age`-encrypted in the Leader's home. Logs record only the channel name.

| Alternative | Why not |
|---|---|
| A Discord bot | The token has broad permissions, and buttons and replies are easily mistaken for approval (§9.5.1 rule 4) |
| Email | Slower to reach the phone, heavier setup (D-17) |

### 5.4 Metric Storage

1. Every minute, the core's metric job reads new events and writes `metric_sample`. Counters (`*_total`) record increments; gauges record current values.
2. Daily at 00:10, the previous day is rolled up into `metric_daily`. Raw values are kept 90 days. Daily rollups are never deleted.
3. Alert rules run against raw values every minute. Rules live in `config/alerts.yaml`, with the §16.1 table as the first edition.
4. The Console and `fw metrics show <name>` read them. No external metric server (Prometheus and the like) in Phase 1.

| Metric | Calculation | Source |
|---|---|---|
| `fw_hook_fail_open_total` | Number of Hook fail-open events | DS-03 |
| `fw_policy_deny_total` | Number of policy deny events | DS-03 |
| `fw_budget_ratio` | Effective usage rate | DS-16 |
| `fw_approval_pending_age` | Elapsed fraction of pending approvals | DS-10 |
| `fw_backup_age_hours` | Hours since the last outbox backup | DS-19 |
| `fw_outbox_oldest_seconds` | Age of the oldest `pending` row | DS-10 |
| `fw_auto_merge_total` | Number of automatic merges | DS-14 |
| `fw_autonomous_completion` | Section 5.5 | This document |
| `fw_tokens_per_merged_task` | KPI-08 | DS-16 (W1-18 in Phase 2) |

### 5.5 Autonomous Completion Rate

**Definition:** among tasks that reached an end state, the share that reached `done` without Leader intervention (§16.7 "autonomous completion").

- Leader intervention: a decision request, a manual merge confirmation by the Leader (excluded before the Phase 1 gate), a Leader change request or rejection (DS-22 `leader` source), a Leader resume after `blocked`.
- Denominator: plan tasks that went to `done`, `failed`, or `cancelled` in the same period. Artifact tasks are excluded, because approval is intervention by design.
- DS-11's automatic stop uses this value for "the last 10 are 20 points or more below the 10 before".
- The counter metric is the number of gate bypasses (§16.7). It is shown alongside.

### 5.6 KPI Baseline

1. The 4 weeks from the day the Phase 1 install finishes are the baseline period.
2. Measure only the KPIs that Phase 1 can measure. They are KPI-01 (request → PRD approval time, measured on Flywheel's own features instead), KPI-04, KPI-06, and KPI-07. The rest come in Phase 2 or later. KPI-08 moved to Phase 2 with token measurement (W1-18) (plan Appendix F.1 rule 13).
   KPI-07 is an approximation (D-28). Add `decided_at − viewed_at` (DS-04) of the approvals tied to one plan and the time spent on the decision screen (DS-18). Cap each screen visit at 30 minutes (time away from the desk). Exact values start with `leader_time` in Phase 2.
3. When the period ends, write the value, period, method, and sample count into `kpi_baseline`, and freeze it. Never overwrite it. If the method changes, add a new row.
4. With fewer than 10 samples, record "insufficient samples" and extend the period by 4 weeks.
5. The Leader sets target values after seeing the baseline. Changing the proposed values in plan §2.3 is recorded in the decision record (§23).

## 6. Data Model

| Table | Fields | Notes |
|---|---|---|
| `metric_sample` | `name`, `labels_json`, `value` (integer ×1000 instead of a decimal), `at` | Kept 90 days. `(name, labels_json, at)` unique |
| `metric_daily` | `name`, `labels_json`, `day` (YYYY-MM-DD, Asia/Seoul), `value`, `samples` | Never deleted |
| `kpi_baseline` | `kpi_id`, `value`, `window_start`, `window_end`, `method`, `samples`, `status` (ok·insufficient), `recorded_at` | Append only |
| `notify_channel` | `id` (immediate·digest·log), `secret_ref`, `quiet_start`, `quiet_end`, `rate_per_min` | Settings |

- Values are stored as integers (×1000), in line with the no-decimals rule of the JSON contracts (Appendix D preamble).

## 7. Interface Signatures

```ts
// packages/core/src/notify/discord.ts
export function renderMessage(ev: NotifyEvent): Result<DiscordMessage>;           // pure function
export function redact(text: string): { text: string; hits: RedactHit[] };       // pure function
export function send(msg: DiscordMessage, channel: ChannelId): Promise<SendOutcome>;

// packages/core/src/metrics/index.ts
export function collect(since: EventSeq): Result<MetricSample[]>;
export function rollupDaily(day: string): Result<void>;
export function autonomousCompletion(window: TaskWindow): Ratio;                  // pure function
export function evaluateAlerts(samples: MetricSample[], rules: AlertRule[]): NotifyEvent[]; // pure function
export function recordBaseline(kpi: KpiId, window: DateRange): Result<KpiBaseline>;
```

Commands: `fw metrics show <name> [--days N]`, `fw notify test <channel>`, `fw kpi baseline status|record`.

## 8. Error Handling

| Situation | Action |
|---|---|
| Webhook 401 or 404 | That channel becomes `dead`; one alert via another channel; `fw doctor` fails |
| 429 | Wait for `retry_after` |
| Redaction match | Send the redacted message; record an event |
| Metric job exception | Skip that cycle and record an event. 3 in a row trigger an immediate alert |
| Insufficient baseline samples | Record `insufficient`; extend the period |

## 9. Security Considerations

1. Discord messages are not a means of approval. Buttons and replies are never read (§9.5.1 rule 4).
2. Message content uses only core templates and values. Strings made by agents are not included (except the daily digest prose, which is redacted).
3. Only the Leader user can read webhook URLs. `fw-agent` cannot (DS-23 Extra-3).
4. The alert rule file (`config/alerts.yaml`) is under `config/**`, so it is on the self-modification boundary (DS-11 section 5.5).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| PL-15 | A loop stop event to a test webhook server / the server returns 503 for 5 minutes / rollup after a day | Arrives within 1 minute / arrives once after recovery (no duplicates) / a `metric_daily` row is created |
| Extra-1 | A decision request at 01:00, a SEV1 at 01:00 | The decision request is in the 07:00 bundle; SEV1 goes at once |
| Extra-2 | A GitHub-token-shaped string in a message value, `@everyone` | `[redacted]`, no mention |
| Extra-3 | 50 messages in 1 minute | 20 messages + 1 bundle |
| Extra-4 | 20 tasks (5 with intervention, 3 artifact tasks) | Autonomous completion = plan tasks without intervention ÷ 17 plan tasks |
| Extra-5 | 6 samples in the baseline period | `insufficient`; period extended by 4 weeks |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/core/src/notify/**` | Discord sender, redaction, message templates |
| `packages/core/src/metrics/**` | Metric collection, rollup, alert rules, autonomous completion, baseline |
| `packages/db/migrations/00xx_metrics.sql` | Tables in section 6 |
| `config/alerts.yaml` | First edition of the alert rules |
| `apps/cli/src/metrics/**`, `apps/cli/src/notify/**` | Commands |
| `packages/core/test/{notify,metrics}/**` | Section 10 |

**Allowed directories:** `packages/core/src/notify/`, `packages/core/src/metrics/`, `packages/db/migrations/`, `apps/cli/src/metrics/`, `apps/cli/src/notify/`, `packages/core/test/`.

Self-modification change list (`self_mod_paths`): `config/alerts.yaml`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Message templates and redaction | → verify: Extra-2; every template at most 200 characters |
| 2. Outbox sending, rate limits, retries | → verify: PL-15 (send part), Extra-3 |
| 3. Quiet hours | → verify: Extra-1 |
| 4. Metric collection and daily rollup | → verify: PL-15 (rollup part); values equal DB aggregates |
| 5. Autonomous completion, alert rules | → verify: Extra-4; one case per rule in the §16.1 table |
| 6. KPI baseline | → verify: Extra-5 |

## 13. Do Not

1. Never put approval buttons, tokens, code, or customer data in Discord messages.
2. Never put agent output into a message as is.
3. Never overwrite baseline values. Add a new row.
4. Never use the "amount" of promoted knowledge as a target metric (§2.3).

## 14. Consequences

- **Gains:** alerts and metrics come from the same events, so they never disagree. KPI targets are set from a baseline, not a guess.
- **Costs:** if Discord is blocked, immediate alerts are late. The digest channel and the Console make up for it.
- **Revisit when:** immediate alerts exceed 5 per day, or other people start working together.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | How much does holding decision requests in quiet hours delay plan progress? | Compare decision wait times over 4 weeks of records | After Phase 1 |
| OQ-02 | Should findings from the sample audit (§9.6.3) count as "Leader intervention" in autonomous completion? | First 4 weeks of sample audit results | After Phase 1 |

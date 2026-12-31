# DS-10 Control Plane

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §5.1, §5.2, §5.4.6, §5.5.5, §8.3–§8.8, §9.5.1–§9.5.4, §15.5, Appendix D preamble, D.1, D.2, E.4 |
| Related decisions | D-01, D-13 |
| Work | W1-1 (monorepo, type checks, CI), W1-2 (schema-generated types, DB migrations, single-writer lock), W1-2b (state transitions, events), W1-2c (outbox, recovery, leases), W1-2d (`agent.sock`, task tokens), W1-2e (`fw-core` entry point, `control.sock`, CLI), W1-2f (Gateway), PR 01–06 |
| Tests | O-01–07, NFR-02, NFR-07, Appendix E.6 DDL and concurrency checkers |
| Prerequisites | DS-05 (schemas, checkers) |
| Followed by | DS-11–19, DS-22 (all use this document's DB, sockets, and events) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

The control plane is a single process, `fw-core`, running as the Leader user. The source of truth for task state, events, the external work queue (outbox), leases, and approval requests is one SQLite file, `state.db`. `fw-core` is the only writer process (D-01).

1. Every state transition does three things in one transaction: a conditional `UPDATE`, an appended event, and an outbox row if needed (§8.3 rule 7).
2. The 31 allowed transitions are enforced by the `task_transition` table and triggers. Triggers prevent code mistakes; they are not an attacker boundary (§8.3 rule 8).
   The same triggers also check that the task state matches the kind of the last step record (`task_step`) (§8.3 rule 14, DS-11 section 5.3). The `task_step` table is created by DS-11's migration.
3. There are three external channels: `control.sock` (Leader CLI, Console), `agent.sock` (Hooks, Memory MCP, per task), and `proxy.sock` (fully isolated mode; not created in Phase 1).
4. The HITL Gateway is a module inside `fw-core`. It checks approval proposals, writes approval files, and counts fatigue limits.

## 2. Context

- One user and one writer process make SQLite enough. The cost is that work stops during PC failures (D-01).
- We reproduced 5 cases where `REPLACE` statements bypassed the ledger, approvals, or taint marks (§8.3 rule 9). So code checks ban `INSERT OR REPLACE` and `UPDATE OR REPLACE`.
- We confirmed that of 50 concurrent lease requests only 1 succeeds, and of 100 concurrent budget reservations only the cap of 10 succeeds (Appendix E.4). This design uses the same SQL shapes.

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| `fw-core` process, service registration, single-writer lock | Plan execution and task selection (DS-11) |
| `state.db` connection rules, migrations, table ownership | Details of each feature's tables (see table ownership below) |
| `task`, `task_transition`, `task_dependency`, `event`, `outbox`, `lease`, `fence_counter`, `approval`, `credential`, `idempotency` | Harness runs and patch import (DS-12) |
| Transition functions, idempotency keys, error codes | Executor and consumption ledger (DS-14) |
| Format and authentication of the three sockets | Backup and `freeze` behavior (DS-19) |
| Startup recovery order | |
| HITL Gateway: approval proposal checks, approval files, fatigue limits | |
| `fw task`, `fw run`, `fw status`, `fw events` commands | |

### 3.1 Table Ownership

| Table | Owner document |
|---|---|
| `task`, `task_transition`, `task_dependency`, `event`, `outbox`, `lease`, `fence_counter`, `approval`, `credential`, `idempotency` | DS-10 |
| `plan`, `decision_request`, plan fields of `task` | DS-11 |
| `run`, run fields of `task` (`tree_hash`, `patch_sha256`, `flags_json`) | DS-12 |
| `review` | DS-13 |
| `memory`, `memory_evidence`, `vault_version`, `transcript`, `transcript_fts`, `handoff`, `deletion_marker` | DS-15 |
| `budget_entry`, `usage_observation`, `token_usage`, `usage_alert` | DS-16 |
| `module`, `module_enablement`, `module_owns`, `module_dependency`, `config_audit`, `eval_run`, `eval_verdict` | DS-17 |
| `console_session`, `console_login_token` | DS-18 |
| `backup_run`, `restore_test` | DS-19 |
| `feedback` | DS-22 |

Migrations for all tables live in one place, `packages/db`. Owner documents set the content; DS-10 sets the order and rules for applying them.

## 4. Structure

```mermaid
flowchart TB
  subgraph MK["Leader user"]
    CLI[fw CLI] -->|control.sock| CORE
    CON[Console] -->|control.sock| CORE
    subgraph CORE["fw-core (single process)"]
      API[Socket server] --> SVC[Service layer<br/>transitions, Gateway, leases]
      SVC --> REPO[Repository layer<br/>SQL]
      OB[outbox worker] --> REPO
    end
    REPO --> DB[(state.db<br/>WAL)]
  end
  HK[Hooks, Memory MCP<br/>fw-agent] -->|agent.sock per task| API
  OB -->|executor.sock| EXE[Executor<br/>fw-publish]
  OB --> DC[Discord webhook]
```

### 4.1 Layers (Clean Architecture, §13.1)

| Layer | Package | Content |
|---|---|---|
| Domain | `packages/core/src/domain` | States, transition rules, risk grade rules, error codes. No external dependencies |
| Use cases | `packages/core/src/usecases` | `createTask`, `transition`, `acquireLease`, `proposeApproval`… |
| Adapters | `packages/core/src/adapters` | Socket server, SQLite repository, Discord, clock |
| Frameworks | `apps/cli`, `packages/db` | CLI, migrations |

## 5. Decisions and Alternatives

### 5.1 Process and Single Writer

- `fw-core` is a systemd user service (Linux, WSL2) or LaunchAgent (macOS), running as the Leader user.
- At start it opens `$FW_DATA/core.lock` as a separate SQLite file and holds `BEGIN EXCLUSIVE` until it ends. Node has no `flock`. If the lock is already held, it exits with code 4 (PR 03 "duplicate run refused"). The OS releases the lock when the process dies.
- The CLI never opens the DB directly. All writes go to `fw-core` through `control.sock`. Read-only queries also use the socket. So does the Console (§17.1 rule 1).

| Alternative | Why not |
|---|---|
| CLI writes the DB directly | Multiple writer processes break the single-writer premise |
| Postgres | Too much operating burden for one person on one PC (D-01). Revisit with two writer machines |

### 5.2 Connection Rules

Every connection sets and checks the following (Appendix D preamble, §8.3 rule 9).

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;      -- read back after setting to confirm it is 1
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = FULL;
```

- Every table is `STRICT`. SQLite 3.45 or later (Node built-in `node:sqlite`; 3.53.4 confirmed in Appendix E.1).
- Code checks (DS-05 extension): `INSERT OR REPLACE`, `UPDATE OR REPLACE`, `REPLACE INTO`, and a constraint's `ON CONFLICT REPLACE` are banned (`tools/checks/sql/check.ts`, W1-2b). `ON CONFLICT ... DO UPDATE` is allowed only on allowlisted tables. Nothing uses it yet. The first task that uses it builds the allowlist check (W1-2c).

### 5.3 State Transitions

```ts
transition(taskId, { from, to, version, actor, idempotencyKey, payload, outbox? })
```

1. Look up the idempotency key in the `idempotency` table. Same key and same content returns the first result. Same key and different content is `FW-E-CONFLICT` (§8.3 rule 11).
2. `BEGIN IMMEDIATE`.
3. `UPDATE task SET state=:to, version=version+1, … WHERE id=:id AND version=:version AND state=:from`. If 0 rows change, roll back with `FW-E-CONFLICT` (exit code 4).
4. Append an event (section 5.4).
5. Add an outbox row if there is external work.
6. Record the idempotency key and result, then `COMMIT`.

Triggers:

```sql
CREATE TRIGGER task_state_guard BEFORE UPDATE OF state ON task
WHEN NOT EXISTS (SELECT 1 FROM task_transition WHERE from_state = OLD.state AND to_state = NEW.state)
  AND NOT (OLD.state = 'blocked' AND NEW.state = OLD.resume_state)
BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;

CREATE TRIGGER task_risk_guard BEFORE UPDATE OF risk ON task
WHEN NEW.risk < OLD.risk BEGIN SELECT RAISE(ABORT, 'FW-E-RISK-LOWER'); END;

CREATE TRIGGER task_taint_guard BEFORE UPDATE OF tainted ON task
WHEN OLD.tainted = 1 AND NEW.tainted = 0 BEGIN SELECT RAISE(ABORT, 'FW-E-TAINT'); END;
```

- `risk` is the string `'R0'`–`'R3'`, so lexical comparison equals grade order.
- `blocked → resume_state` is allowed by a trigger condition instead of table rows (Appendix D.2 "blocked → the resume_state state, or cancelled").
- Taint propagation: an insert trigger on child tasks copies the parent's `tainted`. If a parent becomes tainted later, a recursive CTE updates all descendants (§5.5.4 rule 2).
- Inserts happen only as `draft` (Appendix D.2). An insert trigger checks it.

- **W1-2b implementation:** `packages/db/migrations/0001_init.sql` and `packages/core/src/usecases/tasks.ts`.
  - The idempotency key is checked inside `BEGIN IMMEDIATE`, so no other write comes between the check and the record. Only a success is recorded: recording a failure would make a retry with the same key after `FW-E-CONFLICT` conflict again. The request hash is the canonical form of the whole request except the key (the operation name is included). A stored response is replayed as the result, so an insert over the same key and any update are refused. Only deletion after 30 days is allowed.
  - `task_resume_guard`: the resume state cannot be ahead of the state the task stopped in. `running` allows only `ready`, `verifying` allows `ready` and `verifying`, `reviewing` three, the rest four. It cannot change while `blocked` (§8.3 rule 1).
  - Deleting a `task`, changing its `id`, `parent_id`, or `spec_json`, and any change to the transition table are refused. Tables with a text key are `WITHOUT ROWID`, so a hidden `rowid` cannot overwrite another row.
  - The `NOT NULL` columns of `task` have no default. `REPLACE` turns a NULL into the default after the triggers ran. Without a default it is refused. So `version`, `tainted`, `attempt`, `review_round`, and `budget_micro_usd` cannot be reset. The inserting code supplies every value.
  - A trigger's error string is the bare error code. `transition` and `createTask` return rule violations as a `Result` and throw other errors.
  - There is no `project` table yet, so `project_id` has no foreign key. W1-2c adds the outbox.
- **W1-2c:** the request has `outbox` (a list of kinds and payloads) and `retry`. Each `outbox` item adds one row after the event. The row's idempotency key is `<transition key>#<index>`. `retry` adds 1 to `attempt` and puts `retry: true` in the event payload. Both are part of the request hash.

### 5.4 Events and Hash Chain

```text
hash = SHA256(prev_hash || canonical_json(type, actor, task_id, payload, at))
```

- `canonical_json` is the canonical form of the object `{type, actor, task_id, payload, at}`. DS-04's `canonicalize` makes it. The first event's `prev_hash` is 64 `0`s. `payload_json` is stored in canonical form (W1-2b).
- The `event` table is append-only. `UPDATE` and `DELETE` triggers reject changes. `REPLACE` does not fire delete triggers, so an insert trigger refuses a row when any of `seq`, `idempotency_key`, or `hash` already exists.
- Every day at midnight (Asia/Seoul), the last hash is sent to both a Discord record channel and the backup target (DS-19). This detects forgery by the DB owner after the fact (§8.3 rule 13, R-20).
- Events hold no personal data, only artifact IDs (§10.11 rule 5).

### 5.5 outbox

| Field | Description |
|---|---|
| `kind` | `executor.merge`, `executor.deploy`, `notify.discord`, `github.pr.open`… |
| `status` | pending → sending → sent, or dead |
| `attempts`, `next_at` | Retries. Every failure uses 1, 2, 4, 8 minutes ±20% (the `FW-E-RATE` intervals of §8.6) |
| `idempotency_key` | Unique. Sent to the receiver too |

- The worker takes one row at a time with `UPDATE outbox SET status='sending' WHERE id=? AND status='pending'`. It runs at least once, and receivers' idempotency keys stop duplicates (§8.3 rule 12, O-03).
- After 5 failures the row is `dead`. `dead` rows go to the daily digest and, for execution-related kinds, an immediate alert.
- During `fw freeze`, the worker stops (§15.5).
- **W1-2c implementation:** `packages/db/migrations/0002_outbox_lease.sql` and `packages/core/src/outbox/worker.ts`.
  - Triggers allow only the status changes `pending → sending` and `sending → pending, sent, dead`. `sent` and `dead` are final. They refuse an insert over an existing key and an insert that is not `pending` or has attempts other than 0. They also refuse a change without a status change, and a delete. So the retry time, the receiver reference, and the content cannot change on their own. The attempt count goes up by 1 only on a failed send (`sending → pending, dead`). Recovery's `sending → pending` does not add one. `pending` and `sending` rows have fewer than 5 attempts, and `dead` rows have exactly 5.
  - The worker sends outside the write transaction. It holds no write lock while it sends. It gives the payload and the idempotency key to the sender for the kind. A kind with no sender counts as a failure.
  - The 5th failure appends an `outbox.dead` event (`{outbox_id, kind}`) in the same transaction. The Discord adapter task sends the alert.
  - `fw-core` runs the worker repeatedly (W1-2e). It empties the queue every second. It does not run the worker after a read-only start. W1-10 stops it during `fw freeze`.
  - A row of a kind with no sender counts as a failure and becomes `dead` after 5 tries. So a task that puts a new kind into the outbox adds that kind's sender with it. W1-21 makes both the rows and the sender of `notify.discord` (Leader decision in W1-2f).

### 5.6 Leases and Fencing

Acquire by deleting expired leases, incrementing the counter, and a plain insert (§8.7, W1-2c). The two-statement method of Appendix E.4 (`ON CONFLICT ... DO UPDATE`) is blocked by the trigger that refuses an insert over an existing key. Without that trigger, `REPLACE` can lower a token.

```sql
-- inside BEGIN IMMEDIATE, per resource in key order
DELETE FROM lease WHERE resource = :r AND expires_at <= :now;
-- a row remains → failure, roll back all
UPDATE fence_counter SET value = value + 1 WHERE resource = :r;
-- 0 rows changed → INSERT INTO fence_counter(resource, value) VALUES (:r, 1)
INSERT INTO lease(resource, task_id, fence, expires_at)
SELECT resource, :task, value, :now + 60000 FROM fence_counter WHERE resource = :r;
```

- Leases last 60 seconds and renew every 20 seconds. Multiple leases are taken in key order.
- Receivers of fencing tokens (Executor, per-task DBs, etc.) reject values smaller than the last one they saw (O-04).
- Release deletes the row. `fence_counter` is never deleted.
- Triggers: the counter starts at 1, only goes up by 1, and cannot be deleted. A lease insert over an existing key, or with a token other than the counter value, is refused. `resource`, `task_id`, and `fence` cannot change. Renewal changes only `expires_at`.
- Renewal works only when the resource, task, and token match and the lease has not expired. If any fails, all are rolled back with `FW-E-CONFLICT`. That task stops writing.
- Every error here is `FW-E-CONFLICT`. There is no new error code (W1-2c).

### 5.7 Startup Recovery (§8.8)

1. `PRAGMA quick_check`, verify the event chain. On failure, start read-only and alert at once.
2. Align vault links with the DB (calls a DS-15 function).
3. Return `running` tasks whose child process is gone to `ready` and increment attempts. Start-time comparison filters PID reuse. `verifying` and `reviewing` restart in the same state with a new run ID. Clean leftover cgroup scopes first.
4. Clean up expired approvals and leases.
5. Resume the outbox.
6. Ask the Executor for the remote state of `merging` tasks.

**W1-2c implementation** (`packages/core/src/usecases/recovery.ts`):

| Step | W1-2c | Handed to |
|---|---|---|
| 1 | On failure, return a read-only flag and the first broken event, and write nothing. A payload that is not JSON is a broken event too | `fw-core` (W1-2e) opens read-only and alerts |
| 2 | Not done | DS-15 |
| 3 | A `running` task with no `pid`, no recorded start tick, or a different start tick goes to `ready` and `attempt` goes up by 1. Tasks are handled and returned in task ID order (W1-2d). `verifying` and `reviewing` are only returned as a list | The code that runs tasks cleans cgroups and restarts |
| 4 | Delete leases whose expiry is now or earlier | Approvals: `fw-core` settles them with `syncApprovals` before it writes its ready line (W1-2f) |
| 5 | Return `sending` rows to `pending` | |
| 6 | Not done | Executor |

- Idempotency records older than 30 days are deleted in the same transaction as steps 4 and 5.
- `pid_started_at` is field 22 of `/proc/<pid>/stat` (ticks after boot). It is not converted to a time. Only Linux is checked. On other systems every `running` task counts as dead.

### 5.8 Sockets

| Socket | Location | Permissions | Authentication | Methods |
|---|---|---|---|---|
| `control.sock` | `$FW_DATA/run/control.sock` | Directory 0700, file 0600 (Leader) | File permissions only (OQ-01) | All CLI commands, Console queries |
| `agent.sock` | `$FW_RUN/tasks/<id>/agent.sock` | Leader:`fw-sock` 0660 | Task token (256 bits; only the hash is in the DB) | `hook.event`, `memory.search` (≤10), `memory.propose`, `checkpoint.put`, `artifact.put` (≤50 MiB), `approval.propose` |

- Messages are JSON with a 4-byte length prefix, at most 1 MiB (§5.4.6 rule 2).
- `agent.sock` limits: `hook.event` 200/s, other methods 10/s each, 20 proposals per task, 8 connections, 30 s idle (§5.4.6 rule 4).
- `agent.sock` responses never include other tasks, paths, or raw policy text (§5.4.6 rule 5).
- `artifact.put` does not receive content over the socket. It reads regular files in the output folder with `O_NOFOLLOW` and recomputes the hash (§5.4.6 rule 6).
- When a task ends, the socket file is removed and the task token revoked.
- **W1-2d implementation:** `packages/db/migrations/0003_task_token.sql`, `packages/core/src/adapters/socket/{protocol,agent-server}.ts`, `packages/core/src/usecases/tokens.ts`. By the Leader's decision, W1-2d was split in three. The `fw-core` entry point, `control.sock`, and the `fw` CLI are W1-2e. The Gateway (section 5.9) is W1-2f.
  - A task token is 32 random bytes (base64url). The `task_token` table keeps only its SHA-256. A task gets a new token for each run, and issuing a new token revokes the earlier one. The token text is returned once, at issue. Triggers refuse three inserts: an existing hash, a row that is already revoked, and a second live token for a task. They also refuse a change of the hash, task, or issue time, any change to a revoked row, and a delete. Issuing appends an `agent.token_issued` event.
  - A request is `{id, method, params, idempotency_key?, task_token?}`. An undefined field, a body that is not UTF-8 JSON, or a missing required field is `FW-E-INPUT`, and the connection stays open. Invalid UTF-8 bytes are refused, not replaced with a replacement character. The `retryable` and `next` of a response are fixed for each error code.
  - Check order: token → method list → rate → proposal count → handler. A token that is not the live token of this socket's task is `FW-E-AUTH`. A method outside the list is `FW-E-INPUT`. The rate is a fixed 1-second window per method; over it is `FW-E-RATE`. The proposal count is the sum of `memory.propose` and `approval.propose`. A method with no handler is `FW-E-UNSUPPORTED`. The owner tasks build each method's work and its input limits (`memory.search` ≤10, `artifact.put` ≤50 MiB). The owners are W1-4 (`hook.event`), W1-5 (`memory.*`), DS-11 and DS-12 (`checkpoint.put`, `artifact.put`), and W1-2f (`approval.propose`).
  - If a handler throws, only that connection is closed.
  - The socket file is made with `umask(0o177)`, so it is 0600 from the moment it exists. With a group given, it becomes 0660 with that group (`fw-sock`). If the group cannot be set, the server closes and the start is refused. A socket file left at the path is removed only when a test connection is refused (`ECONNREFUSED`). Any other error (such as `EACCES`), or no answer within 1 second, is taken as a live server and refuses the start. A file that is not a socket also refuses the start. The task folder and the mount belong to the run code (W1-3).
  - The rate windows and the proposal count live only in the server, so they start again from zero when `fw-core` restarts. The owner tasks of the proposal methods decide whether to keep the count in the DB.
- **W1-2e implementation:** `packages/core/src/adapters/socket/{listen,control-server}.ts`, `apps/core/src/main.ts`, `apps/cli/src/main.ts`. Removing a stale socket and creating the file at 0600 are in `listen.ts`, which both sockets use.
  - `fw-core` uses `$FW_DATA` (an environment variable with an absolute path). Order: `core.lock` → migrate `state.db` → start-up recovery → `run/` at 0700 → `control.sock` → outbox worker. If `run/` exists, it is changed to 0700. If it is not a directory (a symbolic link included), start-up is refused. When ready, it writes one JSON line (`ready`, `readonly`, `recovery`) to standard output. On `SIGTERM` or `SIGINT` it closes the socket, waits for outbox work in progress and exits with code 0. Exit codes: 2 for a bad `FW_DATA`, 4 when already running, 70 for other start-up errors.
  - The `control.sock` methods are `task.create` (`spec`), `task.ready` (`id`), `task.list` and `task.events` (`id`). Check order: method list → read-only → idempotency key → handling. Write methods need an `idempotency_key`. After a read-only start, write methods get `FW-E-READONLY`. An unknown task gets `FW-E-NOTFOUND`, and `task.ready` on a task that is not `draft` gets `FW-E-TRANSITION`. There is no token, rate limit or group permission.

### 5.9 HITL Gateway

1. On `approval.propose`, check the schema (DS-05 `approval-payload`), the allowlist, and the risk grade (§9.5.1 rule 2).
2. The Gateway computes artifact hashes and commits itself. It never uses hashes sent by agents.
3. Count fatigue limits: 10 a day, 2 per task per day. A batch of the same L2 kind and a work plan each count as one (§9.5.4). Over the limit, refuse with `FW-E-FATIGUE`. There is no queue. The caller asks again the next day.
4. Canonicalize the payload, compute `payload_hash`, create a 128-bit nonce, and insert an `approval` row (`pending`).
5. Write `$FW_RUN/approvals/<id>/payload.json` (DS-04 section 4.1). The Gateway builds the screen data (target, diff summary, cost, how to revert). The agent's explanation is a separate field.
6. Record the `approval.requested` event. The alert rules of W1-21 see this event and send the alert (DS-24).
7. The approval page writes `assertion.json` or `denial.json`. The 1-second loop of `fw-core` reads it and sets the display status of `approval` to `approved` or `denied`. For `approved`, it sends `approval.consume` (approval ID) to `executor.sock` at once. The Executor decides the effect and consumes it (DS-14 section 5.8). Signatures written while the core was off are consumed by the Executor's startup check (X-10). When the consumption result arrives, the core makes the task and plan transitions (the matching action for L2; `draft → approved` for `plan.approve`).
8. After expiry, set `expired` and send the task to `blocked(resume_state=awaiting_approval)` (§9.5.2 rule 4).

**W1-2f implementation** (`packages/db/migrations/0004_approval.sql`, `packages/core/src/usecases/gateway.ts`, `domain/approval.ts`, `adapters/approval-files.ts`, `adapters/sqlite/approvals.ts`):

- **Scope:** requests, file exchange, and display status only. W1-8 builds sending `approval.consume`, the transitions after consumption, and the `credential` table. `approved` does not move the task.
- **Proposals:** `approval.propose` from agents is still `FW-E-UNSUPPORTED`. A hash can be computed only once artifact storage (DS-12) exists. For now, callers inside the core give `proposeApproval` the artifact's bytes.
- **Actions:** a table holds the expiry, batching, and required fields of each of the 20 actions in §9.5.3. A `memory.promote` batch has at most 5 items. `service.advance` takes no batch until its stage field is defined. Each action's caller puts the "extra checks" of §9.5.3 in `params`.
- **Fatigue limits:** a day starts at 00:00 (Asia/Seoul). Every row made that day counts, whatever its result. One batched payload counts as one. If a pending approval has the same content, its ID is returned and nothing is counted.
- **Files:** `proposeApproval` only makes the row. `syncApprovals` writes `payload.json`. If the file is missing, it writes the same file again from `payload_json`. A request whose file would be over 64 KiB is refused with `FW-E-INPUT`. If the content differs, it records `approval.tamper_suspected` and does not process that approval further. Expiry still applies.
- **Reading decisions:** it follows no symbolic link and reads at most 64 KiB. It checks the approval ID, the hash, and the decision time. A file that does not match changes no status and is recorded in one event. If a denial file and a signature file are both there, it is a denial. The signature is not verified here.
- **Task transitions:** the task moves only if it is in `awaiting_approval` and its version equals `task_version`. A denial leads to `cancelled`, an expiry to `blocked`. So the caller first moves the task to `awaiting_approval` and then asks.
- **Folder:** for now it is `$FW_DATA/run/approvals`, open to the Leader only. W1-8 moves it to `$FW_RUN` and gives it the `fw-approval` group.
- **Note for W1-8:** an approval that the Executor consumed while `fw-core` was off can look expired at the next start. W1-8 must check the consumption ledger before it expires approvals.

## 6. Data Model

Follows Appendix D.2. This document adds:

| Table | Fields | Description |
|---|---|---|
| `task_transition` | `from_state`, `to_state` primary key | 27 rows: the 31 allowed transitions minus the `blocked` resumes |
| `idempotency` | `key` (primary key), `request_sha256`, `response_json`, `created_at` | Deleted after 30 days |
| `task` | Adds `run_id`, `pid`, `pid_started_at` | PID reuse detection during recovery |
| `task` | `spec_json` | Canonical form of the whole task spec. Immutable. Replaces the `goal` and `acceptance_json` columns |
| `task_token` | `token_sha256` (primary key), `task_id`, `issued_at`, `revoked_at` | Hashes of task tokens. A task has one live token (W1-2d) |
| `approval` | Adds `task_version`, `payload_json`, `view_json` | The task's version at the request, and the originals of the payload and screen data. Immutable (W1-2f) |
| `schema_migrations` | `version`, `applied_at`, `sha256` | Migration records |

Migration rules:

- Numbered SQL files (`packages/db/migrations/0001_init.sql` …). A backup is made before applying (DS-19).
- If the hash of an applied file changes or the file is missing, startup is refused. A gap or a duplicate number is also refused.
- Each file is applied in one transaction. Transaction commands inside a file (`BEGIN`, `COMMIT`) are refused.
- No rollback SQL. Changes go expand → migrate → contract, and failures restore from backup (same principle as `safe-db-migration` in §6.7.4).

## 7. Interface Signatures

```ts
// packages/core/src/usecases/tasks.ts
export function createTask(spec: TaskSpec, actor: Actor, key: string): Result<TaskId>;
export function transition(id: TaskId, req: TransitionRequest): Result<TaskView>;
export function cancelTask(id: TaskId, actor: Actor, key: string): Result<TaskView>; // checks remote first when merging

// packages/core/src/usecases/leases.ts
export function acquireLeases(db, task: TaskId, resources: string[], now?): Result<Lease[]>;   // in key order, all or none
export function renewLeases(db, task: TaskId, leases: Lease[], now?): Result<Lease[]>;
export function releaseLeases(db, task: TaskId): Result<void>;

// packages/core/src/outbox/worker.ts, packages/core/src/usecases/recovery.ts (W1-2c)
export function drainOutbox(db, senders: Record<string, Sender>, now?): Promise<number>;
export function recover(db, now?, started?): Result<Recovery>;

// packages/core/src/usecases/gateway.ts
export function proposeApproval(db, task: TaskId, proposal: ApprovalProposal, now?): Result<{ id: ApprovalId }>;
export function syncApprovals(db, root: string, o?: { now?; gid? }): string[];   // error text per approval

// packages/core/src/usecases/tokens.ts, packages/core/src/adapters/socket/agent-server.ts (W1-2d)
export function issueToken(db, task: TaskId, now?): Result<string>;   // the only time the token text is returned
export function revokeToken(db, task: TaskId, now?): Result<void>;
export function tokenTask(db, token: string): TaskId | undefined;
export function startAgentSocket(o: { db; task: TaskId; path: string; handlers?; gid?; now?; idleMs? }): Promise<{ path: string; close(): Promise<void> }>;

// packages/core/src/adapters/socket/control-server.ts (W1-2e)
export function startControlSocket(o: { db; path: string; readonly?: boolean }): Promise<{ path: string; close(): Promise<void> }>;

// packages/core/src/adapters/socket/protocol.ts
export interface Request { id: string; method: string; params: object; idempotency_key?: string; task_token?: string }
export type Response = { id: string; ok: true; value: unknown } | { id: string; ok: false; code: FwErrorCode; retryable: boolean; message: string; next: string };
```

Error codes follow §8.6 and add: `FW-E-TRANSITION`, `FW-E-RISK-LOWER`, `FW-E-TAINT`, `FW-E-FATIGUE` (fatigue limit), `FW-E-FROZEN` (refused during `freeze`, DS-14 and DS-19), `FW-E-READONLY` (read-only after failed recovery).
W1-2d added two more codes: `FW-E-AUTH` (task token mismatch) and `FW-E-UNSUPPORTED` (a method with no handler yet).
W1-2e added `FW-E-NOTFOUND` (an unknown ID) and `FW-E-READONLY` to the code.
W1-2f added `FW-E-FATIGUE` to the code.

Commands (§8.6): `fw task create|ready|resume|cancel|stop`, `fw run`, `fw status`, `fw events`, `fw freeze`. Plan, decision, and module commands are set in DS-11 and DS-17.

- **W1-2e:** made `fw task create --file`, `fw task ready`, `fw status`, `fw events` and `--json`. By the Leader's decision, W1-3 makes `fw run` and `fw task resume|cancel|stop`. The remote check of `merging` for `cancel` is W1-11. `fw freeze` is W1-10.
- The CLI sends requests only to `$FW_DATA/run/control.sock`. It makes a new idempotency key for each write request. It does not retry `FW-E-CONFLICT` and reports it with the exit code. If no response comes in 30 seconds, or the response is over 1 MiB, it stops without waiting. 30 seconds is longer than the longest database lock wait of `fw-core` (5 seconds, 4 times). Run it with `node apps/cli/src/main.ts`; `fw install` (W1-20) registers the `fw` command.
- CLI exit codes follow plan §10.12 rule 1.

| Exit code | Cause |
|---:|---|
| 0 | Success |
| 2 | `FW-E-INPUT`, `FW-E-UNSUPPORTED`, bad arguments, a file that cannot be read, no `FW_DATA` |
| 3 | `FW-E-RISK-LOWER`, `FW-E-TAINT`, `FW-E-AUTH`, `FW-E-READONLY` |
| 4 | `FW-E-CONFLICT`, `FW-E-TRANSITION` |
| 5 | `FW-E-NOTFOUND` |
| 6 | Cannot connect to `fw-core`, no response in 30 seconds, `FW-E-RATE` |
| 70 | A response over 1 MiB, a response that is not JSON, anything else |

## 8. Error Handling

| Situation | Behavior |
|---|---|
| `SQLITE_BUSY` | Retry 3 times after `busy_timeout`; then `FW-E-CONFLICT` |
| Trigger rejection | Roll back with the matching error code. Treated as a code bug and recorded as an event. `agent.sock` records a `core.trigger_refused` event (`method`, `code`) (W1-2d). `control.sock` records the same event with an empty `task_id` (W1-2e) |
| `quick_check` failure | Start read-only, alert at once, DB corruption runbook (§16.3) |
| Socket message over 1 MiB | Close the connection |
| Task token mismatch | `FW-E-AUTH`, event `agent.auth_failed` (`reason` only). After 3 since the task's last token was issued, the task goes to `blocked` (`resume_state=ready`), the token is revoked at once, and the socket closes after the answer. Requests that arrive after that are not handled, and their connection is cut. A task whose state cannot go to `blocked` keeps its state |
| outbox fails 5 times | `dead`, alert |

## 9. Security Considerations

1. `state.db` belongs to the Leader user, so programs under the same user can change it. That is why approval effect and merge decisions are made by the Executor with signatures and its own ledger (§9.5.2 rule 1).
2. Triggers stop mistakes, not attacks (§8.3 rule 8). Detection after the fact relies on the daily hash sent outside.
3. `agent.sock` has no methods for state transitions, approval decisions, or risk changes. Agents only propose.
4. A task token grants only that task's rights and is revoked when the task ends.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| O-01 | Try all 110 state pairs | Only the 31 allowed succeed; the rest give `FW-E-TRANSITION` |
| O-02 | SIGKILL the process right before and after each transition | After restart, state and events agree |
| O-03 | Two workers process the same outbox row | One PR (receiver's idempotency key). W1-2c checks it with a fake receiver in the test |
| O-04 | Acquire a new lease after expiry, then write with the old fencing token | Rejected. W1-2c checks the refused renewal of the old token and a fake receiver |
| O-05 | (API mode) 100 concurrent reservations, cap 10 | Tested in DS-16. In subscription mode, PL-01 and 02 |
| O-06 | Base branch changes | Earlier CI and reviews void; back to `verifying` (with DS-11 and DS-13) |
| O-07 | Try changing events, approvals, budget, or taint with `REPLACE` statements | Code check fails. Even if run directly, triggers reject |
| NFR-02 | 100 forced kills | 0 completed transitions lost |
| NFR-07 | A command twice with the same idempotency key; same key with different content | First result returned; `FW-E-CONFLICT` |
| Extra-1 | Run `fw-core` twice | The second exits with code 4 |
| Extra-2 | Risk grade R2 → R1; taint 1 → 0 | Triggers reject |
| Extra-3 | The 11th approval proposal of the day | Refused with `FW-E-FATIGUE`. It can be asked again after 00:00 (Asia/Seoul) |
| Extra-4 | Connect to `agent.sock` with another task's token | Rejected |

## 11. Change Scope

| Path | Role |
|---|---|
| `pnpm-workspace.yaml`, root `package.json`, `tsconfig.json` | Monorepo and type checks (W1-1) |
| `packages/db/migrations/*.sql`, `packages/db/src/{migrate,connect,lock}.ts` | Migrations, connection rules, single-writer lock |
| `packages/core/src/domain/**` | States, transitions, error codes |
| `packages/core/src/usecases/{tasks,leases,gateway,recovery,events}.ts` | Use cases |
| `packages/core/src/adapters/{sqlite,socket,discord,clock}/**` | Adapters |
| `packages/core/src/outbox/worker.ts` | outbox worker |
| `apps/cli/src/**` | `fw` CLI |
| `apps/core/src/main.ts` | `fw-core` entry point |
| `tools/install/fw-core.service`, `com.flywheel.core.plist` | Service definitions. By the Leader's decision, W1-20 makes them |
| `tools/checks/sql/check.ts` | Code check (DS-05 extension) |
| `packages/core/test/**`, `tools/verify/ddl/**`, `tools/verify/concurrency/**` | Section 10 |

**Allowed directories:** root config files, `packages/db/`, `packages/core/`, `apps/cli/`, `apps/core/`, `tools/install/`, `tools/checks/sql/`, `tools/verify/ddl/`, `tools/verify/concurrency/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Monorepo, CI (PR 01, W1-1), schema-generated types (PR 02, W1-2) | → verify: install, test, type check pass in a fresh clone |
| 2. Migrations, connection rules, single-writer lock (PR 03, W1-2) | → verify: a second process is refused the lock, `foreign_keys` check test. The exit code of Extra-1 is checked when the `fw-core` entry point is built |
| 3. Transitions, triggers, event chain (PR 04, W1-2b) | → verify: O-01, O-02, O-07 (events, taint), NFR-02, NFR-07, Extra-2 |
| 4. outbox, recovery (PR 05, W1-2c) | → verify: O-03 (`packages/core/test/outbox.test.ts`, `recovery.test.ts`) |
| 5. Leases (PR 06, W1-2c) | → verify: O-04; 1 of 50 concurrent leases succeeds as in Appendix E.4 (`packages/core/test/leases.test.ts`) |
| 6. Sockets and task tokens (W1-2d) | → verify: Extra-4, message size and rate limits (`packages/core/test/agent-socket.test.ts`, `tokens.test.ts`) |
| 7. `fw-core` entry point, `control.sock`, CLI (W1-2e) | → verify: Extra-1; create and read a task with the CLI (`apps/core/test/main.test.ts`, `apps/cli/test/cli.test.ts`, `packages/core/test/control-socket.test.ts`) |
| 8. Gateway (W1-2f) | → verify: Extra-3; approval files match the DS-04 format (`packages/core/test/gateway.test.ts`, `apps/core/test/main.test.ts`) |

## 13. Do Not

1. Do not write `state.db` outside `fw-core`. Test tools also use the socket (except the DDL checker).
2. Do not use `REPLACE`-family statements.
3. Do not trust hashes, risk grades, or taint values sent by agents.
4. Do not edit or delete events.
5. Do not use the approval status (`approved`) as the basis for execution. The basis is the Executor's signature verification.

## 14. Consequences

- **Gains:** State and events change consistently in one place. Even with forced kills and retries, side effects happen once.
- **Costs:** One PC and one process mean work stops during PC failures. Every feature goes through `fw-core`, which creates coupling.
- **Revisit when:** There are two writer machines, or restore time exceeds the target (2 hours) (D-01).

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Can Node use the peer UID check on Unix sockets (`LOCAL_PEERCRED`) on macOS? | Measure. If not, use file permissions only. **W1-2d measurement:** Node's `net.Socket` has no API that reads the peer UID. The same holds for `SO_PEERCRED` on Linux. By the Leader's decision, only file permissions are used. **Closed (W1-2e):** the section 5.8 table now says file permissions only | W1-2e |
| OQ-02 | Is trigger, `STRICT`, and FTS5 support in Node's built-in `node:sqlite` enough in the pinned Node version? | Re-run the Appendix E.4 DDL tests. **Result (W1-2):** enough. With SQLite 3.53.4 in Node 26.10.0, `STRICT`, triggers, WAL, and FTS5 worked, and only 31 of the 110 state pairs were allowed. `INSERT OR REPLACE` bypassed the triggers that refuse `UPDATE` and `DELETE`. A `BEFORE INSERT` trigger that refuses an existing key stopped it. W1-2b adds that trigger | W1-2 |

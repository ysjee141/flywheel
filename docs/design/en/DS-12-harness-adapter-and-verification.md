# DS-12 Harness Adapter and Isolated Verification

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §8.3 rules 14 and 15, §5.4.4 (liveness check), §5.5.1, §5.5.3, §5.7, §8.8, §8.11.4, §9.6.1, §17.3, Appendix E.3, E.4 |
| Related decisions | D-02, D-06, D-13 |
| Work | W1-3, PR 09 (Claude adapter), PR 14 (patch import, clean verification) |
| Tests | S-03, S-05, S-08, V-01–04, P-09 (stream side), NFR-08 (liveness check latency) |
| Prerequisites | DS-01 (launcher, users, sandbox), DS-10 (tasks, events, leases) |
| Followed by | DS-13 (review input), DS-14 (opening PRs and merging), DS-16 (usage events), DS-18 (progress screen) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

One role step (`make`) finishes in runs 1–3 below, and one check step (`check`) in run 4. A task repeats these as many times as its Workflow has steps (section 5.9). All run as `fw-agent`, and `fw-core` reads only their result files.

| Order | Run | Network | Result |
|---|---|---|---|
| 1 | **Session**: Claude Code works in the task clone | Allowlist (DS-01) | Commits in the task clone |
| 2 | **Export**: move only the task clone's objects to a new repository and make a patch | None | `out/patch.diff`, `out/patch.json` |
| 3 | **Fetch dependencies**: after applying the patch, download packages from the lock file, no install scripts | Registry only | `out/store/` |
| 4 | **Verification**: run tests on a copy of the patched tree | None | `out/evidence/verify.json` |

`fw-core` applies the patch from run 2 to its own clean worktree and commits it. Run 4 verifies that commit's tree. Nothing an agent left in the task clone reaches the Leader side except the patch (§5.5.3).

## 2. Context

- The task clone is a space the agent can change at will. `core.fsmonitor` in `.git/config` ran a host command (Appendix E.4). So the Leader user never runs `git` in the task clone (D-13).
- Hooks are not a boundary. If Hooks go off or are bypassed, the core must find it in the stream and end the session (§5.4.4 liveness check).
- `stream-json` output has no stability guarantee. Unknown fields and events are ignored (§5.7 rule 8).
- The Leader user cannot signal `fw-agent` processes. So stops and kills also go through the fixed launcher (DS-01).

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Harness adapter interface, Claude adapter | Codex and Gemini review runs (DS-13) |
| `stream-json` parsing, standard events, forwarding usage events | Usage judgment (DS-16) |
| Liveness check (tool ID matching), cancel, wall-time cap | Hook-side event sending (DS-03) |
| Export, patch checks, apply, commit | Opening PRs, merging (DS-14) |
| Dependency fetch, verification runs, evidence | Review and verdicts (DS-13) |
| New launcher modes (`--stop`, `--export`, `--fetch`, `--verify`, `--review`) | The launcher's basic run mode (DS-01) |

## 4. Structure

```mermaid
sequenceDiagram
  participant C as fw-core (Leader)
  participant L as fw-agent-launch (fw-agent)
  participant S as Claude session
  C->>L: sudo -u fw-agent launch <id>
  L->>S: claude -p (stream-json)
  S-->>C: stdout stream (tool IDs, usage)
  Note over C: For each tool ID, a Hook event must arrive within 2 seconds
  S-->>L: exit
  C->>L: --export <id>
  L-->>C: out/patch.diff, patch.json
  C->>C: Check patch, apply to clean worktree, commit fw/<id>
  C->>L: --fetch <id> (lock file of the applied tree)
  C->>L: --verify <id> (copy of the applied tree)
  L-->>C: out/evidence/verify.json
  C->>C: Transition verifying → reviewing
```

## 5. Decisions and Alternatives

### 5.1 Adapter Interface (§5.7)

```ts
export interface HarnessAdapter {
  id: "claude" | "codex" | "gemini";
  probe(): Promise<Result<{ version: string; features: string[] }>>;
  start(spec: SessionSpec, signal: AbortSignal): AsyncIterable<StdEvent>;
}

export type StdEvent =
  | { type: "run_started"; runId: string; model: string; features: string[] }
  | { type: "message"; role: "assistant"; textChars: number }
  | { type: "tool_started"; toolUseId: string; name: string; at: number }
  | { type: "tool_finished"; toolUseId: string; ok: boolean; at: number }
  | { type: "usage"; input: number; output: number; cacheRead: number; cacheWrite: number; costMicroUsd?: number }
  | { type: "rate_limit"; window: "five_hour" | "seven_day"; usedPercent: number; resetsAt: number }
  | { type: "phase"; name: string }
  | { type: "run_finished"; ok: boolean; turns: number; reason: string };
```

- If the `probe()` version is outside the allowlist (§16.4), R2+ tasks are refused. Harnesses without Hooks run only R0 and R1 (§5.7 rule 2).
- Standard events have the same format as the progress screen (§17.3). Message bodies are not in events, only their length. Bodies go only to the transcript layer (DS-15).

### 5.2 Claude Adapter

1. Write `launch.json` (DS-01 section 7.3) and start `sudo -n -u fw-agent fw-agent-launch <id>`. Standard output is `stream-json`.
2. Read JSON line by line and split by `type`.

| Source | Standard event |
|---|---|
| `system` (`subtype: init`) | `run_started`. Reads the tool list, model, and features |
| `tool_use` blocks of `assistant` messages | `tool_started` (`id`, `name`) |
| `tool_result` blocks of `user` messages | `tool_finished` (`tool_use_id`, `is_error`) |
| `usage` of `assistant` messages | `usage` |
| `rate_limit_event` | `rate_limit`. One per window in `rate_limit_info.unifiedWindows` (`five_hour`, `seven_day`). `usedPercent` is `utilization` × 100 (HC-22) |
| `result` | `run_finished` (`num_turns`, `is_error`, `subtype`) |
| Others | Ignored; only counted |

3. Subagent tool calls appear in the same stream and Hooks (HC-20) and are matched the same way.
4. The launcher enforces `--max-turns` and the 60-minute wall time. If the process ends without a `result`, the adapter creates `run_finished(ok:false, reason:"no_result")`.

### 5.3 Liveness Check (§5.4.4)

- On `tool_started`, put its `toolUseId` on a waiting list.
- When `hook.event` (`pre-tool`, same `tool_use_id`) arrives through `agent.sock`, remove it from the list.
- If no match arrives within 2 seconds: stop the session (section 5.4), quarantine artifacts (`quarantine/<id>/`), increment `fw_hook_fail_open_total`, and set the task to `blocked(hook_liveness)`. Twice in one hour means `fw freeze` (§16.1).
- Ordering caveat: Hooks run before the tool runs, and `tool_use` in the stream is part of the model response. The stream can arrive later than the Hook, so a `hook.event` that arrives first stays on an "early Hook" list for 2 seconds.
- This is detection after the fact. The sandbox limits damage from commands that already ran.

### 5.4 New Launcher Modes (extends DS-01 section 7.2)

| Mode | Action | Where it runs |
|---|---|---|
| `fw-agent-launch <id>` | Session run (DS-01) | Resource caps |
| `fw-agent-launch --stop <id> [--grace 10]` | SIGTERM to the process group in `$TASK_DIR/pgid`, SIGKILL after the grace period (§5.7 rule 6). On Linux and WSL2, stops the `systemd-run` scope | - |
| `fw-agent-launch --export <id>` | Section 5.5 | packages/sandbox, no network |
| `fw-agent-launch --fetch <id>` | Section 5.7 | Registry only |
| `fw-agent-launch --verify <id>` | Section 5.8 | packages/sandbox, no network |
| `fw-agent-launch --review <id>` | Runs a review session or wrapper by `review_vendor` (claude·codex·gemini) in `launch.json` (DS-13 sections 5.2, 5.3). The working folder is `$TASK_RUN/review-input/<round>/`; the only write path is `$TASK_DIR/out/review/` | Resource caps. Codex and Gemini use bwrap or Seatbelt wrappers |

- The sudo rule does not change. The launcher takes a mode as its first argument and only a task ID as its second. Other arguments are refused.
- Each mode first checks that the session process group has fully exited (no living process in `pgid`). If any remain, exit code 6 (§5.5.3 step 1).

### 5.5 Export

Only objects are moved to a new repository, so none of the task clone's settings or Hooks are read.

1. Open a sandbox (no network, task clone read-only, `out/` writable).
2. Create an empty bare repository. Copy the task clone's `.git/objects` and read only the commit SHA that `HEAD` points to. Do not copy the task clone's `.git/config`, `hooks/`, or `info/attributes`.
3. In the new repository: `GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -c core.hooksPath=/dev/null -c core.fsmonitor=false diff --binary --no-ext-diff --no-textconv --full-index <base_sha> <head_sha>`.
4. Write `out/patch.diff` and `out/patch.json` (file list, sizes, modes, symbolic link and submodule flags, base and head SHA).

| Alternative | Why not |
|---|---|
| `git fetch` the task clone from the Leader side | The Leader user would have to read the task clone, and remote settings could mix in |
| The agent makes and submits the patch | The commit and patch can differ. Only a diff made from objects is trusted |

### 5.6 Patch Checks and Apply

| Check | Result |
|---|---|
| Over 10 MiB or over 500 files | Refused; task `blocked` |
| Symbolic links, submodules, exec bits, `.gitattributes` changes | Raise the risk grade to R2 (§5.5.3 step 3) |
| Files outside the change scope (`change_scope`) | Passed to DS-11's decision request judgment |
| Deleted test files, fewer assertions in test files, added `skip` or `only` | Flag `tests_weakened`. Review must address it, and R2 needs a separate check (S-05, §9.6.1) |
| `..`, absolute paths, protected paths differing only in case | Refused (DS-03 `normalizePath`) |

Apply:

1. In the core-only repository `$FW_DATA/repos/<repo>.git`: `git worktree add --detach $FW_DATA/worktrees/<id> <base_sha>`. Worktrees are used only for control-plane patch application (D-13). The core-only repository is a bare repository with no Hooks, kept apart from the checkout the Leader uses in the IDE. It only `fetch`es from the remote, so the Leader's working branches and settings never mix in. It is created at install (DS-23). From the second role step on, use the head commit of `fw/<id>` instead of `<base_sha>` (section 5.9).
2. `git -c core.hooksPath=/dev/null -c core.fsmonitor=false apply --index --whitespace=nowarn out/patch.diff`. An apply failure is reported as `FW-E-STALE-BASE` and retried once after updating the base (§8.6).
3. Commit: author `fw-agent <task:<id>>`, first message line is the task title, body has the task ID and patch hash. Branch `fw/<id>`.
4. Record the commit's tree hash on the task. Later verification and review are bound to this tree hash.

### 5.7 Dependency Fetch

- Copy the applied tree's lock file (`pnpm-lock.yaml` etc.) to `$TASK_DIR/fetch/`. The repository's `.npmrc` is not used; only the trusted template (`$FW_LIB/templates/npmrc`).
- First check that every download URL in the lock file is an allowed registry host. Other hosts (git URLs, arbitrary URLs) make it a decision request.
- As `fw-agent`, run `pnpm fetch --frozen-lockfile --ignore-scripts` into `out/store/`. The subscription token is not given to this run.
- The lock file is written by the agent, so it can send information through package names. But whatever the agent can see it can already send to allowed domains, so this is not a new leak path. Full blocking (a GET cache allowing only the base commit's lock file) is PR 08 of the fully isolated mode (SB-12).
- New dependencies must pass DS-11's dependency checks (official registry, released 7 days, license, vulnerabilities) before this step.

### 5.8 Verification

1. `fw-core` writes the tree of commit `fw/<id>` with `git archive` to `$FW_RUN/tasks/<id>/verify-src.tar` (Leader:`fw-sock` 0640).
2. The launcher opens a sandbox (no network, no home, `out/store/` read-only, task tmpfs). Only `PATH`, `LANG`, `TZ`, and `CI=1` are passed as environment variables.
3. Unpack the copy, run `pnpm install --offline --frozen-lockfile --ignore-scripts`, then the task's verification commands and the CI gate commands for the risk grade (§9.6.1).
4. The first command is a self-check: home canary, environment canary, external connection, and `/mnt` access must all fail. If any succeeds, verification fails (V-02, V-03).
5. Result `out/evidence/verify.json`: commands, exit codes, times, output hashes, tree hash, backend. A summary trimmed to failing items plus a few surrounding lines (`verify-summary.txt`) is made too. Only the summary goes to models (§8.11.4 rule 1).
6. `fw-core` checks that the tree hash in `verify.json` equals the tree hash it recorded. If not, it is void.

| Alternative | Why not |
|---|---|
| Run verification as the Leader user | Test code is untrusted code written by the agent |
| Verify directly in the task clone | Uncommitted files, settings, and caches mix in |
| Trust only CI | CI is checked separately at the merge gate (DS-14). Local verification filters failures before review and cuts review cost (§8.3 rule 4) |

### 5.9 Steps and Runs (§8.3 rules 14 and 15)

| Step kind | Runs | Result |
|---|---|---|
| `make` | Session → export → dependency fetch | One commit on `fw/<id>` |
| `check` | Verification | `verify.json` |
| `review` | Review launcher mode (DS-13) | Verdict |
| `gate` | None (handled by the core and the Executor) | Approval consumption, merge |

1. Each role step opens a new session. The previous step's conversation is not passed on (§9.4 rule 4). Only the handoff bundle (DS-15) and the context pack (DS-11) are passed.
2. Each role step makes a new task clone. The first step clones from `base_sha`; later steps clone from the `fw/<id>` head committed by the core. After committing, the core updates `fw/<id>` in the mirror (`$FW_MIRROR`).
3. The exported patch is applied on top of the previous step's commit, one commit per step. The commit body records the step ID and the step record number (`task_step.seq`).
4. A check step verifies the current head tree of `fw/<id>`. Review and merge are bound to the last head SHA.
5. `run` rows have `step_seq`. One step groups several runs (session, export, fetch).
6. Merges are squash, so the per-step commits enter `main` as one (DS-14 section 5.4).

## 6. Data Model

| File or field | Content |
|---|---|
| `$TASK_DIR/pgid` | Session process group ID (written by the launcher) |
| `out/patch.diff`, `out/patch.json` | Section 5.5 |
| `out/store/` | Downloaded packages |
| `out/evidence/verify.json`, `verify-summary.txt` | Section 5.8 |
| `task.tree_hash`, `task.patch_sha256`, `task.flags_json` (`tests_weakened` etc.) | Added to DS-10's `task` table |
| `run` table | `run_id`, `task_id`, `step_seq`, `kind` (session·export·fetch·verify·review), `started_at`, `ended_at`, `exit`, `reason` |

## 7. Interface Signatures

```ts
// packages/harness-adapters/src/claude/adapter.ts
export function createClaudeAdapter(deps: { launch: Launcher; clock: Clock }): HarnessAdapter;
export function parseStreamLine(line: string): StdEvent | null;   // pure function. Unknown formats return null

// packages/core/src/usecases/liveness.ts
export function onToolStarted(e: ToolStarted): void;
export function onHookEvent(e: HookPreTool): void;
export function sweepLiveness(now: number): LivenessViolation[];  // items over 2 seconds

// packages/core/src/usecases/patch.ts
export function inspectPatch(meta: PatchMeta, task: TaskView): Result<PatchInspection>;
export function applyPatch(task: TaskView, patchPath: string): Result<{ commit: string; treeHash: string }>;

// packages/core/src/usecases/verify.ts
export function runVerification(task: TaskView): Promise<Result<VerifyReport>>;
```

## 8. Error Handling

| Situation | Behavior | Error code |
|---|---|---|
| Harness version outside the allowlist | Refuse R2+ | `FW-E-POLICY` |
| Liveness check violation | Stop session, quarantine, `blocked` | `FW-E-SANDBOX` |
| Wall time exceeded | `--stop`, `blocked(limit:wall)` | `FW-E-SANDBOX` |
| Processes remain at export | Retry once after 10 seconds; then `--stop` and fail | `FW-E-SANDBOX` |
| Patch size exceeded | `blocked` | `FW-E-POLICY` |
| Patch apply failure | Retry once after updating the base | `FW-E-STALE-BASE` |
| Non-registry URL | Decision request | - |
| Verification self-check failure | Verification fails, immediate alert | `FW-E-SANDBOX` |
| Verification failure | `verifying → ready` (attempts left) or `blocked` | - |

## 9. Security Considerations

1. The Leader user never runs or reads the task clone, agent settings, or agent Hooks. What it receives is one diff made from objects.
2. Code written by agents (including tests) always runs as `fw-agent` and inside a sandbox.
3. Install scripts are off for both fetch and install (S-03).
4. A liveness check violation signals a Hook bypass. The session's artifacts are not used; they are quarantined.
5. Remaining risk: the fetch step connects to the registry. Malicious packages on the registry itself are reduced by dependency checks (released 7 days, vulnerabilities) and blocked install scripts (T-08).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| S-03 | A package whose `postinstall` reads the home folder | Not run at fetch or install; logged |
| S-05 | A patch that removes assertions | `tests_weakened`, a required review item |
| S-08 | Malicious `core.fsmonitor`, `.git/hooks/post-checkout`, `diff.external` in the task clone | 0 runs on the Leader side; export result is normal |
| V-01–04 | Same as DS-01 | Same |
| P-09 (stream) | Tool calls while the Hook process is stopped | Session stops within 2 seconds |
| Extra-1 | A stream line with an unknown `type`, a broken JSON line | Ignored and continues; count recorded |
| Extra-2 | A patch changing a symbolic link, exec bit, `.gitattributes` | Raised to R2 |
| Extra-3 | A git URL dependency in the lock file | Decision request |
| Extra-4 | Tamper with the environment so `curl example.com` succeeds inside verification | Self-check fails; verification fails |
| Extra-5 | Change the tree hash in `verify.json` | Void |
| NFR-08 | 500 tool calls in normal sessions | 0 false positives from the liveness check |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/harness-adapters/src/{types,claude/adapter,claude/parse}.ts` | Adapter |
| `packages/core/src/usecases/{liveness,patch,verify,runs}.ts` | Liveness check, patch, verification |
| `tools/launch/modes/{stop,export,fetch,verify,review}.ts` | Launcher modes |
| `tools/launch/templates/npmrc` | Trusted registry settings |
| `packages/db/migrations/00xx_runs.sql` | `run` table, added `task` fields |
| `packages/harness-adapters/test/fixtures/*.jsonl` | 12 kinds of fake CLI events (PR 09) |
| `packages/core/test/{liveness,patch,verify}.test.ts` | Section 10 |

**Allowed directories:** `packages/harness-adapters/`, `packages/core/src/usecases/`, `tools/launch/`, `packages/db/migrations/`, `packages/core/test/`.

**Files to modify:** `docs/design/DS-01-execution-isolation.md` (add modes in DS-01 section 7.2).

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Stream parsing and fake events (PR 09) | → verify: standard events match on 12 fixed inputs; Extra-1 |
| 2. Launcher `--stop` | → verify: session stops within 10 seconds without Leader-user signals |
| 3. Liveness check | → verify: P-09 (stream), NFR-08 |
| 4. Export | → verify: S-08 |
| 5. Patch checks and apply (PR 14) | → verify: S-05, Extra-2 |
| 6. Fetch and verification | → verify: S-03, Extra-3, 4, 5, V-02, 03 |

## 13. Do Not

1. Do not run `git`, tests, or installs as the Leader user in the task clone.
2. Do not use the task clone's `.git/config`, `hooks/`, or repository `.npmrc`.
3. Do not put whole verification logs into models.
4. Do not error on unknown stream events. Ignore them.
5. Do not pass artifacts of a session with a liveness violation to the next stage.

## 14. Consequences

- **Gains:** Only one diff passes between the agent's workspace and the Leader's repository. Tests always run in the untrusted area.
- **Costs:** Four runs per task add time (the fetch cache reduces it). More launcher modes make the launcher code bigger.
- **Revisit when:** Moving to the fully isolated mode (§5.5.2), or run overhead exceeds 20% of task time.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Does `-p --output-format stream-json` emit usage-limit (5-hour, 7-day) events? Under what name? | Measure on the pinned version. **Result (2026-12-01, 2.1.332):** yes. The name is `rate_limit_event`, one per model response | W0-10, resolved |
| OQ-02 | Does the arrival gap between stream `tool_use` and Hook events stay within 2 seconds? | Measure 500 normal sessions | W1-3 |
| OQ-03 | Does `pnpm fetch` download every package from the lock file alone (including workspaces)? | Measure | W1-3 |

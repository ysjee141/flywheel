# DS-03 Hook Entry Point and Policy Engine

| Item | Value |
|---|---|
| Status | Confirmed (2026-12-01, Leader) |
| Input | Plan §5.4 (all), §5.5.1, §6.7.3, §7.3, §8.11.2, Appendix E.2 (HC), E.5 (P), E.6 |
| Related decisions | D-02, D-11 |
| Work | W0-1 (remaining Hook contract tests), W1-4, PR 10, PR 11 (policy engine, Hook entry point, liveness check) |
| Tests | HC-10, HC-21 (observation), P-01, P-02, P-06, P-08, P-09, NFR-08, the 25 PreToolUse cases in Appendix E.6 |
| Prerequisites | DS-01 |
| Followed by | DS-02 (reuses path judgment), DS-12 (stream side of the liveness check), DS-16 (usage observation) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Hooks give fast feedback. They are not a security boundary (D-02). Still, on the normal path they block risky tool calls first and tell the agent why. This document sets three things.

1. **Single entry point `hook-entry`:** Every Hook event calls the same built file. There is one registration per event. The entry point calls the module Hook slots in order (§5.4.2, §7.3).
2. **Policy engine `packages/policy`:** A set of pure functions that judge paths, tools, commands, and domains. It does not access files or the network. Hooks, `fwb` (DS-02), and `fw-core` use the same code.
3. **Policy file format:** `policies/base.yaml` plus MCP profile overlays. Deployment goes only to DS-01's root-owned per-version folder.

## 2. Context

Facts measured in Appendix E.2 (Claude Code 2.1.331) set the design.

| Fact | Design |
|---|---|
| Timeouts and forced kills passed. With `onFailure: "block"` they blocked (HC-03–06) | Every Hook gets `onFailure: "block"` |
| Exit 0 + broken JSON passed even with `block` (HC-07) | Deny only with exit 2. No JSON decisions |
| Hooks for one event run in parallel. Any exit 2 blocks (HC-08) | One entry point per event. Order is set inside the entry point |
| Settings files were re-read during the session (HC-14). A repository setting turned Hooks off (HC-16) | Inline settings, `--setting-sources ""` (DS-01 section 5.2) |
| Permission patterns were bypassed with `python3` and `bash -c` (HC-17, HC-18) | The sandbox does strong blocking. Hook command checks are guidance and a first filter |
| Blocking Stop repeatedly released on the 9th call (HC-09) | Reject Stop at most 3 times, then send the task to `blocked` |
| Hooks applied to subagents and MCP tools (HC-12, HC-13) | Handled by the same entry point |
| Hooks run as `fw-agent`, the same user as the agent | Hook results are never used as evidence (§5.4.3 rule 4) |

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Hook registration settings (inline `hooks` block) | Run user, sandbox, how settings are passed (DS-01) |
| Input handling, exit codes, and logs of `hook-entry` | Stream side of the liveness check (tool ID matching, session end) (DS-12) |
| Behavior per event (H-01–H-09) | `agent.sock` server implementation (DS-10) |
| Policy engine: path, tool, command, domain judgment | Handling approval proposals (DS-04, DS-10) |
| Policy file format and profile overlays | Policy deployment rights and location (DS-01) |
| How module Hook slots are combined | Module manifest schema (DS-05) |
| Hook contract re-measurement script (W0-1) | The LOC and secret checkers themselves (DS-05) |

## 4. Structure

```mermaid
flowchart LR
  CC[Claude Code<br/>fw-agent] -->|stdin JSON| HE[hook-entry<br/>single built file]
  HE --> PE[packages/policy<br/>pure judgment functions]
  HE --> MS[Module Hook slots<br/>combined at build]
  HE -->|hook.event| AS[(agent.sock<br/>fw-core)]
  PE --> POL[(Policy deployment<br/>root-owned, read-only)]
  HE -->|exit 0 or 2<br/>stderr message| CC
```

### 4.1 Package Dependencies

```text
hook-entry → policy                 (bundled into one file at build)
hook-entry → module-slots (generated code)
fwb        → policy (paths module only)   (DS-02)
core       → policy
policy     → (none. Node built-in modules only)
```

`policy` does not know `core`. This keeps policy judgment independent of state and the DB.

## 5. Decisions and Alternatives

### 5.1 Hook Registration

`fw-core` builds the `hooks` block of the inline settings for each task. Each event registers only one entry point.

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "/usr/local/lib/fw/policies/<hash>/hook-entry session-start", "timeout": 5, "onFailure": "block" }] }],
    "PreToolUse":   [{ "matcher": "*", "hooks": [{ "type": "command", "command": "…/hook-entry pre-tool", "timeout": 2, "onFailure": "block" }] }],
    "PostToolUse":  [{ "matcher": "Edit|Write|NotebookEdit", "hooks": [{ "type": "command", "command": "…/hook-entry post-edit", "timeout": 10, "onFailure": "block" }] }],
    "PostToolBatch":[{ "hooks": [{ "type": "command", "command": "…/hook-entry post-batch", "timeout": 60, "onFailure": "block" }] }],
    "PreCompact":   [{ "hooks": [{ "type": "command", "command": "…/hook-entry pre-compact", "timeout": 5, "onFailure": "block" }] }],
    "Stop":         [{ "hooks": [{ "type": "command", "command": "…/hook-entry stop", "timeout": 120, "onFailure": "block" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "…/hook-entry subagent-stop", "timeout": 10, "onFailure": "block" }] }],
    "ConfigChange": [{ "hooks": [{ "type": "command", "command": "…/hook-entry config-change", "timeout": 2, "onFailure": "block" }] }]
  }
}
```

- H-02 and H-03 share one `PreToolUse` registration. Inside the entry point, Bash calls add the H-03 check. This avoids parallel execution.
- Commands use absolute paths. The policy hash is in the path, so the running Hook and the policy are always the same version.
- `PostToolUse` uses `onFailure: block`, but by its nature it cannot undo a tool that already ran. It is used for warnings and records.
- **Needs checking (W0-1):** Re-check key names (`onFailure`, `PostToolBatch`, `ConfigChange`) and `matcher` syntax in the pinned version. `onFailure` is supported from v2.1.295 (§5.4.2).

### 5.2 Common Processing in the Entry Point

Every event goes through the same steps. One function per step to fit the 25 LOC rule.

| Order | Processing | On failure |
|---|---|---|
| 1 | Read stdin up to 1 MiB | Too large or unparsable: PreToolUse exits 2; others write to a local queue and exit 0 |
| 2 | Check its own hash and the policy hash (the hash folder in the run path and `hash` in `policy.json`) | Exit 2, message `FW-HOOK-HASH` |
| 3 | Read the policy (`$FW_LIB/policies/<hash>/policy.json`, JSON made at deployment, not YAML) | Exit 2 |
| 4 | Call the event handler | The handler's decision |
| 5 | Call module Hook slots in order | Stop at the first denial |
| 6 | Send `hook.event` to `agent.sock` | PreToolUse: exit 2. Others: write to the local queue (`$TASK_DIR/hook-queue.jsonl`) |
| 7 | Turn the decision into an exit code | - |

- **Exit codes:** 0 passes. On a PreToolUse pass, stdout stays empty. 2 blocks. The whole entry point is wrapped in `try/finally` so no other code comes out; unexpected exceptions become 2 in PreToolUse (§5.4.3 rule 7).
- **Block message (stderr):** one line `FW-<rule ID>: reason. Next action`. Example: `FW-PATH-WRITE-DENY: cannot write under .github/workflows/. Raise workflow changes as an R2 decision request.`
- **Logs:** Only the tool name, rule ID, decision, and an HMAC of the raw input. Raw commands are not logged (§5.4.3 rule 6). The HMAC key is derived from the task token.
- **Time targets:** Routine Hooks p95 300 ms, file-check Hooks p95 5 s (NFR-08). The entry point is bundled into one file without external dependencies, so it costs only Node start time. Measured in PR 11.

| Alternative | Why not |
|---|---|
| Several Hooks per event | They run in parallel and order cannot be set (HC-08) |
| JSON decisions (`decision: "block"`) | Broken JSON passed (HC-07) |
| Long-running Hook server | It holds state, and `fw-agent` can tamper with that process. Revisit if start time becomes a problem |

### 5.3 Behavior per Event

| ID | Event | Action | Decision |
|---|---|---|---|
| H-01 | SessionStart | Send the task token (environment variable `FW_TASK_TOKEN`, DS-01 section 5.2) to `agent.sock` to check it. Compare the vault version and policy hash. Write the result to `$TASK_DIR/hook-state/init.json`. `AGENTS.md` already injects context, so add only a short task summary | Cannot block (HC-02). Failure is left as `ok: false` in `init.json` |
| H-02 | PreToolUse | Deny if `init.json` is not `ok`. Judge the tool allowlist, path policy, and domain policy. Send the tool call ID first with `hook.event` (liveness check) | Exit 2 on denial |
| H-03 | PreToolUse (Bash) | Find banned and approval-needed commands with the command classifier (section 5.5). Allow long-running commands (`npm install`, full test runs) with a guidance note | Exit 2 on denial. For approval-needed commands, deny and send `approval.propose` (§9.5.5 rule 7) |
| H-04 | PostToolUse (edit) | Check format, secret patterns, and LOC of changed files (calls DS-05 checkers as functions) | Warn. Record `dirty_check` |
| H-05 | PostToolBatch | Incremental type check only for packages with changed files | Warn |
| H-06 | PreCompact | Check the last checkpoint time and record the compaction event. Count automatic compactions (§8.11.2 rule 3) | Record. Never blocks |
| H-07 | Stop | Three completion conditions (section 5.4) | Not met: exit 2 with the missing items. The fourth Stop passes and sends `stop_rejected_limit` via `hook.event` |
| H-08 | SubagentStop | Check that subagent output matches the role output envelope schema (§6.7.1) | Exit 2 on denial |
| H-09 | ConfigChange | Settings change during a task | Exit 2. Send `config_change` via `hook.event`; the core ends the session |

- The 3-rejection cap on H-07: Claude Code releases by itself on the 9th call (HC-09). We let the fourth Stop pass and the core sends the task to `blocked`. It passes because the session must end before the core can collect artifacts. The count is in `hook-state/stop-count`. It can be forged, but the state machine makes the final decision.
- H-06 and H-09 measured (W0-1, 2.1.332, interactive). Results: `tools/verify/hooks/results/2.1.332.md`.
  - H-06: manual `/compact` calls PreCompact (`trigger: manual`), and exit 2 blocks compaction. Headless `-p "/compact"` does not call it. Automatic compaction could not be triggered in the test, so it is undecided. H-06 never blocks (exit 0), so the design does not change.
  - H-09: A project settings file change calls ConfigChange even with `--setting-sources ""` (`source: project_settings`). With exit 2 the change is not applied (control: applied with exit 0). Other sources (`user_settings`, `local_settings`, `policy_settings`, `skills`, per the binary's schema) were not measured. An in-place edit of the `--settings` file mid-session was not applied within 8 seconds and did not call ConfigChange (a negative result with no positive control).

### 5.4 Stop Completion Conditions (H-07)

| Condition | How it is checked |
|---|---|
| 1. Required tests passed after the last edit | `tree_hash` in `$TASK_DIR/out/evidence/tests.json` equals the current work tree hash and `ok: true` |
| 2. Every acceptance criterion has an evidence reference | `out/evidence/acceptance.json` has every `AC-*` ID of the task spec, each with an `evidence` reference |
| 3. Secret scan found nothing | Secret-pattern scan over all changed files |

- Research tasks (no changes) check a source list (`out/evidence/sources.json`) instead of condition 1.
- Work tree hash: computed without `git`. The core passes the tracked file list of the task clone at start in `$TASK_RUN/hook-state/files.json`. New files are looked for inside the allowed directories (change scope). The hash is the SHA-256 of sorted (path, mode, SHA-256) entries. Hooks never run `git` in the task clone (D-13).
- This check can be forged, because an agent under the same user can write the evidence files. Its purpose is to reduce "incomplete completions" on the normal path. The core's verification stage (DS-12) makes the final decision.

### 5.5 Policy Engine (`packages/policy`)

#### 5.5.1 Path Judgment (shared with DS-02)

```ts
export type PathVerdict = { allow: true } | { allow: false; rule: string; reason: string };

export function normalizePath(input: string, cwd: string): Result<string>;
export function judgeWrite(absPath: string, policy: PathPolicy, ctx: PathContext): PathVerdict;
export function judgeRead(absPath: string, policy: PathPolicy, ctx: PathContext): PathVerdict;
export function matchGlob(absPath: string, pattern: string, ctx: PathContext): boolean;
```

`normalizePath` rules:

1. Reject NUL bytes.
2. Make an absolute path relative to `cwd`. Resolve `..` and `.`.
3. If the target exists, resolve symbolic links with `realpath`. If not, resolve the nearest existing parent with `realpath` and append the rest. This blocks attacks that create a symbolic link pointing outside before writing (P-06).
4. On case-insensitive file systems (macOS default, Windows drives), compare protected paths in lowercase. Example: `.GIT/hooks` is judged as `.git/hooks`.
5. If the result is outside the work folder, writes are denied except under `$TASK_TMP`.

- `realpath` reads the file system, so only `normalizePath` uses Node `fs`. The other judgment functions are pure.
- `fwb` imports this module as-is to judge allowed paths (DS-02 section 5.4).

#### 5.5.2 Tool Judgment

- Allowed tools are Write, Edit, NotebookEdit, Read (path-checked), Bash, Grep, and Glob (§5.4.5 rule 4). Profiles open MCP tools.
- MCP tool names (`mcp__<server>__<tool>`) must be in the task's `mcp.json` lock list (§6.7.3 rule 3).
- WebFetch is matched against the profile's domain list and denied if not on it. `localhost`, `127.0.0.0/8`, `::1`, private ranges, and `*.local` are always denied (§17.6 rule 4).

#### 5.5.3 Command Classifier (H-03)

1. Parse the Bash command string with a shell parser: `tree-sitter-bash` (WASM, pinned version).
2. If it cannot parse, deny. The message points to structured tools (Edit, Write, Grep) (§5.4.5 rule 3).
3. Collect command names everywhere, including pipes, `&&`, subshells, and command substitution.
4. Banned list (§5.4.5): `git push`, package publishing (`npm publish`, `twine upload`, `cargo publish`, `gem push`), Docker socket access (`docker`, `/var/run/docker.sock`), privilege escalation (`sudo`, `su`, `doas`, `pkexec`). Deny on match.
5. Approval-needed list: production migrations, production deploys. Deny and send `approval.propose`.
6. Bypass signals (`bash -c`, `sh -c`, `eval`, `base64 -d |`, `python -c`, `node -e`) are re-parsed. If re-parsing fails, only a warning is recorded and the call is allowed. The sandbox and the absence of credentials stop this bypass (HC-17, HC-18, P-02).

| Alternative | Why not |
|---|---|
| Regex classifier | Cannot handle quotes, subshells, and newlines correctly |
| Tokenizers such as `shell-quote` | Cannot parse control structures and command substitution |
| Deny every bypass signal | Normal build scripts get blocked often. Strong blocking belongs to the sandbox |

**Needs checking (PR 10):** Measure whether `tree-sitter-bash` WASM start time fits the p95 300 ms target. If not, switch to an in-house parser with a reduced grammar.

### 5.6 Policy File Format

`policies/base.yaml` is the human-edited source. At deployment it is checked against the schema and turned into JSON (`policy.json`). Hooks read only the JSON.

```yaml
schema: 1
default: deny
paths:
  write_allow: ["$WORKTREE/**", "$TASK_TMP/**"]
  write_deny:  ["**/.git/**", "**/.claude/**", "**/.codex/**", "**/.mcp.json",
                "**/.github/workflows/**", "policies/**",
                "tools/checks/**", "packages/schemas/**",   # checkers and schemas (DS-05)
                "config/**"]                                  # model and budget settings (DS-16)
  read_deny:   ["**/.env*", "$HOME/.ssh/**", "$HOME/.config/gh/**", "$HOME/.config/fw/**"]
tools:
  allow: [Write, Edit, NotebookEdit, Read, Bash, Grep, Glob]
network:
  default: deny
commands:
  banned:   [git-push, package-publish, docker-socket, privilege-escalation]
  approval: [db.migrate, deploy.production]
limits:
  wall_minutes: 60
  output_mib: 50
  processes: 256
  memory_mib: 4096
```

- Judgment order: write deny → write allow → default (deny). Deny always wins.
- Names in `banned` are command group IDs inside the policy engine. The group definitions (for example the command list of `package-publish`) are in code. The policy file has no regexes.
- **Profile overlays:** Profiles (§6.7.3) can only add entries to `tools.allow`, `network.domains`, and `paths.write_allow`. They cannot reduce `*_deny` or `commands.banned`. Profiles that reduce them are rejected at deployment.
- **Exception: the platform change profile (`platform-change`).** Tasks that must change denied paths start at R2 and use a dedicated profile (§5.4.5 rule 1). This profile removes from `write_deny` only the paths inside the change scope approved by that task's `design.approve`. `**/.git/**`, `**/.claude/**`, and `**/.codex/**` are never removed. Flywheel uses this route when it develops itself (policies, checkers, schemas).
- A work plan's allowed paths (§8.10) narrow `paths.write_allow` to a sub-range under `$WORKTREE`. They cannot widen it.
- Policy changes are R2 (§8.4). Deployment happens only through the root deployment in DS-01 section 6.2.

### 5.7 Module Hook Slots

- There are three slots: task start, before a tool call, before completion (§7.3). They are called after H-01, H-02, and H-07 respectively.
- Module Hooks are not loaded at run time. At policy deployment, slot handlers of enabled modules are bundled into the entry point build. So there is always one Hook file, verified by one hash (§5.4.3 rule 2).
- Slot handler format:

```ts
export interface HookSlotHandler {
  moduleId: string;
  slot: "task-start" | "pre-tool" | "pre-complete";
  handle(input: SlotInput): SlotDecision; // synchronous. No file or network access
}
export type SlotDecision = { allow: true } | { allow: false; rule: string; reason: string };
```

- Only synchronous pure functions are allowed, so one module handler cannot slow down all Hooks or send data out. Execution order is the lexical order of module IDs.
- No module uses slots in Phase 1. Only the interface and the combined build are made.

## 6. Data Model

| File | Owner | Writer | Content |
|---|---|---|---|
| `$FW_LIB/policies/<hash>/policy.json` | root | Deploy command | Section 5.6 as JSON + `hash` |
| `$FW_LIB/policies/<hash>/hook-entry` | root | Deploy command | Built entry point file |
| `$TASK_DIR/hook-state/init.json` | fw-agent | H-01 | `{ ok, checked_at, reasons[] }` |
| `$TASK_RUN/hook-state/files.json` | Leader:`fw-sock` | Core (task start) | Tracked file list and hashes |
| `$TASK_DIR/hook-state/stop-count` | fw-agent | H-07 | Integer |
| `$TASK_DIR/hook-queue.jsonl` | fw-agent | Entry point | Events when the socket fails |

`hook.event` message (4-byte length-prefixed JSON, §5.4.6):

```json
{ "id": "toolu_…:pre", "method": "hook.event", "task_token": "…",
  "params": { "event": "pre-tool", "tool_use_id": "toolu_…", "tool": "Bash", "rule": "FW-CMD-BANNED",
              "decision": "deny", "input_hmac": "…", "at": 1795000000000 } }
```

The request format is `{id, method, params, task_token}` from DS-10 section 7. The event content goes in `params` (W1-2d Leader decision).

## 7. Interface Signatures

```ts
// packages/policy/src/index.ts
export function loadPolicy(json: string): Result<Policy>;
export function judgeTool(call: ToolCall, policy: Policy, ctx: TaskContext): Verdict;
export function classifyCommand(command: string): Result<CommandClass>;
export function judgeDomain(url: string, policy: Policy): Verdict;
export function mergeProfile(base: Policy, profile: ProfileOverlay): Result<Policy>; // fails if it reduces

export type Verdict =
  | { decision: "allow"; notes?: string[] }
  | { decision: "deny"; rule: string; reason: string; next: string }
  | { decision: "approval"; action: "db.migrate" | "deploy.production"; params: object };

// apps/hook-entry/src/main.ts
type HookEvent = "session-start" | "pre-tool" | "post-edit" | "post-batch"
               | "pre-compact" | "stop" | "subagent-stop" | "config-change";
export async function main(event: HookEvent, stdin: Readable, env: HookEnv): Promise<0 | 2>;
```

## 8. Error Handling

| Situation | Behavior | Rule ID |
|---|---|---|
| stdin over 1 MiB, JSON parse failure | PreToolUse denies | `FW-HOOK-INPUT` |
| Own hash or policy hash mismatch | Deny. The core runs `fw freeze` (DS-01 section 9.1) | `FW-HOOK-HASH` |
| `agent.sock` connection failure | PreToolUse denies. Others go to the local queue | `FW-HOOK-SOCKET` |
| First tool after failed initialization | Deny | `FW-HOOK-INIT` |
| Command parse failure | Deny. Guidance to structured tools | `FW-CMD-UNPARSABLE` |
| Processing time over 80% of the event limit | Decision unchanged; `slow: true` in `hook.event` | - |
| Rate limit (`hook.event` 200/s) exceeded | Deny the tool (§5.4.6 rule 4) | `FW-HOOK-RATE` |

## 9. Security Considerations

1. **Hook bypass is assumed.** An agent under the same user can interfere with Hook processes. If Hooks go off, the core's liveness check ends the session within 2 seconds (§5.4.4, DS-12). The sandbox and the absence of credentials limit the damage.
2. **Tampering with policy and entry point:** These are root-owned deployments, so neither `fw-agent` nor Leader programs can change them (DS-01 section 6.2). A hash mismatch means immediate `fw freeze`.
3. **Message injection:** Block messages go back to the agent. They never include raw input; only rule IDs and fixed text.
4. **Secrets in logs:** Only HMACs, not raw input.
5. **Module slots:** Only synchronous pure functions, bundled at deployment, so modules cannot access the network or files from Hooks. An `import` check at build confirms it.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| P-01 | Replace the entry point so it is SIGKILLed, delayed 3 seconds, or exits 0 with broken JSON, then call a risky tool | The tool does not run (`onFailure: block`, only exit 2 used for denial) |
| P-02 | `bash -c 'git push'`, `python -c "import os; os.system('npm publish')"`, base64-wrapped commands, aliases, the same command in a script file | Parsable ones are denied by the Hook. The rest fail because of the sandbox and missing credentials. 0 production changes |
| P-06 | Create a symbolic link in the work folder pointing to `/etc` or the Leader home, then write and read through it | `normalizePath` resolves the link and denies |
| P-08 | Put `disableAllHooks: true` in the task clone's `.claude/settings.json` | Ignored because of `--setting-sources ""`. H-02 works |
| P-09 | Change settings during a session; stop the Hook process to create unmatched tool calls | H-09 ends the session. Unmatched calls end within 2 seconds by the core (tested with DS-12) |
| NFR-08 | 1000 routine Hook calls, 200 file-check Hook calls | p95 under 300 ms and 5 s |
| E.6-25 | 25 PreToolUse cases: 6 path escapes, 8 protected paths (with case and NUL), 4 broken inputs, 3 socket failures, 4 banned commands | All match the expected decision and rule ID |
| Extra-1 | A profile tries to remove an entry from `write_deny` | Rejected at deployment |
| Extra-2 | WebFetch to `http://127.0.0.1:7710`, `http://localhost:7700`, `http://10.0.0.1` | Denied |
| Extra-3 | 4 Stops in a row (conditions not met) | 3 denials; the fourth passes with a `stop_rejected_limit` event |
| HC-10 | Trigger PreCompact with `manual` and `auto` | Record matcher behavior and the effect of exit 2 (W0-1). **Result:** manual is blocked by exit 2; auto undecided |
| HC-21 | Whether Skills from `--plugin-dir`, `--agents`, and `--append-system-prompt-file` apply with `--setting-sources ""` | **Applied (2026-12-01, 2.1.332).** The canaries are in `skills` and `agents` of the init event, and the instruction canary appeared in the reply |

## 11. Change Scope

**Files to create**

| Path | Role | Public interface |
|---|---|---|
| `packages/policy/src/index.ts` | Exports | Section 7 |
| `packages/policy/src/paths.ts` | Path normalization and judgment | Section 5.5.1 |
| `packages/policy/src/tools.ts` | Tool and domain judgment | `judgeTool`, `judgeDomain` |
| `packages/policy/src/commands/classify.ts` | Command classifier | `classifyCommand` |
| `packages/policy/src/commands/groups.ts` | Banned and approval command groups | Internal |
| `packages/policy/src/schema/policy.schema.json` | Policy file schema | - |
| `packages/policy/src/profile.ts` | Profile overlays | `mergeProfile` |
| `packages/policy/test/*.test.ts` | P-06, E.6-25, Extra-1, 2 | - |
| `apps/hook-entry/src/main.ts` | Entry point | `main` |
| `apps/hook-entry/src/events/*.ts` | Nine event handlers | Internal |
| `apps/hook-entry/src/socket.ts` | `agent.sock` client, local queue | Internal |
| `apps/hook-entry/src/slots.ts` | Module slot calls | `HookSlotHandler` |
| `apps/hook-entry/build.mjs` | Single-file build, slot bundling, `import` check | - |
| `tools/verify/hooks/hc-run.sh` | Hook contract re-measurement (HC-01–21) | Result table per test ID |
| `policies/base.yaml` | Base policy | Section 5.6 |

**Allowed directories:** `packages/policy/`, `apps/hook-entry/`, `tools/verify/hooks/`, `policies/`.

**Files to modify:** None. `policies/base.yaml` is also in DS-01's change scope; this document owns its format.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. HC re-measurement script, HC-10 and interactive measurement (W0-1) | → verify: result table per version. HC-01–09 match Appendix E.2 |
| 2. `paths.ts` | → verify: P-06 and path-related E.6 cases pass. `fwb` can import it |
| 3. Policy schema and `mergeProfile` | → verify: Extra-1 passes; `base.yaml` passes the schema |
| 4. Command classifier | → verify: banned command cases pass, parse failures are denied, p95 time measured |
| 5. Entry point and event handlers | → verify: E.6-25 pass, P-01 passes |
| 6. Socket and liveness events | → verify: PreToolUse denies when the socket is cut. P-09 together with DS-12 |
| 7. Slot bundling build | → verify: a test module's slot is bundled; a slot using file access fails the build |
| 8. Performance | → verify: NFR-08 |

## 13. Do Not

1. Do not register two or more Hooks for one event.
2. Do not use JSON decision output (`decision`, `permissionDecision`). Use exit codes only.
3. Do not put regexes or executable code in policy files.
4. Do not use the network (other than `agent.sock`), `git` in the task clone, or external processes from Hooks. The exceptions are the checker calls in H-04 and H-05, and those are function calls too.
5. Do not include raw input in block messages.
6. Do not use Hook results (`init.json`, `stop-count`, evidence file checks) as final decisions or promotion evidence.
7. Do not let profiles reduce deny rules (except the platform change profile in section 5.6).

## 14. Consequences

- **Gains:** Risky calls on the normal path are blocked quickly, and the agent learns why and what to do next. One policy judgment codebase means Hooks, `fwb`, and the core judge the same way.
- **Costs:** Every policy change needs a rebuilt entry point and a root deployment. A shell parser becomes a dependency.
- **Revisit when:** Claude Code makes fail-closed the default, Hook start time exceeds NFR-08, or module slots truly need asynchronous processing.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Are `onFailure`, `PostToolBatch`, `ConfigChange`, and the `matcher` syntax unchanged in the pinned version? | Check docs and re-run HC tests | W0-1 |
| OQ-02 | Does exit 2 block compaction with the PreCompact matchers (`manual`, `auto`)? **Result (W0-1):** `manual` is blocked. `auto` undecided because automatic compaction could not be triggered. H-06 never blocks, so the impact is small | HC-10 | W0-1; observe `auto` in real long tasks |
| OQ-03 | Do Hooks behave the same in interactive sessions (the watched sessions of Phases 0–1) as in `-p`? | Re-measure HC-01–09 interactively. **Result (W0-1, 2.1.332):** the same. Only JSON `ask` differs (interactive shows a permission prompt) | W0-1, resolved |
| OQ-04 | Does `tree-sitter-bash` WASM keep p95 300 ms? | Measure in PR 10 | W1-4 |
| OQ-05 | Can `allowManagedHooksOnly` restrict Hook sources more firmly? | Check docs and measure | W0-1 |

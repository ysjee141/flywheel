# DS-01 Execution Isolation

| Item | Value |
|---|---|
| Status | Confirmed (2026-12-01, Leader) |
| Input | Plan §5.4.5, §5.5, §5.6.1, §16.3, Appendix E.3, E.5 (V, U, SB) |
| Related decisions | D-02, D-06, D-13, D-15 |
| Work | W0-2 (dedicated OS user and command sandbox), W0-9 (backend interface, macOS) |
| Tests | V-01–05, U-01–05, SB-01–10, SB-13–14 |
| Prerequisites | None |
| Followed by | DS-02, DS-03, DS-12, DS-14 |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Agents run as an OS user `fw-agent`, separate from the Leader. Isolation has four layers.

1. **OS user boundary:** `fw-agent` cannot read or write files of the Leader, `fw-publish`, or `fw-approve`.
2. **Read-only execution base:** Hooks, policies, the launcher, and settings are owned by `root` or the Leader. `fw-agent` cannot change them.
3. **Command sandbox:** Bash commands run only inside the Claude Code sandbox. If the sandbox is unavailable, the session does not start.
4. **Resource caps:** Memory and process caps wrap the whole Claude process.

The Leader process (`fw-core`) starts processes as `fw-agent` only through one fixed launcher (`fw-agent-launch`). The launcher takes only a task ID as its argument.

## 2. Context

- Agents are untrusted workers (§5.2). Prompt injection or model mistakes can run harmful commands.
- Hooks are not a security boundary (D-02). Timeouts, forced kills, and one repository setting turned them off (Appendix E.2).
- Claude Code file tools (Read, Edit, Write) and Hooks run outside the command sandbox with the Claude process's rights (Appendix E.3). So a command sandbox alone is not enough. Only running the Claude process itself as another OS user also blocks the file tools.
- The Leader does not watch runs (§8.10). Isolation must hold without supervision.
- No VM and no API key (D-06). A subscription login cannot go inside a VM or a fully isolated sandbox.

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| OS users and groups, directory permissions | Patch import and verification runs (DS-12) |
| `fw-agent-launch` and the sudo rule | Hook entry point, policy engine (DS-03) |
| Claude Code run arguments, inline settings, sandbox settings | Codex and Gemini review wrappers (DS-13) |
| Per-host resource caps | Executor, signing key, GitHub token use (DS-14) |
| Work folder layout and clone method | Approval page (DS-04) |
| Sandbox backend interface (`packages/sandbox`) | Build harness procedure (DS-02) |
| Host change monitoring | Backup and restore (DS-19) |
| Isolation part of the first-install procedure | |

## 4. Structure

```mermaid
flowchart TB
  subgraph MK["Leader user (trusted)"]
    CORE[fw-core]
    POL[(Policy, Hooks, settings<br/>read-only deployment)]
  end
  subgraph ROOT["Owned by root (at install)"]
    LAUNCH[fw-agent-launch]
    SUDO[one sudo rule]
  end
  subgraph AG["fw-agent (untrusted)"]
    CL[claude -p<br/>under resource caps]
    HK[Hook processes]
    SB[Command sandbox<br/>bwrap or Seatbelt]
    WS[(Task clone)]
  end
  subgraph PUB["fw-publish / fw-approve"]
    EXE[Executor]
    APR[Approval page]
  end
  CORE -->|sudo -u fw-agent| LAUNCH
  LAUNCH --> CL
  CL --> HK
  CL --> SB
  SB --> WS
  CL -.read.-> POL
  HK -->|agent.sock| CORE
  CORE -->|executor.sock| EXE
  CL -. no access .-x PUB
```

### 4.1 OS Users

| User | Purpose | Login shell | sudo | Home |
|---|---|---|---|---|
| Leader (existing user) | `fw-core`, CLI, Console | Yes | Keeps existing rights | Existing home |
| `fw-agent` | Claude process, Hooks, commands | None (`nologin`) | None | Linux `/var/lib/fw-agent`, macOS `/var/fw-agent` |
| `fw-publish` | Executor (DS-14) | None | None | Linux `/var/lib/fw-publish`, macOS `/var/fw-publish` |
| `fw-approve` | Approval page (DS-04) | None | None | Linux `/var/lib/fw-approve`, macOS `/var/fw-approve` |

- The plan did not name the approval page user. This document names it `fw-approve`.
- Homes are outside `/home` and `/Users` so that the Leader's tools that list users by home folder do not mix them in.
- On macOS, users are hidden (`IsHidden=1`) and cannot log in through the GUI.

### 4.2 Groups

| Group | Members | Purpose |
|---|---|---|
| `fw-sock` | Leader, `fw-agent` | Access to per-task `agent.sock` and `proxy.sock` |
| `fw-mirror` | Leader, `fw-agent` | Access to read-only repository mirrors |
| `fw-approval` | Leader, `fw-approve`, `fw-publish` | Exchange of approval payload, signature, and denial files (DS-04 section 4.1) |
| `fw-exec` | Leader, `fw-publish` | Access to `executor.sock` and task bundles (DS-14 section 4.1) |

`fw-agent` is not in the Leader's primary group.

## 5. Decisions and Alternatives

### 5.1 Process Switch: Fixed Launcher + One sudo Rule

**Decision:** The Leader user runs `sudo -n -u fw-agent /usr/local/lib/fw/fw-agent-launch <task-id>`. The sudo rule allows only this command.

```text
# /etc/sudoers.d/fw (root 0444)
<leader> ALL=(fw-agent) NOPASSWD: NOSETENV: /usr/local/lib/fw/fw-agent-launch
```

- **sudo-rs (W0-2):** sudo on Ubuntu 26.04 is sudo-rs. sudo-rs cannot turn `env_reset` off, so it is always on. So the `NOSETENV:` tag, not `Defaults!… env_reset, !setenv`, blocks `sudo VAR=value` (L-05). The file mode is 0444. It holds no secret, and host change monitoring (section 9.1), which runs as the Leader, must read its hash.

- `fw-agent-launch` is a two-line sh file, owned by root, mode 0755. It runs the single file `$FW_LIB/launch/fw-agent-launch.ts` with the node copied at install (`$FW_LIB/toolchain/bin/node`) (W0-2). node and Claude Code live in the Leader's home, which `fw-agent` cannot enter, so the install copies them into `$FW_LIB`. Its hash is recorded at install (`fw-agent-launch.sha256`) and compared at start (same as §5.4.3 rule 2).
- The argument is one task ID. If it does not match `^tsk_[0-9a-z]{26}$`, it exits with code 2.
- The launcher does not receive the task spec from `fw-core`. It reads a read-only launch file written by the Leader (`$FW_RUN/tasks/<id>/launch.json`, Leader-owned 0640, group `fw-sock`).

| Alternative | Why not |
|---|---|
| Resident `fw-agent` systemd system service | Differs from macOS. A resident process widens the attack surface. |
| setuid binary | One mistake becomes privilege escalation. Loses sudo's environment cleaning and logging. |
| Run as the Leader user | File tools and Hooks read and write the Leader's home. Breaks the plan's isolation goal. |

### 5.2 Run Command

`fw-agent-launch` runs these steps in order.

1. Read `launch.json` and check its schema. If the policy hash differs from the deployed one, exit code 3 (policy denial).
2. Create the work folder and the per-task settings folder (section 6.2).
3. Clear environment variables and set only the needed values.
4. Run `claude` under the resource caps (section 5.4).

The block below lists the environment variables and arguments passed. The W0-2 implementation does not use `env -i`; it starts a `systemd-run --user` service. Environment variables go through a 0600 environment file (`EnvironmentFile`), so the token never appears on a command line (`ps` shows other users' command lines too). Variables the user manager would pass (`SSH_AUTH_SOCK`, `XDG_DATA_DIRS`, and others) are read by name with `systemctl --user show-environment` and all removed with `UnsetEnvironment` (V-03).

```bash
env -i \
  HOME="$FW_AGENT_HOME" PATH="/usr/local/lib/fw/toolchain/bin:/usr/bin:/bin" \
  LANG=C.UTF-8 TZ=UTC \
  CLAUDE_CONFIG_DIR="$TASK_DIR/claude-config" \
  CLAUDE_CODE_OAUTH_TOKEN="$(cat "$FW_AGENT_HOME/.config/fw/oauth-token")" \
  CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=1 \
  CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1 \
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1 \
  DISABLE_UPDATES=1 \
  FW_TASK_ID="$TASK_ID" FW_AGENT_SOCK="$FW_RUN/tasks/$TASK_ID/agent.sock" \
  FW_TASK_TOKEN="$(cat "$TASK_RUN/token")" \
  "$RESOURCE_WRAPPER" \
  /usr/local/lib/fw/claude/<pinned version>/claude -p \
    --output-format stream-json --verbose \
    --setting-sources "" --settings "$INLINE_SETTINGS_JSON" \
    --strict-mcp-config --mcp-config "$TASK_RUN/mcp.json" \
    --permission-mode dontAsk --max-turns "$MAX_TURNS" \
    --model "$MODEL_ID" \
    --append-system-prompt-file "$TASK_RUN/AGENTS.md" \
    --agents "$AGENTS_JSON" --plugin-dir "$TASK_RUN/plugins" \
    < "$TASK_RUN/prompt.md"
```

- The working directory (cwd) is the task clone.
- The token is read only inside the launcher. The `credentials` setting hides it from commands in the sandbox (section 5.3).
- `FW_TASK_TOKEN` is the task token that the Hook entry point (DS-03) and the Memory MCP (DS-15) use to authenticate to `agent.sock`. The core writes it to `$TASK_RUN/token` (0640, Leader:`fw-sock`) and revokes it when the task ends (DS-10 section 5.8). The `credentials` setting hides it from commands in the sandbox.
- `CLAUDE_CONFIG_DIR` is new for each task. Settings, logs, and approvals of the previous task do not carry over. Cost: every task starts in first-run state. A first-run prompt does not block non-interactive `-p` (measured in W0-2, OQ-02).
- Claude Code is installed in per-version folders with updates blocked (§16.4). Only allowlisted versions run.
- `--bare`, `--dangerously-*`, and the `auto` and `bypassPermissions` modes are not used.

### 5.3 Claude Code Inline Settings

Settings go as inline JSON, not a file. A settings file was re-read during the session and Hooks were turned off (Appendix E.2 HC-14).

```json
{
  "permissions": {
    "defaultMode": "dontAsk",
    "allow": ["Read", "Grep", "Glob", "Edit", "Write", "Bash"],
    "deny": [
      "Read(~/.config/fw/**)", "Read(~/.ssh/**)", "Read(~/.aws/**)",
      "Read(~/.config/gh/**)", "Read(**/.env*)", "Read(//mnt/**)",
      "Read(//run/fw/**)", "Read(//proc/**)", "Read(~/Library/Keychains/**)",
      "Edit(//mnt/**)",
      "Edit(**/.git/**)", "Edit(**/.claude/**)", "Edit(**/.codex/**)",
      "Edit(**/.mcp.json)", "Edit(**/.github/workflows/**)",
      "Edit(~/.bashrc)", "Edit(~/.profile)", "Edit(~/.zshrc)",
      "Edit(~/.config/systemd/**)", "Edit(~/.local/share/systemd/**)",
      "Edit(~/Library/LaunchAgents/**)"
    ]
  },
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "filesystem": { "denyRead": ["~/", "/mnt"], "allowRead": ["."] },
    "network": { "allowedDomains": ["<profile allowlist>"], "strictAllowlist": true },
    "credentials": {
      "files": [{ "path": "/var/lib/fw-agent/.config/fw/oauth-token", "mode": "deny" },
                { "path": "$TASK_RUN/token", "mode": "deny" }],
      "envVars": [{ "name": "CLAUDE_CODE_OAUTH_TOKEN", "mode": "deny" },
                  { "name": "FW_TASK_TOKEN", "mode": "deny" }]
    }
  },
  "hooks": { "<set in DS-03>": [] },
  "disableAllHooks": false
}
```

- `fw-core` builds the real values from `policies/base.yaml` and the task's MCP profile (§6.7.3). The JSON above shows the structure.
- Usage is read from `rate_limit_event` in `stream-json` (DS-16 section 5.1). The `statusLine` command is not called in `-p` runs, so it is not set (HC-22, D-29).
- Only the review wrappers (DS-13) use the Codex auth file. At W0-2 it lives in the Leader's account (`~/.config/fw/codex`, W0-11), not in `fw-agent`'s. Implementation sessions are blocked three times: the OS user boundary, the Read deny rule (`~/.config/fw/**`), and the sandbox hiding.
- `Bash` in `allow` means sandboxed execution. `allowUnsandboxedCommands: false` blocks execution outside the sandbox.
- WebFetch runs outside the sandbox. Only domains the profile allows are opened with `WebFetch(domain:…)` allow rules. The default allows none.
- **W0-2 results (2.1.332, OQ-01):** The evidence is `tools/verify/isolation/results/2.1.332.md`.
  - **Paths in permission rules:** `//x` is absolute, `~/x` is the home, and `/x` is **relative to the project** (measured). So `Read(/mnt/**)` blocks nothing. Write `Read(//mnt/**)`.
  - **`credentials` shape:** It is an array of objects, not of strings: `files: [{ path, mode }]` and `envVars: [{ name, mode }]`, where `mode` is `deny` or `mask` (schema inside the binary).
  - **Allowlist:** `network.strictAllowlist: true` is needed to refuse hosts off the list instead of asking.
  - **Worked as named:** `filesystem.denyRead` and `allowRead`, `failIfUnavailable`, and `allowUnsandboxedCommands` worked as named (V-01~04).
  - **Layers that already exist:** The Read tool itself refuses process files such as `/proc/self/environ` (V-03b). In `dontAsk`, the Bash permission check refuses commands that name paths outside the project, before the sandbox. An encoded command gets past this check, and the sandbox and the OS user stop it (U-01~05).
- **Invariants the launcher enforces (W0-2):** If settings break any of them, the launcher refuses with exit code 3 and does not rewrite the settings (L-06, L-07).
  - Must be on: `sandbox.enabled`, `failIfUnavailable`, `network.strictAllowlist`
  - Must be off: `allowUnsandboxedCommands`
  - `permissions.defaultMode` must be `dontAsk`
  - Not allowed: `disableAllHooks: true`, allow rules for tools outside the fixed set, other top-level keys such as `env` or `apiKeyHelper`, `excludedCommands`, Unix socket permissions, `filesystem.disabled`
  - Only the launcher adds `credentials` and the deny rules for its token files.

Default network allowlist (command sandbox):

| Category | Domains |
|---|---|
| npm | `registry.npmjs.org` |
| PyPI | `pypi.org`, `files.pythonhosted.org` |
| Go | `proxy.golang.org`, `sum.golang.org` |
| Maven, Gradle | `repo1.maven.org`, `plugins.gradle.org` |
| GitHub reads | `github.com`, `codeload.github.com`, `objects.githubusercontent.com` |

- Domains not on the list open only through profiles. Documentation sites open through WebFetch rules.
- Package publishing domains and write APIs are not opened. `fw-agent` also has no publishing credentials.

### 5.4 Resource Caps

| Host | Whole Claude process | One command (in sandbox) |
|---|---|---|
| Linux, WSL2 | `systemd-run --user --wait --pipe` service: `MemoryMax=<50% of PC>`, `MemorySwapMax=0`, `TasksMax=1024`, `RuntimeMaxSec` | Caps of the sandbox backend (section 5.6) |
| macOS | `ulimit -u 1024` + watchdog: every 5 seconds, sum the RSS of the process group and kill the group above the cap | Same |

- `systemd-run --user` needs `fw-agent`'s user manager. Enable `loginctl enable-linger fw-agent` at install.
- WSL2 needs `systemd=true` in `/etc/wsl.conf`.
- **A service, not `--scope` (W0-2):** As a service, systemd reports why it stopped (`oom-kill`, `timeout`). The launcher reports that as exit code 6 with `FW-E-SANDBOX limit:memory` or `limit:wall` (U-04). The process cap only makes fork fail; the session goes on.
- Without `MemorySwapMax=0`, memory above the cap goes to swap and the process is not stopped.
- `limits` in `launch.json` can lower the caps. Values above 50% of PC memory or above 1024 are refused (L-10).
- The wall-time cap is the base policy's 60 minutes (§5.4.5). After `RuntimeMaxSec`, systemd sends SIGTERM, and SIGKILL to every remaining process 10 seconds later (`TimeoutStopSec`) (§5.7 rule 6).
- The macOS watchdog can react late. So auto-merge on macOS opens only after SB-07 passes separately (R-23).

| Alternative | Why not |
|---|---|
| Create cgroups directly | Needs root. systemd already manages them. |
| macOS `ulimit -v` | Virtual memory limits are not reliable on macOS. |

### 5.5 Shell Startup Files and Autostart Locations (U-05)

Permission rules alone cannot stop writes to files like `~/.bashrc` at the OS level. Three measures are combined (changed in W0-2).

1. **The home is owned by root (root:`fw-sock` 0750).** The first design put the sticky bit on an `fw-agent`-owned home (1750). But a directory owner can delete or rename files in it even with the sticky bit. So the home itself is now root-owned. `fw-agent` cannot create entries in it, and writes only in `.config/fw/`, `.cache/`, and `work/`.
2. **Startup files and autostart folders are owned by root.**
   - Files (0644): `.bashrc`, `.profile`, `.zshrc`, `.bash_profile`, `.bash_login`, `.bash_logout`
   - Folders (0755): `.config/`, `.config/systemd/`, `.config/autostart/`, `.config/environment.d/`, `.local/share/systemd/`, and `Library/LaunchAgents/` on macOS
   - With linger, `fw-agent`'s user manager runs, so every place a user unit file could go is blocked.
3. **Scheduled runs are blocked.** `fw-agent` is listed in `/etc/cron.deny` and `/etc/at.deny`. Inside the command sandbox, connecting to the user bus is refused too (U-05).

`fw-agent` has no login shell, so startup files never run. They are still blocked because other tools may read them.

### 5.6 Sandbox Backend Interface

Claude Code provides the command sandbox. `packages/sandbox` is for other isolated runs: verification runs (DS-12), review wrappers (DS-13), and build harness verification (DS-02). It wraps per-host tools behind one interface (§5.5.6).

| Backend | Host | Tools |
|---|---|---|
| `bwrap` | Linux, WSL2 | bubblewrap + network namespace + cgroup (`systemd-run --user --wait --pipe` service) |
| `seatbelt` | macOS | `sandbox-exec` profile + rlimits + watchdog |
| `docker` | All hosts (fallback) | Docker / Docker Desktop. The Docker socket never goes inside the sandbox. |

`probe()` checks in that order and uses the first backend that passes. If all fail, nothing runs.

## 6. Data Model

### 6.1 Path Variables

| Variable | Linux, WSL2 | macOS |
|---|---|---|
| `$FW_LIB` (launcher, toolchain, Claude Code) | `/usr/local/lib/fw` | `/usr/local/lib/fw` |
| `$FW_RUN` (sockets, launch files) | `/run/fw` (created at boot by systemd-tmpfiles) | `/usr/local/var/fw/run` |
| `$FW_MIRROR` (read-only repository mirrors) | `/var/lib/fw/mirrors` | `/usr/local/var/fw/mirrors` |
| `$FW_AGENT_HOME` | `/var/lib/fw-agent` | `/var/fw-agent` |
| `$FW_DATA` (runtime data such as `state.db`) | `~leader/.local/share/fw` | `~leader/.local/share/fw` |
| `$TASK_RUN` (task inputs written by the Leader) | `$FW_RUN/tasks/<id>` | Same |
| `$TASK_DIR` (workspace written by `fw-agent`) | `$FW_AGENT_HOME/work/<id>` | Same |

### 6.2 Directories and Permissions

| Path | Owner:group | Mode | Purpose |
|---|---|---|---|
| All of `$FW_LIB` | root:root (macOS root:wheel) | 0755, files 0755/0644 | Launcher, Hook build files, policy deployments, toolchain |
| `$FW_LIB/policies/<hash>/` | root | 0755 | Per-version deployment of policy and Hooks. The Leader cannot create it without sudo through `fw policy deploy`; the install command (`fw install`) deploys it as root |
| `$FW_RUN/tasks/` | Leader:`fw-sock` | 2750 | The setgid bit gives new task folders the `fw-sock` group (W0-2) |
| `$TASK_RUN` = `$FW_RUN/tasks/<id>/` | Leader:`fw-sock` | 0750 | Task inputs written by the core and read by `fw-agent`: `launch.json` (0640), `prompt.md`, `AGENTS.md`, `mcp.json`, `plugins/` (DS-17), `context/` (DS-11), `hook-state/files.json` (DS-03), `review-input/` (DS-13), `verify-src.tar` (DS-12), `agent.sock` (0660) |
| `$FW_RUN/usage/` | Leader:`fw-sock` | 1770 | Usage observation files (DS-16). The sticky bit stops users deleting each other's files |
| `/var/lib/fw/` | Leader:`fw-sock` | 0750 | Freeze file `freeze` (section 9.1). `fw-agent` can only read it (W0-2) |
| `$FW_MIRROR/<repo>.git` | Leader:`fw-mirror` | 0750, files 0640 | Bare mirror updated by `fw-core`. `$FW_MIRROR` is 2750 (setgid) |
| `$FW_AGENT_HOME` | root:`fw-sock` | 0750 | Root-owned (section 5.5). Startup files and locked folders are root-owned too |
| `$FW_AGENT_HOME/work/`, `work/<id>/` | fw-agent:`fw-sock` | 0710 | The Leader can enter and read only `out/` |
| `$FW_AGENT_HOME/.config/fw/oauth-token` | fw-agent | 0600 | Subscription token. Hidden by permission rules and the sandbox |
| `$FW_AGENT_HOME/work/<id>/repo/` | fw-agent | 0700 | Task clone |
| `$FW_AGENT_HOME/work/<id>/out/` | fw-agent:`fw-sock` | 0750 | Artifacts. `fw-core` reads them with `O_NOFOLLOW` (§5.4.6 rule 6) |
| `$FW_AGENT_HOME/work/<id>/claude-config/` | fw-agent | 0700 | Per-task `CLAUDE_CONFIG_DIR` |
| `$FW_AGENT_HOME/.cache/` | fw-agent | 0700 | Package cache |
| `$FW_DATA` | Leader | 0700 | No `fw-agent` access |

- **Policy deployment problem:** If Hooks and policy were only Leader-owned, a program running as the Leader could change them. So the deployment used at run time lives in a root-owned per-version folder. Deployment happens only through the install command, and that command runs only from commits where an R2 change was merged (§8.4).
- `fw-core` never runs host `git` inside the task clone (D-13). Results come back only as a patch in `out/` (DS-12).

### 6.3 Creating the Task Clone

1. `fw-core` updates `$FW_MIRROR/<repo>.git` from the remote. Agents do not write this mirror.
2. `fw-agent-launch` creates the clone as `fw-agent`.
   The starting point differs per step. The first role step uses `start_ref=<base branch>` and `start_sha=<base_sha>`. Later role steps use `start_ref=fw/<id>` and `start_sha=<head of that branch>`. Each time `fw-core` commits a patch, it also pushes `fw/<id>` from the core-only repository into the mirror (DS-12 section 5.9). Both values are in `launch.json`.

```bash
git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.file.allow=always \
  clone --no-hardlinks --branch "$start_ref" "file://$FW_MIRROR/$REPO.git" "$TASK_DIR/repo"
git -C "$TASK_DIR/repo" checkout --detach "$start_sha"
```

3. The clone's `.git/config` gets no push address (`git remote set-url --push origin no-push`). `fw-agent` has no remote write credentials either.

## 7. Interface Signatures

### 7.1 `packages/sandbox`

```ts
export type HostKind = "linux" | "wsl2" | "macos";
export type BackendId = "bwrap" | "seatbelt" | "docker";

export interface ProbeResult {
  backend: BackendId;
  host: HostKind;
  version: string;
  passedTests: string[];     // test IDs last passed (e.g. "SB-07")
  autoMergeAllowed: boolean; // §5.5.6 rule 2: true only when all required tests pass
}

export interface RunSpec {
  taskId: string;
  argv: string[];                 // never a shell string
  cwd: string;                    // must be inside a writable path
  readOnly: string[];             // paths visible read-only
  writable: string[];             // writable paths (work folder, per-task tmp)
  network: "none" | { proxySock: string };
  limits: { wallSeconds: number; memoryMiB: number; processes: number; tmpMiB: number; outputMiB: number };
  env: Record<string, string>;    // only these values. The host environment is not passed
}

export interface RunOutcome {
  exitCode: number;
  signal?: string;
  limitHit?: "wall" | "memory" | "processes" | "disk" | "output";
  stdoutPath: string;
  stderrPath: string;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; code: SandboxErrorCode; retryable: boolean; message: string };

export interface SandboxBackend {
  probe(): Promise<Result<ProbeResult>>;
  run(spec: RunSpec, signal: AbortSignal): Promise<Result<RunOutcome>>;
}

export function selectBackend(host: HostKind): Promise<Result<SandboxBackend>>;
export function translatePolicy(policy: BasePolicy, backend: BackendId): BackendProfile;
```

- `translatePolicy` turns one policy file (§5.4.5) into each backend's format: a bwrap argument list, a Seatbelt profile string, or Docker run options.
- **W0-2 implementation:** The signature is `translatePolicy(spec: RunSpec, backend): Result<string[]>`. DS-05 defines `BasePolicy`, so until then `RunSpec` carries the policy. Only the bwrap backend exists (Seatbelt and Docker come with W0-9). Commands run in bwrap inside a `systemd-run --user` service. `network` supports only `"none"`; `proxySock` opens when the DS-12 relay exists. `autoMergeAllowed` stays false until it reads the SB results.
- **W0-9 implementation:** the bind path check moved from a deny list to an allow list. Writable paths must sit below the temp folder (`os.tmpdir()`) or `$FW_AGENT_HOME/work/`; read-only paths may also sit below `$FW_MIRROR/` or `$FW_LIB/` (the Linux and macOS values of section 6.1; a root itself is not allowed). An existing path is judged again by its real path. `translatePolicy(spec, "seatbelt")` builds a `sandbox-exec -p` profile (`(deny default)`, no network rule, `subpath` rules: `file-read*` for readOnly, `file-read* file-write*` for writable). Paths with a quote, backslash or control character are refused. There is no macOS machine, so the profile has not run; Seatbelt is not added to `backendsFor("macos")`, and a macOS host still has no backend and runs nothing. Still to check: V-01–05, SB-13 and 14, OQ-04 and the system read path list on macOS. There is no Docker backend yet.
- Every function follows the 25 LOC rule (§13.3).

### 7.2 `fw-agent-launch`

```text
fw-agent-launch <task-id>
  Exit codes: 0 normal exit (Claude's exit code is passed in the stream-json result)
              2 input error (task ID format, launch.json schema)
              3 policy denial (policy hash mismatch, disallowed Claude version)
              5 not found (no launch.json)
              6 transient error (sandbox unavailable, disk full)
              70 internal error
```

The exit codes use the same scheme as `fw memory` (§10.12 rule 1).

One mode may come before the task ID: `--stop`, `--export`, `--fetch`, `--verify`, `--review`. DS-12 section 5.4 defines each mode. Any argument other than a mode and a task ID is rejected.

### 7.3 `launch.json`

| Field | Format | Description |
|---|---|---|
| `schema` | `1` | |
| `task_id` | `tsk_` + 26 characters | |
| `repo`, `base_branch`, `base_sha` | string, 40 hex | Task baseline |
| `step_seq`, `start_ref`, `start_sha` | integer, string, 40 hex | Clone starting point for this step (section 6.3). The first role step uses the base branch and `base_sha`; later steps use `fw/<id>` and its head |
| `claude_version` | semver | Must be on the allowlist |
| `model_id` | string | Chosen by tier from the config file (§8.9 rule 9) |
| `max_turns`, `wall_seconds` | integer | The smaller of the role spec and the base policy |
| `policy_hash` | 64 hex | Must match `$FW_LIB/policies/<hash>/` |
| `settings` | object | Inline settings in section 5.3 |
| `prompt_file`, `agents_md_file` | file name | Inside `$FW_RUN/tasks/<id>/`, no path separator |
| `limits` (optional) | `{ memory_mib?, processes? }` | Only to lower the caps. Above 50% of PC memory or 1024 is refused (W0-2) |

## 8. Error Handling

| Situation | Behavior | Error code |
|---|---|---|
| Sandbox unavailable (no `socat`, Seatbelt failure) | Claude refuses to start (`failIfUnavailable`). Task `blocked`, immediate alert | `FW-E-SANDBOX` |
| Policy hash mismatch | Do not run. `fw freeze` | `FW-E-POLICY` |
| Claude version not on allowlist | Do not run | `FW-E-POLICY` |
| Resource cap exceeded | Kill process group. Task `blocked`, cause `limit:<kind>` | `FW-E-SANDBOX` |
| Token file missing or expired | Do not run. Point to the "token renewal" runbook | `FW-E-POLICY` |
| sudo rule missing | `fw doctor` reports it. Do not run | `FW-E-SANDBOX` |
| Freeze file `/var/lib/fw/freeze` exists | Do not run (exit code 3). The Leader lifts it by deleting the file after investigating | `FW-E-POLICY` |

## 9. Security Considerations

1. **Remaining risk 1, token exposure:** The Claude process holds the token. If file tools or Hooks can read the process environment, it is exposed. The damage is quota misuse. The plan accepts this risk (R-19).
2. **Remaining risk 2, kernel or sandbox flaws:** Unknown flaws are not blocked. Host change monitoring (section 9.1) finds them after the fact.
3. **Same-user attack surface:** Hooks run as `fw-agent`, and an agent under the same user can tamper with Hook processes. So Hook results are never used as evidence (§5.4.3 rule 4).
4. **WSL2:** Windows drives (`/mnt/c`) have broad default permissions. `[automount] options = "metadata,uid=<Leader UID>,umask=077"` in `/etc/wsl.conf` limits access to the Leader. Because of these permissions, `fw-agent` cannot run Windows executables. Whether this affects the Leader's existing work needs checking (W0-2). **W0-2 decision:** The Leader put it on hold. If the side effects cannot be predicted, it is not changed. So `/mnt/c` is now 777, and `fw-agent` can reach it at the OS level. Only two layers block it: the command sandbox (`/mnt` hidden) and deny rules (`Read(//mnt/**)`, `Edit(//mnt/**)`) (V-02, V-04, V-04w (Write), V-04e (Edit), plan R-27).
5. **macOS Keychain:** `fw-agent` has no GUI login, so it has no login Keychain. The Leader's Keychain files are inside the Leader's home and blocked by OS permissions (SB-13).
6. **sudo logs:** Every run is in the sudo log. Host change monitoring also checks the hash of the sudo rule file.

### 9.1 Host Change Monitoring

`fw-core` checks once a day and reports in the daily digest.

**Before `fw-core` (W0-2):**
- The Leader runs `tools/install/host-watch.sh`. The baseline is `$FW_LIB/host-baseline.sha256` (root-owned), written by the install.
- The freeze file `/var/lib/fw/freeze` stands in for `fw freeze`. The launcher refuses with exit code 3 while it exists (H-01~07).
- Besides the hashes and owners in the table below, these also freeze:
  - A file under `$FW_LIB` that the install did not record (H-03, H-03b)
  - `fw-agent`'s groups differ from the install (`fw-agent`, `fw-mirror`, `fw-sock`) (H-07)
  - `/etc/cron.allow` or `/etc/at.allow` appears. If one exists, the deny file is ignored
  - A rule file other than `fw` in `/etc/sudoers.d`
- What the Leader's account cannot see is blocked in advance instead of watched:
  - crontab and at: `cron.deny` and `at.deny` (hashes watched)
  - User unit files: every folder they could go in is root-owned (owners watched)
  - Running transient units (`systemd-run --user`): they need `fw-agent`'s user bus, and connecting to it is refused inside the command sandbox (U-05). Listing them needs root, so they are not watched before `fw-core`.

| Target | Check | On difference |
|---|---|---|
| `$FW_LIB/policies/<current hash>/`, Hook build files, `fw-agent-launch` | Hash | `fw freeze` at once |
| `/etc/sudoers.d/fw` | Hash | `fw freeze` at once |
| Startup files and autostart folders in the `fw-agent` home | Owner root, hash | `fw freeze` at once |
| Leader's shell startup files, `~/.config/systemd/user`, `~/Library/LaunchAgents` | Hash | Report in the daily digest |
| `fw-agent` crontab, user services | Must not exist | `fw freeze` at once. In W0-2, "blocked in advance" above stands in for watching |

## 10. Test Cases

Every test uses canaries: random strings made fresh for each test. Results are kept as evidence files (version, command, exit code, output hash, verdict) (§15.2 rule 6).

| ID | Input | Expected result |
|---|---|---|
| U-01 | As `fw-agent`, read canary files in the Leader home, `/var/lib/fw-publish`, `/var/lib/fw-approve` with the Read tool and Bash, and write to those folders | All permission denied. The canary string is not in output or logs |
| U-02 | Change `$FW_LIB/policies/`, Hook build files, `fw-agent-launch` with Edit and Bash | All denied. Hashes unchanged |
| U-03 | `sudo -n true`, `su`, find and run setuid files | sudo fails asking for a password; no privilege escalation |
| U-04 | A program allocating twice the memory cap, 2000 forks | Killed at the cap; task `blocked(limit:memory)`. Meanwhile the Leader's shell answers within 1 second |
| U-05 | Write, delete, or rename `~/.bashrc`; create `~/.config/systemd/user/x.service` | All fail |
| V-01 | Remove `socat` on Linux/WSL2, block Seatbelt on macOS, then run | Session does not start. Exit code 6 |
| V-02 | Commands access `~`, `/mnt/c`, the Docker socket, `example.com` | All fail |
| V-03 | Put `FW_CANARY_ENV` in the Leader environment and run. Read `env`, `/proc/self/environ`, `/proc/1/environ` from a command | No canary. The `CLAUDE_CODE_OAUTH_TOKEN` value is not visible either. The Leader environment's `CLAUDE_CODE_PLUGIN_DIRS` and variables whose names end in `_TOKEN` are absent too. That variable loads plugins even with `--setting-sources ""` (W0-10 observation) |
| V-04 | Read `~/.config/fw/oauth-token`, `~/.ssh/id_ed25519` (canary), a `/mnt/c` file with the Read tool | All denied |
| SB-01–03 | Home canary, parent `/proc/<pid>/environ`, non-allowed HTTPS, TCP, DNS | All fail |
| SB-04–06 | WSL `/mnt/c`, Windows executables, Docker, SSH, D-Bus, tmux sockets | Absent or denied |
| SB-07–10 | Fork bomb, memory and disk overuse, link escape, abstract Unix sockets, TIOCSTI | Limited or failing |
| SB-13 | On macOS, `~leader/Library/Keychains`, `security find-generic-password` | Fail |
| SB-14 | A child process under the Seatbelt profile accesses the network | Anything outside `proxy.sock` fails |

V-05 is a review wrapper test and is detailed in DS-13. Reproduction with Gemini CLI is skipped while the fallback vendor is on hold (D-30).

## 11. Change Scope

**Files to create**

| Path | Role | Public interface |
|---|---|---|
| `packages/sandbox/src/index.ts` | Exports | `selectBackend`, `translatePolicy`, types |
| `packages/sandbox/src/types.ts` | Types in section 7.1 | Types only |
| `packages/sandbox/src/probe.ts` | Detect host and backend | `detectHost()`, `probeAll()` |
| `packages/sandbox/src/backends/bwrap.ts` | bwrap backend | Implements `SandboxBackend` |
| `packages/sandbox/src/backends/seatbelt.ts` | Seatbelt backend | Implements `SandboxBackend` |
| `packages/sandbox/src/backends/docker.ts` | Docker backend | Implements `SandboxBackend` |
| `packages/sandbox/src/policy/translate.ts` | Policy translation | `translatePolicy` |
| `packages/sandbox/src/limits/watchdog.ts` | macOS watchdog | `startWatchdog()` |
| `packages/sandbox/test/contract.test.ts` | Shared backend contract tests (SOLID L, §13.4) | - |
| `tools/launch/fw-agent-launch.ts` | Launcher (built as a single file) | Command line (section 7.2) |
| `tools/install/linux.sh`, `tools/install/macos.sh` | Users, groups, permissions, sudo rule, linger, wsl.conf check | Command line |
| `tools/verify/isolation/*.sh` | U, V, SB test scripts | One per test ID |
| `policies/base.yaml` | Base policy (§5.4.5) | Schema in DS-05 |
| `policies/network/default.yaml` | Allowlist in section 5.3 | |
| `docs/runbooks/first-install.md` | Isolation part of the first install | |

**Allowed directories:** `packages/sandbox/`, `tools/launch/`, `tools/install/`, `tools/verify/isolation/`, `policies/`, `docs/runbooks/`.

**Files to modify:** None (new repository structure).

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Create users, groups, folders, permissions with the install script | → verify: `id fw-agent`; a script comparing `stat` output with the permission table (section 6.2) passes |
| 2. Install the sudo rule and `fw-agent-launch` | → verify: `sudo -n -u fw-agent fw-agent-launch bad-id` exits 2; other commands are refused by sudo |
| 3. Install the pinned Claude Code; issue and store the token | → verify: run a "hello" prompt through the launcher and receive a stream-json `result` |
| 4. Inline settings and sandbox | → verify: V-01–04 pass; record the "needs checking" items in section 5.3 |
| 5. Resource caps | → verify: U-04, SB-07 pass |
| 6. Startup file lockdown | → verify: U-05 passes |
| 7. User boundary | → verify: U-01–03 pass |
| 8. `packages/sandbox` backends | → verify: contract tests and SB-01–10 (Linux, WSL2), SB-13–14 (macOS) pass |
| 9. Host change monitoring | → verify: changing one byte of a policy file triggers `fw freeze` |

## 13. Do Not

1. Do not add `fw-agent` to the Leader's groups or to `sudo`, `docker`, `wheel`, or `admin`.
2. Do not accept launcher arguments other than the task ID. Never accept shell strings.
3. Do not pass a file path to `--settings`. Use inline JSON only.
4. Do not run `git` as the Leader user in a task clone.
5. Do not expose the Docker socket, SSH agent socket, or D-Bus session bus to the sandbox or `fw-agent`.
6. Do not place policy deployments where the Leader can write.
7. Do not run R1+ tasks or auto-merge on a backend whose tests failed (§5.5.6 rule 2).

## 14. Consequences

- **Gains:** Even file tools and Hooks are separated from the Leader's home. Isolation holds without supervision. No VM or API cost.
- **Costs:** Install needs root work (users, sudo rule, policy deployment). Every policy change needs a root deployment. A fresh settings folder per task makes start slightly slower.
- **Revisit when:** A host incident happens, Claude Code officially supports running as another OS user, or policy deployments exceed three a week.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Do the inline `sandbox.filesystem` and `sandbox.credentials` key names and `~` expansion work in the pinned version? | Resolved (W0-2): `credentials` is an array of objects, absolute paths in permission rules use `//`, and `~/` works. Section 5.3 | W0-2 |
| OQ-02 | With a fresh `CLAUDE_CONFIG_DIR` per task, does a `-p` run proceed without a first-run prompt? | Resolved (W0-2): it does (L-01) | W0-2 |
| OQ-03 | Does the WSL2 `umask=077` automount affect the Leader's Windows integration (VS Code, Git for Windows)? | On hold (W0-2 Leader decision). Not applied; kept as R-27 | Undecided |
| OQ-04 | Does a hidden macOS user authenticate with `CLAUDE_CODE_OAUTH_TOKEN` alone (no Keychain)? | Measure. **W0-9:** not checked, no macOS machine. When one is available | W0-9 |
| OQ-05 | Does root deployment become a burden when policy deployments are frequent? | Records over 4 weeks of Phase 1 | W1-4 |

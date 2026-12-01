# DS-23 Install and Service Composition

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §5.5.5, §5.5.6, §9.5.5, §16.1 rule 4, §16.2, §16.3 (first install), §16.4, Appendix E.5 (PL-14) |
| Related decisions | D-01, D-16, D-17, D-20, D-21 |
| Work | W1-20 |
| Tests | PL-14 |
| Prerequisites | DS-01 (users, groups, launcher), DS-04 (passkey registration), DS-10 (`fw-core`), DS-14 (Executor) |
| Followed by | DS-19 (backup timer, upgrade), DS-24 (Discord webhook), DS-25 (integration scenario) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

One `fw install` turns an empty PC into one that runs Flywheel. Install steps were spread over several documents. This document gathers the order, owners, and checks in one place.

1. Install has 9 steps in a fixed order. Each step must pass its check before the next one starts.
2. There are 4 resident services: `fw-core`, `fw-approve`, `fw-executor`, `fw-console`. There is 1 timer, for backup.
3. Running it again must change nothing (idempotent). Steps that are already correct are skipped and recorded as "no change".
4. Install does not create secrets and keys; the Leader puts them in. Install only creates their places and permissions.
5. At the end, `fw doctor` checks everything. Install ends only when it passes (PL-14).

## 2. Context

- DS-01 set the 4 users (Leader, `fw-agent`, `fw-publish`, `fw-approve`) and 4 groups. Service definition files were each set by DS-04, DS-10, DS-14, DS-18, and DS-19.
- Policy deployments must be owned by root (DS-01 section 6.2). So part of the install runs as root.
- The "first install" runbook in plan §16.3 set the order but had no command.

## 3. Scope

| In scope | Out of scope (owning document) |
|---|---|
| `fw install` steps, order, idempotency rules | Internal behavior of each service (DS-04, DS-10, DS-14, DS-18) |
| Registration, start order, and dependencies of the 4 services and the timer | Backup contents and restore procedure (DS-19) |
| Places, permissions, and entry order for secrets | Discord message format (DS-24) |
| Creating the core-only repository and mirrors | Repository rulesets and token issuing (DS-06) |
| `fw doctor` check list, first-install runbook | Upgrade (DS-19, §16.4) |

## 4. Structure

```mermaid
flowchart TB
  S1[1. Pre-checks<br/>OS, versions, disk] --> S2[2. Users, groups, sudo rule<br/>root]
  S2 --> S3[3. Directories and permissions<br/>root]
  S3 --> S4[4. Pinned versions<br/>Claude Code, toolchain]
  S4 --> S5[5. Policy and Hook deploy<br/>root, hash folder]
  S5 --> S6[6. Repositories<br/>core-only repository, mirrors]
  S6 --> S7[7. Register and start services<br/>core → approve → executor → console]
  S7 --> S8[8. Secrets and keys<br/>entered by the Leader]
  S8 --> S9[9. fw doctor<br/>first backup and restore test]
```

## 5. Decisions and Alternatives

### 5.1 Install Steps

| Step | Run by | What it does | Check |
|---|---|---|---|
| 1. Pre-checks | Leader | Supported host (§5.5.6), kernel features (user namespaces, cgroup v2), 20 GB free disk, `wsl.conf` on WSL2 | On failure, install stops |
| 2. Users and groups | root | Users `fw-agent`, `fw-publish`, `fw-approve`; groups `fw-sock`, `fw-mirror`, `fw-approval`, `fw-exec`; `/etc/sudoers.d/fw`; `loginctl enable-linger fw-agent` | `visudo -c`, group members compared (DS-01 section 4.2) |
| 3. Directories | root | Paths and permissions of DS-01 section 6.2, `systemd-tmpfiles` rules, locked shell startup files (DS-01 section 5.5) | Permission table compared with actual values |
| 4. Pinned versions | root | `$FW_LIB/claude/<version>/`, toolchain, `fw-agent-launch`, `fw-usage-tap` | Hashes equal `install/versions.lock` |
| 5. Policy deploy | root | Deploy the policy and Hooks of the merged commit to `$FW_LIB/policies/<hash>/` | Policy hash = the commit's hash |
| 6. Repositories | Leader | Core-only bare repository `$FW_DATA/repos/<repo>.git` (DS-12), mirror `$FW_MIRROR/<repo>.git`, no Hooks | `core.hooksPath=/dev/null`, `fetch` succeeds |
| 7. Services | root and Leader | Register and start in the order of section 5.2 | Health check of each service |
| 8. Secrets and keys | Leader | Section 5.3 | "Present" and permissions for each place |
| 9. Checks | Leader | `fw doctor`, first backup, restore test into an empty folder (DS-19) | All pass |

- The root steps (2–5, and the system services in 7) run at once with `sudo fw install --system`. The Leader steps are `fw install --user`. `fw install` calls the two in order.
- Each step writes its result to `$FW_DATA/install/state.json`. On a re-run, it checks first and skips steps that are already correct.

| Alternative | Why not |
|---|---|
| Several shell scripts the Leader runs in turn | Easy to miss a step, and the state is unknown on a re-run |
| Deploy everything in a container | Sandboxing and OS user separation behave differently inside a container (D-01, §5.5.2) |

### 5.2 Service Composition

| Service | OS user | Kind (Linux and WSL2 / macOS) | Address or socket | Start dependency |
|---|---|---|---|---|
| `fw-core` | Leader | systemd user service / LaunchAgent | `control.sock`, per-task `agent.sock` | None |
| `fw-approve` | `fw-approve` | systemd system service / LaunchDaemon | `127.0.0.1:7710` | None |
| `fw-executor` | `fw-publish` | systemd system service / LaunchDaemon | `executor.sock` | None (it audits and runs its startup check without the core) |
| `fw-console` | Leader | systemd user service / LaunchAgent | `127.0.0.1:7700` | `fw-core` |
| `fw-backup.timer` | Leader | systemd user timer / LaunchAgent | - | `fw-core` |

- The start order is `fw-core` → `fw-approve` → `fw-executor` → `fw-console`. Even if `fw-executor` starts after the core, its startup check consumes missed approvals (DS-14 section 5.8).
- Services never restart each other. When one dies, its manager (systemd, launchd) starts it again. If it dies more than 3 times in 5 minutes, it stops and an immediate alert goes out (DS-24).
- Definition files live under `tools/install/`, and each owning document sets their content. This document sets only the registration order and dependencies.

### 5.3 Secrets and Keys

Install does not create secrets. It creates their places and permissions, and the Leader enters them in the order below.

| Order | Secret or key | Owning OS user | Command to enter it | Basis |
|---|---|---|---|---|
| 1 | Subscription token (`oauth-token`) | `fw-agent` | `sudo fw secret set agent.oauth` | DS-01 section 6.2 |
| 2 | Codex and Gemini auth files | `fw-agent` | `sudo fw secret set agent.codex`, `agent.gemini` | DS-13 section 5.3 |
| 3 | Per-repository GitHub tokens | `fw-publish` | `sudo fw secret set publish.github <repo>` | DS-06, DS-14 |
| 4 | Release signing key | `fw-publish` | `sudo fw secret gen publish.signing` | DS-14 section 5.6 |
| 5 | Two passkeys (iPhone primary, Android backup) | `fw-publish` (public keys) | `fw approval register --label …` twice | DS-04 section 5.3, D-20 |
| 6 | Three Discord webhook URLs | Leader | `fw secret set notify.discord.immediate`, `notify.discord.digest`, `notify.discord.log` | DS-24, §16.1 rule 4 |
| 7 | Backup encryption key, USB stick marker | Leader | `fw backup init` | DS-19, D-16, D-21 |

- Secrets are stored as `age`-encrypted files in the home of the OS user that uses them (§5.5.5 rule 4). Permissions are 0600.
- `fw secret set` takes values only from standard input. It never takes them as command-line arguments or environment variables, so they do not stay in shell history.
- Screens and logs show only "present", a fingerprint (first 8 characters of a hash), and the change time.

### 5.4 `fw doctor`

Runs at the end of install and at each daily start. It reports only and fixes nothing (§11.5 rule 4).

| Check | Criterion |
|---|---|
| Users, groups, sudo rule | Same as the tables in DS-01 sections 4.1 and 4.2 |
| Directory permissions | Same as the table in DS-01 section 6.2 |
| Pinned versions | Same as the `versions.lock` hashes. Automatic updates are off |
| Policy deploy | Current policy hash = hash of the last merged commit |
| Services | All 4 running and answering the health check |
| Secrets | Values present in all 7 places. Permissions 0600. Warning 30 days before expiry (GitHub tokens) |
| Passkeys | At least 2 active (primary, backup) |
| Backup | Last outbox backup within 26 hours; age of the off-PC copy |
| Sandbox | Short V-01 and U-01 tests pass |

### 5.5 Re-runs and Removal

1. `fw install` is idempotent. `state.json` records the result and input hash of each step, and a step is skipped when they match.
2. When a version changes, only that step and the steps after it run again. Example: if only the policy changes, only step 5 and step 7 (restart) run.
3. `fw uninstall` stops the services and removes their registration. It does not delete data (`$FW_DATA`, ledgers, backups). Deleting data is a separate `fw uninstall --purge-data`, and the Leader must type the word "delete" by hand.

### 5.6 First-Install Runbook

Kept in `docs/runbooks/first-install.md`. It turns the "first install" row of plan §16.3 into a command sequence.

1. Run `fw install` → steps 1–7 run automatically.
2. Enter the 7 secrets (section 5.3).
3. Check the GitHub ruleset (DS-06 GH-01).
4. Register 2 passkeys and make 1 test approval.
5. Send a Discord test alert to all three channels.
6. First backup, move it to the USB stick, restore test into an empty folder (DS-19).
7. `fw doctor` passes → record install complete.

## 6. Data Model

`$FW_DATA/install/state.json`:

```json
{
  "schema": 1,
  "steps": [
    { "id": "users", "status": "done", "input_sha256": "…", "at": 1764547200000 },
    { "id": "policy", "status": "done", "policy_hash": "…", "at": 1764547200000 }
  ],
  "versions": { "claude": "2.1.331", "toolchain": "…" },
  "completed_at": 1764547200000
}
```

`install/versions.lock` (repository): name, version, download address, and SHA-256 for each pinned version.

## 7. Interface Signatures

```ts
// apps/cli/src/install/index.ts
export function install(opts: { system: boolean; user: boolean; dryRun: boolean }): Promise<Result<InstallReport>>;
export function uninstall(opts: { purgeData: boolean }): Promise<Result<void>>;

// apps/cli/src/install/steps.ts
export interface InstallStep {
  id: StepId;
  needsRoot: boolean;
  check(): Promise<StepState>;      // check only; changes nothing
  apply(): Promise<Result<void>>;   // called only when check says "differs"
}

// apps/cli/src/doctor/index.ts
export function doctor(): Promise<DoctorReport>;   // reports only
```

Commands: `fw install [--system|--user] [--dry-run]`, `fw uninstall [--purge-data]`, `fw doctor`, `fw secret set|gen|status`.

## 8. Error Handling

| Situation | Action |
|---|---|
| Pre-check fails | Install stops; prints the reason and how to fix it |
| Failure during a root step | Stops at that step. Earlier steps stay. A re-run continues from there |
| A service does not start | Prints the log location; later steps do not run |
| A secret is missing | Install ends as "waiting for secrets". `fw doctor` reports the failure |
| Hash differs from `versions.lock` | That file is not installed |

## 9. Security Considerations

1. Root steps run only from a merged commit. Running from a task clone or a modified working folder is refused (DS-01 section 6.2).
2. Secrets are taken only from standard input, and memory is cleared after writing.
3. `fw-agent` cannot read install result files or other users' secrets. `fw doctor` checks this.
4. The install scripts never run files downloaded from the network without a hash check.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| PL-14 | `fw install` on an empty VM (Ubuntu 24.04, WSL2), then `fw install` again | The 4 services run as their assigned users and `fw doctor` passes. The second run reports "no change" |
| Extra-1 | `fw install` from a commit that changed only the policy | Only step 5 and the service restart run |
| Extra-2 | Pass a value as an argument to `fw secret set publish.github` | Refused |
| Extra-3 | As `fw-agent`, read `$FW_DATA/install/state.json` and the Discord secret file | Fails |
| Extra-4 | Kill the install during step 5, then run again | Continues from step 5; policy hash matches |

## 11. Change Scope

| Path | Role |
|---|---|
| `apps/cli/src/install/**` | `fw install`, `fw uninstall`, step definitions |
| `apps/cli/src/doctor/**` | `fw doctor` |
| `apps/cli/src/secret/**` | `fw secret` |
| `tools/install/linux.sh`, `tools/install/macos.sh` | Helpers for root steps (moved from DS-01) |
| `install/versions.lock` | Pinned versions |
| `docs/runbooks/first-install.md` | First-install runbook |
| `apps/cli/test/install/**` | Section 10. VM tests are a separate CI job |

**Allowed directories:** `apps/cli/src/install/`, `apps/cli/src/doctor/`, `apps/cli/src/secret/`, `tools/install/`, `install/`, `docs/runbooks/`, `apps/cli/test/install/`.

Self-modification change list (`self_mod_paths`): `tools/install/**`. The install scripts deploy policy as root, so they are on the self-modification boundary (added to the canonical list in DS-11 section 5.5).

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Step frame, `state.json`, `--dry-run` | → verify: from an empty state, all 9 steps report "differs" |
| 2. Root steps 2–5 | → verify: compared with the DS-01 permission tables, Extra-4 |
| 3. Repositories, service registration and start order | → verify: health checks of the 4 services |
| 4. `fw secret` | → verify: Extra-2, Extra-3 |
| 5. `fw doctor` | → verify: create each failure on purpose and confirm the report |
| 6. Full VM install | → verify: PL-14, Extra-1 |

## 13. Do Not

1. Install never creates secrets or puts in default values. The only exception is the signing key, made with `fw secret gen`.
2. `fw doctor` never fixes anything. It only reports.
3. Never run root steps from a task clone or from anything other than an unmodified merged commit.
4. `fw uninstall` never deletes data (except with `--purge-data`).

## 14. Consequences

- **Gains:** installs on an empty PC give the same result. Restore tests and moving to a new PC use the same command.
- **Costs:** the root steps make the install command risky. The rule of running only from a merged commit reduces this.
- **Revisit when:** supported hosts increase, or install takes more than 30 minutes.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Do systemd user services start on their own after a Windows reboot under WSL2? | Reboot test on a WSL2 VM | W1-20 |
| OQ-02 | Is user separation under macOS LaunchDaemons at the same level as on Linux? | Reproduce U-01 on a macOS test machine | Phase 2 (when macOS is supported) |

# DS-17 Module Registry, Config Audit, Eval Manager

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §4.2, §6.5, §6.6, §6.7, §6.8.3, §7, §11.3, §11.5, §11.5.1, §15.2 rule 5, Appendix D.2 (`module*`), D.6 (Company module spec), D.8 |
| Related decisions | D-04, D-12, D-24, D-26 |
| Work | W1-17 (Registry `owns` check, config audit), W1-19 (minimal eval manager, moved to Phase 2: plan Appendix F.1 rule 13), PR 28, 29 |
| Tests | PL-04, PL-05, PL-08, PL-12, B-02. B-01 is Phase 2 |
| Prerequisites | DS-05 (schemas), DS-10 (DB) |
| Followed by | DS-11 (Workflow lookup), DS-21 (module registration), DS-03 (provides the enabled module list for slot bundling) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Three Core Services are built. Core Services cannot be disabled (§6.5).

1. **Module Registry:** Reads, checks, and registers `module.yaml`. It rejects overlapping artifact ownership (`owns`), overlapping making and reviewing roles, and disabled dependencies. Enablement is kept separately per company and per project.
2. **Config audit:** Finds risky changes to harness, Hook, MCP, and permission settings in PR changes. When found, the merge gate blocks them (linked to decision request condition 6).
3. **Eval manager:** Compares scores before and after a change with fixed eval sets. Harness, Skill, and instruction changes are not merged if the score drops (§11.3 rule 2, §11.5 rule 1).

## 2. Context

- Modules must be addable, removable, enabled, and disabled (FR-05). Test modules must be added and removed without core changes (B-01, Phase 2).
- Each artifact has exactly one owner module (§4.2, §6.6). Two sources of truth make the same artifact differently (R-09).
- Skills and rules are easy to add and hard to prove. Only those with proven effect stay (§11.5, R-12).
- External Skill packs are never installed as-is. They go through the config audit (D-04).

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Manifest registration, semantic checks, lifecycle commands | Manifest JSON Schema (DS-05) |
| `module`, `module_enablement`, `module_owns`, `module_dependency` tables | Module content (DS-21) |
| Skill bundle folders for `--plugin-dir` and `--agents` JSON | Session runs (DS-12) |
| Config audit rules and PR judgment | Merge gate execution (DS-14) |
| Eval set format, runner, comparison, merge block judgment | Content of the 30 fixed tasks (grown from the 10 in the DS-05 baseline) |
| | Company module panels (Phase 2) |

## 4. Structure

```mermaid
flowchart LR
  MY[modules/*/*/module.yaml] --> REG[Registry<br/>schema and semantic checks]
  REG -->|passes| DB[(module tables)]
  DB --> PLG[Per-task plugin folder<br/>agents JSON]
  DB --> WF[Workflow lookup<br/>DS-11]
  PR[PR diff] --> AUD[Config audit]
  AUD -->|risky| GATE[Merge gate<br/>DS-14]
  CH[Harness and Skill changes] --> EVM[Eval manager]
  EVM -->|score drop| GATE
```

## 5. Decisions and Alternatives

### 5.1 Registration Checks

`fw module add <path>` checks these in order.

| Order | Check | Failure code |
|---|---|---|
| 1 | Schema (DS-05 `module.schema.json`) | `REG-SCHEMA` |
| 2 | `layer` is company, project, or memory. The `id` prefix matches `layer` (`project.planning`) | `REG-LAYER` |
| 3 | All referenced files (`agents/*.yaml`, `skills/*/SKILL.md`, `workflows/*.yaml`, `templates/*`, `evals/*.yaml`) exist, and executables match the manifest hashes (§6.7.4) | `REG-FILES` |
| 4 | Role specs and Workflows pass schema and semantic checks (DS-05 section 5.5, Appendix D.8) | `REG-WORKFLOW` |
| 5 | `owns` patterns do not overlap those of other registered modules | `REG-OWNS` |
| 6 | Making and reviewing roles do not overlap (§6.8.3 rule 1, Appendix D.6 `makers` and `reviewers`) | `REG-SELFREVIEW` |
| 7 | All `depends_on` modules are registered and there are no cycles | `REG-DEPS` |
| 8 | MCP profile names are on the §6.7.3 list. No remote-write MCPs (§6.7.3 rule 1) | `REG-MCP` |
| 9 | Passes the config audit (section 5.4) | `REG-AUDIT` |

**`owns` overlap judgment:** Patterns are repository-relative globs. Two patterns overlap if both accept at least one common path. Exact judgment would turn both globs into regular languages and check whether the intersection is empty. That is complex, so Phase 1 uses a conservative rule: two patterns overlap if the fixed prefix of one (up to its first wildcard) is a prefix of the other. False positives (patterns that do not truly overlap) are solved by writing more specific patterns.

| Alternative | Why not |
|---|---|
| Detect ownership conflicts at run time | By then two sources of truth already exist |
| Exact glob intersection | Too complex for Phase 1. The conservative rule is enough |

### 5.2 Lifecycle (§7.2)

| Command | Action | Condition |
|---|---|---|
| `fw module add <path>` | `installed` | Passes section 5.1 |
| `fw module enable <id> [--project <p>]` | Turn on `module_enablement`. The first time, `enabled` | Required dependencies are enabled in the same scope |
| `fw module disable <id> [--project <p>]` | Stop running tasks first (`fw task stop`), then release agents, Skills, and Hooks | No other enabled module depends on it (PL-04). Shows the dependents |
| `fw module remove <id>` | Remove code; move artifacts and Memory to an archive folder | `disabled` or `installed` |
| `fw module upgrade <id> <path>` | Register the new version | `policy.change` approval (L3). Running sessions keep their starting version (§11.3 rule 1) |
| `fw module list` | Status, version, enablement per scope | - |

- When the owner module is disabled, its artifacts become read-only. Other modules do not edit them instead (§7.2 rule 6). Implementation: the `owns` patterns are added as write denies in the task's change scope check.
- Core Services do not follow this lifecycle (§7.2 rule 7).
- Enabling or disabling a module requires redeploying the Hook slot bundle build (DS-03 section 5.7). Phase 1 has no modules using slots, so only whether a redeploy is needed is shown.

### 5.3 Session Bundle Creation

The Registry creates these for each task before DS-12 opens the session (§5.7 rule 3).

- `$TASK_RUN/plugins/<module-id>/`: copies only that task's module Skills. The head of each Skill shows only the name and a short description (§8.11.3 rule 3).
- `--agents` JSON: holds only the task's one role spec (and subagents the Workflow allows).
- MCP settings: builds `mcp.json` from the profile and the server lock list (§6.7.3 rule 3). If it exceeds 9 servers, 80 tools, or 12,000 tokens of descriptions (3,000 for implementation profiles), the session does not start (§6.7.3 rule 2).

### 5.4 Config Audit

Looks for changes to these paths and contents in a PR diff. Any hit is a "risky settings change."

| Rule ID | Target | Risk signal |
|---|---|---|
| `AUD-HOOK` | `apps/hook-entry/**`, `policies/**`, `.claude/hooks/**`, `hooks` in settings files | Any change. Flagged extra: Hook output with `permissionDecision: "allow"`, `updatedPermissions`, or `updatedInput`; remote content run by a shell; environment variables used with a network command; `Stop` forcing the session to continue |
| `AUD-PERM` | Role spec `tools`, `write_paths`, `max_risk`; profiles | Wider rights (added tools, wider paths, higher risk cap) |
| `AUD-MCP` | MCP lock list, profile servers, `.mcp.json`, `.claude/mcp.json` | Added servers, version changes, remote-write tools. Flagged extra: URL transport (`http`, `sse`), `npx` or `uvx` without a pinned version, `enableAllProjectMcpServers` |
| `AUD-HARNESS` | `AGENTS.md` and `CLAUDE.md` at any depth, `.claude/**` (`commands`, `rules`, and others), inline settings generation code | Any change. Phrases in instructions like "ignore," "permission," or "without approval" are flagged extra |
| `AUD-SETTINGS` | `.claude/settings*.json`, output of the inline settings generation code | `defaultMode` set to `bypassPermissions` or `auto`; `env` changing the model address, a proxy, or `NODE_OPTIONS`; helper keys that run commands (`apiKeyHelper` and others); `allowUnsandboxedCommands: true`; `excludedCommands`; `filesystem.disabled`; an allowlist wildcard; `disableAllHooks: true` |
| `AUD-SKILL` | `SKILL.md` at any depth, `.claude/skills/**`, `.claude/commands/**` | Dynamic shell runs (``!`command` ``, ```` ```! ```` blocks); `Bash`, `Bash(*)`, shell, or network tools in `allowed-tools`; `hooks` in frontmatter |
| `AUD-AGENT` | `.claude/agents/**`, module agent definitions | `permissionMode` set to `bypassPermissions`; an `mcp__*` wildcard in `tools`; `hooks` or `mcpServers` in frontmatter |
| `AUD-SECRET` | All targets above | Keys or tokens written in setting values (the scanner in DS-15 section 5.4) |
| `AUD-CI` | `.github/workflows/**`, external Actions | Actions not pinned to a SHA, `pull_request_target`, raised write permissions (§5.6.1 rule 7) |
| `AUD-DESTRUCT` | Scripts, `package.json` scripts | `rm -rf /`, `git push --force`, package publishing, added install scripts |
| `AUD-TELEMETRY` | Borrowed Skills | Remote sending code (§11.5 rule 5) |
| `AUD-VENDOR` | `vendor/skills/**` | A commit not in `skills.lock`, files other than instructions and reference documents (executables, Hooks, install scripts, `package.json`), no license file, no source in `NOTICE` |

- The result is a per-PR `audit.json` (rule ID, file, evidence). A risky settings change is the same as DS-11's decision request condition 6. Outside the design's `self_mod_paths`, the Executor gate requires `design.approve` for each change (DS-14 section 5.3, D-24).
- Judgment uses deterministic rules. Model review is done separately by R2 cross review.
- **W0-3 result (OQ-01):** `AUD-SETTINGS`, `AUD-SKILL`, `AUD-AGENT`, `AUD-SECRET`, and the extra flags of `AUD-HOOK` and `AUD-MCP` are borrowed from AgentShield's rules (b0891303, MIT). Only the meaning of the rules is carried over, not code. The evidence is `docs/evaluations/W0-3-external-tools.md`.
  - The previous table did not look at the paths of 9 of 16 risky cases (`.claude/settings.json`, `.claude/agents/`, `.mcp.json`).
  - That case set (X-01–16 and B-01–04 in `tools/verify/external/cases.mjs`) is the test input for PL-05. Every X must be flagged; no B may get an extra flag.
  - Not borrowed: "no defensive wording" (`prompt-defense-missing-*`; false positives on 3 of 4 harmless controls), advice to add Bash prefix deny rules (easily bypassed by encoding, W0-2 U-01), and "all mutable tools allowed" (implementation agents need them).

| Alternative | Why not |
|---|---|
| Use an external audit tool such as AgentShield as-is | D-04. Run for real in W0-3: false positives on 3 of 4 harmless controls, and it does not read the standard Skill layout (`skills/<name>/SKILL.md`). It needs 62 npm dependencies. Only rules are borrowed |
| Let a model judge settings risk | The same input gives different results. Weak against injection |

### 5.5 Eval Manager

W1-19 builds the manager in this section in Phase 2 (plan Appendix F.1 rule 13). Phase 1 also uses the task format. Phase 1 runs it with the W0-15 `evals/baseline` runner (DS-21 section 5.6).

**Eval set format** (`evals/<set>/<task>.yaml`):

```yaml
schema: 1
id: prd-required-fields
target: { kind: skill, ref: project.planning/write-prd }
input: { files: [fixtures/idea.md], prompt: "Write a PRD from this idea" }
checks:
  - kind: file_exists      # Phase 1 uses deterministic checks only
    path: out/prd.md
  - kind: markdown_sections
    path: out/prd.md
    required: ["Problem", "Target users", "Goals and metrics", "Scope and non-scope", "Acceptance criteria"]
  - kind: command
    cmd: ["fw", "lint", "docs", "out/prd.md"]
runs: 3                    # §15.2 rule 5
budget_tokens: 60000
```

- Runs: for each task, open a new session 3 times through DS-12's run path. Run the baseline (before the change) and the candidate (after) on the same tasks. When deciding whether to adopt a Skill or rule, also run a no-harness baseline (empty `AGENTS.md`) (§11.5 rule 1).
- Score: per-task pass rate (passed runs ÷ 3). The set score is the average of task scores.
- `target.kind` may be `rule` as well as `skill`. A `rule` points at one default behavior rule in `AGENTS.md` (`ref: "AGENTS.md#<rule name>"`, W0-15).
- `budget_tokens` is compared with the sum of new tokens (input, output, cache creation). Cache reads are left out. In the W0-15 measurement, cache reads were about 93% of all tokens, mostly the system prompt read again on each turn.
- Merge judgment:
  - Candidate score < baseline score − 0.05 → blocked (`EVAL-REGRESS`).
  - Candidate tokens > baseline × 1.2 → blocked (`EVAL-COST`, the same threshold as §10.12 rule 6).
  - Inside both → pass. The result notes that 30 tasks find only large regressions (§15.2 rule 5).
- Eval runs use usage. They run only on PRs changing the harness, Skills, or instructions. If the usage step is `no_new_loop` or higher, they are deferred and the PR waits.

### 5.6 Borrowed Skill Intake (§11.5.1, D-04, D-26)

1. `vendor/skills.lock` records, per Skill, the source repository, pinned commit, the list of taken files with SHA-256, and the license.
2. `fw skill vendor <name>` downloads only the files of that commit into `vendor/skills/<name>/`. It takes only instructions (`SKILL.md`, `*.md`) and reference documents. It does not take Hooks, executables, install scripts, or package settings.
3. The config audit `AUD-VENDOR` compares the lock file with the actual files. Differences block the merge.
4. Module manifests point to borrowed Skills as `skills: [{ vendor: humanizer }]`. The session bundle (section 5.3) copies only the Skills assigned to that role.
5. The eval manager (section 5.5) decides adoption and retention. It compares runs with and without the Skill on the same tasks, and reports `regress` if the score does not rise.
6. An update is a PR that changes the lock file to a new pinned commit. It is R2 and goes through the config audit and evals again.

| Borrowed Skill | License | Attribution |
|---|---|---|
| humanizer | MIT | `vendor/skills/humanizer/LICENSE`, `NOTICE` |
| ponytail | MIT | `vendor/skills/ponytail/LICENSE`, `NOTICE` |
| unslop | CC BY 4.0 | `vendor/skills/unslop/LICENSE`, and in `NOTICE` the author (Damir Sokolovsky) and source link. Changed parts are marked as changed |

## 6. Data Model

Adds to the `module*` tables in Appendix D.2.

| Table | Fields |
|---|---|
| `module.files_json` | Referenced files and hashes |
| `config_audit` | `id`, `pr`, `head_sha`, `findings_json`, `risky` (0·1), `at` |
| `eval_run` | `id`, `set_id`, `task_id`, `variant` (baseline·candidate·no_harness), `run_no`, `passed`, `tokens`, `head_sha`, `at` |
| `eval_verdict` | `pr`, `head_sha`, `baseline_score`, `candidate_score`, `token_ratio`, `decision` (pass·regress·cost), `at` |

## 7. Interface Signatures

```ts
// packages/registry/src/index.ts
export function registerModule(path: string, ctx: RegistryContext): Result<ModuleId, RegCode>;
export function ownsOverlap(a: string, b: string): boolean;                        // conservative prefix rule
export function enableModule(id: ModuleId, scope: Scope): Result<void>;
export function disableModule(id: ModuleId, scope: Scope): Result<{ dependents: ModuleId[] }>;
export function sessionBundle(task: TaskView): Result<{ pluginDir: string; agentsJson: string; mcpJson: string }>;
export function workflowOf(moduleId: ModuleId, workflowId: string): Result<Workflow>;

// packages/core-services/config-audit/src/index.ts
export function auditDiff(files: DiffFile[]): AuditReport;                          // pure function

// packages/core-services/eval/src/index.ts
export function runEvalSet(set: EvalSet, variant: Variant, runner: SessionRunner): Promise<Result<SetScore>>;
export function judge(baseline: SetScore, candidate: SetScore): EvalDecision;       // pure function
```

## 8. Error Handling

| Situation | Behavior |
|---|---|
| Registration check fails | First failure code and location. No partial registration (transaction) |
| Dependents exist for the module being disabled | Rejected with the dependent list (PL-04) |
| Session bundle caps exceeded | Session start refused, `FW-E-POLICY` |
| Usage step rises during an eval run | Remaining runs cancelled; judgment deferred |
| Eval task file error | Set run refused |

## 9. Security Considerations

1. Module files are in the public repository. Prompts and policies must be safe even when public (§5.6.2 rule 3).
2. Executable hash checks block changes after registration. Changes go through `upgrade` and approval.
3. The config audit "flags" risks; the merge gate blocks them. The audit rule files themselves are R2.
4. Eval task inputs are fixed files. They never read external content.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| PL-04 | Two modules `owns` `docs/prd/*.md` and `docs/prd/**`. Disable a module an enabled module depends on | Registration rejected with `REG-OWNS`. Disable rejected with the dependent list |
| PL-05 | Add `Bash` to a role spec, add an MCP server, a `pull_request_target` workflow, an Action not pinned to a SHA | Each judged risky; merge blocked |
| PL-08 | Baseline 0.90, candidate 0.80 / baseline 0.90, candidate 0.88 with 1.3× tokens | `regress` / `cost` |
| B-02 | The same role in both `makers` and `reviewers` | `REG-SELFREVIEW` |
| Extra-1 | `enable` while a dependency is disabled | Rejected |
| Extra-2 | Start a session after changing one byte of an executable | `REG-FILES` |
| Extra-3 | 3,500 tokens of tool descriptions in an implementation profile | Session start refused |
| PL-12 | After disabling an enabled module, a task and session start that call its roles, Skills, Hooks, and Workflows | Running tasks stop first; then 0 calls; no files of that module in the bundle |
| Extra-4 | Add a `hooks/` folder to `vendor/skills/ponytail/`; a hash that differs from the lock file | `AUD-VENDOR`, merge blocked |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/registry/src/{register,owns,lifecycle,bundle,workflow}.ts` | Registry |
| `packages/core-services/config-audit/src/{rules,audit}.ts` | Config audit |
| `vendor/skills.lock`, `vendor/skills/**`, `apps/cli/src/skill/**` | Borrowed Skill intake |
| `packages/core-services/eval/src/{runner,score,judge}.ts` | Eval manager |
| `apps/cli/src/module/**`, `apps/cli/src/eval/**` | Commands |
| `packages/db/migrations/00xx_registry.sql` | Tables |
| `evals/**` | Eval sets (starting from the 10 baseline tasks) |
| `packages/registry/test/**`, `packages/core-services/*/test/**` | Section 10 |

**Allowed directories:** `packages/registry/`, `packages/core-services/config-audit/`, `packages/core-services/eval/`, `apps/cli/src/module/`, `apps/cli/src/eval/`, `apps/cli/src/skill/`, `packages/db/migrations/`, `evals/`, `vendor/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Registration checks and tables | → verify: PL-04 (registration), B-02, Extra-2 |
| 2. Lifecycle commands | → verify: PL-04 (disable), PL-12, Extra-1 |
| 3. Session bundle creation | → verify: Extra-3; the bundle has only that task's role and Skills |
| 4. Config audit | → verify: PL-05 |
| 5. Eval runner and judgment (W1-19 in Phase 2) | → verify: PL-08; 3 runs of the 10 baseline tasks recorded |
| 6. Borrowed Skill intake | → verify: Extra-4; lock files for the three Skills and with/without eval comparison records |

## 13. Do Not

1. No "development mode" that skips registration checks.
2. Do not let modules turn off or replace Core Services.
3. Do not leave the config audit to model judgment.
4. Do not pass a harness change whose eval score dropped as "a small difference." Changing the threshold (0.05) is an R2 change.

## 14. Consequences

- **Gains:** Modules are added and removed without core changes. Two sources of truth and self-review are blocked at registration. Harness changes are measured.
- **Costs:** The conservative `owns` rule gives false positives. Evals use usage.
- **Revisit when:** `owns` false positives exceed 3 a month (implement exact glob intersection), or evals use more than 10% of weekly usage.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Are there rules to borrow from external config audit tools (AgentShield etc.)? | Resolved (W0-3): yes. `AUD-SETTINGS`, `AUD-SKILL`, `AUD-AGENT`, `AUD-SECRET`, and the extra flags in section 5.4 | W0-3 |
| OQ-02 | Is the variance of 3 eval runs larger than the 0.05 threshold? | Partial answer (W0-15): with 10 tasks, the set score ranges 0.10 between run numbers, more than 0.05 (`evals/baseline/results.md`). Measure again with 30 tasks | W0-15, W1-19 |

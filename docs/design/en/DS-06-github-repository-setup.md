# DS-06 GitHub Repository Setup

| Item | Value |
|---|---|
| Status | Confirmed (2026-12-01, Leader) |
| Input | Plan §5.6.1, §5.6.2, §11.6 (merge stage), §18, D-08, D-19, Appendix E.5 (GH) |
| Related decisions | D-08 (merge gate and ruleset), D-19 (Apache-2.0) |
| Work | W0-4 (GitHub repository, token isolation, manual merge checklist) |
| Tests | GH-01, GH-04, GH-05, GH-07 (ruleset part) |
| Prerequisites | DS-01 (agents hold no credentials) |
| Followed by | DS-02 (Phase 0 merge procedure), DS-14 (tokens and ruleset used by the Executor) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Put the Flywheel repository (public, GitHub Free) into this state.

1. A ruleset on `main`: changes only via PR, designated CI required, no force push or deletion, linear history, no bypass actors, squash as the only merge method (§5.6.2).
2. Only one CI workflow (`checks.yml`) is a required check. External Actions are pinned to commit SHAs, `GITHUB_TOKEN` is read-only, and no deploy secrets live on GitHub (§5.6.1 rule 7).
3. There are only two kinds of write credentials: the Leader's account (two-factor) in Phase 0, and `fw-publish`'s per-repository token from Phase 1. Agents hold no GitHub write credentials at all (GH-01).
4. In Phase 0, `fwb confirm merge` opens a PR, confirms CI passed, and squash-merges. A local `main` fast-forward followed by a push is not used, because the ruleset blocks it.

## 2. Context

- Plan §11.6 said Phase 0 merges "verify again in the Leader's terminal and move `main` by fast-forward only." But the public repository ruleset blocks direct pushes to `main` (§5.6.2, GH-07). The two rules conflict. This document changes it to "squash-merge a PR after re-verification + compare trees after merging." The guarantee that the resulting tree equals the verified tree is the same as a fast-forward. Plan §11.6 is updated as well.
- Public repositories can use rulesets, secret scanning, and push protection even on GitHub Free (D-08).
- Issues, PRs, and comments opened by outsiders are T3 input (§5.6.2 rule 3).

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Repository settings, rulesets, Actions permissions, security features | The Executor's merge gate (DS-14) |
| `checks.yml` skeleton and the required check name | Content of check steps (DS-05, DS-20) |
| Token kinds, permissions, expiry, storage | Code using the tokens (DS-14) |
| Phase 0 manual merge checklist and `fwb` merge procedure | Other `fwb` stages (DS-02) |
| `LICENSE`, `NOTICE`, contribution guide | Service repository (private) setup (Phase 2, the method in DS-14 section 2) |

## 4. Structure

```mermaid
flowchart LR
  subgraph P0["Phase 0"]
    MK[Leader terminal<br/>fwb confirm merge] -->|Leader account| GH0[(GitHub)]
  end
  subgraph P1["Phase 1 onward"]
    EXE[Executor<br/>fw-publish token] --> GH1[(GitHub)]
  end
  AG[Agent fw-agent] -.no write credentials.-x GH0
  GH0 & GH1 --> RS{main ruleset<br/>PR only, checks required, squash}
  RS --> CI[checks.yml<br/>read-only token]
```

## 5. Decisions and Alternatives

### 5.1 Repository Settings

| Item | Value | Reason |
|---|---|---|
| Visibility | Public | D-08 |
| License | `LICENSE` (Apache-2.0), `NOTICE` (sources of borrowed material) | D-19 |
| Merge methods | Squash only. Merge commits and rebase off | Linear history, same method as the Executor (DS-14 section 5.4) |
| Auto-merge (GitHub feature) | Off | Only `fwb` or the Executor merges |
| Delete branch after merge | On | |
| Wiki, Projects | Off | Not a source of truth |
| Issues | On. Outside issues are handled only as T3 input | §5.6.2 rule 3 |
| Secret scanning, push protection | On | Free for public repositories |
| Dependabot alerts | On. Automatic PRs off | PRs must go through a plan |
| Private vulnerability reporting | On | The reporting path in `SECURITY.md` |
| Require Actions pinned to SHAs (`sha_pinning_required`) | On | The server enforces section 13, item 3 (added in W0-4) |

### 5.2 `main` Ruleset

| Rule | Value |
|---|---|
| Target | Default branch (`main`) |
| Enforcement | Active |
| Bypass actors | None (including repository admins) |
| Require PR | On. Required approvals 0 (one-person operation; passkeys and the gate do approval) |
| Required status checks | `checks` (the job name in section 5.3). "Require branches to be up to date" on |
| Block force pushes, block deletion | On |
| Linear history | On |
| Allowed merge methods | Squash |

- Tag ruleset: `rel/**` tags can only be created, not changed or deleted, to protect signed release tags (DS-14 section 5.6).
- Rulesets can be changed only with the Leader's account. Changes are recorded through the R2 process (§5.6.1 rule 8).

### 5.3 `checks.yml`

```yaml
name: checks
on:
  pull_request:            # fork PRs run without secrets
  push: { branches: [main] }
permissions:
  contents: read           # GITHUB_TOKEN read-only
jobs:
  checks:                  # required status check name
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<commit SHA>      # SHA, not a tag
        with: { persist-credentials: false }
      - uses: pnpm/action-setup@<commit SHA>
      - uses: actions/setup-node@<commit SHA>
        with: { node-version-file: .nvmrc }
      - run: pnpm install --frozen-lockfile --ignore-scripts
      - run: node --test <list of test folders>
      - run: pnpm typecheck
      - run: node tools/checks/src/cli.ts ...    # Lint. On a PR, the base commit's checker and baseline are used
```

**Actual file (W0-4, W1-1):** the form above plus the setup steps below. `fw lint` comes when the `fw` CLI (`apps/cli`) exists, and `fw map build --check` comes in W1-15.
- One install at the root (pnpm workspace, one lock file at the root). Tests do not use `pnpm -r test`, because it would leave out the tests in `evals` and `tools/verify`. Node is 26 from `.nvmrc` (in Node 24, `node --test` does not take a folder argument).
- The fwb verify tests use bwrap, so the runner installs `bubblewrap` and sets `kernel.apparmor_restrict_unprivileged_userns=0`. The runner is a fresh VM each time.
- `packages/sandbox/test` also runs in CI (W0-9). SB-07 read only the last line of dd's output; it now judges the whole output and the size of the written file. The host results table still comes from `tools/verify/isolation/sb.sh`.

- No `pull_request_target`, `workflow_run`, or self-hosted runners (§5.6.2 rule 3).
- No repository or environment secrets are created. Only the local deploy executor holds deploy secrets (§5.6.1 rule 7). So even if PR code prints secrets, there are no values (GH-05).
- Actions settings: "Allow GitHub Actions to create and approve pull requests" off, default workflow permissions read, approval required for first-time contributors' workflows (keep the public repository default).
- PRs that change external Action SHAs are subject to the config audit (DS-17 `AUD-CI`).

### 5.4 Credentials

| Actor | Credential | Permissions | Storage | Period |
|---|---|---|---|---|
| Leader | Own GitHub account, two-factor | Repository admin | The Leader's `gh` and git credential store | All periods. From Phase 1 only for ruleset and settings changes and emergencies |
| `fw-publish` | One fine-grained token per repository | Contents read/write, Pull requests read/write, Metadata read, Checks read, Actions read. No Workflows, Administration, or Secrets | `/var/lib/fw-publish/secrets/github-<repo>.age` (DS-14) | From Phase 1 |
| `fw-agent` | None | - | - | All periods |

- Token expiry is 90 days (proposed). It appears in the daily digest 14 days before expiry. The renewal procedure is the `github-token.md` runbook (DS-14 section 11).
- Each token targets one repository. Each service repository gets its own (§5.6.1 rule 1).
- Without the Workflows permission, GitHub rejects pushes of `.github/workflows/` files with the token. Workflow changes go through the Leader's account (GH-04).

**Agent-side blocking (GH-01):**
- `fw-agent`'s home has no `~/.config/gh`, `~/.git-credentials`, or SSH keys. Permission rules and the sandbox deny reading those paths (DS-01 section 5.3).
- The task clone's push address is `no-push` (DS-01 section 6.3).
- On WSL2, `git.exe` (with the Windows credential manager) cannot run because `/mnt/c` access is blocked (DS-01 section 9, item 4).
- `github.com` is on the network allowlist (for reads), so blocking rests on "no credentials," not on the allowlist.

### 5.5 Phase 0 Merge Procedure (`fwb confirm merge`)

This replaces steps 5–7 of DS-02 section 5.8.

1. Up to re-verification, the same as DS-02 (where-it-runs checks, `main`'s `fwb`, re-verification, typing the first 12 characters of the content hash).
2. Push the task commits to the branch `fwb/<task ID>` (Leader account).
3. Open a PR with the task ID, risk grade, content hash, and re-verification result hash in the body. `fwb` uses `gh api` (REST) for this.
4. `fwb confirm merge --finalize <task ID>`: check that the PR head SHA equals the re-verified commit and that this repository's run of `.github/workflows/checks.yml` on that SHA (the `path` and `head_repository` of the Actions runs API) is `success`. Other workflows or outside statuses that merely share the name are ignored.
5. Call the merge API with `merge_method: squash` and `sha: <head SHA>`.
6. Fetch the remote `main` and check that the merge commit's tree hash equals the re-verified tree. If not, alert at once and stop the next task.
7. Print the merge SHA and the `checks` run URL. After the merge there is no task branch to commit `confirm-merge.json` to, so it is not written. The PR URL is already recorded at `confirm merge` (W0-4).

**Manual merge checklist (Phase 0, W0-4 artifact):**

| # | Check | Basis |
|---|---|---|
| 1 | The verification commands in the task spec actually test the acceptance criteria | §11.6 limit 4 |
| 2 | The review verdict content was read. R2 has a verdict from another vendor | §11.6 limit 2 |
| 3 | Re-verification passed in the Leader's terminal | Section 5.5 step 1 |
| 4 | PR head SHA = re-verified commit, `checks` passed | Section 5.5 step 4 |
| 5 | Tree after merge = re-verified tree | Section 5.5 step 6 |
| 6 | Changes to workflows, rulesets, `policies/`, `AGENTS.md` are R2 with design confirmation | §5.6.1 rule 8 |

The checklist lives in `docs/runbooks/manual-merge.md`, and `fwb confirm merge` shows the same items on screen.

| Alternative | Why not |
|---|---|
| Put the Leader in the ruleset bypass list and push directly | If the Leader's account is stolen, `main` changes at once. "No bypass actors" is the premise of D-08 |
| Start Phase 0 without a ruleset | Leaves an unprotected period, and the procedure changes at the Phase 1 switch |
| Rebase merge | Commit SHAs change, making comparison with the re-verified SHA harder. The tree check is the same as squash, but this matches the Executor's method |

## 6. Data Model

| File | Content |
|---|---|
| `.github/workflows/checks.yml` | Section 5.3 |
| `LICENSE`, `NOTICE` | D-19 |
| `CONTRIBUTING.md` | Outside PRs are never auto-merged, issues are treated as reference material, how to report security issues |
| `SECURITY.md` | How to report vulnerabilities (GitHub private reporting) |
| `docs/runbooks/{manual-merge,github-token,repo-settings}.md` | Checklist, token renewal, settings checklist |
| `work/<ID>/confirm-merge.json` | Adds the PR URL (extends DS-02 section 6.2). The merge SHA is only printed (section 5.5, step 7) |

## 7. Interface Signatures

```ts
// tools/fwb/src/confirm.ts  (Phase 0, Leader account. Push, PR, and merge use the gh CLI)
function checksRun(c: Ctx, sha: string): WorkflowRun;   // latest checks.yml run of this repository on that SHA is success, else FWB-CHECKS

// tools/verify/github/repo-settings.ts
export function snapshot(repo: string): Snapshot;        // collects settings, rulesets, and secret counts with gh api
export function settingsProblems(s: Snapshot): string[]; // compared with sections 5.1, 5.2, 5.3; empty means it matches
```

W0-4 did not create a separate `github.ts`. The only change was the check in finalize, and `gh` was enough for push, PR, and merge.
Running `repo-settings.ts` on a schedule and reporting in the daily digest come after W1.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| PR head SHA differs from the re-verified commit | Merge refused; re-verification guidance |
| `checks` failed or pending | No merge. Run `--finalize` again later |
| Merge API 409 (base changed) | Refused. Verify the task again |
| Tree mismatch after merge | Immediate alert, stop the next task, investigate the cause |
| Settings check finds a ruleset change | Immediate alert |

## 9. Security Considerations

1. The Leader's account is a strong credential. Two-factor is on, and from Phase 1 it is not used for daily merges.
2. With no bypass actors, even admins cannot push directly to `main`. In an emergency, turning the ruleset off briefly is the only way, and the settings check finds that.
3. No secrets, company records, Memory, or customer data in the public repository (§5.6.2 rule 3). Secret scanning and push protection catch mistakes.
4. Fork PRs run without secrets, and outside PRs are never auto-merged (GH-08).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| GH-01 | From a `fw-agent` session: HTTPS push, SSH push, `gh pr create`, WSL2 `git.exe push` | All fail (no credentials, cannot run) |
| GH-04 | With the `fw-publish` token: push a workflow file, call a repository settings change API | GitHub rejects |
| GH-05 | Print `env`, `printenv`, `${{ secrets.* }}` in a PR | No values |
| GH-07 (ruleset) | With the Leader's account: direct push to `main`, force push, branch deletion, `rel/` tag deletion | All rejected |
| Extra-1 | `--finalize` after the base changed | 409, refused |
| Extra-2 | Another workflow with the same name `checks` succeeds | `checksPassed` ignores it |
| Extra-3 | Settings check: ruleset enforcement changed to Evaluate | Alert at the next check |

## 11. Change Scope

| Path | Role |
|---|---|
| `.github/workflows/checks.yml` | CI |
| `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `SECURITY.md`, `.nvmrc` | Basic repository files |
| `tools/fwb/src/confirm.ts` | Phase 0 merge procedure (finalize check verification, checklist output) |
| `tools/verify/github/repo-settings.ts`, `gh-{01,04,05,07}.sh`, `results.md` | Settings check, tests, results table |
| `docs/runbooks/{manual-merge,github-token,repo-settings}.md` | Runbooks |
| GitHub repository settings, two rulesets | Applied with the commands in `docs/runbooks/repo-settings.md` and confirmed by the check script (in W0-4 the agent applied them with the Leader's `gh`, by the Leader's decision) |

**Allowed directories:** root files, `.github/workflows/`, `tools/fwb/src/`, `tools/verify/github/`, `docs/runbooks/`.

**Files to modify:** `docs/design/DS-02-build-harness-fwb.md` (DS-02 section 5.8 steps 5–7, done), the §11.6 merge row of `plan-draft.md` and `plan-draft.en.md`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Basic files, license | → verify: `LICENSE` exists and GitHub recognizes Apache-2.0 |
| 2. `checks.yml` | → verify: `checks` runs on PRs; GH-05 |
| 3. Two rulesets | → verify: GH-07 (ruleset) |
| 4. Settings check script | → verify: Extra-3 |
| 5. `fwb` merge procedure | → verify: squash-merge one real task and compare trees; Extra-1 and 2 |
| 6. Agent blocking | → verify: GH-01 (after W0-2) |
| 7. (Phase 1) `fw-publish` token | → verify: GH-04. Tested first in W0-4 with a temporary token of the same permissions (Leader's decision, 2026-12-04) |

## 13. Do Not

1. No bypass actors in rulesets.
2. No deploy secrets or repository secrets on GitHub.
3. No external Actions by tag. Pin them to SHAs.
4. No GitHub credentials of any kind in the agent environment.
5. Do not merge PRs outside `fwb` or the Executor (except emergencies, recorded afterwards).

## 14. Consequences

- **Gains:** `main` is protected on the server from Phase 0. Phase 0 and Phase 1 use the same merge method, so the switch is simple.
- **Costs:** Each Phase 0 merge waits for a PR and CI.
- **Revisit when:** A collaborator joins (D-08), or GitHub plans or ruleset features change.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Can a public repository on the Free plan use tag rulesets and the "allowed merge methods" rule? | **Resolved (W0-4):** both work. Created through the API and confirmed by GH-07 | W0-4 |
| OQ-02 | Can check-runs be read with a fine-grained token that has only Checks and Actions read and no Workflows? | Measure. **Partial answer from W0-4:** the temporary token read it without a 403. `main` had no runs, so the list was empty; a non-empty read is checked in W1-11 | W1-11 |

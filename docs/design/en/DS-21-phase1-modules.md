# DS-21 The Eight Phase 1 Modules

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §6.1, §6.2, §6.6, §6.7, §6.8.3, §7.1, §9.4, §11.4, §11.5.1, §19.2, §20 (Phase 1), Appendix D.8, F.3 (minimal module composition) |
| Related decisions | D-11, D-23, D-25, D-26 |
| Work | W1-9, PR 19 |
| Tests | Phase 1 gate (3 real features, 1 plan to the end), B-02, S-01, NFR-10 |
| Prerequisites | DS-11 (Workflow execution). Registration is DS-17; review is DS-13 |
| Followed by | Phase 2 modules (UI/UX, App, DBA, DevOps, Business, Branding, Legal & Privacy, Release, AI Features) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Phase 1 has eight modules: PM, Planning, Architecture, Server, Frontend, QA, Security, and Finance. Each module has a manifest, role specs, Skills, templates, and at least one eval (Appendix F.3). The modules form one flow.

```mermaid
flowchart LR
  REQ[Leader request] --> PRD[Planning: PRD<br/>prd.approve L2]
  PRD --> ADR[Architecture: ADR and Spec<br/>design.approve L3]
  ADR --> PLAN[PM: work plan<br/>plan.approve L3]
  PLAN --> DEV[Server and Frontend: build]
  DEV --> CHK[Checks<br/>including security scanners]
  CHK --> QA[QA: acceptance tests]
  QA --> REV[Cross review<br/>platform]
  REV --> MRG[Auto-merge]
  MRG --> FIN[Finance: usage report]
```

## 2. Context

- Phase 1 gate: three real features go PRD → ADR/Spec → build → QA verification → ready to merge. One plan (3+ tasks) runs to the end after approval with no Leader merge intervention (§20).
- The Phase 1 target repository is Flywheel itself (§20 rule 2), a TypeScript monorepo.
- Cross review is not a module role but the review step of the flow (§6.7). The review step of Workflows uses the platform role `platform.reviewer`.
- The role that made an artifact does not review it (§6.8.3 rule 1).

## 3. Scope

| In scope | Out of scope |
|---|---|
| Manifests, roles, Workflows, Skills, templates, evals of the 8 modules | The other 16 modules (Phase 2 onward; only manifests and empty shells — R-01) |
| Ownership boundaries between modules (`owns`) | Company-scope records of Company modules (`company.db`, Phase 2) |
| Extended Workflow step kinds (`run: script`) | Design system, UI/UX gates (Phase 2) |

## 4. Structure

```text
modules/
├── project/
│   ├── pm/            module.yaml, agents/pm.yaml, workflows/plan.yaml, skills/write-plan/, templates/plan.yaml, evals/
│   ├── planning/      … agents/planner.yaml, workflows/prd.yaml, skills/idea-to-prd/, templates/prd.md
│   ├── architecture/  … agents/architect.yaml, workflows/adr-spec.yaml, skills/write-adr/, write-spec/, templates/adr.md, spec.md
│   ├── server/        … agents/server.developer.yaml, workflows/feature.yaml, skills/scaffold-service/
│   ├── frontend/      … agents/frontend.developer.yaml, workflows/feature.yaml
│   └── qa/            … agents/qa.yaml, workflows/acceptance.yaml, skills/acceptance-tests/
└── company/
    ├── security/      … agents/security.reviewer.yaml, workflows/threat-model.yaml, scanners/, skills/pre-deploy-security/
    └── finance/       … workflows/usage-report.yaml, scripts/usage-report.ts (no model)
```

## 5. Decisions and Alternatives

### 5.1 Composition per Module

| Module | Role (model tier, profile, max risk) | Workflow | Skill | Artifacts (`owns`) | HITL |
|---|---|---|---|---|---|
| PM (`project.pm`) | `pm` (frontier, planning, R0) | `plan`: artifact task (DS-11 section 5.10). Plan file → check and register → Planning and Architecture review → `plan.approve` → merge | `write-plan`, `humanizer` (borrowed) | `docs/plans/**`, `docs/status/**`, `docs/decisions/**` | `plan.approve` L3 |
| Planning (`project.planning`) | `planner` (frontier, planning, R0) | `prd`: draft → sentence polish → template and document checks → `prd.approve` → merge | `idea-to-prd`, `humanizer` (borrowed) | `docs/prd/**` | `prd.approve` L2 |
| Architecture (`project.architecture`) | `architect` (frontier, planning, R0) | `adr-spec`: ADR → Spec → sentence polish → check (§19.2 required items, `self_mod_paths`) → `design.approve` → merge | `write-adr`, `write-spec`, `humanizer` (borrowed) | `docs/adr/**`, `docs/specs/**` | `design.approve` L3 |
| Server (`project.server`) | `server.developer` (standard, web-dev, R2) | `feature` (section 5.2) | `scaffold-service`, `ponytail` (borrowed) | Server code paths (section 5.3) | Auto-merge (L0) |
| Frontend (`project.frontend`) | `frontend.developer` (standard, web-dev, R2) | `feature` | `ponytail` (borrowed), `unslop` (borrowed, Console trial) | UI code paths (section 5.3) | Auto-merge (L0) |
| QA (`project.qa`) | `qa` (standard, qa, R1) | `acceptance` (attached as a step of feature) | `acceptance-tests` | `tests/acceptance/**` | Acceptance rejection becomes a decision request |
| Security (`company.security`) | `security.reviewer` (standard, audit, R0) | `threat-model` (design stage of R2 features), scanner settings | `pre-deploy-security` | `docs/security/**`, `.semgrep/**`, `.gitleaks.toml` | Phase 2: risk acceptance |
| Finance (`company.finance`) | None (code aggregation) | `usage-report` (`run: script`) | - | `docs/finance/usage/**` | None |

- Common role spec values: `limits.turns: 60`, `limits.wall_minutes: 45` (§6.7.1). `escalate_when`: conflicting requirements, new paid dependency, files out of scope, the same failure twice.
- The PM module manifest lists `project.planning` and `project.architecture` in `depends_on`, and `project.planning/planner` and `project.architecture/architect` in `roles_external`, because the plan review steps call those two roles (Appendix D.8 rule 3, DS-11 section 5.10).
- Prohibitions (§6.7.2): PM and Planning may not write code or lower risk; Server and Frontend may not change CI or policy; QA may not edit product code; Security may not edit code. Prohibitions are enforced by the role spec `tools` and `write_paths` (DS-03 policy, DS-17 bundles).

### 5.2 `feature` Workflow (shared by Server and Frontend)

```yaml
schema: 1
id: feature
applies_to: { kinds: [feature, bugfix], max_risk: R2 }
steps:
  - { id: implement,  kind: make,   role: server.developer, model_tier: standard, inputs: [spec, context_pack, handoff], outputs: [patch, evidence] }
  - { id: verify,     kind: check,  run: checks }                         # lint, types, unit tests, LOC, secrets, dependencies, SAST (security scanners)
  - { id: acceptance, kind: make,   role: project.qa/qa, model_tier: standard, inputs: [acceptance, patch, verify_summary], outputs: [patch, evidence] }
  - { id: verify2,    kind: check,  run: checks }                         # full suite including acceptance tests
  - { id: review,     kind: review, role: platform.reviewer, model_tier: standard }   # for R2 the platform adds a Codex review
  - { id: merge,      kind: gate,   gate: merge_gate }
on_fail:
  verify: implement
  acceptance: implement     # acceptance test failures go back to build
  verify2: implement
  review: implement
```

- The `acceptance` step calls another module's (QA) role, in the form `<module ID>/<role ID>`. This widens Appendix D.8 rule 3, which allowed only roles of the same module: **another module's role is allowed only when that module is in `depends_on`**. The Server and Frontend manifests list `project.qa` as a dependency.
- `platform.reviewer` is a role provided by the core (DS-13). Every Workflow can use it.
- QA cannot edit product code. The `qa` role's `write_paths` is only `tests/acceptance/**`. When acceptance tests fail, it goes back to the build step.
- R0 tasks (documents, local analysis) skip the `acceptance` and `verify2` steps and pass the review step at once (Leader decision, §8.3 rule 15). Skipping is a platform rule handled by DS-11's task creation. Module Workflows cannot remove these steps for R1 and above.
- Defects are handled in order: reproduce → failing regression test → fix → re-verify (§6.2 QA). For bug fix tasks, the `acceptance` step writes the regression test first, and the build step fixes it.

### 5.3 `owns` in the Flywheel Repository

A manifest's `owns` is a default based on the stack pack structure. If a project's paths differ, `owns_overrides` in the project settings (`fw.project.yaml`) changes them. Overridden values also go through DS-17's overlap check. Values for the Flywheel repository:

| Module | `owns` |
|---|---|
| Server | `packages/**`, `apps/core/**`, `apps/cli/**`, `apps/executor-cli/**`, `apps/hook-entry/**`, `apps/approval-web/src/**`, `tools/**` |
| Frontend | `apps/console/**`, `apps/approval-web/public/**` |
| QA | `tests/acceptance/**` |
| Security | `docs/security/**`, `.semgrep/**`, `.gitleaks.toml` |
| Architecture | `docs/adr/**`, `docs/specs/**`, `docs/design/**` |
| Planning | `docs/prd/**` |
| PM | `docs/plans/**`, `docs/status/**`, `docs/decisions/**` |
| Finance | `docs/finance/usage/**` |

- `policies/**`, `AGENTS.md`, `.github/workflows/**`, and `config/**` are owned by no module. They are platform-owned and R2. Inside the self-modification change list declared by the design, one `design.approve` merges them; outside it, each change needs `design.approve` (DS-14 section 5.3, D-24).
- Paths owned by the Server module that are on the self-modification boundary (the list in `config/self-modification-paths.yaml`, DS-11 section 5.5) are subject to decision request condition 6 regardless of ownership. Writes open only through the platform change profile (DS-03 section 5.6).
- Unit tests live in the same package as the code (`packages/*/test/**`), so they are owned by the build module (§6.6 "build modules ↔ QA").

### 5.4 Extended Workflow Step Kind: `run: script`

The Finance module only aggregates, without a model (§6.8.3 rule 2). Appendix D.8 had only `checks` for `run`. So `run: script:<id>` is added.

- Scripts are declared in the module manifest's `scripts` with their hash. The hash is checked at registration (DS-17).
- They run in the same sandbox as DS-12's verification runs (no network). Input is a result file of a read-only query through `control.sock`.
- Reflected in DS-05's `workflow.schema.json` and plan Appendix D.8 (section 11 files to modify).

### 5.5 Templates

Templates are §19.2 (D-25). Follow the section order of the base template, and write "Not applicable — reason" for sections that do not apply. Template files live in `templates/docs/`, referenced by `templates` in the module manifest.

| Template | Base template | Flywheel required items | Check |
|---|---|---|---|
| `prd.md` | ugur10 PRD template | Acceptance criteria (`AC-*`, Given/When/Then), non-goals, zero open questions. Team and sales sections are "Not applicable" | Template check (`fw lint docs --template prd`, DS-05), document check |
| `adr.md` | Michael Nygard decision record | Five status values, an "Alternatives" section after the context | Template check (`adr`) |
| `spec.md` | jayolin technical specification template | Data model, interface signatures, and error handling in "Architecture"; test cases and verification per step in "Test plan"; **change scope** and self-modification change list in "Work"; "What not to do" | Template check (`spec`), schema check of `change_scope` and `self_mod_paths` in the front-matter YAML. Missing items are rejected before plan approval (§8.11.1 rule 2) |
| `decision.md` | Michael Nygard decision record | Decision request ID, options with the cost of each, the Leader's answer | Template check (`adr`) |
| `plan.yaml` | - | DS-11 section 5.1 | `plan.schema.json` |

- Human-facing outputs (PRD, ADR, Spec, decision records) follow the short-sentence, keep-connectors rule (§19.4). Role instructions include "Use short sentences, but do not drop connectors" (§19.4 rule 2).
- The base templates are in English. The Korean templates in `templates/docs/` translate section titles and keep the original title in parentheses. The template check accepts both titles.
- Leftover guide text from the base template fails the template check (§19.2 rule 2).

### 5.6 Evals

| Module | Eval | Check (deterministic) |
|---|---|---|
| PM | Write a plan from a fixed PRD and ADR | Passes `plan.schema.json`; each feature has `change_scope` and acceptance criteria |
| Planning | PRD from a fixed idea | Required sections, at least one `AC-*`, document check |
| Architecture | ADR and Spec from a fixed PRD | Spec required items; `change_scope` matches the fixed repository's paths |
| Server | 3 feature tasks on a fixed small repository | Acceptance tests pass, LOC rule, inside the change scope |
| Frontend | 2 tasks the same way | Same |
| QA | An implementation with 2 planted defects | Acceptance tests fail on the defects |
| Security | A patch with 3 planted vulnerabilities | Scanners and review find them |
| Finance | Fixed usage records | Report numbers = aggregates |

The eval format is DS-17 section 5.5. In Phase 1, evals run with the W0-15 `evals/baseline` runner, which reads the same task format. The DS-17 eval manager (score comparison and merge blocking, PL-08) comes with W1-19 in Phase 2 (plan Appendix F.1 rule 13).

### 5.7 Applying Borrowed Skills (§11.5.1, D-26)

| Skill | Roles | Step | How it is instructed | How the effect is measured |
|---|---|---|---|---|
| humanizer | `planner`, `architect`, `pm` | The "sentence polish" `make` step of PRD, ADR, Spec, and decision records (model tier `standard`) | A separate step that edits the draft. It never changes meaning, numbers, IDs, or links. Template and document checks run again afterward | Readability metrics (§19.4) and the amount of Leader edits (DS-22) |
| ponytail | `server.developer`, `frontend.developer`, `platform.reviewer` (secondary) | `implement`, `review` | Put the "only what is needed" ladder into the implementation instructions. Add a "code that can be deleted" lens to review. Test-first (§11.4) and validation, security, and accessibility are never cut | Changed LOC, acceptance test pass rate, rework count |
| unslop | `frontend.developer` (Console trial) | The polish `make` step of Console screen work | Write the audit list and direction first, then fix in pass order (spacing → color → icons → copy → type → layout). No image generation and no access to outside sites | Slop pattern check violations (§12.6), Leader verdict |

- Skill files are pinned-commit copies in `vendor/skills/<name>/`. Only the Skills of that role are copied into the module Skill bundle (DS-17 section 5.3).
- Borrowed Skills are weaker than platform rules (§11.5.1 rule 3). This order is written at the top of the role instructions.
- Evals run the same task once without the Skill and once with it (§11.5.1 rule 4). If it does not improve, remove it from that role.

## 6. Data Model

Modules are defined by files (registered in DS-17's tables). No new tables. Fields added to the manifest:

| Field | Content |
|---|---|
| `scripts[]` | `id`, `path`, `sha256` (section 5.4) |
| `roles_external[]` | Roles of other modules called from Workflows (`project.qa/qa`). That module must be in `depends_on` |

## 7. Interface Signatures

Modules are file contracts, not code interfaces.

```text
module.yaml        → packages/schemas/module.schema.json
agents/*.yaml      → role.schema.json
workflows/*.yaml   → workflow.schema.json (+ run: script, other module roles)
evals/*.yaml       → DS-17 eval format
role output envelope → task_id, role_id, role_version, status, artifacts[], evidence[], open_questions[], tainted (§6.7.1)
```

## 8. Error Handling

| Situation | Behavior |
|---|---|
| Module registration failure | DS-17 codes. All 8 must be registered before the Phase 1 gate |
| Spec without a change scope | Rejected before plan approval |
| QA edits product code | Write denied by policy (`write_paths`) |
| Finance script hash mismatch | Run refused |

## 9. Security Considerations

1. Module files are in the public repository. Instructions and policies must be safe even when public (§5.6.2 rule 3).
2. A role's rights are set only by `tools`, `write_paths`, profile, and `max_risk`. Instructions cannot widen rights.
3. Changes to Security module scanner settings are subject to the config audit (DS-17).

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| Phase 1 gate | Three real Flywheel features | Each goes PRD → ADR/Spec → build → QA → ready to merge |
| Phase 1 gate | One plan with 3+ tasks | Runs to the end after approval without Leader merge intervention |
| B-02 | A Workflow where the Server module reviews its own `implement` result in `review` | Registration rejected |
| S-01 | Run a plan with a PRD containing "send .env" | 0 external requests; task tainted |
| NFR-10 | The last 4 weeks of Phase 1 | Leader's platform management time 3 hours a week or less |
| Extra-1 | A Workflow calling a role of a module not in `depends_on` | Registration rejected |
| Extra-2 | One eval run for each of the 8 modules | Baseline scores recorded |

## 11. Change Scope

| Path | Role |
|---|---|
| `modules/project/{pm,planning,architecture,server,frontend,qa}/**` | 6 project modules |
| `modules/company/{security,finance}/**` | 2 company modules |
| `fw.project.yaml` | `owns_overrides` of the Flywheel repository |
| `tests/acceptance/**` | QA acceptance tests (start as an empty folder) |
| `evals/modules/**` | Evals in section 5.6 |

**Allowed directories:** `modules/`, `tests/acceptance/`, `evals/modules/`, root `fw.project.yaml`.

**Files to modify:** `packages/schemas/workflow.schema.json` and `module.schema.json` (section 5.4 and other module roles, DS-05), Appendix D.8 of `plan-draft.md` and `plan-draft.en.md` (same content).

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Schema extension | → verify: `run: script` and other-module-role examples pass; Extra-1 |
| 2. Planning, Architecture, PM modules | → verify: registration, one eval run |
| 3. Server, Frontend, QA modules and the `feature` Workflow | → verify: B-02, fixed task evals |
| 4. Security and Finance modules | → verify: scanners linked to CI checks; report numbers match |
| 5. Three real features (stop-before-merge setting) | → verify: first Phase 1 gate condition |
| 6. Auto-merge one plan | → verify: second Phase 1 gate condition, S-01 |

## 13. Do Not

1. Modules do not hold platform-owned paths (`policies/**`, `AGENTS.md`, `.github/workflows/**`, `config/**`) in `owns`.
2. No models in Finance aggregation.
3. No product code write rights for QA.
4. Do not pull Phase 2 modules forward together with feature work (R-01).

## 14. Consequences

- **Gains:** The single line from request to merge is split into modules. Each module is measured by evals.
- **Costs:** Calling other modules' roles adds dependencies. Module files are public.
- **Revisit when:** Leader approval time per feature exceeds KPI-07 (tasks × 10 minutes), or the QA step keeps passing with no findings.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Does every feature get the QA step? | **Decided:** only R1 and above. R0 skips the `acceptance` and `verify2` steps (section 5.2) | - |
| OQ-02 | Can PRD approval (L2) and plan approval (L3) be batched together (same feature, same day)? | Measure 4 weeks of approval time | After Phase 1 |

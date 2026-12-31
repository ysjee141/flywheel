# DS-05 Check Tools and Schemas

| Item | Value |
|---|---|
| Status | Confirmed (2026-12-01, Leader) |
| Input | Plan §7.1, §10.5, §11.4, §11.5, §13.3, §19, Appendix D (preamble, D.1, D.6, D.8), E.6 |
| Related decisions | Q-08 (LOC counting), D-04 |
| Work | W0-12 (LOC checker), W0-13 (document and Mermaid checkers, STE-KO rules), W0-14 (manifest and Workflow schemas), W0-15 (default behavior rules, Skill eval baseline) |
| Tests | KPI-06, PL-03, PL-10 (schema part), X-11 (step order part) |
| Prerequisites | None |
| Followed by | DS-02, DS-03 (H-04 calls the checkers as functions), DS-10, DS-17, DS-21 |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Phase 0 builds four checkers and a schema bundle. All checkers use the same output format (section 5.1), and CI, Hooks, and `fwb` call the same code.

| Checker | Command | Blocks |
|---|---|---|
| LOC checker | `fw lint loc` | Functions of 51+ lines; 26–50-line functions without a reason |
| Document checker | `fw lint docs` | Broken links and references, undefined IDs, long sentences, banned words, glossary violations, injection caps exceeded |
| Mermaid checker | `fw lint mermaid` | Diagrams with syntax errors |
| SQL checker | `fw lint sql` | `REPLACE`-family statements, which delete a row past its triggers (DS-10 section 5.2). Added in W1-2b. It searches with a regular expression, so SQL assembled from pieces is not found. It skips `test/` folders |
| Schema checker | `fw lint schema` | Malformed manifests, Workflows, task specs, policies. Built in Phase 1 once module files exist (DS-21); W0-14 builds the library only |

Checkers count only violations "new in this PR" as failures (§12.6 rule 3). Existing violations are kept in baseline files.

## 2. Context

- The function length rule (§13.3) is a requirement (FR-11). Zero violating merges is KPI-06.
- Documents are written in STE-KO with diagrams (FR-08). There are readability rules for human-facing outputs (§19.4).
- Modules and Workflows are declared in files and checked against schemas at registration (§7.1, Appendix D.8).
- CI must fail when injection caps (§10.5) are exceeded (PL-03).
- The checkers themselves are code inside the trust boundary. Agents cannot change checker files (§12.6 rule 4; `tools/checks/**` is added to the write deny list of the DS-03 policy).

## 3. Scope

| In scope | Out of scope (owner) |
|---|---|
| Rules, output, and baselines of the four checkers | Design gate checks (Phase 2) |
| First edition of `docs/ste-ko.md` | DDL and concurrency checkers (DS-10). The SQL checker was added to this runner in W1-2b |
| JSON Schema bundle (`packages/schemas`) | Content of the policy file schema (owned by DS-03; only the file location is here) |
| `AGENTS.md` draft and Skill eval baseline | Skill eval runner (DS-17) |

## 4. Structure

```mermaid
flowchart LR
  SRC[Changed files] --> RUN[tools/checks<br/>shared runner]
  RUN --> LOC[loc]
  RUN --> DOC[docs]
  RUN --> MER[mermaid]
  RUN --> SCH[schema]
  LOC & DOC & MER & SCH --> OUT[Result JSON<br/>rule ID, location]
  OUT --> BASE{Compare with baseline}
  BASE -->|new violation| FAIL[Fail]
  BASE -->|only existing ones| PASS[Pass]
  CI[CI] --> RUN
  HK[H-04 Hook] --> RUN
  FWB[fwb verification] --> RUN
```

## 5. Decisions and Alternatives

### 5.1 Shared Output and Baselines

```json
{ "schema": 1, "checker": "loc", "version": "0.1.0",
  "findings": [ { "rule": "LOC-51", "file": "packages/core/src/a.ts", "line": 40,
                  "symbol": "transition", "measured": 57, "fingerprint": "<first 16 chars of sha256>" } ],
  "ok": false }
```

- `fingerprint` is a hash of `rule + file + symbol + measured value band`. Even if line numbers move, the same violation keeps the same fingerprint.
- Baselines are `tools/checks/baseline/<checker>.json`. Fingerprints in the baseline do not count as failures. Changing a baseline file is R2.
- Exceptions exist only in a waiver file with a rule ID and reason (`tools/checks/waivers.yaml`). Unused waivers fail CI (§12.6 rule 2).

### 5.2 LOC Checker

**Counting rule (Q-08 confirmed):** Count from the first line of the function signature to the line of the closing brace. Blank lines and comment-only lines are excluded.

| Length | Result | Rule ID |
|---|---|---|
| 25 or less | Pass | - |
| 26–50 | Pass if the line right above has a `LOC-EXCEPTION:` comment; otherwise fail | `LOC-26` |
| 51 or more | Fail | `LOC-51` |

`LOC-EXCEPTION:` format: `// LOC-EXCEPTION: <one or more reason sentences>` (with each language's comment marker). Reasons under 10 characters fail (`LOC-REASON`). Review judges whether the reason is valid (§13.3).

| Language | Method |
|---|---|
| TypeScript, JavaScript | Find bodies of functions, methods, and arrow functions with the TypeScript compiler API. ESLint `max-lines-per-function` counts differently and is used only as a helper |
| Python | Find `FunctionDef` and `AsyncFunctionDef` ranges with the standard `ast` |
| Kotlin, Swift, Go | Phase 0 finds function ranges with `tree-sitter` grammars. When the stack pack is enabled, detekt `LongMethod`, SwiftLint `function_body_length`, and golangci-lint `funlen` run alongside with the same counting rule |

- To use one counting rule for every language, a shared counter (`tools/checks/loc/count.ts`) takes "range + source" and counts. Language code only finds ranges.
- Generated code is excluded by path patterns in `tools/checks/loc/exclude.txt` (the same list as §15.2 rule 1).

| Alternative | Why not |
|---|---|
| Only per-language linters | Each tool treats blank lines, comments, and signatures differently and cannot follow the Q-08 rule |
| Find functions with regexes | Wrong on nested functions and braces inside strings |

- **W0-12 implementation:** there is no `fw` CLI yet, so it runs as `node tools/checks/src/cli.ts loc [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>] [--baseline <file>]`. Language code returns the function ranges and the set of lines a code token touches (TS: tokens from the compiler API 6.0.3, where comments are not tokens; Python: `ast` and `tokenize` under `python3 -I`), and `count.ts` counts those lines inside a range. Lines a multi-line string covers are code. The fingerprint is the first 16 hex of sha256 over `rule|file|symbol` (the rule ID stands for the measured band). Symbols are `Class.method`, the variable name, `call("first string argument")` for a callback passed to a call, and `outer>arrow#n` for other anonymous functions. On a PR, CI checks only changed files with the base commit's checker and baseline (the PR's own copy when the base has no checker); on a push to main it checks the whole tree. The first baseline holds 31 findings. Kotlin, Swift and Go are skipped since the repository has none. The shared runner takes one checker; it grows with the document and schema checkers.

### 5.3 Document Checker

| Rule ID | Check | Target |
|---|---|---|
| `DOC-LINK` | Relative link targets exist | All `.md` |
| `DOC-SECREF` | `§N.N` references match plan headings. "Section N" references in design documents match that document's headings | Plan, `docs/design/` |
| `DOC-ID-DUP` | No ID is defined twice (first table column or bold definition) | Plan, design documents |
| `DOC-ID-UNDEF` | Referenced IDs (`AP-05`, `D-12`, etc.) are defined. Group definitions (`BH-01~04`) count as ranges | Same |
| `DOC-SENT` | Descriptive sentences ≤ 25 words, instructions ≤ 20 | Human-facing documents (§19.4 rule 1) |
| `DOC-BANNED` | Banned words ("appropriately", "if possible", standalone "etc.") | Same |
| `DOC-TERM` | Substitute terms not in the glossary (e.g. "founder" instead of "Leader") | Same |
| `DOC-NOUNCHAIN` | Three or more nouns in a row | Same. Warning only for the first 4 weeks (§19.4 rule 5) |
| `DOC-INJECT` | `AGENTS.md` over 200 lines, Memory index over 100 lines | Injected layer (§10.5, PL-03) |
| `DOC-TEMPLATE` | PRD, ADR, Spec, and decision records have the section titles of the §19.2 templates (the Korean title or the original title in parentheses) and Flywheel's required items. No guide text from the base template remains. Called as `fw lint docs --template <prd·adr·spec>` | `docs/prd/`, `docs/adr/`, `docs/specs/`, `docs/decisions/` |

- Sentence splitting: after a period, question mark, or exclamation mark followed by a space or line end. Table cells, code blocks, inline code, and link URLs are not checked.
- A word (eojeol) is a space-separated unit. Instructions are numbered list items ending in "~한다/~하라". This distinction is a simple rule, so false positives are handled by the waiver file.
- Readability metrics such as noun chains and dependency length need a morphological analyzer. Phase 0 approximates only noun chains with a dictionary. The other metrics (dependency length, rare n-grams) are only measured in Phase 1 and turned on after thresholds are set (§19.4 rules 3, 5).
- The glossary is `docs/glossary.yaml`. Plan §4.1 is the first edition. Format: `{ term, avoid: [..] }`.
- The automatic recall cap (tokens) is a run-time value, not a document. DS-15 enforces it at run time. CI checks only line caps.
- **W0-13b implementation (structure rules):** `cli.ts docs`. It checks every tracked `.md` whatever files it is given (a PR that deletes a link target or a definition breaks files it never touched). Fenced blocks and inline code are skipped. LINK looks at inline links only, not anchors. A path outside the repository fails too. SECREF matches Korean files against `plan-draft.md` headings and English files against `plan-draft.en.md`. "DS-nn section N" matches the headings of the DS-nn document in the same folder. The ID rules judge the Korean set and the English set apart. A definition is a table row whose first cell is just an ID or a range (`~`, or `–` in English), or a bold ID. DUP looks within one file only (design docs cite plan IDs). UNDEF accepts a single definition, a range, or the ID without its letter suffix (`V-03b`→`V-03`). `OQ` and `AC` are looked up in the same file only. `SHA-256`, `UTF-8`, and `P-256` are left out. INJECT applies to files named `AGENTS.md` (200 lines) and `MEMORY.md` (100 lines). DS-15 sets the real Memory index path. A repeat of the same finding in one file gets `~2` on its symbol. The first baseline has 56 entries.
- **W0-13c implementation (sentence rules):** `docs/ste-ko.md` sets out the rules. Korean prose is in scope: the plan, `docs/**`, and the analysis, design and retro files under `work/*/`. English docs are in scope too: the English plan, `docs/design/en/**`, `CONTRIBUTING.md`, `SECURITY.md`. English docs get SENT and BANNED only. `draft/`, `templates/`, result tables and `request-draft.md` are out of scope. A paragraph is a run of lines. A sentence ends at a word that ends in `.`, `?` or `!`. Inline code counts as one word. Sentences in numbered list items are directives (20) (OQ-03). Banned words outside double quotes are "적절히", "가능하면", "등" as its own word, and English `appropriately`, `if possible`, `etc.`. TERM flags a word that is an `avoid` word of `docs/glossary.yaml` (`schema: 1`, `terms: [{ term, meaning, avoid }]`) plus only a particle or punctuation. NOUNCHAIN is a `warn: true` warning and does not fail a run. Warnings go into the baseline too. The first baseline, with the structure rules, has 581 entries.

### 5.4 Mermaid Checker

- Check every ```` ```mermaid ```` block in all `.md` files with mermaid 11 `parse`. No rendering (Appendix E.6).
- In Node, put `window`, `document`, `Element`, `HTMLElement`, `Node`, and `DOMParser` from `jsdom` in global scope, then load `mermaid`. The plan's 18 diagrams were checked this way.
- `mermaid` and `jsdom` versions are pinned. When a version changes, all documents are checked again.
- **W0-13a implementation:** `node tools/checks/src/cli.ts <loc|mermaid|all>`. mermaid 11.17.2, jsdom 31.2.0. Blocks are found by CommonMark fence rules (first word of the info string is `mermaid`; an unclosed fence runs to the end of the document). A failure is `MERMAID-PARSE`, and the symbol is the first 8 hex characters of the sha256 of the block text. Without jsdom, `parse` fails (DOMPurify). Each checker has its own baseline `baseline/<id>.json`, and only the checker that owns a rule judges its waivers. A waiver for a rule that no checker owns is an input error. On a PR, CI uses the base commit's checker when the base commit has `tools/checks/<id>/`, and the PR's checker when it does not.

### 5.5 Schema Bundle (`packages/schemas`)

| Schema | Source | Used by |
|---|---|---|
| `module.schema.json` | §7.1 manifest + Appendix D.6 Company module spec | Registry registration (DS-17) |
| `workflow.schema.json` | Appendix D.8 | Registry registration, Orchestrator (DS-11) |
| `task.schema.json` | Appendix D.1 (the `fwb` fields of DS-02 section 6.1 are a separate extension schema) | `fw task create`, `fwb` |
| `plan.schema.json` | Appendix D.2 `plan` | `fw plan create` (DS-11) |
| `role.schema.json` | §6.7.1 role spec | Registry (DS-17) |
| `approval-payload.schema.json` | Appendix D.3 | Gateway (DS-10), approval page (DS-04) |
| `approval-assertion.schema.json` | DS-04 section 4.1 (`assertion.json`, `denial.json`: signature, verification result, `viewed_at`, `decided_at`) | Approval page (DS-04), Gateway (DS-10), Executor (DS-14) |
| `review-verdict.schema.json` | Appendix D.4 | Cross review (DS-13) |
| `policy.schema.json` | DS-03 section 5.6 | Policy deployment (DS-03) |

- Every schema is JSON Schema 2020-12 with `"additionalProperties": false` and `schema: 1` required (Appendix D preamble).
- Each schema has `examples/valid/*.json` and `examples/invalid/*.json`. Invalid examples name the expected error path in the file name (e.g. `missing-owns.json`).
- The validator is `ajv` 8 (2020 mode, `strict: true`). YAML files are read with the `yaml` package, with anchors, aliases, and custom tags forbidden to avoid undefined behavior.
- Rules a schema cannot express are code checks. Examples: `on_fail` targets of a Workflow exist; `role` is a role of the same module, a role of another module listed in `depends_on`, or `platform.reviewer`; making and reviewing roles do not overlap; step kinds (`kind`) and step order rules are kept (Appendix D.8 rules 1–6, §6.8.3). These checks live in `packages/schemas/src/semantic/*.ts`.
- **W0-14 implementation:** only `module.schema.json` and `workflow.schema.json` exist so far. The other seven come with the work that uses them. That is `task` with the W1 task spec, `plan` with DS-11, and `role` with DS-17 and DS-21. The two approval schemas come with W1-8, `review-verdict` with DS-13, and `policy` with DS-03.
  - W1-2f did not build the two approval schemas. `checkPayload` in `approval-verify` checks the payload against appendix D.3. The Executor also needs the full check of the signature file, so W1-8 puts it in `approval-verify`.
  - The entry points are `validate(kind, value)` and `validateSemantic(kind, value, ctx)`, and the result is a list of `{ rule, path, message }`. The Workflow semantic check takes the manifest that declares the Workflow as `ctx.module`.
  - Rule IDs: `YAML`, `SCHEMA`, `MOD-DUP`, `MOD-SELF-REVIEW`, `MOD-EXTERNAL`, `WF-STEP-DUP`, `WF-ON-FAIL`, `WF-ROLE`, `WF-SELF-REVIEW`, `WF-SCRIPT`, `WF-TIER`, `WF-ORDER`.
  - Field rules that differ by step kind are in the schema as `if`/`then`. Because of strict mode's `strictRequired`, a property in a `then` `required` list is also listed in that `then`'s `properties`.
  - An `on_fail` target must be an earlier step (Appendix D.8 rule 1). A role of the same module is its `agents[].id` as is. `platform.reviewer` is used only in `review` steps.
  - The caller passes the per-role tier table for D.8 rule 4 (`model_tier`). Roles missing from the table are skipped. The Registry (DS-17) reads `agents/*.yaml` and passes it.
  - `REG-LAYER`, `REG-FILES`, `REG-OWNS`, and `REG-DEPS` belong to the Registry. This package covers only rules decidable inside one manifest and its Workflows.
  - Examples are YAML under `examples/<module|workflow>/<valid|invalid>/`. An invalid example is named `<expected rule>--<description>.yaml`. The §7.1 example in the plan was a YAML error (`{project}` inside a flow sequence), so its values are now quoted.
- **W1-2 implementation:** `task.schema.json` was added. It checks structure only. The code that creates tasks checks duplicate acceptance IDs, when `plan_id` is required, and the Workflow's `applies_to`.
  - `node packages/schemas/src/generate.ts` makes the types from the schemas with `json-schema-to-typescript`. The output `src/generated/*.ts` is committed and never edited by hand. A test regenerates and compares it.
  - The types do not express the conditional rules in `allOf`. `validate` checks those rules.

### 5.6 `docs/ste-ko.md` and the `AGENTS.md` Draft (W0-13, W0-15)

- `docs/ste-ko.md`: the 8 rules of §19.1, the 5 rules of §19.4, the banned word list, the glossary location, and examples (before and after). Linked 1:1 with checker rule IDs.
- `AGENTS.md` draft: the 6 default behavior rules of §11.4, a summary of the repository structure (§18), check commands, and things not to do. 200 lines or less.
- Skill eval baseline: 10 fixed tasks in `evals/baseline/` (the Phase 0 share of the 30 in §15.2 rule 5). Record scores 3 times each without a harness (empty `AGENTS.md`) and with the draft `AGENTS.md`. DS-17 builds the runner; Phase 0 runs a script by hand.
- **W0-15 implementation:**
  - `AGENTS.md` has two sections. `## 기본 행동 규칙` (default behavior rules) is common to every harness. `## 이 저장소` (this repository) applies only to the Flywheel repository. The eval injects only the rules section. The variants are `no_harness` (empty file) and `rules` (the rules section).
  - There are no Skills yet. So this baseline measures the effect of the default behavior rules.
  - There are 10 tasks on one TypeScript fixture, 1 or 2 per rule. All checks are of the `command` kind. A check looks at the end state and at the order of tool calls in the run record (stream-json).
  - The runner `evals/baseline/run.ts` uses two bwrap boxes. The session box has network for the API. The check box has no network. Checks run code that the session wrote, so they never run outside a box.
  - Authentication is the leader's eval-only token (`claude setup-token`, `~/.config/fw/eval-oauth-token`, mode 600). The token goes only in the process environment. In bwrap arguments, other OS users could read it through `/proc/<pid>/cmdline`.
  - When usage reaches 0.8, the remaining runs stop. Results go to `evals/baseline/results/`, and the summary to `evals/baseline/results.md`.

## 6. Data Model

| File | Format | Risk grade for changes |
|---|---|---|
| `tools/checks/baseline/<checker>.json` | Fingerprint list | R2 |
| `tools/checks/waivers.yaml` | `{ rule, path, symbol?, reason, expires }` | R2 |
| `tools/checks/loc/exclude.txt` | Path patterns | R2 |
| `docs/glossary.yaml` | `{ term, meaning, avoid[] }` | R1 |
| `packages/schemas/*.schema.json` | JSON Schema | R2 |

## 7. Interface Signatures

```ts
// tools/checks/src/types.ts
export interface Finding { rule: string; file: string; line: number; symbol?: string; measured?: number; fingerprint: string; message: string }
export interface CheckReport { schema: 1; checker: string; version: string; findings: Finding[]; ok: boolean }
export interface Checker { id: string; run(files: string[], repoRoot: string): Promise<Result<Finding[]>> }

// tools/checks/src/run.ts
export function runChecks(checkers: Checker[], files: string[], baseline: Baseline, waivers: Waiver[]): Promise<CheckReport[]>;

// tools/checks/loc/count.ts
export function countLoc(source: string, range: { startLine: number; endLine: number }, lang: Lang): number;

// packages/schemas/src/index.ts
export function validate(kind: SchemaKind, value: unknown): Result<void>;   // structure
export function validateSemantic(kind: Exclude<SchemaKind, "task">, value: unknown, ctx: SemanticContext): Result<void>; // cross rules
```

- CLI: `fw lint <loc|docs|mermaid|schema|all> [--changed-from <sha>] [--json]`. Exit codes 0 pass, 1 new violations, 2 input error, 70 internal error.
- H-04 (DS-03) calls `runChecks` as a function. It does not start an external process.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| Language parse failure (file with syntax errors) | One `PARSE-ERROR` violation, counted as a failure because it must be fixed |
| Unsupported language | Warning only. Support is added when the stack pack is enabled |
| Malformed baseline or waiver file | The whole check fails (exit code 2) |
| Mermaid package fails to load | The whole check fails. Never pass silently |

## 9. Security Considerations

1. Checkers, baselines, waivers, and schemas are R2. Agents cannot change a checker to pass (§12.6 rule 4).
2. Checkers only read repository files. They do not use the network. YAML custom tags are forbidden to block arbitrary object creation.
3. The document checker does not open links. It only checks that relative paths exist.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| KPI-06 | A PR with a 51-line function and a 30-line function without a reason | CI fails with rules `LOC-51`, `LOC-26` |
| Extra-1 | A 30-line function containing 10 blank lines and 10 comment lines | Measured at 10 lines or less, passes (Q-08) |
| Extra-2 | `LOC-EXCEPTION: short` | `LOC-REASON` |
| Extra-3 | Edit one line of a file that only has existing violations | Passes (baseline) |
| Extra-4 | An unused waiver | CI fails |
| PL-03 | A 201-line `AGENTS.md`, a 101-line Memory index | `DOC-INJECT` fails |
| Extra-5 | A reference to a nonexistent `§99.1`, an undefined `AP-99`, a reference to `BH-03` inside the range definition `BH-01~04` | The first two fail; the last passes |
| Extra-6 | A broken `flowchart` block | `fw lint mermaid` fails |
| PL-10 (schema) | A Workflow whose `on_fail` points to a missing step, a manifest where the same role makes and reviews, an undefined field | Each fails |
| Extra-7 | A YAML anchor and a `!!js/function` tag | Rejected |

## 11. Change Scope

**Files to create**

| Path | Role |
|---|---|
| `tools/checks/src/{types,run,baseline,waivers,cli}.ts` | Shared runner and `fw lint` |
| `tools/checks/loc/{count,ts,python,treesitter}.ts`, `exclude.txt` | LOC checker |
| `tools/checks/docs/{links,secref,ids,sentences,banned,terms,nounchain,inject}.ts` | Document checker |
| `tools/checks/mermaid/check.mjs` | Mermaid checker |
| `tools/checks/sql/check.ts` | SQL checker (W1-2b) |
| `tools/checks/baseline/*.json`, `tools/checks/waivers.yaml` | Baselines, waivers |
| `tools/checks/test/**` | Cases in section 10 |
| `packages/schemas/*.schema.json`, `packages/schemas/examples/**`, `packages/schemas/src/**` | Schemas and semantic checks |
| `docs/ste-ko.md`, `docs/glossary.yaml` | Writing rules, glossary |
| `AGENTS.md` | Platform harness instruction draft |
| `evals/baseline/**` | Skill eval baseline tasks and records |
| `.github/workflows/checks.yml` | `fw lint all --changed-from <base>` in CI |

**Allowed directories:** `tools/checks/`, `packages/schemas/`, `docs/`, `evals/baseline/`, `.github/workflows/` (R2), root `AGENTS.md`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Shared runner, baselines, waivers | → verify: Extra-3 and 4 pass |
| 2. LOC counter and TS and Python range finding | → verify: KPI-06, Extra-1 and 2 pass |
| 3. CI connection | → verify: violating PRs actually fail (Phase 0 exit condition). **W0-16 result:** a test PR that listed its violation in its own baseline also failed at `Lint` (LOC-CI in `tools/verify/github/results.md`) |
| 4. Mermaid checker | → verify: the plan's 18 pass; Extra-6 fails |
| 5. Document checker | → verify: list false positives on the plan and design documents and waive or tune rules; Extra-5 and PL-03 pass |
| 6. Schema bundle and semantic checks | → verify: all valid and invalid examples behave as expected; PL-10 (schema), Extra-7 |
| 7. `docs/ste-ko.md`, `AGENTS.md`, baseline tasks | → verify: `fw lint docs` passes; baseline scores recorded |

## 13. Do Not

1. Do not use a different LOC counting rule per language.
2. Do not block a whole PR because of existing violations. Block only new ones.
3. Do not pass a PR that changes a checker with that same checker. Checker changes are checked with `main`'s checker.
4. Do not make readability metrics failure conditions without thresholds.

## 14. Consequences

- **Gains:** Rule violations are caught before merging, and Hooks, CI, and `fwb` judge the same way. Schemas and examples become the executable source of truth for the data contracts.
- **Costs:** Per-language range finding code must be maintained. Korean sentence rules produce false positives, so waivers need management.
- **Revisit when:** Waivers exceed 20 a month, or a new stack pack is enabled.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Is the Korean noun chain approximation good enough, or is a morphological analyzer (e.g. a light dictionary-based one) needed? | Measure the false positive rate on the plan and design documents. **Result (W0-13c):** the approximation without a dictionary is good enough for a warning. In a sample of 50 chains, 7 held a word that is not a noun; 2 after adding the exclusion list. Recall was not measured. Revisit a morphological analyzer when the rule becomes a failure (Phase 1) | W0-13 |
| OQ-02 | Do the `tree-sitter` ranges for Kotlin, Swift, and Go match the official linters? | Compare when the stack pack is enabled | Phase 2 |
| OQ-03 | What share of instruction detection by the sentence length rule is false on the plan? | Measure. **Result (W0-13c):** statements also end in "~한다", so the ending cannot tell a directive apart. Only 12 of 2,336 numbered-list sentences (0.5%) have 21 to 25 words, where the call changes the result. So every sentence in a numbered list item is a directive | W0-13 |

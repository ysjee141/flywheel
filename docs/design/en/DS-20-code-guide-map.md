# DS-20 Code Guide Map Level 1

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §8.11.3, §10.8 |
| Related decisions | Q-13 (code graph is a Phase 2 pilot) |
| Work | W1-15, PR 26 |
| Tests | PL-06 |
| Prerequisites | None |
| Followed by | DS-11 (context packs), DS-18 (code map view, Phase 2) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

Level 1 of the code guide map is a **structure map** made from code alone, plus its summary, the **top map**. It uses no model, so its token cost is 0 (§10.8.1). Design roles set the change scope with the top map, and the Orchestrator picks files for per-task context packs with the structure map. CI rebuilds the map and fails if it differs from the committed map (PL-06).

## 2. Context

- The biggest token sink in analysis is "finding where to look" (§10.8).
- A stale map is worse than none; it leads to editing the wrong files (§10.8.1 rule 4).
- Small repositories gain little, but level 1 costs nothing, so it is always used (§10.8.1 rule 6). Levels 2 and 3 (module summaries, query tools) are Phase 2 pilots.

## 3. Scope

| In scope | Out of scope |
|---|---|
| Structure map generators (TypeScript, Python) | Module summaries (Haiku, level 2), code graph and MCP queries (level 3) — Phase 2 |
| Top map generation | Map screen (Console) — Phase 2 |
| CI freshness check | Other languages (Kotlin, Swift, Go) — when their stack packs are enabled |
| Lookup functions for context packs | Running effect measurements (received by DS-16's weekly metrics) |

## 4. Structure

```mermaid
flowchart LR
  CODE[Repository code] --> GEN[fw map build<br/>AST analysis]
  GEN --> SM[(.fw/map/structure.json)]
  GEN --> TM[.fw/map/TOP.md<br/>100 lines or less]
  SM --> CP[Context pack<br/>DS-11]
  TM --> DS[Design roles<br/>stable prefix]
  CI[CI] -->|rebuild and compare| SM
```

## 5. Decisions and Alternatives

### 5.1 Units and Content

- A **module** is a package boundary. For TypeScript, a folder with `package.json` (`packages/*`, `apps/*`, `tools/*`); for Python, `pyproject.toml` or a top-level package folder.
- The structure map contains:

| Item | Content |
|---|---|
| `modules[]` | `id` (path), `name`, `entry` (entry file), `tests` (test folders), `files` (file count, line count) |
| `exports[]` | Public symbols: name, kind (function, class, type, constant), one-line signature, file and line |
| `imports[]` | Dependencies between modules (module A → module B, symbols used) |
| `files[]` | File path, line count, symbol IDs the file exports |
| `generated_from` | Commit SHA, generator version |

- Public symbols are only those exported by the module entry file. Internal symbols appear only in the file list. This keeps the map smaller than the source (§10.8.1 rule 5).

### 5.2 Top Map `TOP.md`

```markdown
# Code map (generated, commit <12-char sha>)
| Module | One-line description | Depends on |
|---|---|---|
| packages/core | <package.json description> | db, policy, memory |
...
```

- One-line descriptions come from `description` in `package.json` or `pyproject.toml`. If missing, the cell is empty. No model writes them.
- Over 100 lines, the generator fails. That means too many modules; group them by parent folder.
- `TOP.md` goes into the stable prefix of task sessions (§8.11.3 rule 2), right after `AGENTS.md`. Its order and content change only per commit, so it does not hurt caching.

### 5.3 How It Is Generated

| Language | Tool |
|---|---|
| TypeScript | TypeScript compiler API (`ts.createProgram`) for exports and signatures. Only syntax information is used, not type check results |
| Python | Standard `ast`. `__all__` if present; otherwise top-level names not starting with an underscore |

- Output JSON has sorted keys and arrays. The same commit must give the same bytes, which makes the CI comparison meaningful.
- Generation happens only in CI and with the `fw map build` command, not in Git Hooks at commit, because agent task clones do not use Git Hooks (D-13).

### 5.4 Freshness

- CI runs `fw map build --check`. If the rebuilt map differs from the committed map, it fails (PL-06), with a message to run `fw map build` and commit.
- The map records the commit SHA in `generated_from`. Since the map file itself is part of that commit, `generated_from` is excluded from the comparison.
- At task start, the Orchestrator checks whether the map is older than the commit. If so, the context pack does not use the map and a warning is recorded.

### 5.5 Lookups for Context Packs

```ts
// tools/codemap/src/query.ts
export function loadMap(repoRoot: string): Result<StructureMap>;
export function filesForScope(map: StructureMap, scope: ChangeScope): string[];       // change scope files + entry files of the same modules
export function dependentsOf(map: StructureMap, moduleId: string): string[];           // impact scope (level 1: direct dependencies only)
export function signaturesOf(map: StructureMap, moduleIds: string[]): ExportSig[];     // related interfaces
```

- DS-11 takes the `change_scope` (Appendix D.1) and builds the pack with `filesForScope` and `signaturesOf`. No repository-wide exploration (§8.11.3 rule 1).

| Alternative | Why not |
|---|---|
| graphify from level 1 | It is the level 2–3 pilot target (Q-13). Level 1 is enough without dependencies |
| `ctags` | Does not give accurate signatures and module dependencies |
| Hand-written maps | Go stale at once (§10.8 conclusion) |

## 6. Data Model

| File | Content |
|---|---|
| `.fw/map/structure.json` | Section 5.1. `schema: 1` |
| `.fw/map/TOP.md` | Section 5.2 |

Both files are committed to the repository. Size target: `structure.json` at most 10% of the source code size. If larger, review the export lists.

## 7. Interface Signatures

```ts
// tools/codemap/src/build.ts
export function buildMap(repoRoot: string, commit: string): Promise<Result<StructureMap>>;
export function renderTop(map: StructureMap): Result<string>;      // fails over 100 lines
export function writeMap(repoRoot: string, map: StructureMap, top: string): Result<void>;
export function checkMap(repoRoot: string): Promise<Result<{ fresh: boolean; diff: string[] }>>;
```

CLI: `fw map build [--check]`. Exit codes 0, 1 (differences), 2 (input error), 70.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| A file fails to parse | Kept only in the file list and recorded in `parse_errors[]`. The map is still made |
| `TOP.md` over 100 lines | Fails. Guidance to adjust grouping |
| Unsupported language | Only file list and line counts |

## 9. Security Considerations

- The generator never runs code. It only parses. It does not follow `import`s to load modules.
- The map is committed to the public repository. It holds only structure, no secrets. String constant values are not included.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| PL-06 | A PR that changes a public function signature without updating the map | CI fails |
| Extra-1 | Generate twice from the same commit | Byte-identical |
| Extra-2 | A repository with 120 modules | `renderTop` fails |
| Extra-3 | A change scope of 2 files | The context pack has only those files + module entry files + signatures of directly dependent modules |
| Extra-4 | One file with a syntax error | Map generated; recorded in `parse_errors` |

## 11. Change Scope

| Path | Role |
|---|---|
| `tools/codemap/src/{build,ts,python,render,query,check,cli}.ts` | Generator, lookups, CLI |
| `tools/codemap/test/**` | Section 10 |
| `.fw/map/structure.json`, `.fw/map/TOP.md` | Generated results |
| `.github/workflows/checks.yml` | Add the `fw map build --check` step (R2) |

**Allowed directories:** `tools/codemap/`, `.fw/map/`, `.github/workflows/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. TypeScript generator | → verify: map generated on the Flywheel repository; Extra-1 |
| 2. `TOP.md` | → verify: 100 lines or less; Extra-2 |
| 3. CI freshness | → verify: PL-06 |
| 4. Lookup functions | → verify: Extra-3 |
| 5. Python generator | → verify: map generated on a reference Python example |

## 13. Do Not

1. No models in map generation (level 1).
2. Do not edit the map by hand.
3. Do not use a stale map in context packs.

## 14. Consequences

- **Gains:** Design and implementation do not explore the whole repository. Always current at no cost.
- **Costs:** Every public interface change adds a map commit.
- **Revisit when:** The exploration token metric (with vs. without the map, §8.11.6 rule 3) shows no effect, or the repository passes 50 files or 10,000 lines and levels 2 and 3 are turned on (§10.8.1 rule 6).

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | Do developers often forget the map commit? If so, should `fwb` and the Executor add an automatic map commit before merging? | 4 weeks of Phase 1 records | W1-15 |

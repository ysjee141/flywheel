# Phase 0 Exit Table

| Item | Value |
|---|---|
| Written | 2026-12-16, W0-16 |
| Basis | Phase 0 pass conditions in plan §20 |
| Decision | The Leader decides through the merge confirmation of W0-16 |

**Conclusion: Every exit condition has passing evidence. Only automatic compaction in HC-10 is undetermined, and it does not block the exit.**

This table collects recorded results. W0-16 newly ran only the BH tests and LOC-CI. The rest was not measured again; only later changes to what was measured were checked.

## 1. Exit Conditions

| Condition | Evidence | Measured | Changes since | Result |
|---|---|---|---|---|
| V-01–05 | [Isolation results](../../../tools/verify/isolation/results/2.1.332.md) | 2026-12-03 | The launcher is unchanged (W0-2b changed it and measured everything again). The command sandbox package changed in W0-9b, and CI runs its tests every time | Pass |
| U-01–05 | Same as above | 2026-12-03 | Same as above | Pass |
| GH-01, 04 | [GitHub results](../../../tools/verify/github/results.md) | 2026-12-04 | The test scripts and the launcher are unchanged | Pass |
| GH-05 | Same as above | 2026-12-04 | CI gained install and check steps. No step uses a secret | Pass |
| BH-01–10, 12–17 | `tools/fwb/test/fwb.test.ts`, `review.test.ts` | 2026-12-16 | None | Pass |
| BH-11 | `tools/fwb/test/experiment.test.ts` | 2026-12-16 | None | Pass |
| HC-01–09 | [Hook contract results](../../../tools/verify/hooks/results/2.1.332.md) | 2026-12-02 | The pinned version is still 2.1.332 | Pass |
| HC-21 | Plan appendix E.2 | 2026-12-01 | The pinned version is still 2.1.332 | Pass |
| The LOC checker blocks violating PRs in CI | LOC-CI round 2 (PR 32) in the GitHub results | 2026-12-16 | None | Pass |

- The clean clone of `fwb verify` has no dependencies, so most BH tests are skipped there (FB-0008). The result comes from local and CI runs.

## 2. Required HC Items

- The plan did not say which HC items are required. The Leader set them to HC-01–09 (2026-12-16).
- HC-10 was measured for manual compaction only. Automatic compaction could not be triggered in a test, so it is undetermined. It will be observed in a real long task (DS-03 OQ-02).

## 3. Not Measured

| Item | Reason | Next |
|---|---|---|
| V-01–05 on macOS | No device. Plan §5.5 requires only the Leader's main development host | When a device is available (DS-01 OQ-04) |
| HC-10 automatic compaction | It did not happen in the test | Observe in a long task |
| Moving `fwb verify` to `packages/sandbox` | Not an exit condition | W0-17 candidate (DS-02 section 12, step 9) |

## 4. Build Harness Review (D-11)

**Decision: Phase 1 keeps using `fwb`.**

- Of 22 tasks, 17 finished and 5 were cancelled. Four of the cancelled tasks (W0-12, W0-12b, W0-13b, W0-15) hit the review limit.
- So W0-17 first fixes the rule for when to stop reviewing (FB-0019).
- The ratio of process time to build time was not measured. Stage times in the chain include idle time and time spent waiting for the Leader.

## 5. Size of `work/` (DS-02 OQ-04)

- 22 tasks take 1.9 MB on disk, about 1.2 MB by file size. About 40% is `review-round*` verdict files.
- It stays as is. DS-02 OQ-07 decides how to archive it before the Phase 1 gate.

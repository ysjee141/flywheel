# Phase 0 Design Document Confirmation Checklist

| Item | Value |
|---|---|
| Target | DS-01–06 (Phase 0 documents) |
| Basis | Plan Appendix B item 1, Appendix G design readiness conditions |
| Confirmed by | Leader |

**Conclusion: Before Phase 0 work (W0) starts, the Leader checks DS-01–06 with this list and changes their status to "Confirmed".** Items that need measurement do not block confirmation. They are checked in W0 tasks, and if results differ from the design, the documents are corrected.

## 1. Confirmation Procedure

1. The Leader checks the items in section 2 (common) and section 3 (per document) for each document.
2. Points to fix are written with the document ID and section number. Claude applies them, changing Korean and English together.
3. When all items are done, change each document's status from "Draft" to "Confirmed" and update the `README.md` list.
4. Merge the confirmed documents into `main` through a PR (squash), following the `main` ruleset (DS-06).
5. Start W0 work after the merge. First do W0-10 (HC-21, HC-22) and W0-11 (Codex token refresh), because their results can change the premises of the Phase 1 design.

## 2. Common Checks (every document)

- [ ] Reading only the conclusion (section 1) shows what will be built.
- [ ] Every out-of-scope item has an owning document (section 3).
- [ ] "Do Not" (section 13) matches the Leader's intent.
- [ ] Test IDs exist in plan Appendix E and match the document's test cases (section 10).
- [ ] Every "needs checking" item names the task that checks it.
- [ ] Paths in the change scope (section 11) match the repository structure in plan §18.

## 3. Per-Document Checks

| Document | Decisions the Leader confirms now | Measurements passed to W0 tasks |
|---|---|---|
| DS-01 Execution isolation | Agents run as the dedicated OS user `fw-agent`, with a single sudo rule for the launcher. Four isolation layers. WSL2 automount changes to `umask=077` (may affect the Leader's Windows-side work, OQ-03) | OQ-01, 02 (W0-2), OQ-04 (W0-9) |
| DS-02 Build harness `fwb` | `fwb` is not a security boundary. The `work/` records are committed to the repository. Merge is a PR squash followed by a tree comparison. `analysis.md` and `design.md` use a reduced Spec template (section 5.11) | OQ-01, 03 (W0-6), OQ-02 (W0-7), OQ-04 (W0-8) |
| DS-03 Hook entry point and policy | Hooks are not a security boundary (D-02). Policy deployments are root-owned hash folders. Self-modification paths open only through the platform change profile | OQ-01–03, 05 (W0-1) |
| DS-04 Approval prototype | Two phone passkeys (iPhone primary, Android backup, D-20). No PC authenticator is registered. If RP ID `localhost` does not work with phone hybrid, switch to two FIDO2 security keys (OQ-05). Is this fallback acceptable? | OQ-01, 02, 04, 05 (W0-5) |
| DS-05 Check tools and schemas | Rule IDs of the 4 checkers. The noun chain check only warns for the first 4 weeks. The template check (`DOC-TEMPLATE`) turns on from Phase 1 documents | OQ-01, 03 (W0-13) |
| DS-06 GitHub repository setup | Public repository, GitHub Free; `main` allows only PR and squash, with no bypass actors. Fine-grained tokens per repository | OQ-01 (W0-4), OQ-02 (W1-11) |

## 4. Confirmation Record

| Document | Checked on | Changes | Status |
|---|---|---|---|
| DS-01 | 2026-12-01 | None | Confirmed |
| DS-02 | 2026-12-01 | None | Confirmed |
| DS-03 | 2026-12-01 | None | Confirmed |
| DS-04 | 2026-12-01 | Accepted the DS-04 OQ-05 fallback (two FIDO2 security keys) | Confirmed |
| DS-05 | 2026-12-01 | None | Confirmed |
| DS-06 | 2026-12-01 | None | Confirmed |

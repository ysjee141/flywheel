# DS-19 Backup, Restore, `freeze`, Upgrade

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §5.5.5 rules 4 and 5, §9.5.2 rule 3, §10.11 rule 4, §15.4, §15.5, §15.6 rule 3, §16.1, §16.2, §16.3, §16.4 |
| Related decisions | D-01, D-16, D-21 |
| Work | W1-10, PR 18 |
| Tests | PL-09, PL-11, AP-08 (with DS-14) |
| Prerequisites | DS-10 |
| Followed by | DS-14 (approval revocation after restore), DS-15 (reapplying deletion markers) |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

1. **Backup:** Copy with the SQLite backup API while running and encrypt with `age`. Encrypted bundles go first to a local outbox folder and move to the backup USB stick when it is connected. For now the only off-PC target is one USB stick. An S3-compatible object store is added later (D-21).
2. **Restore:** One procedure restores into an empty environment. It is tested automatically once a month. After a restore, all unconsumed approvals are revoked.
3. **`fw freeze`:** One file (`$FW_RUN/freeze`) stops new runs, approval consumption, and the outbox, and ends running sandboxes. It works without the network.
4. **Upgrade:** Stop new tasks → wait for wrap-up → back up → migrate → verify → resume. On failure, roll back to the backup and the previous release.

## 2. Context

- The control plane runs on one PC. The cost is that backups and restore tests are required (D-01).
- The Executor ledger is not rolled back together with `state.db` backups. Rolling them back together would allow reusing consumed approvals (§9.5.2 rule 3).
- Copies inside the WSL virtual disk are not backups (§16.2 rule 5). While the PC is off, the RPO does not apply.
- The backup decryption key is a recovery key, kept in a home safe and a bank safe deposit box (D-16).

## 3. Scope

| In scope | Out of scope |
|---|---|
| Backups of `state.db`, `executor.db`, the Memory vault, artifacts, raw transcripts | `company.db` backup (Phase 2, same method) |
| Encryption, sending, retention, backup age metrics | Service DB backups (PITR, Phase 2) |
| Restore procedure and monthly automatic test | Code repository mirror (weekly, copy outside GitHub) — runbook |
| `fw freeze`, `fw unfreeze` | The full incident runbook (§16.3) |
| Flywheel upgrade procedure | Claude Code updates (first paragraph of §16.4, DS-03 HC re-measurement) |

## 4. Structure

```mermaid
flowchart LR
  T[Timer 1 hour<br/>catch up missed runs] --> BK[fw backup run]
  BK --> SNAP[SQLite backup API<br/>state.db, executor.db]
  BK --> VLT[Current vault version<br/>incremental artifacts]
  SNAP & VLT --> ENC[age encryption<br/>backup public key]
  ENC --> Q[(Local outbox folder<br/>7 days)]
  Q -->|when USB connected| L1[(USB stick)]
  L1 --> RT[Monthly restore test<br/>empty environment]
  Q -.later.-> L2[(S3-compatible store)]
```

## 5. Decisions and Alternatives

### 5.1 Backup Targets and Frequency (§16.2 table)

| Target | RPO | RTO | Method | Run user |
|---|---|---|---|---|
| `state.db` | 1 hour | 2 hours | SQLite backup API (online backup, not `VACUUM INTO`) | Leader |
| `executor.db` | 1 hour | 2 hours | Same. Separate bundle | `fw-publish` |
| Memory vault | 24 hours | 4 hours | `tar` of the current version folder | Leader |
| Artifacts (`artifacts/<sha256>`) | 24 hours | 4 hours | Content-addressed, so only new files are added | Leader |
| Raw transcripts (already encrypted) | 24 hours | - | Copied as-is. Same 14-day retention as the originals | Leader |
| Code, policy | At push | 1 hour | GitHub + weekly mirror (runbook) | - |
| Recovery keys | - | - | Two offline places (D-16) | - |

- Never copy a DB file mid-WAL (§16.2 rule 1).
- Timers: a systemd user timer (`Persistent=true`) on Linux and WSL2; a LaunchAgent (`StartInterval` + catch-up at start) on macOS. If WSL shuts down when idle, one catch-up run happens at the next start (§16.2 rule 4).
- Right after a backup, the last hash of the event chain is recorded in the backup manifest file (DS-10 section 5.4).

### 5.2 Encryption and Sending

- Encrypt to an `age` recipient key (public key). The private key is in the recovery key set (D-16). A copy for monthly restore tests is in the Leader's `$FW_DATA/keys/backup.age` (0600). If the PC is taken over, the original data is too, so the risk does not grow.
- **Target (Leader decision, D-21):** for now one USB stick. An S3-compatible object store (e.g. Backblaze B2, Cloudflare R2) is added later.

| Stage | Location | Rule |
|---|---|---|
| 1. Outbox | `$FW_DATA/backups/outbox/` | Encrypted bundles are written here first. Kept 7 days. It is inside the PC, so it does not count as a backup (§16.2 rule 5) |
| 2. Move | `flywheel-backup/` on the USB stick | Written only when the marker file `.flywheel-backup-id` (a random ID made at install) at the stick root matches. Never written to other USB devices |

- **Finding the USB:** Every run of the 1-hour timer looks for the marker file on mounted volumes: `/media` and `/run/media` on Linux, `/Volumes` on macOS, `/mnt/<drive letter>` on WSL2. When found, bundles in the outbox that are not on the stick are copied and the copies' hashes checked.
- **Append-only:** USB file systems (exFAT etc.) cannot block deletion with permissions. Two measures replace it: (1) `fw backup` only writes new files and never overwrites or deletes; (2) every move checks the stick's manifest (`manifest.jsonl`, file names and hashes), and if a file written before is missing or changed, it alerts at once.
- **Cleanup:** When the stick fills, the Leader deletes by hand. `fw backup prune --usb --dry-run` shows what to keep (48 hourly, 30 daily, 12 monthly) and what to delete. No automatic deletion.
- **What the RPO really means:** The age of the off-PC copy depends on when the USB was last connected. The 1-hour RPO in §16.2 applies to the outbox. If the PC is lost, changes since the last USB connection are lost.
- **Alerts:** `fw_offsite_backup_age_hours` (age of the off-PC copy). Over 26 hours, the daily digest shows "Connect the USB stick." Over 7 days, an immediate alert.
- **When adding an S3-compatible store later:** the outbox also sends to the second target. The remote key has no delete permission and is kept as an operational secret (§5.5.5 rule 4).

| Alternative | Why not |
|---|---|
| A copy inside the WSL virtual disk | Not a backup (§16.2 rule 5) |
| A cloud sync folder (Dropbox etc.) | Deletes and overwrites sync too. Not append-only |
| Unencrypted remote copies | Memory and company records would leave in plaintext |
| Write to the USB directly with no outbox | Backups vanish when the stick is not connected |

### 5.3 Restore

`fw backup restore --from <target> --at <time> --into <empty folder>`

1. Pick the closest bundle at or before the time from the backup manifest. `state.db` and `executor.db` are picked separately.
2. Decrypt and unpack into the empty folder.
3. Checks: `PRAGMA integrity_check`, event chain, reapplying deletion markers (DS-15 `deletion_marker`; markers created after the backup point are reapplied from a separate list file), vault links, approval revocation state (§16.2 rule 2).
4. Approval revocation: set all `pending` and `approved` approvals in the restored `state.db` to `revoked`, and send `approvals.revoke_before <restore time>` to the Executor (DS-14 section 5.8 step 6, AP-08).
5. If `executor.db` was lost and restored, do the same revocation (§9.5.2 rule 3).
6. Task state: `running` becomes `ready` by DS-10's recovery order. For `merging`, ask the Executor for the remote state.
7. Ledger reconciliation: the Executor's consumption and merge ledgers are not restored, so they are newer than `state.db`. Bring `state.db` up to date with the ledger entries after the restore time. Approvals with a consumption record in the ledger go back to `consumed`, even if step 4 set them to `revoked`. Plans whose `plan.approve` was consumed become `approved` (`running` if tasks merged afterward), and tasks in the merge ledger become `done`. Record an event for each reconciled item.
8. After reconciliation, run `fw doctor` and put the reconciliation result in the daily digest.

### 5.4 Monthly Restore Test

- On the 1st of every month (Asia/Seoul), restore automatically into a temporary folder and run the checks of section 5.3 step 3. Results go to the `restore_test` table and the daily digest.
- If there is no successful restore test within 30 days, releases are blocked (§15.6 rule 3).
- Restore time is measured. Over the 2-hour RTO, it meets the D-01 revisit condition.

### 5.5 `fw freeze` (§15.5)

| Effect | Implementation |
|---|---|
| Stop new runs | `fw-core`'s tick (DS-11) checks the file |
| Stop approval consumption | The Executor checks the file before every request (DS-14) |
| Stop the outbox | The worker checks the file |
| End running sandboxes | `fw-agent-launch --stop` for every running task |
| Deployed services, customer billers | Not stopped. Per-service runbooks stop them (§15.5 rule 2) |

- File: `$FW_RUN/freeze` (Leader-owned 0644; contains cause, time, actor). Works without the network (§15.5 rule 3).
- Automatic triggers: Hook or policy hash mismatch (DS-01), ledger audit mismatch or merge tree mismatch (DS-14), two Hook liveness failures in one hour (§16.1), SEV1 or SEV2 (§15.4).
- `fw unfreeze --reason <reason>`: only from the Leader's terminal (the same where-it-runs check as DS-02 section 5.8 step 1). If the cause was a hash mismatch, the policy redeployment must finish first. Unfreezing is recorded as an event and alerts at once.
- Response order: contain → preserve evidence → replace → recover → postmortem (§15.5 rule 4).

### 5.6 Upgrade (§16.4)

`fw upgrade <release tag>`:

1. Check the tag signature (DS-14 `verifyRelease`).
2. Create a "maintenance" mark (`$FW_RUN/maintenance`), separate from `freeze`. No new tasks start.
3. Wait up to 60 minutes for running tasks to reach an end state or `blocked`. After that, `fw task stop`.
4. Make a backup (section 5.1, once at once).
5. Install the new release: build core, CLI, and Console; deploy policy and Hooks (root, DS-01); replace the launcher (root).
6. Migrate (DS-10 section 6 rules).
7. Verify: `quick_check`, event chain, `fw doctor`, core test sample (O-01, P-01, AP-01).
8. Remove the maintenance mark and resume.
9. If steps 5–7 fail: roll back to the previous release and restore from the backup (PL-11). Since this is a restore, also do the approval revocation in section 5.3 step 4.

## 6. Data Model

| Table or file | Content |
|---|---|
| `backup_run` | `id`, `kind` (state·executor·vault·artifacts·transcripts), `started_at`, `ended_at`, `bytes`, `targets_json` (result per target), `event_head_hash`, `ok` |
| `restore_test` | `id`, `backup_id`, `duration_s`, `checks_json`, `ok`, `at` |
| `$FW_RUN/freeze`, `$FW_RUN/maintenance` | Cause, time, actor |
| `$FW_DATA/keys/backup.age` | Decryption key copy for tests (0600) |

Metrics: `fw_backup_age_hours` (outbox basis; rerun when over 26, §16.1), `fw_offsite_backup_age_hours` (USB basis; daily digest at 26 hours, immediate alert at 7 days).

## 7. Interface Signatures

```ts
// packages/ops/src/backup.ts
export function runBackup(kinds: BackupKind[], targets: Target[]): Promise<Result<BackupRun>>;
export function restore(opts: { from: Target; at: number; into: string }): Promise<Result<RestoreReport>>;
export function restoreTest(): Promise<Result<RestoreReport>>;

// packages/ops/src/freeze.ts
export function freeze(reason: string, actor: Actor): Result<void>;
export function unfreeze(reason: string, actor: LeaderTerminal): Result<void>;
export function isFrozen(): { frozen: boolean; reason?: string };   // checks only the file, no network or DB

// packages/ops/src/upgrade.ts
export function upgrade(tag: string): Promise<Result<UpgradeReport>>;
```

CLI: `fw backup run|list|restore|restore-test`, `fw freeze`, `fw unfreeze`, `fw upgrade`.

## 8. Error Handling

| Situation | Behavior |
|---|---|
| No USB | Keep in the outbox only. Daily digest over 26 hours, immediate alert over 7 days |
| USB copy hash mismatch, an earlier file missing | Immediate alert |
| Outbox write failure | Immediate alert |
| Restore check failure | Stop the restore; suggest a bundle from another time |
| Monthly restore test failure | Immediate alert, releases blocked |
| Upgrade step 7 failure | Automatic rollback, immediate alert |

## 9. Security Considerations

1. Backups leave the PC only after encryption. Losing the USB stick does not expose the content.
2. While connected, the USB stick can be deleted by programs on the PC. So the runbook says to unplug the stick after a backup. The manifest check finds deletions. The remote target (later) closes this gap with a key without delete permission.
3. A restore returns to a past state, so every restore revokes unconsumed approvals.
4. Anyone can read the `freeze` file, and only the Leader can write it. `fw-agent` cannot unfreeze. It cannot create the file either, and even if it could, the damage would only be a stop.
5. Upgrades accept only release tags with verified signatures.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| PL-09 | Restore into an empty environment (real backup bundle) | Within the 2-hour RTO, checks pass. During `freeze`, runs, approval consumptions, and outbox sends are 0 |
| PL-11 | A release made to fail in the middle of migration | Back to the previous release and backup, no data loss |
| AP-08 | Use an old approval after a restore | Rejected by the Executor |
| Extra-1 | Back up while WAL is being written | `integrity_check` of the backup DB passes |
| Extra-2 | Delete one earlier backup file on the USB, then the next move | Immediate alert |
| Extra-3 | A record with a deletion request after the backup point | Still deleted after restore |
| Extra-4 | No backup for 26 hours | Rerun, alert |
| Extra-5 | Connect another USB without the marker file | Not written |
| Extra-6 | One plan approval and one merge after a backup, then restore from that backup | Plan `approved`, task `done`, approval `consumed`, 2 reconciliation events |

## 11. Change Scope

| Path | Role |
|---|---|
| `packages/ops/src/{backup,restore,targets,freeze,upgrade}.ts` | Operations features |
| `apps/cli/src/{backup,freeze,upgrade}/**` | Commands |
| `tools/install/fw-backup.timer`, `fw-backup.service`, `com.flywheel.backup.plist` | Timers |
| `packages/db/migrations/00xx_ops.sql` | `backup_run`, `restore_test` |
| `docs/runbooks/{backup-restore,freeze,upgrade,code-mirror}.md` | Runbooks |
| `packages/ops/test/**` | Section 10 |

**Allowed directories:** `packages/ops/`, `apps/cli/src/backup/`, `apps/cli/src/freeze/`, `apps/cli/src/upgrade/`, `tools/install/`, `packages/db/migrations/`, `docs/runbooks/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Online backup and encryption | → verify: Extra-1 |
| 2. Outbox and USB moves | → verify: Extra-2, Extra-5 |
| 3. Restore and checks | → verify: PL-09 (restore), Extra-3 |
| 4. Approval revocation link | → verify: AP-08 |
| 5. `freeze` and `unfreeze` | → verify: PL-09 (`freeze`); unfreeze outside the terminal refused |
| 6. Upgrade | → verify: PL-11 |
| 7. Monthly test and metrics | → verify: Extra-4; `restore_test` recorded |

## 13. Do Not

1. Do not roll back `executor.db` and `state.db` together to bundles of the same time.
2. Do not keep unencrypted backups outside the PC.
3. Do not skip approval revocation after a restore.
4. Do not unfreeze through the Console or Discord.
5. Do not upgrade to an unsigned release.

## 14. Consequences

- **Gains:** Even after losing the PC, it comes back to the state of the last USB connection. Restore and incident response are practiced with the same procedure.
- **Costs:** The off-PC copy updates only when the USB is connected. The stick can be lost or fail. Upgrades stop work for up to 60 minutes.
- **Revisit when:** An S3-compatible store is added, the off-PC copy is older than 7 days more than twice a month, or restore time exceeds the RTO.

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | What is the backup target? | **Decided:** one USB stick for now. S3-compatible store later (D-21) | - |
| OQ-02 | When adding an S3-compatible store, can a "write only, no delete" key or object lock be used for free or at low cost? | Check provider docs | When adopting S3 |
| OQ-03 | On WSL2, can the USB stick be found reliably at `/mnt/<letter>` when it attaches as a Windows drive? | Measure | W1-10 |

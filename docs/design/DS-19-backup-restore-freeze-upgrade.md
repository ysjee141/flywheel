# DS-19 백업, 복원, `freeze`, 업그레이드

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §5.5.5 규칙 4·5, §9.5.2 규칙 3, §10.11 규칙 4, §15.4, §15.5, §15.6 규칙 3, §16.1, §16.2, §16.3, §16.4 |
| 관련 결정 | D-01, D-16 |
| 작업 | W1-10, PR 18 |
| 시험 | PL-09, PL-11, AP-08(DS-14와 함께) |
| 선행 문서 | DS-10 |
| 후속 문서 | DS-14(복원 뒤 승인 폐기), DS-15(삭제 표식 재적용) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

1. **백업:** SQLite 백업 API로 실행 중에 복사하고, `age`로 암호화해 두 곳에 보낸다. 백업 계정은 추가만 되고 삭제는 안 된다(§16.2 규칙 1).
2. **복원:** 빈 환경에 복원하는 절차 하나를 쓴다. 월 1회 자동 시험한다. 복원 뒤에는 소비되지 않은 승인을 모두 폐기한다.
3. **`fw freeze`:** 파일 하나(`$FW_RUN/freeze`)로 새 실행, 승인 소비, outbox를 멈추고 실행 중 샌드박스를 끝낸다. 네트워크 없이 동작한다.
4. **업그레이드:** 새 작업 중지 → 마무리 대기 → 백업 → 마이그레이션 → 검증 → 재개. 실패하면 백업과 이전 릴리스로 돌아간다.

## 2. 맥락

- 제어 평면은 PC 한 대에서 돈다. 대가로 백업과 복원 시험이 필수다(D-01).
- Executor 원장은 `state.db` 백업과 함께 되돌리지 않는다. 함께 되돌리면 소비된 승인을 다시 쓸 수 있다(§9.5.2 규칙 3).
- WSL 가상 디스크 안의 사본은 백업이 아니다(§16.2 규칙 5). PC가 꺼져 있으면 RPO는 적용되지 않는다.
- 백업 복호화 키는 복구 키다. 집 금고와 은행 대여금고에 둔다(D-16).

## 3. 범위

| 범위 안 | 범위 밖 |
|---|---|
| `state.db`, `executor.db`, Memory 볼트, 아티팩트, 기록 원본의 백업 | `company.db` 백업 (Phase 2, 같은 방식) |
| 암호화, 보내기, 보존, 백업 나이 지표 | 서비스 DB 백업(PITR, Phase 2) |
| 복원 절차와 월간 자동 시험 | 코드 저장소 미러(주간, GitHub 밖 사본) — 런북 |
| `fw freeze`, `fw unfreeze` | 사고 대응 전체 런북(§16.3) |
| Flywheel 업그레이드 절차 | Claude Code 갱신 (§16.4 첫 문단, DS-03 HC 재측정) |

## 4. 구조

```mermaid
flowchart LR
  T[타이머 1시간<br/>놓친 실행 보충] --> BK[fw backup run]
  BK --> SNAP[SQLite 백업 API<br/>state.db, executor.db]
  BK --> VLT[볼트 현재 버전<br/>아티팩트 증분]
  SNAP & VLT --> ENC[age 암호화<br/>백업 공개 키]
  ENC --> L1[(대상 1)]
  ENC --> L2[(대상 2)]
  L1 & L2 --> RT[월 1회 복원 시험<br/>빈 환경]
```

## 5. 결정과 대안

### 5.1 백업 대상과 주기 (§16.2 표)

| 대상 | RPO | RTO | 방법 | 실행 사용자 |
|---|---|---|---|---|
| `state.db` | 1시간 | 2시간 | SQLite 백업 API(`VACUUM INTO`가 아닌 온라인 백업) | 메이커 |
| `executor.db` | 1시간 | 2시간 | 같음. 별도 묶음 | `fw-publish` |
| Memory 볼트 | 24시간 | 4시간 | 현재 버전 폴더를 `tar` | 메이커 |
| 아티팩트(`artifacts/<sha256>`) | 24시간 | 4시간 | 내용 주소라 새 파일만 증분 | 메이커 |
| 기록 원본(암호화된 상태) | 24시간 | - | 그대로 복사. 14일 보존 규칙은 원본과 같다 | 메이커 |
| 코드, 정책 | 푸시 시점 | 1시간 | GitHub + 주간 미러(런북) | - |
| 복구 키 | - | - | 오프라인 2곳(D-16) | - |

- WAL 중인 DB 파일을 그냥 복사하지 않는다(§16.2 규칙 1).
- 타이머: Linux·WSL2는 systemd 사용자 타이머(`Persistent=true`), macOS는 LaunchAgent(`StartInterval` + 시작 때 보충). WSL이 유휴로 꺼지면 다음 시작 때 한 번 보충한다(§16.2 규칙 4).
- 백업 직후 이벤트 사슬의 마지막 해시를 백업 목록 파일에 함께 기록한다(DS-10 본문 5.4절).

### 5.2 암호화와 보내기

- `age` 수신자 키(공개 키)로 암호화한다. 개인 키는 복구 키 묶음에 있다(D-16). 월간 복원 시험용 사본은 메이커의 `$FW_DATA/keys/backup.age`(0600)에 둔다. PC가 장악되면 어차피 원본 데이터도 장악되므로 위험이 늘지 않는다.
- 대상은 두 곳이다. 한 곳은 PC 밖 물리 매체, 한 곳은 원격이다. **메이커 결정 필요(OQ-01).** 제안:

| 대상 | 제안 | 추가 전용 확보 방법 |
|---|---|---|
| 대상 1 | 외장 디스크(연결돼 있을 때만) | 백업 전용 폴더에 쓰기만, 지우기는 메이커가 수동 |
| 대상 2 | S3 호환 객체 저장소(예: Backblaze B2, Cloudflare R2) | 객체 잠금(보존 기간) 또는 삭제 권한 없는 쓰기 전용 키 |

- 보내기 도구: `rclone`(S3 호환) 또는 직접 업로드. 원격 키는 운영 비밀값이다(§5.5.5 규칙 4).
- 보존: 시간별 48개, 일별 30개, 월별 12개. 추가 전용이므로 정리는 저장소의 수명 주기 규칙이 한다. 메이커 계정으로만 바꿀 수 있다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| WSL 가상 디스크 안의 사본 | 백업이 아니다(§16.2 규칙 5) |
| 클라우드 동기화 폴더(Dropbox 등) | 지우기와 덮어쓰기가 동기화된다. 추가 전용이 아니다 |
| 암호화 없이 원격 | Memory와 회사 기록이 밖에 평문으로 나간다 |

### 5.3 복원

`fw backup restore --from <대상> --at <시각> --into <빈 폴더>`

1. 백업 목록에서 시각 이전의 가장 가까운 묶음을 고른다. `state.db`와 `executor.db`는 따로 고른다.
2. 복호화하고 풀어 빈 폴더에 둔다.
3. 검사: `PRAGMA integrity_check`, 이벤트 사슬, 삭제 표식 재적용(DS-15 `deletion_marker` — 백업 시점 뒤에 생긴 표식은 별도 목록 파일에서 다시 적용), 볼트 링크, 승인 폐기 상태(§16.2 규칙 2).
4. 승인 폐기: 복원한 `state.db`의 `pending`·`approved` 승인을 모두 `revoked`로 바꾸고, Executor에 `approvals.revoke_before <복원 시각>`을 보낸다(DS-14 본문 5.8절 6번, AP-08).
5. `executor.db`를 잃어 복원한 경우에도 같은 폐기를 한다(§9.5.2 규칙 3).
6. 작업 상태: `running`은 DS-10 복구 순서로 `ready`가 된다. `merging`은 Executor에 원격 상태를 묻는다.

### 5.4 월간 복원 시험

- 매월 1일(Asia/Seoul) 자동으로 임시 폴더에 복원하고 본문 5.3절 3번 검사를 돈다. 결과는 `restore_test` 표와 하루 요약에 남긴다.
- 30일 안에 성공한 복원 시험이 없으면 릴리스를 막는다(§15.6 규칙 3).
- 복원 시간을 잰다. RTO 2시간을 넘으면 D-01 재검토 조건이다.

### 5.5 `fw freeze` (§15.5)

| 효과 | 구현 |
|---|---|
| 새 실행 중지 | `fw-core`의 틱(DS-11)이 파일을 확인 |
| 승인 소비 중지 | Executor가 모든 요청 전에 파일 확인(DS-14) |
| outbox 중지 | 작업자가 파일 확인 |
| 실행 중 샌드박스 종료 | `fw-agent-launch --stop`을 모든 실행 중 작업에 |
| 배포된 서비스, 고객 청구기 | 멈추지 않는다. 서비스별 런북으로 멈춘다(§15.5 규칙 2) |

- 파일: `$FW_RUN/freeze`(메이커 소유 0644, 내용은 원인, 시각, 행위자). 네트워크 없이 동작한다(§15.5 규칙 3).
- 자동 발동: Hook·정책 해시 불일치(DS-01), 원장 감사 불일치·병합 트리 불일치(DS-14), Hook 생존 확인 1시간 2회(§16.1), SEV1·SEV2(§15.4).
- `fw unfreeze --reason <사유>`: 메이커 터미널에서만(DS-02 본문 5.8절 1번과 같은 실행 위치 검사). 원인이 해시 불일치면 정책 재배포가 먼저 끝나야 한다. 해제는 이벤트로 남고 즉시 알림이 간다.
- 대응 순서: 격리 → 증거 보존 → 교체 → 복구 → 사후 검토(§15.5 규칙 4).

### 5.6 업그레이드 (§16.4)

`fw upgrade <릴리스 태그>`:

1. 태그 서명을 확인한다(DS-14 `verifyRelease`).
2. `freeze`와 다른 "유지 보수" 표시(`$FW_RUN/maintenance`)를 만든다. 새 작업을 시작하지 않는다.
3. 실행 중 작업이 끝 상태나 `blocked`가 될 때까지 최대 60분 기다린다. 넘으면 `fw task stop`.
4. 백업을 만든다(본문 5.1절, 즉시 1회).
5. 새 릴리스를 설치한다: 코어·CLI·Console 빌드, 정책·Hook 배포(root, DS-01), 실행기 교체(root).
6. 마이그레이션(DS-10 본문 6절 규칙).
7. 검증: `quick_check`, 이벤트 사슬, `fw doctor`, 핵심 시험 묶음(O-01, P-01, AP-01 표본).
8. 유지 보수 표시를 지우고 재개한다.
9. 5~7에서 실패하면: 이전 릴리스로 되돌리고 백업으로 복원한다(PL-11). 복원이므로 본문 5.3절 4번 승인 폐기도 한다.

## 6. 데이터 모델

| 표·파일 | 내용 |
|---|---|
| `backup_run` | `id`, `kind`(state·executor·vault·artifacts·transcripts), `started_at`, `ended_at`, `bytes`, `targets_json`(대상별 결과), `event_head_hash`, `ok` |
| `restore_test` | `id`, `backup_id`, `duration_s`, `checks_json`, `ok`, `at` |
| `$FW_RUN/freeze`, `$FW_RUN/maintenance` | 원인, 시각, 행위자 |
| `$FW_DATA/keys/backup.age` | 시험용 복호화 키 사본(0600) |

지표: `fw_backup_age_hours`(26 초과 시 재실행, §16.1).

## 7. 인터페이스 시그니처

```ts
// packages/ops/src/backup.ts
export function runBackup(kinds: BackupKind[], targets: Target[]): Promise<Result<BackupRun>>;
export function restore(opts: { from: Target; at: number; into: string }): Promise<Result<RestoreReport>>;
export function restoreTest(): Promise<Result<RestoreReport>>;

// packages/ops/src/freeze.ts
export function freeze(reason: string, actor: Actor): Result<void>;
export function unfreeze(reason: string, actor: MakerTerminal): Result<void>;
export function isFrozen(): { frozen: boolean; reason?: string };   // 네트워크·DB 없이 파일만 확인

// packages/ops/src/upgrade.ts
export function upgrade(tag: string): Promise<Result<UpgradeReport>>;
```

CLI: `fw backup run|list|restore|restore-test`, `fw freeze`, `fw unfreeze`, `fw upgrade`.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 대상 하나 실패 | 다른 대상은 계속. 실패 대상은 다음 주기에 재시도. 26시간 넘게 한 대상이라도 실패면 알림 |
| 두 대상 모두 실패 | 즉시 알림 |
| 복원 검사 실패 | 복원 중단, 다른 시각의 묶음 제안 |
| 월간 복원 시험 실패 | 즉시 알림, 릴리스 차단 |
| 업그레이드 7단계 실패 | 자동 되돌리기, 즉시 알림 |

## 9. 보안 고려

1. 백업은 암호화한 뒤에만 PC를 떠난다. 원격 계정은 삭제 권한이 없다. 랜섬웨어나 털린 계정이 백업을 지우지 못한다.
2. 복원은 과거 상태로 돌아가는 일이다. 그래서 복원마다 소비되지 않은 승인을 폐기한다.
3. `freeze` 파일은 누구나 읽고, 메이커만 쓴다. `fw-agent`는 `freeze`를 풀 수 없다. 만들 수도 없지만, 만들 수 있다 해도 피해는 멈춤뿐이다.
4. 업그레이드 릴리스는 서명을 확인한 태그만 받는다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| PL-09 | 빈 환경 복원(실제 백업 묶음) | RTO 2시간 안, 검사 통과. `freeze` 중 실행·승인 소비·outbox 0건 |
| PL-11 | 마이그레이션 중간에 실패하도록 만든 릴리스 | 이전 릴리스와 백업으로 복귀, 데이터 손실 없음 |
| AP-08 | 복원 뒤 이전 승인 사용 | Executor가 거부 |
| 추가-1 | WAL에 쓰는 중 백업 | 백업 DB의 `integrity_check` 통과 |
| 추가-2 | 원격 백업 키로 삭제 시도 | 거부 |
| 추가-3 | 백업 시점 뒤 삭제 요청이 있었던 레코드 | 복원 뒤에도 삭제 상태 |
| 추가-4 | 26시간 백업 없음 | 재실행, 알림 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/ops/src/{backup,restore,targets,freeze,upgrade}.ts` | 운영 기능 |
| `apps/cli/src/{backup,freeze,upgrade}/**` | 명령 |
| `tools/install/fw-backup.timer`, `fw-backup.service`, `com.flywheel.backup.plist` | 타이머 |
| `packages/db/migrations/00xx_ops.sql` | `backup_run`, `restore_test` |
| `docs/runbooks/{backup-restore,freeze,upgrade,code-mirror}.md` | 런북 |
| `packages/ops/test/**` | 본문 10절 |

**허용 디렉터리:** `packages/ops/`, `apps/cli/src/backup/`, `apps/cli/src/freeze/`, `apps/cli/src/upgrade/`, `tools/install/`, `packages/db/migrations/`, `docs/runbooks/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 온라인 백업과 암호화 | → 검증: 추가-1 |
| 2. 대상 1·2 보내기와 추가 전용 | → 검증: 추가-2 |
| 3. 복원과 검사 | → 검증: PL-09(복원), 추가-3 |
| 4. 승인 폐기 연결 | → 검증: AP-08 |
| 5. `freeze`·`unfreeze` | → 검증: PL-09(`freeze`), 터미널 밖 해제 거부 |
| 6. 업그레이드 | → 검증: PL-11 |
| 7. 월간 시험과 지표 | → 검증: 추가-4, `restore_test` 기록 |

## 13. 하지 말 것

1. `executor.db`와 `state.db`를 같은 시각의 묶음으로 함께 되돌리지 않는다.
2. 암호화하지 않은 백업을 PC 밖에 두지 않는다.
3. 복원 뒤 승인 폐기를 건너뛰지 않는다.
4. `freeze`를 Console이나 Discord로 풀지 않는다.
5. 서명이 없는 릴리스로 업그레이드하지 않는다.

## 14. 결과

- **얻는 것:** PC를 잃어도 1시간 이내 상태로 돌아온다. 복원과 사고 대응이 같은 절차로 연습된다.
- **대가:** 원격 저장소 비용과 키 관리. 업그레이드 때 작업이 최대 60분 멈춘다.
- **다시 검토할 조건:** 복원 시간이 RTO를 넘을 때, 백업 비용이 월 USD 5를 넘을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 백업 대상 2곳을 무엇으로 할까? (제안: 외장 디스크 + S3 호환 객체 저장소의 추가 전용 키) | **메이커 결정** | W1-10 전 |
| OQ-02 | 고른 객체 저장소에서 "쓰기만, 삭제 불가" 키나 객체 잠금을 무료 또는 저비용으로 쓸 수 있는가? | 공급자 문서 확인 | W1-10 |

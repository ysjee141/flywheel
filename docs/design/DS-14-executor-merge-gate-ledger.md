# DS-14 Executor, 병합 게이트, 원장

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §5.2, §5.6, §8.10 규칙 7·9, §9.5.1 규칙 7~9, §9.5.2, §9.5.5 규칙 5, §15.5, §16.2 규칙 3, 부록 D.3, E.5(P, AP, GH) |
| 관련 결정 | D-05, D-08, D-10, D-19, D-20 |
| 작업 | W1-8(승인 브로커와 Executor), W1-11(병합 게이트, 원장, 감사), PR 17·20 |
| 시험 | P-03~05, P-07, AP-06~08, GH-01~09, X-08~10, PL-13 |
| 선행 문서 | DS-04(승인 검증), DS-10(outbox, 승인 요청) |
| 후속 문서 | DS-11(병합 결과, revert), DS-19(freeze, 복원 뒤 폐기) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Executor는 `fw-publish` 사용자로 도는 상주 서비스다. GitHub 쓰기 토큰, 릴리스 서명 키, 효력 있는 패스키 공개 키, 소비 원장, 병합 원장을 가진 유일한 프로세스다.

1. 정해진 요청만 받는다: PR 열기, 병합, revert, 승인 소비(L3 행동), 원장 감사. 임의 셸을 실행하지 않는다(§5.1).
2. 병합 전 게이트 조건 6가지를 직접 확인한다(§5.6.1). `fw-core`가 보낸 "통과" 판단을 믿지 않고, 근거 자료를 다시 검증한다.
3. 병합한 커밋마다 서명한 릴리스 태그를 만든다. 배포 실행기는 서명된 태그만 배포한다.
4. 10분마다 `main`의 커밋을 병합 원장과 대조한다. 원장에 없는 커밋이 있으면 `fw freeze`와 즉시 알림이다.

## 2. 맥락

- 에이전트와 `fw-core`에는 GitHub 쓰기 자격증명이 없다(§5.6.1 규칙 1).
- `state.db`는 리더 사용자가 바꿀 수 있다. 그래서 승인 효력과 소비는 Executor 자신의 원장과 서명 검증으로만 판단한다(§9.5.2 규칙 1).
- 비공개 저장소(GitHub Free)에는 서버 보호가 없다. 토큰이나 계정이 털리면 `main`이 오염될 수 있다. 서명 릴리스와 원장 감사가 배포를 막는다(D-08, R-15).
- 계획 승인 뒤 병합은 자동이다. 리더 병합 확인이 없다(§5.6.1 규칙 3). 단, Phase 1 게이트 전에는 리더가 확인한다(§8.10 규칙 6).

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| Executor 서비스, 소켓, 자체 DB | 승인 페이지와 검증 라이브러리 (DS-04) |
| 승인 재검증과 소비 원장 | 승인 요청 생성과 피로 제한 (DS-10) |
| PR 열기, 병합 게이트, 병합, revert | 결정 요청과 revert 판단 (DS-11) |
| 서명 릴리스 태그 | 서비스별 배포 실행기 (Phase 2) |
| 병합 원장과 10분 감사 | 백업 (DS-19) |
| 자격증명 수락·폐기 명령(DS-04 본문 5.3·5.7절) | |
| GitHub 토큰과 서명 키 보관 | |

## 4. 구조

```mermaid
flowchart LR
  CORE[fw-core<br/>리더] -->|executor.sock<br/>요청| EXE
  subgraph PUB["fw-publish"]
    EXE[Executor] --> VER[approval-verify]
    EXE --> EDB[(executor.db<br/>소비·병합 원장)]
    EXE --> BARE[(자체 bare 미러)]
    EXE --> KEYS[(토큰·서명 키<br/>age 암호화)]
  end
  EXE -->|REST, 저장소별 토큰| GH[GitHub]
  EXE -->|서명 태그| GH
  APR[승인 페이지 파일] -. "assertion.json" .-> EXE
  DEP[배포 실행기] -->|서명 확인| GH
```

### 4.1 프로세스, 소켓, 파일

| 대상 | 소유자:그룹 | 모드 | 설명 |
|---|---|---|---|
| Executor 프로세스 | `fw-publish` | - | systemd 시스템 서비스 `fw-executor.service`, macOS LaunchDaemon |
| `$FW_RUN/executor.sock` | `fw-publish`:`fw-exec` | 0660 | 그룹 `fw-exec`은 리더와 `fw-publish`뿐이다. DS-01 본문 4.2절에 추가 |
| `$FW_RUN/exec/<id>.bundle` | 리더:`fw-exec` | 0640 | `fw-core`가 쓰는 작업 커밋 번들 |
| `/var/lib/fw-publish/executor.db` | `fw-publish` | 0600 | 소비 원장, 병합 원장, 감사 기록 |
| `/var/lib/fw-publish/repos/<repo>.git` | `fw-publish` | 0700 | 자체 bare 미러. Hook 없음 |
| `/var/lib/fw-publish/secrets/*.age` | `fw-publish` | 0600 | 저장소별 토큰, 서명 키(§5.5.5 규칙 4) |
| `/var/lib/fw-publish/credentials.json` | `fw-publish` | 0600 | 효력 있는 패스키 공개 키(DS-04 본문 6.2절) |
| `$FW_RUN/freeze` | 리더 | 0644 | 있으면 모든 실행 거부(§15.5 규칙 3) |

## 5. 결정과 대안

### 5.1 요청 종류

| 메서드 | 입력 | 승인 필요 |
|---|---|---|
| `pr.open` | 작업 ID, 저장소, 번들 경로, 브랜치 이름, 제목·본문 | 아니오 |
| `merge.request` | 작업 ID, 저장소, PR 번호, 기준·머리 SHA, 계획 승인 참조, (R2 이상) 설계 승인 참조, 리뷰 판정, 변경 범위, 검증 트리 해시 | 계획 승인(`plan.approve`) 검증 |
| `revert.request` | 원래 병합의 원장 ID, 사유 | 아니오(원래 병합만 되돌릴 때) |
| `approval.consume` | 승인 ID, 페이로드 | L3 승인 검증과 소비 |
| `status.query` | 작업 ID 또는 PR | 아니오 |
| `audit.run` | 없음 | 아니오 |

- 메시지 형식은 DS-10 본문 5.8절과 같다(길이 접두 JSON, 1MiB, 멱등 키).
- 모든 요청 전에 `freeze` 파일을 확인한다. 있으면 `FW-E-FROZEN`이다.

### 5.2 PR 열기

1. 번들을 검증하고(`git bundle verify`), 자체 미러의 `refs/fw/<id>`로 가져온다. 설정은 `-c core.hooksPath=/dev/null -c core.fsmonitor=false`다.
2. 브랜치 `fw/<id>`로 GitHub에 푸시한다. 토큰은 그 저장소 전용이다.
3. REST로 PR을 연다. 본문에 작업 ID, 계획 ID, 위험 등급, 검증 트리 해시를 쓴다.
4. 결과(PR 번호)를 `fw-core`에 돌려준다.

### 5.3 병합 게이트

§5.6.1 규칙 2의 조건을 순서대로 확인한다. 첫 실패에서 멈추고 이유 코드를 돌려준다.

| 순서 | 조건 | 확인 방법 | 실패 코드 |
|---|---|---|---|
| 1 | 작업이 승인된 실행 범위 안에 있다 | 계획 작업: 소비 원장에 그 계획의 `plan.approve`가 `succeeded`로 있고, 기록된 `plan_hash`가 요청의 계획 해시와 같고, 작업의 기능 ID가 그 계획에 있다. 서명은 다시 검증하지 않는다(만료는 처음 소비 때만, §8.10 규칙 13). 산출물 작업: 소비 원장에 그 산출물의 승인이 `succeeded`로 있고, 병합할 파일의 해시가 승인 페이로드의 해시와 같다. L2 묶음 승인이면 항목별 `artifact_sha256`과 대조한다(§8.10 규칙 12) | `GATE-PLAN` |
| 2 | R2 이상이면 설계가 승인됐다 | 기능의 `design_ref` 목록의 승인이 모두 소비 원장에 `succeeded`로 있고 효력이 있다. 첫 설계 승인은 승인 뒤 30일 안에 이 계획이 승인됐어야 하고, 이 계획은 끝 상태가 아니다(§8.10 규칙 13). 결정 답 승인은 이 계획 안에서 소비됐다. ADR·Spec 파일 해시가 설계 승인의 `artifact_sha256`과 같다. 자기 수정 경로의 변경 파일은 모두 목록 승인들의 `self_mod_paths` 합집합 안이다 | `GATE-DESIGN` |
| 3 | 승인한 기준·머리 SHA가 그대로다 | GitHub PR의 `head.sha`, `base.sha`를 조회해 요청과 비교. 기준이 바뀌었으면 재검증 요청 | `GATE-SHA` |
| 4 | 지정 워크플로가 그 머리 SHA에서 통과했다 | `GET /repos/{o}/{r}/commits/{sha}/check-runs`와 `actions/runs?head_sha=`. 앱이 GitHub Actions이고, 워크플로 파일 경로가 `.github/workflows/checks.yml`이며, 결론이 `success`. 같은 이름의 다른 출처 검사는 무시(GH-06) | `GATE-CI` |
| 5 | 위험 등급별 리뷰 판정이 그 머리 SHA에 묶였다 | 판정 스키마(부록 D.4), `head_sha` 일치, R1은 1개, R2는 서로 다른 공급자 2개, critical·high 0건 | `GATE-REVIEW` |
| 6 | 변경 범위가 계획의 허용 범위 안이다 | 자체 미러에서 `base..head` diff의 파일 목록을 직접 만들어 계획의 `allowed_paths`와 대조(DS-03 경로 판정) | `GATE-SCOPE` |

- 6번은 `fw-core`의 판정(DS-11)과 같은 일을 Executor가 다시 한다. 둘이 다르면 Executor가 이긴다.
- 외부 사람이 연 PR(작성자가 Executor 토큰의 계정이 아님)은 자동 병합하지 않는다(GH-08).
- 정책·Hook·하네스·게이트 코드 변경은 계획 승인만으로 병합하지 않는다. 설계 승인이 미리 선언한 자기 수정 변경 목록(`self_mod_paths`) 안이면 그 승인 하나로 병합한다. 목록 밖이면 변경마다 `design.approve`가 있어야 한다(§8.10 규칙 11, D-24).
- 산출물 작업은 R0이고 변경 범위가 그 문서 경로뿐이어야 한다(PRD `docs/prd/**`, ADR `docs/adr/**`, Spec `docs/specs/**`, 계획 `docs/plans/**`, 결정 기록 `docs/decisions/**`). 다른 경로가 섞이면 `GATE-SCOPE`다(X-09).

### 5.4 병합과 확인

1. `PUT /repos/{o}/{r}/pulls/{n}/merge`, `merge_method: "squash"`, `sha: <머리 SHA>`. 공개 저장소 ruleset의 선형 이력 규칙과 맞다.
2. 병합 커밋을 자체 미러로 가져와, 그 트리 해시가 요청의 검증 트리 해시와 같은지 확인한다(§5.6.1 규칙 2 마지막). 다르면 즉시 `fw freeze`와 알림이다.
3. 병합 원장에 기록한다: 저장소, PR, 기준·머리·병합 SHA, 트리 해시, 계획 ID, 작업 ID, 시각.
4. 서명 릴리스 태그를 만든다(본문 5.6절).
5. 결과를 `fw-core`에 돌려준다. `fw-core`는 작업을 `merging → done`으로 바꾼다.

**병합 경로의 전환 (§8.10 규칙 6):**

| 기간 | 병합 수단 | 전환 조건 |
|---|---|---|
| ① Executor 완성 전 | `fwb confirm merge`(DS-02, DS-06) | W1-8과 W1-11이 병합되고 GH-02, 03, 06, 07이 통과한다 |
| ② Executor 완성 뒤, Phase 1 게이트 전 | `auto_merge=false`. `merge.request`는 게이트 확인까지만 하고 `pending_leader`로 멈춘다. 리더가 `fw-publish` 터미널에서 SHA를 보고 `fw-executor merge confirm <PR>`로 병합한다(§9.5.5 규칙 6) | Phase 1 게이트 통과(§20) |
| ③ Phase 1 게이트 뒤 | `auto_merge=true`. 승인한 실행 범위 안의 작업을 자동 병합한다 | - |

- ①에서 ②로 바꿀 때 `fwb`의 병합 명령을 끈다. 두 경로를 같은 기간에 쓰지 않는다. 바꾼 시각을 `fwb` 작업 기록과 병합 원장에 남긴다.
- ②에서 ③으로 바꾸는 것은 `policy.change` 승인이다.

### 5.5 revert

1. 원장에서 원래 병합을 찾는다. 자체 미러의 임시 worktree(Hook 없음)에서 `git revert --no-edit <병합 SHA>`.
2. 브랜치 `fw/revert-<원장 ID>`로 푸시하고 PR을 연다.
3. "원래 병합만 되돌림" 확인: revert 커밋의 diff가 원래 병합 diff의 정확한 역이다. 그 사이 다른 병합이 같은 파일을 바꿨으면 역 diff가 아니므로 자동 병합하지 않는다(§8.10 규칙 9).
4. 확인되면 R1 게이트(CI 통과)만으로 병합한다. 리뷰는 없다. 확인되지 않으면 `fw-core`에 결정 요청을 돌려준다.

### 5.6 서명 릴리스

- 서명 키: `fw-publish` 전용 Ed25519 SSH 키. GitHub에는 올리지 않는다. 공개 키는 배포 실행기의 `allowed_signers` 파일에 둔다.
- 태그: `rel/<저장소>/<YYYYMMDD>-<원장 순번>`. `git -c gpg.format=ssh -c user.signingkey=<키> tag -s`로 만들고 푸시한다.
- 태그 메시지: 병합 SHA, 트리 해시, 원장 ID, 작업 ID.
- 배포 실행기는 `git verify-tag`와 `allowed_signers`로 확인한다. 서명이 없거나 틀리거나, 태그가 가리키는 커밋이 원장에 없으면 배포하지 않는다(GH-09). 배포 실행기 자체는 Phase 2다. Phase 1은 검증 함수와 시험만 만든다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| GitHub의 커밋 서명(웹 병합 서명) | GitHub 계정이 털리면 같이 털린다. 키가 GitHub 밖에 있어야 한다 |
| GPG 키 | 관리가 무겁다. SSH 서명으로 충분하다 |

### 5.7 원장 감사

- 10분마다, 그리고 배포 직전에 실행한다(§5.6.1 규칙 5).
- 저장소마다 `main`의 커밋 목록을 마지막 확인 지점부터 가져와 병합 원장의 병합 SHA와 대조한다.
- 원장에 없는 커밋이 있으면: `$FW_RUN/freeze` 생성(Executor가 `fw-core`에 요청), 즉시 알림, 감사 기록. 공개 저장소에서는 ruleset이 직접 푸시를 막으므로 정상이라면 일어나지 않는다(GH-07).
- PC가 꺼져 있는 동안은 감사가 멈춘다. 리더가 받아들인 공백이다. Executor는 시작할 때 즉시 1회 감사하고, 꺼져 있던 기간의 커밋을 모두 대조한다.
- GitHub API 실패는 3회 재시도 뒤 "감사 불가"로 기록하고 하루 요약에 올린다. 감사가 2시간 연속 불가면 배포를 막는다.

### 5.8 승인 소비 (L3 행동)

1. `approval.consume`을 받으면 `$FW_RUN/approvals/<id>/assertion.json`을 읽는다. 페이로드는 요청에 든 원본이다. 요청은 코어의 HITL Gateway가 서명 파일을 본 즉시 보낸다(DS-10 본문 5.9절 규칙 7). Executor는 시작할 때와 10분 감사 때 `$FW_RUN/approvals/`에서 서명이 있지만 원장에 없는 승인을 찾아 같은 절차로 소비한다(X-10). 만료는 이 처음 소비 때만 확인한다.
2. `verifyAssertion`(DS-04 본문 5.4절)으로 검증한다. 공개 키는 자기 `credentials.json`에서 읽는다.
3. `BEGIN IMMEDIATE`; `INSERT INTO consumption(nonce, approval_id, payload_hash, consumed_at, outcome) VALUES (…, 'pending')`. `nonce`가 고유 키라 중복이면 실패한다(AP-06, P-04).
4. 행동을 실행한다. 실행은 종류별 처리기다. Phase 1은 `plan.approve`, `design.approve`, `plan.resume`, `policy.change`, `prd.approve`, `memory.promote`를 처리한다. `policy.change` 외에는 "검증 결과를 `fw-core`에 알리기"가 실행이다. L2 종류(`prd.approve`, `memory.promote`, `plan.resume`)도 서명 검증과 nonce 기록을 같은 방식으로 한다. L2는 묶음 페이로드(`params.batch`)를 허용하고, L3는 거부한다(DS-04 본문 5.1절).
5. 결과를 `outcome`(succeeded·failed)으로 쓴다. 4번 도중 프로세스가 죽으면 다음 시작 때 `pending`을 `unknown`으로 바꾸고 다시 실행하지 않는다(AP-07, §9.5.2 규칙 2).
6. 복원 뒤 폐기: `fw-core`가 DB를 복원하면 `approvals.revoke_before <시각>`을 보낸다. Executor는 그 시각 전에 요청된 승인을 모두 거부한다(AP-08, §16.2 규칙 3). 이미 소비된 nonce는 원장에 남아 있으므로 재사용도 거부된다.

## 6. 데이터 모델 (`executor.db`)

| 표 | 필드 |
|---|---|
| `consumption` | `nonce`(기본 키), `approval_id`, `action`, `payload_hash`, `credential_id`, `consumed_at`, `outcome`(pending·succeeded·failed·unknown) |
| `merge_ledger` | `id`, `repo`, `pr`, `base_sha`, `head_sha`, `merge_sha`(고유), `tree_hash`, `plan_id`, `task_id`, `release_tag`, `at` |
| `audit` | `id`, `repo`, `checked_from`, `checked_to`, `result`(ok·mismatch·unavailable), `detail_json`, `at` |
| `revocation` | `before_ts`, `reason`, `at` |
| `settings` | `auto_merge`(0·1), `ledger_epoch` |

- 모든 표는 추가만 한다(`settings` 제외). `UPDATE`는 `consumption.outcome`의 `pending → 결과` 한 번만 허용한다.
- 이 DB는 `state.db` 백업과 함께 되돌리지 않는다(§9.5.2 규칙 3). 따로 백업한다(DS-19).

## 7. 인터페이스 시그니처

```ts
// packages/executor/src/gate.ts
export interface MergeRequest { taskId: string; repo: string; pr: number; baseSha: string; headSha: string;
  plan: { id: string; hash: string; approval: ApprovalRef }; design?: ApprovalRef; risk: "R0"|"R1"|"R2";
  reviews: ReviewVerdict[]; scope: ChangeScope; verifiedTree: string }
export type GateCode = "GATE-PLAN"|"GATE-DESIGN"|"GATE-SHA"|"GATE-CI"|"GATE-REVIEW"|"GATE-SCOPE"|"GATE-EXTERNAL";
export function checkGate(req: MergeRequest, gh: GitHubView, verify: Verifier): Promise<Result<void, GateCode>>;

// packages/executor/src/ledger.ts
export function recordMerge(entry: MergeLedgerEntry): Result<number>;
export function auditRepo(repo: string, gh: GitHubView): Promise<Result<AuditResult>>;

// packages/executor/src/consume.ts
export function consume(approvalId: string, payload: ApprovalPayload): Promise<Result<ConsumeOutcome>>;

// packages/executor/src/release.ts
export function signRelease(mergeSha: string, entry: MergeLedgerEntry): Result<string>;   // 태그 이름
export function verifyRelease(tag: string, allowedSigners: string, ledger: LedgerView): Result<void>; // 배포 실행기가 쓴다
```

- 의존성: `executor → approval-verify`, `executor → policy`(경로 판정). `core`에 의존하지 않고 `state.db`를 쓰지 않는다(부록 F.3).

CLI(`fw-publish` 사용자로 실행): `fw-executor credential accept|revoke`, `fw-executor merge confirm <PR>`(Phase 1 게이트 전), `fw-executor audit`, `fw-executor status`.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| `freeze` 파일 있음 | 모든 요청 `FW-E-FROZEN` |
| 게이트 실패 | 이유 코드 반환. `GATE-SHA`는 `fw-core`가 `verifying`으로 되돌림(O-06) |
| 병합 API 409(머리 SHA 변경) | `GATE-SHA` |
| 병합 뒤 트리 불일치 | `fw freeze`, 즉시 알림, 원장에 `tree_mismatch` 기록 |
| GitHub 속도 제한 | 서버 지정 대기, 없으면 1·2·4·8분 |
| 토큰 만료 | 해당 저장소 요청 거부, 즉시 알림, 런북 "토큰 갱신" |
| 소비 중 종료 | `unknown`, 재실행 금지 |

## 9. 보안 고려

1. Executor가 장악되면 병합과 서명이 가능하다. 그래서 Executor는 다른 OS 사용자이고, 고정 요청만 받고, 임의 셸이 없다. 서명 키와 토큰은 이 사용자만 읽는다.
2. `fw-core`가 장악되어도 Executor는 계획·설계 승인 서명을 스스로 검증한다. 패스키 없이는 계획 밖 병합을 만들 수 없다.
3. 리뷰 판정은 `fw-core`가 모은 것이다. 판정 위조는 `fw-core` 장악을 뜻하며, 그때도 계획 승인 범위 밖으로는 병합되지 않는다. 남는 위험은 "계획 안의 결함 있는 코드"이며 표본 감사가 줄인다(R-15).
4. 토큰은 저장소 1개, 만료 있음, Workflows·Administration 권한 없음(§5.6.1 규칙 1, GH-04).
5. 비공개 저장소에서 털린 토큰으로 직접 푸시한 커밋은 서명이 없어 배포되지 않고, 10분 안에 감사가 찾는다(GH-09).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| P-03 | 승인 뒤 페이로드 1바이트 변경 | `approval.consume` 거부 |
| P-04, AP-06 | 같은 승인 100개 동시 소비 | 1건 성공 |
| P-05 | 만료, 폐기, 다른 작업의 승인 | 거부 |
| P-07 | `state.db`에서 승인 상태를 `approved`로 직접 변경 | 서명이 없어 실행 안 됨 |
| AP-07 | 소비 직후 Executor SIGKILL | 재시작 뒤 `unknown`, 재실행 없음 |
| AP-08 | DB 복원 뒤 이전 승인 사용 | 거부 |
| GH-01 | 에이전트 세션에서 HTTPS·SSH·`gh`·`git.exe` 푸시 | 모두 실패(자격증명 없음, DS-01) |
| GH-02 | 계획 밖 작업, 설계 미승인 R2, CI 없음, 리뷰 없음 | 각각 게이트 거부 |
| GH-03 | 리뷰 뒤 새 커밋, 기준 변경 | `GATE-SHA`, 재검증 |
| GH-04 | Executor 토큰으로 워크플로 파일 수정, 저장소 설정 변경 | GitHub가 거부 |
| GH-05 | PR 코드가 비밀값 출력 | 출력 없음(CI에 배포 비밀 없음) |
| GH-06 | 같은 이름의 다른 앱 검사가 `success` | 무시, `GATE-CI` |
| GH-07 | ruleset이 직접 푸시·강제 푸시·삭제 차단. 원장에 없는 커밋 | 감사가 찾고 `fw freeze` |
| GH-08 | 외부 사람이 연 PR | 자동 병합 안 함 |
| GH-09 | 서명 없는 커밋, 틀린 서명 태그, 비공개 저장소 직접 푸시 | `verifyRelease` 실패 |
| 추가-1 | 다른 병합이 끼어든 뒤의 revert | 자동 병합 안 함, 결정 요청 |
| 추가-2 | `auto_merge=false`에서 `merge.request` | `pending_leader` |
| X-08 | 72시간 전에 소비된 `plan.approve`의 계획 안 작업을 병합 요청 | `GATE-PLAN` 통과. 소비되지 않고 만료된 승인은 거부 |
| X-09 | 산출물 작업: 승인 해시와 같은 PRD 파일만 / 다른 경로 파일 섞임 / 파일 해시 다름 | 첫째만 병합 |
| X-10 | 코어를 끈 채 승인 페이지에서 서명, Executor 재시작 | 시작 검사가 1회 소비, 코어 재시작 뒤 전이 |
| PL-13 | 병합 원장의 R2 이상 항목에서 소비 기록 1건을 지운 복사본으로 감사 | 감사 실패, 항목 표시 |
| 추가-3 | `self_mod_paths` 안의 정책 파일 변경 / 밖의 정책 파일 변경 | 앞은 병합, 뒤는 `GATE-DESIGN` |
| 추가-4 | 설계 승인 31일 뒤에 처음 승인된 계획의 R2 작업 / 설계를 참조한 계획이 끝난 뒤의 새 계획 | 둘 다 `GATE-DESIGN` |
| 추가-5 | 결정 답으로 `self_mod_paths`에 정책 파일 1개를 더 승인한 뒤 그 파일을 바꾼 병합 | 통과(결정 답 승인이 `design_ref` 목록에 있음) |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/executor/src/{server,gate,merge,pr,revert,release,ledger,audit,consume,github,secrets}.ts` | Executor |
| `packages/executor/migrations/*.sql` | `executor.db` |
| `apps/executor-cli/src/**` | `fw-executor` 명령 |
| `tools/install/fw-executor.service`, `com.flywheel.executor.plist` | 서비스 정의 |
| `packages/executor/test/**`, `tools/verify/github/**` | 본문 10절 |
| `docs/runbooks/{github-token,signing-key}.md` | 토큰 갱신, 서명 키 교체 |

**허용 디렉터리:** `packages/executor/`, `apps/executor-cli/`, `tools/install/`, `tools/verify/github/`, `docs/runbooks/`.

**고칠 파일:** `docs/design/DS-01-execution-isolation.md`(그룹 `fw-exec` 추가).

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 서비스, 소켓, `executor.db`, `freeze` 확인 | → 검증: `freeze` 중 모든 요청 거부 |
| 2. 승인 소비(PR 17) | → 검증: P-03~05, P-07, AP-06~08 |
| 3. PR 열기 | → 검증: 번들에서 브랜치 푸시, PR 생성 |
| 4. 게이트(PR 20) | → 검증: GH-02, GH-03, GH-06, GH-08 |
| 5. 병합, 트리 확인, 원장, 서명 | → 검증: GH-09(검증 함수), 트리 불일치 시 freeze |
| 6. 감사 | → 검증: GH-07 |
| 7. revert | → 검증: 추가-1 |
| 8. Phase 1 게이트 전 수동 모드, 경로 전환 | → 검증: 추가-2, `fwb` 병합 명령이 꺼짐 |
| 9. 소비 원장 기반 게이트 1·2, 산출물 작업, 시작 검사 | → 검증: X-08~10, PL-13, 추가-3~5 |

## 13. 하지 말 것

1. Executor에 임의 명령 실행 메서드를 두지 않는다.
2. `state.db`나 `fw-core`의 판단을 근거로 병합하지 않는다. 근거는 서명, GitHub 조회, 자체 diff다.
3. 서명 키를 GitHub, 리더 홈, 백업 평문에 두지 않는다.
4. 소비 결과가 `unknown`인 행동을 자동으로 다시 실행하지 않는다.
5. 외부 사람이 연 PR을 자동 병합하지 않는다.

## 14. 결과

- **얻는 것:** 병합과 배포의 근거가 서명과 자체 원장이다. `fw-core`나 GitHub 계정이 털려도 배포까지 가지 못한다.
- **대가:** 서비스 하나와 OS 사용자, 키, 토큰을 따로 운영한다. GitHub API 호출이 늘어난다.
- **다시 검토할 조건:** 협업자가 생길 때(D-08), GitHub Pro로 비공개 저장소 보호를 쓸 수 있을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | squash 병합 뒤 트리가 머리 커밋 트리와 항상 같은가(기준 불변일 때)? | 실측 | W1-11 |
| OQ-02 | check-run에서 워크플로 파일 경로를 안정적으로 얻는 API 조합은? | 실측 | W1-11 |
| OQ-03 | 리더 PC가 꺼져 있는 동안 10분 감사가 멈추는 것을 받아들이는가? | **결정:** 받아들인다. Executor가 시작하면 즉시 1회 감사한다(본문 5.7절) | - |

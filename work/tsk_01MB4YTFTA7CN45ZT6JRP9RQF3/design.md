# 설계: W1-2f

ADR: docs/design/DS-10-control-plane.md (5.7절, 5.9절, 6절, 7절, 12절).

리더 결정(2026-12-31): 분석의 제안 1~7을 모두 승인했다. 결정 내용은 다음과 같다.

1. 표시 상태를 맞추는 데까지 만든다. `approval.consume` 전송, 소비 뒤 전이, `credential` 표는 W1-8이다.
2. 에이전트의 `approval.propose`는 `FW-E-UNSUPPORTED`로 둔다. 코어 안에서 부르는 함수만 만든다.
3. 피로 제한을 넘으면 거부한다. 대기열은 없다. 묶은 페이로드 하나가 1건이다. 하루는 0시(Asia/Seoul)부터다.
4. Gateway는 이벤트만 남긴다. outbox의 `notify.discord`는 W1-21이 만든다.
5. `approval` 표에 `payload_json`과 `view_json`을 둔다. 파일이 없으면 같은 nonce로 다시 쓴다.
6. 승인 폴더는 지금 `$FW_DATA/run/approvals`다. `/run/fw`로 옮겨 승인 페이지와 잇는 일은 W1-8이다.
7. 파일은 `fw-core`의 1초 반복에서 확인한다. inotify는 쓰지 않는다.

## 제안 방식과 대안

### 승인 표 `0004_approval.sql`

부록 D.2의 필드에 `payload_json`, `view_json`, `task_version`을 더한다.

- `task_version`은 요청할 때의 작업 버전이다. 작업이 그 뒤로 움직였으면 이 승인의 거부나 만료가 작업을 움직이지 않는다. Hook이 `running`에서 낸 승인이 나중에 다른 승인을 기다리는 작업을 막는 일을 피한다.
- 트리거는 허용 전이 7개만 통과시킨다. 묶인 값의 변경, 결정이 난 값의 변경, 삭제, 같은 ID나 nonce의 삽입을 거부한다. 오류는 모두 `FW-E-CONFLICT`다.
- `approved`와 `consumed`는 자격증명, 서명, 결정 시각이 있어야 한다. `consumed`는 소비 시각과 결과가 있어야 한다.

### 승인 요청 `proposeApproval(db, task, proposal, now?)`

검사 순서는 종류와 필드 → 작업 → 같은 요청 → 피로 제한 → 형식이다. 한 쓰기 트랜잭션에서 한다.

- 종류 표(`domain/approval.ts`)는 §9.5.3의 20종이다. 종류마다 만료, 묶음 허용, 필수 필드를 적는다. 필수 필드는 부록 D.3을 따른다.
- 호출자는 산출물의 바이트를 준다. 해시는 Gateway가 계산한다. 묶음 항목도 같다.
- 묶음은 `prd.approve`, `project.start`, `memory.promote`(최대 5건), `plan.resume`만 받는다. `service.advance`는 단계에 따라 L2나 L3인데 단계의 필드가 아직 없다. 그래서 묶음을 받지 않는다.
- 내용이 같은 대기 승인이 있으면 그 ID를 돌려준다. 새 행을 만들지 않고 상한을 쓰지 않는다.
- 하루 10건이나 작업당 2건을 넘으면 `FW-E-FATIGUE`다. 메시지에 다음 0시(Asia/Seoul)를 적는다. 거부, 만료, 폐기된 요청도 센다.
- 화면 자료(`what`, `why`, `undo`, `risk`, `cost`)는 코어의 호출자가 만든다. 에이전트 설명은 `agent_note`에 따로 둔다.
- 승인을 기다릴 작업은 먼저 `awaiting_approval`로 전이하고 요청한다. 호출자는 W1-14다.

이 함수는 파일을 쓰지 않는다. 파일은 다음 `syncApprovals`가 쓴다. 그래서 강제 종료와 재부팅의 복구가 보통 경로와 같다. 대가는 최대 약 1초의 지연이다.

### 파일과 상태 맞추기 `syncApprovals(db, root, { now?, gid? })`

열린 승인(`pending`, `approved`)마다 순서대로 한다.

| 순서 | 상황 | 동작 |
|---|---|---|
| 1 | 만료 시각이 지났다 | `expired`. 기다리던 작업은 `blocked(awaiting_approval)` |
| 2 | `approved`다 | 아무것도 하지 않는다. Executor를 기다린다 |
| 3 | `payload.json`이 없다 | 임시 파일에 쓰고 이름을 바꾼다 |
| 4 | `payload.json`의 내용이 다르다 | `approval.tamper_suspected`를 한 번 남기고 멈춘다. 파일은 증거로 둔다 |
| 5 | `denial.json`이 맞다 | `denied`. 기다리던 작업은 `cancelled` |
| 6 | `assertion.json`이 맞다 | `approved`. 작업은 움직이지 않는다 |
| 7 | 파일이 이 요청의 것이 아니다 | 상태를 두고 `approval.denial_refused`나 `approval.assertion_refused`를 한 번 남긴다 |

- 승인 폴더에는 `fw-approve`가 쓸 수 있다. 그래서 파일을 믿지 않는다. 상징 링크를 따라가지 않고, 일반 파일과 64KiB까지만 읽는다. `parseStrict`로 해석하고 승인 ID, 해시, 결정 시각의 범위를 본다.
- 서명은 여기서 검증하지 않는다. `approved`는 표시다. 효력은 Executor가 판정한다(DS-10 본문 13절 규칙 5).
- 작업을 먼저 전이하고 승인 행을 바꾼다. `transition`이 자기 트랜잭션을 쓰기 때문이다. 둘 사이에 멈추면 다음 호출이 행만 마저 바꾼다.
- 승인 하나의 실패는 나머지를 막지 않는다. 오류 문구를 돌려주고 `fw-core`가 표준 오류에 쓴다.
- `gid`가 있으면 `approvals/`는 2750, `approvals/<id>/`는 3770, 파일은 0640이다. 없으면 0700과 0600이다. sticky 비트는 `fw-approve`가 `payload.json`을 지우거나 바꾸지 못하게 한다.

### `fw-core`

1초 반복에서 `syncApprovals`를 먼저 부르고 outbox를 비운다. 첫 번째는 준비 줄을 쓰기 전에 끝난다. 이것이 시작 복구 4단계의 승인 부분이다. 읽기 전용이면 부르지 않는다. `gid`는 W1-8이 넘긴다. 지금은 `run/`이 0700이라 그룹을 주어도 승인 페이지가 들어갈 수 없다.

## 리더 확인 사항

분석의 제안에 없던 것이다. `fwb confirm design`은 이것도 승인한다.

1. **`task_version` 칸을 더한다.** 이유는 위에 있다.
2. **JSON Schema 2개를 만들지 않는다.** DS-05 본문 5.5절은 `approval-payload`와 `approval-assertion`을 DS-10의 작업에 맡겼다. 페이로드는 이미 `approval-verify`의 `checkPayload`가 부록 D.3을 검사한다. 서명 파일의 정식 검사는 Executor가 쓰므로 `approval-verify`에 두는 것이 맞다(Executor의 의존성은 그 패키지뿐이다). 그래서 W1-8에 넘기고 DS-05에 적는다.
3. **`denial.json`의 형식을 정한다.** `schema`, `approval_id`, `payload_hash`, `reason`(1~500자), `decided_at`이다. 쓰는 쪽은 W1-8이다.
4. **W1-8에 넘길 주의:** `fw-core`가 꺼진 동안 Executor가 소비한 승인은 다시 시작할 때 만료로 보일 수 있다. W1-8은 만료 처리 전에 소비 원장을 확인해야 한다. DS-10에 적는다.

## 구조

```mermaid
flowchart LR
    CALL[코어의 호출자, W1-14] --> PROP[proposeApproval]
    PROP --> DB[(approval, event)]
    LOOP[fw-core 1초 반복] --> SYNC[syncApprovals]
    DB --> SYNC
    SYNC -->|payload.json| DIR[run/approvals/ID]
    DIR -->|assertion.json, denial.json| SYNC
    PAGE[승인 페이지, W1-8에서 연결] <--> DIR
    SYNC --> TASK[작업 전이: cancelled, blocked]
```

## 시험 계획

| 기준 | 확인 | 지금 코드에서 |
|---|---|---|
| AC-1~AC-7 | `packages/core/test/gateway.test.ts` | **실패한다**(`gateway.ts`와 표가 없다) |
| AC-8 | `apps/core/test/main.test.ts` | **실패한다** |
| AC-9 | 변경 내용을 읽는다 | 해당 없음 |

설계 확인 전에 시제품을 작업 트리에 만들어 쟀다(FB-0032). 시제품은 저장소 밖의 diff로 옮기고 작업 트리는 되돌렸다.

- AC-3은 실제 승인 페이지 서버와 시험용 인증기로 서명까지 한다. Gateway의 파일을 고치지 않고 읽었다.
- 전체 시험 347개 중 345개가 통과했다. 실패 2개는 저장소 검사 시험이다. 원인은 둘이다. 시제품의 긴 시험 하나는 나눠서 고쳤다. W1-2e 회고의 긴 문장은 이 작업의 `fwb verify` 전에 고쳐야 한다.
- 시험을 나눈 뒤에는 Gateway 시험 13개, 타입 검사, `loc` 검사만 다시 돌렸다. 전체 시험은 다시 돌리지 않았다.
- 새 시험과 `fw-core` 시험을 6개씩 동시에 5번 돌렸다. 실패는 0번이다(FB-0048).
- 코드를 한 곳씩 망가뜨려 63곳을 시험했다. 처음에는 13곳이 살아남아 시험을 보강했다. 남은 4곳은 다른 검사가 같은 경우를 막는다. 상속된 이름의 종류, 일반 파일 확인, 임시 파일의 `wx`, 행 변경의 상태 조건이다.
- 다른 사용자(`fw-approve`)로 3770 폴더에 쓰는 시험은 하지 않았다. W1-8에서 리더가 잰다.
- 시제품: `~/.claude/projects/-home-ysjee-workspace-flywheel/w1-2f-proto.diff`(12파일).

## 작업

1. 시험을 먼저 넣고 실패를 확인한다.
2. 이행 파일, `packages/core`, `apps/core`를 넣는다.
3. 문서를 고친다. 영어판도 같이 고친다.

| 문서 | 바꿀 내용 |
|---|---|
| DS-10 5.5절 | `notify.discord`를 넣는 곳은 W1-21의 알림 규칙 |
| DS-10 5.7절 | 4단계의 승인 부분은 `syncApprovals` |
| DS-10 5.9절 | 규칙 3, 6, 7을 결정대로 고치고 **W1-2f 구현** 항목을 더한다 |
| DS-10 6절, 7절, 12절 | `approval`에 더한 칸, 함수 시그니처와 `FW-E-FATIGUE`, 시험 파일 |
| DS-04 4.1절, 5.1절 | 폴더 권한, `denial.json` 형식, 재부팅 뒤 같은 nonce |
| DS-05 5.5절 | 승인 스키마 2개를 만들지 않은 이유와 W1-8 |
| 계획서 부록 D.2, §9.5.4 | `approval`의 새 칸, 상한을 넘으면 거부 |

## 되돌리기

이 작업의 커밋을 되돌린다. `0004`를 적용한 `state.db`가 있으면 이행 이력이 맞지 않는다. 그때는 이 표를 쓰기 전의 백업으로 되돌린다. 지금 운영 중인 `state.db`는 없다.

## 하지 말 것

- `approved`를 보고 작업을 움직이거나 행동을 실행하지 않는다.
- 호출자가 준 산출물 해시를 받지 않는다.
- 승인 폴더의 파일을 상징 링크로 따라가거나 `JSON.parse`로 읽지 않는다.
- 이행 파일 `0001`~`0003`을 바꾸지 않는다.

## 설계 확인 뒤 바뀐 점

없음.

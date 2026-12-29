# 설계: W1-2c

ADR: docs/design/DS-10-control-plane.md (5.3절, 5.5절, 5.6절, 5.7절, 10절, 12절).

리더 결정(2026-12-18): 분석의 제안 1~4를 모두 승인했다. 결정 내용은 다음과 같다.

1. 임대는 만료 삭제, 카운터 증가, 일반 삽입으로 얻고 트리거로 지킨다.
2. O-03과 O-04는 시험 안의 가짜 받는 쪽으로 확인한다.
3. 시작 복구는 분석의 표에 적은 범위만 한다.
4. outbox 상태는 트리거로 지킨다.

## 제안 방식과 대안

### 이행 파일 `0002_outbox_lease.sql`

`0001`과 같은 규칙을 쓴다: 키가 문자열인 표는 `WITHOUT ROWID`, `NOT NULL` 칸에는 기본값이 없다, 같은 키의 삽입을 거부한다. 트리거의 오류 문자열은 모두 `FW-E-CONFLICT`다. 새 오류 코드는 없다.

| 표 | 트리거 | 막는 것 |
|---|---|---|
| `outbox` | 같은 `id`·멱등 키의 삽입, `pending`이 아니거나 시도가 0이 아닌 삽입을 거부한다 | `REPLACE`로 보낸 행을 다시 `pending`으로 만들기 |
| | `id`, `event_seq`, `kind`, 멱등 키, 페이로드의 변경을 거부한다 | 보낸 내용 바꾸기 |
| | 상태는 `pending → sending`, `sending → pending·sent·dead`만 허용한다 | `sent`·`dead` 되살리기 |
| | 시도 횟수 감소와 삭제를 거부한다 | `dead` 피하기 |
| `fence_counter` | 같은 키의 삽입, 1이 아닌 첫 값, 1이 아닌 증가, 삭제를 거부한다 | 토큰 낮추기(분석의 알아낸 것 1) |
| `lease` | 같은 키의 삽입, 토큰이 카운터 값과 다른 삽입을 거부한다 | 유효한 임대 빼앗기, 오래된 토큰으로 넣기 |
| | `resource`, `task_id`, `fence`의 변경을 거부한다. `expires_at`은 바꿀 수 있다 | 갱신만 허용 |

- `outbox.event_seq`는 `event(seq)`, `lease.task_id`는 `task(id)`, `lease.resource`는 `fence_counter(resource)`를 가리킨다.
- `lease_by_task` 색인은 해제(작업의 임대 모두 삭제)에 쓴다. `outbox_due(status, next_at)`는 작업자의 조회에 쓴다.

### `packages/core`

| 파일 | 내용 |
|---|---|
| `adapters/sqlite/store.ts` | `write`(규칙 위반을 `Result`로 바꾸는 쓰기 트랜잭션)를 `once`에서 떼어 낸다. `appendEvent`가 `seq`를 돌려준다. `updateState`가 `retry`면 `attempt`를 1 올린다. outbox와 임대의 SQL을 더한다 |
| `domain/task.ts` | `TransitionRequest`에 `retry`, `outbox` |
| `usecases/tasks.ts` | `transition`이 이벤트 다음에 outbox 행을 넣는다. 작업 ID 함수를 `newId(prefix, now)`로 바꿔 outbox ID(`obx_`)에도 쓴다 |
| `usecases/leases.ts` | `acquireLeases`, `renewLeases`, `releaseLeases`. 임대 60초 |
| `outbox/worker.ts` | `drainOutbox(db, senders, now?)` |
| `usecases/recovery.ts` | `recover(db, now?, started?)`, `processStart(pid)` |

- **임대 획득:** 한 `BEGIN IMMEDIATE` 안에서 키를 정렬하고 중복을 뺀 뒤 자원마다 다음을 한다.
  1. 만료 시각이 지금 이하인 임대를 지운다.
  2. 임대가 남아 있으면 `FW-E-CONFLICT`로 전체를 되돌린다.
  3. 카운터를 1 올린다. 행이 없으면 1로 넣는다.
  4. 카운터 값으로 임대를 넣는다.
- **임대 갱신:** 자원, 작업, 토큰이 모두 같고 만료 전일 때만 만료 시각을 바꾼다. 하나라도 안 되면 `FW-E-CONFLICT`로 전체를 되돌린다. 그 작업은 쓰기를 멈춘다(§8.7 규칙 4). 20초마다 부르는 타이머는 실행 코드가 둔다.
- **outbox 행:** `transition`의 `outbox` 항목마다 한 행이다. 멱등 키는 `<전이 키>#<순번>`이다. `outbox` 항목은 요청 해시에 들어간다. 그래서 같은 키·다른 outbox는 `FW-E-CONFLICT`다.
- **작업자:** 쓰기 트랜잭션 하나로 기한이 된 `pending` 행 하나를 `sending`으로 바꿔 가져간다(`WHERE id=? AND status='pending'`). 트랜잭션 밖에서 종류별 보내기 함수에 페이로드와 멱등 키를 준다. 성공하면 `sent`와 받는 쪽 참조를 기록한다. 실패하면 시도를 1 올리고 1, 2, 4, 8분 ±20% 뒤로 미룬다. 5번째 실패는 `dead`이고 같은 트랜잭션에서 `outbox.dead` 이벤트(`{outbox_id, kind}`)를 남긴다. 기한이 된 행이 없을 때까지 반복하고 가져간 수를 돌려준다. 반복 실행과 `fw freeze` 중 멈춤은 `fw-core`(W1-2d)가 한다.
- **시작 복구:** 다음 순서로 한다.
  1. `PRAGMA quick_check`와 `firstBrokenEvent`. 실패하면 `{readonly: true, brokenEvent}`만 돌려주고 쓰지 않는다. 읽기 전용으로 여는 일은 `fw-core`가 한다.
  2. `running` 작업마다 `pid`가 없거나 `/proc/<pid>/stat`의 시작 틱이 `pid_started_at`과 다르면 `transition(running → ready, retry)`을 한다. 행위자는 `fw-core`, 멱등 키는 `recover:<작업>:<version>`, 페이로드는 `{reason: "process_gone"}`이다.
  3. `verifying`·`reviewing` 작업의 ID를 `restart`로 돌려준다.
  4. 한 트랜잭션에서 다음을 한다: 만료 시각이 지금 이하인 임대를 지운다, `sending`을 `pending`으로 되돌린다, 멱등 기록 중 30일이 지난 것을 지운다. 지운 수와 되돌린 수를 돌려준다.
- **`pid_started_at`:** `/proc/<pid>/stat`의 22번째 값(부팅 뒤 틱)을 그대로 넣는다. 시각으로 바꾸지 않는다. 바꾸려면 부팅 시각이 필요하고, 부팅 시각은 WSL에서 바뀔 수 있다. macOS에서는 `processStart`가 항상 null이다. 그래서 `running` 작업을 모두 죽은 것으로 본다. 실행 코드를 만드는 작업이 macOS 판정을 정한다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| 초안의 두 `ON CONFLICT DO UPDATE` 문 | 같은 키 거부 트리거와 함께 쓸 수 없다. 트리거를 빼면 `REPLACE`로 토큰을 낮춘다(분석의 알아낸 것 1, 2) |
| 작업자가 보내기까지 한 트랜잭션에서 하기 | 네트워크를 기다리는 동안 쓰기 잠금을 쥔다 |
| 복구가 `transition`을 쓰지 않고 SQL로 직접 바꾸기 | 이벤트와 멱등 기록이 빠진다. 사슬과 상태가 어긋난다 |
| 저장소 인터페이스 | W1-2b와 같다. 구현이 SQLite 하나다 |

## 구조

```
packages/db/migrations/0002_outbox_lease.sql
packages/core/src/usecases/{leases,recovery}.ts → adapters/sqlite/store.ts
packages/core/src/usecases/recovery.ts → usecases/tasks.ts(transition)
packages/core/src/outbox/worker.ts → adapters/sqlite/store.ts
```

## 시험 계획

| 기준 | 확인 | 지금 코드에서 |
|---|---|---|
| AC-1~3 | `packages/core/test/leases.test.ts` | **실패한다**(표와 `leases.ts`가 없다) |
| AC-4~7 | `outbox.test.ts` | **실패한다**(표와 `worker.ts`가 없다) |
| AC-8, 9 | `recovery.test.ts` | **실패한다**(`recovery.ts`가 없다) |
| AC-10 | 변경 내용을 읽는다 | 해당 없음 |

- 동시 실행과 강제 종료는 `race-child.ts`를 자식 프로세스로 띄운다. 자식은 모두 준비를 알린 뒤 함께 시작한다.
- `quick_check` 실패는 시험하지 않는다. 파일을 일부러 망가뜨려야 하고, 망가진 결과가 SQLite 판마다 다르다. 사슬이 깨진 경우로 같은 갈래를 시험한다.

설계 확인 전에 임시로 만든 작업 트리의 시제품으로 쟀다(FB-0032).

- 새 시험 13개를 포함해 `packages/core/test/` 63개가 통과했다. 동시 임대 50개 × 5번은 약 4초다.
- `task.yaml`의 검증 명령과 같은 전체 시험 296개와 타입 검사가 통과했다. 새 의존성과 새 작업 공간 패키지가 없어서 잠금 파일은 바뀌지 않는다.
- `loc`, `sql` 검사기를 바뀐 파일에 돌렸다. 처음에 시험 함수 2개가 26줄을 넘어 나눴다. 나눈 뒤 새 위반은 0건이다.
- 트리거를 하나씩 지워 10번 시험했다. 처음에는 `fence_counter_no_delete`가 살아남았다. 임대의 외래 키가 대신 삭제를 막았기 때문이다. 임대가 없을 때의 삭제 사례를 더해 10번 모두 시험이 실패한다.
- 코드를 한 곳씩 망가뜨려 21번 시험했다. 18번은 시험이 실패한다. 처음에는 임대 정리의 `<=`를 `<`로 바꾼 경우도 살아남아서, 만료 시각이 지금과 같은 사례를 더했다. 남은 3번은 결과가 같은 변경이다. `status='pending'`, `status='sending'` 조건을 빼도 트랜잭션과 상태 트리거가 같은 행을 막는다. `ORDER BY next_at`을 빼도 기한이 된 행은 모두 보낸다.

## 작업

1. 시험을 먼저 넣고 실패를 확인한다.
2. 이행 파일과 `packages/core`를 넣는다.
3. 문서를 고친다.

| 문서 | 바꿀 내용 |
|---|---|
| 계획서 §8.7(한·영) | 규칙 1의 획득 방식 |
| DS-10(한·영) | 5.3절 `retry`·`outbox` 필드, 5.5절 상태 규칙·재시도·`dead` 이벤트·트리거, 5.6절 획득 문장과 펜싱 트리거, 5.2절 허용 표 목록 검사는 처음 쓰는 작업으로, 5.7절 이 작업의 범위와 넘기는 곳, 7절 시그니처, 10절·12절 |

새 의존성은 없다. CI의 시험 목록에는 이미 `packages/core/test/`가 있다.

## 되돌리기

이 작업의 커밋을 되돌린다. 만들어진 `state.db`가 아직 없다. 적용된 뒤에는 `0002`를 바꿀 수 없으므로 고칠 것은 `0003`으로 더한다.

## 하지 말 것

- 이행 파일을 적용한 뒤 고치지 않는다. `0001`은 바꾸지 않는다.
- 작업자가 보내는 동안 쓰기 트랜잭션을 쥐지 않는다.
- outbox 페이로드와 이벤트에 개인정보를 넣지 않는다(§10.11 규칙 5).

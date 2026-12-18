# 분석: W1-2c

## 소개

- **문제:** 외부 작업을 보낼 대기열(outbox), 자원 임대, 시작 시 복구가 없다(DS-10 본문 5.5절, 5.6절, 5.7절).
- **목표:** 계획서 F.3의 W1-2c다. 5시간이고 수용 시험은 O-03, O-04다. 부록 E.4의 동시 임대 50건도 확인한다.
- **가정:** 위험 등급은 R2다. DB 스키마를 바꾼다(§8.4).

## 기존 방식

- `0001_init.sql`에 `task`, `event`, `idempotency`와 트리거가 있다(W1-2b). 이 파일은 바꿀 수 없다. 새 표는 `0002` 이행 파일로 더한다.
- `packages/core`에 `once()`(멱등 키와 트랜잭션), `appendEvent`, `transition`, `firstBrokenEvent`가 있다.
- `draft/schemas/memory.sql`에 `outbox`, `lease`, `fence_counter`의 초안 DDL이 있다. 트리거는 없다.
- `draft/evidence/check_concurrency.py`가 부록 E.4의 임대 시험이다. 두 문장 모두 `ON CONFLICT ... DO UPDATE`다.
- W1-2b가 넘긴 것: 멱등 기록 30일 삭제, `ON CONFLICT DO UPDATE` 허용 표 목록 검사, 시작 복구의 `firstBrokenEvent` 사용.

## 알아낸 것

로컬의 Node 26.10.0(SQLite 3.53.4)과 임시 폴더에서 실행했다. 저장소의 코드는 바꾸지 않았다.

1. **트리거가 없으면 `REPLACE`로 펜싱 토큰을 낮출 수 있다.** `REPLACE INTO fence_counter VALUES('m',1)`과 `UPDATE fence_counter SET value=1`이 모두 통과했다. 그러면 오래된 토큰이 다시 최신이 된다. O-04가 깨진다. `REPLACE INTO lease`로 다른 작업의 유효한 임대도 빼앗았다.
2. **초안의 획득 문장은 `REPLACE` 방어 트리거와 함께 쓸 수 없다.** `BEFORE INSERT` 트리거는 `ON CONFLICT ... DO UPDATE`가 충돌로 갱신할 때도 실행된다. 같은 키를 거부하는 트리거(W1-2b의 방어 방식)가 초안의 두 문장을 모두 막았다.
3. **다른 획득 방식은 트리거와 함께 동작한다.** 순서는 다음과 같고 모두 `BEGIN IMMEDIATE` 안에서 한다.
   1. 만료된 임대를 지운다.
   2. 유효한 임대가 있으면 실패한다.
   3. 카운터를 1 올린다. 처음이면 1로 넣는다.
   4. 그 값으로 임대를 넣는다.

   50개 프로세스가 동시에 얻는 시험을 5번 했다. 매번 1건만 성공했고 토큰은 1씩 올랐다. 이 방식은 `ON CONFLICT ... DO UPDATE`를 쓰지 않는다.
4. **트리거 다섯 개로 1의 공격을 모두 막았다.** 카운터: 같은 키 삽입 거부, 1씩만 증가, 삭제 거부. 임대: 같은 키 삽입 거부, 토큰이 카운터 값과 다르면 삽입 거부, `resource`·`task_id`·`fence` 변경 거부. 만료 시각 변경(갱신)은 통과한다.
5. **outbox 행을 두 작업자가 함께 가져가지 않는다.** 두 프로세스가 `UPDATE outbox SET status='sending' WHERE id=? AND status='pending'`으로 200행을 가져갔다. 합이 200이고 겹친 행이 없었다. 그러나 한 프로세스가 200행을 모두 가져가서 실제로 겹쳐 경쟁하지 않았다. 경쟁하는 시험은 시제품에서 다시 한다. 받는 쪽 중복(O-03)은 작업자가 보낸 뒤 `sent`를 기록하기 전에 죽을 때 생긴다.
6. **Linux에서 프로세스의 시작 시각을 읽을 수 있다.** `/proc/<pid>/stat`의 22번째 값(부팅 뒤 틱)이다. 같은 PID를 다른 프로세스가 다시 쓰면 이 값이 다르다. macOS에서는 확인하지 않았다.
7. **DS-10 5.6절의 첫 문장은 카운터 행이 없으면 항상 실패한다.** `UPDATE`만 하기 때문이다. 초안 시험은 `INSERT ... ON CONFLICT`로 이것을 피했다.

## 제안

- **`packages/db/migrations/0002_outbox_lease.sql`:** `outbox`, `lease`, `fence_counter`와 트리거. 키가 문자열인 표는 `WITHOUT ROWID`, `NOT NULL` 칸에는 기본값을 두지 않는다(W1-2b와 같다).
- **`packages/core/src/usecases/leases.ts`:** `acquireLeases`(키 순서로, 모두 얻거나 하나도 못 얻음), `renewLeases`(토큰이 같고 만료 전일 때만), `releaseLeases`. 20초 갱신 타이머는 작업을 실행하는 코드가 부른다.
- **`packages/core/src/outbox/worker.ts`:** 한 건씩 가져가 종류별 보내기 함수를 부른다. 실패하면 1, 2, 4, 8분 ±20% 뒤 다시 하고 5번째 실패에 `dead`다. 받는 쪽에 멱등 키를 같이 보낸다. `transition`이 같은 트랜잭션에서 outbox 행을 넣는다(DS-10 5.3절 5단계).
- **`packages/core/src/usecases/recovery.ts`:** 시작 복구(아래 결정 3의 범위).

## 결정이 필요한 것

1. **임대를 얻는 방식.** 제안: 알아낸 것 3의 방식과 4의 트리거를 쓴다. DS-10 5.6절과 계획서 §8.7 규칙 1의 문장을 고친다. 그러면 `ON CONFLICT ... DO UPDATE`를 쓰는 곳이 없다. 허용 표 목록 검사는 처음 쓰는 작업으로 넘긴다. 대안은 초안의 두 문장을 그대로 쓰고 `REPLACE` 방어 트리거를 빼는 것이다. 그러면 알아낸 것 1이 남는다.
2. **O-03, O-04의 받는 쪽.** 아직 GitHub 어댑터와 Executor가 없다. 제안: 시험 안의 가짜 받는 쪽으로 확인한다. O-03은 보낸 뒤 `sent` 기록 전에 작업자를 죽이고 복구 뒤 다시 보낸다. 가짜 받는 쪽은 멱등 키로 1건만 만든다. O-04는 만료 뒤 새 임대를 얻고, 이전 토큰의 갱신이 거부되고, 가짜 받는 쪽이 작은 토큰을 거부하는 것을 본다. 실제 받는 쪽의 검사는 GitHub 어댑터 작업과 Executor 작업(DS-14)이 만든다.
3. **시작 복구의 범위.** 제안: DS-10 5.7절 6단계 중 다음만 한다.

   | 단계 | 이 작업 | 넘기는 곳 |
   |---|---|---|
   | 1. `quick_check`, 사슬 검증 | 실패하면 읽기 전용 표시를 돌려준다 | 읽기 전용으로 여는 일은 `fw-core` 진입점(W1-2d) |
   | 2. 볼트 링크 | 안 함 | DS-15 |
   | 3. 죽은 `running` | `ready`로 되돌리고 `attempt`를 1 올린다. 전이와 이벤트를 남긴다 | cgroup 정리, 새 실행 시작은 실행 코드 |
   | 3. `verifying`, `reviewing` | 목록만 돌려준다 | 같은 상태에서 다시 시작하는 일은 실행 코드 |
   | 4. 만료된 임대 | 지운다 | 승인은 W1-2d(표가 없다) |
   | 5. outbox | `sending`을 `pending`으로 되돌린다 | |
   | 6. `merging` 원격 조회 | 안 함 | Executor |
   | (W1-2b) 멱등 기록 | 30일 지난 행을 지운다 | |

   살아 있는 프로세스의 판정은 Linux만 한다(알아낸 것 6). `pid_started_at`에는 `/proc`의 시작 틱을 그대로 넣는다. macOS는 실행 코드를 만드는 작업에서 정한다.
4. **outbox의 상태 규칙.** 제안: 트리거로 `pending → sending`, `sending → pending|sent|dead`만 허용한다. `sent`, `dead`는 끝 상태다. 삭제와 같은 키 삽입을 거부한다. 재시도 간격은 모든 실패에 같게 쓴다. DS-10은 `FW-E-RATE`의 간격만 적었다. `dead`는 이벤트 `outbox.dead`를 남긴다. 알림을 보내는 일은 Discord 어댑터 작업이 한다.

## 모르는 것

- macOS의 프로세스 시작 시각(알아낸 것 6).
- 강제 종료의 시험은 프로세스 종료만 본다. 전원 차단은 시험하지 않는다(부록 E.4와 같다).
- 새 시험이 PR의 Lint와 시험 단계에서 도는지는 시제품으로 잰다(FB-0032).

## 범위 밖

- 소켓, CLI, `fw-core` 진입점, Gateway와 승인 표. W1-2d.
- 실제 outbox 종류(`github.pr.open`, `notify.discord`)의 보내기 함수. 각 어댑터 작업.
- `fw freeze` 중 작업자 멈춤. `freeze` 명령을 만드는 작업.
- 예산(PR 06의 예산 부분). W1-6.

## 참고

- docs/design/DS-10-control-plane.md 5.5절, 5.6절, 5.7절, 10절, 12절
- plan-draft.md §8.7, §8.8, 부록 D.2, E.4
- draft/schemas/memory.sql, draft/evidence/check_concurrency.py

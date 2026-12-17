# 분석: W1-2b

## 소개

- **문제:** `state.db`에 아직 표가 없다. 작업 상태를 규칙대로 바꾸고 그 기록을 남기는 코드도 없다(DS-10 본문 5.3절, 5.4절).
- **목표:** 계획서 F.3의 W1-2b다. 6시간이고 수용 시험은 O-01, O-02, O-07, NFR-02다. DS-10의 추가-2도 확인한다.
- **가정:** 위험 등급은 R2다. DB 스키마와 CI를 바꾼다(§8.4).

## 기존 방식

- `packages/db`에 연결 규칙, 이행 실행기, 단일 쓰기 잠금이 있다(W1-2). 이행 파일은 없다.
- `draft/schemas/memory.sql`에 초안 DDL이 있다. `task`, `event`, 전이 표와 트리거가 들어 있다. 이것을 옮겨 쓰면 새로 쓸 SQL이 적다.
- 이벤트 해시에 쓸 `canonicalize`는 `packages/approval-verify`에 있다. 정수, 문자열, 참·거짓, 빈 값만 받는다.
- 검사기 실행기(`tools/checks`)에는 기준선과 면제가 있다. SQL 검사기는 없다.

## 알아낸 것

로컬의 Node 26.10.0(SQLite 3.53.4)과 임시 폴더에서 실행했다. 저장소의 코드는 바꾸지 않았다.

1. **`blocked`를 거치면 검증과 리뷰를 건너뛸 수 있다.** 초안 DDL과 DS-10의 트리거가 모두 다음 순서를 허용했다: `running → blocked`(재개 상태 `awaiting_approval`) `→ awaiting_approval → merging`. 상태 쌍마다 보면 모두 허용된 전이여서 O-01로는 찾을 수 없다.
2. **`blocked`인 동안 재개 상태를 바꿀 수 있다.** 초안에는 이것을 막는 트리거가 없다.
3. **초안 DDL에서 오염을 지우는 길이 두 개 남아 있다.** `DELETE FROM task`와 `UPDATE OR REPLACE task SET id=...`가 오염된 작업의 행을 없앴다. 두 번째는 O-07이 막아야 하는 경우다.
4. **전이 표 자체를 바꿀 수 있다.** `task_transition`의 행을 고치자 `draft → merging`이 통과했다.
5. **`REPLACE`는 문장에만 있지 않다.** 표의 제약에 `ON CONFLICT REPLACE`를 적으면 보통 `INSERT`도 기존 행을 지운다. 삭제 금지 트리거는 실행되지 않았다. 코드 검사가 이 형태도 찾아야 한다.
6. **삽입 트리거는 시험한 `INSERT` 계열 5가지를 모두 막았다.** 키마다 검사해야 한다. `event`는 `seq`, `idempotency_key`, `hash`의 세 키다.
7. **오염 전파는 초안의 트리거로 된다.** 재귀 조회로 후손을 찾으며 `recursive_triggers` 설정과 관계없이 동작했다.
8. **트랜잭션 중간의 강제 종료를 제품의 코드를 바꾸지 않고 시험할 수 있다.** 시험만 쓰는 임시 트리거가 `UPDATE` 직후와 이벤트 추가 직후에 자신을 SIGKILL했다. 두 경우 모두 상태와 이벤트가 함께 사라졌다. `COMMIT` 뒤에 종료하면 둘 다 남았다. 한 번에 약 20ms여서 전이마다 시험할 수 있다.
9. **초안의 전이 표에는 `verifying → running`이 없다.** D-23이 나중에 더한 전이다. 부록 D.2를 기준으로 옮긴다.

## 제안

- **`packages/db/migrations/0001_init.sql`:** `task`, `task_transition`, `task_dependency`, `event`, `idempotency`와 트리거. 초안에서 옮기고 위 1~4의 구멍을 막는다. `task`의 삭제와 `id` 변경, `task_transition`의 모든 변경을 거부한다.
- **`packages/core/src/domain`:** 상태와 오류 코드.
- **`packages/core/src/usecases/tasks.ts`:** `transition`. 멱등 키 확인부터 기록까지 한 트랜잭션에서 한다.
- **`packages/core/src/usecases/events.ts`:** 이벤트 추가와 사슬 검증. 사슬 검증은 시험과 W1-2c의 시작 복구가 쓴다.
- **`tools/checks/sql`:** `REPLACE` 계열을 찾는 검사기. `.sql`과 코드 파일을 보고 `test/` 폴더는 뺀다. O-07 시험이 그 문장을 직접 실행하기 때문이다. `draft/`의 기존 문장은 기준선에 넣는다. CI의 Lint 목록에 더한다.

## 결정이 필요한 것

1. **재개 상태의 제한.** 제안: 재개 상태는 멈추기 전의 상태보다 앞설 수 없다. 트리거가 강제한다. 순서는 `ready`, `verifying`, `reviewing`, `awaiting_approval`이고 `running`은 `ready`로 본다.

   | 멈추기 전 | 허용하는 재개 상태 |
   |---|---|
   | `running` | `ready` |
   | `verifying` | `ready`, `verifying` |
   | `reviewing` | `ready`, `verifying`, `reviewing` |
   | `awaiting_approval`, `merging` | 네 상태 모두 |

   `blocked`인 동안에는 바꿀 수 없다. 계획서 §8.3 규칙 1과 DS-10을 같이 고친다. 대안은 코드에서만 검사하는 것이다. 그러면 트리거가 코드 실수를 막지 못한다.
2. **첫 이행 파일의 범위.** 제안: 이 작업의 코드가 쓰는 다섯 표만 넣는다. O-07의 승인과 예산 부분은 그 표를 만드는 작업이 확인한다(승인 W1-2d, 예산 W1-6). 대안은 DS-10의 표 열 개를 모두 넣는 것이다. 이행 파일은 적용한 뒤 바꿀 수 없으므로, 쓰는 코드 없이 확정하면 고칠 때 이행이 더 필요하다.
3. **작업을 만드는 함수.** 제안: `createTask`를 넣는다. 이벤트 사슬이 생성부터 시작해야 상태를 이벤트로 대조할 수 있다. 명세의 구조와 수용 기준 ID의 중복을 검사한다. `plan_id`의 조건부 필수는 W1-14로, Workflow의 `applies_to` 대조는 W1-17로 넘긴다. 계획과 모듈 목록이 아직 없기 때문이다. 대안은 W1-2d로 미루는 것이다.
4. **멱등 키.** 제안: `idempotency` 표와 검사를 여기서 만들고 NFR-07을 함수 단위로 확인한다. `transition`의 첫 단계가 이 표를 쓰기 때문이다. W1-2c에는 outbox, 복구, 임대가 남는다. 대안은 W1-2c에서 넣는 것이다. 그러면 `transition`과 이행 파일을 다시 고친다.

## 모르는 것

- 강제 종료의 시험은 프로세스 종료만 본다. 전원 차단은 시험하지 않는다(부록 E.4와 같다).
- macOS에서는 확인하지 않았다.
- 새 검사기가 PR의 Lint 단계에서 도는지는 시제품으로 잰다(FB-0032).

## 범위 밖

- outbox, 시작 복구, 임대. W1-2c.
- 소켓, CLI, Gateway, 병합 중인 작업의 취소(원격 확인이 필요하다). W1-2d.
- 전이의 진입 조건(위험 등급별 승인, 시도 횟수, 단계 기록과의 일치). 단계를 실행하는 작업이 만든다(DS-11).
- 일일 해시의 외부 전송. 알림과 백업 작업이 만든다.

## 참고

- docs/design/DS-10-control-plane.md 5.3절, 5.4절, 6절, 10절
- plan-draft.md §8.3, 부록 D.1, D.2, E.5
- draft/schemas/memory.sql

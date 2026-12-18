# 설계: W1-2b

ADR: docs/design/DS-10-control-plane.md (5.2절, 5.3절, 5.4절, 6절, 8절, 10절).

리더 결정(2026-12-18): 분석의 제안 1~4를 모두 승인했다. 재개 상태를 트리거로 제한하고, 첫 이행 파일에는 표 5개만 넣고, `createTask`를 넣고, 멱등 키를 이 작업에서 만든다.

## 제안 방식과 대안

### 이행 파일 `0001_init.sql`

초안 DDL(`draft/schemas/memory.sql`)의 표와 트리거를 옮기고 다음을 바꾼다.

| 바꾼 점 | 이유 |
|---|---|
| 전이 표에 `verifying → running`을 더한다. 표 27행과 `blocked` 재개 4개로 31개다 | D-23이 나중에 더했다 |
| `task_resume_guard`: 재개 상태는 멈추기 전 상태보다 앞설 수 없다. `blocked`인 동안 바꿀 수 없다 | 리더 결정 1. 분석의 알아낸 것 1, 2 |
| `task`의 삭제, `id`·`parent_id`·`spec_json` 변경을 거부한다 | 분석의 알아낸 것 3 |
| 전이 표의 삽입, 변경, 삭제를 거부한다 | 분석의 알아낸 것 4 |
| 키가 문자열인 표는 `WITHOUT ROWID`다 | 숨은 `rowid`로 다른 행을 덮어쓰는 길을 없앤다 |
| 오염 검사는 `NEW.tainted IS NOT 1`이다 | `UPDATE OR REPLACE`가 빈 값을 트리거 뒤에 기본값 0으로 바꾼다(시제품에서 확인) |
| 오염된 부모의 자식은 거부하지 않고 삽입 뒤에 오염시킨다 | DS-10 5.3절의 "복사한다"를 따른다. 부록 D.2의 "오염으로만 삽입"과 결과가 같다 |
| 트리거의 오류 문자열은 `FW-E-*` 코드 그대로다 | 코드가 문자열을 오류 코드로 바꾼다 |
| `project` 표와 `project_id`의 외래 키는 없다 | 표의 주인 문서가 없다. 생기면 이행으로 더한다 |

**리더 확인 사항: `task`의 `spec_json`.** 부록 D.1의 `change_scope`, `paths`, `non_goals`, `token_budget`을 담을 칸이 D.2에 없다. 그래서 명세 전체를 정규화한 `spec_json`에 넣고 바꿀 수 없게 한다. `goal`과 `acceptance_json`은 `spec_json`과 겹치므로 칸을 두지 않는다. 계획서 D.2를 같이 고친다. 대안은 필드마다 칸을 두는 것이다. 명세 형식이 바뀔 때마다 이행이 필요하다.

### `packages/core`

| 파일 | 내용 |
|---|---|
| `domain/task.ts` | 상태 11개, 오류 코드, `TransitionRequest`, `Result` |
| `domain/event.ts` | `canonical`(approval-verify의 `canonicalize`), `eventHash`. 첫 `prev_hash`는 0 64개 |
| `adapters/sqlite/store.ts` | 모든 SQL. `once`(멱등 기록과 트랜잭션), `appendEvent`, `insertTask`, `updateState`, `readTask`, `firstBrokenEvent` |
| `usecases/tasks.ts` | `createTask`, `transition` |

- **한 트랜잭션:** `once`가 `BEGIN IMMEDIATE`, 멱등 키 확인, 본문, 멱등 기록, `COMMIT`을 한다. DS-10 5.3절은 키 확인을 트랜잭션 앞에 두지만, 안에서 해야 확인과 기록 사이에 다른 쓰기가 끼지 않는다.
- **멱등 기록:** 요청 해시는 연산 이름과 키를 뺀 요청 전체의 정규형이다. 성공만 기록한다. 실패를 기록하면 `FW-E-CONFLICT` 뒤에 다시 읽고 같은 키로 재시도할 때 내용이 달라 또 충돌한다.
- **`SQLITE_BUSY`:** `BEGIN IMMEDIATE`가 `busy_timeout` 뒤 실패하면 3번 다시 하고 `FW-E-CONFLICT`를 돌려준다(DS-10 8절).
- **오류:** 규칙 위반(`FwError`와 트리거의 코드)은 `Result`로 돌려준다. 그 밖의 오류는 코드 버그나 디스크 문제이므로 던진다.
- **이벤트 페이로드:** 생성은 `{version, spec_sha256}`, 전이는 `{from, to, resume_state, version, data}`다. 목표 문장 같은 명세 원문은 넣지 않는다(§10.11 규칙 5).
- **작업 ID:** `tsk_`와 ULID다. `tools/fwb`의 함수는 가져오지 않는다. 패키지가 `tools/`에 의존하지 않게 한다.
- **계층:** 유스케이스는 `DatabaseSync`를 받아 저장소 함수에 넘긴다. 저장소 인터페이스는 만들지 않는다. 구현이 SQLite 하나뿐이다.

### SQL 검사기 (`tools/checks/sql/check.ts`)

- `INSERT OR REPLACE`, `UPDATE OR REPLACE`, `REPLACE INTO`, 제약의 `ON CONFLICT REPLACE`를 정규식으로 찾는다. 대소문자와 공백·줄바꿈을 가리지 않는다. 규칙 ID는 `SQL-REPLACE`다.
- 대상은 `.sql`, `.ts`, `.js`, `.mjs`, `.cjs`, `.py`, `.sh`다. `test/` 폴더는 뺀다. O-07 시험이 그 문장을 일부러 실행한다.
- 지문의 심볼은 문장 종류와 파일 안 순번이다. 기준선에 든 문장 옆에 새 문장을 더하면 새 위반이 된다.
- `draft/`의 기존 8건은 기준선에 넣는다. DS-10의 경로 `tools/checks/sql/no-replace.ts`는 다른 검사기와 같은 `check.ts`로 고친다.
- 한계: 여러 조각으로 이어 붙인 SQL은 찾지 못한다. 트리거가 두 번째 방어다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| `PRAGMA recursive_triggers=ON`으로 `REPLACE`가 삭제 트리거를 부르게 하기 | 연결마다 켜야 한다. 다른 도구의 연결에는 없다 |
| 저장소 인터페이스와 메모리 구현 | 구현이 하나다. 시험은 실제 SQLite 파일로 한다 |
| 강제 종료 지점을 제품 코드에 두기 | 시험만 쓰는 임시 트리거와 SQL 함수로 같은 지점에서 종료할 수 있다 |
| 검사기를 SQL 구문 분석기로 만들기 | 파일 안 문자열의 SQL은 구문 분석기로도 찾기 어렵다. 정규식과 트리거로 충분하다 |

## 구조

```
packages/db/migrations/0001_init.sql
packages/core/src/usecases/tasks.ts → adapters/sqlite/store.ts → domain/{task,event}.ts
                                     → packages/schemas(validate), packages/approval-verify(canonicalize)
tools/checks/sql/check.ts → tools/checks/src/cli.ts (all에 포함)
```

## 시험 계획

| 기준 | 확인 | 지금 코드에서 |
|---|---|---|
| AC-1~6 | `packages/core/test/tasks.test.ts` | **실패한다**(패키지가 없다) |
| AC-7, 8 | `triggers.test.ts`, `tools/checks/test/sql.test.ts` | **실패한다**(이행 파일과 검사기가 없다) |
| AC-9, 10 | `kill.test.ts` | **실패한다** |
| AC-11, 12 | 변경 내용을 읽는다 | 해당 없음 |

설계 확인 전에 임시 복제본의 시제품으로 쟀다(FB-0032).

- 새 시험 54개가 6.4초에 통과했다. 강제 종료는 O-02에서 160번, NFR-02에서 100번이다. 병렬로 돈다.
- `main`의 `fwb` 검증 상자에서 설치, 전체 시험, 타입 검사가 모두 종료 코드 0이었고 49초 걸렸다. 처음에는 설치가 실패했다. 새 작업 공간 패키지의 항목이 `pnpm-lock.yaml`에 없었기 때문이다. `pnpm install --lockfile-only`가 항목을 더하지 않아 `packages/core: {}`를 직접 넣었다.
- `checks.yml`의 Lint와 같은 순서로 실행했다. `loc`, `mermaid`, `docs`는 `main`의 검사기와 기준선, `sql`은 이 브랜치의 검사기다. 모두 종료 코드 0이었다. 문서는 아직 바꾸지 않은 상태였다.
- 구현을 한 곳씩 망가뜨려 48번 시험했다. 45번은 시험이 실패했고 2번(`COMMIT` 삭제, 재시도 상한 삭제)은 시험이 끝나지 않았다. 남은 1번은 `prev_hash` 칸만 바꾼 경우여서 사례를 더했다.

## 작업

1. 시험을 먼저 넣고 실패를 확인한다.
2. 이행 파일, `packages/core`, SQL 검사기와 기준선, 잠금 파일 항목을 넣는다.
3. `checks.yml`의 시험 목록에 `packages/core/test/`를, Lint 목록에 `sql`을 더한다.
4. 문서를 고친다.

| 문서 | 바꿀 내용 |
|---|---|
| 계획서 §8.3(한·영) | 규칙 1에 재개 상태 제한 |
| 계획서 D.2(한·영) | `task`의 `spec_json`, `run_id`, `pid`, `pid_started_at` |
| 계획서 F.3(한·영) | W1-2b 수용 시험에 NFR-07을 더하고 W1-2c에서 뺀다 |
| DS-10(한·영) | 5.3절 트리거와 재개 제한, 5.4절 해시의 첫 값과 정규형, 5.3절 멱등 기록 규칙, 8절 트리거 거부 기록은 W1-2d, 10절·11절·12절 |
| DS-05(한·영) | 1절 표와 3절에 SQL 검사기, 11절 경로 |
| `AGENTS.md` | 구조 표의 `packages/` 행에 `core`, `tools/checks/` 행에 SQL |

새 의존성은 없다.

## 되돌리기

이 작업의 커밋을 되돌린다. 만들어진 `state.db`가 아직 없다. 적용된 뒤에는 `0001`을 바꿀 수 없으므로 고칠 것은 `0002`로 더한다.

## 하지 말 것

- 이행 파일을 적용한 뒤 고치지 않는다.
- 트리거를 지우는 시험을 실제 DB 경로에서 하지 않는다. 임시 폴더만 쓴다.
- 이벤트에 명세 원문이나 개인정보를 넣지 않는다.

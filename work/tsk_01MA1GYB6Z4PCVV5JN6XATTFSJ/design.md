# 설계: W1-2

ADR: docs/design/DS-10-control-plane.md (5.1절, 5.2절, 6절), docs/design/DS-05-check-tools-and-schemas.md (5.5절).

리더 결정(2026-12-18): 분석의 제안 1~6을 모두 승인했다. 작업을 셋으로 나누고, 타입을 도구로 생성하고, `flock` 대신 SQLite 파일 잠금을 쓴다. 작업 명세에 `schema: 1`을 요구하고, 소켓·CLI·Gateway는 별도 작업으로 두고, FB-0008을 닫는다.

## 제안 방식과 대안

### 작업 명세와 타입 (`packages/schemas`)

- `task.schema.json`은 부록 D.1을 그대로 옮긴다. R1 이상이면 `change_scope`를 요구한다. 경로 규칙은 `module.schema.json`과 같고 `change_scope`의 경로에도 적용한다.
- `src/generate.ts`가 스키마마다 `src/generated/<종류>.ts`를 만든다. 결과는 커밋한다. 시험이 다시 생성해 비교하므로 스키마만 바꾸면 시험이 실패한다.
- 생성 전에 `allOf`의 조건부 규칙을 뺀다. 넣으면 모든 필드가 두 번 반복된 타입이 나온다. 그래서 타입은 조건부 규칙을 표현하지 않는다. 그 규칙은 `validate`가 검사한다.
- `src/types.ts`는 생성된 타입을 다시 내보낸다. 손으로 적은 `Module`, `Step`, `Workflow`는 지운다.

### 데이터베이스 (`packages/db`)

| 함수 | 동작 |
|---|---|
| `openDb(file)` | `PRAGMA` 네 개를 설정하고 다시 읽는다. 값이 다르면 연결을 닫고 오류를 던진다 |
| `migrate(db, dir)` | 파일 전체의 이름과 번호, 적용된 파일의 해시를 먼저 검사한다. 그다음 파일마다 트랜잭션 하나로 적용한다 |
| `acquireLock(file)` | 별도 SQLite 파일에 `BEGIN EXCLUSIVE`를 건다. 이미 잡혀 있으면 `null`, 얻으면 잠금을 놓는 함수를 돌려준다 |

- **이행의 원자성:** 파일 안에 `COMMIT`이 있으면 반만 적용된 상태가 남을 수 있다. 적용하는 동안 SQLite의 권한 검사 함수로 트랜잭션 명령을 거부한다.
- **잠금의 수명:** 연결 객체를 모듈이 보관한다. 호출자가 반환값을 버려도 가비지 수집으로 잠금이 풀리지 않는다. 프로세스가 죽으면 OS가 잠금을 푼다.
- **실제 이행 파일은 없다.** 적용된 파일은 바꿀 수 없으므로 표의 설계를 확정하는 W1-2b가 `0001`을 넣는다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| 타입을 손으로 적기 | 스키마와 어긋나도 알 수 없다(리더 결정 2) |
| 타입을 커밋하지 않고 설치할 때 생성 | 설치 스크립트를 쓰지 않는 저장소 규칙(`--ignore-scripts`)과 맞지 않는다 |
| `flock` 명령을 자식 프로세스로 실행 | macOS에는 따로 설치해야 한다(리더 결정 3) |
| `state.db` 자체를 배타 모드로 열기 | 백업과 점검 도구가 읽을 수 없다 |
| 이행 라이브러리 추가 | 필요한 동작이 60줄 안에 들어간다 |

## 구조

```
packages/schemas/task.schema.json → src/generate.ts → src/generated/{module,workflow,task}.ts → src/types.ts
packages/db/src/lock.ts      acquireLock
packages/db/src/connect.ts   openDb
packages/db/src/migrate.ts   migrate → schema_migrations
```

## 시험 계획

| 기준 | 확인 | 지금 코드에서 |
|---|---|---|
| AC-1 | `schemas.test.ts`의 task 예제 | **실패한다**(스키마가 없다) |
| AC-2 | `generate.test.ts`, 상자 안의 `tsc` | **실패한다**(생성 코드가 없다) |
| AC-3~5 | `db.test.ts` | **실패한다**(패키지가 없다) |
| AC-6, 7 | 변경 내용을 읽는다 | 해당 없음 |

설계 확인 전에 임시 복제본의 시제품으로 쟀다(FB-0032).

- `main`의 `fwb`로 시제품 커밋을 검증했다. 상자 안의 설치, 시험 전체, 타입 검사가 모두 종료 코드 0이었고 40초 걸렸다. 리더의 `confirm merge`가 이 경로다.
- `checks.yml`의 Lint와 같은 검사를 `main`의 검사기와 기준선으로 실행했다. 세 검사 모두 종료 코드 0이었다. 문서는 아직 바꾸지 않은 상태였다.
- 구현을 한 곳씩 망가뜨려 17번 시험했다. 13번은 시험이 잡았다. 2번은 시험의 빈틈이어서 사례를 더했다.
  - 남은 2번은 `foreign_keys`와 `synchronous`의 설정을 뺀 것이다. 지금 Node의 기본값이 같은 값이라 동작이 바뀌지 않는다. 기본값에 기대지 않으려고 설정은 남긴다.

## 작업

1. 시험과 예제를 먼저 넣고 실패를 확인한다.
2. 스키마, 생성기, `packages/db`를 넣는다.
3. `checks.yml`의 시험 목록에 `packages/db/test/`를 더한다.
4. 문서를 고친다.

| 문서 | 바꿀 내용 |
|---|---|
| 계획서 D.1(한·영) | `schema` 행 |
| 계획서 F.1, F.3(한·영) | W1-2를 W1-2, W1-2b, W1-2c로 나눈다. W1-2d(소켓, CLI, Gateway) 행을 더하고 시간은 "미정"으로 적는다 |
| DS-05 5.5절, 7절(한·영) | `task` 스키마, 타입 생성 방법과 명령 |
| DS-10(한·영) | 작업 행, 5.1절의 잠금, 11절과 12절, OQ-01과 OQ-02 |
| `AGENTS.md` | 구조 표의 `packages/` 행 |

새 의존성은 `json-schema-to-typescript` 16.0.0 하나다. `packages/schemas`의 개발 의존성이고 `generate.ts`와 그 시험만 쓴다.

## 되돌리기

이 작업의 커밋을 되돌린다. `packages/db`를 쓰는 코드와 만들어진 데이터베이스가 아직 없다.

## 하지 말 것

- 생성된 파일을 손으로 고치지 않는다.
- 잠금 실패와 다른 오류를 같은 결과로 돌려주지 않는다.
- 되돌리기 SQL을 만들지 않는다(DS-10 6절).

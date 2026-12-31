# 설계: W1-2e

ADR: docs/design/DS-10-control-plane.md (5.1절, 5.5절, 5.8절, 7절, 8절, 11절, 12절, 15절).

리더 결정(2026-12-31): 분석의 제안 1~5를 모두 승인했다. 결정 내용은 다음과 같다.

1. CLI 명령은 `fw task create`, `fw task ready`, `fw status`, `fw events`만 만든다. `resume`, `cancel`, `stop`, `run`은 W1-3이고 `freeze`는 W1-10이다.
2. 서비스 정의는 W1-20이 만든다.
3. CLI 종료 코드는 계획서 §10.12 규칙 1을 쓴다. 오류 코드 `FW-E-NOTFOUND`를 더한다.
4. 오류 코드 `FW-E-READONLY`를 더한다. 읽기 전용이면 `control.sock`은 열고 쓰기 메서드만 거부한다. outbox 작업자는 돌리지 않는다.
5. `freeze` 중 outbox 멈춤은 W1-10이 한다.

## 제안 방식과 대안

### 소켓 공통 코드 `adapters/socket/listen.ts`

`agent-server.ts`의 `removeStaleSocket`과 `listenPrivate`를 그대로 옮긴다. 두 서버가 같이 쓴다. 동작은 바꾸지 않는다. 그래서 W1-2d의 `agent.sock` 시험이 그대로 통과해야 한다(AC-10). 연결의 길이 접두 처리 8줄은 두 서버에 따로 둔다. `agent.sock`은 그 안에서 차단 뒤 종료를 다룬다.

### `control.sock` 서버 `adapters/socket/control-server.ts`

`startControlSocket({db, path, readonly?})`는 리더 소켓을 연다. 형식은 W1-2d의 `protocol.ts`다. 토큰, 속도 제한, 그룹 권한은 없다. 보호는 0700 폴더와 0600 파일뿐이다(OQ-01).

| 메서드 | 파라미터 | 동작 |
|---|---|---|
| `task.create` | `spec` | `createTask(db, spec, "leader", 멱등 키)`. 검사는 기존 `checkSpec`이다 |
| `task.ready` | `id` | `draft`가 아니면 `FW-E-TRANSITION`. 그 밖에는 `transition(draft → ready)` |
| `task.list` | 없음 | 모든 작업의 ID, 프로젝트, 종류, 위험 등급, 상태, 재개 상태, 버전, 변경 시각. ID 순서 |
| `task.events` | `id` | 그 작업의 이벤트(`seq`, `type`, `actor`, `at`, `payload`). `seq` 순서 |

검사 순서는 메서드 목록 → 읽기 전용 → 멱등 키 → 처리다.

- 목록 밖의 메서드는 `FW-E-INPUT`이다.
- 읽기 전용이면 쓰기 메서드(`task.create`, `task.ready`)는 `FW-E-READONLY`다.
- 쓰기 메서드에 `idempotency_key`가 없으면 `FW-E-INPUT`이다.
- `id`가 `tsk_` + ULID 26자가 아니면 `FW-E-INPUT`, 없는 작업이면 `FW-E-NOTFOUND`다.
- 결과가 트리거 거부면 `core.trigger_refused` 이벤트(`method`, `code`, `task_id` 없음)를 남긴다(DS-10 본문 8절).

새 오류 코드의 `retryable`과 `next`:

| 코드 | `retryable` | `next` |
|---|---|---|
| `FW-E-NOTFOUND` | false | `fw status`로 ID를 확인한다 |
| `FW-E-READONLY` | false | 읽기 전용으로 시작했다. DB 손상 런북(§16.3)을 따른다 |

저장소 어댑터에 읽기 함수 `listTasks`, `taskEvents`를 더한다.

### `fw-core` 진입점 `apps/core/src/main.ts`

1. `FW_DATA`가 없거나 절대 경로가 아니면 종료 코드 2.
2. `$FW_DATA`를 0700으로 만들고 `core.lock`을 잡는다(`acquireLock`). 못 잡으면 `FW-E-CONFLICT`를 표준 오류에 쓰고 종료 코드 4(추가-1).
3. `state.db`를 열고(`openDb`) 이행한다(`migrate`). 시작 복구(`recover`)를 한다.
4. `$FW_DATA/run`을 0700으로 만든다. 이미 있으면 0700으로 바꾼다. 폴더가 아니면(상징 링크 포함) 시작을 거부한다.
5. `run/control.sock`을 연다. 복구가 읽기 전용이라고 하면 읽기 전용으로 연다.
6. 읽기 전용이 아니면 outbox 작업자를 1초 간격으로 돌린다. 한 번 비울 때까지 돌고 1초 쉰다. 보내기 함수는 아직 없다.
7. 표준 출력에 한 줄 JSON(`ready`, `readonly`, `recovery`)을 쓴다. 시험은 이 줄을 기다린다.
8. `SIGTERM`, `SIGINT`면 소켓을 닫고, 진행 중인 outbox 처리를 기다리고, DB를 닫고, 잠금을 풀고 종료 코드 0으로 끝난다.

그 밖의 시작 오류는 종료 코드 70이다.

- **알림:** 보내기 함수가 없는 종류의 행은 보내기 실패로 세어 5번 뒤 `dead`가 된다(DS-10 본문 5.5절, W1-2c). 지금 outbox에 행을 넣는 코드는 없다. outbox를 쓰는 첫 작업(W1-2f의 `notify.discord`)은 보내기 함수(W1-21)를 함께 넣거나, 그 전에는 작업자가 그 종류를 건너뛰게 해야 한다. 이 내용을 DS-10 5.5절에 적는다.
- **대안:** 보내기 함수가 생길 때까지 작업자를 돌리지 않는다. DS-10 5.5절이 반복 실행을 W1-2e에 두었으므로 돌린다.

### `fw` CLI `apps/cli/src/main.ts`

| 명령 | 요청 |
|---|---|
| `fw task create --file <yaml>` | `parseStrictYaml`로 읽고(앵커·별칭·태그 거부) `task.create`. 명세 검사는 `fw-core`가 한다 |
| `fw task ready <id>` | `task.ready` |
| `fw status` | `task.list` |
| `fw events <id>` | `task.events` |

- 쓰기 요청마다 `randomUUID()`로 멱등 키를 만든다. `--json`이면 값이나 오류 응답을 JSON으로 쓴다. 그 밖에는 한 줄씩 쓴다.
- 소켓 경로는 `$FW_DATA/run/control.sock`이다. CLI는 `state.db`를 열지 않는다(DS-10 본문 13절 규칙 1).
- 종료 코드(§10.12 규칙 1):

| 종료 코드 | 원인 |
|---:|---|
| 0 | 성공 |
| 2 | `FW-E-INPUT`, `FW-E-UNSUPPORTED`, 잘못된 인자, 읽을 수 없는 파일, `FW_DATA` 없음 |
| 3 | `FW-E-RISK-LOWER`, `FW-E-TAINT`, `FW-E-AUTH`, `FW-E-READONLY` |
| 4 | `FW-E-CONFLICT`, `FW-E-TRANSITION` |
| 5 | `FW-E-NOTFOUND` |
| 6 | `fw-core`에 접속할 수 없음, `FW-E-RATE` |
| 70 | 그 밖 |

- `FW-E-CONFLICT`의 재시도(§8.6 "다시 읽고 최대 3회")는 하지 않는다. 지금의 명령에서 충돌은 둘이 같은 작업을 동시에 바꿀 때와 DB 잠금 대기가 길 때 난다. 종료 코드 4로 알리고 리더가 상태를 보고 다시 실행한다.
- `bin`은 두지 않는다. 빌드가 없으므로 `node apps/cli/src/main.ts`로 실행한다. `fw` 명령 등록은 `fw install`(W1-20)이다.

### 작업 공간과 CI

- `apps/core`, `apps/cli`의 `package.json`을 더하고 `pnpm-lock.yaml`의 `importers`에 직접 넣는다. `pnpm --lockfile-only`는 의존성이 없는 패키지를 넣지 않는다(W1-2b의 함정). 새 의존성은 없다. CLI는 `packages/schemas`의 `yaml`을 그 패키지의 경로로 쓴다.
- `.github/workflows/checks.yml`의 시험 목록에 `apps/core/test/`, `apps/cli/test/`를 더한다.

## 구조

```mermaid
flowchart LR
    CLI[fw CLI] -->|control.sock 0600| CS[control-server]
    CS --> UC[createTask, transition, listTasks, taskEvents]
    MAIN[fw-core main] --> LOCK[core.lock]
    MAIN --> REC[recover]
    MAIN --> CS
    MAIN --> OB[drainOutbox 1초 반복]
    UC --> DB[(state.db)]
    REC --> DB
    OB --> DB
```

## 시험 계획

| 기준 | 확인 | 지금 코드에서 |
|---|---|---|
| AC-1, AC-2 | `apps/core/test/main.test.ts` | **실패한다**(진입점이 없다) |
| AC-3~5, AC-7 | `packages/core/test/control-socket.test.ts` | **실패한다**(`control-server.ts`가 없다) |
| AC-6 | `main.test.ts`, `control-socket.test.ts` | **실패한다** |
| AC-8, AC-9 | `apps/cli/test/cli.test.ts` | **실패한다**(CLI가 없다) |
| AC-10 | `agent-socket.test.ts` | 통과한다. 옮긴 뒤에도 통과해야 한다 |
| AC-11 | 변경 내용을 읽는다 | 해당 없음 |

- 자식 프로세스 시험은 고정 대기를 쓰지 않는다. `fw-core`의 준비 줄이나 종료를 기다린다(FB-0016). 시험마다 20초 시간 제한을 둔다. 시작을 거부해야 하는 경우에 코드가 틀리면 시험이 멈추지 않고 실패한다.
- 남은 `fw-core` 자식은 시험 끝에 `SIGKILL`로 끝낸다.

설계 확인 전에 시제품을 작업 트리에 만들어 쟀다(FB-0032). 시제품은 저장소 밖의 diff로 옮기고 작업 트리는 되돌렸다.

- `task.yaml`의 검증 명령과 같은 전체 시험 330개(새 시험 13개 포함)와 타입 검사가 통과했다. 잠금 파일과 CI 목록은 시제품에 넣지 않았다. 전체 시험은 새 폴더를 직접 적어 돌렸다.
- 새 시험과 `agent.sock` 시험을 6개씩 동시에 5번 돌렸다. 실패는 0번이고 남은 `fw-core` 프로세스도 없다(FB-0016).
- `loc`, `sql` 검사기의 새 위반은 0건이다. 처음에는 `main()`과 CLI 시험 하나가 26줄을 넘어서 나눴다.
- 코드를 한 곳씩 망가뜨려 20곳을 시험했다. 보강 뒤에는 모두 시험이 실패한다. 처음에는 셋이 살아남아 시험을 보강했다. 앵커 YAML의 오류 문구, 인자가 남는 `fw task ready`, 읽기 전용에서 outbox 작업자를 돌리는 경우다.
- 시간 제한이 없던 처음 시험은 "폴더 검사 없음" 변형에서 멈췄다. 그래서 자식 프로세스 시험마다 20초 제한을 둔다. "절대 경로 검사 없음" 변형은 저장소 안에 `relative/` 폴더를 만들어서 지웠고, 다시 돌리지 않았다. 종료 코드 2 시험이 같은 갈래를 본다.
- 시제품: `~/.claude/projects/-home-ysjee-workspace-flywheel/w1-2e-proto.diff`(14파일).

## 작업

1. 시험을 먼저 넣고 실패를 확인한다.
2. `packages/core`, `apps/core`, `apps/cli`, 잠금 파일, CI 목록을 넣는다.
3. 문서를 고친다.

| 문서 | 바꿀 내용 |
|---|---|
| DS-10 5.5절 | `freeze` 중 멈춤은 W1-10. 반복 실행은 W1-2e. 보내기 함수 없는 종류의 알림 |
| DS-10 5.8절 | 표의 `control.sock` 인증을 파일 권한만으로. **W1-2e 구현** 항목 |
| DS-10 7절 | 명령 범위와 넘긴 명령, `FW-E-NOTFOUND`, `FW-E-READONLY`, CLI 종료 코드, `startControlSocket` 시그니처 |
| DS-10 8절 | `control.sock`의 트리거 거부 이벤트 |
| DS-10 11절 | 서비스 정의는 W1-20 |
| DS-10 12절 | 7단계 시험 파일 |
| DS-10 15절 | OQ-01 닫음 |

영어판(`docs/design/en/DS-10-control-plane.md`)을 같이 고친다.

## 되돌리기

이 작업의 커밋을 되돌린다. 이행 파일과 표를 바꾸지 않으므로 `state.db`는 그대로 쓸 수 있다.

## 하지 말 것

- CLI가 `state.db`를 열지 않는다.
- `control.sock`을 0600보다 넓히지 않는다. 그룹 권한을 주지 않는다.
- `agent.sock`의 동작을 바꾸지 않는다. 공통 코드는 옮기기만 한다.
- 이행 파일을 더하거나 바꾸지 않는다.

## 설계 확인 뒤 바뀐 점

없음.

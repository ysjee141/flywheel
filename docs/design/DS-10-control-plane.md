# DS-10 제어 평면

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §5.1, §5.2, §5.4.6, §5.5.5, §8.3~§8.8, §9.5.1~§9.5.4, §15.5, 부록 D 머리말, D.1, D.2, E.4 |
| 관련 결정 | D-01, D-13 |
| 작업 | W1-1(모노레포, 타입 검사, CI), W1-2(스키마 생성 타입, DB 이행, 단일 쓰기 잠금), W1-2b(상태 전이, 이벤트), W1-2c(outbox, 복구, 임대), W1-2d(`agent.sock`, 작업 토큰), W1-2e(`fw-core` 진입점, `control.sock`, CLI), W1-2f(Gateway), PR 01~06 |
| 시험 | O-01~07, NFR-02, NFR-07, 부록 E.6 DDL·동시성 검사기 |
| 선행 문서 | DS-05(스키마, 검사기) |
| 후속 문서 | DS-11~19, DS-22 (모두 이 문서의 DB, 소켓, 이벤트를 쓴다) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

제어 평면은 리더 사용자로 도는 단일 프로세스 `fw-core`다. 작업 상태, 이벤트, 외부 작업 대기열(outbox), 임대, 승인 요청의 정본은 SQLite `state.db` 하나다. 쓰기 프로세스는 `fw-core` 하나뿐이다(D-01).

1. 모든 상태 전이는 한 트랜잭션에서 세 가지를 한다: 조건부 `UPDATE`, 이벤트 추가, 필요하면 outbox 추가(§8.3 규칙 7).
2. 허용 전이 31개는 `task_transition` 표와 트리거가 강제한다. 트리거는 코드 실수를 막는 장치이며 공격 경계가 아니다(§8.3 규칙 8).
   같은 트리거가 작업 상태와 마지막 단계 기록(`task_step`)의 종류가 맞는지도 검사한다(§8.3 규칙 14, DS-11 본문 5.3절). `task_step` 표는 DS-11의 마이그레이션이 만든다.
3. 외부와의 통로는 소켓 3개다: `control.sock`(리더 CLI·Console), `agent.sock`(Hook·Memory MCP, 작업별), `proxy.sock`(완전 격리 모드용, Phase 1에서는 만들지 않음).
4. HITL Gateway는 `fw-core` 안의 모듈이다. 승인 제안을 검사하고, 승인 파일을 쓰고, 피로 제한을 센다.

## 2. 맥락

- 사용자 1명, 쓰기 프로세스 1개라 SQLite가 충분하다. 대가는 PC 장애 중 작업이 멈추는 것이다(D-01).
- `REPLACE` 문으로 원장, 승인, 오염 표시를 우회한 사례 5건을 재현했다(§8.3 규칙 9). 그래서 `INSERT OR REPLACE`, `UPDATE OR REPLACE`를 코드 검사로 금지한다.
- 50개 동시 임대 요청 중 1건만 성공, 100개 동시 예산 예약 중 상한 10건만 성공을 확인했다(부록 E.4). 이 설계는 그 SQL 형태를 그대로 쓴다.

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| `fw-core` 프로세스, 서비스 등록, 단일 쓰기 잠금 | 계획 실행과 작업 선택 (DS-11) |
| `state.db` 연결 규칙, 마이그레이션, 표 소유권 | 각 기능 표의 세부 (아래 표 소유권 참조) |
| `task`, `task_transition`, `task_dependency`, `event`, `outbox`, `lease`, `fence_counter`, `approval`, `credential`, `idempotency` | 하네스 실행과 패치 가져오기 (DS-12) |
| 상태 전이 함수, 멱등 키, 오류 코드 | Executor와 소비 원장 (DS-14) |
| 소켓 3개의 형식과 인증 | 백업과 `freeze` 동작 (DS-19) |
| 시작 시 복구 순서 | |
| HITL Gateway: 승인 제안 검사, 승인 파일, 피로 제한 | |
| `fw task`, `fw run`, `fw status`, `fw events` 명령 | |

### 3.1 표 소유권

| 표 | 주인 문서 |
|---|---|
| `task`, `task_transition`, `task_dependency`, `event`, `outbox`, `lease`, `fence_counter`, `approval`, `credential`, `idempotency` | DS-10 |
| `plan`, `decision_request`, `task`의 계획 필드 | DS-11 |
| `run`, `task`의 실행 필드(`tree_hash`, `patch_sha256`, `flags_json`) | DS-12 |
| `review` | DS-13 |
| `memory`, `memory_evidence`, `vault_version`, `transcript`, `transcript_fts`, `handoff`, `deletion_marker` | DS-15 |
| `budget_entry`, `usage_observation`, `token_usage`, `usage_alert` | DS-16 |
| `module`, `module_enablement`, `module_owns`, `module_dependency`, `config_audit`, `eval_run`, `eval_verdict` | DS-17 |
| `console_session`, `console_login_token` | DS-18 |
| `backup_run`, `restore_test` | DS-19 |
| `feedback` | DS-22 |

모든 표의 마이그레이션은 `packages/db` 한 곳에 둔다. 주인 문서는 내용을 정하고, DS-10은 적용 순서와 규칙을 정한다.

## 4. 구조

```mermaid
flowchart TB
  subgraph MK["리더 사용자"]
    CLI[fw CLI] -->|control.sock| CORE
    CON[Console] -->|control.sock| CORE
    subgraph CORE["fw-core (단일 프로세스)"]
      API[소켓 서버] --> SVC[서비스 계층<br/>전이·Gateway·임대]
      SVC --> REPO[저장소 계층<br/>SQL]
      OB[outbox 작업자] --> REPO
    end
    REPO --> DB[(state.db<br/>WAL)]
  end
  HK[Hook·Memory MCP<br/>fw-agent] -->|agent.sock 작업별| API
  OB -->|executor.sock| EXE[Executor<br/>fw-publish]
  OB --> DC[Discord webhook]
```

### 4.1 계층 (Clean Architecture, §13.1)

| 계층 | 패키지 | 내용 |
|---|---|---|
| 도메인 | `packages/core/src/domain` | 상태, 전이 규칙, 위험 등급 규칙, 오류 코드. 외부 의존 없음 |
| 유스케이스 | `packages/core/src/usecases` | `createTask`, `transition`, `acquireLease`, `proposeApproval`… |
| 어댑터 | `packages/core/src/adapters` | 소켓 서버, SQLite 저장소, Discord, 시계 |
| 프레임워크 | `apps/cli`, `packages/db` | CLI, 마이그레이션 |

## 5. 결정과 대안

### 5.1 프로세스와 단일 쓰기

- `fw-core`는 systemd 사용자 서비스(Linux·WSL2) 또는 LaunchAgent(macOS)다. 리더 사용자로 돈다.
- 시작 때 `$FW_DATA/core.lock`을 별도 SQLite 파일로 열고 `BEGIN EXCLUSIVE`를 끝까지 유지한다. Node에는 `flock`이 없다. 이미 잡혀 있으면 종료 코드 4로 끝난다(PR 03 "중복 실행 거부"). 프로세스가 죽으면 OS가 잠금을 푼다.
- CLI는 DB를 직접 열지 않는다. 모든 쓰기는 `control.sock`으로 `fw-core`에 요청한다. 읽기 전용 조회도 소켓을 쓴다. Console도 같다(§17.1 규칙 1).

| 대안 | 채택하지 않은 이유 |
|---|---|
| CLI가 DB를 직접 쓰기 | 쓰기 프로세스가 여럿이 되고 단일 쓰기 전제가 깨진다 |
| Postgres | 1인·1 PC에 운영 부담이 크다(D-01). 쓰기 머신이 둘이 되면 다시 검토 |

### 5.2 연결 규칙

모든 연결에서 다음을 설정하고 확인한다(부록 D 머리말, §8.3 규칙 9).

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;      -- 설정 뒤 다시 읽어 1인지 확인
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = FULL;
```

- 모든 표는 `STRICT`다. SQLite 3.45 이상(Node 내장 `node:sqlite` 사용, 부록 E.1 3.53.4 확인).
- 코드 검사(DS-05 확장): `INSERT OR REPLACE`, `UPDATE OR REPLACE`, `REPLACE INTO`, 제약의 `ON CONFLICT REPLACE` 금지(`tools/checks/sql/check.ts`, W1-2b). `ON CONFLICT ... DO UPDATE`는 허용 목록 표에서만. 지금은 쓰는 곳이 없다. 처음 쓰는 작업이 허용 목록을 검사하는 코드를 만든다(W1-2c).

### 5.3 상태 전이

```ts
transition(taskId, { from, to, version, actor, idempotencyKey, payload, outbox? })
```

1. 멱등 키를 `idempotency` 표에서 찾는다. 같은 키·같은 내용이면 첫 결과를 돌려준다. 같은 키·다른 내용이면 `FW-E-CONFLICT`(§8.3 규칙 11).
2. `BEGIN IMMEDIATE`.
3. `UPDATE task SET state=:to, version=version+1, … WHERE id=:id AND version=:version AND state=:from`. 변경 행이 0이면 롤백하고 `FW-E-CONFLICT`(종료 코드 4).
4. 이벤트를 추가한다(본문 5.4절).
5. 외부 작업이 있으면 outbox 행을 추가한다.
6. 멱등 키와 결과를 기록하고 `COMMIT`.

트리거:

```sql
CREATE TRIGGER task_state_guard BEFORE UPDATE OF state ON task
WHEN NOT EXISTS (SELECT 1 FROM task_transition WHERE from_state = OLD.state AND to_state = NEW.state)
  AND NOT (OLD.state = 'blocked' AND NEW.state = OLD.resume_state)
BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;

CREATE TRIGGER task_risk_guard BEFORE UPDATE OF risk ON task
WHEN NEW.risk < OLD.risk BEGIN SELECT RAISE(ABORT, 'FW-E-RISK-LOWER'); END;

CREATE TRIGGER task_taint_guard BEFORE UPDATE OF tainted ON task
WHEN OLD.tainted = 1 AND NEW.tainted = 0 BEGIN SELECT RAISE(ABORT, 'FW-E-TAINT'); END;
```

- `risk`는 `'R0'~'R3'` 문자열이라 사전 순 비교가 등급 순과 같다.
- `blocked → resume_state`는 표 대신 트리거 조건으로 허용한다(부록 D.2 "blocked → resume_state 또는 cancelled").
- 오염 전파: 자식 작업 삽입 트리거가 부모의 `tainted`를 복사한다. 부모가 나중에 오염되면 재귀 CTE로 모든 후손을 갱신한다(§5.5.4 규칙 2).
- 삽입은 `draft`로만 한다(부록 D.2). 삽입 트리거가 확인한다.

- **W1-2b 구현:** `packages/db/migrations/0001_init.sql`과 `packages/core/src/usecases/tasks.ts`.
  - 멱등 키는 `BEGIN IMMEDIATE` 안에서 확인한다. 확인과 기록 사이에 다른 쓰기가 끼지 않는다. 성공한 결과만 기록한다. 실패를 기록하면 `FW-E-CONFLICT` 뒤 같은 키의 재시도가 또 충돌한다. 요청 해시는 키를 뺀 요청 전체(연산 이름 포함)의 정규형이다. 저장된 응답은 다시 돌려주는 결과이므로 같은 키의 삽입과 변경을 거부한다. 30일 뒤 삭제만 허용한다.
  - `task_resume_guard`: 재개 상태는 멈추기 전 상태보다 앞설 수 없다(`running`은 `ready`만, `verifying`은 `ready`·`verifying`, `reviewing`은 셋, 나머지는 넷). `blocked`인 동안 바꿀 수 없다(§8.3 규칙 1).
  - `task`의 삭제, `id`·`parent_id`·`spec_json` 변경, 전이 표의 모든 변경을 거부한다. 키가 문자열인 표는 `WITHOUT ROWID`다. 숨은 `rowid`로 다른 행을 덮어쓰지 못한다.
  - `task`의 `NOT NULL` 칸에는 기본값이 없다. `REPLACE`는 빈 값을 트리거 뒤에 기본값으로 바꾼다. 기본값이 없으면 거부된다. 그래서 `version`, `tainted`, `attempt`, `review_round`, `budget_micro_usd`를 되돌릴 수 없다. 삽입하는 코드가 모든 값을 넣는다.
  - 트리거의 오류 문자열은 오류 코드 그대로다. `transition`과 `createTask`는 규칙 위반을 `Result`로 돌려주고 그 밖의 오류는 던진다.
  - `project` 표가 아직 없어 `project_id`에 외래 키가 없다. outbox는 W1-2c가 더한다.
- **W1-2c:** 요청에 `outbox`(종류와 페이로드의 목록)와 `retry`가 있다. `outbox` 항목마다 이벤트 다음에 행을 하나 넣는다. 행의 멱등 키는 `<전이 키>#<순번>`이다. `retry`는 `attempt`를 1 올리고 이벤트 페이로드에 `retry: true`를 넣는다. 둘 다 요청 해시에 들어간다.

### 5.4 이벤트와 해시 사슬

```text
hash = SHA256(prev_hash || canonical_json(type, actor, task_id, payload, at))
```

- `canonical_json`은 DS-04의 `canonicalize`로 만든 객체 `{type, actor, task_id, payload, at}`의 정규형이다. 첫 이벤트의 `prev_hash`는 `0` 64개다. `payload_json`은 정규형으로 저장한다(W1-2b).
- `event` 표는 추가만 한다. `UPDATE`, `DELETE` 트리거가 거부한다. `REPLACE`는 삭제 트리거를 부르지 않으므로 `seq`, `idempotency_key`, `hash` 중 하나라도 같은 행이 있으면 삽입 트리거가 거부한다.
- 매일 0시(Asia/Seoul) 마지막 해시를 Discord 기록 채널과 백업 대상(DS-19)에 함께 보낸다. DB 주인의 위조를 사후에 찾기 위해서다(§8.3 규칙 13, R-20).
- 이벤트에는 개인정보를 넣지 않는다. 산출물 ID만 넣는다(§10.11 규칙 5).

### 5.5 outbox

| 필드 | 설명 |
|---|---|
| `kind` | `executor.merge`, `executor.deploy`, `notify.discord`, `github.pr.open`… |
| `status` | pending → sending → sent, 또는 dead |
| `attempts`, `next_at` | 재시도. 모든 실패에 1, 2, 4, 8분 ±20%를 쓴다(§8.6의 `FW-E-RATE` 간격) |
| `idempotency_key` | 고유. 받는 쪽에 함께 보낸다 |

- 작업자는 `UPDATE outbox SET status='sending' WHERE id=? AND status='pending'`으로 한 건씩 가져간다. 최소 1회 실행이고, 중복은 받는 쪽의 멱등 키가 막는다(§8.3 규칙 12, O-03).
- 5회 실패하면 `dead`다. `dead`는 하루 요약과 즉시 알림(실행 관련 종류만)에 올린다.
- `fw freeze` 중에는 작업자가 멈춘다(§15.5).
- **W1-2c 구현:** `packages/db/migrations/0002_outbox_lease.sql`과 `packages/core/src/outbox/worker.ts`.
  - 트리거가 상태를 `pending → sending`, `sending → pending·sent·dead`로만 바꾸게 한다. `sent`와 `dead`는 끝 상태다. 같은 키의 삽입과 `pending`이 아니거나 시도가 0이 아닌 삽입을 거부한다. 상태를 바꾸지 않는 변경과 삭제도 거부한다. 그래서 재시도 시각, 받는 쪽 참조, 내용을 따로 바꿀 수 없다. 시도 횟수는 보내기 실패(`sending → pending·dead`)에서만 1 오른다. 복구의 `sending → pending`은 올리지 않는다. `pending`과 `sending`은 시도가 5 미만이고, `dead`는 정확히 5다.
  - 작업자는 쓰기 트랜잭션 밖에서 보낸다. 보내는 동안 쓰기 잠금을 쥐지 않는다. 종류별 보내기 함수에 페이로드와 멱등 키를 준다. 종류에 맞는 함수가 없으면 실패로 센다.
  - 5번째 실패는 같은 트랜잭션에서 `outbox.dead` 이벤트(`{outbox_id, kind}`)를 남긴다. 알림은 Discord 어댑터 작업이 보낸다.
  - 반복 실행은 `fw-core`가 한다(W1-2e). 1초마다 대기열을 비운다. 읽기 전용 시작이면 돌리지 않는다. `fw freeze` 중 멈춤은 W1-10이 한다.
  - 보내기 함수가 없는 종류의 행은 실패로 세어 5번 뒤 `dead`가 된다. 그래서 outbox에 새 종류를 넣는 작업은 그 종류의 보내기 함수를 함께 넣는다. `notify.discord`의 행과 보내기 함수는 둘 다 W1-21이 만든다(W1-2f 리더 결정).

### 5.6 임대와 펜싱

만료 삭제, 카운터 증가, 일반 삽입의 순서로 얻는다(§8.7, W1-2c). 부록 E.4의 두 문장 방식(`ON CONFLICT ... DO UPDATE`)은 같은 키 삽입을 거부하는 트리거에 막힌다. 그 트리거가 없으면 `REPLACE`로 토큰을 낮출 수 있다.

```sql
-- BEGIN IMMEDIATE 안에서, 자원마다 키 순서로
DELETE FROM lease WHERE resource = :r AND expires_at <= :now;
-- 행이 남아 있으면 → 실패, 전체 롤백
UPDATE fence_counter SET value = value + 1 WHERE resource = :r;
-- 변경 행 0 → INSERT INTO fence_counter(resource, value) VALUES (:r, 1)
INSERT INTO lease(resource, task_id, fence, expires_at)
SELECT resource, :task, value, :now + 60000 FROM fence_counter WHERE resource = :r;
```

- 임대는 60초, 20초마다 갱신한다. 여러 임대는 키 순서로 잡는다.
- 펜싱 토큰을 받는 쪽(Executor, 작업별 DB 등)은 마지막으로 본 값보다 작으면 거부한다(O-04).
- 해제는 행 삭제다. `fence_counter`는 지우지 않는다.
- 트리거: 카운터는 첫 값 1, 1씩 증가만 허용하고 삭제를 거부한다. 임대는 같은 키의 삽입과 카운터 값과 다른 토큰을 거부한다. `resource`, `task_id`, `fence`는 바꿀 수 없다. 갱신은 `expires_at`만 바꾼다.
- 갱신은 자원, 작업, 토큰이 같고 만료 전일 때만 된다. 하나라도 안 되면 모두 되돌리고 `FW-E-CONFLICT`다. 그 작업은 쓰기를 멈춘다.
- 이 작업의 오류는 모두 `FW-E-CONFLICT`다. 새 오류 코드는 없다(W1-2c).

### 5.7 시작 시 복구 (§8.8)

1. `PRAGMA quick_check`, 이벤트 사슬 검증. 실패하면 읽기 전용으로 시작하고 즉시 알림.
2. 볼트 링크를 DB에 맞춘다(DS-15 함수 호출).
3. 자식 프로세스가 없는 `running` 작업을 `ready`로 되돌리고 시도 횟수를 올린다. PID 재사용은 시작 시각 비교로 거른다. `verifying`·`reviewing`은 같은 상태에서 새 실행 ID로 다시 시작한다. 남은 cgroup 범위를 먼저 정리한다.
4. 만료된 승인과 임대를 정리한다.
5. outbox를 재개한다.
6. `merging` 작업의 원격 상태를 Executor에 묻는다.

**W1-2c 구현** (`packages/core/src/usecases/recovery.ts`):

| 단계 | W1-2c | 넘기는 곳 |
|---|---|---|
| 1 | 실패하면 읽기 전용 표시와 첫 깨진 이벤트를 돌려주고 쓰지 않는다. JSON이 아닌 페이로드도 깨진 이벤트다 | 읽기 전용으로 열고 알리는 일은 `fw-core`(W1-2e) |
| 2 | 안 함 | DS-15 |
| 3 | `running` 작업은 `pid`나 기록한 시작 틱이 없거나 시작 틱이 다르면 `ready`로 전이하고 `attempt`를 1 올린다. 작업 ID 순서로 처리하고 그 순서로 돌려준다(W1-2d). `verifying`·`reviewing`은 목록만 돌려준다 | cgroup 정리와 다시 시작은 실행 코드 |
| 4 | 만료 시각이 지금 이하인 임대를 지운다 | 승인은 `fw-core`가 준비 줄을 쓰기 전에 `syncApprovals`로 정리한다(W1-2f) |
| 5 | `sending`을 `pending`으로 되돌린다 | |
| 6 | 안 함 | Executor |

- 4·5단계와 같은 트랜잭션에서 30일이 지난 멱등 기록을 지운다.
- `pid_started_at`은 `/proc/<pid>/stat`의 22번째 값(부팅 뒤 틱)이다. 시각으로 바꾸지 않는다. Linux만 판정한다. 다른 OS에서는 모든 `running` 작업을 죽은 것으로 본다.

### 5.8 소켓

| 소켓 | 위치 | 권한 | 인증 | 메서드 |
|---|---|---|---|---|
| `control.sock` | `$FW_DATA/run/control.sock` | 디렉터리 0700, 파일 0600(리더) | 파일 권한만(OQ-01) | 모든 CLI 명령, Console 조회 |
| `agent.sock` | `$FW_RUN/tasks/<id>/agent.sock` | 리더:`fw-sock` 0660 | 작업 토큰(256비트, DB에는 해시) | `hook.event`, `memory.search`(≤10), `memory.propose`, `checkpoint.put`, `artifact.put`(≤50MiB), `approval.propose` |

- 메시지는 4바이트 길이 접두 JSON, 최대 1MiB(§5.4.6 규칙 2).
- `agent.sock` 제한: `hook.event` 200/s, 그 외 메서드 각 10/s, 작업당 제안 20건, 연결 8개, 유휴 30초(§5.4.6 규칙 4).
- `agent.sock` 응답에는 다른 작업, 경로, 정책 원문을 넣지 않는다(§5.4.6 규칙 5).
- `artifact.put`은 내용을 소켓으로 받지 않는다. 출력 폴더의 일반 파일을 `O_NOFOLLOW`로 읽고 해시를 다시 계산한다(§5.4.6 규칙 6).
- 작업이 끝나면 소켓 파일을 지우고 작업 토큰을 폐기한다.
- **W1-2d 구현:** `packages/db/migrations/0003_task_token.sql`, `packages/core/src/adapters/socket/{protocol,agent-server}.ts`, `packages/core/src/usecases/tokens.ts`. 리더 결정으로 W1-2d를 셋으로 나눴다. `fw-core` 진입점, `control.sock`, `fw` CLI는 W1-2e, Gateway(본문 5.9절)는 W1-2f다.
  - 작업 토큰은 32바이트 난수(base64url)다. `task_token` 표에는 SHA-256만 둔다. 작업은 실행마다 새 토큰을 받고, 새 토큰을 발급하면 이전 토큰이 폐기된다. 원문은 발급 때 한 번만 돌려준다. 트리거가 이미 있는 해시의 삽입, 폐기된 채로 넣기, 작업당 살아 있는 토큰 둘, 해시·작업·발급 시각의 변경, 폐기된 행의 변경, 삭제를 거부한다. 발급은 `agent.token_issued` 이벤트를 남긴다.
  - 요청은 `{id, method, params, idempotency_key?, task_token?}`이다. 정의되지 않은 필드, UTF-8 JSON이 아닌 본문, 필수 필드가 없는 요청은 `FW-E-INPUT`이고 연결은 유지한다. 잘못된 UTF-8 바이트는 대체 문자로 바꾸지 않고 거부한다. 응답의 `retryable`과 `next`는 오류 코드마다 고정이다.
  - 검사 순서: 토큰 → 메서드 목록 → 속도 → 제안 수 → 처리 함수. 토큰이 이 소켓의 작업의 살아 있는 토큰이 아니면 `FW-E-AUTH`다. 목록 밖의 메서드는 `FW-E-INPUT`이다. 속도는 메서드마다 1초 고정 창이고, 넘으면 `FW-E-RATE`다. 제안 수는 `memory.propose`와 `approval.propose`의 합이다. 처리 함수가 없는 메서드는 `FW-E-UNSUPPORTED`다. 각 메서드의 처리와 그 입력 제한(`memory.search` ≤10, `artifact.put` ≤50MiB)은 주인 작업이 만든다: `hook.event` W1-4, `memory.*` W1-5, `checkpoint.put`·`artifact.put` DS-11·DS-12, `approval.propose` W1-2f.
  - 처리 함수가 예외를 던지면 그 연결만 끊는다.
  - 소켓 파일은 `umask(0o177)`로 만들어 생길 때부터 0600이다. 그룹을 주면 그 그룹(`fw-sock`)의 0660으로 바꾼다. 그룹을 바꾸지 못하면 서버를 닫고 시작을 거부한다. 경로에 남은 소켓 파일은 접속해 보고 접속이 거부될 때(`ECONNREFUSED`)만 지운다. 다른 오류(`EACCES` 등)나 1초 안에 답이 없으면 서버가 있다고 보고 시작을 거부한다. 소켓이 아닌 파일도 거부한다. 작업 폴더와 마운트는 실행 코드(W1-3)가 한다.
  - 속도 창과 제안 수는 서버 안에만 있어서 `fw-core`를 다시 시작하면 처음부터 센다. 제안 수를 DB에 둘지는 제안 메서드의 주인 작업이 정한다.
- **W1-2e 구현:** `packages/core/src/adapters/socket/{listen,control-server}.ts`, `apps/core/src/main.ts`, `apps/cli/src/main.ts`. 남은 소켓 정리와 0600 생성은 `listen.ts`에 있고 두 소켓이 같이 쓴다.
  - `fw-core`는 `$FW_DATA`(절대 경로 환경 변수)를 쓴다. 순서: `core.lock` → `state.db` 이행 → 시작 복구 → `run/` 0700 → `control.sock` → outbox 작업자. `run/`이 이미 있으면 0700으로 바꾸고, 폴더가 아니면(상징 링크 포함) 시작을 거부한다. 준비되면 표준 출력에 한 줄 JSON(`ready`, `readonly`, `recovery`)을 쓴다. `SIGTERM`·`SIGINT`면 소켓을 닫고 진행 중인 outbox 처리를 기다린 뒤 종료 코드 0으로 끝난다. 종료 코드: 2는 `FW_DATA` 오류, 4는 이미 실행 중, 70은 그 밖의 시작 오류다.
  - `control.sock` 메서드는 `task.create`(`spec`), `task.ready`(`id`), `task.list`, `task.events`(`id`)다. 검사 순서: 메서드 목록 → 읽기 전용 → 멱등 키 → 처리. 쓰기 메서드는 `idempotency_key`가 필요하다. 읽기 전용 시작이면 쓰기 메서드는 `FW-E-READONLY`다. 없는 작업은 `FW-E-NOTFOUND`, `draft`가 아닌 작업의 `task.ready`는 `FW-E-TRANSITION`이다. 토큰, 속도 제한, 그룹 권한은 없다.

### 5.9 HITL Gateway

1. `approval.propose`를 받으면 스키마(DS-05 `approval-payload`), 허용 목록, 위험 등급을 검사한다(§9.5.1 규칙 2).
2. 산출물 해시와 커밋은 Gateway가 직접 계산한다. 에이전트가 보낸 해시를 쓰지 않는다.
3. 피로 제한을 센다: 하루 10건, 작업당 하루 2건. L2 같은 종류 묶음과 작업 계획은 1건이다(§9.5.4). 넘으면 `FW-E-FATIGUE`로 거부한다. 대기열은 없다. 호출자가 다음 날 다시 요청한다.
4. 페이로드를 정규화해 `payload_hash`를 계산하고, 128비트 nonce를 만들고, `approval` 행(`pending`)을 넣는다.
5. `$FW_RUN/approvals/<id>/payload.json`을 쓴다(DS-04 본문 4.1절). 화면 자료(대상, 차이 요약, 비용, 되돌리는 방법)는 Gateway가 만든다. 에이전트 설명은 별도 필드다.
6. `approval.requested` 이벤트를 남긴다. 알림은 W1-21의 알림 규칙이 이 이벤트를 보고 보낸다(DS-24).
7. 승인 페이지가 `assertion.json` 또는 `denial.json`을 쓰면, `fw-core`의 1초 반복이 읽어 `approval`의 표시 상태를 `approved`·`denied`로 맞춘다. `approved`면 곧바로 `executor.sock`에 `approval.consume`(승인 ID)을 보낸다. 효력 판정과 소비는 Executor가 한다(DS-14 본문 5.8절). 코어가 꺼져 있던 동안 쓰인 서명은 Executor가 시작 검사에서 소비한다(X-10). 소비 결과가 오면 작업과 계획의 전이를 한다(L2는 해당 동작, `plan.approve`는 `draft → approved`).
8. 만료가 지나면 `expired`로 바꾸고 작업을 `blocked(resume_state=awaiting_approval)`로 보낸다(§9.5.2 규칙 4).

**W1-2f 구현** (`packages/db/migrations/0004_approval.sql`, `packages/core/src/usecases/gateway.ts`, `domain/approval.ts`, `adapters/approval-files.ts`, `adapters/sqlite/approvals.ts`):

- **범위:** 요청, 파일 교환, 표시 상태까지다. `approval.consume` 전송, 소비 뒤 전이, `credential` 표는 W1-8이 만든다. `approved`는 작업을 움직이지 않는다.
- **제안:** 에이전트의 `approval.propose`는 아직 `FW-E-UNSUPPORTED`다. 산출물 저장(DS-12)이 있어야 해시를 계산할 수 있다. 지금은 코어 안의 호출자가 `proposeApproval`에 산출물의 바이트를 준다.
- **종류:** §9.5.3의 20종마다 만료, 묶음 허용, 필수 필드를 표로 둔다. `memory.promote`의 묶음은 최대 5건이다. `service.advance`는 단계의 필드가 정해질 때까지 묶음을 받지 않는다. §9.5.3의 "추가 확인"은 각 종류의 호출자가 `params`에 넣는다.
- **피로 제한:** 하루는 0시(Asia/Seoul)부터다. 그날 만든 행을 결과와 관계없이 센다. 묶은 페이로드 하나가 1건이다. 내용이 같은 대기 승인이 있으면 그 ID를 돌려주고 세지 않는다.
- **파일:** `proposeApproval`은 행만 만든다. `syncApprovals`가 `payload.json`을 쓴다. 파일이 없으면 `payload_json`으로 같은 파일을 다시 쓴다. 파일이 64KiB를 넘을 요청은 `FW-E-INPUT`으로 거부한다. 내용이 다르면 `approval.tamper_suspected`를 남기고 그 승인을 더 처리하지 않는다. 만료는 그대로 적용한다.
- **결정 읽기:** 상징 링크를 따라가지 않고 64KiB까지 읽는다. 승인 ID, 해시, 결정 시각을 확인한다. 맞지 않는 파일은 상태를 바꾸지 않고 이벤트를 한 번 남긴다. 거부 파일과 서명 파일이 함께 있으면 거부다. 서명은 여기서 검증하지 않는다.
- **작업 전이:** 작업이 `awaiting_approval`이고 버전이 `task_version`과 같을 때만 전이한다. 거부는 `cancelled`, 만료는 `blocked`다. 그래서 호출자는 작업을 먼저 `awaiting_approval`로 보내고 요청한다.
- **폴더:** 지금은 `$FW_DATA/run/approvals`이고 리더만 연다. `$FW_RUN`으로 옮기고 `fw-approval` 그룹을 주는 일은 W1-8이 한다.
- **W1-8의 주의:** `fw-core`가 꺼진 동안 Executor가 소비한 승인은 다시 시작할 때 만료로 보일 수 있다. W1-8은 만료 처리 전에 소비 원장을 확인해야 한다.

## 6. 데이터 모델

부록 D.2를 따른다. 이 문서가 더하는 것:

| 표 | 필드 | 설명 |
|---|---|---|
| `task_transition` | `from_state`, `to_state` 기본 키 | 31개 허용 전이 중 `blocked` 재개를 뺀 27개 행 |
| `idempotency` | `key`(기본 키), `request_sha256`, `response_json`, `created_at` | 30일 보존 뒤 삭제 |
| `task` | `run_id`, `pid`, `pid_started_at` 추가 | 복구 때 PID 재사용 판별 |
| `task` | `spec_json` | 작업 명세 전체의 정규형. 바꿀 수 없다. `goal`, `acceptance_json` 칸 대신이다 |
| `task_token` | `token_sha256`(기본 키), `task_id`, `issued_at`, `revoked_at` | 작업 토큰의 해시. 작업마다 살아 있는 토큰은 하나다(W1-2d) |
| `approval` | `task_version`, `payload_json`, `view_json` 추가 | 요청할 때의 작업 버전, 페이로드와 화면 자료의 원본. 바꿀 수 없다(W1-2f) |
| `schema_migrations` | `version`, `applied_at`, `sha256` | 마이그레이션 기록 |

마이그레이션 규칙:

- 번호 순 SQL 파일(`packages/db/migrations/0001_init.sql` …). 적용 전 백업을 만든다(DS-19).
- 이미 적용된 파일의 해시가 바뀌거나 파일이 없으면 시작을 거부한다. 번호가 비거나 겹쳐도 거부한다.
- 파일마다 트랜잭션 하나로 적용한다. 파일 안의 트랜잭션 명령(`BEGIN`, `COMMIT`)은 거부한다.
- 되돌리기 SQL은 두지 않는다. 확장 → 이전 → 축소 순서로 바꾸고, 실패하면 백업으로 복원한다(§6.7.4 `safe-db-migration`과 같은 원칙).

## 7. 인터페이스 시그니처

```ts
// packages/core/src/usecases/tasks.ts
export function createTask(spec: TaskSpec, actor: Actor, key: string): Result<TaskId>;
export function transition(id: TaskId, req: TransitionRequest): Result<TaskView>;
export function cancelTask(id: TaskId, actor: Actor, key: string): Result<TaskView>; // merging이면 원격 확인 먼저

// packages/core/src/usecases/leases.ts
export function acquireLeases(db, task: TaskId, resources: string[], now?): Result<Lease[]>;   // 키 순서로, 모두 또는 없음
export function renewLeases(db, task: TaskId, leases: Lease[], now?): Result<Lease[]>;
export function releaseLeases(db, task: TaskId): Result<void>;

// packages/core/src/outbox/worker.ts, packages/core/src/usecases/recovery.ts (W1-2c)
export function drainOutbox(db, senders: Record<string, Sender>, now?): Promise<number>;
export function recover(db, now?, started?): Result<Recovery>;

// packages/core/src/usecases/gateway.ts
export function proposeApproval(db, task: TaskId, proposal: ApprovalProposal, now?): Result<{ id: ApprovalId }>;
export function syncApprovals(db, root: string, o?: { now?; gid? }): string[];   // 승인마다의 오류 문구

// packages/core/src/usecases/tokens.ts, packages/core/src/adapters/socket/agent-server.ts (W1-2d)
export function issueToken(db, task: TaskId, now?): Result<string>;   // 원문은 이때 한 번만
export function revokeToken(db, task: TaskId, now?): Result<void>;
export function tokenTask(db, token: string): TaskId | undefined;
export function startAgentSocket(o: { db; task: TaskId; path: string; handlers?; gid?; now?; idleMs? }): Promise<{ path: string; close(): Promise<void> }>;

// packages/core/src/adapters/socket/control-server.ts (W1-2e)
export function startControlSocket(o: { db; path: string; readonly?: boolean }): Promise<{ path: string; close(): Promise<void> }>;

// packages/core/src/adapters/socket/protocol.ts
export interface Request { id: string; method: string; params: object; idempotency_key?: string; task_token?: string }
export type Response = { id: string; ok: true; value: unknown } | { id: string; ok: false; code: FwErrorCode; retryable: boolean; message: string; next: string };
```

오류 코드는 §8.6을 따르고 다음을 더한다: `FW-E-TRANSITION`, `FW-E-RISK-LOWER`, `FW-E-TAINT`, `FW-E-FATIGUE`(피로 제한으로 거부), `FW-E-FROZEN`(`freeze` 중 거부, DS-14·DS-19), `FW-E-READONLY`(복구 실패로 읽기 전용).
W1-2d는 코드 두 개를 더했다: `FW-E-AUTH`(작업 토큰 불일치), `FW-E-UNSUPPORTED`(처리 함수가 아직 없는 메서드).
W1-2e는 `FW-E-NOTFOUND`(없는 ID)와 `FW-E-READONLY`를 실제 코드에 더했다.
W1-2f는 `FW-E-FATIGUE`를 실제 코드에 더했다.

명령(§8.6): `fw task create|ready|resume|cancel|stop`, `fw run`, `fw status`, `fw events`, `fw freeze`. 계획·결정·모듈 명령은 DS-11, DS-17이 정한다.

- **W1-2e:** `fw task create --file`, `fw task ready`, `fw status`, `fw events`와 `--json`을 만들었다. 리더 결정으로 `fw run`, `fw task resume|cancel|stop`은 W1-3이 만든다. `cancel`의 `merging` 원격 확인은 W1-11이다. `fw freeze`는 W1-10이다.
- CLI는 `$FW_DATA/run/control.sock`에만 요청한다. 쓰기 요청마다 새 멱등 키를 만든다. `FW-E-CONFLICT`를 다시 시도하지 않고 종료 코드로 알린다. 응답을 30초 안에 받지 못하거나 응답이 1MiB를 넘으면 기다리지 않고 끝난다. 30초는 `fw-core`의 가장 긴 DB 잠금 대기(5초, 4번)보다 길다. 실행은 `node apps/cli/src/main.ts`이고 `fw` 명령 등록은 `fw install`(W1-20)이다.
- CLI 종료 코드는 계획서 §10.12 규칙 1을 따른다.

| 종료 코드 | 원인 |
|---:|---|
| 0 | 성공 |
| 2 | `FW-E-INPUT`, `FW-E-UNSUPPORTED`, 잘못된 인자, 읽을 수 없는 파일, `FW_DATA` 없음 |
| 3 | `FW-E-RISK-LOWER`, `FW-E-TAINT`, `FW-E-AUTH`, `FW-E-READONLY` |
| 4 | `FW-E-CONFLICT`, `FW-E-TRANSITION` |
| 5 | `FW-E-NOTFOUND` |
| 6 | `fw-core`에 접속할 수 없음, 30초 안에 응답 없음, `FW-E-RATE` |
| 70 | 1MiB를 넘는 응답, JSON이 아닌 응답, 그 밖 |

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| `SQLITE_BUSY` | `busy_timeout` 뒤 재시도 3회, 그래도 실패면 `FW-E-CONFLICT` |
| 트리거 거부 | 롤백, 해당 오류 코드. 코드 버그로 보고 이벤트에 기록. `agent.sock`은 `core.trigger_refused` 이벤트(`method`, `code`)로 남긴다(W1-2d). `control.sock`도 같은 이벤트를 남긴다. `task_id`는 비운다(W1-2e) |
| `quick_check` 실패 | 읽기 전용 시작, 즉시 알림, DB 손상 런북(§16.3) |
| 소켓 메시지 1MiB 초과 | 연결 종료 |
| 작업 토큰 불일치 | `FW-E-AUTH`, 이벤트 `agent.auth_failed`(`reason`만). 그 작업의 마지막 토큰 발급 뒤 3회면 작업을 `blocked`(`resume_state=ready`)로 보내고, 토큰을 곧바로 폐기하고, 응답 뒤 소켓을 닫는다. 그 뒤에 온 요청은 처리하지 않고 연결을 끊는다. `blocked`로 갈 수 없는 상태면 상태는 그대로 둔다 |
| outbox 5회 실패 | `dead`, 알림 |

## 9. 보안 고려

1. `state.db`의 주인은 리더 사용자다. 같은 사용자의 프로그램은 DB를 바꿀 수 있다. 그래서 승인 효력과 병합 판단은 Executor가 서명과 자기 원장으로 한다(§9.5.2 규칙 1).
2. 트리거는 실수를 막는다. 공격을 막지 못한다(§8.3 규칙 8). 사후 탐지는 외부로 보낸 일일 해시다.
3. `agent.sock`에는 상태 전이, 승인 결정, 위험 등급 변경 메서드가 없다. 에이전트는 제안만 한다.
4. 작업 토큰은 그 작업의 권한만 준다. 작업이 끝나면 폐기한다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| O-01 | 110개 상태 쌍 전부 전이 시도 | 허용 31개만 성공, 나머지 `FW-E-TRANSITION` |
| O-02 | 각 전이 직전·직후에 프로세스 SIGKILL | 재시작 뒤 상태와 이벤트가 일치 |
| O-03 | 같은 outbox 행을 두 작업자가 처리 | PR 1개(받는 쪽 멱등 키). W1-2c는 시험 안의 가짜 받는 쪽으로 확인한다 |
| O-04 | 만료 뒤 새 임대 획득, 이전 펜싱 토큰으로 쓰기 | 거부. W1-2c는 이전 토큰의 갱신 거부와 가짜 받는 쪽으로 확인한다 |
| O-05 | (API 모드) 동시 예약 100건, 상한 10 | DS-16에서 시험. 구독 모드에서는 PL-01·02 |
| O-06 | 기준 브랜치 변경 | 이전 CI·리뷰 무효, `verifying`으로 (DS-11·13과 함께) |
| O-07 | `REPLACE` 문으로 이벤트, 승인, 예산, 오염 변경 시도 | 코드 검사 실패. 직접 실행해도 트리거 거부 |
| NFR-02 | 강제 종료 100회 | 완료된 전이 손실 0 |
| NFR-07 | 같은 멱등 키로 명령 2회, 같은 키·다른 내용 | 첫 결과 반환, `FW-E-CONFLICT` |
| 추가-1 | `fw-core` 두 번 실행 | 두 번째 종료 코드 4 |
| 추가-2 | 위험 등급 R2 → R1, 오염 1 → 0 | 트리거 거부 |
| 추가-3 | 하루 11번째 승인 제안 | `FW-E-FATIGUE`로 거부. 0시(Asia/Seoul)가 지나면 다시 요청할 수 있다 |
| 추가-4 | 다른 작업의 토큰으로 `agent.sock` 접속 | 거부 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `pnpm-workspace.yaml`, 루트 `package.json`, `tsconfig.json` | 모노레포와 타입 검사(W1-1) |
| `packages/db/migrations/*.sql`, `packages/db/src/{migrate,connect,lock}.ts` | 마이그레이션, 연결 규칙, 단일 쓰기 잠금 |
| `packages/core/src/domain/**` | 상태, 전이, 오류 코드 |
| `packages/core/src/usecases/{tasks,leases,gateway,recovery,events}.ts` | 유스케이스 |
| `packages/core/src/adapters/{sqlite,socket,discord,clock}/**` | 어댑터 |
| `packages/core/src/outbox/worker.ts` | outbox 작업자 |
| `apps/cli/src/**` | `fw` CLI |
| `apps/core/src/main.ts` | `fw-core` 진입점 |
| `tools/install/fw-core.service`, `com.flywheel.core.plist` | 서비스 정의. 리더 결정으로 W1-20이 만든다 |
| `tools/checks/sql/check.ts` | 코드 검사(DS-05 확장) |
| `packages/core/test/**`, `tools/verify/ddl/**`, `tools/verify/concurrency/**` | 본문 10절 |

**허용 디렉터리:** 루트 설정 파일, `packages/db/`, `packages/core/`, `apps/cli/`, `apps/core/`, `tools/install/`, `tools/checks/sql/`, `tools/verify/ddl/`, `tools/verify/concurrency/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 모노레포, CI(PR 01, W1-1), 스키마 생성 형식(PR 02, W1-2) | → 검증: 새 clone에서 설치·시험·타입 검사 통과 |
| 2. 마이그레이션, 연결 규칙, 단일 쓰기 잠금(PR 03, W1-2) | → 검증: 두 번째 프로세스의 잠금 거부, `foreign_keys` 확인 시험. 추가-1의 종료 코드는 `fw-core` 진입점을 만들 때 확인한다 |
| 3. 전이, 트리거, 이벤트 사슬(PR 04, W1-2b) | → 검증: O-01, O-02, O-07(이벤트, 오염), NFR-02, NFR-07, 추가-2 |
| 4. outbox, 복구(PR 05, W1-2c) | → 검증: O-03(`packages/core/test/outbox.test.ts`, `recovery.test.ts`) |
| 5. 임대(PR 06, W1-2c) | → 검증: O-04, 부록 E.4의 50개 동시 임대 1건 성공(`packages/core/test/leases.test.ts`) |
| 6. 소켓과 작업 토큰(W1-2d) | → 검증: 추가-4, 메시지 크기·속도 제한(`packages/core/test/agent-socket.test.ts`, `tokens.test.ts`) |
| 7. `fw-core` 진입점, `control.sock`, CLI(W1-2e) | → 검증: 추가-1, CLI로 작업 생성·조회(`apps/core/test/main.test.ts`, `apps/cli/test/cli.test.ts`, `packages/core/test/control-socket.test.ts`) |
| 8. Gateway(W1-2f) | → 검증: 추가-3, 승인 파일이 DS-04 형식과 맞음(`packages/core/test/gateway.test.ts`, `apps/core/test/main.test.ts`) |

## 13. 하지 말 것

1. `fw-core` 밖에서 `state.db`에 쓰지 않는다. 시험 도구도 소켓을 쓴다(DDL 검사기 제외).
2. `REPLACE` 계열 문을 쓰지 않는다.
3. 에이전트가 보낸 해시, 위험 등급, 오염 값을 믿지 않는다.
4. 이벤트를 고치거나 지우지 않는다.
5. 승인 상태(`approved`)를 실행 근거로 쓰지 않는다. 실행 근거는 Executor의 서명 검증이다.

## 14. 결과

- **얻는 것:** 상태와 이벤트가 한 곳에서 일관되게 바뀐다. 강제 종료와 재시도에도 부작용이 한 번만 일어난다.
- **대가:** 단일 PC, 단일 프로세스라 PC 장애 중에는 멈춘다. 모든 기능이 `fw-core`를 거쳐 결합이 생긴다.
- **다시 검토할 조건:** 쓰기 머신이 둘이 될 때, 복원 시간이 목표(2시간)를 넘을 때(D-01).

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | macOS에서 Unix 소켓의 상대 UID 확인(`LOCAL_PEERCRED`)을 Node에서 쓸 수 있는가? | 실측. 안 되면 파일 권한만 쓴다. **W1-2d 실측:** Node의 `net.Socket`에는 상대 UID를 읽는 API가 없다. Linux의 `SO_PEERCRED`도 같다. 리더 결정으로 파일 권한만 쓴다. **닫음(W1-2e):** 본문 5.8절 표를 파일 권한만으로 고쳤다 | W1-2e |
| OQ-02 | Node 내장 `node:sqlite`의 트리거·`STRICT`·FTS5 지원이 고정 Node 버전에서 충분한가? | 부록 E.4의 DDL 시험 재실행. **결과(W1-2):** 충분하다. Node 26.10.0의 SQLite 3.53.4에서 `STRICT`, 트리거, WAL, FTS5가 동작했고 상태 쌍 110개 중 31개만 허용됐다. `INSERT OR REPLACE`는 `UPDATE`·`DELETE` 거부 트리거를 우회했다. 같은 키의 행이 있으면 거부하는 `BEFORE INSERT` 트리거는 막았다. W1-2b가 이 트리거를 넣는다 | W1-2 |

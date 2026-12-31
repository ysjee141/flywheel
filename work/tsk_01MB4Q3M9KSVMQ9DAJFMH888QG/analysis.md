# 분석: W1-2e

## 소개

- **문제:** `fw-core`를 실행할 진입점이 없다. 리더가 `fw-core`에 요청할 길(`control.sock`)과 `fw` CLI도 없다(DS-10 본문 5.1절, 5.8절, 7절).
- **목표:** 계획서 F.3의 W1-2e다(6시간). 수용은 DS-10의 추가-1(`fw-core` 두 번 실행 → 두 번째 종료 코드 4)과 본문 12절 7단계("CLI로 작업 생성·조회")다. OQ-01을 닫는다.
- **가정:** 위험 등급은 R2다. 새 프로세스 진입점과 리더 소켓(쓰기 경계)을 만든다(§8.4).

## 기존 방식

- `packages/db`: `openDb`(PRAGMA 확인), `migrate`, `acquireLock`(잡혀 있으면 `null`). 종료 코드 4는 아직 아무도 내지 않는다.
- `packages/core`: `createTask`, `transition`, `recover`(읽기 전용 판정 포함), `drainOutbox`, 임대, 작업 토큰, `agent.sock` 서버(W1-2d).
- `agent-server.ts`에 소켓 공통 코드가 있다: 남은 소켓 정리(`removeStaleSocket`, `ECONNREFUSED`만 죽은 소켓), `umask(0o177)`로 0600 생성(`listenPrivate`), 연결의 길이 접두 처리. `protocol.ts`에 `Framer`, `frame`, `parseRequest`, `reply`가 있다.
- `apps/core`, `apps/cli`, `tools/install`이 없다. 작업 목록을 읽는 함수와 이벤트를 읽는 함수가 없다(`readTask`는 한 작업만).
- W1-2d 분석은 W1-2e 범위에 `fw task resume|cancel|stop`과 서비스 정의도 적었다.

## 알아낸 것

1. **CLI 명령 중 지금 처리할 수 있는 것은 일부다.** `fw task create`, `fw task ready`(`draft → ready`), `fw status`, `fw events <id>`는 기존 함수로 된다. `fw run`과 `fw task stop`은 실행·프로세스 종료 코드(W1-3)가 필요하다. `fw task resume`은 상태별 진입 조건이 필요하다(W1-3, W1-14). `fw task cancel`은 실행 중 작업의 프로세스 종료(W1-3)와 `merging`의 원격 확인(W1-11)이 필요하다. `fw freeze`는 W1-10이다.
2. **서비스 정의는 W1-20과 겹친다.** W1-20은 "`fw install`, 서비스 4개, 타이머"다. DS-10 본문 11절은 `tools/install/fw-core.service`와 `com.flywheel.core.plist`를 DS-10 범위에 둔다.
3. **CLI의 종료 코드 규칙은 `fw memory`의 것 하나만 있다.** §10.12 규칙 1이다. 0은 성공, 2는 입력 오류, 3은 정책 거부, 4는 충돌이다. 5는 미발견, 6은 일시 오류, 70은 내부 오류다. §8.3 규칙 10은 충돌을 종료 코드 4로 둔다. `fw` CLI의 규칙은 따로 없다.
4. **`control.sock`과 `agent.sock`은 소켓 처리가 같다.** 길이 접두, 1MiB, 요청 검사, 남은 소켓 정리, 0600 생성이 같다. 다른 점은 토큰 확인, 메서드 목록, 속도·제안 제한, 그룹 권한이다.
5. **읽기 전용 시작에 쓸 오류 코드가 없다.** DS-10 본문 7절은 `FW-E-READONLY`를 적었지만 `ERROR_CODES`에 없다. `recover`는 `readonly: true`만 돌려준다.
6. **트리거 거부 이벤트는 `control.sock`이 W1-2e 몫이다**(DS-10 본문 8절). `agent.sock`은 `core.trigger_refused`(`method`, `code`)를 남긴다.
7. **OQ-01은 W1-2d에서 실측이 끝났다.** Node에 상대 UID API가 없다. 리더 결정은 파일 권한만이다. 남은 일은 DS-10 본문 5.8절 표의 `SO_PEERCRED` 문장과 15절의 OQ-01 행을 결과로 고치는 것이다. 계획서 §5.4.6 표는 "`SO_PEERCRED`는 선택"이라 바꾸지 않아도 된다.
8. **`fw freeze` 중 outbox 멈춤은 정지 상태가 아직 없다.** DS-10 본문 5.5절은 "반복 실행과 `fw freeze` 중 멈춤은 `fw-core`(W1-2e)가 한다"고 적었다. `freeze`는 W1-10이다.

## 제안

| 부분 | 내용 |
|---|---|
| `apps/core/src/main.ts` | `$FW_DATA`(필수 환경 변수) 아래 `core.lock`을 잡는다. 못 잡으면 종료 코드 4. `state.db`를 열고 이행, `recover`. `run/`을 0700으로 만들고 `control.sock`을 연다. 읽기 전용이 아니면 outbox 작업자를 반복 실행한다(보내기 함수는 아직 없음). `SIGTERM`·`SIGINT`면 소켓을 닫고 잠금을 풀고 0으로 끝난다 |
| `packages/core/src/adapters/socket/control-server.ts` | 메서드 `task.create`, `task.ready`, `task.list`, `task.events`. 파일 권한만. 읽기 전용이면 쓰기 메서드는 `FW-E-READONLY`. 트리거 거부면 `core.trigger_refused` 이벤트 |
| 소켓 공통 코드 | `removeStaleSocket`, `listenPrivate`, 연결 처리를 `agent-server.ts`에서 공통 파일로 옮겨 두 서버가 쓴다. `agent.sock` 시험은 그대로 통과해야 한다 |
| `apps/cli/src/main.ts` | `fw task create --file <yaml>`, `fw task ready <id>`, `fw status`, `fw events <id>`. YAML은 `parseStrictYaml`로 읽고 검사는 서버가 한다. 쓰기 요청마다 멱등 키를 만든다. `--json` 출력 |
| 문서 | DS-10 5.8절(OQ-01 결과, W1-2e 구현), 15절 OQ-01 닫음, 7절 명령 범위. 한·영 |

수용 기준의 초안:

- 추가-1: 두 번째 `fw-core`는 종료 코드 4로 끝나고, 첫 번째는 계속 응답한다.
- `control.sock`은 0600이고 디렉터리는 0700이다.
- CLI로 작업을 만들고, 준비로 바꾸고, 목록과 이벤트를 본다.
- 입력 오류, 미발견, 충돌, `fw-core` 없음의 종료 코드가 맞다.
- 읽기 전용 시작에서 쓰기를 거부한다. 트리거 거부를 이벤트로 남긴다.
- `agent.sock` 시험이 그대로 통과한다.

## 결정이 필요한 것

1. **CLI 명령 범위.** 제안: `fw task create`, `fw task ready`, `fw status`, `fw events`만 만든다. `resume`, `cancel`, `stop`, `run`은 W1-3에, `freeze`는 W1-10에 넘긴다(알아낸 것 1). 대안은 `cancel`을 `draft`·`ready`·`blocked`에서만 되게 지금 만드는 것이다.
2. **서비스 정의.** 제안: W1-20에 넘기고 DS-10 본문 11절에 그렇게 적는다(알아낸 것 2). 대안은 지금 `fw-core.service`와 `plist` 파일만 만드는 것이다. 설치·시험은 W1-20이다.
3. **CLI 종료 코드.** 제안: §10.12 규칙 1을 쓴다. `FW-E-INPUT` 2, `FW-E-CONFLICT`·`FW-E-TRANSITION` 4, 없는 작업 5, `fw-core`에 접속 못 함 6, 그 밖 70. 새 오류 코드 `FW-E-NOTFOUND`를 더한다. 대안은 0과 1만 쓰는 것이다.
4. **읽기 전용 시작.** 제안: `FW-E-READONLY`를 더한다. 읽기 전용이면 `control.sock`은 열고 쓰기 메서드만 거부하며 outbox 작업자는 돌리지 않는다. 알림은 W1-21이다. 대안은 읽기 전용이면 시작을 거부하는 것이다. 그러면 리더가 `fw status`로 원인을 볼 수 없다.
5. **`freeze` 중 outbox 멈춤.** 제안: W1-10에 넘기고 DS-10 본문 5.5절을 고친다(알아낸 것 8).

## 모르는 것

- macOS에서 `run/` 0700과 소켓 0600. 이 PC에서 잴 수 없다.
- `fw-core`를 자식 프로세스로 두 번 띄우는 시험의 CI 시간. 첫 프로세스가 준비됐다는 신호(소켓 접속 성공)를 기다리고 고정 대기는 쓰지 않는다(FB-0016).

## 범위 밖

- `agent.sock`을 여는 시점(작업 실행 때). W1-3.
- Console의 `control.sock` 사용. W1-12.
- `fw install`, 서비스 등록. W1-20.

## 참고

- docs/design/DS-10-control-plane.md 5.1절, 5.5절, 5.8절, 7절, 8절, 10절, 11절, 12절, 15절
- plan-draft.md §5.4.6, §8.3 규칙 10, §8.6, §8.8, §10.12 규칙 1, F.3
- work/tsk_01MB1VE2V8B596DPMV4Z494E63/analysis.md(W1-2d의 나누기 표)

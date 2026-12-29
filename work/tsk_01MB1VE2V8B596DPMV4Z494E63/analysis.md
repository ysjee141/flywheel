# 분석: W1-2d

## 소개

- **문제:** `fw-core` 밖과 통신하는 길이 없다. 소켓, 작업 토큰, `fw` CLI, `fw-core` 진입점, HITL Gateway가 없다(DS-10 본문 5.1절, 5.8절, 5.9절).
- **목표:** 계획서 F.3의 W1-2d다. 수용 시험은 DS-10의 추가-3, 추가-4다. W1-4(Hook 진입점) 전에 끝나야 한다. 시간은 아직 "미정"이다(계획서 F.1 규칙 11).
- **가정:** 위험 등급은 R2다. DB 스키마와 인증 경계를 바꾼다(§8.4).

## 기존 방식

- `packages/core`에 `createTask`, `transition`, `once()`, outbox 작업자, 임대, `recover`가 있다(W1-2b, W1-2c). 오류 코드는 5개다(`FW-E-CONFLICT`, `FW-E-INPUT`, `FW-E-TRANSITION`, `FW-E-RISK-LOWER`, `FW-E-TAINT`).
- `packages/db`에 이행 파일 0001, 0002와 단일 쓰기 잠금(`acquireLock`)이 있다. `approval`, `credential`, 작업 토큰 표는 없다. 초안 DDL은 `draft/schemas/memory.sql`에 있다(`approval`, `credential`).
- `packages/approval-verify`에 페이로드 형식 검사(`checkPayload`)와 `payloadHash`가 있다(W0-5). DS-05가 적은 `approval-payload.schema.json`은 `packages/schemas`에 없다.
- `apps/cli`, `apps/core`, `tools/install`은 없다.
- W1-2c가 넘긴 것: O-03 시험 보강(리뷰 4회차 medium). 첫 전송과 재전송을 같은 가짜 받는 쪽 상태로 돌려야 중복 제거를 끝까지 증명한다.
- DS-10 본문 8절: 트리거 거부를 이벤트에 기록하는 일은 소켓 계층이 생기는 W1-2d부터 한다.

## 알아낸 것

로컬의 Node 26.10.0과 임시 폴더에서 실행했다. 저장소의 코드는 바꾸지 않았다.

1. **Node에는 Unix 소켓 상대의 UID를 읽는 API가 없다.** `net.Socket`에는 `_getpeername`만 있다. 그래서 `SO_PEERCRED`(Linux)와 `LOCAL_PEERCRED`(macOS, OQ-01)를 둘 다 쓸 수 없다. 네이티브 확장을 쓰지 않으면 파일 권한만 쓸 수 있다. 계획서 §5.4.6은 `SO_PEERCRED`를 선택으로 둔다.
2. **소켓 파일 권한은 만드는 순간부터 막을 수 있다.** `umask(0o177)`로 `listen`하면 파일이 0600으로 생긴다. 디렉터리는 0700이다. 리더는 `fw-sock` 그룹 구성원이라 `chown`으로 그룹을 `fw-sock`(985)으로 바꾸고 0660으로 바꿀 수 있었다.
3. **1MiB 초과 길이 접두를 받으면 본문을 받기 전에 끊을 수 있다.** 길이 접두 4바이트(1048577)만 보고 연결을 끊었다. 클라이언트가 끊김을 받았다.
4. **`fw-agent`로 접속하는 시험은 이 PC에서 자동으로 할 수 없다.** `sudo -n -u fw-agent`가 암호를 요구한다. 다른 OS 사용자의 접속 거부는 리더 실측이거나 W1-3의 격리 시험에서 본다.
5. **두 문서의 메시지 형식이 다르다.** DS-10 본문 7절은 `{id, method, params, task_token}`이다. DS-03 본문 6절의 `hook.event` 예시는 `{method, task_token, event, …}`로 `params`가 없다. 하나로 정해야 한다.
6. **`agent.sock` 메서드 6개 중 지금 처리할 수 있는 것이 없다.** `hook.event`의 처리는 W1-4(DS-03), `memory.*`는 W1-5(DS-15), `checkpoint.put`과 `artifact.put`은 DS-11·DS-12, `approval.propose`는 Gateway다.
7. **W1-2d 행 하나에 일이 많다.** DS-10 본문 11절과 12절의 6단계, 7단계, 그리고 `fw-core` 진입점(추가-1), 서비스 정의, CLI 명령 7개가 있다. W1-2(17시간)를 셋으로 나눴을 때와 비슷한 크기다.

## 제안

W1-2d를 셋으로 나눈다. 순서는 W1-4가 기다리는 `agent.sock`부터다.

| 작업 | 범위 | 수용 | 시간 |
|---|---|---|---:|
| W1-2d (이 작업) | O-03 시험 보강. 소켓 공통 형식(길이 접두, 1MiB, 요청·응답). 작업별 `agent.sock` 서버, 작업 토큰 발급·확인·폐기, 제한(속도, 연결 8, 유휴 30초, 제안 20). 인증 실패 이벤트와 3회 `blocked`. 트리거 거부의 이벤트 기록 | 추가-4, 메시지 크기·속도 제한 | 6 |
| W1-2e | `fw-core` 진입점(잠금, 시작 복구, 읽기 전용, outbox 작업자 루프). `control.sock`. `fw task create\|ready\|resume\|cancel\|stop`, `fw status`, `fw events`. 서비스 정의(systemd, LaunchAgent) | 추가-1, 새 clone에서 CLI로 작업 생성·조회 | 6 |
| W1-2f | HITL Gateway: `approval`·`credential` 표, `approval-payload.schema.json`, `approval.propose`, 피로 제한, `payload.json`, `notify.discord` outbox, 승인 파일 감시, 만료 | 추가-3, 승인 파일이 DS-04 형식과 맞음 | 6 |

- 합계 18시간이다. 계획서 F.3의 W1-2d 행을 셋으로 나누고, F.1 규칙 11에 합계를 고친다. Phase 1은 229시간에서 247시간, 전체는 539시간에서 557시간이 된다.
- 이 작업의 새 파일: `packages/db/migrations/0003_task_token.sql`, `packages/core/src/adapters/socket/{protocol,agent-server}.ts`, `packages/core/src/usecases/tokens.ts`, 시험.

## 결정이 필요한 것

1. **셋으로 나누기.** 제안: 위 표대로 W1-2d, W1-2e, W1-2f로 나누고 각 6시간으로 적는다. 대안은 한 작업으로 하는 것이다. 그러면 R2 리뷰 한 번에 인증 경계, 진입점, 승인 경계가 모두 들어간다.
2. **작업 토큰을 저장하는 곳.** 제안: 새 표 `task_token(task_id 기본 키, token_sha256, issued_at, revoked_at)`. 트리거로 삭제, 같은 키 삽입, 해시 변경을 거부하고 `revoked_at`은 NULL에서 한 번만 채운다. 토큰 원문은 발급 때 한 번만 돌려주고 저장하지 않는다. 대안은 `task` 표에 칸을 더하는 것이다. `task`의 트리거가 이미 많아 따로 둔다.
3. **아직 주인이 없는 메서드.** 제안: 메서드 표를 두고 처리 함수가 없는 메서드는 새 오류 코드 `FW-E-UNSUPPORTED`(다음 행동: "이 메서드는 아직 없다")로 거부한다. 인증과 제한은 처리 함수보다 먼저 한다. 시험에서는 시험 전용 처리 함수를 등록한다. 각 메서드는 주인 작업이 채운다(알아낸 것 6).
4. **메시지 형식.** 제안: DS-10 본문 7절의 `{id, method, params, task_token}`으로 정하고 DS-03의 `hook.event` 예시를 `params` 안으로 고친다(한·영). 응답은 DS-10의 `{id, ok, value}` 또는 `{id, ok: false, code, retryable, message, next}`다.
5. **`control.sock`의 상대 확인(OQ-01).** 제안: 파일 권한만 쓴다(알아낸 것 1). DS-10 본문 5.8절의 `SO_PEERCRED` 문장과 OQ-01을 W1-2e에서 결과로 고친다. 네이티브 확장은 쓰지 않는다.

## 모르는 것

- 다른 OS 사용자(`fw-agent`)의 실제 접속 거부(알아낸 것 4). 같은 사용자 안에서 경로, 토큰, 권한 비트를 시험한다.
- macOS에서 소켓 파일 권한과 그룹 변경. 이 PC에서 잴 수 없다.
- 속도 제한 시험이 CI에서 시간에 민감한지. 시계를 주입해서 실제 시간에 기대지 않게 한다(FB-0016, FB-0018).

## 범위 밖

- `fw-core` 진입점, `control.sock`, CLI, 서비스 정의. W1-2e.
- Gateway와 승인 표. W1-2f.
- `agent.sock` 각 메서드의 처리. W1-4, W1-5, DS-11, DS-12, W1-2f.
- `proxy.sock`. Phase 1에서는 만들지 않는다(DS-10 본문 1절).

## 참고

- docs/design/DS-10-control-plane.md 5.8절, 5.9절, 7절, 8절, 10절, 12절, 15절
- docs/design/DS-03-hook-entry-and-policy.md 5.x절의 H-01, 6절
- docs/design/DS-04-approval-prototype.md 4.1절, 5.1절
- plan-draft.md §5.4.6, §8.6, §9.5, 부록 D.3, F.1 규칙 11, F.3

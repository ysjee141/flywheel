# 분석: W1-2f

## 소개

- **문제:** 승인을 요청할 길이 없다. `approval` 표, 승인 파일을 쓰는 코드, 피로 제한이 없다(DS-10 본문 5.9절).
- **목표:** 계획서 F.3의 W1-2f다(6시간). 수용은 DS-10의 추가-3(하루 11번째 제안은 `FW-E-FATIGUE`)과 본문 12절 8단계("승인 파일이 DS-04 형식과 맞음")다.
- **가정:** 위험 등급은 R2다. 승인 경계와 DB 이행을 만든다(§8.4).

## 기존 방식

- `packages/approval-verify`: `checkPayload`(부록 D.3의 형식), `payloadHash`(정규화와 해시), `parseStrict`. 종류마다 다른 필수 필드는 검사하지 않는다. Gateway의 몫이라고 적혀 있다.
- `apps/approval-web`: `payload.json`을 `{ payload, payload_hash, view }`로 읽고 `assertion.json`을 쓴다. 거부(`denial.json`)와 `viewed_at`은 없다. W1-8에서 더한다(DS-04 본문 7절).
- `packages/core`: `once`(멱등), `transition`, `recover`, outbox 작업자. `agent.sock`의 `approval.propose`는 처리 함수가 없어 `FW-E-UNSUPPORTED`다.
- `apps/core`: 1초마다 outbox를 비운다. `run/`은 `$FW_DATA/run`이고 0700이다.

## 알아낸 것

1. **Executor가 아직 없다.** 본문 5.9절 규칙 7의 `approval.consume` 전송과 소비 결과에 따른 전이는 받는 쪽이 없다. Executor는 W1-8이다. 지금 할 수 있는 것은 파일을 읽어 표시 상태를 맞추는 일까지다.
2. **에이전트 제안의 산출물 해시를 계산할 원본이 없다.** 산출물 저장(`artifact.put`)은 DS-12의 작업이다. 작업의 `head_sha`를 채우는 코드도 없다. 에이전트가 제안하는 곳은 Hook의 `deploy.production`과 `db.migrate`뿐이다(DS-03 H-03). Phase 1 Executor는 두 종류를 처리하지 않는다(DS-14 본문 5.8절).
3. **피로 제한의 규칙이 셋으로 읽힌다.**
   - "다음 날로": 거부하고 다시 제안하게 하거나, 대기열에 둔다. 작업에는 우선순위 필드가 없다.
   - "L2 묶음은 1건": 페이로드 하나에 묶은 것이 1건이거나, 같은 날의 같은 종류를 모두 1건으로 센다. 뒤의 해석이면 L2 요청의 수에 상한이 없다.
   - "하루": 부록 D는 일정을 Asia/Seoul로 정한다. 그래서 0시(Asia/Seoul)부터로 읽는다.
4. **알림을 넣는 곳이 두 문서에서 다르다.** DS-10은 Gateway가 outbox에 `notify.discord`를 넣는다고 적었다. DS-24는 알림 규칙이 넣고, 조용한 시간과 만료를 보고 시각을 정한다. 지금 넣으면 보내기 함수가 없어 5번 뒤 `dead`가 된다.
5. **`approval` 표에 페이로드가 없다.** 부록 D.2에는 `payload_hash`만 있다. 행을 커밋한 뒤 파일을 쓰기 전에 죽으면 파일을 다시 만들 수 없다. DS-04의 재부팅 뒤 재생성도 할 수 없다.
6. **승인 페이지는 지금의 `run/`에 들어갈 수 없다.** `$FW_DATA/run`은 리더만 여는 0700이고, 승인 페이지는 `fw-approve`로 돈다. DS-01은 `$FW_RUN`을 `/run/fw`로 정한다. DS-04는 파일의 권한만 정하고 폴더의 권한을 정하지 않는다.
7. **승인 폴더에 sticky 비트가 필요하다.** `fw-approve`가 서명 파일을 만들려면 `approvals/<id>/`에 그룹 쓰기 권한이 있어야 한다. 그러면 `payload.json`도 지우고 바꿀 수 있다. sticky 비트가 이것을 막는다(DS-01의 `usage/`와 같은 방식).
8. **반복 제안이 상한을 쓴다.** 에이전트가 막힌 명령을 다시 실행하면 Hook이 또 제안한다. 처리 함수는 요청의 멱등 키를 받지 않는다. 내용이 같은 대기 승인이 있으면 그 ID를 돌려줘야 한다.
9. **"위험 등급 검사"의 규칙이 없다.** 종류별 L2·L3 구분(§9.5.3)만 있다. 그래서 L3의 묶음 거부로 읽고, 작업의 위험 등급은 화면 자료에 넣는다.
10. **작업 전이는 작업이 `awaiting_approval`일 때만 한다.** Hook의 제안은 `running` 작업에서 온다. 그 승인이 만료되어도 작업을 `blocked`로 보내지 않는다.

## 제안

| 부분 | 내용 |
|---|---|
| `0004_approval.sql` | 부록 D.2의 `approval`에 `payload_json`과 `view_json`을 더한다. 트리거: 상태 전이, 묶인 값 고정, 서명·결정 시각 필수, 같은 키 삽입 거부, 삭제 거부 |
| `usecases/gateway.ts` | `proposeApproval`: 종류 표(만료, L2·L3, 필수 필드), 같은 내용의 대기 승인 확인, 피로 제한, nonce 생성, 해시, 행과 `approval.requested` 이벤트, 파일 쓰기 |
| 같은 파일 | `syncApprovals`: 없는 `payload.json`을 다시 쓴다. 서명·거부 파일을 읽어 표시 상태를 맞춘다. 거부면 `awaiting_approval → cancelled`, 만료면 `expired`와 `blocked` |
| `apps/core` | 시작할 때와 그 뒤 1초마다 `syncApprovals`를 부른다. 읽기 전용이면 부르지 않는다 |
| 오류 코드 | `FW-E-FATIGUE`를 더한다. 메시지에 다시 요청할 수 있는 시각을 적는다 |
| 문서 | DS-10 5.7절·5.9절·6절, DS-04 4.1절, 계획서 부록 D.2. 한·영 |

수용 기준의 초안:

- 추가-3: 하루 11번째 제안은 `FW-E-FATIGUE`이고 행과 파일이 생기지 않는다. 0시(Asia/Seoul)가 지나면 된다. 한 작업의 3번째도 같다.
- 승인 페이지 서버가 Gateway의 `payload.json`을 고치지 않고 읽는다. 해시가 같다.
- 종류마다 필수 필드가 없거나, L3에 묶음이 있거나, 묶음이 상한을 넘으면 `FW-E-INPUT`이다.
- 행 커밋 뒤 파일 쓰기 전에 강제 종료해도 다음 시작에 같은 파일이 생긴다.
- 표의 전이, 묶인 값, 삭제, `REPLACE`를 트리거가 거부한다.
- 서명, 거부, 만료가 상태와 작업 전이에 맞게 반영된다. 형식이 깨졌거나, 해시가 다르거나, 상징 링크인 파일은 상태를 바꾸지 않고 이벤트를 남긴다.

## 결정이 필요한 것

1. **W1-8과의 경계.** 제안: 표시 상태를 맞추는 데까지 만든다. `approval.consume` 전송, 소비 뒤 전이, `credential` 표는 W1-8에 넘긴다(알아낸 것 1). `approved`는 표시일 뿐이고 작업을 움직이지 않는다. 대안은 없는 Executor의 가짜를 두고 지금 만드는 것이다.
2. **에이전트의 `approval.propose`.** 제안: Gateway는 코어 안의 호출자가 산출물의 바이트를 넘기는 함수로 만든다. 에이전트 메서드는 `FW-E-UNSUPPORTED`로 두고 DS-12의 산출물 저장 뒤에 잇는다(알아낸 것 2). 대안은 두 종류만 받아 빈 산출물로 처리하는 것이다. 그러면 승인이 내용에 묶이지 않는다.
3. **피로 제한.** 제안: 넘으면 거부하고 대기열을 두지 않는다. 묶은 페이로드 하나를 1건으로 센다. 결과와 관계없이 그날 만든 행을 모두 센다. 대안은 우선순위 필드와 대기열을 만드는 것이다.
4. **알림.** 제안: Gateway는 `approval.requested` 이벤트만 남긴다. outbox 행은 W1-21의 알림 규칙이 만든다(알아낸 것 4). 대안은 지금 행을 넣고 작업자가 그 종류를 건너뛰게 하는 것이다. 그러면 W1-21이 켜질 때 지난 알림이 한꺼번에 나간다.
5. **페이로드 보관.** 제안: `payload_json`과 `view_json`을 표에 둔다. 대기 승인의 파일이 없으면 같은 nonce로 다시 쓴다(알아낸 것 5). DS-04는 새 nonce를 적었다. 소비된 nonce는 Executor 원장이 거부하므로 같은 nonce도 안전하다. 대안은 옛 행을 `revoked`로 바꾸고 새 행을 만드는 것이다. 그러면 재부팅이 하루 상한을 쓴다.
6. **승인 폴더.** 제안: 지금은 `$FW_DATA/run/approvals`를 쓴다. `approvals/<id>/`는 `fw-approval` 그룹이 있으면 3770, 없으면 0700이다. `run/`을 `/run/fw`로 옮겨 승인 페이지와 잇는 일은 W1-8에 넘긴다(알아낸 것 6, 7). 대안은 지금 `FW_RUN` 환경 변수를 더하는 것이다.
7. **파일 감시.** 제안: 이미 있는 1초 반복에서 대기 승인만 확인한다. inotify와 30초 폴링은 만들지 않는다. 대기 승인은 하루 10건이라 비용이 작다. 대안은 문서대로 둘 다 만드는 것이다.

## 모르는 것

- 다른 사용자(`fw-approve`)로 3770 폴더에 쓰고 지우는 시험. `sudo`에 암호가 필요해 자동으로 잴 수 없다. W1-8에서 리더가 잰다.
- 검증 상자와 CI에는 `fw-approval` 그룹이 없을 수 있다. 그룹이 없는 갈래를 기본 시험으로 두고, 그룹 갈래는 있을 때만 돌린다(FB-0047).

## 범위 밖

- 승인 페이지의 거부와 `viewed_at`, Executor. W1-8.
- `fw plan request-approval`과 `fw plan request-resume`. W1-14.
- 반려 사유를 피드백 대장에 넣기. W1-13. 지금은 이벤트에 승인 ID만 남긴다(§10.11 규칙 5). 사유는 `denial.json`에 있다.

## 참고

- docs/design/DS-10-control-plane.md 5.5절, 5.7절, 5.9절, 7절, 12절
- docs/design/DS-04-approval-prototype.md 4.1절, 5.1절, 7절
- docs/design/DS-14-executor-merge-gate-ledger.md 5.8절, docs/design/DS-24-alerts-and-metrics.md 4절, 5.1절
- plan-draft.md §9.5, 부록 D.2, 부록 D.3, F.3

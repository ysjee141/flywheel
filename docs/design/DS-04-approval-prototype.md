# DS-04 승인 시제품 (WebAuthn)

| 항목 | 값 |
|---|---|
| 상태 | 확정 (2026-12-01, 리더) |
| 입력 | 계획서 §9.3, §9.5, §17.6, 부록 D.2(`approval`, `credential`), D.3, E.5(AP) |
| 관련 결정 | D-05, D-10, D-14, D-20 |
| 작업 | W0-5(패스키 승인 시제품), W1-8·PR 16(승인 검증기와 승인 페이지) |
| 시험 | AP-01~06, AP-09, AP-10. AP-07·AP-08은 DS-14 |
| 선행 문서 | 없음. 실행 사용자와 경로는 DS-01을 따른다 |
| 후속 문서 | DS-14(Executor 소비 원장), DS-18(Console의 승인 연결) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

승인 페이지는 `fw-approve` 사용자로 실행하는 작은 Node HTTP 서버다. 주소는 `http://localhost:7710`이다. 리더는 승인 건마다 패스키로 서명한다. 서명 대상은 승인 내용의 해시와 1회용 nonce다.

검증은 공용 라이브러리 `packages/approval-verify` 하나로 한다. 승인 페이지는 미리 검증하고, Executor는 실행 직전에 같은 라이브러리로 다시 검증한다. Executor의 검증만 효력이 있다.

Phase 0 시제품은 검증 라이브러리, 최소 승인 페이지, 변조 시험까지만 만든다. 등록 화면, 묶음 승인, 표시 경고는 Phase 1에서 완성한다.

## 2. 맥락

- 승인은 HITL의 마지막 경계다. 메신저 계정 탈취, 승인 뒤 내용 변경, 같은 PC의 다른 프로그램이 승인을 흉내 내는 경우를 막아야 한다(§9.5).
- Console은 승인할 수 없다(§17.1 규칙 2). 쿠키는 포트로 나뉘지 않으므로 승인 페이지는 쿠키 세션을 쓰지 않는다(§9.5.5 규칙 2).
- 에이전트는 신뢰하지 않는다. 에이전트는 승인을 제안만 한다(`approval.propose`). 승인 결정 메서드는 `agent.sock`에 없다(§5.4.6 규칙 3).
- WebAuthn은 보안 컨텍스트에서만 동작한다. `http://localhost`는 보안 컨텍스트로 인정된다. IP 주소는 RP ID가 될 수 없다.

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| 승인 페이로드 정규화와 해시(RFC 8785 제한판) | 승인 요청 생성, 허용 목록과 위험 등급 검사(HITL Gateway, DS-10) |
| 도전값 형식과 WebAuthn 검증 순서 | 소비 원장, 실행, `outcome` 기록(DS-14) |
| 승인 페이지의 화면, HTTP 엔드포인트, 보안 헤더 | 승인 대기 목록과 알림(DS-18, §16.1) |
| 패스키 등록과 폐기 절차 | 피로 제한의 집계(하루 10건, DS-10) |
| 묶음 승인(L2)의 페이로드 형식 | 휴대폰 승인과 VPN(Phase 2 이후) |
| 시제품 범위와 시험 | |

## 4. 구조

```mermaid
sequenceDiagram
  actor M as 리더 (브라우저)
  participant C as fw-core (리더)
  participant A as 승인 페이지 (fw-approve)
  participant E as Executor (fw-publish)
  C->>C: 페이로드 정규화, payload_hash, nonce
  C->>A: approvals/<id>/payload.json 기록
  C-->>M: Discord: 승인 ID와 링크
  M->>A: GET /a/<id>
  A->>A: payload_hash 재계산, 화면 구성
  M->>A: 패스키 서명 (UV)
  A->>A: approval-verify로 미리 검증
  A->>C: approvals/<id>/assertion.json 기록
  C->>C: state.db 상태 approved (표시용)
  C->>E: 실행 요청 (executor.sock)
  E->>E: approval-verify로 재검증, nonce 소비
```

### 4.1 프로세스와 파일

| 대상 | 소유자:그룹 | 모드 | 설명 |
|---|---|---|---|
| 승인 페이지 프로세스 | `fw-approve` | - | systemd 시스템 서비스 `fw-approve.service`, macOS LaunchDaemon. `127.0.0.1:7710`에만 묶는다 |
| `$FW_RUN/approvals/` | 리더:`fw-approval` | 2750 | `fw-core`가 만든다 |
| `$FW_RUN/approvals/<id>/` | 리더:`fw-approval` | 3770 | 승인 페이지가 파일을 더한다. sticky 비트가 `payload.json`을 지우거나 바꾸는 일을 막는다(W1-2f) |
| `$FW_RUN/approvals/<id>/payload.json` | 리더:`fw-approval` | 0640 | `fw-core`가 쓴다. 정규화 전 원본 페이로드와 화면 자료 |
| `$FW_RUN/approvals/<id>/assertion.json` | `fw-approve`:`fw-approval` | 0640 | 승인 페이지가 쓴다. 서명, 검증 결과, `viewed_at`, `decided_at`(KPI-07 근사, D-28) |
| `$FW_RUN/approvals/<id>/denial.json` | `fw-approve`:`fw-approval` | 0640 | 거부 사유. 필드: `schema`(1), `approval_id`, `payload_hash`, `reason`(1~500자), `decided_at`. W1-8이 `viewed_at`을 더한다 |
| `/var/lib/fw-approve/credentials.json` | `fw-approve` | 0600 | 미리 검증용 공개 키 사본 |
| `/var/lib/fw-publish/credentials.json` | `fw-publish` | 0600 | 효력 있는 공개 키 목록. Executor만 읽는다 |
| `$FW_RUN/approve/register/<id>.json` | `fw-approve`:`fw-approval` | 0640 | 등록 후보 |

- 새 그룹 `fw-approval`을 둔다. 구성원은 리더, `fw-approve`, `fw-publish`다. `fw-agent`는 넣지 않는다. DS-01 본문 4.2절의 그룹 표에 더한다.
- 승인 페이지는 `state.db`를 읽지도 쓰지도 않는다. 파일만 주고받는다. 그래서 `state.db`를 조작해도 승인 페이지 화면과 서명 대상이 바뀌지 않는다.

### 4.2 출처와 RP ID

| 화면 | 주소 | WebAuthn |
|---|---|---|
| 승인 페이지 | `http://localhost:7710` | RP ID `localhost`. 사용 가능 |
| Console | `http://127.0.0.1:7700` | IP 출처라 RP ID `localhost`로 서명을 요청할 수 없다 |

- Console을 IP 주소로 여는 것은 의도한 설계다. Console 화면이 탈취되어도 `localhost` 패스키로 서명을 받아낼 수 없다.
- 그래도 같은 PC의 다른 `localhost` 포트(예: 개발 서버)는 RP ID `localhost`로 서명을 요청할 수 있다. 그래서 검증기는 `clientDataJSON.origin`이 정확히 `http://localhost:7710`인지 확인한다(AP-03, AP-10).
- WSL2에서는 Windows 브라우저가 `localhost` 전달로 WSL 안의 승인 페이지에 닿는다. 출처는 그대로 `http://localhost:7710`이다.

## 5. 결정과 대안

### 5.1 페이로드 정규화와 해시

1. 정규화는 RFC 8785(JCS)를 따르되 값의 종류를 제한한다. 허용: 문자열, 안전 정수(−(2^53−1) ~ 2^53−1), 불리언, null, 배열, 객체. 거부: 소수, 범위 밖 정수, 짝 없는 서로게이트, 중복 키(§9.5.1 규칙 3).
2. `payload_hash = SHA-256(UTF-8(정규화 문자열))`. 64자 소문자 16진수로 저장한다.
3. 페이로드 필드는 부록 D.3을 따른다. `schema: 1`과 정의되지 않은 필드 거부(부록 D 머리말)를 적용한다.
4. 묶음 승인(L2)은 페이로드 하나에 항목을 담는다.

```json
{
  "schema": 1,
  "approval_id": "apr_01JF...",
  "action": "memory.promote",
  "task_id": "tsk_01JF...",
  "target": "wiki/project-x",
  "params": { "batch": [ { "memory_id": "mem_01J..." }, { "memory_id": "mem_01J..." } ] },
  "artifact_sha256": "…",
  "nonce": "Jb3k…(22자 이상)",
  "expires_at": 1795000000000
}
```

- 묶음은 L2 종류만 허용한다(§9.5.3). L3 종류에 `params.batch`가 있으면 Gateway가 거부한다.
- 묶음 항목은 항목마다 `target`과 `artifact_sha256`을 가진다(부록 D.3 `params.batch[]`). PRD 묶음을 승인하면 산출물 병합 게이트가 항목별 해시를 대조한다(DS-14 본문 5.3절).
- `assertion.json`과 `denial.json`에는 `viewed_at`(페이지를 처음 연 시각)과 `decided_at`을 함께 적는다. KPI-07 근사에 쓴다(DS-24 본문 5.6절, D-28). 서명 검증에는 쓰지 않는다.
- `$FW_RUN`은 재부팅 때 비는 tmpfs다. 서명했지만 소비되지 않은 승인은 재부팅 뒤 사라진다. 대기 승인이 만료 전이면 Gateway가 같은 nonce로 `payload.json`을 다시 쓰고, 리더가 다시 서명한다(W1-2f). 소비된 nonce는 Executor 원장이 거부한다. 이미 `approved`인 승인의 서명 파일이 사라진 경우는 W1-8이 정한다.
- 정규화 코드는 직접 작성한다. 외부 패키지는 우리 제한(중복 키 거부, 소수 거부)을 보장하지 않는다. 시험 벡터는 RFC 8785 부록의 예제와 제한 위반 예제를 쓴다.

### 5.2 도전값

```text
challenge = SHA-256( "fw-approval-v1" || 0x00 || payload_hash_bytes(32) || UTF-8(nonce) )
```

- `payload_hash_bytes`는 16진수 문자열이 아니라 32바이트 원값이다. `nonce`는 base64url 문자열(22자 이상, 128비트 이상)의 UTF-8 바이트다.
- 승인 페이지는 도전값을 서버 상태로 기억하지 않는다. 언제나 페이로드에서 다시 계산한다. 그래서 재시작해도 결과가 같다.
- 도전값이 내용과 nonce에 묶이므로, 같은 내용이라도 nonce가 다르면 다른 서명이 필요하다.

### 5.3 등록

계획서는 공개 키를 Executor 소유 파일에서 읽으라고 정했다(§9.5.1 규칙 7). 승인 페이지가 그 파일을 쓸 수 있으면, 승인 페이지를 장악한 공격자가 키를 추가할 수 있다. 그래서 등록은 두 단계다.

1. 리더가 터미널에서 `fw approval register --label "<기기 이름>"`을 실행한다. `fw-core`가 10분 유효한 1회용 등록 토큰을 만들고 `http://localhost:7710/register/<토큰>`을 출력한다.
2. 리더가 브라우저에서 패스키를 만든다. 승인 페이지는 결과를 검증하고 등록 후보 파일을 쓴다. 이때 키는 아직 효력이 없다.
3. 리더가 `sudo -u fw-publish /usr/local/lib/fw/fw-executor credential accept <후보 ID>`를 실행한다. sudo가 리더의 OS 비밀번호를 묻는다(NOPASSWD 아님). 명령은 공개 키 지문(SHA-256의 앞 16자)과 기기 이름을 보여 주고 확인을 받는다.
4. Executor가 키를 자기 `credentials.json`에 추가한다. 승인 페이지의 사본도 같은 명령이 갱신한다.

`navigator.credentials.create()` 매개변수:

| 항목 | 값 | 이유 |
|---|---|---|
| `rp` | `{ id: "localhost", name: "Flywheel" }` | |
| `user.id` | 임의 16바이트 | 개인정보를 넣지 않는다 |
| `pubKeyCredParams` | `[{ type: "public-key", alg: -7 }]` | ES256(P-256)만 쓴다. 검증 코드를 하나로 유지한다 |
| `authenticatorSelection` | `{ authenticatorAttachment: "cross-platform", residentKey: "preferred", userVerification: "required" }` | UV 필수(§9.5.1 규칙 6). PC 밖의 기기를 쓰도록 브라우저에 알린다(본문 5.8절) |
| `attestation` | `"none"` | 기기 증명은 1인 환경에서 이득이 작다 |
| `timeout` | 120000 | |

- 공개 키는 브라우저의 `response.getPublicKey()`(SPKI DER)와 `getAuthenticatorData()`로 받는다. 그래서 서버에 CBOR 해석기가 필요 없다. 서버는 `clientDataJSON`(type `webauthn.create`, origin, challenge), authenticatorData의 rpIdHash, UP·UV 플래그, 알고리즘이 ES256인지 확인한다.
- **확인 필요(W0-5):** 리더가 쓸 브라우저가 `getPublicKey()`를 지원하는지. 지원하지 않으면 attestationObject의 COSE 키를 해석하는 최소 CBOR 코드를 추가한다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| `@simplewebauthn/server` 같은 라이브러리 | 의존성이 커지고, 공급망 위험이 승인 경계로 들어온다. 우리가 쓰는 범위(ES256, attestation none)는 작다 |
| 승인 페이지가 Executor 키 파일을 직접 쓰기 | 승인 페이지 장악이 곧 키 추가가 된다 |
| 등록에 OS 비밀번호 없이 진행 | 리더 사용자로 도는 악성 프로그램이 등록을 끝낼 수 있다 |

### 5.4 승인 검증 순서

`verifyAssertion`은 계획서 §9.5.1의 순서를 그대로 따른다. 첫 실패에서 멈춘다.

만료 확인은 처음 소비할 때만 한다. 이미 소비된 `plan.approve`와 `design.approve`는 병합 때 `verifyAssertion`으로 다시 검증하지 않는다. Executor가 자기 소비 원장으로 확인한다(DS-14 본문 5.3절, §8.10 규칙 13). 그래서 1~2주짜리 계획도 72시간 만료에 걸리지 않는다.

| 순서 | 확인 | 실패 코드 |
|---|---|---|
| 1 | 자격증명 ID가 목록에 있고 폐기되지 않았다 | `APV_CREDENTIAL` |
| 2 | `now < expires_at` | `APV_EXPIRED` |
| 3 | 페이로드를 다시 정규화한 해시가 기대값과 같다 | `APV_PAYLOAD` |
| 4 | `clientData.type == "webauthn.get"` | `APV_TYPE` |
| 5 | `clientData.origin == "http://localhost:7710"`, `crossOrigin`이 없거나 false | `APV_ORIGIN` |
| 6 | `clientData.challenge`(base64url)가 본문 5.2절의 값과 같다(상수 시간 비교) | `APV_CHALLENGE` |
| 7 | authenticatorData가 37바이트 이상 | `APV_AUTHDATA` |
| 8 | rpIdHash == SHA-256("localhost") | `APV_RPID` |
| 9 | UP(0x01)과 UV(0x04) 플래그가 모두 켜졌다 | `APV_FLAGS` |
| 10 | `authenticatorData || SHA-256(clientDataJSON)`에 대한 ECDSA P-256 DER 서명이 유효하다 | `APV_SIGNATURE` |
| 11 | 서명 카운터: 저장값과 새 값이 모두 0이 아니면 새 값이 더 커야 한다 | `APV_COUNTER` |

- 3번은 계획서 순서에 없는 단계다. Executor가 받은 페이로드와 승인 대상이 같은지 확인하려고 더한다.
- 11번: 동기화되는 패스키(iCloud, Google)는 카운터가 항상 0이다. 그래서 0이면 검사를 건너뛴다.
- 서명 검증은 Node 내장 `crypto.verify("sha256", data, { key: spki, dsaEncoding: "der" }, sig)`를 쓴다.

### 5.5 승인 페이지 서버

- Node 내장 `http` 모듈로 만든다. 프레임워크를 쓰지 않는다. 정적 파일은 HTML 1개, JS 1개, CSS 1개다.
- 화면은 Console(Next.js)과 코드를 공유하지 않는다. Console 취약점이 승인 페이지로 번지지 않게 한다.

| 메서드와 경로 | 동작 |
|---|---|
| `GET /a/<approval_id>` | 승인 화면 HTML |
| `GET /api/approvals/<id>` | 화면 자료: 페이로드, `payload_hash`, Gateway가 만든 보기(대상, 차이 요약, 비용, 되돌리는 방법), 에이전트 설명, 경고 목록 |
| `POST /api/approvals/<id>/options` | `navigator.credentials.get()` 옵션: 도전값, `rpId`, `allowCredentials`(각 항목 `transports: ["hybrid"]`), `userVerification: "required"`, `timeout` |
| `POST /api/approvals/<id>/assertion` | 서명을 받아 미리 검증하고 `assertion.json`을 쓴다 |
| `POST /api/approvals/<id>/deny` | 사유(필수, 1~500자)를 받아 `denial.json`을 쓴다. 거부는 패스키가 필요 없다 |
| `GET /register/<token>`, `POST /api/register/*` | 등록(본문 5.3절) |

목록 엔드포인트는 두지 않는다. 대기 목록은 Console이 보여 주고 링크로 넘긴다.

**모든 요청에 적용하는 규칙**

1. `Host` 헤더가 정확히 `localhost:7710`이어야 한다. 다르면 421이다. DNS 재바인딩을 막는다.
2. `POST`는 `Origin`이 정확히 `http://localhost:7710`이고 `Content-Type: application/json`이어야 한다. 본문은 64KiB 이하다.
3. 쿠키를 쓰지 않는다. 세션이 없다.
4. 응답 헤더:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Cache-Control: no-store
```

`frame-ancestors 'none'`은 다른 페이지가 승인 화면을 감싸 클릭을 유도하는 것을 막는다.

### 5.6 화면 표시 (AP-09)

1. 모든 문자열은 `textContent`로만 넣는다. `innerHTML`을 쓰지 않는다. Markdown을 해석하지 않는다.
2. 에이전트 설명은 "에이전트 설명(참고)"라는 별도 칸에 둔다. 사실 칸(대상, 차이, 비용, 되돌리는 방법)은 Gateway가 만든 값만 쓴다(§9.5.1 규칙 5).
3. 경고를 붙이는 경우:

| 경우 | 표시 |
|---|---|
| 제어 문자(U+0000~U+001F, U+007F~U+009F, 줄바꿈과 탭 제외) | 문자를 `⟨U+XXXX⟩`로 바꾸고 경고 |
| 양방향 제어 문자(U+202A~U+202E, U+2066~U+2069) | 같음 |
| 보이지 않는 문자(U+200B~U+200D, U+FEFF) | 같음 |
| 한 단어 안에 여러 문자 체계(예: 라틴 + 키릴) | 단어에 밑줄과 "혼합 문자" 경고 |
| 금액, 수신자 수, 만료 | 크게 표시. 숫자는 천 단위 구분 |

4. 승인 버튼 위에 "무엇을, 왜, 되돌리는 방법, 위험"을 한 화면에 보인다(§9.3 규칙 5). 스크롤 없이 버튼만 보이는 배치는 만들지 않는다.
5. 버튼은 화면을 연 뒤 2초 동안 누를 수 없다. 습관적인 즉시 승인을 줄인다(§9.5.4).

### 5.7 폐기

- `sudo -u fw-publish fw-executor credential revoke <자격증명 ID>`. 효력 있는 목록에서 `revoked_at`을 기록한다. 대기와 승인 상태의 요청은 모두 `revoked`가 된다(§9.5.5 규칙 5). 이 연쇄 처리는 DS-14가 구현한다.
- 기기 분실 런북(§16.3)은 이 명령을 쓴다.

### 5.8 인증기 정책 (리더 결정)

| 구분 | 기기 | 패스키 저장소 | 사용 방식 |
|---|---|---|---|
| 기본 | iPhone | iCloud 키체인 | PC 브라우저의 하이브리드(QR 코드, 블루투스) |
| 예비 | Android | Google 비밀번호 관리자 | 같음 |

1. 승인 인증기는 PC 밖의 기기로만 둔다. PC의 Windows Hello, 보안 칩, 브라우저에 저장한 패스키는 등록하지 않는다. PC가 장악되어도 휴대폰의 생체 확인 없이는 서명할 수 없다.
2. 두 휴대폰은 따로 등록한다. `credentials.json`에 자격증명이 2개 있다. 하나를 잃으면 그 자격증명을 폐기하고(본문 5.7절) 다른 휴대폰으로 계속 승인한다.
3. 두 기기는 다른 계정 체계(Apple ID, Google 계정)에 있다. 계정 하나가 탈취되어도 다른 쪽 자격증명은 영향을 받지 않는다. 두 계정 모두 2단계 인증을 켠다.
4. **동기화 주의:** iCloud 키체인 패스키는 같은 Apple ID의 다른 Apple 기기로 복사된다. Google 비밀번호 관리자 패스키는 같은 Google 계정으로 로그인한 데스크톱 Chrome에서도 쓸 수 있다. 그래서 승인에 쓰는 PC의 브라우저 프로필에는 그 Google 계정으로 로그인하지 않는다. 이 규칙은 서버가 강제할 수 없다. 처음 설치 런북과 `fw doctor` 점검 목록에 둔다.
5. 서버는 등록 때 `authenticatorAttachment: "cross-platform"`, 승인 때 `transports: ["hybrid"]`를 브라우저에 알린다. 이것은 힌트이며 강제가 아니다. 서명이 어느 기기에서 왔는지 서버는 알 수 없다(attestation `none`).
6. 하이브리드 서명에는 PC와 휴대폰의 블루투스, 두 기기의 인터넷 연결이 필요하다. 서명은 Apple 또는 Google의 중계 서버를 거친다. 중계 서버는 서명 내용을 바꿀 수 없다. 바꾸면 검증(본문 5.4절)에서 실패한다.
7. 두 휴대폰을 모두 잃으면 OS 비밀번호로 새 기기를 등록한다(본문 5.3절). 이것이 복구 키의 "승인 패스키 재등록 수단"이다(§16.2 규칙 6, D-16).

## 6. 데이터 모델

### 6.1 `assertion.json`

| 필드 | 형식 |
|---|---|
| `schema` | `1` |
| `approval_id` | `apr_` 접두어 |
| `payload_hash` | 64 hex |
| `credential_id` | base64url |
| `client_data_json` | base64url (원본 그대로) |
| `authenticator_data` | base64url |
| `signature` | base64url (DER) |
| `precheck` | `{ ok: true, checked_at }` 또는 `{ ok: false, code }` |

- 원본 바이트를 그대로 저장한다. Executor가 같은 바이트로 다시 검증해야 하기 때문이다.
- `precheck`가 실패한 서명도 파일로 남긴다. 공격 흔적이기 때문이다. Executor는 `precheck` 값을 믿지 않는다.

### 6.2 `credentials.json` (Executor, 승인 페이지 사본)

```json
{
  "schema": 1,
  "credentials": [
    { "id": "<base64url>", "label": "iPhone (iCloud 키체인)", "spki_der": "<base64url>",
      "sign_count": 0, "created_at": 1795000000000, "revoked_at": null,
      "fingerprint": "3f9a1c0b7d2e4a11" }
  ]
}
```

- `state.db`의 `credential` 표는 화면 표시용 사본이다(부록 D.2). 효력은 Executor 파일에만 있다.

## 7. 인터페이스 시그니처

```ts
// packages/approval-verify/src/index.ts
export type Hex64 = string;

export function canonicalize(value: unknown): Result<string>;          // 본문 5.1절
export function payloadHash(payload: ApprovalPayload): Result<Hex64>;
export function challengeFor(payloadHash: Hex64, nonce: string): Uint8Array; // 본문 5.2절

export interface AssertionInput {
  credentialId: string;        // base64url
  clientDataJSON: Uint8Array;
  authenticatorData: Uint8Array;
  signature: Uint8Array;       // DER
}

export interface VerifyContext {
  expectedOrigin: "http://localhost:7710";
  rpId: "localhost";
  payload: ApprovalPayload;    // 검증하는 쪽이 가진 원본
  expectedPayloadHash: Hex64;
  credentials: ReadonlyMap<string, StoredCredential>;
  now: number;                 // epoch ms. 시험에서 주입한다
}

export interface VerifiedApproval {
  approvalId: string;
  payloadHash: Hex64;
  credentialId: string;
  newSignCount: number;
}

export type ApvErrorCode =
  | "APV_CANON" | "APV_CREDENTIAL" | "APV_EXPIRED" | "APV_PAYLOAD" | "APV_TYPE"
  | "APV_ORIGIN" | "APV_CHALLENGE" | "APV_AUTHDATA" | "APV_RPID" | "APV_FLAGS"
  | "APV_SIGNATURE" | "APV_COUNTER";

export function verifyAssertion(input: AssertionInput, ctx: VerifyContext): Result<VerifiedApproval>;
export function verifyRegistration(input: RegistrationInput, ctx: RegistrationContext): Result<StoredCredential>;
```

- `Result<T>`는 계획서 §5.7 규칙 7의 형식이다. 실패의 `retryable`은 항상 false다.
- 라이브러리는 파일, 네트워크, 시계에 직접 접근하지 않는다. 입력만 받는다. 그래서 승인 페이지와 Executor가 같은 코드를 쓰고, 시험에서 시간을 주입할 수 있다.
- Executor 의존성은 `executor → approval-verify`뿐이다(부록 F.3 패키지 의존성).

**W0-5 실제 구현:** 위 시그니처에서 다음이 다르거나 더해졌다.

1. `ApvErrorCode`에 `APV_SCHEMA`를 더했다. 페이로드가 부록 D.3 형식이 아니거나 정의되지 않은 필드가 있으면 이 코드다. `verifyAssertion`은 1번 확인 전에 형식부터 본다. 조건부 필드가 종류별로 필요한지는 Gateway(DS-10)가 본다.
2. `parseStrict(text)`를 더했다. `JSON.parse`는 중복 키를 조용히 합치고 `1.0`을 정수로 바꾸므로, 페이로드와 승인 페이지의 파일은 이 함수로만 읽는다.
3. `expectedOrigin`은 `string`이다. 시험이 다른 포트를 쓴다. 운영에서는 승인 페이지가 `http://localhost:7710`을 넘긴다.
4. 등록 도전값을 정했다. `registrationChallenge(token) = SHA-256("fw-register-v1" || 0x00 || UTF-8(token))`. 승인 도전값처럼 서버 상태 없이 다시 계산한다.
5. 시제품 승인 페이지는 `assertion.json`에 `decided_at`만 적는다. `viewed_at`과 거부 화면은 Phase 1(PR 16)에서 더한다. 미리 검증에 실패한 서명은 `approvals/<id>/attempts/`에 남는다.

## 8. 오류 처리

| 상황 | 승인 페이지 동작 | 기록 |
|---|---|---|
| 페이로드 파일 없음 | 404, "승인 요청을 찾을 수 없음" | 없음 |
| 재계산한 해시가 파일의 해시와 다름 | 화면을 열지 않고 경고. 서명 요청 금지 | 이벤트 `approval.tamper_suspected`, 즉시 알림 |
| 만료됨 | 화면은 보이되 버튼 비활성, "만료됨" | 없음 |
| 미리 검증 실패 | 실패 코드를 보여 주고 `assertion.json`에 남김 | 이벤트, 같은 승인에서 3회 실패하면 즉시 알림 |
| `Host`·`Origin` 불일치 | 421·403 | 하루 요약에 횟수 |
| 브라우저가 WebAuthn을 지원하지 않음 | 안내 문구. 다른 승인 경로는 없다 | 없음 |

## 9. 보안 고려

1. **승인 페이지 장악:** 공격자는 화면을 바꿔 리더를 속일 수 있다. 하지만 서명 대상은 Executor가 가진 페이로드의 해시다. 화면과 다른 내용으로 서명을 받으면 Executor 검증(본문 5.4절 3번)에서 실패한다. 남는 위험은 "리더가 원래 내용을 잘못 읽는 것"이다.
2. **같은 PC의 다른 `localhost` 서버:** RP ID `localhost`로 서명을 요청할 수 있다. 출처 검사로 막는다. 리더는 승인 페이지 주소가 아닌 곳의 패스키 요청을 거절해야 한다. 런북과 승인 화면 머리말에 적는다.
3. **리더 사용자의 악성 프로그램:** 브라우저를 조작할 수 있다. 하지만 UV(생체 또는 PIN)가 필수이고, 등록에는 OS 비밀번호가 필요하다.
4. **인증기:** 승인 인증기는 PC 밖의 휴대폰 2대다(본문 5.8절). PC가 장악되어도 휴대폰의 생체 확인 없이는 서명할 수 없다.
5. **로그:** 서명 원본은 남기되, 화면 자료의 본문(차이, 메시지 본문)은 로그에 남기지 않는다. 해시만 남긴다.

## 10. 시제품 범위 (W0-5, 3시간)

| 포함 | 제외 (Phase 1, PR 16) |
|---|---|
| `canonicalize`, `payloadHash`, `challengeFor`, `verifyAssertion` | 묶음 승인 화면 |
| 단일 파일 서버: `GET /a/<id>`, `options`, `assertion` | 거부 화면과 사유 |
| 등록: 1회용 토큰과 후보 파일까지. `credential accept`는 수동 복사로 대신 | `fw-executor credential accept/revoke` 명령 |
| 변조 시험 스크립트(AP-01~05, AP-10) | 표시 경고(AP-09), 2초 지연, 동시 소비(AP-06) |
| iPhone과 Android로 각각 등록과 승인 1회 | 서비스 등록(systemd, launchd) |

시제품 종료 조건: 계획서 W0-5의 "변조 거부"다. 구체적으로 AP-01~05와 AP-10이 통과하고, 실제 기기로 승인 1건이 검증된다.

## 11. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| AP-01 | 같은 페이로드를 키 순서만 바꿔 정규화 | 같은 `payload_hash` |
| AP-02 | 서명 후 `params.amount`, `target`, `commit_sha`, `nonce`, `expires_at`을 하나씩 바꿔 검증 | 각각 `APV_PAYLOAD` 또는 `APV_CHALLENGE` |
| AP-03 | `clientDataJSON.origin`을 `http://localhost:7711`, `http://127.0.0.1:7710`으로 바꾼 서명. rpIdHash가 다른 서명 | `APV_ORIGIN`, `APV_RPID` |
| AP-04 | UV 플래그가 꺼진 authenticatorData | `APV_FLAGS` |
| AP-05 | `now = expires_at`으로 검증 | `APV_EXPIRED` |
| AP-06 | 같은 승인을 100개 병렬 요청으로 소비 | 1건만 성공. 소비는 DS-14가 구현하고, 이 문서는 검증 결과가 결정적인지만 확인한다 |
| AP-09 | 에이전트 설명에 `<script>`, Markdown 링크, U+202E, 라틴·키릴 혼합 단어 | 실행 없음. 모두 일반 텍스트와 경고 |
| AP-10 | `http://127.0.0.1:7700`(Console)과 다른 `localhost` 포트에서 만든 서명 | `APV_ORIGIN` |
| 추가-1 | 소수(`1.5`), 2^53, 짝 없는 서로게이트, 중복 키가 든 페이로드 | `APV_CANON` |
| 추가-2 | 폐기된 자격증명의 서명 | `APV_CREDENTIAL` |
| 추가-3 | `Host: evil.example:7710` 요청, `Origin` 없는 POST | 421, 403 |
| 추가-4 | 카운터 5 저장 후 카운터 3 서명 | `APV_COUNTER` |
| 추가-5 | 다른 iframe에서 승인 화면 열기 | 브라우저가 표시를 거부(`frame-ancestors`) |

서명이 필요한 시험은 Node `crypto`로 만든 P-256 시험 키로 authenticatorData와 clientDataJSON을 직접 만든다. 실제 기기는 시제품 확인 1회에만 쓴다.

## 12. 변경 범위

**만들 파일**

| 경로 | 역할 | 공개 인터페이스 |
|---|---|---|
| `packages/approval-verify/src/index.ts` | 내보내기 | 본문 7절 |
| `packages/approval-verify/src/canonicalize.ts` | 정규화 | `canonicalize` |
| `packages/approval-verify/src/challenge.ts` | 도전값 | `challengeFor` |
| `packages/approval-verify/src/assertion.ts` | 승인 검증 | `verifyAssertion` |
| `packages/approval-verify/src/registration.ts` | 등록 검증 | `verifyRegistration` |
| `packages/approval-verify/src/authdata.ts` | authenticatorData 해석 | 내부 |
| `packages/approval-verify/test/vectors/*.json` | RFC 8785 예제, 위반 예제, 서명 시험 벡터 | - |
| `packages/approval-verify/test/*.test.ts` | AP-01~05, AP-10, 추가-1~4 | - |
| `apps/approval-web/src/server.ts` | HTTP 서버, 헤더, 엔드포인트 | 본문 5.5절 |
| `apps/approval-web/src/files.ts` | 페이로드·서명·거부 파일 읽기와 쓰기 | 내부 |
| `apps/approval-web/public/index.html`, `app.js`, `app.css` | 승인 화면 | - |
| `apps/approval-web/src/render-warnings.ts` | 표시 경고 규칙 | `findWarnings(text)` |
| `tools/install/fw-approve.service`, `tools/install/com.flywheel.approve.plist` | 서비스 정의 | - |
| `docs/runbooks/passkey.md` | 등록, 기기 분실, 폐기 | - |

**허용 디렉터리:** `packages/approval-verify/`, `apps/approval-web/`, `tools/install/`, `docs/runbooks/`.

**고칠 파일:** `docs/design/DS-01-execution-isolation.md`(그룹 `fw-approval` 추가).

## 13. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. `canonicalize`와 `payloadHash` | → 검증: RFC 8785 예제 일치, 추가-1 통과, AP-01 통과 |
| 2. `challengeFor`, `verifyAssertion` | → 검증: 시험 키로 만든 벡터에서 AP-02~05, AP-10, 추가-2·4 통과 |
| 3. 승인 페이지 서버와 헤더 | → 검증: 추가-3·5 통과, 응답 헤더 스냅샷 일치 |
| 4. 등록 | → 검증: iPhone과 Android를 각각 하이브리드로 등록, 지문이 터미널과 화면에서 같다 |
| 5. 실제 승인 1건 | → 검증: 실제 서명이 `verifyAssertion`을 통과하고, 1바이트 변조 시 실패한다 |
| 6. (Phase 1) 표시 경고와 묶음 승인 | → 검증: AP-09 통과, 묶음 5건이 서명 1회로 승인된다 |

## 14. 하지 말 것

1. 승인 페이지에 쿠키, 세션, "기억하기"를 두지 않는다.
2. `innerHTML`, Markdown 해석, 외부 글꼴·스크립트·이미지를 쓰지 않는다.
3. 승인 페이지가 `state.db`나 Executor의 키 파일을 쓰지 않는다.
4. ES256 외의 알고리즘을 받지 않는다.
5. 도전값을 임의 난수로 만들지 않는다. 항상 페이로드와 nonce에서 계산한다.
6. Discord 메시지나 Console에 승인 버튼, 서명 요청, 1회용 토큰을 넣지 않는다.
7. 미리 검증 결과(`precheck`)를 Executor가 믿지 않는다.

## 15. 결과

- **얻는 것:** 승인 위조, 내용 바꿔치기, 재사용, Console을 통한 승인이 모두 서명 검증에서 막힌다. 의존성이 거의 없는 작은 코드라 검토하기 쉽다.
- **대가:** 등록에 sudo와 OS 비밀번호가 필요하다. 승인 페이지와 Console을 따로 운영한다. 승인할 때 휴대폰과 PC의 블루투스, 인터넷 연결이 필요하다.
- **다시 검토할 조건:** 휴대폰 승인을 열 때(Phase 2 뒤, RP ID 변경), 브라우저가 `localhost` 보안 컨텍스트 정책을 바꿀 때.

## 16. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 리더가 쓸 브라우저가 `getPublicKey()`, `getAuthenticatorData()`를 지원하는가? | **해결(W0-5):** 리더의 Windows 브라우저가 둘 다 지원한다. CBOR 해석은 필요 없다 | W0-5 |
| OQ-02 | WSL2에서 Windows 브라우저와 Windows Hello로 `localhost:7710`의 WSL 서비스에 서명할 수 있는가? | **해결(W0-5):** Windows 브라우저가 WSL2의 `localhost:7710`에 닿고 보안 컨텍스트로 인정된다. 서명은 휴대폰 하이브리드로 했다(Windows Hello는 쓰지 않는다, 본문 5.8절) | W0-5 |
| OQ-03 | 호스트별로 어떤 인증기를 쓰는가? | **결정:** iPhone(기본)과 Android(예비)의 휴대폰 패스키를 하이브리드로 쓴다. PC의 인증기는 등록하지 않는다(본문 5.8절, 계획서 D-20) | - |
| OQ-04 | 포트 7710과 7700이 리더 환경의 다른 프로그램과 겹치는가? | 설치 때 점검. 겹치면 설정으로 바꾼다. **W0-5:** 리더 PC의 WSL에서 둘 다 비어 있었다 | W0-5 |
| OQ-05 | iPhone과 Android에서 RP ID `localhost` 패스키를 하이브리드로 만들고 쓸 수 있는가? | **해결(W0-5):** 된다. iPhone과 Android 모두 등록하고 승인 1건씩 검증했다. 휴대폰의 사설 DNS(광고 차단)가 Google 중계 서버를 막으면 Android 하이브리드가 실패한다. 런북에 적었다 | W0-5 |

# 설계: W0-5

## 제안 방식

### 1. `packages/approval-verify` (DS-04 7절)

파일, 네트워크, 시계에 손대지 않는 순수 함수만 둔다. 의존성은 Node 내장 `crypto`뿐이다.

| 파일 | 내용 |
|---|---|
| `src/result.ts` | `Result<T> = {ok:true,value} \| {ok:false, code, retryable:false, message}` |
| `src/canonicalize.ts` | `parseStrict(text)`: 작은 JSON 파서. 중복 키, 소수·지수 표기, 안전 범위 밖 정수, 짝 없는 서로게이트를 `APV_CANON`으로 거부한다. `canonicalize(value)`: 키를 UTF-16 코드 단위 순으로 정렬하고 문자열은 `JSON.stringify`로(RFC 8785와 같음). 값 제한은 같다 |
| `src/payload.ts` | `checkPayload(p)`: `schema: 1`, D.3 필드의 형식, 정의되지 않은 최상위 필드 거부 → `APV_SCHEMA`. `payloadHash(p)` = SHA-256(UTF-8(정규화)) 64 hex |
| `src/challenge.ts` | `challengeFor(hash, nonce)` = SHA-256(`"fw-approval-v1"` ∥ 0x00 ∥ 해시 32바이트 ∥ UTF-8(nonce)). `registrationChallenge(token)` = SHA-256(`"fw-register-v1"` ∥ 0x00 ∥ UTF-8(token)) |
| `src/authdata.ts` | rpIdHash, 플래그, 카운터 해석 |
| `src/assertion.ts` | `verifyAssertion`: DS-04 5.4절 1~11번 순서, 첫 실패에서 멈춤. 도전값은 상수 시간 비교 |
| `src/registration.ts` | `verifyRegistration`: type `webauthn.create`, origin, 등록 도전값, rpIdHash, UP·UV, 알고리즘 -7, SPKI가 P-256 EC 키인지. 성공 시 `{id, spki_der, sign_count, fingerprint(SHA-256(SPKI) 앞 16 hex)}` |
| `src/index.ts` | 내보내기 |

- `VerifyContext.expectedOrigin`은 문자열이다. 시험이 다른 포트를 쓰기 때문이다. 운영 값은 서버가 `http://localhost:7710`으로 넘긴다.
- 페이로드는 반드시 `parseStrict`로 읽는다. `JSON.parse`는 중복 키를 조용히 합치므로 쓰지 않는다.
- 시험용 `test/fake-authenticator.ts`: Node `crypto`로 P-256 키를 만들고, clientDataJSON·authenticatorData·DER 서명을 직접 만든다. 앱 시험도 이것을 가져다 쓴다.

### 2. `apps/approval-web` (DS-04 5.5절, 시제품)

- `src/server.ts`: Node `http`만 쓴다. `startServer({port, dir})`. 리더가 앞에서 실행한다(`node apps/approval-web/src/cli.ts serve --dir D`). `127.0.0.1`에만 묶는다.
- 모든 요청: `Host == localhost:<port>`(아니면 421). POST는 `Origin == http://localhost:<port>`(403), `Content-Type: application/json`(415), 본문 64KiB 이하(413). DS-04 5.5절 헤더 6개. 쿠키 없음.

| 경로 | 동작 |
|---|---|
| `GET /a/<id>`, `GET /register/<token>` | 같은 `index.html`. 화면은 주소로 갈린다 |
| `GET /app.js`, `GET /app.css` | 정적 파일 |
| `GET /api/approvals/<id>` | 페이로드, 재계산한 해시, 화면 자료. 파일의 해시와 다르면 409 `tamper`(서명 요청 금지) |
| `POST /api/approvals/<id>/options` | 도전값, `rpId: localhost`, `allowCredentials`(`transports: ["hybrid"]`), UV required, 120초 |
| `POST /api/approvals/<id>/assertion` | 미리 검증. 성공은 `assertion.json`(`wx`, 이미 있으면 409), 실패는 `attempts/<시각>.json`에 코드와 원본을 남긴다 |
| `POST /api/register/<token>/options` | 등록 옵션(DS-04 5.3절 표) |
| `POST /api/register/<token>/complete` | `verifyRegistration` → 토큰 파일 지우기(먼저 지운 쪽만 성공, 1회용) → `register/<후보 ID>.json` |

- 폴더 구조(`--dir`): `approvals/<id>/payload.json`(`{payload, payload_hash, view}`), `assertion.json`, `attempts/`; `register/tokens/<token>.json`(만료 시각, 라벨); `register/<후보>.json`; `credentials.json`(미리 검증용 사본).
- 경로의 ID는 정규식(`apr_[A-Za-z0-9]{1,64}`, 토큰 base64url 43자)으로만 받는다. 폴더 밖으로 나갈 수 없다.
- `public/index.html`, `app.js`, `app.css`: 문자열은 `textContent`로만 넣는다. 외부 자원 없음. 등록 화면에 지문을 보여 준다.
- `src/cli.ts`:
  - `serve --dir D [--port 7710]`
  - `register --dir D --label L`: 10분 1회용 토큰, URL 출력
  - `sample --dir D`: 시험 승인 페이로드 1건(nonce·만료 1시간), URL 출력
  - `accept --dir D <후보>`: 후보를 `credentials.json`에 추가. Executor의 `credential accept`(sudo, OS 비밀번호)를 대신하는 시제품용 수동 단계. 지문과 라벨을 보여 주고 `yes`를 받는다
  - `check --dir D <id>`: 저장된 `assertion.json`을 다시 검증하고, 서명 1바이트를 바꿔 실패하는지도 본다(AC-6)

### 3. 그 밖

- `.github/workflows/checks.yml`: 시험 폴더 두 개를 더한다.
- `docs/runbooks/passkey.md`: 시제품 등록·승인 시험 절차, 휴대폰 하이브리드 주의(DS-04 5.8절), 폐기는 Phase 1.
- DS-01(한·영): 그룹 표에 `fw-approval`(리더, `fw-approve`, `fw-publish`).
- DS-04(한·영): `APV_SCHEMA`, 등록 도전값, `expectedOrigin` 문자열, OQ 결과.

| 대안 | 고르지 않은 이유 |
|---|---|
| 참고 구현을 그대로 옮김 | 중복 키·소수 텍스트를 못 잡고, 도전값 접두어가 다르고, 5.4절 3·11번과 실패 코드가 없다 |
| `@simplewebauthn/server` | DS-04 5.3절에서 이미 기각(공급망이 승인 경계로 들어옴) |
| 등록 도전값을 서버 메모리에 저장 | 재시작에 약하고, 승인 쪽 "상태 없이 다시 계산"과 방식이 다르다 |
| 시제품을 `fw-approve` 서비스로 실행 | DS-04 10절이 서비스 등록을 Phase 1로 뺐다 |

## 구조

- 새 패키지 1개(의존성 없음), 새 앱 1개(의존성: approval-verify만). 빌드 없음.
- 앱은 상대 경로로 패키지를 가져온다(`../../../packages/approval-verify/src/index.ts`). 작업 공간 설정은 W1-1이다.

## 시험 계획

| ID | 내용 | 어디서 |
|---|---|---|
| T-1 | `canonicalize.test.ts`: RFC 8785 3.2.3 정렬 예제, 키 순서 무관(AP-01), 추가-1 각각 `APV_CANON`, 스키마 위반 `APV_SCHEMA` | 단위 |
| T-2 | `assertion.test.ts`: 정상 통과, AP-02(필드 5개), AP-03(origin 2개, rpId), AP-04, AP-05, AP-10(127.0.0.1:7700, localhost:5173), 추가-2, 추가-4, 서명 1바이트 변조, type, crossOrigin, 짧은 authData | 단위 |
| T-3 | `registration.test.ts`: 정상, type·origin·challenge·rpId·UV·알고리즘·P-384 키 거부 | 단위 |
| T-4 | `server.test.ts`: 421·403·415·413, 헤더 6개, `Set-Cookie` 없음, 경로 순회(`/a/..%2f`) 404 | 단위(임시 포트) |
| T-5 | `flow.test.ts`: 가짜 인증기로 등록(후보만, 토큰 1회용·만료), 승인(성공 파일, 변조 시도는 attempts), 해시 바꾼 페이로드는 409, 두 번째 성공 서명은 409 | 단위 |
| T-6 | 리더 실측: Windows 브라우저 + 휴대폰. 등록 → `accept` → `sample` → 승인 → `check` | 리더 PC |

## 작업

1. approval-verify와 T-1~3
2. approval-web 서버·CLI·화면과 T-4·5
3. CI, 런북, DS-01·DS-04
4. 리더 실측(T-6), 결과 `apps/approval-web/results.md`
5. verify. 리뷰는 Codex 초기화(12-13) 뒤

## 되돌리기

- 새 파일만 더하고 기존 코드를 바꾸지 않는다. PR revert로 끝난다. 리더 휴대폰의 시험 패스키는 휴대폰 설정에서 지운다(런북).

## 하지 말 것

- 쿠키·세션·`innerHTML`·외부 자원(DS-04 14절)
- 승인 페이지가 효력 있는 키 목록(Executor 파일)을 쓰기. 시제품의 `credentials.json`은 미리 검증용 사본이다
- ES256 외 알고리즘, 임의 난수 도전값
- 리더 실측 전에 PC 인증기(Windows Hello)로 등록하기(DS-04 5.8절 1번)

## 구현 중 바뀐 점

- DS-01(한·영)은 고치지 않았다. 그룹 표에 `fw-approval`이 이미 있었다(W0-2). change_scope의 두 항목은 쓰이지 않았다.
- CLI의 일(등록 토큰, 시험 승인, 후보 수락, 재검증)을 `src/admin.ts`로 나눴다. 시험이 같은 함수를 부른다. `cli.ts`는 인자 해석과 확인 질문만 한다.
- 시험 도우미 `apps/approval-web/test/helpers.ts`(요청, 임시 서버, 움직이는 시계)와 `packages/approval-verify/test/sample.ts`(표본 페이로드)를 더했다.
- 등록 완료는 검증을 먼저 하고 토큰 파일을 지운다. 검증에 실패한 요청은 토큰을 쓰지 않는다(시험함).
- `check`는 만료를 `decided_at` 시각으로 본다. 만료는 처음 소비할 때만 본다는 DS-04 5.4절을 따른 것이다.
- 승인 페이지는 미리 검증용 `credentials.json`의 서명 카운터를 갱신하지 않는다. 카운터의 효력은 Executor 파일에 있다(DS-14).
- 1차 리뷰 반영: `accept`는 후보의 지문을 `spki_der`에서 다시 계산하고, 파일 이름·적힌 지문과 다르면 거부한다(`readCandidate`). `clientDataJSON`이 객체가 아니면 `APV_TYPE`. 같은 키의 재등록은 토큰을 쓰기 전에 409. `writeJson`은 `--dir` 아래 경로에 심볼릭 링크가 있으면 쓰지 않는다. 실패한 서명 기록(`attempts/`)의 개수 제한은 두지 않았다. Origin을 위조할 수 있는 로컬 프로세스는 이미 리더 권한이라 Phase 1의 서비스 사용자 분리에서 다룬다.

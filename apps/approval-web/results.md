# W0-5 결과: 패스키 승인 시제품

절차는 `docs/runbooks/passkey.md`. 자동 시험은 `node --test packages/approval-verify/test/ apps/approval-web/test/`.

## 자동 시험

| ID | 내용 | 결과 | 근거 |
|---|---|---|---|
| AP-01 | 키 순서만 바꾼 페이로드 | 통과 | `canonicalize.test.ts` |
| 추가-1 | 소수, `1.0`, 지수, 2^53, 짝 없는 서로게이트, 중복 키 → `APV_CANON` | 통과 | `canonicalize.test.ts` |
| AP-02 | `params.amount`·`target`·`commit_sha`·`nonce`·`expires_at` 변경 → `APV_PAYLOAD`, 기대 해시까지 바꾸면 `APV_CHALLENGE` | 통과 | `assertion.test.ts` |
| AP-03 | origin 7711·127.0.0.1:7710·https, crossOrigin → `APV_ORIGIN`. 다른 rpId → `APV_RPID` | 통과 | `assertion.test.ts` |
| AP-04 | UV 또는 UP 꺼짐 → `APV_FLAGS` | 통과 | `assertion.test.ts` |
| AP-05 | `now = expires_at` → `APV_EXPIRED` | 통과 | `assertion.test.ts` |
| AP-10 | 127.0.0.1:7700(Console), localhost:5173 → `APV_ORIGIN`. 승인 페이지에서도 422와 `attempts/` 기록 | 통과 | `assertion.test.ts`, `flow.test.ts` |
| 추가-2 | 폐기·없는 자격증명 → `APV_CREDENTIAL` | 통과 | `assertion.test.ts` |
| 추가-3 | 다른 Host → 421, Origin 없음·다름 → 403, JSON 아님 → 415, 64KiB 초과 → 413 | 통과 | `server.test.ts` |
| 추가-4 | 카운터 5 뒤 3 → `APV_COUNTER`, 0은 건너뜀 | 통과 | `assertion.test.ts` |
| 추가-5 | `frame-ancestors 'none'` 헤더 | 헤더만 확인. 표시 거부는 브라우저 몫 | `server.test.ts` |
| 등록 | 후보 파일만, 토큰 1회용·10분, 실패는 토큰을 쓰지 않음 | 통과 | `registration.test.ts`, `flow.test.ts` |
| 변조 파일 | 해시가 다른 `payload.json` → 409, 서명 요청 거부 | 통과 | `flow.test.ts` |

## 리더 실측 (AC-6)

| 항목 | 결과 | 근거 |
|---|---|---|
| 브라우저, 보안 컨텍스트(OQ-02) | 통과: Windows 브라우저가 WSL2의 `localhost:7710`에 닿고 보안 컨텍스트 "예" | 리더 화면(2026-12-05) |
| `getPublicKey`·`getAuthenticatorData`(OQ-01) | 통과: 둘 다 있음 | 리더 화면 아래 줄 |
| 7700·7710 포트(OQ-04) | 에이전트 확인: 2026-12-05 WSL 안에서 비어 있음. Windows 쪽은 대기 | `ss -ltn` |
| iPhone 하이브리드 등록, 지문 일치(OQ-05) | 통과(리더 보고) | 리더 보고 2026-12-06 |
| Android 하이브리드 등록, 지문 일치(OQ-05) | 통과(리더 보고). 처음에는 QR 뒤 "문제가 발생했습니다…"로 실패했다. 원인은 휴대폰의 사설 DNS(광고 차단 DNS)가 Google 하이브리드 중계 서버를 막은 것. 사설 DNS를 끄자 RP ID `localhost`로 등록과 승인이 됐다 | 리더 보고 2026-12-06 |
| 실제 승인 1건 `check`: 원본 ok, 1바이트 변조 `APV_SIGNATURE` | 통과(iPhone, Android, 리더 보고) | 리더 보고 2026-12-06 |

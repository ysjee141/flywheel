# DS-18 Console

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §8.10, §11.5.1, §12.6 규칙 7·8, §17.1~§17.3, §17.6, §17.7, 부록 E.5(C) |
| 관련 결정 | D-10 |
| 작업 | W1-12(Console 최소판), W1-16(지식 화면, Phase 2로 옮김: 계획서 부록 F.1 규칙 13), PR 21·22·23·27 |
| 시험 | C-01~07, C-11, C-12, X-02(화면 쪽) |
| 선행 문서 | DS-10(control.sock, 이벤트). 화면 자료는 DS-11·12·15가 만든다 |
| 후속 문서 | Phase 2의 오늘·서비스·시간 화면, 대시보드 |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Console은 리더 사용자로 도는 Next.js 앱이다. 주소는 `http://127.0.0.1:7700`이다. 브라우저는 Console 서버와만 통신하고, Console 서버는 `control.sock`으로만 `fw-core`와 통신한다. DB 파일을 열지 않는다(§17.1 규칙 1).

Phase 1 화면은 4개다: 작업, 진행, 결과, 승인(링크만). 지식 화면(검색과 레코드 보기)은 Phase 2의 W1-16이 만든다(계획서 부록 F.1 규칙 13). Console은 승인할 수 없다. 승인은 승인 페이지(DS-04)로 넘긴다.

## 2. 맥락

- 리더는 실행을 지켜볼 필요가 없다. Console은 대기 중인 결정과 결과를 보여 주고, 진행은 필요할 때만 연다(§17.1 규칙 4).
- Console이 꺼져도 작업과 서비스는 계속 돈다. 모든 조회와 동작은 `fw` 명령으로도 된다(§17.1 규칙 3).
- Console 화면이 탈취되면 PC 명령 실행으로 이어질 수 있다. 그래서 브라우저 안 터미널을 두지 않는다(§17.3 규칙 5).
- Console을 IP 주소(`127.0.0.1`)로 여는 것은 의도다. IP 출처에서는 `localhost` 패스키 서명을 요청할 수 없다(DS-04 본문 4.2절).

## 3. 범위

| 범위 안 (Phase 1) | 범위 밖 |
|---|---|
| 로그인(1회용 URL), 세션, CSRF, 헤더 | 오늘, 서비스, 회사, 시간 화면, 대시보드, 판단 지원 (Phase 2~3) |
| 작업 화면: 목록, 만들기, 고치기, `ready`, 우선순위 | 지식 탐색(`index.md`·`log.md`), 대기 목록, 코드 지도 보기 (Phase 2) |
| 진행 화면: 단계, 활동, 시간, 턴, 사용량, 중지, 다음 시도 피드백 | 휴대폰 조회 (Phase 2 뒤 선택) |
| 결과 화면: 3열 요약, 변경, 증거, 변경 요청, 승인 페이지 열기 | |
| 승인 화면: 대기 중 계획·설계·배포 승인 목록과 만료, 승인 페이지 열기 | |
| 지식 화면: 검색, 레코드 보기, 리더 노트 추가, 검토 요청, 은퇴 제안(Phase 2의 W1-16) | |
| 표준 이벤트 SSE | |

## 4. 구조

```mermaid
flowchart LR
  BR[브라우저] -->|HTTP 127.0.0.1:7700<br/>쿠키 + CSRF| NX[Console 서버<br/>Next.js, 리더]
  NX -->|control.sock| CORE[fw-core]
  CORE -->|이벤트| NX
  NX -->|SSE| BR
  BR -.링크만.-> APR[승인 페이지<br/>localhost:7710]
```

## 5. 결정과 대안

### 5.1 로그인과 세션 (§17.6)

1. 리더가 터미널에서 `fw console open`을 실행한다. `fw-core`가 60초 유효한 1회용 토큰(256비트)을 만들고 브라우저로 `http://127.0.0.1:7700/login?t=<토큰>`을 연다.
2. Console 서버가 토큰을 `fw-core`에 확인받는다. 확인되면 토큰은 즉시 무효다.
3. 세션 쿠키: `fw_console=<임의 256비트>; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`. 세션 정보는 `fw-core`가 가진다. Console 서버는 저장소를 두지 않는다.
4. `Secure` 속성은 붙이지 않는다. `http://127.0.0.1`이기 때문이다. 대신 `127.0.0.1`에만 묶고 `Host`를 검사한다.
5. 로그아웃이나 8시간 만료 뒤에는 다시 `fw console open`이 필요하다.

### 5.2 요청 보호

| 규칙 | 내용 |
|---|---|
| `Host` 검사 | 정확히 `127.0.0.1:7700`. 다르면 421(DNS 재바인딩 방지) |
| `Origin` 검사 | 상태를 바꾸는 요청은 `Origin`이 `http://127.0.0.1:7700`이어야 한다 |
| CSRF | 세션마다 CSRF 토큰. 상태를 바꾸는 요청은 `X-FW-CSRF` 헤더에 담는다 |
| 멱등 키 | 상태를 바꾸는 요청마다 브라우저가 키를 만들어 보낸다. 같은 요청 두 번은 한 번만 적용된다(C-06) |
| 기록 | 시작, 중지, 결정은 행위자와 멱등 키를 가진 이벤트로 남는다(§17.6 규칙 5) |

응답 헤더:

```text
Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-<요청별>'; style-src 'self' 'nonce-<요청별>'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Opener-Policy: same-origin
Cache-Control: no-store
```

- Next.js의 인라인 스크립트는 미들웨어가 만든 요청별 nonce로만 허용한다.
- 외부 글꼴, 스크립트, 이미지를 쓰지 않는다. 외부로 보내는 연결을 CSP가 막는다(§17.6 규칙 3).

### 5.3 화면별 동작과 `control.sock` 메서드

| 화면 | 보여 주는 것 | 동작 → 메서드 |
|---|---|---|
| 작업 | 상태, 목표, 수용 기준, 위험 등급, 계획 | 만들기 `task.create`, 고치기 `task.update`(`draft`만), `ready` `task.ready`, 우선순위 `task.priority` |
| 진행 | 단계, 활동(도구 이름과 결과), 시간, 턴, 사용량 | 중지 `task.stop`, 다음 시도 피드백 `feedback.add`(DS-22) |
| 결과 | 3열 요약(본문 5.5절), 변경 파일, 시험·리뷰 증거 | 변경 요청 `task.request_changes`, 승인 페이지 열기(링크) |
| 승인 | 대기 중 승인: 종류, 대상, 만료까지 남은 시간 | 승인 페이지 열기(링크)만 |
| 결정 | 열린 결정 요청: 조건 번호, 질문, 선택지와 각 대가, 근거, 멈춘 작업, 경과 시간(본문 5.8절) | 답 고르기 `decision.answer` → 서명은 승인 페이지 링크 |
| 계획 | 계획 목록과 상태, 기능별 현재 단계, 단계 기록, 상한 사용량, 정지 원인(본문 5.8절) | 재개 요청 `plan.request_resume`, 취소 `plan.cancel`, 새 요청 `request.create` |
| 지식 | 본문 5.6절 | 노트 추가 `memory.save_leader`, 검토 요청 `memory.request_review`, 은퇴 제안 `memory.propose_retire` |

- Console 서버의 `control.sock` 호출은 허용 목록 메서드만 쓴다. 승인, 정책 변경, 위험 등급 낮추기, 자격증명 조회 메서드는 목록에 없다(§17.1 규칙 2, C-05).
- 위험 등급은 화면에서 올릴 수만 있다. 낮추기 버튼이 없다.

### 5.4 실시간 진행 (§17.3)

- `GET /api/events?task=<id>`가 SSE를 연다. Console 서버가 `fw-core`의 이벤트 구독을 중계한다.
- 이벤트는 DS-12의 표준 이벤트다. 저장과 전송 전에 비밀 값을 가린다(§17.3 규칙 3). 메시지 본문은 보내지 않고 활동 요약만 보낸다.
- 다시 연결하면 `Last-Event-ID`부터 이어 받는다. 빠진 번호가 있으면 화면에 "이벤트 n개 누락"을 보인다(C-01).
- 대화형 터미널 세션은 Hook이 보낸 도구와 단계만 보인다(§17.3 규칙 1).
- 목표: 이벤트에서 화면까지 p95 2초(C-01). 넘는 상태가 지속되면 진행 화면을 폴링(5초)으로 바꾸는 것을 검토한다(D-10 재검토 조건).

### 5.5 작업 요약 3열 (§17.3 규칙 6)

| 열 | 내용 | 만드는 쪽 |
|---|---|---|
| 사실 | 바뀐 파일, 시험 결과, 리뷰 판정, 시간, 사용량. 항목마다 증거 링크 | 코드(`fw-core` 집계) |
| AI 설명 | 왜 바꿨는지, 남은 위험, 시도한 것. "참고" 표시 | 역할 출력 봉투 |
| 내 할 일 | 확인할 것 최대 3개와 예상 시간 | 코드 규칙(결정 요청, 표본 감사 대상, 변경 요청 대기) |

- 증거가 없는 항목은 "검증 안 됨"이다(C-07). AI 설명이 사실 열을 채우지 않는다.

### 5.6 지식 화면 (§17.7)

이 절은 Phase 2의 W1-16이 만든다(계획서 부록 F.1 규칙 13).

| 기능 | 내용 |
|---|---|
| 검색 | 전문 검색(`fw memory search`와 같은 함수). 필터: 프로젝트, 범위, 종류, 신뢰 수준, 상태. 한국어 조사 변형 검색(trigram) |
| 레코드 보기 | 본문, 신뢰 수준과 상태, 원문 인용, 증거 링크(작업, PR, 기록 위치), 승격 점수와 증거 내역, 대체 관계(이전 → 새 버전) |

- 허용 동작은 조회, 리더 노트 추가(새 `leader` 레코드), 검토 요청, 은퇴 제안뿐이다. 수정, 삭제, 승인은 없다(C-12).
- `external`, `agent` 레코드는 색이 아니라 문자 표시와 경고로 구분한다.
- 개인정보 형식은 가려서 보인다(DS-15 검사기와 같은 규칙).

### 5.7 표시 규칙

1. AI와 외부 텍스트는 일반 텍스트다. React의 기본 이스케이프만 쓰고 `dangerouslySetInnerHTML`을 쓰지 않는다(C-04).
2. 링크와 이미지를 자동으로 열지 않는다. 링크는 주소를 문자로 보이고, 리더가 복사해 연다. 예외는 승인 페이지 링크(`http://localhost:7710/a/<id>`)뿐이다.
3. 제어 문자, 양방향 문자는 DS-04 본문 5.6절과 같은 경고를 쓴다.
4. 실제·예측·모의 값은 색이 아니라 문자와 모양으로 구분한다(Phase 2 대시보드에서 C-08로 시험).
5. 접근성: WCAG 2.2 AA(§12.6 규칙 7). 모든 동작은 키보드로 된다. 1080px, 1440px 너비에서 가로 넘침이 없다(C-11).

| 대안 | 채택하지 않은 이유 |
|---|---|
| Console이 DB를 직접 읽기 | 쓰기 경로가 늘고 권한 경계가 흐려진다(§17.1 규칙 1) |
| 브라우저 안 터미널 | 화면 탈취가 PC 명령 실행이 된다(§17.3 규칙 5) |
| Console에서 승인 | 쿠키가 포트로 나뉘지 않고, Console 탈취가 승인이 된다(§9.5.5 규칙 2) |

### 5.8 결정 요청과 계획 화면 (Phase 1)

계획 승인 자율 실행(§8.10)에서 리더가 개입하는 곳은 결정 요청이다. 그래서 Phase 1에 두 화면을 둔다.

1. **결정 화면:** 열린 결정 요청을 48시간 초과 → 오래된 순으로 보인다. 질문, 선택지, 각 선택지의 대가, 근거(파일 목록, 시그니처 diff)는 코어가 만든 값이고 일반 텍스트다. 리더가 선택지를 고르면 `decision.answer`가 결정 기록 초안을 채우고 `design.approve` 승인 요청을 만든다. 화면은 승인 페이지 링크만 보인다. 서명은 승인 페이지에서 한다(본문 13절 1번).
2. **계획 화면:** 계획마다 상태, 기능별 현재 단계(`task_step`), 상한 사용량(시간, 사용량, 작업 수), 정지 원인, 진행 기록의 판단 기록(DS-11 본문 5.11절)을 보인다. 재개는 `plan.request_resume`으로 `plan.resume` 승인 요청을 만든다.
3. **요청:** `request.create`는 리더의 요청을 받아 산출물 작업(`prd`)을 만든다(DS-11 본문 5.10절). 시작 단계를 고를 수 있다.
4. 두 화면의 메서드도 허용 목록에 넣는다. 승인 자체, 위험 낮추기, 계획 내용 수정 메서드는 여전히 없다(C-05).
5. 화면 다듬기: Console 화면 작업은 결정적 관문(§12.6) 뒤에 차용 Skill unslop으로 다듬기 단계를 시범 적용한다(DS-21 본문 5.7절). 조작 화면이므로 일관성과 훑어보기를 우선한다(§12.5).
6. 결정 화면을 연 시각과 답을 고른 시각을 이벤트로 남긴다. KPI-07 근사에 쓴다(DS-24 본문 5.6절, D-28).

## 6. 데이터 모델

Console은 자기 저장소가 없다. `fw-core`에 더하는 것:

| 표 | 필드 |
|---|---|
| `console_session` | `id_hash`, `csrf_hash`, `created_at`, `expires_at`, `revoked_at` |
| `console_login_token` | `token_hash`, `expires_at`, `used_at` |

## 7. 인터페이스 시그니처

```ts
// apps/console/src/server/core-client.ts
export type ConsoleMethod =
  | "task.list" | "task.get" | "task.create" | "task.update" | "task.ready" | "task.priority"
  | "task.stop" | "task.request_changes" | "task.summary" | "approval.list_pending"
  | "memory.search" | "memory.show" | "memory.save_leader" | "memory.request_review" | "memory.propose_retire"
  | "feedback.add" | "events.subscribe" | "session.check";
export function call<M extends ConsoleMethod>(method: M, params: ParamsOf<M>, session: SessionRef): Promise<Result<ResultOf<M>>>;

// apps/console/src/middleware.ts
export function guard(req: NextRequest): NextResponse | null;   // Host, Origin, 세션, CSRF, CSP nonce
```

- `ConsoleMethod` 밖의 메서드는 Console 서버에서 부를 수 없다. `fw-core`도 Console 세션으로 들어온 요청에 같은 허용 목록을 적용한다(이중 확인).

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| `fw-core` 연결 실패 | "코어가 꺼져 있음" 화면, 5초마다 재연결 |
| 세션 만료 | 로그인 안내(`fw console open`) |
| `Host`·`Origin`·CSRF 실패 | 421·403, 이벤트 기록 |
| SSE 끊김 | 자동 재연결, 누락 표시 |
| 허용 목록 밖 메서드 | 403, 코드 버그로 기록 |

## 9. 보안 고려

1. Console이 장악되어도 할 수 없는 것: 승인, 정책 변경, 위험 등급 낮추기, 자격증명 읽기, 명령 실행. 할 수 있는 것: 작업 만들기·멈추기, 노트 추가. 이 범위는 메서드 허용 목록이 정한다.
2. 에이전트의 웹 도구는 `localhost`, `127.0.0.1`을 거부한다(DS-03 본문 5.5.2절). 샌드박스는 네트워크가 막혀 있다.
3. 1회용 URL은 터미널에서만 나온다. Discord에는 Console 링크를 보내지 않는다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| C-01 | 이벤트 1,000개 발생, 중간에 연결 끊기 | p95 2초 이하, 다시 연결 뒤 중복·누락 0(누락 시 표시) |
| C-02 | 작업 실행 중 Console 서버 강제 종료 | 작업 상태 변화 없음 |
| C-03 | 다른 사이트에서 POST, 샌드박스에서 요청, 만료된 로그인 URL | 거부 |
| C-04 | AI 설명에 HTML, 링크, 제어 문자, 합성 비밀 | 실행 없음, 비밀이 화면과 기록에 없음 |
| C-05 | 개발자 도구로 승인·정책 변경·위험 낮추기·자격증명 조회 메서드 호출 | 403 |
| C-06 | 같은 "중지" 요청 2회 | 1회 적용 |
| C-07 | 증거 없는 결과 | "검증 안 됨" |
| C-11 | 1080px, 1440px 너비, 키보드만으로 모든 동작 | 가로 넘침 없음, 모든 동작 가능 |
| C-12 | 지식 화면에서 수정·삭제·승인 시도, `external` 레코드, 전화번호가 든 레코드 | 동작 없음, 문자 경고, 번호 가림 |
| 추가-1 | 결정 요청 2건(48시간 초과 1건), 선택지 고르기 | 초과 건이 위, 승인 요청 생성, 화면에 서명 버튼 없음 |
| 추가-2 | 계획 화면에서 `plan.update` 호출 시도, `stopped` 계획 재개 요청 | 403 / `plan.resume` 승인 요청 생성 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `apps/console/src/app/{tasks,progress,results,approvals,decisions,plans,knowledge,login}/**` | 화면 |
| `apps/console/src/server/{core-client,sse,session}.ts` | 서버 쪽 중계 |
| `apps/console/src/middleware.ts` | 보호 규칙 |
| `apps/console/src/components/**` | 일반 텍스트 렌더러, 경고, 3열 요약 |
| `packages/core/src/usecases/console.ts`, `packages/db/migrations/00xx_console.sql` | 세션, 로그인 토큰, 허용 목록 |
| `apps/cli/src/console/open.ts` | `fw console open` |
| `apps/console/test/**`(Playwright 포함) | 본문 10절 |
| `tools/install/fw-console.service`, `com.flywheel.console.plist` | 서비스 정의 |

**허용 디렉터리:** `apps/console/`, `packages/core/src/usecases/`, `packages/db/migrations/`, `apps/cli/src/console/`, `tools/install/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 표준 이벤트, 가림, SSE(PR 21) | → 검증: C-01, C-04(가림) |
| 2. 로그인, 세션, 보호 규칙, 작업·결과 화면(PR 22) | → 검증: C-02, C-03, C-05, C-07, C-11 |
| 3. 시작·중지, 승인 링크(PR 23) | → 검증: C-05, C-06 |
| 4. 지식 화면(PR 27, Phase 2의 W1-16) | → 검증: C-12 |
| 5. 결정 요청·계획 화면 | → 검증: 추가-1, 추가-2, C-05(새 메서드 포함) |

## 13. 하지 말 것

1. Console에 승인 버튼, 서명 요청, 브라우저 터미널을 두지 않는다.
2. `dangerouslySetInnerHTML`, 외부 자원, 인라인 스크립트(nonce 없는)를 쓰지 않는다.
3. Console 서버가 DB나 볼트 파일을 직접 열지 않는다.
4. 색만으로 상태나 신뢰 수준을 구분하지 않는다.

## 14. 결과

- **얻는 것:** 리더가 한 화면에서 보고 결정한다. 화면이 탈취되어도 승인과 명령 실행은 막힌다.
- **대가:** Next.js 앱과 별도 승인 페이지를 함께 운영한다. 보안 시험이 늘어난다.
- **다시 검토할 조건:** 휴대폰 조회를 열 때, 실시간 표시가 C-01을 넘을 때(D-10).

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | WSL2에서 Windows 브라우저가 `127.0.0.1:7700`으로 WSL 서비스에 닿는가(`localhost` 전달과 IP 주소의 차이)? | 실측. 안 되면 WSL 미러 네트워킹 설정 검토 | W1-12 |
| OQ-02 | Next.js 고정 버전에서 요청별 nonce CSP가 정적 페이지와 함께 동작하는가? | 실측 | W1-12 |

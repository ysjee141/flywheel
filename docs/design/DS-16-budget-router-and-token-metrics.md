# DS-16 예산 라우터와 토큰 측정

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §6.5(예산 라우터), §8.9, §8.11, §16.7, KPI-08, R-16, R-24, R-25, Q-18 |
| 관련 결정 | D-06, Q-06, Q-18 |
| 작업 | W1-6(예산 라우터), W1-18(토큰 측정), PR 06·29 |
| 시험 | PL-01, PL-02, PL-07, HC-22. O-05는 API 모드 도입 때 |
| 선행 문서 | DS-10. 사용량 이벤트는 DS-12에서 받는다 |
| 후속 문서 | DS-11(틱의 사용량 판정), DS-22(예산 초과 피드백), Phase 3 Dreaming(남는 사용량 실행) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

지금은 구독 모드다. LLM API 예산은 0이고, 제한은 달러가 아니라 구독의 5시간·7일 사용량이다(§8.9 규칙 1). 예산 라우터는 세 가지를 한다.

1. **사용량 관측:** 5시간·7일 사용률을 모으고, 같은 창에서 최댓값을 쓴다. 관측값이 10분보다 오래되면 새 작업을 시작하지 않는다.
2. **단계 판정:** 60% 알림, 80% 새 루프 작업 중지, 95% 새 작업 중지, 100% 호출 거부(§8.9 규칙 5). `usageGate()` 하나로 DS-11이 묻는다.
3. **모델 등급과 토큰 측정:** 등급(`small`·`standard`·`frontier`)을 설정 파일의 모델 ID로 바꾸고, 작업별 토큰을 기록해 주간 지표를 만든다.

## 2. 맥락

- 리더도 같은 구독 한도를 쓴다. 그래서 80%에서 루프를 멈추고 남은 20%는 리더 직접 사용 몫이다(§8.9).
- 여러 세션의 값이 섞이면 오래된 값이 새 값을 덮어쓴 일이 있었다(93% → 81%, §8.9 규칙 3). 그래서 창 안 최댓값을 쓴다(R-16).
- Pro 요금제에서 Claude Code의 Opus 사용 몫은 문서에 없다(§8.11.1 규칙 3). Phase 1에서 재고, 요금제 변경은 제안만 한다(Q-18).

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| 사용량 관측 경로와 `usage_observation` 표 | API 모드의 달러 원장 동작(`budget_entry`, O-05) — 별도 결정(§8.9 규칙 11) 때 |
| 단계 판정 `usageGate()` | 작업 선택 (DS-11) |
| 모델 등급 설정과 해석 | 역할 명세의 등급 값 (DS-21) |
| 작업별 토큰 기록, 작업 유형별 예산, 주간 지표 | 피드백 대장 기록 (DS-22, 여기서는 후보 전달) |
| 재무 모듈용 주간·월간 사용량 보고 | Dreaming 실행 (Phase 3, 여기서는 판정 함수만) |

## 4. 구조

```mermaid
flowchart LR
  SL[상태 줄 명령<br/>fw-usage-tap] -->|파일| OBS
  SE[stream-json<br/>한도 이벤트] -->|DS-12| OBS
  OBS[(usage_observation)] --> EFF[창별 최댓값<br/>신선도 확인]
  EFF --> GATE{usageGate}
  GATE --> ORCH[DS-11 틱]
  GATE --> NOTE[알림 outbox]
  USG[stream-json usage] -->|DS-12| TU[(token_usage)]
  TU --> MET[주간 지표<br/>KPI-08]
  TU --> OVER[예산 2배 초과<br/>피드백 후보]
```

## 5. 결정과 대안

### 5.1 사용량 관측 경로

| 경로 | 설명 | 상태 |
|---|---|---|
| A. 상태 줄 | Claude Code는 상태 줄 명령에 `rate_limits.five_hour`, `rate_limits.seven_day`(`used_percentage`, `resets_at`)가 든 JSON을 준다. 첫 응답 뒤, 구독 요금제에서만 나온다(§8.9 규칙 3). 인라인 설정의 `statusLine`에 `fw-usage-tap`을 등록한다. 이 명령은 받은 JSON에서 두 값만 골라 `$FW_RUN/usage/<세션 ID>.json`에 쓴다 | 문서 확인됨 |
| B. 스트림 이벤트 | `stream-json`에 한도 관련 이벤트가 있으면 DS-12가 `rate_limit` 표준 이벤트로 넘긴다 | 확인 필요(DS-12 OQ-01) |
| C. 리더 세션 | 리더의 대화형 Claude Code 설정에도 `fw-usage-tap`을 선택적으로 등록한다. 리더 사용분을 함께 볼 수 있다 | 선택 |

- **확인 필요(OQ-01, HC-22, W0-10):** `-p` 비대화형 실행에서 상태 줄 명령이 호출되는가. 호출되지 않으면 B가 주 경로이고, B도 없으면 C와 "실행 중 세션 없음 → 마지막 값 유지" 규칙으로 버틴다. 이 경우 10분 신선도 규칙 때문에 루프가 자주 멈출 수 있다. 측정 뒤 규칙을 조정한다.
- `fw-usage-tap`은 단일 빌드 파일이고 정책 배포본에 들어간다(DS-03과 같은 위치). 네트워크를 쓰지 않는다.

### 5.2 유효 사용률

```text
창 키 = (window, resets_at)
유효값(window) = 같은 창 키에서 관측된 used_percentage의 최댓값
관측 시각 = 그 창에서 가장 최근 관측의 observed_at
판정값 = max(유효값(five_hour), 유효값(seven_day))
```

- `resets_at`이 바뀌면 새 창이다. 이전 창의 최댓값은 쓰지 않는다.
- 마지막 관측이 10분보다 오래되면 `stale`이다. `stale`이면 새 작업을 시작하지 않는다(§8.9 규칙 4, PL-02). 실행 중 작업은 계속한다.

### 5.3 단계 판정

| 판정값 | 결과 `usageGate()` | 부수 동작 |
|---|---|---|
| < 60% | `open` | - |
| 60~79% | `open` | 창마다 1회 알림 |
| 80~94% | `no_new_loop` — 새 루프 작업 금지, 판단 작업과 리더 요청 작업은 허용 | 알림 |
| 95~99% | `no_new_tasks` — 실행 중 작업만 마무리 | 계획 `stopped(usage_95)`(DS-11) |
| ≥ 100% | `reject` — 호출 거부, 실행 중 작업도 `blocked` | 즉시 알림 |
| `stale` | `no_new_tasks` | 하루 요약에 관측 경로 점검 |

- 7일 한도가 2주 연속 소진되면 R0 작업을 멈추고, 다음 계획의 작업 크기를 줄이라는 피드백 후보를 만든다(§8.9 규칙 6).
- 판정 함수는 순수 함수다. 입력은 관측 목록과 현재 시각뿐이다.

### 5.4 모델 등급

```yaml
# config/models.yaml (R2 변경)
tiers:
  small:    { claude: "<Haiku 모델 ID>" }
  standard: { claude: "<Sonnet 모델 ID>" }
  frontier: { claude: "<Opus 모델 ID>" }
reviewers:
  second_vendor: [codex, gemini]   # §9.6.2 규칙 8
```

- 코드와 문서에 모델 ID를 쓰지 않는다. 등급만 쓴다(§8.9 규칙 9).
- 등급을 올리는 경우: `small`의 스키마 실패 2회 → `standard`. `standard`의 같은 실패 2회는 `frontier`로 올리지 않고 설계로 되돌린다(§8.9 규칙 8, §8.11.1 규칙 1). 이 판단은 DS-11이 하고, 이 문서는 해석 함수만 준다.
- 외부 모델로 코드를 보내기 전에 프로젝트의 데이터 정책이 그 공급자를 허용하는지 확인한다(§8.9 규칙 10). 정책은 서비스 매니페스트에 둔다(Phase 2). Phase 1은 Flywheel 저장소(공개)만 다루므로 허용으로 둔다.

### 5.5 토큰 측정 (§8.11.6)

- DS-12의 `usage` 표준 이벤트를 작업·실행·모델별로 `token_usage`에 쌓는다. 작업의 합은 이벤트 합과 같아야 한다(PL-07). 단계별 합은 `run.step_seq`(DS-12)로 묶어 보고한다. 어느 단계가 비싼지 보기 위해서다.
- 작업 유형별 기본 예산(토큰): `config/token-budgets.yaml`. 처음 값은 제안이고 4주 뒤 실제 분포의 중앙값 × 1.5로 조정한다.

| 작업 유형 | 기본 예산(제안) |
|---|---|
| 계획 작성(frontier) | 150,000 |
| 설계(ADR·Spec, frontier) | 120,000 |
| 구현(standard) | 200,000 |
| 리뷰(standard) | 60,000 |
| 요약·분류(small) | 20,000 |

- 예산의 2배를 넘은 작업은 피드백 후보로 DS-22에 넘긴다(§8.11.6 규칙 2). 작업을 멈추지는 않는다. 멈추는 것은 사용량 단계와 실행 시간·턴 상한이다.
- 주간 지표(§8.11.6 규칙 3): 병합 작업당 토큰(KPI-08), 재시도율, 리뷰 토큰 비중, 작업 시작 컨텍스트 크기, 모델별 사용 비중, 자동 압축 횟수(H-06 이벤트), 분석 작업의 탐색 토큰(코드 지도 사용 전·후).
- KPI-08의 반대 지표는 병합 뒤 결함률이다. 둘을 같은 표에 보인다.

### 5.6 남는 사용량 판정 (Phase 3 준비)

```ts
export function quotaWillBeLost(obs: Observation[], now: number): boolean;
// 5시간 창의 resets_at까지 30분 이하, 판정값 60% 미만, 실행 중 루프 작업 없음
```

Dreaming의 기회 실행(§10.4)이 쓴다. Phase 1에는 함수와 시험만 둔다.

### 5.7 처리량 측정 (Q-18)

- Phase 1 동안 주마다 "계획 작업 완료 수 ÷ 7일 사용률"과 "Opus 작업 1건당 5시간 사용률 증가"를 기록한다.
- 4주 연속 계획 작업의 50%를 사용량 때문에 끝내지 못하면, 요금제 변경 제안서를 만든다. 제안만 한다(Q-18, §8.9 규칙 11).

## 6. 데이터 모델

| 표 | 필드 |
|---|---|
| `usage_observation` | `id`, `source`(statusline·stream·leader), `session_id`, `window`(five_hour·seven_day), `used_percentage`(0~100 정수), `resets_at`, `observed_at` |
| `token_usage` | `id`, `task_id`, `run_id`, `model_tier`, `model_id`, `input`, `output`, `cache_read`, `cache_write`, `at` |
| `usage_alert` | `window`, `resets_at`, `level`(60·80·95·100), `sent_at` — 창마다 단계별 1회 |
| `budget_entry` | 부록 D.2. API 모드 전까지 쓰지 않는다 |

## 7. 인터페이스 시그니처

```ts
// packages/core-services/budget/src/usage.ts
export function recordObservation(o: ObservationInput): Result<void>;
export function effectiveUsage(obs: Observation[], now: number): { value: number; stale: boolean; window: string };
export type Gate = "open" | "no_new_loop" | "no_new_tasks" | "reject";
export function usageGate(obs: Observation[], now: number): Gate;              // 순수 함수
export function resolveModel(tier: "small" | "standard" | "frontier", vendor: "claude"): Result<string>;

// packages/core-services/budget/src/tokens.ts
export function recordUsage(e: UsageEvent, ctx: { taskId: string; runId: string; tier: string }): Result<void>;
export function weeklyMetrics(weekStart: number): Result<WeeklyTokenMetrics>;
export function overBudget(taskId: string): Result<{ over: boolean; ratio: number }>;

// tools/usage-tap/src/main.ts  (상태 줄 명령)
export function main(stdin: Readable, outDir: string): Promise<0>;              // 항상 0, 상태 줄에는 짧은 문자열만 출력
```

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 상태 줄 JSON에 `rate_limits` 없음(첫 응답 전, API 키 인증) | 기록하지 않음 |
| 관측 파일 형식 오류 | 무시, 개수 기록 |
| 관측 경로 전체가 24시간 없음 | 즉시 알림. 루프는 `stale` 규칙으로 이미 멈춰 있음 |
| `config/models.yaml`에 등급 없음 | 작업 시작 거부 `FW-E-POLICY` |

## 9. 보안 고려

1. `fw-usage-tap`은 Claude 프로세스가 부르는 명령이다. `fw-agent`로 돌고 관측 파일만 쓴다. 관측 파일은 위조될 수 있다. 위조로 낮은 값을 쓰면 루프가 한도를 넘을 수 있다. 그래서 같은 창에서 최댓값을 쓰고, 여러 경로(A·B·C)의 최댓값을 함께 쓴다. 높은 값 위조는 루프를 멈출 뿐이다.
2. 구독 약관의 "일반적인 개인 사용" 범위를 지키기 위해 루프는 계획 단위로만 돈다. 상시 실행은 없다(§8.9 규칙 13, R-24).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| PL-01 | 판정값 59, 60, 80, 95, 100 | `open`, `open`+알림, `no_new_loop`, `no_new_tasks`, `reject` |
| PL-02 | 마지막 관측 11분 전 | `no_new_tasks`. 같은 창에 93과 81 관측 → 93 사용 |
| PL-07 | 가짜 스트림 이벤트 50개 | `token_usage` 합 = 이벤트 합 |
| 추가-1 | `resets_at`이 바뀐 새 창의 첫 관측 20 | 이전 창 최댓값을 쓰지 않음 |
| 추가-2 | 5시간 40%, 7일 85% | `no_new_loop`(높은 쪽) |
| 추가-3 | 7일 소진 2주 연속 | R0 중지, 피드백 후보 |
| 추가-4 | 예산 2.3배 작업 | 피드백 후보, 작업은 계속 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/core-services/budget/src/{usage,gate,models,tokens,metrics,quota}.ts` | 예산 라우터 |
| `tools/usage-tap/src/main.ts` | 상태 줄 명령 |
| `config/models.yaml`, `config/token-budgets.yaml` | 설정(R2) |
| `packages/db/migrations/00xx_usage.sql` | 표 |
| `packages/core-services/budget/test/**` | 본문 10절 |

**허용 디렉터리:** `packages/core-services/budget/`, `tools/usage-tap/`, `config/`, `packages/db/migrations/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 관측 표와 유효값 | → 검증: PL-02, 추가-1·2 |
| 2. `usageGate`와 알림 | → 검증: PL-01 |
| 3. `fw-usage-tap`과 실측 | → 검증: 대화형·`-p` 각각 관측 파일이 생기는지(OQ-01) |
| 4. 모델 등급 해석 | → 검증: 등급 없음 거부 |
| 5. 토큰 기록과 지표 | → 검증: PL-07, 추가-4, 주간 지표 표 |

## 13. 하지 말 것

1. 모델 ID를 코드와 문서에 쓰지 않는다.
2. 오래된 관측값으로 새 작업을 시작하지 않는다.
3. 토큰 예산 초과로 실행 중 작업을 멈추지 않는다(지표용).
4. 요금제 변경을 자동으로 하지 않는다.

## 14. 결과

- **얻는 것:** 리더 몫 20%를 지키면서 남는 한도에서 루프를 돌린다. 모델별 사용과 작업당 토큰이 보인다.
- **대가:** 관측 경로가 Claude Code 내부 동작(상태 줄, 스트림)에 기대므로 버전마다 다시 확인해야 한다.
- **다시 검토할 조건:** API 모드를 도입할 때(달러 원장 사용), 관측 경로가 바뀔 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | `-p` 실행에서 상태 줄 명령이 호출되는가? | 고정 버전 실측(HC-22) | W0-10 |
| OQ-02 | 작업 유형별 기본 예산이 실제와 맞는가? | 4주 분포 | Phase 1 뒤 |

# DS-24 알림과 지표

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §2.3, §8.10 규칙 4·5, §9.5.1 규칙 4, §16.1, §16.7, 부록 E.5(PL-15) |
| 관련 결정 | D-17, D-28 |
| 작업 | W1-21 |
| 시험 | PL-15 |
| 선행 문서 | DS-10(이벤트, outbox), DS-16(사용량, 토큰 측정) |
| 후속 문서 | DS-11(자율 완료율 사용), DS-18(지표 표시), DS-25, Phase 2 대시보드 |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

알림과 지표는 같은 이벤트에서 나온다. 코어가 이벤트를 모아 지표를 계산하고, 규칙에 걸린 것만 Discord로 보낸다.

1. Discord 채널은 3개다: 즉시, 하루 요약, 기록. 채널마다 webhook이 따로 있다(§16.1 규칙 4).
2. 메시지는 요약, ID, 심각도만 담는다. 코드, 비밀값, 고객 데이터, 승인 토큰은 넣지 않는다.
3. 전송은 outbox(DS-10)가 한다. 실패하면 다시 보내고, 24시간 넘게 실패하면 하루 요약과 Console에 올린다.
4. 지표는 `state.db`의 표 2개에 저장한다: 원값(`metric_sample`)과 일 집계(`metric_daily`).
5. KPI 기준선은 Phase 1 설치 뒤 4주 동안 잰다. 잰 값은 고정하고, 그 뒤 목표를 정한다(§2.3).

## 2. 맥락

- 계획서는 Discord 채널 구분, 내용 제한, 지표 이름(§16.1)과 KPI(§2.3, §16.7)를 정했다. 저장 위치, 계산 방법, 전송 실패 처리는 없었다.
- DS-11의 루프 자동 정지는 "자율 완료율"을 쓴다. 이 값의 정의가 필요하다.
- 리더는 실시간으로 보지 않는다. 즉시 알림은 적어야 한다(§8.10 규칙 5).

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| Discord 전송기, 채널, 메시지 형식, 속도 제한, 실패 처리 | 승인 흐름 (DS-04, DS-10) |
| 알림 규칙(§16.1 표), 조용한 시간 | 하루 요약 내용의 집계 (DS-11 본문 5.9절) |
| 지표 표, 계산 시점, 자율 완료율 정의 | 토큰 측정 자체 (DS-16) |
| KPI 기준선 측정과 고정 | 대시보드 화면 (Phase 2) |

## 4. 구조

```mermaid
flowchart LR
  EV[(event)] --> AGG[지표 계산<br/>1분, 매일 00:10]
  AGG --> MS[(metric_sample)]
  AGG --> MD[(metric_daily)]
  MS --> RULE{알림 규칙<br/>§16.1}
  RULE -->|걸림| OB[(outbox<br/>notify.discord)]
  DIG[하루 요약<br/>DS-11] --> OB
  OB --> RED[가림 검사]
  RED --> D1[즉시 채널]
  RED --> D2[요약 채널]
  RED --> D3[기록 채널]
  MD --> KPI[(kpi_baseline)]
```

## 5. 결정과 대안

### 5.1 채널과 보낼 것

| 채널 | 보낼 것 | 시간 |
|---|---|---|
| 즉시 | SEV1, `fw freeze`, 루프 자동 정지, 새 결정 요청, 승인 요청(DS-10 Gateway), 서비스 반복 실패(5분에 3회), 백업 26시간 초과, Hook fail-open | 바로. 조용한 시간에는 SEV1과 `freeze`만 |
| 하루 요약 | DS-11 본문 5.9절의 하루 요약, 조용한 시간에 미룬 즉시 알림 | 매일 09:00(Asia/Seoul) |
| 기록 | 이벤트 해시 사슬의 일별 끝 해시(DS-10), 설치·업그레이드·정책 배포 기록 | 매일 00:00, 발생 때 |

- 조용한 시간은 23:00~07:00(설정값)이다. 그 사이의 즉시 알림은 SEV1과 `freeze`만 보낸다. 나머지는 07:00에 한 메시지로 묶는다(§16.1 규칙 1).
- 승인 요청도 조용한 시간에는 미룬다. 단, 만료가 07:00 전에 오는 승인 요청은 바로 보낸다.
- 승인 요청 알림은 승인 ID와 승인 페이지 주소(`http://localhost:7710/a/<id>`)만 보낸다. 토큰은 없다(§9.5.1 규칙 4).

### 5.2 메시지 형식

```text
[SEV2][loop_stop] plan pln_01J… stopped: blocked_3
tasks: tsk_01J…, tsk_01J…, tsk_01J…
fw plan status pln_01J…
```

1. 첫 줄은 `[심각도][종류] 대상 ID와 한 줄 요약`이다. 200자를 넘지 않는다.
2. 둘째 줄부터는 관련 ID와 다음에 칠 명령만 둔다. 전체 10줄 이하다.
3. 내용은 코어가 정한 틀에 값만 넣는다. AI가 쓴 문장은 넣지 않는다. 하루 요약의 문장 요약(DS-11)만 예외이고, 가림 검사를 거친다.
4. 보내기 전에 가림 검사를 한다: 비밀값 형식(토큰, 키, URL의 비밀 부분), 전화번호, 이메일. 걸리면 그 부분을 `[가림]`으로 바꾸고 이벤트를 남긴다.
5. Discord의 멘션(`@everyone`, `@here`)과 링크 미리보기를 끈다(`allowed_mentions: {parse: []}`, `flags: SUPPRESS_EMBEDS`).

### 5.3 전송과 실패

1. outbox 종류 `notify.discord`가 보낸다. 멱등 키는 이벤트 ID와 채널이다.
2. 채널마다 분당 20건으로 제한한다. 넘으면 묶어서 한 메시지로 보낸다.
3. HTTP 429는 `retry_after`를 지킨다. 5xx와 연결 오류는 1, 2, 4, … 분 간격으로 다시 보낸다(최대 60분 간격).
4. 24시간 넘게 실패하면 `dead`로 두고, 하루 요약과 Console 진행 화면에 "알림 전달 실패"를 올린다. `fw_outbox_oldest_seconds`가 600을 넘으면 그 자체도 즉시 알림 대상이다(§16.1). 즉시 채널이 죽었으면 요약 채널로 한 번 보낸다.
5. webhook URL은 비밀값이다(§5.5.5 규칙 4). 리더 홈에 `age`로 암호화해 둔다. 로그에는 채널 이름만 남긴다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| Discord 봇 | 토큰 권한이 넓고, 버튼·답장을 승인 수단으로 오해하기 쉽다(§9.5.1 규칙 4) |
| 이메일 | 휴대폰 즉시 수신이 늦고 설정이 무겁다(D-17) |

### 5.4 지표 저장

1. 코어의 지표 작업이 1분마다 새 이벤트를 읽어 `metric_sample`에 쓴다. 계수기(`*_total`)는 증가분, 게이지는 현재값이다.
2. 매일 00:10에 전날 값을 `metric_daily`로 집계한다. 원값은 90일 보존한다. 일 집계는 지우지 않는다.
3. 알림 규칙은 원값에 1분마다 적용한다. 규칙은 `config/alerts.yaml`에 두고, §16.1의 표가 초판이다.
4. Console과 `fw metrics show <이름>`이 읽는다. 외부 지표 서버(Prometheus 등)는 Phase 1에 쓰지 않는다.

| 지표 | 계산 | 출처 |
|---|---|---|
| `fw_hook_fail_open_total` | Hook fail-open 이벤트 수 | DS-03 |
| `fw_policy_deny_total` | 정책 거부 이벤트 수 | DS-03 |
| `fw_budget_ratio` | 유효 사용률 | DS-16 |
| `fw_approval_pending_age` | 대기 승인의 경과 비율 | DS-10 |
| `fw_backup_age_hours` | 마지막 대기 폴더 백업 경과 시간 | DS-19 |
| `fw_outbox_oldest_seconds` | 가장 오래된 `pending` 행의 나이 | DS-10 |
| `fw_auto_merge_total` | 자동 병합 수 | DS-14 |
| `fw_autonomous_completion` | 본문 5.5절 | 이 문서 |
| `fw_tokens_per_merged_task` | KPI-08 | DS-16(Phase 2의 W1-18) |

### 5.5 자율 완료율

**정의:** 끝 상태에 간 작업 중, 리더 개입 없이 `done`에 간 작업의 비율이다(§16.7 "자율 완료").

- 리더 개입: 결정 요청, 리더의 수동 병합 확인(Phase 1 게이트 전 제외), 리더의 수정 요청·거절(DS-22 `leader` 출처), `blocked` 뒤 리더 재개.
- 분모: 같은 기간에 `done`, `failed`, `cancelled`로 간 계획 작업. 산출물 작업은 승인이 원래 개입이므로 뺀다.
- DS-11의 자동 정지는 "최근 10개가 직전 10개보다 20%p 이상 낮음"을 이 값으로 판정한다.
- 반대 지표는 게이트 우회 수다(§16.7). 함께 표시한다.

### 5.6 KPI 기준선

1. Phase 1 설치를 마친 날부터 4주를 기준선 기간으로 둔다.
2. Phase 1에서 잴 수 있는 KPI만 잰다: KPI-01(요청 → PRD 승인 시간, Flywheel 자신의 기능으로 대신 잰다), KPI-04, KPI-06, KPI-07. 나머지는 Phase 2 이후다. KPI-08은 토큰 측정(W1-18)과 함께 Phase 2로 옮겼다(계획서 부록 F.1 규칙 13).
   KPI-07은 근사값이다(D-28). 계획 하나에 묶인 승인의 `decided_at − viewed_at`(DS-04)과 결정 화면에 머문 시간(DS-18)을 더한다. 화면 하나에 30분이 넘으면 30분으로 자른다(자리를 비운 시간). 정확한 값은 Phase 2의 `leader_time`부터다.
3. 기간이 끝나면 `kpi_baseline`에 값, 기간, 계산 방법, 표본 수를 쓰고 고정한다. 다시 쓰지 않는다. 방법이 바뀌면 새 행을 더한다.
4. 표본이 10개 미만이면 "표본 부족"으로 기록하고 기간을 4주 늘린다.
5. 목표값은 기준선을 보고 리더가 정한다. 계획서 §2.3의 제안값을 바꾸는 것은 결정 기록(§23)에 남긴다.

## 6. 데이터 모델

| 표 | 필드 | 설명 |
|---|---|---|
| `metric_sample` | `name`, `labels_json`, `value`(실수 대신 정수 ×1000), `at` | 90일 보존. `(name, labels_json, at)` 고유 |
| `metric_daily` | `name`, `labels_json`, `day`(YYYY-MM-DD, Asia/Seoul), `value`, `samples` | 지우지 않는다 |
| `kpi_baseline` | `kpi_id`, `value`, `window_start`, `window_end`, `method`, `samples`, `status`(ok·insufficient), `recorded_at` | 추가만 한다 |
| `notify_channel` | `id`(immediate·digest·log), `secret_ref`, `quiet_start`, `quiet_end`, `rate_per_min` | 설정 |

- 값은 정수로 저장한다(×1000). JSON 계약의 소수 금지 규칙(부록 D 머리말)과 맞춘다.

## 7. 인터페이스 시그니처

```ts
// packages/core/src/notify/discord.ts
export function renderMessage(ev: NotifyEvent): Result<DiscordMessage>;           // 순수 함수
export function redact(text: string): { text: string; hits: RedactHit[] };       // 순수 함수
export function send(msg: DiscordMessage, channel: ChannelId): Promise<SendOutcome>;

// packages/core/src/metrics/index.ts
export function collect(since: EventSeq): Result<MetricSample[]>;
export function rollupDaily(day: string): Result<void>;
export function autonomousCompletion(window: TaskWindow): Ratio;                  // 순수 함수
export function evaluateAlerts(samples: MetricSample[], rules: AlertRule[]): NotifyEvent[]; // 순수 함수
export function recordBaseline(kpi: KpiId, window: DateRange): Result<KpiBaseline>;
```

명령: `fw metrics show <이름> [--days N]`, `fw notify test <채널>`, `fw kpi baseline status|record`.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| webhook 401·404 | 그 채널 `dead`, 다른 채널로 1회 알림, `fw doctor` 실패 |
| 429 | `retry_after` 대기 |
| 가림 검사에 걸림 | 가린 메시지 전송, 이벤트 기록 |
| 지표 작업 예외 | 그 주기를 건너뛰고 이벤트 기록. 3회 연속이면 즉시 알림 |
| 기준선 표본 부족 | `insufficient`로 기록, 기간 연장 |

## 9. 보안 고려

1. Discord 메시지는 승인 수단이 아니다. 버튼과 답장을 읽지 않는다(§9.5.1 규칙 4).
2. 메시지 내용은 코어 틀과 값만 쓴다. 에이전트가 만든 문자열은 넣지 않는다(하루 요약 문장 예외, 가림 검사).
3. webhook URL은 리더 사용자만 읽는다. `fw-agent`는 읽지 못한다(DS-23 추가-3).
4. 알림 규칙 파일(`config/alerts.yaml`)은 `config/**`이므로 자기 수정 경계다(DS-11 본문 5.5절).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| PL-15 | 루프 정지 이벤트, 시험 webhook 서버 / 서버가 5분 동안 503 / 하루 지난 뒤 집계 | 1분 안 도착 / 복구 뒤 1회 도착(중복 없음) / `metric_daily` 행 생성 |
| 추가-1 | 01:00에 결정 요청, 01:00에 SEV1 | 결정 요청은 07:00 묶음, SEV1은 바로 |
| 추가-2 | 메시지 값에 GitHub 토큰 형식 문자열, `@everyone` | `[가림]`, 멘션 없음 |
| 추가-3 | 1분에 50건 | 20건 + 묶음 1건 |
| 추가-4 | 작업 20개(개입 5개, 산출물 작업 3개 포함) | 자율 완료율 = 개입 없는 계획 작업 ÷ 계획 작업 17개 |
| 추가-5 | 기준선 기간에 표본 6개 | `insufficient`, 기간 4주 연장 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/core/src/notify/**` | Discord 전송기, 가림, 메시지 틀 |
| `packages/core/src/metrics/**` | 지표 수집, 집계, 알림 규칙, 자율 완료율, 기준선 |
| `packages/db/migrations/00xx_metrics.sql` | 본문 6절 표 |
| `config/alerts.yaml` | 알림 규칙 초판 |
| `apps/cli/src/metrics/**`, `apps/cli/src/notify/**` | 명령 |
| `packages/core/test/{notify,metrics}/**` | 본문 10절 |

**허용 디렉터리:** `packages/core/src/notify/`, `packages/core/src/metrics/`, `packages/db/migrations/`, `apps/cli/src/metrics/`, `apps/cli/src/notify/`, `packages/core/test/`.

자기 수정 변경 목록(`self_mod_paths`): `config/alerts.yaml`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 메시지 틀과 가림 | → 검증: 추가-2, 틀마다 200자 이하 |
| 2. outbox 전송, 속도 제한, 재시도 | → 검증: PL-15(전송 부분), 추가-3 |
| 3. 조용한 시간 | → 검증: 추가-1 |
| 4. 지표 수집과 일 집계 | → 검증: PL-15(집계 부분), DB 집계와 같은 값 |
| 5. 자율 완료율, 알림 규칙 | → 검증: 추가-4, §16.1 표의 규칙마다 1건 |
| 6. KPI 기준선 | → 검증: 추가-5 |

## 13. 하지 말 것

1. Discord 메시지에 승인 버튼, 토큰, 코드, 고객 데이터를 넣지 않는다.
2. 에이전트 출력을 그대로 메시지에 넣지 않는다.
3. 기준선 값을 고쳐 쓰지 않는다. 새 행을 더한다.
4. 승격된 지식의 "양"을 목표 지표로 쓰지 않는다(§2.3).

## 14. 결과

- **얻는 것:** 알림과 지표가 같은 이벤트에서 나오므로 서로 어긋나지 않는다. KPI 목표를 추측이 아닌 기준선으로 정한다.
- **대가:** Discord가 막히면 즉시 알림이 늦는다. 요약 채널과 Console로 보완한다.
- **다시 검토할 조건:** 즉시 알림이 하루 5건을 넘을 때, 다른 사람이 함께 일하게 될 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 조용한 시간에 결정 요청을 미루면 계획 진행이 얼마나 늦어지는가? | 4주 기록에서 결정 대기 시간 비교 | Phase 1 뒤 |
| OQ-02 | 자율 완료율의 "리더 개입"에 표본 감사(§9.6.3)의 지적을 넣을 것인가? | 첫 4주 표본 감사 결과 | Phase 1 뒤 |

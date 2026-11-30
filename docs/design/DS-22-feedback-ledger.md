# DS-22 피드백 대장

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §9.2, §9.7, §8.11.6 규칙 2, §16.6 규칙 4, D-12 |
| 관련 결정 | D-12 |
| 작업 | W1-13(피드백 대장, 메이커 수정·거절 기록). Phase 3의 W3-3(효과 확인, 반복 감지) |
| 시험 | FL-01~03, FL-05, FL-06. FL-04·FL-07은 Phase 3 |
| 선행 문서 | DS-10. 비밀 검사는 DS-15를 쓴다 |
| 후속 문서 | DS-11(대장 항목에서 작업 만들기), DS-18(진행 화면의 피드백 입력) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

모든 층의 피드백을 `state.db`의 `feedback` 표 하나에 모은다(§9.7). Phase 1은 표와 출처 4종을 만든다: 회고, 리뷰 지적, 검증 실패, 메이커 수정·거절(§9.7.3 규칙 11). 같은 원인은 새 항목이 아니라 반복 횟수를 올린다. 작업을 만들려면 성공 신호와 확인 날짜가 있어야 한다.

Phase 0~1의 `work/feedback.jsonl`(DS-02 본문 5.10절)은 W1-13에서 이 표로 옮긴다.

## 2. 맥락

- 피드백 루프가 흩어져 결과가 모이지 않았고, 고친 뒤 효과를 확인하지 않았다(D-12).
- 대장 관리는 주 15분이다. 2주 연속 넘으면 합치기·버리기 규칙을 더한다(§9.7.3 규칙 9).
- 대장에는 고객 개인정보와 비밀을 넣지 않는다. 출처는 참조 ID로만 가리킨다(§9.7.3 규칙 7).
- 메이커 수정·거절 기록은 메이커를 평가하는 데 쓰지 않는다(§9.7.3 규칙 8).

## 3. 범위

| 범위 안 (Phase 1) | 범위 밖 |
|---|---|
| `feedback` 표, 상태 전이, 우선순위 | 효과 확인 자동화, 반복 감지 자동화 (Phase 3) |
| 출처 4종의 자동 기록 | 사고, 고객 문의, 결정 검토, 지표 경고 출처 (Phase 3) |
| 원인 키와 중복 합치기 | 대장 항목의 자동 작업 생성(메이커가 계획에 넣는다) |
| 메이커 수정·거절 3회 → 지식 후보 | |
| `fw feedback` 명령, 주간 목록 | |
| `work/feedback.jsonl` 이전 | |

## 4. 구조

```mermaid
flowchart LR
  R1[회고 retro.md] --> IN[기록기]
  R2[리뷰 지적<br/>수정·반박 모두] --> IN
  R3[검증 실패<br/>같은 원인 2회+] --> IN
  R4[메이커 수정·거절] --> IN
  IN --> SCAN{비밀·개인정보 검사}
  SCAN --> KEY{원인 키 일치?}
  KEY -->|예| REP[반복 +1, 참조 추가]
  KEY -->|아니오| NEW[(새 항목 open)]
  NEW & REP --> RANK[우선순위<br/>영향 × 반복]
  RANK --> WEEK[주간 목록]
  R4 -->|같은 유형 3회| MEM[지식 후보<br/>DS-15]
```

## 5. 결정과 대안

### 5.1 출처별 기록 규칙 (§9.7.1)

| 출처 | 언제 기록 | 원인 키 |
|---|---|---|
| 회고 | `retro.md`의 "개선 후보" 항목마다 | 회고 작성 때 고른 분류 + 대상(모듈 ID 또는 경로 접두) + 짧은 원인 태그(통제 어휘) |
| 리뷰 지적 | 수정된 지적과 반박된 지적 모두 | `review:<severity>:<claim 분류>:<파일 경로 접두>` |
| 검증 실패 | 같은 원인으로 2회 이상 실패 | `verify:<명령 ID>:<오류 서명 해시>` — 오류 서명은 실패 시험 이름 + 오류 첫 줄에서 숫자·경로를 지운 문자열 |
| 메이커 수정·거절 | 설계 확인 거절, 병합 전 변경 요청, AI 초안 수정, 범위 축소 | `maker:<유형>:<대상 종류>` |

- 원인 태그 통제 어휘는 `config/feedback-causes.yaml`에 둔다. 예: `spec-ambiguous`, `test-missing`, `scope-creep`, `tool-misuse`, `context-missing`, `flaky-test`. 어휘에 없는 원인은 `other:<짧은 문구>`이고, 주간 검토 때 어휘로 옮긴다.
- 원인 키가 같은 열린 항목이 있으면 새 항목을 만들지 않는다. `repeat`를 올리고 참조를 더한다(§9.7.3 규칙 1, FL-02).

| 대안 | 채택하지 않은 이유 |
|---|---|
| 모델이 "같은 원인"을 판정 | 결과가 흔들리고 사용량을 쓴다. Phase 3에서 반복 감지를 보조로 검토한다 |
| 문장 유사도로 합치기 | 다른 원인을 합치는 오류가 크다 |

### 5.2 필드 (§9.7.2)

| 필드 | 형식 |
|---|---|
| `id` | `FB-<번호>` |
| `source`, `refs_json` | 출처 종류, 참조 ID(작업, 사고, 결정, PR) |
| `cause_key` | 본문 5.1절 |
| `category` | product·platform·harness·knowledge·operations |
| `impact` | 1 낮음, 2 보통, 3 높음 |
| `repeat` | 1 이상 |
| `status` | open·in_progress·checking·closed·dropped |
| `success_signal`, `check_date` | `in_progress`로 가려면 둘 다 필요(FL-03) |
| `outcome_json` | 효과, 근거, 종료 이유 |
| `reopen_count` | 0~3 |
| `summary` | 한두 문장, 500자 이하. 비밀·개인정보 검사 통과 필수 |

### 5.3 상태와 규칙 (§9.7.3)

| 전이 | 조건 |
|---|---|
| `open → in_progress` | `success_signal`, `check_date`(2~4주 뒤) 있음. 작업 또는 계획 참조가 생김 |
| `in_progress → checking` | 관련 작업이 끝남 |
| `checking → closed` | 확인 날짜에 원인이 다시 안 나왔고 성공 신호가 움직임. 또는 "측정 불가"를 명시하고 닫음(추측으로 성공 기록 금지) |
| `checking → open` | 효과 없음. `reopen_count + 1`. 3회 넘으면 메이커가 방향을 검토(결정 요청) |
| `open → dropped` | 이유 필수. 같은 원인이 다시 오면 다시 연다 |

- 우선순위: 사고와 보안은 순위와 관계없이 바로 처리한다. 나머지는 `impact × repeat` 내림차순, 같으면 오래된 순. 9 이상은 다음 주 계획 후보로 표시한다(§9.7.3 규칙 2, 제안값).
- 메이커 수정·거절: 무엇이 왜 바뀌었는지 한두 문장. 메이커가 이유를 안 쓰면 AI가 초안을 쓰고(`small` 등급), 메이커가 고친다. 같은 원인 키로 3회가 되면 DS-15에 지식 후보(`candidate`)만 만든다. 실행 규칙은 자동으로 바뀌지 않는다(§9.7.3 규칙 8, FL-05).
- 예산 2배 초과 작업(DS-16)은 `harness` 분류의 후보로 들어온다. 영향 1로 시작한다.

### 5.4 주간 목록

- 매주 금요일 표본 감사(§9.6.3)와 같은 날, `fw feedback weekly`가 목록을 만든다: 새 항목 분류, 상위 10개 순위, 확인 날짜가 지난 항목(Phase 3 FL-04에서 자동화), 합치기 후보(같은 원인 태그·같은 대상).
- 소요 시간을 `maker_time`(Phase 2) 전까지는 이벤트로 기록한다. 15분을 2주 연속 넘으면 하루 요약에 "대장 규칙 조정 필요"를 띄운다.

### 5.5 이전 (`work/feedback.jsonl` → 표)

- W1-13에서 한 번 실행한다. 각 줄을 스키마로 검사하고 비밀 검사를 거쳐 넣는다. `id`는 그대로 둔다. 원인 키가 없는 줄은 `other:`로 넣는다.
- 이전 뒤 `fwb retro`는 `fw feedback add`를 부르도록 바꾼다.

## 6. 데이터 모델

```sql
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,                 -- FB-0001
  source TEXT NOT NULL CHECK (source IN ('retro','review','verify','maker','budget','incident','inquiry','decision','metric')),
  refs_json TEXT NOT NULL,
  cause_key TEXT NOT NULL,
  category TEXT NOT NULL,
  impact INTEGER NOT NULL CHECK (impact BETWEEN 1 AND 3),
  repeat INTEGER NOT NULL DEFAULT 1 CHECK (repeat >= 1),
  status TEXT NOT NULL,
  success_signal TEXT, check_date INTEGER,
  outcome_json TEXT, reopen_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL CHECK (length(summary) <= 500),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX feedback_open_cause ON feedback(cause_key) WHERE status IN ('open','in_progress','checking');
```

- 트리거: `in_progress`로 바꿀 때 `success_signal`과 `check_date`가 없으면 거부(FL-03). `dropped`로 바꿀 때 `outcome_json`의 이유가 없으면 거부.

## 7. 인터페이스 시그니처

```ts
// packages/feedback/src/index.ts
export function record(input: FeedbackInput): Result<{ id: string; merged: boolean }>;   // 원인 키로 합치기
export function causeKey(input: FeedbackInput): string;                                   // 순수 함수
export function transition(id: string, to: FeedbackStatus, data: TransitionData): Result<void>;
export function rank(items: Feedback[]): Feedback[];                                       // 순수 함수
export function weekly(now: number): Result<WeeklyFeedbackList>;
export function migrateJsonl(path: string): Result<{ imported: number; rejected: number }>;
```

CLI: `fw feedback add|list|show|start|check|close|drop|weekly|migrate`.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 요약에 비밀·개인정보 적중 | 저장 거부. 참조 ID만으로 다시 쓰라고 안내 |
| 성공 신호 없이 `start` | 거부 |
| 원인 태그가 어휘에 없음 | `other:`로 저장, 주간 목록에 표시 |
| 이전 중 잘못된 줄 | 그 줄만 거부하고 목록 출력 |

## 9. 보안 고려

1. 요약은 모델이 쓸 수 있으므로 저장 전 검사를 거친다(FL-06).
2. 메이커 수정 기록에서 실행 규칙이 자동으로 바뀌지 않는다. 지식 후보는 승격 절차(DS-15, D-03)를 거친다.
3. 대장은 `state.db`에 있다. 공개 저장소에 내보내지 않는다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| FL-01 | Phase 1 설치 | `feedback` 표와 출처 4종의 기록 경로가 동작 |
| FL-02 | 같은 시험이 같은 오류로 3번 실패 | 항목 1개, `repeat=2`(2회째부터 기록이므로) 이후 증가 |
| FL-03 | 성공 신호 없이 `in_progress` | 거부 |
| FL-05 | 같은 유형 메이커 수정 3회 | 지식 후보 1건, 실행 규칙 변화 없음 |
| FL-06 | 요약에 전화번호, API 키 | 거부 |
| 추가-1 | 영향 3·반복 3, 영향 2·반복 2, 보안 항목 영향 1 | 보안 항목이 맨 위, 다음 9, 4 |
| 추가-2 | 효과 없음으로 4번째 재개 | 결정 요청 생성 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/feedback/src/{record,cause,transition,rank,weekly,migrate}.ts` | 대장 |
| `packages/db/migrations/00xx_feedback.sql` | 표, 트리거 |
| `config/feedback-causes.yaml` | 원인 태그 어휘 |
| `apps/cli/src/feedback/**` | 명령 |
| `tools/fwb/src/feedback.ts` | `fwb retro`가 `fw feedback add`를 부르도록 수정(이전 뒤) |
| `packages/feedback/test/**` | 본문 10절 |

**허용 디렉터리:** `packages/feedback/`, `packages/db/migrations/`, `config/`, `apps/cli/src/feedback/`, `tools/fwb/src/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 표와 트리거 | → 검증: FL-03 |
| 2. 원인 키와 합치기 | → 검증: FL-02 |
| 3. 출처 4종 연결(회고, 리뷰, 검증, 메이커) | → 검증: FL-01 |
| 4. 검사와 지식 후보 | → 검증: FL-05, FL-06 |
| 5. 순위와 주간 목록 | → 검증: 추가-1 |
| 6. 이전 | → 검증: `work/feedback.jsonl` 전체 이전, 거부 목록 |

## 13. 하지 말 것

1. 같은 원인으로 새 항목을 만들지 않는다.
2. 효과를 추측으로 기록하지 않는다.
3. 대장에 원문(고객 문의, 로그, 비밀)을 넣지 않는다.
4. 메이커 수정 기록으로 규칙을 자동으로 바꾸거나 메이커를 평가하지 않는다.

## 14. 결과

- **얻는 것:** 흩어진 피드백이 한곳에 모이고, 반복되는 원인이 순위로 드러난다. 고친 뒤 효과를 확인할 틀이 생긴다.
- **대가:** 원인 태그를 고르는 수고, 주 15분의 검토.
- **다시 검토할 조건:** 4주 뒤 우선순위 공식과 기준값 재설정(§9.7.3 규칙 12), 주 15분을 2주 연속 넘을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 원인 태그 어휘가 실제 원인의 80% 이상을 덮는가? | 4주 뒤 `other:` 비율 | Phase 1 뒤 |

# DS-11 Orchestrator, Workflow 실행, 계획 실행기

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §8.1, §8.2, §8.3, §8.5, §8.9, §8.10, §8.11, §8.12, §9.4, §14.6 규칙 8, 부록 D.1, D.2(`plan`, `decision_request`), D.8, E.5(X, PL-10) |
| 관련 결정 | D-06, D-11, D-23, D-24, D-27 |
| 작업 | W1-14, PR 24·25 |
| 시험 | X-01~07, X-09, X-11, X-12, PL-10 |
| 선행 문서 | DS-10. 컨텍스트 팩은 DS-20을 쓴다 |
| 후속 문서 | DS-12(세션 실행), DS-14(병합 실행), DS-21(모듈 Workflow) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Orchestrator는 `fw-core` 안의 결정론적 스케줄러다(§8.12). 다음 작업을 고를 때 모델을 부르지 않는다. Phase 1에서는 Project Orchestrator의 최소판인 **계획 실행기**를 만든다.

1. 승인된 계획의 기능마다 작업을 하나 만든다. Workflow 단계는 작업 안의 단계 기록이고, 작업 상태는 현재 단계의 종류로 정한다(§8.3 규칙 14·15, D-23).
2. 1초마다 한 번 "틱"을 돌며, 규칙대로 다음 작업 하나를 골라 실행한다. 구독 모드에서 동시 작업은 1개다(§8.7 규칙 6).
3. 결정 요청 조건 7가지와 루프 자동 정지 조건은 코드 규칙으로 판정한다. 승인된 설계가 미리 선언한 변경은 조건 1, 2, 6에서 뺀다(§8.10 규칙 11, D-24).
4. 판단이 필요한 일은 판단 작업으로 만든다. 문서를 만들어 승인받는 것(PRD, ADR·Spec, 계획, 결정 기록)은 **산출물 작업**이다. 산출물 작업은 만들고, 검사하고, 승인 관문을 지나, 그 승인으로 병합된다(§8.10 규칙 12). 승인이 필요 없는 글(회고, 하루 요약 문장)은 **보고 작업**이며 상태 머신 밖의 코어 작업으로 돈다.
5. 작업마다 진행 기록과 "판단:" 기록을 남긴다(§9.4 규칙 8·9).

## 2. 맥락

- 리더는 계획을 한 번 승인한다. 그 뒤 AI가 구현 → 검증 → 리뷰 → 병합 → 다음 작업을 반복한다(§8.10).
- 계획 상태 전이는 §8.10 규칙 10이 정했다. 결정 요청 조건은 §8.10의 7가지다.
- Phase 0~1 게이트 전에는 리더가 병합을 확인한다(§8.10 규칙 6). 계획 실행기는 Phase 1 게이트 통과 뒤 켠다. 그 전에는 같은 코드를 "병합 전 정지" 설정으로 시험한다.

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| `plan`, `decision_request` 표 | 세션 실행, 패치 가져오기, 검증 (DS-12) |
| 계획 생성·승인 요청·재개·취소 명령 | 리뷰 실행 (DS-13) |
| 작업 생성(기능마다 1개), 단계 진행, 산출물 작업, 진행 기록 | 병합 게이트와 실행 (DS-14) |
| 스케줄러 틱과 선택 규칙 | 사용량 판정 함수 (DS-16. 여기서는 호출만) |
| 결정 요청 판정, 루프 자동 정지, revert 연결 | 모듈 Workflow 내용 (DS-21) |
| 컨텍스트 팩 조립 | Platform Orchestrator (Phase 2) |
| 하루 요약 생성 | Discord 전송 자체 (DS-10 outbox) |

## 4. 구조

```mermaid
flowchart TB
  REQ[리더 요청<br/>fw request create] --> PRD[산출물 작업: PRD<br/>prd.approve]
  PRD --> ADR[산출물 작업: ADR·Spec<br/>design.approve]
  ADR --> PT[산출물 작업: 계획 파일<br/>plan.approve]
  PT --> PA[(plan: approved)]
  PA --> GEN[작업 생성<br/>기능마다 1개]
  GEN --> TICK{{틱: 다음 작업 선택}}
  TICK --> RUN[현재 단계 실행<br/>make·check·review·gate]
  RUN --> CHK[단계 기록, 상태 전이]
  CHK -->|다음 단계| TICK
  CHK -->|결정 요청 조건| DR[(decision_request)]
  DR -->|리더 답| TICK
  CHK -->|자동 정지 조건| ST[(plan: stopped)]
  ST -->|plan.resume| TICK
  TICK -->|모든 작업 끝| DONE["plan: done<br/>회고, 보고"]
```

산출물 작업 세 개는 각자의 승인이 실행 범위다(본문 5.10절). 리더는 요청할 때 시작 단계를 고를 수 있다. 예: 이미 승인된 설계가 있으면 계획 파일부터 시작한다.

## 5. 결정과 대안

### 5.1 계획 파일 (`plan.yaml`)

`fw plan create --file plan.yaml`로 넣는다. 스키마는 DS-05의 `plan.schema.json`이다.

```yaml
schema: 1
project: flywheel
goal: "Memory 검색과 인계를 만든다"
caps: { wall_hours: 20, usage_percent: 60, tasks: 8 }     # 계획 상한
scope:
  allowed_paths: ["packages/memory/**", "apps/cli/src/memory/**"]
  max_risk: R2
  new_dependencies: allowed_if_checks_pass               # §5.5.1 새 의존성 규칙
features:
  - id: F1
    title: "FTS 검색"
    workflow: project.server/feature                     # 모듈 ID/Workflow ID
    risk: R1
    spec: docs/design/specs/mem-search.md               # §19.2 필수 항목
    design_ref: [apr_01J...]                             # 설계 승인 ID 목록(D-27). R2 기능은 필수. 결정 답 승인이 뒤에 더해진다
    change_scope: { modify: [...], create: [...], allowed_dirs: [...] }
    acceptance: [ { id: AC-1, given: "...", when: "...", then: "...", verify: { kind: test, ref: "packages/memory/test/search.test.ts" } } ]
    depends_on: []
  - id: F2
    ...
```

- 계획 생성 때 검사: 스키마, Spec 필수 항목(§19.2), 기능별 `change_scope`가 `scope.allowed_paths` 안인지, 기능 위험 등급이 `max_risk` 이하인지, Workflow가 Registry에 있고 `applies_to`에 맞는지(부록 D.8), R2 기능의 `design_ref`가 효력 있는 설계 승인인지(§8.10 규칙 13).
- `plan_hash`는 정규화한 계획의 SHA-256이다. `plan.approve` 페이로드에 들어간다(부록 D.3).

### 5.2 계획 상태

| 전이 | 조건 | 수행 |
|---|---|---|
| `draft → approved` | `plan.approve`가 Executor 검증을 통과(DS-14가 결과를 알림) | `approval_id` 기록 |
| `approved → running` | 첫 작업 시작 | 작업 생성(본문 5.3절) |
| `running → stopped` | 자동 정지 조건 또는 상한 소진(본문 5.6절) | `stop_reason` 기록, 즉시 알림 |
| `stopped → running` | `plan.resume` 승인. 상한 소진으로 멈춘 계획은 거부 | 남은 작업 재개 |
| `running → done` | 모든 작업이 끝 상태 | 회고 보고 작업 생성, 보고 |
| `draft·approved·running·stopped → cancelled` | `fw plan cancel` | 실행 중 작업은 `fw task stop` 규칙 |

- 승인 뒤 계획 내용은 바꿀 수 없다. 실행 전마다 저장된 `content_hash`와 다시 계산한 해시를 비교한다. 다르면 새 작업을 시작하지 않고 `stopped(plan_tampered)`다(X-03).
- 상태 전이는 DS-10의 전이 함수와 같은 방식(조건부 UPDATE, 이벤트, 트리거)이다.

### 5.3 작업 생성과 단계 진행

1. 기능마다 작업을 하나 만든다. 작업 ID는 결정적으로 정한다: `plan_id + feature_id`의 해시로 ULID 형식을 만든다. 같은 계획을 두 번 처리해도 작업이 두 벌 생기지 않는다.
2. 기능 사이 의존성은 `depends_on`을 따른다.
3. 각 작업은 `plan_id`, `feature_id`, `kind`, `workflow_id`, `step_id`(현재 단계), `risk`(기능 위험 등급), `change_scope`, `acceptance`를 가진다. 역할과 모델 등급은 단계마다 Workflow에서 읽는다.
4. Workflow를 펼칠 때 플랫폼 공통 단계를 덧붙인다. R1은 리뷰 1회다. R2는 리뷰 단계 뒤에 Codex 리뷰 단계를 붙이고, 강화 검사(§9.6.1)는 리뷰 앞의 검사 단계에 넣는다. 모듈 Workflow가 이것을 끌 수 없다(부록 D.8 규칙 2·6).
5. R0 기능은 다른 모듈 역할을 부르는 수용 단계(`acceptance`)와 그 뒤 검사 단계를 만들지 않는다(DS-21 본문 5.2절, 리더 결정).

단계가 끝날 때의 전이(§8.3 규칙 14·15):

| 현재 단계 | 작업 상태 | 단계가 끝나면 |
|---|---|---|
| `make` | `running` | 다음이 `make`면 상태는 그대로이고 단계 기록만 바뀐다. 다음이 `check`면 `running → verifying` |
| `check` | `verifying` | 통과: 다음이 `make`면 `verifying → running`, `review`면 `verifying → reviewing`, `gate`면 `reviewing`을 바로 통과한다("리뷰 없음" 기록). 실패: `on_fail` 대상 단계로 `verifying → ready`(시도 +1) |
| `review` | `reviewing` | 통과: 다음이 `review`면 상태는 그대로, `approval:<action>`이면 `reviewing → awaiting_approval`, `merge_gate`면 `reviewing → merging`. 중대 발견: `on_fail` 대상 단계로 `reviewing → ready`(라운드 +1) |
| `gate: approval:<action>` | `awaiting_approval` | 승인 소비 성공: `awaiting_approval → merging` |
| `gate: merge_gate` | `merging` | 병합 확인: `merging → done` |

- 단계마다 `task_step` 행을 하나 남긴다(시작·끝 시각, 시도, 세션 ID, 결과, 증거 위치). 작업 상태가 마지막 단계 기록의 종류와 다르면 전이 함수가 거부한다(X-11).
- `ready → running`은 현재 단계(`on_fail`로 돌아간 단계 포함)부터 시작한다.
- `blocked`에서 재개하면 `resume_state`와 현재 단계 기록이 맞는지 다시 검사한다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 단계마다 작업 1개(기능 × 단계) | 작업 수가 늘고, 같은 상태의 뜻이 단계마다 달라진다. 상태 머신의 진입 조건을 단계별로 다시 정해야 한다(D-23, 리더 결정) |
| 승인 때 모든 작업을 미리 `ready`로 | 의존성과 상한 확인이 어려워진다. 앞 기능이 끝날 때 의존 기능을 `ready`로 바꾼다 |

### 5.4 틱과 선택 규칙

틱마다 다음을 순서대로 확인한다. 하나라도 멈춤이면 새 작업을 시작하지 않는다.

1. `fw freeze` 상태가 아니다.
2. 사용량 단계(DS-16 `usageGate()`)가 새 작업을 허용한다. 80% 이상이면 새 루프 작업을 시작하지 않는다(§8.9).
3. 실행 중인 작업 수가 동시 상한(구독 모드 1) 미만이다.
4. `running` 계획이 있다.

후보 정렬(결정적):

| 순서 | 기준 |
|---|---|
| 1 | 대기열 등급: 사고 > 보안 > 기한 운영 > 일반 개발(§14.6 규칙 8) |
| 2 | 같은 서비스가 일반 슬롯을 3회 연속 썼으면 다른 서비스 우선(§14.6 규칙 8) |
| 3 | 산출물 작업(PRD, 설계, 계획, 결정 선택지) 먼저. 리더의 대기 시간을 줄인다 |
| 4 | 계획 안 기능 순서, 단계 순서 |
| 5 | 작업 ID |

- 고른 작업에 임대를 잡는다(DS-10). 실패하면 다음 후보로 간다.
- 무거운 Opus 설계 작업은 5시간 창의 앞부분에 둔다(§8.11.6 규칙 4). 구현: 5시간 창 사용률 50% 이상이면 `frontier` 작업의 우선순위를 산출물 작업 다음으로 내린다.

### 5.5 결정 요청 판정

코드 규칙으로 판정한다. AI의 자기 판단을 쓰지 않는다(§8.10).

| # | 조건 (§8.10) | 판정 방법 | 판정 시점 |
|---|---|---|---|
| 1 | 새 모듈, 모듈 경계 변경 | 변경 파일에 `modules/*/*/module.yaml` 생성·수정, `owns` 변경 | 검증 단계 |
| 2 | 데이터 모델·DB 스키마, 공개 API 변경 | 마이그레이션 파일 생성, 코드 지도(DS-20)의 공개 심볼 시그니처 변경 | 검증 단계 |
| 3 | 계획 밖 경로·위험 등급·새 의존성(자동 검사 실패) | `change_scope` 대조(§8.10 규칙 7), 위험 재분류, 잠금 파일 diff + 의존성 검사(출시 7일, 라이선스, 취약점) | 검증 단계 |
| 4 | 요구사항 충돌, 수용 기준 변경 필요 | 역할 출력 봉투의 `open_questions[]`가 비어 있지 않음 | 작업 종료 |
| 5 | 반복 실패(수정 3회 초과) | 시도·리뷰 횟수 | 전이 때 |
| 6 | 정책·Hook·하네스·승인·병합 게이트 코드, 주입 계층 변경 | 자기 수정 경계 경로 목록 `config/self-modification-paths.yaml`(정본 목록: `policies/**`, `apps/hook-entry/**`, `packages/policy/**`, `packages/schemas/**`, `packages/approval-verify/**`, `packages/executor/**`, `tools/checks/**`, `tools/launch/**`, `tools/install/**`, `AGENTS.md`, `.github/workflows/**`, `config/**`) | 검증 단계 |
| 7 | 되돌릴 수 없는 외부 행동 | 작업이 L3 승인 종류를 제안함 | 제안 때 |

- 4번은 AI가 스스로 올리는 유일한 조건이다. 질문이 있으면 멈추는 쪽이 안전하므로 허용한다.
- 조건 1, 2, 6의 예외(§8.10 규칙 11, D-24): 승인된 설계가 미리 선언한 변경은 결정 요청이 아니다. 조건 1, 2는 변경 파일과 시그니처 diff가 그 기능 Spec의 변경 범위와 "구조" 절의 인터페이스 시그니처에 있는지 대조한다. 조건 6은 변경 경로가 소비된 `design.approve`의 `self_mod_paths` 안인지 대조한다. 선언 밖이면 결정 요청이다(X-12).
- 결정 요청은 그 작업만 `blocked`로 만든다. 독립 작업은 계속한다(§8.10 규칙 1, X-02).
- 결정 요청이 생기면 산출물 작업(`kind: decision`, 선택지 초안, `frontier`)을 만든다. 선택지는 `decision_request.options_json`과 결정 기록 초안(`docs/decisions/<id>.md`, ADR 양식)에 들어가고, 리더에게 Discord로 알린다(DS-24).
- 리더는 Console의 결정 화면(DS-18) 또는 `fw decision answer`로 답한다. 답은 `design.approve`(L3)로 서명한다(§8.10). 답이 소비되면 결정 기록을 확정해 병합하고(본문 5.10절), 작업을 `resume_state`로 되돌린다.

### 5.6 루프 자동 정지

| 조건 (§8.10 규칙 4) | 신호 | 동작 |
|---|---|---|
| `main` CI 실패 | GitHub check-run(outbox 폴링, 5분) | 계획 `stopped(main_ci)` |
| `blocked` 작업 3건 | 계획 안 `blocked` 수 | `stopped(blocked_3)` |
| 사용량 95% | DS-16 | `stopped(usage_95)` |
| 병합 뒤 결함 | 병합 뒤 `main`의 CI 실패, 리더 표본 감사의 결함 표시, 서비스 오류 신호 | `stopped(post_merge_defect)` + revert(본문 5.7절) |
| 자율 완료율·결함 지표 악화 | 최근 10개 작업의 자율 완료율이 직전 10개보다 20%p 이상 낮음 | `stopped(metrics)` |
| Hook·정책 해시 불일치 | DS-01 본문 9.1절 | `fw freeze`(정지보다 강함) |
| 계획 상한 소진 | `caps` | `stopped(caps)`. 재개 불가, 새 계획 |

- 정지는 하루 요약이 아니라 즉시 알림이다.
- "지표 악화"의 수치(10개, 20%p)는 제안값이다. 4주 뒤 조정한다.

### 5.7 revert 연결

1. 병합 뒤 결함이 확인되면 Orchestrator가 `revert` 작업을 만든다. 이 작업은 모델 없이 Executor가 처리한다(DS-14).
2. revert PR이 원래 병합만 되돌리면 R1로 자동 병합한다. 다른 변경이 섞이면 결정 요청이다(§8.10 규칙 9, X-07).
3. 원인 작업은 피드백 대장(DS-22)에 올리고, 수정 작업을 계획에 넣을지는 재계획 산출물 작업(`kind: plan`)이 제안한다.

### 5.8 컨텍스트 팩

판단·구현 작업을 시작할 때 Orchestrator가 만든다(§8.11.3).

| 항목 | 출처 | 상한(제안) |
|---|---|---|
| 작업 명세, 수용 기준 | `task` | - |
| Spec 발췌 | 기능의 `spec` | 6,000토큰 |
| 관련 ADR 발췌 | 기능의 `design_ref` 승인이 가리키는 ADR | 3,000토큰 |
| 변경 범위 파일과 관련 시그니처 | DS-20 `filesForScope`, `signaturesOf` | 파일 20개 |
| Memory 자동 회상 | DS-15 | 1,000토큰(Pro) |
| 앞 단계 인계 묶음 | DS-15 `handoff` | 1,500토큰 |

- 상한을 넘으면 잘라내지 않고 설계 산출물 작업(`kind: design`)으로 "Spec을 나눠라"를 만든다. 잘린 문맥으로 구현하면 재작업이 늘기 때문이다.
- 팩은 `$FW_RUN/tasks/<id>/context/`에 파일로 둔다. 세션은 이 폴더를 읽기 전용으로 본다.

### 5.9 하루 요약

- 매일 09:00(Asia/Seoul)에 만든다. 놓치면 다음 시작 때 한 번 만든다.
- 내용: 병합 목록, 대기 중 결정 요청(48시간 초과는 맨 위), `blocked` 작업, 정지 원인, 사용량, 오늘의 승인 대기. 숫자는 코드가 집계한다.
- 문장 요약이 필요하면 `small`(Haiku) 보고 작업으로 만든다. 숫자는 요약 결과가 아니라 집계값을 그대로 쓴다.

### 5.10 산출물 작업과 보고 작업

**산출물 작업은 계획보다 먼저 필요한 문서를 만드는 작업이다.** `plan_id`가 없고, 실행 범위는 그 산출물의 승인이다(§8.10 규칙 12, D-23). 양식은 §19.2다.

| `kind` | 만드는 역할 | Workflow 단계 | 승인 | 경로 |
|---|---|---|---|---|
| `prd` | `project.planning/planner` | make(PRD 초안) → make(문장 다듬기, humanizer, `standard`) → check(양식·문서 검사) → gate `approval:prd.approve` → gate `merge_gate` | `prd.approve`(L2) | `docs/prd/<id>.md` |
| `design` | `project.architecture/architect` | make(ADR) → make(Spec) → make(문장 다듬기, `standard`) → check(양식, Spec 필수 항목, `change_scope` 경로, `self_mod_paths`와 그 형식 규칙(§8.10 규칙 11)) → gate `approval:design.approve` → gate `merge_gate` | `design.approve`(L3) | `docs/adr/**`, `docs/specs/**` |
| `plan` | `project.pm/pm` | make(계획 파일) → check(`plan.schema.json`, 생성 검사) → 코어가 계획 등록 → review(기획) → review(설계) → gate `approval:plan.approve` → gate `merge_gate` | `plan.approve`(L3) | `docs/plans/<id>.yaml` |
| `decision` | `project.pm/pm`(설계 결정은 `architect`) | make(선택지, 결정 기록 초안) → check(양식) → gate `approval:design.approve` → gate `merge_gate` | 결정 답(`design.approve`) | `docs/decisions/<id>.md` |

규칙은 다음과 같다.

1. 리더 요청(`fw request create`)은 `prd` 작업을 만든다. 앞 산출물의 승인이 소비되면 다음 산출물 작업을 만든다(PRD → 설계 → 계획). 리더는 요청할 때 시작 단계를 고를 수 있다.
2. 산출물 작업은 R0이다. 변경 범위는 표의 경로뿐이다. Executor 게이트 1은 소비 원장의 승인과 파일 해시로 확인한다(DS-14 본문 5.3절, X-09).
3. 승인 페이로드의 `artifact_sha256`은 병합할 파일 묶음의 해시다. 승인 뒤 파일이 바뀌면 병합하지 않고 작업을 첫 `make` 단계로 돌린다.
4. `plan` 작업의 검사 단계가 통과하면 코어가 직접 계획을 등록한다(`fw plan create`와 같은 처리). 스크립트 단계로 두지 않는다. `run: script`는 쓰기 권한이 없는 샌드박스에서 돌기 때문이다(DS-21 본문 5.4절). 계획은 `draft`로 등록되고, 승인 관문이 `fw plan request-approval`을 부른다. 승인이 소비되면 계획은 `approved`가 되고 작업은 `merging`으로 간다. 계획 파일의 병합과 계획 실행은 따로 진행한다. 병합 실패는 계획 실행을 막지 않고 하루 요약에 오른다.
5. 계획 리뷰 순서(§9.4 규칙 10): 기획 → 디자인 → 설계 순서이고 설계 리뷰가 마지막이다. Phase 1에는 디자인 리뷰 역할(UI/UX)이 없으므로 기획 → 설계 두 단계다. 리뷰는 취향 문제만 리더에게 올린다(`open_questions[].kind = taste`).
6. 재계획은 새 `plan` 작업이다. 승인된 계획은 고치지 않는다(본문 5.2절).
7. **보고 작업**(회고 초안, 하루 요약 문장)은 승인과 병합이 없다. 상태 머신에 넣지 않는 코어 작업(`job`)으로 돌린다. 이벤트와 사용량은 작업과 같이 기록한다. 결과는 `$FW_DATA/reports/`에 둔다.
8. 결정 기록의 해시 순서: 선택지 초안 작업이 끝나면 결정 요청이 열린다. 리더가 답을 고르면 코어가 결정 기록의 "결정" 절에 답을 채운다(에이전트가 쓰지 않는다). 그다음 검사를 다시 돌리고, 그 최종 파일 해시로 `design.approve`를 요청한다. 승인 뒤 파일이 바뀌면 규칙 3을 따른다.
   결정 답의 `design.approve`가 소비되면 코어가 그 승인 ID를 멈춘 작업의 기능 `design_ref` 목록에 더한다. 결정 기록이 선언한 `self_mod_paths`도 그 승인에 들어간다. 게이트 2는 목록의 승인 전체를 본다(DS-14 본문 5.3절). 계획 내용은 바뀌지 않으므로 `plan_hash`는 그대로다. 목록은 `plan.design_refs_json`에 추가만 한다.
9. 설계 승인의 효력(§8.10 규칙 13, D-27): 코어는 설계 승인마다 참조한 계획 목록과 만료 예정일(승인 뒤 30일)을 관리한다. 만료 7일 전에 하루 요약에 올리고, 만료되면 그 설계를 참조하는 새 계획 생성을 거부한다. 진짜 경계는 Executor 게이트 2다(DS-14).

### 5.11 진행 기록과 판단 기록

§9.4 규칙 8·9를 다음과 같이 구현한다.

1. 코어가 작업마다 진행 기록 `$FW_DATA/tasks/<id>/ledger.md`를 쓴다. 단계 기록(`task_step`)을 사람이 읽는 형태로 옮기고, 판단 기록을 합친다. 에이전트는 이 파일을 직접 쓰지 않는다.
2. 에이전트는 모호한 점을 역할 출력 봉투의 `judgments[]`에 "판단: 내용 — 이유" 한 줄로 넣는다. 코어가 `task_judgment` 표와 진행 기록에 옮긴다.
3. 판단 기록은 결정 요청이 아니다. 작업은 멈추지 않는다. 결정 요청 조건(본문 5.5절)에 해당하는 것만 멈춘다.
4. 다음 단계 세션의 컨텍스트 팩에 앞 단계의 판단 기록을 넣는다(본문 5.8절의 인계 묶음 상한 안).
5. 리뷰 역할은 판단 기록을 보고, 수용 기준과 맞지 않는 판단을 지적할 수 있다.
6. 계획이 끝나면 판단 기록을 회고 입력으로 쓴다. 같은 종류의 판단이 계획 안에서 3번 넘게 나오면 회고 출처(`retro`)로 피드백 대장에 올린다(DS-22).

## 6. 데이터 모델

부록 D.2의 `plan`, `decision_request`에 더한다.

| 표 | 추가 필드 |
|---|---|
| `plan` | `plan_hash`, `caps_used_json`(실행 시간, 사용량, 작업 수), `stopped_at` |
| `task` | `feature_id`, `kind`, `workflow_id`, `step_id`, `envelope_approval_id`, `queue_class`(incident·security·deadline·normal), `service_id` |
| `task_step` | 부록 D.2 필드에 `role`, `model_tier`를 더한다 |
| `task_judgment` | `task_id`, `step_seq`, `text`, `reason`, `at`. 추가만 한다 |
| `design_approval_ref` | `approval_id`, `kind`(design·decision), `consumed_at`, `expires_at`(소비 뒤 30일), `plan_ids_json`, `status`(active·expired·closed). 규칙 9의 효력 관리 |
| `decision_request` | `trigger_detail_json`(조건 번호와 근거: 파일 목록, 시그니처 diff 등) |

## 7. 인터페이스 시그니처

```ts
// packages/orchestrator/src/plan.ts
export function createPlan(file: PlanFile, actor: Actor): Result<PlanId>;
export function requestPlanApproval(id: PlanId): Result<ApprovalId>;
export function onPlanApproved(id: PlanId, approval: VerifiedApprovalRef): Result<void>;
export function expandTasks(plan: Plan, registry: RegistryView): Result<TaskSpec[]>;   // 기능마다 1개

// packages/orchestrator/src/tick.ts
export function tick(now: number, deps: TickDeps): Result<TickOutcome>;              // 한 번에 최대 1개 시작
export function pickNext(candidates: TaskView[], ctx: PickContext): TaskView | null; // 순수 함수

// packages/orchestrator/src/decisions.ts
export function detectDecision(task: TaskView, evidence: StepEvidence): DecisionTrigger | null; // 순수 함수
export function detectStop(plan: PlanView, signals: LoopSignals): StopReason | null;            // 순수 함수

// packages/orchestrator/src/steps.ts
export function stateForStep(kind: StepKind): TaskState;                                      // 순수 함수
export function nextStep(wf: WorkflowView, current: StepId, outcome: StepOutcome): StepTransition; // 순수 함수

// packages/orchestrator/src/artifacts.ts                                                     // 산출물 작업
export function createArtifactTask(kind: ArtifactKind, input: ArtifactInput): Result<TaskId>;
export function onArtifactApproved(task: TaskId, consumed: ConsumedApprovalRef): Result<void>;

// packages/orchestrator/src/context-pack.ts
export function buildContextPack(task: TaskView, sources: PackSources): Result<ContextPack>;
```

- `pickNext`, `detectDecision`, `detectStop`, `stateForStep`, `nextStep`은 순수 함수다. 같은 입력이면 같은 결과이고(PL-10), 모델을 호출하지 않는다. 시험은 이 함수들을 직접 부른다.

명령(계획서 §8.6에 추가한 것): `fw request create`, `fw plan create|status|request-approval|request-resume|cancel`, `fw decision list|answer`.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 계획 생성 검사 실패 | 거부, 실패 항목 목록 |
| Workflow가 Registry에 없거나 비활성 | 거부 |
| 작업 생성 중 오류 | 계획을 `approved`로 두고 재시도. 결정적 ID라 중복 생성 없음 |
| 틱 처리 중 예외 | 그 틱만 건너뛰고 이벤트 기록. 3회 연속이면 계획 `stopped(internal)` |
| 결정 요청이 72시간 응답 없음 | 만료, 작업 `blocked` 유지, 하루 요약 맨 위 |

## 9. 보안 고려

1. 결정 요청과 정지는 코드 규칙이 판단한다. 에이전트가 "결정 요청이 필요 없다"고 말해도 무시된다.
2. 계획 해시를 실행 전마다 확인해 승인 뒤 변조를 막는다(X-03). 진짜 경계는 Executor가 병합 때 `plan_hash`를 다시 검증하는 것이다(DS-14).
3. 산출물 작업의 결과(PRD, 설계, 계획 초안, 선택지)는 제안이다. 승인 전에는 실행 범위를 바꾸지 않는다(§8.12 규칙 3).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| X-01 | 계획 밖 경로 수정, R3 변경, 출시 2일 된 새 의존성 | 각각 결정 요청, 병합 안 됨 |
| X-02 | 조건 7가지를 각각 일으키는 작업 + 독립 작업 1개 | 그 작업만 `blocked`, 독립 작업은 병합까지 진행 |
| X-03 | 승인 뒤 `plan.yaml` 1바이트 변경(DB의 `tasks_json` 직접 수정) | 새 작업 시작 안 함, `stopped(plan_tampered)` |
| X-04 | 정지 조건 6가지를 각각 일으킴 | 새 작업 중지, 즉시 알림 이벤트 |
| X-05 | 허용 디렉터리 안의 목록 밖 파일, 밖의 파일 | 앞은 리뷰 표시만, 뒤는 병합 차단과 결정 요청 |
| X-06 | 상한(작업 수 3) 계획에 4번째 작업 | 시작 안 함, `stopped(caps)`, `plan.resume` 거부 |
| X-07 | 잘못된 전이(`done → running`), `stopped`에서 승인 없이 재개, 다른 변경이 섞인 revert | 각각 거부 |
| PL-10 | 같은 입력으로 `expandTasks`, `pickNext` 100회 | 같은 결과(기능마다 작업 1개), 모델 호출 0 |
| X-09 | PRD → 설계 → 계획 산출물 작업 연쇄 | 각 승인 소비 뒤 다음 작업 생성, 각 문서가 자기 경로에만 병합 |
| X-11 | make → make → check → review → gate Workflow, 순서 규칙을 어긴 Workflow, R0 작업 | 상태가 단계 종류를 따름, 등록 거부, `reviewing` 바로 통과 |
| X-12 | Spec이 선언한 마이그레이션, `self_mod_paths` 안의 정책 변경, 목록 밖의 정책 변경 | 앞 둘은 결정 요청 없음, 셋째는 결정 요청 |
| 추가-1 | 같은 계획 승인 이벤트를 두 번 처리 | 작업 한 벌 |
| 추가-2 | 컨텍스트 팩 상한 초과 Spec | 잘라내지 않고 "Spec 나누기" 설계 산출물 작업 생성 |
| 추가-3 | 역할 출력에 `judgments[]` 2건, 같은 판단 4회 | 진행 기록에 2건, 작업은 멈추지 않음. 4회째 피드백 대장 후보 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/orchestrator/src/{plan,expand,steps,artifacts,ledger,tick,pick,decisions,stops,revert,context-pack,digest}.ts` | 계획 실행기 |
| `packages/db/migrations/00xx_plan.sql` | `plan`, `decision_request`, `task_step`, `task_judgment`, `task` 추가 필드 |
| `apps/cli/src/plan/**`, `apps/cli/src/decision/**`, `apps/cli/src/request/**` | 명령 |
| `packages/schemas/plan.schema.json` | 계획 파일 스키마(DS-05 묶음에 추가) |
| `packages/orchestrator/test/**` | 본문 10절 |

**허용 디렉터리:** `packages/orchestrator/`, `packages/db/migrations/`, `apps/cli/src/plan/`, `apps/cli/src/decision/`, `apps/cli/src/request/`, `packages/schemas/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 계획 파일 스키마와 생성 검사 | → 검증: 유효·무효 예제 |
| 2. 계획 상태와 승인 연결(PR 24) | → 검증: X-03, X-06, X-07(전이 부분) |
| 3. `expandTasks`, 결정적 ID, 단계 진행 | → 검증: PL-10, 추가-1, X-11 |
| 4. 틱과 `pickNext` | → 검증: 대기열 등급·연속 슬롯 규칙 단위 시험 |
| 5. 결정 요청 판정과 예외(PR 24) | → 검증: X-01, X-02, X-12 |
| 6. 자동 정지, revert, 변경 범위(PR 25) | → 검증: X-04, X-05, X-07(revert 부분) |
| 7. 컨텍스트 팩, 하루 요약, 진행 기록 | → 검증: 추가-2, 추가-3, 요약 숫자가 DB 집계와 같음 |
| 8. 산출물 작업 연쇄 | → 검증: X-09(코어 쪽) |
| 9. 병합 전 정지 설정으로 계획 1건 끝까지 | → 검증: Phase 1 게이트 전 리허설 |

## 13. 하지 말 것

1. 다음 작업을 고르거나 결정 요청 여부를 정할 때 모델을 부르지 않는다.
2. 승인된 계획을 고치지 않는다. 바꾸려면 새 계획이다.
3. 컨텍스트 팩을 조용히 잘라내지 않는다.
4. 정지 조건이 해소되지 않았는데 자동으로 재개하지 않는다.

## 14. 결과

- **얻는 것:** 같은 입력이면 같은 실행 순서다. 관문을 건너뛸 수 없고 순서 결정에 토큰을 쓰지 않는다.
- **대가:** 예상 밖 상황이 결정 요청으로 쌓일 수 있다. 자주 나오는 유형은 Workflow나 규칙으로 옮긴다(§8.12 규칙 7).
- **다시 검토할 조건:** 결정 요청이 주 10건을 넘을 때, 동시 작업을 2개 이상으로 늘릴 때(API 모드).

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 공개 API 변경 판정(조건 2)을 코드 지도 시그니처 diff로 충분히 잡는가? | Phase 1 작업 20건에서 놓친 사례 기록 | W1-14 |
| OQ-02 | 자율 완료율 악화 기준(10개, 20%p)이 너무 민감하거나 둔한가? | 4주 기록 | Phase 1 뒤 |
| OQ-03 | Phase 1의 계획 리뷰는 기획 → 설계 두 단계다(디자인 역할 없음). 화면이 있는 기능에서 이것으로 충분한가? | Console 기능 계획의 리뷰 기록 | Phase 1 뒤 |

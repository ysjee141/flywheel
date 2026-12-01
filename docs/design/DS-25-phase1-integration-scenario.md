# DS-25 Phase 1 통합 시나리오

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §8.3, §8.10, §8.12, §9.4, §9.5, §20(Phase 1 게이트), 부록 E.5(X) |
| 관련 결정 | D-23, D-24, D-25, D-26 |
| 작업 | W1-22 |
| 시험 | X-08~12, Phase 1 게이트 |
| 선행 문서 | DS-10~24 |
| 후속 문서 | Phase 1 게이트 판정 기록 |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

이 문서는 새 코드를 정하지 않는다. 요청 하나가 PRD → ADR·Spec → 계획 → 작업 → 병합 → 회고까지 가는 길을 한 줄로 따라가며, 단계마다 어느 문서, 어느 승인, 어느 상태 전이가 맡는지 적는다.

1. 문서 사이의 이음매를 점검하는 표다. 이번 검수에서 찾은 끊김(승인 만료, 계획 전 산출물 병합, 승인 소비 시작, 단계와 상태)이 다시 생기지 않았는지 본다.
2. Phase 1 게이트 리허설(W1-22)의 절차다. 시나리오를 실제로 돌리고 단계마다 증거를 남긴다.
3. 설계 문서를 고치면 이 문서의 표도 같이 고친다. 표와 문서가 다르면 문서 검사가 실패한다(본문 5.4절).

## 2. 맥락

- 각 DS는 자기 범위 안에서는 완결됐지만, 범위 경계에서 서로 다른 가정을 할 수 있다. 2026-12-01 전수 검수에서 이런 끊김 4건이 나왔다.
- Phase 1 게이트는 "계획 1건(작업 3건 이상)이 승인 뒤 리더의 병합 개입 없이 끝까지 실행된다"를 요구한다(§20). 이것을 확인할 고정 시나리오가 필요하다.

## 3. 범위

| 범위 안 | 범위 밖 |
|---|---|
| 요청부터 회고까지의 단계별 담당 문서, 승인, 전이 | 각 단계의 내부 설계 (해당 DS) |
| 이음매 점검표 | Phase 2 흐름(서비스 생애주기, 배포) |
| 게이트 리허설 절차와 증거 | 성능 목표 |

## 4. 구조

```mermaid
sequenceDiagram
  participant L as 리더
  participant C as fw-core(Orchestrator)
  participant A as 에이전트 세션
  participant P as 승인 페이지
  participant E as Executor
  L->>C: fw request create
  C->>A: prd 작업 make
  A-->>C: PRD 초안 → 다듬기 → 검사
  C->>P: prd.approve 요청
  L->>P: 패스키 서명
  C->>E: approval.consume
  E-->>C: 소비 성공
  C->>E: merge.request(PRD, 산출물 범위)
  C->>A: design 작업(ADR, Spec)
  Note over C,E: design.approve 같은 흐름, self_mod_paths 포함
  C->>A: plan 작업, plan-register
  Note over C,E: plan.approve 소비 → plan approved
  loop 기능마다 작업 1개
    C->>A: make → check → review
    C->>E: merge.request(소비 원장, plan_hash)
    E-->>C: 병합 확인 → done
  end
  C-->>L: 계획 완료, 회고 보고 작업, 하루 요약
```

## 5. 결정과 대안

### 5.1 시나리오 단계

| # | 단계 | 담당 문서 | 승인 | 작업 상태와 전이 | 증거 |
|---|---|---|---|---|---|
| 1 | 리더가 요청을 만든다 | DS-11 본문 5.10절, DS-18 본문 5.8절 | - | `prd` 작업 `draft → ready → running` | 이벤트 |
| 2 | PRD를 쓰고 다듬고 검사한다 | DS-21 본문 5.5·5.7절, DS-05 `DOC-TEMPLATE` | - | `running`(make 2개) → `verifying` → `reviewing` 통과(R0) | `task_step` 3행, 양식 검사 결과 |
| 3 | PRD 승인 | DS-10 본문 5.9절, DS-04, DS-14 본문 5.8절 | `prd.approve` L2 | `awaiting_approval` → 소비 → `merging` | 소비 원장 `succeeded` |
| 4 | PRD 병합 | DS-14 본문 5.3절 게이트 1(산출물) | 위 승인 | `merging → done` | 병합 원장, 파일 해시 = 승인 해시 |
| 5 | ADR·Spec을 쓴다 | DS-11 본문 5.10절, DS-21 | - | `design` 작업 make 3개 → check | Spec의 `change_scope`, `self_mod_paths` |
| 6 | 설계 승인과 병합 | DS-14 게이트 1·2 | `design.approve` L3 | 같은 흐름 | 소비 원장에 `self_mod_paths` |
| 7 | 계획 파일을 쓰고 등록한다 | DS-11 본문 5.1·5.10절 | - | `plan` 작업 make → check(`plan-register`) → review 2개 | `plan` 행 `draft`, 리뷰 판정 2개 |
| 8 | 계획 승인 | DS-10, DS-14 본문 5.8절 | `plan.approve` L3 | 소비 → 계획 `draft → approved`, 작업 `merging → done` | 소비 원장 |
| 9 | 기능 작업 생성 | DS-11 본문 5.3절 | - | 기능마다 작업 1개 `draft → ready` | `plan_id`, `workflow_id` |
| 10 | 구현 | DS-12, DS-01, DS-03, DS-15, DS-20 | - | `running`, `task_step`(implement) | 세션 기록, 패치, 판단 기록 |
| 11 | 검사와 수용 | DS-12, DS-21 본문 5.2절 | - | `verifying → running`(acceptance) → `verifying` | 검증 결과 |
| 12 | 리뷰 | DS-13 | - | `reviewing` | 판정(`head_sha` 일치) |
| 13 | 병합 | DS-14 게이트 1~6 | 소비된 `plan.approve`(72시간 지나도 유효) | `reviewing → merging → done` | 병합 원장, 서명 태그 |
| 14 | 결정 요청(있으면) | DS-11 본문 5.5절, DS-18 결정 화면 | `design.approve`(결정 답) | 그 작업만 `blocked`, 결정 기록 산출물 작업 | `decision_request`, `docs/decisions/` |
| 15 | 계획 완료 | DS-11 본문 5.2절 | - | 계획 `running → done` | 회고 보고 작업, 하루 요약 |
| 16 | 알림과 지표 | DS-24 | - | - | Discord 3채널, 자율 완료율 |

### 5.2 이음매 점검표

| 이음매 | 앞 문서 → 뒤 문서 | 맞아야 하는 것 | 점검 시험 |
|---|---|---|---|
| 승인 서명 → 소비 시작 | DS-04 → DS-10 → DS-14 | Gateway가 `approval.consume`을 보낸다. 코어가 꺼졌으면 Executor 시작 검사가 소비한다 | X-10 |
| 소비된 계획 승인 → 병합 | DS-14 본문 5.8절 → 5.3절 | 게이트 1은 서명이 아니라 소비 원장을 본다. 72시간이 지나도 병합된다 | X-08 |
| 산출물 승인 → 산출물 병합 | DS-11 본문 5.10절 → DS-14 | 파일 해시 = 승인 해시, 문서 경로만 | X-09 |
| Workflow 단계 → 작업 상태 | DS-21 → DS-11 → DS-10 | 단계 종류가 상태를 정한다. 전이 31개 | X-11 |
| 설계 선언 → 결정 요청 예외 | DS-21 Spec → DS-11 본문 5.5절 → DS-14 게이트 2 | `self_mod_paths`가 같은 값으로 세 곳에 쓰인다 | X-12 |
| 실행기 → Hook·Memory 인증 | DS-01 → DS-03, DS-15 | `FW_TASK_TOKEN`이 환경에 있고 샌드박스에서 숨는다 | DS-01 V-03 |
| 실행기 → 사용량 관측 | DS-01 → DS-16 | 인라인 설정의 `statusLine` | PL-02 |
| 패치 → 코어 전용 저장소 | DS-12 → DS-14 | worktree는 `$FW_DATA/repos/<repo>.git`에서만 | S-08 |
| 병합 경로 전환 | DS-02·06 → DS-14 | 기간마다 한 경로만 | DS-14 추가-2 |
| 모듈 끄기 → 호출 중지 | DS-17 → DS-11, DS-12 | 묶음과 Workflow에서 빠진다 | PL-12 |
| 원장 → 승인 기록 감사 | DS-14 → DS-24 | R2 이상, L3 행동마다 소비 기록 | PL-13 |

### 5.3 게이트 리허설 절차

1. 준비: `fw install`을 마친 PC(DS-23), `fw doctor` 통과, 시험 저장소 하나.
2. 실제 기능 3건을 고른다. 하나는 R2(자기 수정 경로 포함), 하나는 R1, 하나는 R0 문서다.
3. 기능마다 본문 5.1절의 단계를 돈다. 단계마다 증거 칸의 기록을 `docs/status/phase1-gate/<기능>.md`에 남긴다.
4. 그중 계획 1건(작업 3건 이상)은 계획 승인 뒤 리더가 병합에 손대지 않는다. 결정 요청이 나오면 답은 하되, 병합 확인은 하지 않는다.
5. 끝나면 이음매 점검표의 시험을 모두 돌린다.
6. 판정: 모든 단계에 증거가 있고, 점검표 시험이 모두 통과하고, X-01~12와 PL-01~15가 통과하면 게이트 통과다. 리더가 판정을 `policy.change` 승인(`auto_merge=true`)으로 남긴다(DS-14 본문 5.4절).

### 5.4 문서와 표의 동기화

- 본문 5.1·5.2절 표의 "담당 문서" 칸은 문서 검사(DS-05 `DOC-SECREF`, `DOC-ID-UNDEF`)가 참조를 확인한다.
- 다른 DS가 바뀌어 이음매가 달라지면, 그 변경의 Spec에 이 문서를 변경 범위로 넣는다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 통합 시험 코드만 두고 문서는 두지 않음 | 시험은 "무엇이 맞아야 하는가"를 사람이 읽을 수 있게 보여 주지 못한다. 검수 때 끊김을 찾는 데 표가 더 빠르다 |
| 각 DS에 이음매를 나눠 적음 | 이번 검수에서 끊김은 바로 그 나눠진 자리에서 나왔다 |

## 6. 데이터 모델

새 표가 없다. 증거는 기존 표(`task_step`, `approval`, 소비 원장, 병합 원장, `metric_daily`)와 `docs/status/phase1-gate/` 기록이다.

## 7. 인터페이스 시그니처

새 인터페이스가 없다. 리허설 보조 명령만 둔다.

```ts
// tools/scenario/phase1-gate.ts
export function collectEvidence(featureId: string): Promise<GateEvidence>;  // 표 5.1의 증거 칸을 모은다
export function checkSeams(): Promise<SeamReport>;                        // 표 5.2의 시험을 돌린다
```

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 한 단계의 증거가 없다 | 리허설 실패. 그 단계 담당 문서에 결함으로 기록(DS-22) |
| 이음매 시험 실패 | 게이트 판정 보류, 결정 요청 |
| 리허설 중 루프 자동 정지 | 정상 동작이다. 원인을 기록하고 `plan.resume`으로 계속 |

## 9. 보안 고려

1. 리허설도 실제 승인을 쓴다. 시험용 우회 설정을 켜지 않는다.
2. R2 기능은 자기 수정 경로를 포함해야 한다. 선언 안·밖 두 경우를 모두 본다(X-12).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| 추가-1 | 본문 5.3절 리허설 전체 | 3개 기능 모두 증거 완비, 계획 1건은 리더 병합 개입 0회 |
| 추가-2 | 이음매 점검표의 시험 11개 | 모두 통과 |
| 추가-3 | 계획 승인 뒤 73시간에 마지막 작업 병합 | 병합됨(X-08) |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `tools/scenario/phase1-gate.ts` | 증거 수집, 이음매 시험 실행 |
| `docs/status/phase1-gate/**` | 리허설 기록 |
| `tests/acceptance/phase1-gate/**` | 추가-1~3 |

**허용 디렉터리:** `tools/scenario/`, `docs/status/phase1-gate/`, `tests/acceptance/phase1-gate/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 증거 수집 도구 | → 검증: 시험 계획 1건에서 표 5.1의 16칸을 채움 |
| 2. 이음매 시험 묶음 | → 검증: 추가-2 |
| 3. 리허설 | → 검증: 추가-1, 추가-3 |

## 13. 하지 말 것

1. 리허설에서 승인, 병합, 정지 규칙을 끄지 않는다.
2. 증거 없이 단계를 "통과"로 적지 않는다.
3. 이 문서에 새 설계를 넣지 않는다. 설계는 해당 DS에서 바꾸고 이 표를 맞춘다.

## 14. 결과

- **얻는 것:** 문서 사이의 끊김을 한곳에서 본다. 게이트 판정이 증거 목록으로 끝난다.
- **대가:** 다른 DS가 바뀔 때마다 이 표를 고쳐야 한다.
- **다시 검토할 조건:** Phase 2 흐름(서비스 생애주기)이 들어올 때. 그때 Phase 2 통합 시나리오를 따로 쓴다.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 리허설에 쓸 실제 기능 3건은 무엇인가? Phase 1 남은 작업 중에서 고르는가? | Phase 1 중반에 리더가 고른다 | W1-22 |

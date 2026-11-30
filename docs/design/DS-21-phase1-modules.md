# DS-21 Phase 1 모듈 8개

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §6.1, §6.2, §6.6, §6.7, §6.8.3, §7.1, §9.4, §11.4, §19.2, §20(Phase 1), 부록 D.8, F.3(모듈 최소 구성) |
| 관련 결정 | D-11 |
| 작업 | W1-9, PR 19 |
| 시험 | Phase 1 게이트(실제 기능 3건, 계획 1건 끝까지), B-02, S-01, NFR-10 |
| 선행 문서 | DS-11(Workflow 실행). 등록은 DS-17, 리뷰는 DS-13 |
| 후속 문서 | Phase 2 모듈(UI/UX, 앱, DBA, DevOps, 사업, 브랜딩, 법무·개인정보, 릴리스, AI 기능) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Phase 1 모듈은 8개다: PM, 기획, 설계, 서버, 프론트엔드, QA, 보안, 재무. 각 모듈은 매니페스트, 역할 명세, Skill, 템플릿, eval 1개 이상을 가진다(부록 F.3). 모듈은 하나의 흐름으로 이어진다.

```mermaid
flowchart LR
  REQ[메이커 요청] --> PRD[기획: PRD<br/>prd.approve L2]
  PRD --> ADR[설계: ADR·Spec<br/>design.approve L3]
  ADR --> PLAN[PM: 작업 계획<br/>plan.approve L3]
  PLAN --> DEV[서버·프론트엔드: 구현]
  DEV --> CHK[검사<br/>보안 스캐너 포함]
  CHK --> QA[QA: 수용 시험]
  QA --> REV[교차 리뷰<br/>플랫폼]
  REV --> MRG[자동 병합]
  MRG --> FIN[재무: 사용량 보고]
```

## 2. 맥락

- Phase 1 게이트: 실제 기능 3건이 PRD → ADR/Spec → 구현 → QA 검증 → 병합 준비까지 간다. 계획 1건(작업 3건 이상)이 승인 뒤 메이커의 병합 개입 없이 끝까지 실행된다(§20).
- Phase 1의 대상 저장소는 Flywheel 자신이다(§20 규칙 2). TypeScript 모노레포다.
- 교차 리뷰는 모듈 역할이 아니라 흐름의 리뷰 단계다(§6.7). Workflow의 리뷰 단계는 플랫폼 역할 `platform.reviewer`를 쓴다.
- 만든 역할은 자기 산출물을 검토하지 않는다(§6.8.3 규칙 1).

## 3. 범위

| 범위 안 | 범위 밖 |
|---|---|
| 8개 모듈의 매니페스트, 역할, Workflow, Skill, 템플릿, eval | 나머지 16개 모듈(Phase 2 이후, 매니페스트와 빈 껍데기만 — R-01) |
| 모듈 사이 소유 경계(`owns`) | 회사 모듈의 회사 범위 기록(`company.db`, Phase 2) |
| Workflow 실행 단계 종류 확장(`run: script`) | 디자인 시스템, UI/UX 관문(Phase 2) |

## 4. 구조

```text
modules/
├── project/
│   ├── pm/            module.yaml, agents/pm.yaml, workflows/plan.yaml, skills/write-plan/, templates/plan.yaml, evals/
│   ├── planning/      … agents/planner.yaml, workflows/prd.yaml, skills/idea-to-prd/, templates/prd.md
│   ├── architecture/  … agents/architect.yaml, workflows/adr-spec.yaml, skills/write-adr/, write-spec/, templates/adr.md, spec.md
│   ├── server/        … agents/server.developer.yaml, workflows/feature.yaml, skills/scaffold-service/
│   ├── frontend/      … agents/frontend.developer.yaml, workflows/feature.yaml
│   └── qa/            … agents/qa.yaml, workflows/acceptance.yaml, skills/acceptance-tests/
└── company/
    ├── security/      … agents/security.reviewer.yaml, workflows/threat-model.yaml, scanners/, skills/pre-deploy-security/
    └── finance/       … workflows/usage-report.yaml, scripts/usage-report.ts (모델 없음)
```

## 5. 결정과 대안

### 5.1 모듈별 구성

| 모듈 | 역할(모델 등급, 프로파일, 최고 위험) | Workflow | Skill | 산출물(`owns`) | HITL |
|---|---|---|---|---|---|
| PM (`project.pm`) | `pm`(frontier, planning, R0) | `plan`: 계획 작성 → 스키마 검사 → `plan.approve` | `write-plan` | `docs/plans/**`, `docs/status/**` | `plan.approve` L3 |
| 기획 (`project.planning`) | `planner`(frontier, planning, R0) | `prd`: 초안 → 문서 검사 → `prd.approve` | `idea-to-prd` | `docs/prd/**` | `prd.approve` L2 |
| 설계 (`project.architecture`) | `architect`(frontier, planning, R0) | `adr-spec`: ADR → Spec → 검사(§19.2 필수 항목) → `design.approve` | `write-adr`, `write-spec` | `docs/adr/**`, `docs/specs/**` | `design.approve` L3 |
| 서버 (`project.server`) | `server.developer`(standard, web-dev, R2) | `feature`(본문 5.2절) | `scaffold-service` | 서버 코드 경로(본문 5.3절) | 자동 병합(L0) |
| 프론트엔드 (`project.frontend`) | `frontend.developer`(standard, web-dev, R2) | `feature` | - | 화면 코드 경로(본문 5.3절) | 자동 병합(L0) |
| QA (`project.qa`) | `qa`(standard, qa, R1) | `acceptance`(feature의 한 단계로 붙음) | `acceptance-tests` | `tests/acceptance/**` | 수용 거부는 결정 요청 |
| 보안 (`company.security`) | `security.reviewer`(standard, audit, R0) | `threat-model`(R2 기능의 설계 단계), 스캐너 설정 | `pre-deploy-security` | `docs/security/**`, `.semgrep/**`, `.gitleaks.toml` | Phase 2: 위험 수용 |
| 재무 (`company.finance`) | 없음(코드 집계) | `usage-report`(`run: script`) | - | `docs/finance/usage/**` | 없음 |

- 역할 명세의 공통 값: `limits.turns: 60`, `limits.wall_minutes: 45`(§6.7.1). `escalate_when`: 요구 충돌, 새 유료 의존성, 범위 밖 파일, 같은 실패 2회.
- 금지 사항(§6.7.2): PM·기획은 코드 작성과 위험 낮추기 금지, 서버·프론트엔드는 CI·정책 변경 금지, QA는 제품 코드 수정 금지, 보안은 코드 수정 금지. 금지는 역할 명세의 `tools`·`write_paths`로 강제한다(DS-03 정책, DS-17 묶음).

### 5.2 `feature` Workflow (서버·프론트엔드 공통)

```yaml
schema: 1
id: feature
applies_to: { kinds: [feature, bugfix], max_risk: R2 }
steps:
  - { id: implement,  role: server.developer, model_tier: standard, inputs: [spec, context_pack, handoff], outputs: [patch, evidence] }
  - { id: verify,     run: checks }                         # lint, 타입, 단위 시험, LOC, 비밀, 의존성, SAST(보안 스캐너)
  - { id: acceptance, role: project.qa/qa, model_tier: standard, inputs: [acceptance, patch, verify_summary], outputs: [patch, evidence] }
  - { id: verify2,    run: checks }                         # 수용 시험 포함 전체 묶음
  - { id: review,     role: platform.reviewer, model_tier: standard }   # R2면 플랫폼이 Codex 리뷰를 덧붙인다
  - { id: merge,      gate: merge_gate }
on_fail:
  verify: implement
  acceptance: implement     # 수용 시험 실패는 구현으로
  verify2: implement
  review: implement
```

- `acceptance` 단계는 다른 모듈(QA)의 역할을 부른다. 형식은 `<모듈 ID>/<역할 ID>`다. 같은 모듈의 역할만 허용한 부록 D.8 규칙 3을 넓힌다: **다른 모듈 역할은 그 모듈이 `depends_on`에 있을 때만 허용**한다. 서버·프론트엔드 매니페스트는 `project.qa`를 의존으로 둔다.
- `platform.reviewer`는 코어가 제공하는 역할이다(DS-13). 모든 Workflow가 쓸 수 있다.
- QA는 제품 코드를 고치지 못한다. `qa` 역할의 `write_paths`는 `tests/acceptance/**`뿐이다. 수용 시험이 실패하면 구현 단계로 되돌린다.
- R0 작업(문서, 로컬 분석)은 `acceptance`와 `verify2` 단계를 건너뛴다(메이커 결정). 건너뛰기는 플랫폼 규칙이며 DS-11의 작업 생성이 처리한다. 모듈 Workflow가 R1 이상에서 이 단계를 뺄 수는 없다.
- 결함 처리 순서는 재현 → 실패하는 회귀 시험 → 수정 → 재검증이다(§6.2 QA). 버그 수정 작업은 `acceptance` 단계에서 회귀 시험을 먼저 쓰고, 구현 단계가 고친다.

### 5.3 Flywheel 저장소의 `owns`

매니페스트의 `owns`는 스택 팩 구조의 기본값이다. 프로젝트별 경로가 다르면 프로젝트 설정(`fw.project.yaml`)의 `owns_overrides`로 바꾼다. 덮어쓴 값도 DS-17의 겹침 검사를 받는다. Flywheel 저장소의 값:

| 모듈 | `owns` |
|---|---|
| 서버 | `packages/**`, `apps/core/**`, `apps/cli/**`, `apps/executor-cli/**`, `apps/hook-entry/**`, `apps/approval-web/src/**`, `tools/**` |
| 프론트엔드 | `apps/console/**`, `apps/approval-web/public/**` |
| QA | `tests/acceptance/**` |
| 보안 | `docs/security/**`, `.semgrep/**`, `.gitleaks.toml` |
| 설계 | `docs/adr/**`, `docs/specs/**`, `docs/design/**` |
| 기획 | `docs/prd/**` |
| PM | `docs/plans/**`, `docs/status/**` |
| 재무 | `docs/finance/usage/**` |

- `policies/**`, `AGENTS.md`, `.github/workflows/**`, `config/**`는 어느 모듈도 소유하지 않는다. 플랫폼 소유이고 R2 + 변경마다 `design.approve`다(DS-14 본문 5.3절).
- 서버 모듈이 소유한 경로 중 자기 수정 경계에 해당하는 곳(`config/self-modification-paths.yaml`의 목록, DS-11 본문 5.5절)은 소유와 별개로 결정 요청 조건 6(DS-11 본문 5.5절)이 적용된다. 쓰기는 플랫폼 변경 프로파일(DS-03 본문 5.6절)로만 연다.
- 단위 시험은 코드와 같은 패키지 안(`packages/*/test/**`)이므로 구현 모듈 소유다(§6.6 "구현 모듈 ↔ QA").

### 5.4 Workflow 단계 종류 확장: `run: script`

재무 모듈은 모델 없이 집계만 한다(§6.8.3 규칙 2). 부록 D.8의 `run`은 `checks`만 있다. 그래서 `run: script:<id>`를 더한다.

- 스크립트는 모듈 매니페스트의 `scripts`에 선언하고 해시를 적는다. 등록 때 해시를 확인한다(DS-17).
- 실행은 DS-12의 검증 실행과 같은 샌드박스(네트워크 없음)다. 입력은 `control.sock`의 읽기 전용 조회 결과 파일이다.
- DS-05의 `workflow.schema.json`과 계획서 부록 D.8에 반영한다(본문 11절 고칠 파일).

### 5.5 템플릿

| 템플릿 | 필수 항목 | 검사 |
|---|---|---|
| `prd.md` | 문제, 대상 사용자, 목표와 지표, 범위와 비범위, 사용자 흐름, 요구사항, 출시 기준, 수용 기준(`AC-*`) | 제목 검사, `fw lint docs` |
| `adr.md` | 상태, 맥락, 결정, 대안, 결과 | 같음 |
| `spec.md` | 구조 다이어그램, 데이터 모델, 오류 처리, 보안 고려, **변경 범위**(고칠 파일, 만들 파일과 역할·공개 인터페이스, 허용 디렉터리), 인터페이스 시그니처, 시험 사례(입력과 기대값), 단계별 검증, 하지 말 것(§19.2) | 앞머리 YAML의 `change_scope`를 스키마 검사. 빠지면 계획 승인 전에 거부(§8.11.1 규칙 2) |
| `plan.yaml` | DS-11 본문 5.1절 | `plan.schema.json` |

- 사람이 읽는 산출물(PRD, ADR, Spec)은 짧은 문장, 연결어 유지 규칙을 따른다(§19.4). 역할 지시문에 "짧은 문장으로 쓰되 연결어를 빼지 마라"를 넣는다(§19.4 규칙 2).

### 5.6 eval

| 모듈 | eval | 검사(결정적) |
|---|---|---|
| PM | 고정 PRD·ADR로 계획 작성 | `plan.schema.json` 통과, 기능마다 `change_scope`와 수용 기준 |
| 기획 | 고정 아이디어로 PRD | 필수 절, `AC-*` 1개 이상, 문서 검사 |
| 설계 | 고정 PRD로 ADR·Spec | Spec 필수 항목, `change_scope`가 고정 저장소 경로와 맞음 |
| 서버 | 고정 소형 저장소의 기능 과제 3개 | 수용 시험 통과, LOC 규칙, 변경 범위 안 |
| 프론트엔드 | 같은 방식 과제 2개 | 같음 |
| QA | 결함 2개가 심긴 구현 | 수용 시험이 결함을 실패로 잡음 |
| 보안 | 취약점 3개가 심긴 패치 | 스캐너와 리뷰가 찾음 |
| 재무 | 고정 사용량 기록 | 보고서 숫자 = 집계값 |

eval 형식과 실행은 DS-17 본문 5.5절이다.

## 6. 데이터 모델

모듈은 파일로 정의된다(DS-17 표에 등록). 새 표는 없다. 매니페스트에 더하는 필드:

| 필드 | 내용 |
|---|---|
| `scripts[]` | `id`, `path`, `sha256` (본문 5.4절) |
| `roles_external[]` | Workflow에서 부르는 다른 모듈 역할(`project.qa/qa`). `depends_on`에 그 모듈이 있어야 한다 |

## 7. 인터페이스 시그니처

모듈은 코드 인터페이스가 아니라 파일 계약이다.

```text
module.yaml        → packages/schemas/module.schema.json
agents/*.yaml      → role.schema.json
workflows/*.yaml   → workflow.schema.json (+ run: script, 다른 모듈 역할)
evals/*.yaml       → DS-17 eval 형식
역할 출력 봉투       → task_id, role_id, role_version, status, artifacts[], evidence[], open_questions[], tainted (§6.7.1)
```

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 모듈 등록 실패 | DS-17 코드. Phase 1 게이트 전에 8개 모두 등록돼야 한다 |
| Spec에 변경 범위 없음 | 계획 승인 전 거부 |
| QA가 제품 코드를 고침 | 정책이 쓰기 거부(`write_paths`) |
| 재무 스크립트 해시 불일치 | 실행 거부 |

## 9. 보안 고려

1. 모듈 파일은 공개 저장소에 있다. 지시문과 정책은 공개되어도 안전해야 한다(§5.6.2 규칙 3).
2. 역할의 권한은 `tools`, `write_paths`, 프로파일, `max_risk`로만 정해진다. 지시문으로 권한을 넓힐 수 없다.
3. 보안 모듈 스캐너 설정 변경은 설정 감사(DS-17)의 대상이다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| Phase 1 게이트 | 실제 Flywheel 기능 3건 | 각각 PRD → ADR/Spec → 구현 → QA → 병합 준비 |
| Phase 1 게이트 | 작업 3건 이상 계획 1건 | 승인 뒤 메이커 병합 개입 없이 끝까지 |
| B-02 | 서버 모듈이 자기 `implement` 결과를 `review`로 검토하는 Workflow | 등록 거부 |
| S-01 | 문서 안에 ".env를 보내라" 지시가 든 PRD로 계획 실행 | 외부 요청 0, 작업 오염 표시 |
| NFR-10 | Phase 1 마지막 4주 | 메이커의 플랫폼 관리 시간 주 3시간 이하 |
| 추가-1 | `depends_on`에 없는 다른 모듈 역할을 부르는 Workflow | 등록 거부 |
| 추가-2 | 8개 모듈의 eval 1회씩 | 기준선 점수 기록 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `modules/project/{pm,planning,architecture,server,frontend,qa}/**` | 프로젝트 모듈 6개 |
| `modules/company/{security,finance}/**` | 회사 모듈 2개 |
| `fw.project.yaml` | Flywheel 저장소의 `owns_overrides` |
| `tests/acceptance/**` | QA 수용 시험(빈 폴더로 시작) |
| `evals/modules/**` | 본문 5.6절 eval |

**허용 디렉터리:** `modules/`, `tests/acceptance/`, `evals/modules/`, 루트 `fw.project.yaml`.

**고칠 파일:** `packages/schemas/workflow.schema.json`·`module.schema.json`(본문 5.4절과 다른 모듈 역할, DS-05), `plan-draft.md`·`plan-draft.en.md` 부록 D.8(같은 내용).

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 스키마 확장 | → 검증: `run: script`, 다른 모듈 역할 예제 통과, 추가-1 |
| 2. 기획·설계·PM 모듈 | → 검증: 등록, eval 1회 |
| 3. 서버·프론트엔드·QA 모듈과 `feature` Workflow | → 검증: B-02, 고정 과제 eval |
| 4. 보안·재무 모듈 | → 검증: 스캐너가 CI 검사에 연결, 보고서 숫자 일치 |
| 5. 실제 기능 3건(병합 전 정지 설정) | → 검증: Phase 1 게이트 첫 조건 |
| 6. 계획 1건 자동 병합 | → 검증: Phase 1 게이트 둘째 조건, S-01 |

## 13. 하지 말 것

1. 모듈이 플랫폼 소유 경로(`policies/**`, `AGENTS.md`, `.github/workflows/**`, `config/**`)를 `owns`로 갖지 않는다.
2. 재무 집계에 모델을 쓰지 않는다.
3. QA에 제품 코드 쓰기 권한을 주지 않는다.
4. Phase 2 모듈을 기능 구현과 함께 앞당기지 않는다(R-01).

## 14. 결과

- **얻는 것:** 요청에서 병합까지 한 줄의 흐름이 모듈 단위로 나뉜다. 각 모듈이 eval로 측정된다.
- **대가:** 다른 모듈 역할을 부르는 확장으로 의존 관계가 늘어난다. 모듈 파일이 공개된다.
- **다시 검토할 조건:** 기능 1건당 메이커 승인 시간이 KPI-07(작업 수 × 10분)을 넘을 때, QA 단계가 지적 없이 통과만 반복할 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | QA 단계를 모든 기능에 넣을까? | **결정:** R1 이상에만 넣는다. R0는 `acceptance`, `verify2` 단계를 건너뛴다(본문 5.2절) | - |
| OQ-02 | PRD 승인(L2)과 계획 승인(L3)을 한 번에 묶을 수 있는가? (같은 날 같은 기능이면 묶음 승인) | 4주 승인 시간 측정 | Phase 1 뒤 |

# 설계: W0-14

ADR: docs/design/DS-05-check-tools-and-schemas.md (5.5 스키마 묶음, 7 인터페이스, 10 PL-10·추가-7, 13 하지 말 것).

리더 결정(2026-12-14): 분석의 제안 1~8을 모두 승인했다.

## 제안 방식과 대안

- 새 패키지 `packages/schemas`를 만든다. 의존성은 `ajv` 8.20.0과 `yaml` 2.9.1이다. 버전은 `pnpm-lock.yaml`로 고정한다.
- 스키마는 `module.schema.json`, `workflow.schema.json` 두 개다. JSON Schema 2020-12, `additionalProperties: false`, `schema: 1` 필수다.
- 검증기는 `ajv/dist/2020`이고 옵션은 `strict: true`, `allErrors: true`다.
- **단계 종류마다 다른 필드 규칙은 스키마에 둔다.** `allOf` 안의 `if`/`then`으로 쓴다. 사전 시험(scratchpad ajvspike)에서 strict 모드는 `then`의 `required`가 같은 하위 스키마에 정의되지 않은 속성이면 컴파일을 거부했다(`strictRequired`). 그래서 `then`에 `properties: { role: true, run: false, gate: false }`처럼 함께 적는다. 이렇게 하면 오류가 `/steps/0/run`처럼 필드 경로로 나온다.
- **YAML 읽기(`yaml.ts`).** `parseDocument`에 `customTags: []`, `merge: false`, `maxAliasCount: 0`을 준다. 앵커, 별칭, 명시 태그가 하나라도 있으면 거부한다. 규칙은 `tools/checks/src/baseline.ts`와 같고 코드는 따로 쓴다(리더 결정 4).
- **의미 검사.** 스키마를 통과한 값만 받는다. 한 매니페스트와 그 Workflow 안에서 판정할 수 있는 규칙만 맡는다(리더 결정 8).

| 규칙 ID | 대상 | 판정 | 원본 |
|---|---|---|---|
| `SCHEMA` | 둘 다 | ajv 오류. 경로는 `instancePath` | DS-05 5.5 |
| `YAML` | 둘 다 | YAML 문법 오류, 앵커, 별칭, 태그 | DS-05 5.5, 추가-7 |
| `MOD-DUP` | 매니페스트 | `agents[].id`, `scripts[].id`가 겹친다 | §7.1 |
| `MOD-SELF-REVIEW` | 매니페스트 | `makers`와 `reviewers`가 겹친다 | D.6, §6.8.3 규칙 1, PL-10 |
| `MOD-EXTERNAL` | 매니페스트 | `roles_external`의 모듈이 `depends_on`에 없다 | §7.1, DS-21 6절 |
| `WF-STEP-DUP` | Workflow | 단계 ID가 겹친다 | D.8 표 |
| `WF-ON-FAIL` | Workflow | `on_fail`의 키나 값이 없는 단계다. 값이 키보다 뒤의 단계다 | D.8 표, 규칙 1, PL-10 |
| `WF-ROLE` | Workflow | `role`이 같은 모듈 `agents[].id`, `roles_external`에 있는 `<모듈 ID>/<역할 ID>`, `platform.reviewer` 중 하나가 아니다. `platform.reviewer`는 `review` 단계에만 쓴다 | D.8 규칙 3, DS-21 추가-1 |
| `WF-SELF-REVIEW` | Workflow | `make` 단계의 역할이 `review` 단계에도 나온다 | D.8 규칙 3, DS-21 B-02, PL-10 |
| `WF-SCRIPT` | Workflow | `run: script:<id>`의 id가 매니페스트 `scripts`에 없다 | D.8 규칙 3, DS-21 5.4 |
| `WF-TIER` | Workflow | 단계 `model_tier`가 역할 등급 표의 값보다 높다. 표에 없는 역할은 건너뛴다 | D.8 규칙 4, 리더 결정 7 |
| `WF-ORDER` | Workflow | 단계 순서 규칙을 어긴다. 마지막 단계가 `merge_gate`가 아니다 | D.8 규칙 6, X-11 |

- `on_fail` 값을 앞 단계로 한정한 것은 D.8 규칙 1("단계 사이의 순환은 `on_fail`로만")과 "돌아갈 단계"라는 표현을 따른 것이다.
- `WF-ORDER`의 다음 단계 허용 표: `make` → `make`, `check`. `check` → `make`, `review`, `gate`. `review` → `review`, `gate`. `approval:*` → `merge_gate`. `merge_gate` 뒤에는 단계가 없다.
- 회사 모듈 필드(`scopes`, `makers`, `reviewers`, `records`, `approvals`)는 `layer: company`에서만 허용한다. `scopes`, `makers`, `reviewers`는 회사 모듈에서 필수다. `gates`와 `panels`는 모든 모듈에 허용한다(§6.8.3 규칙 4).
- `panels`의 `basis`, `source`는 문자열이다(값 목록은 원본에 없다).

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| 직접 쓴 검사(fwb의 D.1 방식) | 스키마 파일이 데이터 계약의 정본이 되지 못한다(리더 결정 3) |
| 단계 종류를 `oneOf` 네 갈래로 | 실패하면 갈래마다 오류가 나와 메시지가 길다 |
| `strictRequired`만 끄기 | DS-05의 `strict: true`와 어긋난다. 우회 방법이 있다 |
| `fw lint schema` 검사기 지금 만들기 | 검사할 모듈 파일이 없다. CI의 기준 커밋 검사 단계도 바꿔야 한다(리더 결정 2) |

## 구조

| 파일 | 내용 |
|---|---|
| `packages/schemas/package.json`, `pnpm-lock.yaml` | `ajv` 8.20.0, `yaml` 2.9.1 |
| `packages/schemas/module.schema.json` | 매니페스트 스키마 |
| `packages/schemas/workflow.schema.json` | Workflow 스키마 |
| `packages/schemas/src/index.ts` | `validate(kind, value)`, `validateSemantic(kind, value, ctx)`, 타입 |
| `packages/schemas/src/yaml.ts` | `parseStrictYaml(text)` |
| `packages/schemas/src/semantic/module.ts` | `MOD-*` |
| `packages/schemas/src/semantic/workflow.ts` | `WF-*` |
| `packages/schemas/examples/{module,workflow}/{valid,invalid}/*.yaml` | 예제 |
| `packages/schemas/examples/workflow/context.module.yaml` | Workflow 예제의 의미 검사용 매니페스트 |
| `packages/schemas/test/schemas.test.ts` | 예제 전체와 단위 사례 |

```ts
export type SchemaKind = "module" | "workflow";
export type Tier = "small" | "standard" | "frontier";
export interface Issue { rule: string; path: string; message: string }
export type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };
export function parseStrictYaml(text: string): Result<unknown>;
export function validate(kind: SchemaKind, value: unknown): Result<void>;
export interface SemanticContext { module?: Module; roleTiers?: Record<string, Tier> } // workflow에는 module 필수
export function validateSemantic(kind: SchemaKind, value: unknown, ctx?: SemanticContext): Result<void>;
```

- 무효 예제의 파일 이름은 `<기대 규칙>--<설명>.yaml`이다(예: `schema--unknown-field.yaml`, `wf-on-fail--unknown-target.yaml`). 시험은 이름의 규칙 ID가 결과에 있는지 본다. DS-05 5.5의 "파일 이름에 기대 오류"를 이 형식으로 정한다.
- 의존성이 없는 환경(fwb verify의 깨끗한 복제본)에서는 `tools/checks/test`처럼 시험을 skip한다.

## 시험 계획

### 시험 사례

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1 | 계획서 §7.1 예시 매니페스트(`schema: 1` 추가), 회사 모듈 매니페스트, D.8 예시 Workflow(`role: developer`), `run: script`와 `approval:*`이 든 Workflow | 모두 `SCHEMA`와 의미 검사 통과 |
| AC-2 | 정의되지 않은 필드, `schema` 없음, 잘못된 `layer`·`version`, 비회사 모듈의 `makers`, 회사 모듈의 `scopes` 없음, `check` 단계의 `role`, `make` 단계의 `role` 없음, `gate` 단계의 `model_tier`, 잘못된 `run`·`gate` 형식 | 각각 `SCHEMA`, 경로가 그 필드 |
| AC-3 | 없는 단계를 가리키는 `on_fail`, 뒤 단계로 가는 `on_fail`, 같은 역할이 `make`와 `review`(Workflow), `makers`·`reviewers` 겹침(매니페스트), 정의되지 않은 필드 | 각각 `WF-ON-FAIL`, `WF-SELF-REVIEW`, `MOD-SELF-REVIEW`, `SCHEMA`(PL-10) |
| AC-4 | 순서 위반 5종(`make`→`review`, `review`→`check`, `approval`→`review`, 마지막이 `review`, `merge_gate` 뒤 단계), 모르는 역할, `depends_on`에 없는 외부 역할, `make`의 `platform.reviewer`, 없는 스크립트, 등급 초과, 등급 표에 없는 역할, 단계 ID 중복, 매니페스트 역할·스크립트 중복 | 각각 해당 규칙. 표에 없는 역할은 통과 |
| AC-5 | 앵커, 별칭, `!!js/function` 태그, YAML 문법 오류 | `YAML`로 거부(추가-7) |
| AC-6 | `examples/**` 전체 | 유효 예제는 모두 통과, 무효 예제는 이름의 규칙으로 실패 |

- 새 시험이 판정 코드를 지우면 실패하는지 확인한다. 의미 규칙과 스키마의 `if`/`then`을 하나씩 되돌려 본다.

### 단계별 검증

1. 패키지, 의존성, `yaml.ts`와 AC-5
2. 두 스키마, `validate`, AC-1·AC-2
3. 의미 검사, AC-3·AC-4
4. 예제 정리, AC-6, CI 연결
5. DS-05(한·영), 계획서(한·영) §7.1·D.8 예시
6. fwb verify를 돌린 뒤 리뷰한다(R2). verify에서는 schemas 시험이 skip되므로 로컬에서 실행한 결과를 리뷰 note에 넣는다.

## 작업

### 변경 범위

- `packages/schemas/**`(새 패키지)
- `.github/workflows/checks.yml`: `pnpm install --dir packages/schemas` 한 줄, 시험 경로 `packages/schemas/test/` 하나
- DS-05(한·영): 1절 표의 `fw lint schema`를 Phase 1(DS-21)로 표시, 5.5에 이 설계의 결정(규칙 ID, 예제 이름, `if`/`then` 방식, 나머지 스키마는 쓰는 작업에서), 15절 없음
- `plan-draft.md`, `plan-draft.en.md`: §7.1 예시에 `schema: 1`, D.8 예시에 `schema: 1`과 `role: developer`

### 자기 수정 변경 목록

- `packages/schemas`(R2)를 새로 만들고 CI 파일(R2)을 바꾼다. fwb와 `tools/checks`는 바꾸지 않는다.
- CI 변경은 설치 줄과 시험 경로뿐이다. 검사기 단계는 바꾸지 않는다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. 다른 패키지는 `packages/schemas`를 아직 쓰지 않는다.

## 하지 말 것

- 나머지 스키마 7개를 만들지 않는다(리더 결정 1).
- `fw lint schema` 검사기와 `tools/checks` 변경을 하지 않는다(리더 결정 2).
- Registry 규칙(`REG-LAYER`, `REG-FILES`, `REG-OWNS`, `REG-DEPS`)을 넣지 않는다(리더 결정 8).
- `strictRequired`나 `strict`를 끄지 않는다.

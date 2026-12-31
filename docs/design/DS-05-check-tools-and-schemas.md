# DS-05 검사 도구와 스키마

| 항목 | 값 |
|---|---|
| 상태 | 확정 (2026-12-01, 리더) |
| 입력 | 계획서 §7.1, §10.5, §11.4, §11.5, §13.3, §19, 부록 D(머리말, D.1, D.6, D.8), E.6 |
| 관련 결정 | Q-08(LOC 계산), D-04 |
| 작업 | W0-12(LOC 검사기), W0-13(문서·Mermaid 검사기, STE-KO 규칙), W0-14(매니페스트·Workflow 스키마), W0-15(기본 행동 규칙, Skill 평가 기준선) |
| 시험 | KPI-06, PL-03, PL-10(스키마 부분), X-11(단계 순서 부분) |
| 선행 문서 | 없음 |
| 후속 문서 | DS-02, DS-03(H-04가 검사기를 함수로 부름), DS-10, DS-17, DS-21 |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Phase 0에서 검사기 4종과 스키마 묶음을 만든다. 모든 검사기는 같은 출력 형식(본문 5.1절)을 쓰고, CI·Hook·`fwb`가 같은 코드를 부른다.

| 검사기 | 명령 | 막는 것 |
|---|---|---|
| LOC 검사기 | `fw lint loc` | 51줄 이상 함수, 이유 없는 26~50줄 함수 |
| 문서 검사기 | `fw lint docs` | 깨진 링크와 참조, 정의 없는 ID, 긴 문장, 금지어, 용어집 위반, 주입 상한 초과 |
| Mermaid 검사기 | `fw lint mermaid` | 문법 오류 다이어그램 |
| SQL 검사기 | `fw lint sql` | 행을 트리거 밖에서 지우는 `REPLACE` 계열 문(DS-10 5.2절). W1-2b에서 더했다. 정규식으로 찾으므로 조각을 이어 붙인 SQL은 찾지 못한다. `test/` 폴더는 보지 않는다 |
| 스키마 검사기 | `fw lint schema` | 형식이 틀린 매니페스트, Workflow, 작업 명세, 정책. Phase 1에 모듈 파일이 생길 때 만든다(DS-21). W0-14는 라이브러리만 만든다 |

검사기는 "이번 PR에서 새로 생긴 위반"만 실패로 센다(§12.6 규칙 3). 기존 위반은 기준선 파일에 둔다.

## 2. 맥락

- 함수 길이 규칙(§13.3)은 요구사항이다(FR-11). 위반 병합 0건이 KPI-06이다.
- 문서는 STE-KO로 쓰고 다이어그램을 넣는다(FR-08). 사람이 읽는 산출물의 이해 난이도 규칙이 있다(§19.4).
- 모듈과 Workflow는 파일로 선언하고, 등록 때 스키마로 검사한다(§7.1, 부록 D.8).
- 주입 상한(§10.5)을 넘으면 CI가 실패해야 한다(PL-03).
- 검사기 자체가 신뢰 경계 안의 코드다. 에이전트는 검사기 파일을 고칠 수 없다(§12.6 규칙 4, DS-03 정책의 쓰기 거부 목록에 `tools/checks/**`를 더한다).

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| 4종 검사기의 규칙, 출력, 기준선 | 디자인 관문 검사(Phase 2) |
| `docs/ste-ko.md` 초판 | DDL·동시성 검사기 (DS-10). SQL 검사기는 W1-2b에서 이 실행기에 더했다 |
| JSON Schema 묶음(`packages/schemas`) | 정책 파일 스키마의 내용 (DS-03이 주인, 파일 위치만 여기) |
| `AGENTS.md` 초안과 Skill 평가 기준선 | Skill eval 실행기 (DS-17) |

## 4. 구조

```mermaid
flowchart LR
  SRC[변경된 파일] --> RUN[tools/checks<br/>공통 실행기]
  RUN --> LOC[loc]
  RUN --> DOC[docs]
  RUN --> MER[mermaid]
  RUN --> SCH[schema]
  LOC & DOC & MER & SCH --> OUT[결과 JSON<br/>규칙 ID, 위치]
  OUT --> BASE{기준선과 비교}
  BASE -->|새 위반| FAIL[실패]
  BASE -->|기존 위반만| PASS[통과]
  CI[CI] --> RUN
  HK[H-04 Hook] --> RUN
  FWB[fwb 검증] --> RUN
```

## 5. 결정과 대안

### 5.1 공통 출력과 기준선

```json
{ "schema": 1, "checker": "loc", "version": "0.1.0",
  "findings": [ { "rule": "LOC-51", "file": "packages/core/src/a.ts", "line": 40,
                  "symbol": "transition", "measured": 57, "fingerprint": "<sha256 앞 16자>" } ],
  "ok": false }
```

- `fingerprint`는 `규칙 + 파일 + 심볼 + 측정값 구간`의 해시다. 줄 번호가 바뀌어도 같은 위반을 같은 지문으로 본다.
- 기준선은 `tools/checks/baseline/<checker>.json`이다. 기준선에 있는 지문은 실패로 세지 않는다. 기준선 파일 변경은 R2다.
- 예외는 규칙 ID와 이유가 있는 면제 파일(`tools/checks/waivers.yaml`)로만 둔다. 쓰이지 않는 면제가 있으면 CI가 실패한다(§12.6 규칙 2).

### 5.2 LOC 검사기

**계산 규칙(Q-08 확정):** 함수 시그니처 첫 줄부터 닫는 괄호 줄까지 센다. 빈 줄과 주석만 있는 줄은 뺀다.

| 길이 | 결과 | 규칙 ID |
|---|---|---|
| 25 이하 | 통과 | - |
| 26~50 | 바로 위 줄에 `LOC-EXCEPTION:` 주석이 있으면 통과, 없으면 실패 | `LOC-26` |
| 51 이상 | 실패 | `LOC-51` |

`LOC-EXCEPTION:` 형식: `// LOC-EXCEPTION: <이유 문장 1개 이상>`(언어별 주석 기호). 이유가 10자 미만이면 실패(`LOC-REASON`). 이유가 타당한지는 리뷰가 본다(§13.3).

| 언어 | 방식 |
|---|---|
| TypeScript, JavaScript | TypeScript 컴파일러 API로 함수·메서드·화살표 함수 본문 범위를 찾는다. ESLint `max-lines-per-function`은 계산 규칙이 달라서 보조로만 쓴다 |
| Python | 표준 `ast`로 `FunctionDef`, `AsyncFunctionDef` 범위를 찾는다 |
| Kotlin, Swift, Go | Phase 0은 `tree-sitter` 문법으로 함수 범위를 찾는다. 해당 스택 팩을 켤 때 detekt `LongMethod`, SwiftLint `function_body_length`, golangci-lint `funlen`을 같은 계산 규칙으로 맞춰 함께 돌린다 |

- 하나의 계산 규칙을 모든 언어에 쓰기 위해 공통 계산기(`tools/checks/loc/count.ts`)가 "범위 + 원문"을 받아 센다. 언어별 코드는 범위만 찾는다.
- 생성 코드는 `tools/checks/loc/exclude.txt`의 경로 패턴으로 뺀다(§15.2 규칙 1과 같은 목록).

| 대안 | 채택하지 않은 이유 |
|---|---|
| 언어별 린터만 쓰기 | 도구마다 빈 줄, 주석, 시그니처 처리가 달라 Q-08 규칙을 지키지 못한다 |
| 정규식으로 함수 찾기 | 중첩 함수와 문자열 안 괄호에서 틀린다 |

- **W0-12 구현:** `fw` CLI가 없어 `node tools/checks/src/cli.ts loc [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>] [--baseline <file>]`로 부른다. 언어 코드는 함수 범위와 "코드 토큰이 걸친 줄" 집합을 주고(TS: 컴파일러 API 6.0.3의 토큰, 주석은 토큰이 아니다. Python: `python3 -I`로 `ast`와 `tokenize`), `count.ts`가 범위 안의 그 줄을 센다. 여러 줄 문자열이 걸친 줄은 코드다. 지문은 `규칙|파일|심볼`의 sha256 앞 16자다(측정값 구간은 규칙 ID가 대신한다). 심볼은 `클래스.메서드`, 변수 이름, 호출 인자 콜백은 `호출("첫 문자열 인자")`, 나머지 익명 함수는 `바깥>arrow#n`이다. CI는 PR에서 기준 커밋의 검사기와 기준선으로 바뀐 파일만 검사하고(기준 커밋에 검사기가 없으면 PR 쪽), main push에서는 전체를 검사한다. 처음 기준선은 31건이다. Kotlin·Swift·Go는 저장소에 없어 건너뛴다. 공통 실행기는 검사기 1개를 받는다(문서·스키마 검사기 때 넓힌다).

### 5.3 문서 검사기

| 규칙 ID | 검사 | 대상 |
|---|---|---|
| `DOC-LINK` | 상대 링크 대상 파일이 있다 | 모든 `.md` |
| `DOC-SECREF` | `§N.N` 참조가 계획서 제목과 맞다. 설계 문서의 "본문 N절"이 그 문서의 제목과 맞다 | 계획서, `docs/design/` |
| `DOC-ID-DUP` | 같은 ID가 두 번 정의되지 않는다(표 첫 열 또는 굵은 정의) | 계획서, 설계 문서 |
| `DOC-ID-UNDEF` | 참조한 ID(`AP-05`, `D-12` 등)가 정의되어 있다. 묶음 정의(`BH-01~04`)는 범위로 인정한다 | 같음 |
| `DOC-SENT` | 서술문 25어절, 지시문 20어절 이하 | 사람이 읽는 문서(§19.4 규칙 1) |
| `DOC-BANNED` | 금지어("적절히", "가능하면", "등" 단독 사용) | 같음 |
| `DOC-TERM` | 용어집에 없는 대체 용어(예: "창업자" 대신 "리더") | 같음 |
| `DOC-NOUNCHAIN` | 명사 3개 이상 연속 | 같음. 처음 4주는 경고만(§19.4 규칙 5) |
| `DOC-INJECT` | `AGENTS.md` 200줄, Memory 인덱스 100줄 초과 | 주입 계층(§10.5, PL-03) |
| `DOC-TEMPLATE` | PRD, ADR, Spec, 결정 기록이 §19.2 양식의 절 제목(한국어 제목 또는 괄호 안 원 제목)과 Flywheel 필수 항목을 가진다. 바탕 양식의 안내 문구가 남지 않았다. `fw lint docs --template <prd·adr·spec>`로 부른다 | `docs/prd/`, `docs/adr/`, `docs/specs/`, `docs/decisions/` |

- 문장 분리: 마침표·물음표·느낌표 뒤 공백 또는 줄 끝. 표 셀, 코드 블록, 인용 코드, 링크 주소는 검사하지 않는다.
- 어절은 공백으로 나눈 단위다. 지시문은 "~한다/~하라"로 끝나는 번호 목록 항목이다. 이 구분은 단순 규칙이므로 오탐을 면제 파일로 처리한다.
- 명사 연쇄와 의존 거리 같은 이해 난이도 지표는 형태소 분석기가 필요하다. Phase 0은 명사 연쇄만 사전 기반으로 근사한다. 나머지 지표(의존 거리, 드문 n-gram)는 Phase 1에 측정만 하고 기준값을 정한 뒤 켠다(§19.4 규칙 3·5).
- 용어집은 `docs/glossary.yaml`이다. 계획서 §4.1이 초판이다. `{ term, avoid: [..] }` 형식이다.
- 자동 회상 상한(토큰)은 문서가 아니라 실행 중 값이다. DS-15가 실행 때 강제한다. CI는 줄 수 상한만 본다.
- **W0-13b 구현(구조 규칙):** `cli.ts docs`. 받은 파일 목록과 상관없이 추적 `.md` 전체를 검사한다(링크 대상이나 정의를 지운 PR은 바뀌지 않은 파일을 깨뜨린다). 펜스 블록과 인라인 코드는 보지 않는다. LINK는 인라인 링크만 보고 앵커는 보지 않는다. 저장소 밖 경로도 위반이다. SECREF는 한국어 파일은 `plan-draft.md`, 영문 파일은 `plan-draft.en.md` 제목과 맞춘다. "DS-nn 본문 N절"은 같은 폴더의 DS-nn 문서 제목과 맞춘다. ID 규칙은 한국어 묶음과 영문 묶음을 따로 본다. 정의는 표 첫 칸 전체가 ID나 범위(`~`, 영문은 `–`)이거나 굵은 ID다. DUP은 같은 파일 안만 본다(설계 문서는 계획서 ID를 인용한다). UNDEF는 단일 정의, 범위, 글자 꼬리를 뗀 기본 ID(`V-03b`→`V-03`)를 인정한다. `OQ`·`AC`는 그 파일 안에서만 찾는다. `SHA-256`·`UTF-8`·`P-256`은 제외한다. INJECT는 이름이 `AGENTS.md`(200줄)·`MEMORY.md`(100줄)인 파일이다. Memory 인덱스 실제 경로는 DS-15에서 정한다. 같은 파일의 같은 위반은 심볼에 `~2`를 붙인다. 처음 기준선은 56건이다.
- **W0-13c 구현(문장 규칙):** 규칙은 `docs/ste-ko.md`가 정리한다. 대상은 한국어 사람용 문서(계획서, `docs/**`, `work/*/`의 분석·설계·회고)와 영문 문서(영문 계획서, `docs/design/en/**`, `CONTRIBUTING.md`, `SECURITY.md`)다. 영문은 SENT·BANNED만 본다. `draft/`, `templates/`, 결과 표, `request-draft.md`는 대상이 아니다. 문단은 연속 줄이고, 문장은 `.?!`로 끝나는 어절에서 나눈다. 인라인 코드는 어절 하나다. 번호 목록 항목의 문장은 지시문(20)이다(OQ-03). 금지어는 큰따옴표 밖의 "적절히"·"가능하면"과 자기 어절인 "등", 영문 `appropriately`·`if possible`·`etc.`다. TERM은 `docs/glossary.yaml`(`schema: 1`, `terms: [{ term, meaning, avoid }]`)의 피할 말 뒤에 조사·구두점만 붙은 어절이다. NOUNCHAIN은 `warn: true` 경고라 실행을 실패시키지 않는다. 경고도 기준선에 넣는다. 처음 기준선은 구조 규칙과 합쳐 581건이다.

### 5.4 Mermaid 검사기

- 모든 `.md`의 ```` ```mermaid ```` 블록을 mermaid 11의 `parse`로 검사한다. 렌더링은 하지 않는다(부록 E.6).
- Node에서 `jsdom`으로 `window`, `document`, `Element`, `HTMLElement`, `Node`, `DOMParser`를 전역에 둔 뒤 `mermaid`를 불러온다. 계획서 작성 때 이 방식으로 18개 다이어그램을 검사했다.
- `mermaid`와 `jsdom`은 버전을 고정한다. 버전을 바꾸면 모든 문서를 다시 검사한다.
- **W0-13a 구현:** `node tools/checks/src/cli.ts <loc|mermaid|all>`. mermaid 11.17.2, jsdom 31.2.0. 블록은 CommonMark 펜스 규칙으로 찾고(정보 문자열 첫 단어가 `mermaid`, 닫히지 않으면 문서 끝까지), 위반은 `MERMAID-PARSE`, 심볼은 블록 원문 sha256 앞 8자다. jsdom 없이는 `parse`가 실패한다(DOMPurify). 검사기마다 기준선 `baseline/<id>.json`을 쓰고, 면제는 규칙의 주인 검사기만 판정한다. 어느 검사기의 규칙도 아닌 면제는 입력 오류다. CI는 PR에서 검사기마다 기준 커밋에 `tools/checks/<id>/`가 있으면 기준 커밋 것을, 없으면 PR 쪽 것을 쓴다.

### 5.5 스키마 묶음 (`packages/schemas`)

| 스키마 | 원본 | 사용처 |
|---|---|---|
| `module.schema.json` | §7.1 매니페스트 + 부록 D.6 회사 모듈 명세 | Registry 등록(DS-17) |
| `workflow.schema.json` | 부록 D.8 | Registry 등록, Orchestrator(DS-11) |
| `task.schema.json` | 부록 D.1 (+ DS-02 본문 6.1절의 `fwb` 필드는 별도 확장 스키마) | `fw task create`, `fwb` |
| `plan.schema.json` | 부록 D.2 `plan` | `fw plan create`(DS-11) |
| `role.schema.json` | §6.7.1 역할 명세 | Registry(DS-17) |
| `approval-payload.schema.json` | 부록 D.3 | Gateway(DS-10), 승인 페이지(DS-04) |
| `approval-assertion.schema.json` | DS-04 본문 4.1절(`assertion.json`, `denial.json`: 서명, 검증 결과, `viewed_at`, `decided_at`) | 승인 페이지(DS-04), Gateway(DS-10), Executor(DS-14) |
| `review-verdict.schema.json` | 부록 D.4 | 교차 리뷰(DS-13) |
| `policy.schema.json` | DS-03 본문 5.6절 | 정책 배포(DS-03) |

- 모든 스키마는 JSON Schema 2020-12, `"additionalProperties": false`, `schema: 1` 필수다(부록 D 머리말).
- 스키마마다 `examples/valid/*.json`, `examples/invalid/*.json`을 둔다. 무효 예제는 파일 이름에 기대 오류 경로를 쓴다(예: `missing-owns.json`).
- 검증기는 `ajv` 8(2020 모드, `strict: true`)이다. YAML 파일은 `yaml` 패키지로 읽되, 앵커·별칭·사용자 태그를 금지한다. 정의되지 않은 동작을 막기 위해서다.
- 스키마로 표현할 수 없는 규칙은 코드 검사로 둔다. 예: Workflow `on_fail`의 대상 단계가 존재할 것, `role`이 같은 모듈의 역할, `depends_on`에 있는 다른 모듈의 역할, `platform.reviewer` 중 하나일 것, 만든 역할과 검토 역할이 겹치지 않을 것, 단계 종류(`kind`)와 단계 순서 규칙을 지킬 것(부록 D.8 규칙 1~6, §6.8.3). 이 검사는 `packages/schemas/src/semantic/*.ts`에 둔다.
- **W0-14 구현:** 이번에는 `module.schema.json`과 `workflow.schema.json`만 만들었다. 나머지 7개는 쓰는 작업에서 만든다(`task`는 W1 작업 명세, `plan`은 DS-11, `role`은 DS-17·DS-21, 승인 2개는 W1-8, `review-verdict`는 DS-13, `policy`는 DS-03).
  - 승인 2개는 W1-2f가 만들지 않았다. 페이로드는 `approval-verify`의 `checkPayload`가 부록 D.3을 검사한다. 서명 파일의 정식 검사는 Executor도 쓰므로 W1-8이 `approval-verify`에 둔다.
  - 입구는 `validate(kind, value)`와 `validateSemantic(kind, value, ctx)`이고, 결과는 `{ rule, path, message }` 목록이다. Workflow 의미 검사는 그 Workflow를 선언한 매니페스트를 `ctx.module`로 받는다.
  - 규칙 ID: `YAML`, `SCHEMA`, `MOD-DUP`, `MOD-SELF-REVIEW`, `MOD-EXTERNAL`, `WF-STEP-DUP`, `WF-ON-FAIL`, `WF-ROLE`, `WF-SELF-REVIEW`, `WF-SCRIPT`, `WF-TIER`, `WF-ORDER`.
  - 단계 종류마다 다른 필드 규칙은 스키마의 `if`/`then`에 둔다. strict 모드의 `strictRequired` 때문에 `then`의 `required` 속성은 같은 `then`의 `properties`에도 적는다.
  - `on_fail`의 대상은 앞 단계여야 한다(부록 D.8 규칙 1). 같은 모듈 역할은 `agents[].id`를 그대로 쓴다. `platform.reviewer`는 `review` 단계에서만 쓴다.
  - D.8 규칙 4(`model_tier`)의 역할별 등급 표는 호출자가 넘긴다. 표에 없는 역할은 건너뛴다. Registry(DS-17)가 `agents/*.yaml`을 읽어 넘긴다.
  - `REG-LAYER`, `REG-FILES`, `REG-OWNS`, `REG-DEPS`는 Registry 몫이다. 이 패키지는 매니페스트 하나와 그 Workflow 안에서 판정할 수 있는 규칙만 맡는다.
  - 예제는 YAML이고 `examples/<module|workflow>/<valid|invalid>/`에 둔다. 무효 예제의 파일 이름은 `<기대 규칙>--<설명>.yaml`이다. 계획서 §7.1 예시는 `{project}`가 흐름 시퀀스 안에서 YAML 오류였으므로 따옴표로 감쌌다.
- **W1-2 구현:** `task.schema.json`을 더했다. 구조만 검사한다. 수용 기준 ID의 중복, `plan_id`의 조건부 필수, Workflow의 `applies_to` 대조는 작업을 만드는 코드가 검사한다.
  - 타입은 `node packages/schemas/src/generate.ts`가 스키마에서 만든다. 도구는 `json-schema-to-typescript`다. 결과 `src/generated/*.ts`를 커밋하고 손으로 고치지 않는다. 시험이 다시 생성해 비교한다.
  - 타입은 `allOf`의 조건부 규칙을 표현하지 않는다. 그 규칙은 `validate`가 검사한다.

### 5.6 `docs/ste-ko.md`와 `AGENTS.md` 초안 (W0-13, W0-15)

- `docs/ste-ko.md`: §19.1 규칙 8개, §19.4 규칙 5개, 금지어 목록, 용어집 위치, 예시(고치기 전·후)를 둔다. 검사기 규칙 ID와 1:1로 연결한다.
- `AGENTS.md` 초안: §11.4의 기본 행동 규칙 6개, 저장소 구조 요약(§18), 검사 명령, 하지 말 것. 200줄 이하.
- Skill 평가 기준선: `evals/baseline/`에 고정 과제 10개를 둔다(§15.2 규칙 5의 30개 중 Phase 0 분량). 하네스 없이(빈 `AGENTS.md`) 실행한 점수와 초안 `AGENTS.md`로 실행한 점수를 각각 3회 기록한다. 실행기는 DS-17이 만들고, Phase 0은 스크립트로 수동 실행한다.
- **W0-15 구현:**
  - `AGENTS.md`는 두 절이다. `## 기본 행동 규칙`은 모든 하네스에 공통이고, `## 이 저장소`는 Flywheel 저장소에만 해당한다. 평가는 규칙 절만 주입한다. 비교 변형은 `no_harness`(빈 파일)와 `rules`(규칙 절)다.
  - 지금은 Skill이 없다. 그래서 이 기준선은 기본 행동 규칙의 효과를 잰다.
  - 과제는 TypeScript fixture 하나에서 10개다. 규칙마다 1~2개이고, 검사는 모두 `command` 종류다. 검사는 끝 상태와 실행 기록(stream-json)의 도구 호출 순서를 본다.
  - 실행기 `evals/baseline/run.ts`는 bwrap 상자 두 개를 쓴다. 세션 상자는 API용 네트워크가 있다. 검사 상자는 네트워크가 없다. 검사는 세션이 쓴 코드를 실행하므로 상자 밖에서 돌리지 않는다.
  - 인증은 리더의 평가 전용 토큰(`claude setup-token`, `~/.config/fw/eval-oauth-token`, 권한 600)이다. 토큰은 프로세스의 환경 변수로만 넘긴다. bwrap 인자에 넣으면 다른 OS 사용자가 `/proc/<pid>/cmdline`으로 읽을 수 있다.
  - 사용률이 0.8 이상이면 남은 실행을 멈춘다. 결과는 `evals/baseline/results/`, 요약은 `evals/baseline/results.md`에 둔다.

## 6. 데이터 모델

| 파일 | 형식 | 변경 위험 등급 |
|---|---|---|
| `tools/checks/baseline/<checker>.json` | 지문 목록 | R2 |
| `tools/checks/waivers.yaml` | `{ rule, path, symbol?, reason, expires }` | R2 |
| `tools/checks/loc/exclude.txt` | 경로 패턴 | R2 |
| `docs/glossary.yaml` | `{ term, meaning, avoid[] }` | R1 |
| `packages/schemas/*.schema.json` | JSON Schema | R2 |

## 7. 인터페이스 시그니처

```ts
// tools/checks/src/types.ts
export interface Finding { rule: string; file: string; line: number; symbol?: string; measured?: number; fingerprint: string; message: string }
export interface CheckReport { schema: 1; checker: string; version: string; findings: Finding[]; ok: boolean }
export interface Checker { id: string; run(files: string[], repoRoot: string): Promise<Result<Finding[]>> }

// tools/checks/src/run.ts
export function runChecks(checkers: Checker[], files: string[], baseline: Baseline, waivers: Waiver[]): Promise<CheckReport[]>;

// tools/checks/loc/count.ts
export function countLoc(source: string, range: { startLine: number; endLine: number }, lang: Lang): number;

// packages/schemas/src/index.ts
export function validate(kind: SchemaKind, value: unknown): Result<void>;   // 구조
export function validateSemantic(kind: Exclude<SchemaKind, "task">, value: unknown, ctx: SemanticContext): Result<void>; // 교차 규칙
```

- CLI: `fw lint <loc|docs|mermaid|schema|all> [--changed-from <sha>] [--json]`. 종료 코드 0 통과, 1 새 위반, 2 입력 오류, 70 내부 오류.
- H-04(DS-03)는 `runChecks`를 함수로 부른다. 외부 프로세스를 띄우지 않는다.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 언어 해석 실패(문법 오류 파일) | `PARSE-ERROR` 위반 1건. 실패로 센다. 고칠 대상이기 때문이다 |
| 지원하지 않는 언어 | 경고만. 스택 팩을 켤 때 지원을 더한다 |
| 기준선·면제 파일 형식 오류 | 검사 전체 실패(종료 코드 2) |
| Mermaid 패키지 불러오기 실패 | 검사 전체 실패. 조용히 통과시키지 않는다 |

## 9. 보안 고려

1. 검사기, 기준선, 면제, 스키마는 R2다. 에이전트가 검사기를 바꿔 통과시키지 못한다(§12.6 규칙 4).
2. 검사기는 저장소 파일을 읽기만 한다. 네트워크를 쓰지 않는다. YAML 사용자 태그를 금지해 임의 객체 생성을 막는다.
3. 문서 검사기는 링크를 열지 않는다. 상대 경로 존재만 본다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| KPI-06 | 51줄 함수, 이유 없는 30줄 함수가 든 PR | CI 실패, 규칙 `LOC-51`, `LOC-26` |
| 추가-1 | 빈 줄 10, 주석 10이 섞인 30줄 함수 | 측정값 10줄 이하로 통과(Q-08) |
| 추가-2 | `LOC-EXCEPTION: 짧음` | `LOC-REASON` |
| 추가-3 | 기존 위반만 있는 파일을 1줄 수정 | 통과(기준선) |
| 추가-4 | 쓰이지 않는 면제 | CI 실패 |
| PL-03 | 201줄 `AGENTS.md`, 101줄 Memory 인덱스 | `DOC-INJECT` 실패 |
| 추가-5 | 없는 `§99.1` 참조, 정의 없는 `AP-99`, 범위 정의 `BH-01~04` 안의 `BH-03` 참조 | 앞의 둘은 실패, 마지막은 통과 |
| 추가-6 | 깨진 `flowchart` 블록 | `fw lint mermaid` 실패 |
| PL-10(스키마) | `on_fail`이 없는 단계를 가리키는 Workflow, 같은 역할이 만들고 검토하는 매니페스트, 정의되지 않은 필드 | 각각 실패 |
| 추가-7 | YAML 앵커와 `!!js/function` 태그 | 거부 |

## 11. 변경 범위

**만들 파일**

| 경로 | 역할 |
|---|---|
| `tools/checks/src/{types,run,baseline,waivers,cli}.ts` | 공통 실행기와 `fw lint` |
| `tools/checks/loc/{count,ts,python,treesitter}.ts`, `exclude.txt` | LOC 검사기 |
| `tools/checks/docs/{links,secref,ids,sentences,banned,terms,nounchain,inject}.ts` | 문서 검사기 |
| `tools/checks/mermaid/check.mjs` | Mermaid 검사기 |
| `tools/checks/sql/check.ts` | SQL 검사기(W1-2b) |
| `tools/checks/baseline/*.json`, `tools/checks/waivers.yaml` | 기준선, 면제 |
| `tools/checks/test/**` | 본문 10절 사례 |
| `packages/schemas/*.schema.json`, `packages/schemas/examples/**`, `packages/schemas/src/**` | 스키마와 의미 검사 |
| `docs/ste-ko.md`, `docs/glossary.yaml` | 작성 규칙, 용어집 |
| `AGENTS.md` | Platform 하네스 지시 초안 |
| `evals/baseline/**` | Skill 평가 기준선 과제와 기록 |
| `.github/workflows/checks.yml` | CI에서 `fw lint all --changed-from <base>` |

**허용 디렉터리:** `tools/checks/`, `packages/schemas/`, `docs/`, `evals/baseline/`, `.github/workflows/`(R2), 루트 `AGENTS.md`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 공통 실행기, 기준선, 면제 | → 검증: 추가-3·4 통과 |
| 2. LOC 계산기와 TS·Python 범위 찾기 | → 검증: KPI-06, 추가-1·2 통과 |
| 3. CI 연결 | → 검증: 위반 PR이 실제로 실패한다(Phase 0 종료 조건). **W0-16 결과:** 자기 기준선에 위반을 등록한 시험 PR도 `Lint`에서 실패했다(`tools/verify/github/results.md`의 LOC-CI) |
| 4. Mermaid 검사기 | → 검증: 계획서 18개 통과, 추가-6 실패 |
| 5. 문서 검사기 | → 검증: 계획서와 설계 문서에서 오탐 목록을 만들고 면제 또는 규칙 조정, 추가-5·PL-03 통과 |
| 6. 스키마 묶음과 의미 검사 | → 검증: 유효·무효 예제 전부 기대대로, PL-10(스키마), 추가-7 |
| 7. `docs/ste-ko.md`, `AGENTS.md`, 기준선 과제 | → 검증: `fw lint docs` 통과, 기준선 점수 기록 |

## 13. 하지 말 것

1. 언어마다 다른 LOC 계산 규칙을 쓰지 않는다.
2. 기존 위반 때문에 PR 전체를 막지 않는다. 새 위반만 막는다.
3. 검사기를 바꾸는 PR에서 같은 검사기로 그 PR을 통과시키지 않는다. 검사기 변경은 `main`의 검사기로 검사한다.
4. 이해 난이도 지표를 기준값 없이 실패 조건으로 켜지 않는다.

## 14. 결과

- **얻는 것:** 규칙 위반이 병합 전에 잡히고, Hook·CI·`fwb`가 같은 판단을 한다. 스키마와 예제가 데이터 계약의 실행 가능한 정본이 된다.
- **대가:** 언어별 범위 찾기 코드를 유지해야 한다. 한국어 문장 규칙은 오탐이 생겨 면제 관리가 필요하다.
- **다시 검토할 조건:** 면제가 월 20건을 넘을 때, 새 스택 팩을 켤 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 한국어 명사 연쇄 근사가 쓸 만한가, 형태소 분석기(예: 사전 기반 경량 분석기)가 필요한가? | 계획서와 설계 문서로 오탐률 측정. **결과(W0-13c):** 경고 용도로는 사전 없는 근사로 충분하다. 50건 표본에서 명사가 아닌 어절이 섞인 것은 7건이었고, 제외 목록을 더한 뒤 2건이다. 재현율은 재지 않았다. 실패 조건으로 켤 때(Phase 1) 형태소 분석기를 다시 본다 | W0-13 |
| OQ-02 | Kotlin·Swift·Go의 `tree-sitter` 범위와 공식 린터 결과가 같은가? | 스택 팩을 켤 때 비교 | Phase 2 |
| OQ-03 | 문장 길이 규칙의 지시문 판별이 계획서에서 오탐 몇 %인가? | 측정. **결과(W0-13c):** 서술문도 "~한다"로 끝나서 끝말로는 지시문을 가를 수 없다. 판별이 결과를 바꾸는 번호 목록 문장(21~25어절)은 2,336개 중 12개(0.5%)다. 그래서 번호 목록 항목의 문장을 모두 지시문으로 본다 | W0-13 |

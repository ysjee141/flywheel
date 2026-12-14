# 분석: W0-14

## 소개

- 부록 F의 W0-14다(산정 2시간, 통과 기준: 유효·무효 예제, PL-10(스키마)). DS-05 5.5의 스키마 묶음 중 `module.schema.json`과 `workflow.schema.json`을 만든다.
- 스키마로 표현할 수 없는 규칙은 코드의 의미 검사로 둔다(DS-05 5.5 마지막 항목). 위치는 `packages/schemas/src/semantic/`이다.
- 쓰는 곳은 Phase 1의 Registry 등록(DS-17 5.1 검사 1·4·6)과 Orchestrator(DS-11)다. 이 작업은 라이브러리, 스키마, 예제, 시험까지다.

## 기존 방식

- `packages/schemas`는 아직 없다. 저장소에 `module.yaml`과 `workflows/*.yaml` 파일도 없다(모듈은 Phase 1, DS-21).
- 엄격한 YAML 읽기는 이미 있다. `tools/checks/src/baseline.ts`의 `readStrictYaml`은 앵커, 별칭, 태그를 거부한다(추가-7과 같은 규칙).
- `ajv`는 설치되어 있지 않다. 의존성은 패키지마다 `pnpm-lock.yaml`로 고정하고, CI가 `pnpm install --frozen-lockfile --dir <패키지>`로 설치한다.
- `ajv` 최신은 8.20.0이다. 하위 의존성은 4개다: `fast-deep-equal`, `fast-uri`, `json-schema-traverse`, `require-from-string`.

## 원본 규칙 정리

**매니페스트 필드(§7.1, 부록 D.6, DS-21 6절):**

| 구분 | 필드 |
|---|---|
| 공통 | `id`, `version`, `layer`, `title`, `depends_on`, `optional_depends_on`, `agents[]`(`id`, `prompt`, `tools`), `skills[]`(경로 또는 `{vendor}`), `workflows`, `templates`, `memory`(`read`, `write_proposal`), `owns`, `hitl[]`(`gate`, `level`), `evals`, `scripts`(id와 해시), `roles_external` |
| 회사 모듈 추가 | `scopes`, `makers`, `reviewers`, `records`, `gates`, `approvals`, `panels` |

**Workflow(부록 D.8, DS-21 5.4):** `id`, `applies_to`(`kinds`, `max_risk`), `steps[]`, `on_fail`. 단계는 `id`, `kind`, `role` 또는 `run`, `model_tier`, `inputs`, `outputs`, `gate`다.

**의미 검사(스키마 밖):**

| 규칙 | 원본 |
|---|---|
| `on_fail`의 키와 값이 있는 단계 ID다 | D.8 표, PL-10 |
| 단계 ID가 Workflow 안에서 겹치지 않는다 | D.8 표 |
| `role`은 같은 모듈 역할, `depends_on` 모듈의 역할(`<모듈 ID>/<역할 ID>`), `platform.reviewer` 중 하나다 | D.8 규칙 3, DS-21 추가-1 |
| `make` 단계의 역할이 `review` 단계에 다시 나오지 않는다 | D.8 규칙 3, §6.8.3 규칙 1, DS-21 B-02 |
| 회사 모듈의 `makers`와 `reviewers`가 겹치지 않는다 | D.6, PL-10 |
| `run: script:<id>`의 id가 매니페스트 `scripts`에 있다 | D.8 규칙 3, DS-21 5.4 |
| 단계 `model_tier`가 역할 명세의 값보다 높지 않다 | D.8 규칙 4 |
| 종류별 필수 필드: `make`·`review`는 `role`, `check`는 `run`, `gate`는 `gate` | D.8 규칙 5 |
| 단계 순서: `make`→`make`/`check`, `check`→`make`/`review`/`gate`, `review`→`review`/`gate`, `approval:*`→`merge_gate`, 마지막은 `merge_gate` | D.8 규칙 6, X-11 |

- 단계 종류마다 필수인 필드는 스키마의 `if`/`then`으로도 쓸 수 있다. 이 작업에서는 스키마에 둔다. 오류 메시지가 필드 경로로 나오기 때문이다.

## 원본끼리 맞지 않는 곳

1. **`schema: 1`.** DS-05는 모든 스키마에 `schema: 1`을 요구한다. 계획서 §7.1과 D.8의 예시 YAML에는 이 필드가 없다.
2. **같은 모듈 역할의 표기.** D.8 예시는 `role: server.developer`다. §7.1의 `agents[].id`는 `planner`처럼 짧은 이름이다. D.8 규칙 3은 다른 모듈 역할을 `<모듈 ID>/<역할 ID>`로 쓴다. 따라서 같은 모듈 역할은 `agents[].id` 그대로(`developer`)여야 앞뒤가 맞는다.
3. **역할 명세의 `model_tier`.** 규칙 4는 `agents/*.yaml`(§6.7.1)의 값이 필요하다. `role.schema.json`은 이 작업 범위 밖이다.

## 결정이 필요한 것

1. **범위.** 제안: 스키마 2개(`module`, `workflow`)와 의미 검사, 예제, 시험만 한다. DS-05 5.5의 나머지 스키마 7개는 쓰는 작업에서 만든다. `task`는 W1 작업 명세, `plan`은 DS-11, `role`은 DS-17·DS-21, 승인 2개는 DS-10, `review-verdict`는 DS-13, `policy`는 DS-03이다.
2. **`fw lint schema` 검사기.** 제안: 이번에는 만들지 않는다. 검사할 모듈 파일이 아직 없다. `tools/checks`가 `packages/schemas`를 부르면 CI의 "main 검사기로 검사" 단계(DS-05 13절 3)도 바꿔야 한다. 모듈이 생기는 DS-21 작업에서 더한다. DS-05 1절 표에 "Phase 1"이라고 적는다.
3. **검증기.** 제안: DS-05대로 `ajv` 8.20.0을 `packages/schemas`에 더한다(2020 모드, `strict: true`). CI에 설치 줄 하나와 시험 경로 하나를 더한다. 직접 쓴 검사(fwb의 D.1 방식)는 스키마 파일이 정본이 되지 못해 택하지 않는다.
4. **YAML 읽기.** 제안: `readStrictYaml`을 `packages/schemas`로 옮기지 않고 같은 규칙을 새로 쓴다(10줄 정도). `packages`가 `tools`를 부르면 방향이 거꾸로다. 공통화는 `fw` CLI가 생길 때 한다.
5. **`schema: 1`.** 제안: 두 스키마 모두 필수로 한다. 계획서(한·영) §7.1과 D.8 예시에 `schema: 1`을 더한다.
6. **같은 모듈 역할 표기.** 제안: `agents[].id` 그대로 쓴다. D.8 예시(한·영)를 `role: developer`로 고친다. 점(`.`)이 든 역할 이름은 `platform.reviewer`만 허용한다.
7. **규칙 4(`model_tier`).** 제안: 의미 검사가 호출자에게서 역할별 등급 표를 받는다. 표에 없는 역할은 이 규칙을 건너뛴다. Registry(DS-17)가 `agents/*.yaml`을 읽어 표를 넘긴다.
8. **등록 쪽 규칙과의 경계.** 제안: DS-17 5.1의 `REG-LAYER`(id 접두와 `layer`), `REG-FILES`, `REG-OWNS`, `REG-DEPS`는 Registry 몫으로 남긴다. 이 작업은 한 매니페스트와 그 Workflow 안에서 판정할 수 있는 규칙만 맡는다.

## 모르는 것

- 회사 모듈 `panels`의 `basis`, `source` 값 목록은 D.6에 없다. 문자열로 두고 값 목록은 Phase 2에서 회사 모듈을 만들 때 정한다.
- `ajv` strict 모드가 `if`/`then`과 `examples`를 함께 쓸 때 경고를 내는지는 구현 때 확인한다.

## 참고

- plan-draft.md §6.7.1, §6.8.3, §7.1, 부록 D.6, D.8, E(X-11, PL-10)
- docs/design/DS-05-check-tools-and-schemas.md 5.5, 10(PL-10, 추가-7), 13
- docs/design/DS-17-registry-config-audit-eval.md 5.1
- docs/design/DS-21-phase1-modules.md 5.4, 6, 10(B-02, 추가-1)

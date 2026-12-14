# 설계: W0-13b2

W0-13b 설계를 그대로 잇는다(리더 승인). 바뀐 점: DOC-LINK 대상은 정규식이 아니라 CommonMark 6.3 스캐너(`inlineLinks`)로 읽는다. `<…>` 대상은 공백 허용, 맨 대상은 짝 맞는 괄호와 ASCII 구두점 앞 역슬래시 이스케이프, 그 뒤 선택 제목(`"…"`, `'…'`, `(…)`, 안의 이스케이프 허용)과 닫는 `)`가 있어야 링크다. 굵은 ID는 표 첫 칸 뒤에서만 찾는다(첫 칸 굵은 ID 한 번, 다른 칸 같은 ID는 중복).

ADR: docs/design/DS-05-check-tools-and-schemas.md (5.3 문서 검사기, 7 인터페이스, 10 추가-5·PL-03). 분석의 제안 1~6은 리더가 승인했다(2026-12-14).

## 제안 방식과 대안

- 새 검사기 `docs`(`tools/checks/docs/`). `rules`: `DOC-LINK`, `DOC-SECREF`, `DOC-ID-DUP`, `DOC-ID-UNDEF`, `DOC-INJECT`. `supports`: `.md`와 `AGENTS.md`·`MEMORY.md`.
- **항상 전체 범위.** `run(files, root)`은 받은 목록을 쓰지 않고 `git ls-files`로 대상 전체를 검사한다. 링크 대상(코드 파일 포함)이나 정의를 지우는 PR은 바뀌지 않은 파일의 참조를 깨뜨린다. 파일을 지우기만 한 PR은 바뀐 `.md`가 없어 건너뛰면 못 잡는다. 그래서 분석 제안 3의 "바뀐 `.md`가 없으면 건너뜀"은 넣지 않는다(전체 1초 미만).
- **코드 제외.** 모든 규칙은 펜스 블록과 인라인 코드(`` `…` ``)를 보지 않는다. 펜스 판별은 `mermaid/check.ts`의 CommonMark 규칙을 `fences(text)`로 내보내 함께 쓴다(`mermaidBlocks`는 그 위에서 거른다).
- **DOC-LINK** (추적 `.md` 전체): 인라인 링크 `[x](대상)`. `scheme:`(http, mailto 등)과 `#앵커`만인 링크는 건너뛴다. `#` 뒤는 떼고 퍼센트 인코딩을 푼다. `/`로 시작하면 저장소 최상위 기준, 아니면 그 파일의 폴더 기준이다. 저장소 밖이거나 없는 경로면 위반. 심볼은 링크 원문.
- **DOC-SECREF**:
  - `§N[.N…]`·`§X[.N…]`(부록 문자): 계획서 제목 번호와 맞아야 한다. 대상은 계획서와 `docs/design/**`. 한국어 파일은 `plan-draft.md`, 영문(`*.en.md`, `docs/design/en/`)은 `plan-draft.en.md`의 제목을 쓴다.
  - 제목 번호: `#`~`######` 뒤의 `N.N`, `부록 X`, `Appendix X`, `X.N`.
  - `docs/design/**`의 `본문 N절`·`section N`: 바로 앞에 `DS-nn `가 있으면 같은 폴더의 `DS-nn-*.md` 제목, 없으면 그 문서 제목과 맞춘다. 심볼은 참조 원문.
- **DOC-ID-DUP / DOC-ID-UNDEF** (한국어 묶음: `plan-draft.md` + `docs/design/*.md`, 영문 묶음: `plan-draft.en.md` + `docs/design/en/*.md`, 묶음끼리 따로):
  - ID 모양: `[A-Z][A-Z0-9]{0,5}(-[A-Z]+)*-[0-9]+[a-z]?`.
  - 정의: 표 행의 첫 칸 전체가 ID나 범위(`BH-01~04`)인 것, 또는 `**ID**` 굵은 글씨.
  - DUP: 같은 파일에서 단일 ID 정의가 두 번 이상이면 위반(파일을 넘나드는 중복은 인용이므로 보지 않는다. 범위 정의는 DUP에 세지 않는다).
  - UNDEF: 참조가 묶음 전체의 단일 정의, 범위 정의(같은 접두어·같은 자릿수 안의 번호), 또는 글자 꼬리를 뗀 기본 ID(`V-03b` → `V-03`) 중 하나에 맞으면 정의된 것이다.
  - 파일마다 다시 매기는 접두어 `OQ`, `AC`는 그 파일 안의 정의만 본다.
  - 고정 제외: `SHA-256`, `UTF-8`, `P-256`(ID가 아닌 표준 이름).
  - 심볼은 ID. 같은 파일에서 같은 심볼이 또 나오면 `~2`, `~3`(W0-13a와 같은 방식, 기준선 1건이 복사본을 숨기지 못한다).
- **DOC-INJECT**: 추적 파일 중 이름이 `AGENTS.md`이면 200줄, `MEMORY.md`이면 100줄 초과가 위반. Memory 인덱스 실제 경로는 Phase 1(DS-15)에서 고친다.
- **기존 위반**: 바로잡을 곳이 분명한 문서 결함은 이 작업에서 고치고, 나머지(체크리스트의 일반 언급, 규칙 ID `LOC-26`, 예시 `AP-99`, 결과표에만 있는 행 `L-10`, 보관용 `draft/`의 링크 등)는 `baseline/docs.json`에 넣는다. 고친 것과 넣은 것은 PR 본문에 적는다.
- 대안: 바뀐 파일만 검사하고 교차 규칙은 main push에 맡긴다. 깨진 참조가 병합된 뒤에야 잡힌다. 탈락.
- 대안: 정의를 계획서에만 둔다. 설계 문서 고유 ID(`AP-`, `GH-` 등 일부)가 정의 없음이 된다. 탈락.
- 대안: 규칙마다 검사기를 따로 둔다. DS-05 5.3은 문서 검사기 하나다. 탈락.

## 구조

```mermaid
flowchart LR
  CLI["cli.ts docs|all"] --> D[docs 검사기]
  D --> LS[git ls-files 대상 전체]
  LS --> STRIP[펜스와 인라인 코드 제외]
  STRIP --> L[DOC-LINK]
  STRIP --> S[DOC-SECREF]
  STRIP --> I[DOC-ID-DUP, DOC-ID-UNDEF]
  LS --> J[DOC-INJECT]
  L & S & I & J --> RUN["runChecks<br/>baseline/docs.json"]
```

- 파일: `docs/check.ts`(검사기, 대상 목록, 코드 제외), `docs/links.ts`, `docs/secref.ts`, `docs/ids.ts`, `docs/inject.ts`. 각 규칙은 `(파일 내용들) → Finding[]` 순수 함수로 두어 시험한다.
- CLI의 `CHECKERS`에 `docsChecker`를 더한다. CI의 PR 루프 `for c in loc mermaid`에 `docs`를 더한다(기준 커밋에 `tools/checks/docs/`가 없으므로 이 PR에서는 PR 쪽 검사기로 돈다).

## 시험 계획

### 시험 사례

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1 | `a_(b).md`(있음), `gone_(c).md`, `<gone file.md>`, `missing\(part.md`, `x\)y.md`, `dir\file.md`(역슬래시 그대로), 제목 `"a \" b"` 뒤 없는 대상, `[u](not a link)` | 없는 대상만 DOC-LINK, 링크 아님은 건너뜀 |
| AC-1 | 없는 파일 링크, 저장소 밖 링크, http·mailto·`#앵커`, `대상#앵커`, `%20` 인코딩, `/`로 시작, 펜스·인라인 코드 안 링크 | 앞 둘만 DOC-LINK |
| AC-1 | 링크된 `.ts` 파일을 지운 커밋을 `--changed-from`으로 검사(바뀐 `.md` 없음) | DOC-LINK 1건 |
| AC-2 | `§99.1`, `§5.3`, `§D.1`, 영문 파일의 `§`(영문 계획서 제목), `DS-10 본문 5.8절`, `본문 99절` | `§99.1`, `본문 99절`만 위반 |
| AC-3 | `AP-99`, `BH-01~04` 안의 `BH-03`, `V-03b`(V-03 정의), 같은 파일 `H-09` 두 번, 계획서와 설계 문서에 같은 ID, 다른 파일의 `OQ-01`만 있을 때 `OQ-01` 참조, `SHA-256`, 같은 위반 두 번 | `AP-99`, 같은 파일 중복, 다른 파일 OQ 참조가 위반, 두 번째는 `~2` |
| AC-4 | 201줄 `AGENTS.md`, 101줄 `MEMORY.md`, 200줄·100줄 | 앞 둘만 DOC-INJECT(PL-03) |
| AC-5 | 이 저장소 `cli.ts docs`, `all` | 0, 새 위반 0건. 기준선을 지운 저장소에서는 1 |
| AC-6 | 이 PR의 checks 기록과 checks.yml | docs가 PR 쪽 검사기로 돈다(수동) |

- 새 시험이 고치기 전 코드(검사기 없음)에서 실패하는지, 규칙 분기를 하나씩 되돌려 실패하는지 확인한다.

### 단계별 검증

1. `fences` 내보내기, mermaid 시험 그대로 통과
2. 규칙 4종과 시험(AC-1~4)
3. 검사기 연결, 저장소 위반 정리와 기준선, AC-5
4. CI 루프, DS-05(한·영) 5.3에 W0-13b 구현 한 줄, fwb verify → 리뷰(R2)

- verify 명령은 W0-13a와 같다(`node --test tools/checks/test/ tools/fwb/test/`). docs 검사기는 새 의존성이 없어 깨끗한 복제본에서도 돈다.

## 작업

### 변경 범위

- `tools/checks/**`(docs 검사기, cli, mermaid 펜스 내보내기, 기준선, 시험), `.github/workflows/checks.yml`, DS-05(한·영), 위반을 고칠 문서(`plan-draft*.md`, `docs/design/**`)

### 자기 수정 변경 목록

- `tools/checks`(R2 하네스)와 CI. fwb 코드는 바꾸지 않는다. loc·mermaid는 기준 커밋 검사기로, docs는 PR 쪽으로 돈다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. loc·mermaid 기준선은 바꾸지 않는다.

## 하지 말 것

- 문장 규칙(W0-13c), DOC-TEMPLATE(Phase 1)을 넣지 않는다.
- 링크를 열거나 네트워크를 쓰지 않는다(DS-05 9). 앵커 존재는 보지 않는다.
- 위반을 없애려고 규칙을 문서에 맞춰 느슨하게 바꾸지 않는다. 고치거나 기준선에 넣는다.

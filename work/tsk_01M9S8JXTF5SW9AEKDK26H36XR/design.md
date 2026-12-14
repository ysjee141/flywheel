# 설계: W0-13c

ADR: docs/design/DS-05-check-tools-and-schemas.md (5.3 문서 검사기, 5.6 ste-ko.md, 6 용어집, 13 하지 말 것, 15 OQ-01·OQ-03).

리더 결정(2026-12-14): 분석의 제안 2~6을 승인했다. 제안 1(대상)은 A안으로 정했다. 영문 문서에도 문장 길이와 금지어를 적용한다. 용어집과 명사 연쇄는 한국어에만 적용한다.

## 제안 방식과 대안

- 기존 `docs` 검사기에 규칙 4개를 더한다. 새 검사기를 만들지 않는다(DS-05 5.3은 문서 검사기 하나다).
- **대상(`sentences.ts`의 `proseLang(file)`).** 결과는 `ko`, `en`, 없음 중 하나다.
  - 한국어: `plan-draft.md`, `docs/**`(`docs/design/en/` 제외), `work/*/`의 `analysis.md`·`design.md`·`retro.md`.
  - 영문: `plan-draft.en.md`, `docs/design/en/**`, 루트 `CONTRIBUTING.md`·`SECURITY.md`.
  - 나머지는 검사하지 않는다. 예: `draft/`, `templates/`, 시험 결과 표, `request-draft.md`.
- **문장 뽑기.** 펜스 블록은 뺀다. 표 행, 제목, 인용 블록, HTML 주석 줄도 뺀다.
  - 문단은 빈 줄이나 목록 표시로 나눈 연속 줄이다. 목록 항목은 새 문단을 시작한다.
  - 인라인 코드는 어절 하나(`CODE`)로 바꾼다. 링크는 글자만 남긴다. 굵은 글씨 표시와 HTML 태그는 지운다.
  - 문장은 `.`, `?`, `!` 뒤의 공백에서 나눈다. 위반의 줄은 문장이 시작한 줄이다.
- **DOC-SENT.** 어절(영문은 단어)은 공백으로 나눈 단위다. 번호 목록 항목 안의 문장은 지시문이고 20어절까지다. 나머지는 서술문이고 25어절까지다. 측정값은 어절 수다.
- **DOC-BANNED.** 큰따옴표(`"…"`, `“…”`) 안은 언급이므로 보지 않는다.
  - 한국어: 어절 "적절히", "가능하면"으로 시작하는 어절. "등"이 자기 어절인 경우(뒤에 조사나 구두점만).
  - 영문: 단어 경계의 `appropriately`, `if possible`, `etc.`(대소문자 무시).
- **DOC-TERM.** 한국어만 본다. `docs/glossary.yaml`의 `avoid` 말이 어절 앞에 오고 뒤에 조사나 구두점만 있으면 위반이다. 큰따옴표 안은 보지 않는다. 메시지는 대신 쓸 용어를 알린다.
- **DOC-NOUNCHAIN.** 한국어만 본다. 경고다.
  - 용어집의 여러 어절 용어(예: 위험 등급)를 먼저 한 단어로 묶는다.
  - 맨 명사는 조사·어미로 끝나지 않는 두 글자 이상 한글 어절이다. 부사·관형사 제외 목록에 있으면 맨 명사가 아니다.
  - 맨 명사가 3개 이상 이어지면 위반이다. 마지막 어절은 맨 명사 뒤에 격조사가 붙어도 된다.
- **경고.** `Finding`에 `warn?: boolean`을 더한다. `runChecks`는 경고만 남으면 통과로 본다. CLI는 경고 줄 앞에 `warning`을 붙인다. 경고도 기준선에 넣어 새 경고만 보이게 한다.
- **심볼.** SENT는 문장 sha256 앞 8자다. BANNED·TERM은 `말@문장 해시`다. NOUNCHAIN은 연쇄 원문이다. 같은 위반이 또 나오면 기존 `~2` 방식을 따른다.
- **용어집.** `docs/glossary.yaml`은 `{ schema: 1, terms: [{ term, meaning, avoid[] }] }`이다. 계획서 §4.1의 용어 20개와 뜻을 옮긴다. `avoid`는 리더 ← 창업자, 대표님, 오너, 사장만 넣는다.
  - 읽기는 waivers와 같은 YAML 설정을 쓴다(앵커·별칭·사용자 태그 금지).
  - 파일이 없거나 형식이 틀리면 입력 오류(종료 코드 2)다.
  - 계획서 §4.1(한·영)에 "정본은 `docs/glossary.yaml`"이라는 한 줄을 더한다.
- **`docs/ste-ko.md`.** §19.1 규칙 8개와 §19.4 규칙 5개를 규칙 ID와 잇는다. 금지어 목록(한·영), 용어집 위치, 고치기 전·후 예시를 둔다. 예시는 표 안에 두어 검사 대상에서 빠진다. 검사할 수 없는 규칙은 "리뷰로 확인"이라고 적는다.
- **기존 위반.** 고치지 않고 `baseline/docs.json`에 넣는다. 이 작업이 새로 쓰는 문서(`ste-ko.md`, 이 작업의 `work/` 파일)는 위반 없이 쓴다.
- **OQ 답.** DS-05(한·영) 15절의 OQ-01·OQ-03에 분석의 측정값과 답을 적는다. 5.3에 W0-13c 구현 한 줄을 더한다.
- 대안: 지시문을 끝말("~한다/~하라")로 가른다. 서술문도 같은 끝말을 써서 가를 수 없다(OQ-03). 탈락.
- 대안: 명사 연쇄에 형태소 분석기를 쓴다. 의존성과 사전이 커진다. 경고 용도에는 근사로 충분하다(OQ-01). 탈락.
- 대안: 경고를 기준선에서 뺀다. 매 실행마다 기존 경고 200여 건이 나와 새 경고가 묻힌다. 탈락.

## 구조

| 파일 | 내용 |
|---|---|
| `tools/checks/docs/sentences.ts` | `proseLang`, `sentencesOf(doc)`, `sentFindings`, `bannedFindings` |
| `tools/checks/docs/terms.ts` | `readGlossary(root)`, `termFindings` |
| `tools/checks/docs/nounchain.ts` | `nounchainFindings`(경고) |
| `tools/checks/docs/check.ts` | `Doc`에 `text`(펜스만 비운 줄)를 더하고, 규칙 4개를 잇는다. `rules`에 새 ID 4개 |
| `tools/checks/src/types.ts`, `run.ts`, `cli.ts` | `warn` 필드, 통과 판정, 경고 출력 |

- `checkDocs(docs, exists, glossary)`로 용어집을 받는다. 시험은 파일 없이 용어집을 넘긴다.
- 새 의존성은 없다(`yaml`은 이미 있다).

## 시험 계획

### 시험 사례

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1 | 서술문 25·26어절, 번호 목록 문장 20·21어절, 글머리표 목록 문장 21어절, 두 줄에 걸친 문장, 인라인 코드 여러 단어, 표·펜스·제목 안 긴 문장, 영문 26단어 | 26어절, 번호 21어절, 두 줄 합친 초과, 영문 26단어만 DOC-SENT |
| AC-2 | "적절히", "가능하면", "(A, B 등)", "등급", "등록", 큰따옴표 안 "등", 영문 etc.·appropriately·if possible, 영문 "etcetera" | 따옴표 밖 금지어만 DOC-BANNED |
| AC-3 | 용어집 avoid "창업자"에 "창업자가", "창업자금", 큰따옴표 안 "창업자", 영문 파일의 창업자. 앵커가 든 용어집, 없는 용어집 | "창업자가"만 DOC-TERM. 잘못된 용어집은 종료 코드 2 |
| AC-4 | "에이전트 설정 감사 결과를", "리뷰 토큰 비율", "위험 등급 변경"(용어 묶음), "다른 작업 기록을", 영문 파일 | 앞의 둘만 DOC-NOUNCHAIN, `warn: true`, 경고만 있으면 종료 코드 0 |
| AC-5 | 이 저장소에서 `cli.ts docs`, `all` | 0, 새 위반 0건. 기준선을 비운 복사본에서는 1. 대상 밖 파일(`draft/`, `request-draft.md`)의 긴 문장은 위반 아님 |
| AC-6 | `docs/ste-ko.md`, `docs/glossary.yaml` | 규칙 13개가 모두 규칙 ID나 "리뷰로 확인"에 이어진다. 용어 20개가 §4.1과 같다 |

- 새 시험이 고치기 전 코드에서 실패하는지 확인한다. 규칙 분기를 하나씩 되돌려도 확인한다.

### 단계별 검증

1. `warn` 필드와 통과 판정, run 시험
2. 문장 뽑기, SENT·BANNED와 시험(AC-1, AC-2)
3. 용어집, TERM·NOUNCHAIN과 시험(AC-3, AC-4)
4. 검사기 연결, 기준선, AC-5
5. `ste-ko.md`, `glossary.yaml`, 계획서 §4.1 한 줄, DS-05(한·영)
6. fwb verify를 돌린 뒤 리뷰한다(R2).

- verify 명령은 W0-13b2와 같다(`node --test tools/checks/test/ tools/fwb/test/`).

## 작업

### 변경 범위

- `tools/checks/**`(docs 검사기, 공통 실행기의 경고, 기준선, 시험)
- `docs/ste-ko.md`, `docs/glossary.yaml`, DS-05(한·영)
- `plan-draft.md`, `plan-draft.en.md`(§4.1 한 줄)
- CI 파일은 바꾸지 않는다. 루프에 `docs`가 이미 있다.

### 자기 수정 변경 목록

- `tools/checks`(R2 하네스)를 바꾼다. fwb 코드는 바꾸지 않는다.
- PR에서는 기준 커밋(main)의 docs 검사기가 돈다. 따라서 새 규칙은 PR CI에서 돌지 않는다. 병합 뒤 main push에서 처음 돈다. 리뷰 때는 로컬 실행 기록을 근거로 준다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. loc·mermaid 기준선은 바꾸지 않는다.

## 하지 말 것

- 명사 연쇄를 실패 조건으로 켜지 않는다(DS-05 13절 4).
- 기존 위반을 없애려고 문서를 고치거나 규칙을 느슨하게 바꾸지 않는다. 기준선에 넣는다.
- 수식 거리, 드문 n-gram 지표, DOC-TEMPLATE을 넣지 않는다(Phase 1).
- `request-draft.md`를 고치지 않는다. 리더가 직접 쓴 글이다.

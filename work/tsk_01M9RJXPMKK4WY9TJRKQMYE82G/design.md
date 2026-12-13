# 설계: W0-13a

ADR: docs/design/DS-05-check-tools-and-schemas.md (5.4 Mermaid 검사기, 7 인터페이스. 새 의존성 mermaid 11.17.2, jsdom 31.2.0은 리더 승인)

## 제안 방식과 대안

- `Checker`에 `rules`(자기 규칙 ID 목록)와 `supports(file)`를 더한다. 면제는 규칙 주인 검사기만 판정하고, 파일 목록은 검사기마다 거른다.
- `cli.ts <loc|mermaid|all>`: 검사기마다 `runChecks`를 부르고 기준선은 `baseline/<id>.json`이다. 종료 코드는 검사기별 결과의 최댓값이다.
- `mermaid/check.ts`: 줄 단위 펜스 판별(CommonMark: 들여쓰기 0~3칸, ``` 또는 ~~~ 3개 이상, 닫는 펜스는 같은 문자·같거나 긴 길이·정보 문자열 없음). 정보 문자열의 첫 단어가 정확히 `mermaid`인 블록만 모은다. 닫히지 않으면 문서 끝까지다.
  - jsdom으로 전역 6개를 둔 뒤 `import("mermaid")`. 실패하면 `Result` 오류 → 종료 코드 70.
  - 블록마다 `await mermaid.parse(text)`. 예외면 `MERMAID-PARSE`(줄 = 블록 첫 내용 줄, 심볼 = 블록 원문 sha256 앞 8자). 블록이 옮겨져도 지문이 같다.
- 대안: 검사기마다 CLI를 따로 둔다. 기준선·면제·종료 코드 처리가 둘로 갈라진다. 탈락.
- 대안: 정규식 하나로 ```mermaid ... ``` 를 찾는다. 바깥 펜스 안 예시와 ~~~를 틀린다. 탈락.
- 대안: mermaid 12. DS-05와 다르고 바꾸면 모든 문서를 다시 검사해야 한다(5.4). 탈락.

## 구조

```mermaid
flowchart LR
  CLI["cli.ts loc|mermaid|all"] --> LIST[git ls-files 또는 diff]
  LIST -->|supports| LOC[loc 검사기]
  LIST -->|supports .md| MER[mermaid 검사기]
  LOC & MER --> RUN["runChecks<br/>기준선 baseline/id.json<br/>면제는 rules 주인만"]
  RUN --> EXIT[종료 코드 최댓값]
```

- `listFiles(root, changedFrom, supports)`: `exclude.txt`는 loc만 쓴다(생성 코드 목록). mermaid는 추적되는 모든 `.md`.
- 어느 검사기의 `rules`에도 없는 면제 규칙은 입력 오류(2)다. 오타 면제가 조용히 남지 않는다.
- CI: PR은 `for c in loc mermaid`로 검사기마다 기준 커밋에 `tools/checks/<c>/`가 있으면 기준 커밋 것, 없으면 PR 쪽 것으로 `--changed-from` 검사. main push는 `all`.

## 시험 계획

### 시험 사례

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1 | 깨진 flowchart가 든 .md를 커밋한 임시 저장소 | 1, MERMAID-PARSE, 줄 번호, 메시지 |
| AC-1 | 이 저장소 전체 | 0건 |
| AC-2 | ```·~~~, 3칸·4칸 들여쓰기, ````` 바깥 펜스 안 ```mermaid, 닫히지 않은 펜스, 인라인 언급, mermaidx | 블록 목록이 기대와 같다(함수 단위 시험) |
| AC-3 | 불러오기 함수를 실패하게 주입 | run이 오류 → CLI 70 |
| AC-4 | loc 면제만 있는 저장소에서 mermaid·all | WAIVER-UNUSED 없음 |
| AC-4 | 모르는 규칙 면제, 모르는 검사기, all+--baseline, all+--write-baseline | 2 |
| AC-4 | loc 1·mermaid 0 → all | 1. 기존 run.test.ts 그대로 통과 |
| AC-5 | 이 PR의 checks 기록 | Mermaid가 PR 쪽으로 돈다(수동) |

- 새 시험이 고치기 전 코드에서 실패하는지 확인한다(코드 파일만 되돌려서).

### 단계별 검증

1. 실행기·CLI 넓히기, loc 시험 그대로 통과
2. mermaid 검사기와 시험, 저장소 전체 0건
3. CI 단계, fwb verify → 리뷰(R2)

- fwb verify의 깨끗한 복제본에는 node_modules가 없다(FB-0008). 그래서 verify 명령은 시험만 두고(의존성이 필요한 시험은 건너뜀), 저장소 전체 `cli.ts all` 검사는 CI와 로컬 `run.test.ts`가 맡는다. 처음 verify에서 `cli.ts all`이 AC-3대로 70으로 멈춰 뺐다.

## 작업

### 변경 범위

- `tools/checks/**`, `.github/workflows/checks.yml`, DS-05(한·영) 5.4에 W0-13a 구현 한 줄

### 자기 수정 변경 목록

- `tools/checks`(R2 하네스)와 CI. fwb 코드는 바꾸지 않는다. 이 PR의 loc는 기준 커밋 검사기로, mermaid는 기준 커밋에 없으므로 PR 쪽으로 돈다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. 기준선 loc.json은 바꾸지 않는다.

## 하지 말 것

- 문서 규칙을 넣지 않는다(W0-13b·c).
- loc 기준선과 계산 규칙을 바꾸지 않는다.
- 렌더링하지 않는다. 네트워크를 쓰지 않는다.

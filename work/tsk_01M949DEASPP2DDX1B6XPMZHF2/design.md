# 설계: W0-8

## 제안 방식과 대안

- **병합 뒤 회고(OQ-05 답):** `fwb retro <id>`를 다음 작업의 브랜치에서 실행한다. 회고 기록은 그 작업의 PR로 `main`에 들어간다.
  - 대안 1: `finalize`가 회고까지 쓴다. 병합 뒤라 `main`에 쓸 수 없어 탈락.
  - 대안 2: 회고만 담는 별도 PR. fwb 밖의 PR이 생겨(리더 확인 없는 병합 경로) 탈락.
- **대장:** DS-02 5.10의 `work/feedback.jsonl`. 항목 설명 필드 `summary`를 더한다(예에 빠져 있다).
- **같은 원인:** 회고에서 `- FB-0003 설명`으로 적으면 반복으로 센다. 글 유사도 자동 판정은 하지 않는다.
- **실험 모드(OQ-06):** 이번에 만들지 않는다. 필드 이름만 `mode`(값 `task`·`experiment`, 기본 `task`)로 정해 DS-02에 적는다. Phase 0에 실험 작업이 아직 없다.

## 구조

- `tools/fwb/src/retro.ts`(새 파일)
  - `startRetro(c)`: 조건은 마지막 기록이 `confirm-merge`, `origin/main:work/<id>/confirm-merge.json` 있음(격리 git `cat-file -e`), `retro.md` 없음. 아니면 `FWB-STAGE`. 사슬에서 시작·확인 시각, 벽시계 시간, 되돌리기·리뷰 횟수를 계산해 양식을 쓴다(절: `## 실제 시간`, `## 잘못된 점`, `## 개선 후보`). 기록: `{actor: agent, stage: retro, action: retro, files: {}}`.
  - `parseCandidates(text)`: `## 개선 후보` 절의 `- ` 줄만 본다. `- [분류] 영향 설명`(분류: 제품·플랫폼·하네스·지식·운영 → product·platform·harness·knowledge·ops, 영향 1~3) 또는 `- FB-nnnn 설명`. 다른 모양은 줄 번호와 함께 `FWB-RETRO`. 절 안 글이 "없음"뿐이면 빈 목록.
  - `advance`의 retro 분기: 세 절 확인 → 후보를 대장에 반영(새 번호는 최대+1, 4자리) → 대장 전체를 쓴 뒤 `done` 기록(`files: { retro.md, feedback.jsonl }`). 검사는 쓰기 전에 모두 끝낸다.
- `tools/fwb/src/feedback.ts`(새 파일): 대장 읽기·쓰기, `list`(closed·dropped 제외, `impact*repeat` 내림차순, 같으면 `at` 오름차순), `set`(상태 `open|working|checking|closed|dropped`, working은 `success_signal`·`check_date` 필요, closed·dropped는 `outcome` 필요).
- 대장 한 줄: `{id, source, refs, category, impact, repeat, status, summary, success_signal, check_date, outcome, at}`.
- `stages.ts`
  - `buildChecks`: 다른 작업 경로 예외. `work/feedback.jsonl`, 그리고 `work/<other>/retro.md`·`chain.jsonl` 중 base 사슬이 `confirm-merge`로 끝나고 HEAD 사슬이 base 사슬 + `retro`·`done` 기록뿐이며 `verifyChain`을 통과하는 경우만 허용.
  - `open()`: id 없는 명령은 `retro` 단계 작업을 진행 중으로 세지 않는다.
- `cli.ts`: `fwb retro <id>`, `fwb feedback`, `fwb feedback set <FB> --status <s> [--signal] [--check-date] [--outcome]`.
- `review/review.ts`: complete = 이번 실행에서 모든 리뷰어 판정이 저장됨(AC-5).

## 시험 계획

### 시험 사례

- `tools/fwb/test/retro.test.ts`(새 파일, Sandbox와 가짜 gh로 작업 하나를 병합까지 보낸 뒤 다른 작업 브랜치에서):
  - AC-1: 병합된 작업 → 양식과 사실 값, 사슬 기록. 병합 안 된 작업(origin/main에 confirm-merge.json 없음), review 단계 작업, 두 번째 retro → 거부.
  - AC-2: 새 항목·기존 항목·버림 항목 다시 열기, 틀린 줄·없는 FB·절 누락 → `FWB-RETRO`이고 대장 해시 그대로.
  - AC-3: retro 변경을 실은 작업의 build→verify 통과. 다른 작업의 `task.yaml` 변경, 사슬 앞부분 변경, 병합 안 된 작업 사슬 변경 → `FWB-PATH`. id 없는 `fwb advance`가 retro 작업을 고르지 않음.
  - AC-4: 정렬과 `set` 규칙.
- `review.test.ts`: AC-5(이전 실행 Codex 파일이 있고 이번 Codex가 유출로 버려짐 → review.json 없음).

### 단계별 검증

1. retro.ts·feedback.ts와 시험 → `node --test tools/fwb/test/`
2. stages.ts 예외와 시험
3. review.ts 수정과 시험
4. 이 브랜치에서 지난 8개 작업 회고(AC-6), `fwb feedback` 출력 확인
5. DS-02·런북 → verify → 리뷰

## 작업

### 변경 범위

- `tools/fwb/src/retro.ts`, `feedback.ts`(새), `stages.ts`, `cli.ts`, `review/review.ts`, `tools/fwb/test/retro.test.ts`(새), `review.test.ts`
- `docs/design/DS-02-build-harness-fwb.md`·`en/`: 4절 상태도(merge→retro는 다음 작업 브랜치에서), 5.10 필드, 15절 OQ-04·05·06 답
- `docs/runbooks/fwb.md`: 회고와 대장 절
- `work/<지난 작업>/retro.md`·`chain.jsonl`, `work/feedback.jsonl`(AC-6, 위 예외로 허용)

### 자기 수정 변경 목록

- fwb 자신을 바꾼다(R2). 확인과 병합은 main 경로의 fwb로 한다. 이 브랜치의 AC-6 회고 기록은 이 브랜치의 fwb로 쓴다. main 경로 fwb의 `confirm merge`는 범위 검사(`buildChecks`)를 다시 하지 않고 재검증과 해시 확인만 하며, ID 없이 고를 때 done 작업을 세지 않으므로 이 기록 때문에 막히지 않는다(`confirm.ts` 확인).

## 되돌리기

- 코드는 PR 되돌리기로 끝난다. 회고 기록과 대장은 데이터라 남겨도 해가 없다. 되돌린 뒤 `open()`의 retro 제외만 사라진다.

## 하지 말 것

- 회고나 대장에 인증 값, 고객 정보, 리더 평가를 쓰지 않는다(§9.7.3 규칙 7·8).
- 대장 항목을 글 유사도로 자동 합치지 않는다.
- 다른 작업의 `task.yaml`, 판정, 확인 기록을 바꾸지 않는다.
- 실험 모드 코드를 만들지 않는다.

## 구현 중 바뀐 점

- retro→done은 명세 검사(`specProblems`, 동결 확인)를 건너뛴다. 병합 뒤에는 명세가 바뀌지 않고, 옛 작업의 task.yaml이 그 뒤 강화된 검사에 걸려 회고가 막히면 안 된다.
- `chain.ts`에서 사슬 검사를 `verifyEntries`로 떼었다(범위 예외가 base·HEAD의 사슬 글을 직접 검사한다).
- AC-6 중 실수: W0-7 회고에서 FB 번호를 미리 짐작해 적어 e2e 항목(FB-0008) 대신 FB-0006을 올렸다. 커밋 전이라 W0-7의 done 기록 한 줄과 대장 변경을 되돌리고 고쳐 다시 advance했다. 회고를 쓸 때 `fwb feedback`으로 번호를 먼저 확인한다(런북에 적음).
- 1차 리뷰 반영: 분류는 자기 속성만 인정(`constructor` 같은 상속 이름 거부). 확인 날짜는 실제 달력 날짜만. working으로 바꿀 때는 그 명령에 `--signal`과 `--check-date`가 있어야 한다(이전 값 재사용 안 됨). 범위 예외 강화: 대장은 base에 있던 항목이 사라지면 안 되고 번호가 겹치면 안 된다. 병합된 작업의 retro.md 변경은 사슬에 retro·done 기록이 덧붙어야 하고, done이 있으면 그 기록의 retro.md 해시와 같아야 한다.
- 2차 리뷰 반영: 없는 달(2026-13-01)은 `toISOString`이 RangeError를 냈다 → `toJSON()`(잘못된 날짜는 null)로 바꿔 `FWB-FEEDBACK`. 2차 Codex 판정이 `id_token` 조각으로 버려진 원인을 찾았다: 시험 파일의 가짜 JWT가 실제 토큰과 공개 머리 18자를 공유한다(모든 RS256 JWT가 같은 머리). W0-7 1차 폐기도 같은 원인으로 보인다. JWT 모양 값은 조각을 본문·서명에서만 만든다. 전체 값 일치는 머리까지 그대로 본다. 남는 한계: 전체 토큰의 base64 조각 중 머리 부분은 보지 않는다.

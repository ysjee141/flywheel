# 설계: W0-12

ADR: docs/design/DS-05-check-tools-and-schemas.md (새 패키지 `tools/checks`와 의존성 `typescript` 6.0.3, `yaml` 2.9.1)

## 제안 방식과 대안

- DS-05 5.1·5.2·7절대로 만든다. 언어별 코드는 "함수 범위"와 "코드 토큰이 있는 줄 집합"만 주고, 세기·판정·지문·기준선·면제는 공통 코드가 한다.
- 대안: ESLint `max-lines-per-function`. 빈 줄·주석 처리가 Q-08과 달라 탈락(DS-05 5.2).
- 대안: 정규식으로 함수 찾기. 중첩과 문자열 안 괄호에서 틀려 탈락.

## 구조

- `tools/checks/package.json`(`typescript` 6.0.3, `yaml` 2.9.1, 정확한 버전), `pnpm-lock.yaml`.
- `src/types.ts`: `Finding`, `CheckReport`, `Checker`, `Result`(DS-05 7절).
- `loc/count.ts`: `countLoc(codeLines: Set<number>, range)` = 범위 안 코드 줄 수. `judge(fn, lines)` → `LOC-51`·`LOC-26`·`LOC-REASON`.
- `loc/ts.ts`: TS 컴파일러 API로 함수 선언·메서드·생성자·접근자·함수 식·화살표 함수 범위와 심볼. 스캐너로 코드 줄 집합. 파싱 진단이 있으면 `PARSE-ERROR`.
- `loc/python.ts` + `loc/py_ranges.py`: `python3 -I`로 `ast`(FunctionDef, AsyncFunctionDef, 데코레이터는 범위 밖)와 `tokenize`(COMMENT·NL·NEWLINE·INDENT·DEDENT 외 토큰의 줄) 결과를 JSON으로 받는다. `SyntaxError`면 `PARSE-ERROR`.
- `loc/check.ts`: 파일 목록 → 확장자로 언어 고르기(`.ts .mts .cts .tsx .js .mjs .cjs .jsx`, `.py`), `exclude.txt` 패턴으로 빼기.
- `src/baseline.ts`·`src/waivers.ts`: 기준선 `{schema:1, checker, fingerprints[]}`, 면제 `[{rule, path, symbol?, reason, expires}]`(YAML, 앵커·별칭·사용자 태그 거부). 형식 오류는 종료 코드 2. 쓰이지 않은 면제는 `WAIVER-UNUSED`, 기한 지난 면제는 `WAIVER-EXPIRED`(대상 파일을 검사한 경우).
- `src/run.ts`: `runChecks` → 지문 기준선·면제 적용 → 새 위반만 `findings`.
- `src/cli.ts`: `loc [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>]`. 종료 0·1·2·70. `--changed-from`은 `git diff --name-only --diff-filter=d <sha>...HEAD`.
- 지문: `sha256(rule|file|symbol)` 앞 16자. 측정값 구간은 규칙 ID가 대신한다(26~50 → LOC-26, 51 이상 → LOC-51).
- 심볼: `클래스.메서드`, 변수에 담긴 함수는 변수 이름, 익명은 `바깥>arrow#n`(바깥 안 순번).
- `.github/workflows/checks.yml`: checkout `fetch-depth: 0`, `pnpm install … --dir tools/checks`, 시험 목록에 `tools/checks/test/`, 그리고 LOC 단계:
  - PR: 기준 커밋에 `tools/checks/src/cli.ts`가 있으면 `git worktree add`로 기준 트리를 꺼내 의존성을 깔고 그 cli를 `--root $GITHUB_WORKSPACE --changed-from <base>`로 돌린다. 없으면 PR 쪽 cli.
  - main push: PR 쪽 cli로 전체 검사(기준선과 맞는지).
- `tools/fwb/src/stages.ts`: `HARNESS`에 `tools/checks/**` 추가(검사기·기준선·면제는 R2).

## 시험 계획

### 시험 사례

- `tools/checks/test/loc.test.ts`: KPI-06(TS·Python), 추가-1(빈 줄·주석 섞인 30줄), 추가-2(`LOC-EXCEPTION: 짧음`), 이유 있는 30줄 통과, 51줄은 이유가 있어도 실패, 여러 줄 문자열 안 주석 기호, 중첩·화살표·메서드 각각, 문법 오류 → `PARSE-ERROR`.
- `tools/checks/test/run.test.ts`(임시 git 저장소): 추가-3(기준선 위반 파일 1줄 수정 → 통과, 줄 번호 이동에도 같은 지문), 추가-4(쓰이지 않은 면제 → 1, 기한 지난 면제 → 1), 형식 오류 기준선·면제·YAML 태그 → 2, `--changed-from`이 바뀐 파일만 본다, exclude.
- `tools/fwb/test/fwb.test.ts`: R1 작업이 `tools/checks/x.ts`를 바꾸면 `FWB-RISK`.
- 저장소 전체 검사가 기준선으로 통과(AC-5), 위반 커밋에서 CI와 같은 명령이 1(AC-6, 기록은 이 파일 "구현 중 바뀐 점").

### 단계별 검증

1. count·ts·python과 loc 시험
2. baseline·waivers·run·cli와 run 시험
3. 저장소 기준선 만들기, 전체 검사 통과
4. CI와 fwb HARNESS, DS-05 → fwb verify → 리뷰 → PR checks

## 작업

### 변경 범위

- 새: `tools/checks/**`
- 고침: `.github/workflows/checks.yml`, `tools/fwb/src/stages.ts`, `tools/fwb/test/fwb.test.ts`, DS-05 ko·en(W0-12 실제 구현)
- `work/tsk_01M96QPWC4VGN0PE296C1W97EK/`(W0-9b 회고), `work/feedback.jsonl`

### 자기 수정 변경 목록

- `tools/fwb/src/stages.ts`의 HARNESS 한 줄(fwb 자기 수정 → 확인은 main 경로 fwb). `.github/workflows/checks.yml`.
- 이 PR은 main에 검사기가 없으므로 PR 쪽 검사기로 검사된다(DS-05 13절 3의 처음 한 번 예외).

## 되돌리기

- PR 되돌리기. CI가 오탐으로 막히면 checks.yml의 LOC 단계만 되돌린다.

## 하지 말 것

- 언어마다 다른 세기 규칙을 쓰지 않는다.
- 기존 위반 때문에 PR을 막지 않는다(기준선).
- 기존 위반을 고치는 변경을 이 작업에 섞지 않는다.
- 검사기가 네트워크를 쓰거나 저장소 파일을 쓰지 않는다(`--write-baseline` 제외).

## 구현 중 바뀐 점

- 위반 커밋 재현(AC-6): 깨끗한 복제본에서 55줄 함수 커밋을 만들고 checks.yml의 LOC 단계를 그대로 돌렸다. 기준 커밋이 main(검사기 없음)이면 PR 쪽 검사기로 종료 코드 1, 기준 커밋에 검사기가 있으면 기준 쪽 검사기로 1, 바뀐 것이 없으면 0.
- fwb verify 깨끗한 복제본에는 `node_modules`가 없어 `tools/checks/test`는 건너뛴다(fwb 시험과 같은 방식). verify 1차에서 이것이 빠져 실패했고 build로 되돌렸다.
- 1차 리뷰 반영:
  - (2차에서 되돌림) CI가 면제도 기준 커밋에서 읽게 했으나, 그러면 면제를 넣을 수도 지울 수도 없게 된다(2차 리뷰 high 2건). 결정: CI는 검사기 코드와 기준선만 기준 커밋에서 읽고, 면제는 PR 트리에서 읽는다. 면제는 DS-05 5.1이 정한 유일한 예외 경로이고 R2(fwb HARNESS로 FWB-RISK), 이유 10자 이상, 기한이 있어 리뷰와 리더 병합 확인에서 보인다. 기준선은 새 코드용이 아니므로 PR이 자기 위반을 기준선에 넣는 길은 막는다.
  - 같은 파일 안 같은 심볼은 파일 순서대로 `~2`, `~3`을 붙인다(객체 리터럴 메서드, 오버로드, 같은 라벨 콜백, Python property·setter). 접근자는 `get `·`set ` 접두어.
  - TS 데코레이터를 범위에서 뺀다. Python과 같다. `LOC-EXCEPTION`은 시그니처 바로 위 줄.
  - 검사 대상이 될 수 없는 파일(없는 경로, 제외 경로)의 면제는 `--changed-from`에서도 `WAIVER-UNUSED`.
  - BOM을 공통 코드에서 벗긴다. 없는 날짜의 `expires`는 형식 오류(2).
  - AC-5 시험: 저장소 전체가 커밋된 기준선으로 통과(의존성이 있을 때).
- 2차 리뷰 반영: `--write-baseline`과 `--changed-from`을 함께 쓰면 거부(2). Python 빈 줄·주석 줄 섞인 사례 시험.
- 3차 리뷰 반영: 빈 줄·주석 시험을 민감하게(코드 22줄 + 빈 줄 또는 주석 10줄, 하나라도 세면 32로 실패). JSX `{/* */}`와 요소 사이 공백 텍스트는 코드 줄이 아니다. Python 깊은 중첩에 재귀 한도를 올리고 넘으면 PARSE-ERROR(종료 70 대신). `--write-baseline`은 면제된 위반을 넣지 않는다.
- 3차 리뷰에서 받아들인 위험(low 2건):
  - 순번 심볼(`~n`, `arrow#n`)은 기준선에 있는 함수를 지우고 같은 이름의 긴 함수를 만들면 지문을 물려받는다. 기존 위반 자리를 바꾸는 경우만이고, 지문에 측정 구간(규칙 ID)이 들어 있어 LOC-26 자리에 LOC-51은 물려받지 못한다.
  - 지문에 파일 경로가 들어가 기존 위반이 있는 파일을 옮기는 PR은 실패한다. 그 PR은 함수를 고치거나 기한 있는 면제를 넣는다(DS-05 5.1의 "줄 번호가 바뀌어도 같은 지문"은 지킨다).

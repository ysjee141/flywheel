# 분석: W0-15b

## 소개

- W0-15(`tsk_01M9V8M05CW2GENFGSB38D1ZFW`)를 대신한다. W0-15는 리뷰 4회차(리더 예외)에서 Claude와 Codex 모두 pass였다. 리더가 남은 Claude medium을 고치기로 정했고, 되돌리기가 남지 않아 취소했다.
- W0-15의 분석, 리더 결정 1~7, 사전 측정, 설계를 그대로 이어받는다(`work/tsk_01M9V8M05CW2GENFGSB38D1ZFW/analysis.md`, `design.md`).
- W0-15의 구현과 60회 실행 결과는 이미 이 브랜치에 커밋되어 있다. 이 작업의 변경은 토큰 검사 보강뿐이다.

## 기존 방식

- `evals/baseline/session.ts`의 `filesWithSecret`는 `readdirSync(dir, { recursive: true })`로 파일을 모아 평문으로 찾는다. 읽기 오류는 잡지 않는다.
- `run.ts`의 `runOne`은 누출이면 `rmSync(dir, { recursive: true, force: true })`로 지우고 중단 사유를 돌려준다. `main`은 앞선 결과를 저장한다(W0-15 리뷰 2회차 수정).

## 남은 지적 (W0-15 리뷰 4회차, Claude)

1. **medium.** `filesWithSecret`가 읽을 수 없는 파일이나 폴더를 만나면 예외를 던진다. 세션은 같은 uid로 `/work`에 권한 000 파일을 만들 수 있다. 그러면 세트가 멈추고 앞선 결과가 저장되지 않는다. `rmSync`도 권한 000 폴더 때문에 실패할 수 있다.
2. **low.** 검사는 평문만 찾는다. 세션이 토큰을 `git commit`하면 `.git/objects`에 zlib으로 압축되어 남는다. base64나 쪼갠 문자열도 찾지 못한다.

## 범위

- 1번을 고친다. 읽을 수 없는 항목은 누출로 본다. 폴더를 지우기 전에 권한을 되돌린다. 지우지 못하면 세트를 멈추고 사유에 경로를 적는다.
- 2번은 zlib 압축 파일(git 느슨한 객체)까지만 찾는다. base64, 쪼갠 문자열, git pack 파일은 찾지 않는다. 근본 대책은 토큰을 세션에 넣지 않는 것이다(DS-12 중계). 이 한계를 `results.md`에 적는다.
- 리뷰 범위 감소: 이 작업의 patch는 위 변경뿐이다. 리뷰에는 W0-15 전체 파일을 `--context`로 준다.

## 모르는 것

- 없음. 바꿀 함수는 `evals/baseline/session.ts`의 `filesWithSecret`와 `run.ts`의 폴더 삭제다.

## 참고

- work/tsk_01M9V8M05CW2GENFGSB38D1ZFW/analysis.md, design.md, review-round4-claude.json
- evals/baseline/session.ts, evals/baseline/run.ts

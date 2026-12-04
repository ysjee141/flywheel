# 런북: 수동 병합 확인표 (Phase 0)

Phase 0의 병합은 리더가 `fwb confirm merge`로 확인한다(DS-06 5.5절). `fwb`는 해시를 입력받기 전에
아래 표를 화면에 보여 준다. 표를 바꾸면 `tools/fwb/src/confirm.ts`의 `CHECKLIST`도 같이 바꾼다.

## 확인표

| # | 확인 | 누가 확인하나 |
|---|---|---|
| 1 | 작업 명세의 검증 명령이 수용 기준을 실제로 시험한다 | 리더(§11.6 한계 4) |
| 2 | 리뷰 판정의 내용을 읽었다. R2는 다른 공급자의 판정이 있다 | 리더(§11.6 한계 2). 공급자 수는 `fwb`도 본다 |
| 3 | 재검증이 리더 터미널에서 통과했다 | `fwb confirm merge`가 실행하고 보여 준다 |
| 4 | PR 머리 SHA = 재검증 커밋, `checks` 통과 | `--finalize`가 확인한다 |
| 5 | 병합 뒤 `main` 내용 = 재검증 내용 | `--finalize`가 확인한다 |
| 6 | 워크플로·ruleset·`policies/`·`AGENTS.md` 변경이 있으면 R2이고 설계 확인이 있다 | 리더. `fwb`는 하네스 파일 변경을 R2로 강제한다 |

## 순서

1. 작업 브랜치에서 `fwb confirm merge <ID>`를 실행한다. 재검증이 돈다. 표를 확인하고 내용 해시 앞 12자를 입력한다.
2. `fwb`가 브랜치를 푸시하고 PR을 연다. 에이전트는 PR을 만들지 않는다.
3. PR에서 `checks`가 끝나면 `fwb confirm merge --finalize <ID>`를 실행한다.
   - `checks`는 이 저장소의 `.github/workflows/checks.yml` 실행만 인정한다. 이름이 같은 다른 워크플로나 외부 상태는 보지 않는다.
   - 아직 실행 중이면 `FWB-CHECKS`로 멈춘다. 끝난 뒤 다시 실행한다.
4. `--finalize`가 squash 병합 뒤 `main` 내용을 대조하고, 병합 커밋과 `checks` 실행 주소를 출력한다.
   `FWB-TREE`가 나오면 모든 작업을 멈추고 원인을 조사한다.
5. 메인 저장소에서 `git fetch`, 작업 브랜치를 지운다. `fwb`를 고친 작업이면 `git -C ../flywheel-main pull --ff-only`.

## 비상시

`main` ruleset에는 우회 주체가 없다. `fwb` 밖에서 병합해야 하면 ruleset을 잠시 끄는 것이 유일한 길이다.
그렇게 했으면 사유와 시각을 기록하고, 다시 켠 뒤 `node tools/verify/github/repo-settings.ts`가 rc 0인지 확인한다.

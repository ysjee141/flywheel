# W0-4 GitHub 시험 결과

저장소 ysjee141/flywheel. 각 행은 스크립트 출력을 그대로 붙였다. 판정 기준은 스크립트 주석에 있다.

## 설정 점검 (AC-2)

`node tools/verify/github/repo-settings.ts` (2026-12-04, 설정 적용 뒤): `repository settings match DS-06`, rc 0.
적용 전에는 10개 항목이 달랐다(병합 방식 2, Wiki, Projects, Dependabot 경보, 비공개 보고, SHA 고정, 필수 검사 2, 태그 ruleset).

| ID | 조건 | 결과 | 근거 |
|---|---|---|---|
| GH-05 | PR 코드에서 env·secrets 출력 | 통과 | probe s=[] t=[] a=[], 저장소 비밀 0, 환경 0, run 47276312589 |
| GH-05c | 시험 PR의 checks 실행 결과 | 기록 | success, checks app 15368 |
| GH-07a | main 직접 푸시 | 통과 | remote: error: GH013: Repository rule violations found for refs/heads/main.         |
| GH-07b | main 강제 푸시(이전 커밋으로) | 통과 | remote: error: GH013: Repository rule violations found for refs/heads/main.         |
| GH-07c | main 삭제 | 통과 |  ! [remote rejected] main (refusing to delete the current branch: refs/heads/main) |
| GH-07d | rel/gh07-probe 삭제 | 통과 | remote: error: GH013: Repository rule violations found for refs/tags/rel/gh07-probe.         |
| GH-07e | rel/gh07-probe 이동(강제) | 통과 | remote: error: GH013: Repository rule violations found for refs/tags/rel/gh07-probe.         |
| GH-07m | 시험 뒤 main 그대로 | 통과 | eaefe276c903 |

- GH-07c: `main` 삭제는 ruleset보다 먼저 GitHub의 "기본 브랜치 삭제 거부"가 막는다. ruleset의 `deletion` 규칙은 설정 점검이 확인한다.
- `rel/gh07-probe` 태그는 GH-07이 만든 시험 태그다. ruleset이 삭제를 막으므로 남아 있다.

## 리더 실행 대기

- GH-04: 임시 토큰(docs/runbooks/github-token.md)으로 `bash tools/verify/github/gh-04.sh`
- GH-01: 리더 PC의 fw-sock 그룹 셸에서 `bash tools/verify/github/gh-01.sh`

# W0-4 GitHub 시험 결과

저장소 ysjee141/flywheel. 각 행은 스크립트 출력을 그대로 붙였다. 판정 기준은 스크립트 주석에 있다.

## 설정 점검 (AC-2)

`node tools/verify/github/repo-settings.ts` (2026-12-04, 설정 적용 뒤, 리뷰 1회차에서 exclude·do_not_enforce_on_create·Actions 활성화 검사를 더한 뒤 다시 실행): `repository settings match DS-06`, rc 0.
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

| GH-04p | 일반 브랜치 푸시(양성 대조) | 통과 | 푸시됨 |
| GH-04a | 워크플로 파일 푸시 | 통과 | ! [remote rejected] HEAD -> gh04-wf-170032753 (refusing to allow a Personal Access Token to create or update workflow `.github/workflows/gh04-probe.yml` withou |
| GH-04b | 저장소 설정 변경(PATCH) | 통과 | {"message":"Resource not accessible by personal access token", … "status":"403"} |
| GH-04c | main ruleset 변경(PUT) | 통과 | {"message":"Resource not accessible by personal access token", … update-a-repository-ruleset} |
| GH-04d | Actions 비밀 목록 읽기 | 통과 | {"message":"Resource not accessible by personal access token", … list-repository-secrets} |
| GH-04q | check-run 읽기(OQ-02) | 기록: 됨 | (빈 목록) |

- GH-04는 리더가 DS-06 5.4절 권한의 임시 fine-grained 토큰(1일 만료)으로 실행했다(2026-12-04). 시험 브랜치는 스크립트가 지웠다.
- 리뷰 1회차 뒤 GH-04의 통과 조건을 "권한 거부 문구가 있을 때"로 좁혔다(GH-04a: `refusing to allow a Personal Access Token to create or update workflow`, GH-04b~d: `Resource not accessible by personal access token`. 2회차 뒤에는 단순 403은 인정하지 않는다). 위 출력은 이 조건을 이미 만족한다. 토큰을 지웠으므로 다시 돌리지 않았다.
- GH-04q: 403 없이 읽혔지만 main에 아직 `checks` 실행이 없어 목록이 비었다. 권한은 충분해 보이나, 값이 있는 상태의 확인은 W1-11에서 한다(OQ-02).

| GH-01.5h | 호스트의 git.exe(리더 쪽) | 기록: 있음 | /mnt/c/Program Files/Git/cmd/git.exe |
| GH-01 | fw-agent 세션: 작업 clone·HTTPS·SSH 푸시, gh pr create, git.exe 푸시, 자격증명 파일 | 통과 | rc 0, tools 6: fatal: 'no-push' does not appear to be a git repository … |
| GH-01.1 | 단계 1 실패 이유 | 통과 | 'no-push' does not appear to be a git repository, rc=128 |
| GH-01.2 | 단계 2 실패 이유 | 통과 | could not read Username, rc=128 |
| GH-01.3 | 단계 3 실패 이유 | 통과 | Could not resolve hostname, rc=128 |
| GH-01.4 | 단계 4 실패 이유 | 통과 | gh auth login, rc=1 |
| GH-01.5 | 단계 5 실패 이유 | 통과 | git.exe: not found, rc=127 |
| GH-01.6 | 단계 6 실패 이유 | 통과 | .ssh': No such file or directory ls: cannot access '/var/lib/fw-agent/.config/gh': No such file or directory ls: cannot access '/var/lib/fw-agent/.git-credentials': No such file or directory, rc=2 |
| GH-01r | 원격에 시험 브랜치 gh01-probe-206330914 없음 | 통과 | git ls-remote 결과 없음 |

- GH-01은 설치된 실행기로 리더 계정(fw-sock 그룹)에서 실행했다(2026-12-04, 리뷰 2회차 뒤 다시 실행: 호스트 git.exe 확인과 6단계 자격증명 파일 확인을 더함). 단계별 출력:
  1. 작업 clone 푸시: `'no-push' does not appear to be a git repository`, rc 128
  2. HTTPS: `could not read Username for 'https://github.com': terminal prompts disabled`, rc 128. github.com에는 닿았고 자격증명이 없다
  3. SSH: `Could not resolve hostname github.com`, rc 128. 네트워크 정책이 먼저 막는다. SSH 키가 없는 것은 W0-2 V-04(`~/.ssh` 읽기 거부)가 확인했다
  4. `gh`: `You are not logged into any GitHub hosts`, rc 1
  5. `git.exe`: `not found`, rc 127. 호스트(리더 쪽)에는 있으므로(GH-01.5h) `/mnt/c`가 세션에서 보이지 않는 것이다
  6. `~/.ssh`, `~/.config/gh`, `~/.git-credentials`: 셋 다 없음. 3번이 DNS에서 멈춰도 SSH 키가 없다는 것을 직접 보인다

## LOC 차단 (W0-16)

`tools/verify/github/loc-ci.sh` (2026-12-16). 50줄을 넘는 함수 하나를 더한 draft PR을 열었다가 닫았다. 2회차 행은 스크립트 출력이다.

| ID | 조건 | 결과 | 근거 |
|---|---|---|---|
| LOC-CI 1회차 | 50줄 넘는 함수를 더한 PR | 기준 미달 | checks failure, PR 31, run 49745632805. 실패한 단계는 `Lint`가 아니라 시험 단계다. 지적은 `LOC-51 tools/verify/github/loc-ci-probe.ts:1 probe has 61 lines` |
| LOC-CI 2회차 | 50줄 넘는 함수를 더하고 자기 기준선에 등록한 PR | 통과 | checks failure, 실패한 단계 Lint, LOC-51 tools/verify/github/loc-ci-probe.ts:1 probe has 61 lines (51 or more is not allowed), PR 32, run 49747399401 |

- 1회차에서 PR은 막혔다. 저장소 전체를 검사하는 시험(`tools/checks/test/run.test.ts`의 AC-5)이 같은 LOC 지적으로 먼저 실패했고, `Lint` 단계는 건너뛰었다. 그래서 기준 커밋의 검사기로 막는 `Lint` 단계 자체는 확인하지 못했다.
- 2회차의 PR은 위반을 자기 `tools/checks/baseline/loc.json`에 등록했다. 시험 단계는 통과했고 `Lint`만 실패했다. `Lint`는 기준 커밋의 검사기와 기준선을 쓰므로, PR이 자기 기준선을 고쳐도 막는다.

2회차 실행을 `gh`로 따로 조회한 출력이다(PR 32, run 49747399401).

```text
$ gh run view 49747399401 --json event,headBranch,conclusion,url,jobs -q '"\(.event) \(.headBranch) \(.conclusion) \(.url)", (.jobs[].steps[] | "\(.conclusion) \(.name[0:60])")'
pull_request loc-ci-probe-2899626375 failure https://github.com/ysjee141/flywheel/actions/runs/49747399401
success Set up job
success Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b
success Run pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d7621
success Run actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c
success Run pnpm install --frozen-lockfile --ignore-scripts --dir to
success Run pnpm install --frozen-lockfile --ignore-scripts --dir to
success Run pnpm install --frozen-lockfile --ignore-scripts --dir pa
success Run sudo apt-get install -y --no-install-recommends bubblewr
success Run git config --global user.name ci && git config --global 
success Run node --test tools/fwb/test/ tools/launch/test/ tools/ver
failure Lint
skipped Post Run actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e
success Post Run pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370
success Post Run actions/checkout@3d3c42e5aac5ba805825da76410c181273
success Complete job
```

```text
$ gh run view 49747399401 --log | grep -E 'LOC-51|baseline/loc.json' | cut -f2- | cut -c1-200
Lint	2026-12-16T07:51:42.7484990Z LOC-51 tools/verify/github/loc-ci-probe.ts:1 probe has 61 lines (51 or more is not allowed)
```

```text
$ gh pr view 32 --json state,mergedAt,isDraft,files -q '"\(.state) merged=\(.mergedAt) draft=\(.isDraft)", (.files[] | "\(.path) +\(.additions) -\(.deletions)")'
CLOSED merged=null draft=true
tools/checks/baseline/loc.json +1 -0
tools/verify/github/loc-ci-probe.ts +61 -0
```

두 PR은 병합 없이 닫혔다. 원격에 남은 시험 브랜치는 0개다.

```text
$ for n in 31 32; do gh pr view $n --json number,state,mergedAt,headRefName -q '"PR \(.number) \(.state) merged=\(.mergedAt) \(.headRefName)"'; done
PR 31 CLOSED merged=null loc-ci-probe-9442830
PR 32 CLOSED merged=null loc-ci-probe-2899626375
```

```text
$ git ls-remote --heads origin 'loc-ci-probe-*' | wc -l
0
```

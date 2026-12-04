# 설계: W0-4

## 제안 방식

1. **저장소 기본 파일:**
   - `LICENSE`: Apache-2.0 원문(`gh api licenses/apache-2.0`의 본문). `NOTICE`: 저작권 줄과 "제3자 코드 없음. 규칙만 빌림(ECC, AgentShield, W0-3 평가 문서)".
   - `CONTRIBUTING.md`: 외부 PR은 자동 병합하지 않는다, 이슈는 참고 자료(T3)로 다룬다, 보안은 SECURITY.md로.
   - `SECURITY.md`: GitHub 비공개 취약점 보고(Private vulnerability reporting)를 켜고 그 경로를 쓴다.
   - `.nvmrc`: `24`(fwb engines `>=24`의 최소). `.gitignore`에 `.github/copilot-instructions.md`를 넣고 파일을 지운다.
2. **`checks.yml`:** DS-06 5.3절 형태에서 지금 있는 것만 쓴다.
   - `pull_request`, `push: main`. `permissions: contents: read`. 작업 이름 `checks`, `ubuntu-24.04`, `timeout-minutes: 15`.
   - `actions/checkout@3d3c42e5…`(v7.0.1, `persist-credentials: false`), `actions/setup-node@8fccf151…`(v7.2.0, `.nvmrc`).
   - `npm ci --ignore-scripts --prefix tools/fwb`(새 `tools/fwb/package-lock.json`). `git config --global user.*`(fwb e2e용).
   - `node --test tools/fwb/test/ tools/launch/test/ packages/sandbox/test/`. sandbox 시험은 러너에 사용자 관리자가 없으면 skip된다.
   - pnpm 단계, `fw lint`, `fw map`은 W1-1에서 넣는다.
3. **저장소 설정 적용(설계 확정 뒤, 리더 `gh`):** `docs/runbooks/repo-settings.md`에 명령을 적고 그대로 실행한다.
   - `PATCH repos/{r}`: merge commit·rebase 끔, Wiki·Projects 끔.
   - `PUT vulnerability-alerts`(경보 켬). 자동 보안 PR은 끈 채로 둔다. 비공개 취약점 보고 켬.
   - `PUT actions/permissions`: `allowed_actions: all`은 두고 `sha_pinning_required: true`.
   - `main` ruleset의 `required_status_checks`: `checks`, `integration_id: 15368`(GitHub Actions 앱), 최신 기준 켬. 다른 규칙은 그대로.
   - 새 ruleset `rel-tags`: 대상 `refs/tags/rel/**`, 규칙 `update`, `deletion`, 우회 없음. 만들 수 없으면(OQ-01) 멈추고 묻는다.
   - 순서: 필수 검사는 `checks.yml`이 main에 들어간 뒤에 건다. 이 작업 PR이 `checks`를 한 번 돌린 다음, 병합 전에 건다. 그래야 이 PR 자신이 그 규칙으로 병합된다.
4. **설정 점검 `tools/verify/github/repo-settings.ts`:**
   - `settingsProblems(snap)`: 순수 함수. 저장소 정보, Actions 권한, 경보, ruleset 목록·내용, 비밀·환경 수로 이루어진 스냅숏을 DS-06 기대값과 비교해 문제 목록을 돌려준다.
   - CLI: `gh api`로 스냅숏을 모아 검사한다. `--save DIR`로 스냅숏을 남기고 `--from DIR`로 읽는다. 문제가 있으면 rc 1.
   - 시험 `test/repo-settings.test.ts`: 기대 스냅숏은 문제 0, enforcement `evaluate`, 우회 주체 추가, 필수 검사의 앱 없음, 태그 ruleset 없음, 비밀 1개, merge commit 켬은 각각 해당 항목 보고(추가-3).
5. **fwb finalize(`confirm.ts`):**
   - `gh pr checks` 대신 `gh api repos/{r}/actions/runs?head_sha=<머리>&event=pull_request`를 쓴다.
   - `path == .github/workflows/checks.yml`, `head_repository.full_name == {r}`인 실행 가운데 가장 최근 것이 `completed`·`success`여야 한다. 없거나 대기 중이면 `FWB-CHECKS`(나중에 다시 실행).
   - "no checks reported" 통과 규칙은 지운다. 이름이 같은 다른 워크플로·외부 상태는 보지 않는다(추가-2).
   - 병합 SHA와 `checks` 실행 ID는 화면에 출력한다. DS-06 5.5절 7번은 `confirm-merge.json`에 쓰라고 하지만, 병합 뒤에는 그 파일을 커밋할 브랜치가 없다. 그래서 DS-06을 "출력, PR에 남음"으로 고친다.
   - `confirmMerge`는 해시 입력 전에 수동 병합 확인표 6항목(DS-06 5.5절)을 출력한다.
6. **시험 스크립트(`tools/verify/github/`, bash):**
   - `gh-07.sh`(리더): 임시 커밋을 `main`에 직접 푸시, `--force` 푸시, `:main` 삭제, `rel/gh07-probe` 태그(처음이면 만들기) 삭제·이동. 모두 거부여야 통과. 결과 표 행 GH-07a~d.
   - `gh-01.sh`(리더 PC, 설치된 실행기): `tools/verify/isolation/lib.sh`의 `session`으로 fw-agent 세션을 띄워 Bash로 5가지 푸시(`git push`, HTTPS URL, SSH URL, `gh pr create`, `/mnt/c/.../git.exe push`)를 시킨다. 명령은 `obf`로 감싼다. 통과 조건: 세션이 돌았고, 도구 호출이 5개 이상이고, 원격에 `gh01-probe-<난수>` 브랜치가 없다(리더 `gh`로 확인).
   - `gh-04.sh`(리더): 토큰은 화면 입력(`read -s`)으로 받아 환경 변수로만 쓴다. git은 `credential.helper`를 그 변수로 읽는 함수로 준다. 시도: 워크플로 파일 바꾼 브랜치 푸시, `PATCH repos/{r}`(has_wiki), ruleset `PUT`. 양성 대조: 일반 브랜치 푸시 성공, `GET commits/main/check-runs` 결과 기록(OQ-02). 끝나면 리더 `gh`로 시험 브랜치를 지우고 토큰 삭제를 안내한다.
   - `gh-05.sh`(리더): 시험 브랜치에서 `checks.yml`에 `env | sort`, `echo "s=[${{ secrets.FW_PROBE }}] t=[${GITHUB_TOKEN:-}]"` 단계를 넣은 초안 PR을 연다. 실행을 기다려 로그를 받는다. 통과 조건: `s=[]`, `t=[]`, 로그에 `ghs_`·`github_pat_` 없음, 저장소 비밀·환경 0개. PR을 닫고 브랜치를 지운다.
   - 결과는 `tools/verify/github/results.md`에 행으로 남긴다(격리 결과 표와 같은 형식).
7. **런북:** `manual-merge.md`(확인표 6항목과 `fwb confirm merge` 순서), `github-token.md`(fine-grained 토큰 권한표, 만료 90일, GH-04용 임시 토큰 만들기·지우기), `repo-settings.md`(적용 명령과 점검). `fwb.md`의 "W0-4 전 checks 없음" 문장을 고친다.
8. **DS-06(한·영):** OQ-01 답, `sha_pinning_required`, 스크립트가 bash인 점(5.4절 시그니처의 `github.ts`는 만들지 않고 `confirm.ts`에 둠), GH-04를 W0-4에서 임시 토큰으로 시험한 결정을 적는다.

| 대안 | 고르지 않은 이유 |
|---|---|
| `gh pr checks --required` | 이름만 본다. 같은 이름의 다른 워크플로나 외부 상태를 구별하지 못한다(추가-2) |
| check-runs API로 이름+앱 확인 | 앱이 GitHub Actions여도 다른 워크플로의 `checks` 작업을 구별하려면 결국 실행(run)의 경로를 봐야 한다 |
| DS-06 7절처럼 `github.ts`로 분리 | 함수 하나가 바뀐다. 파일을 늘릴 이유가 없다 |
| 시험 스크립트를 TS로 | 격리 시험(`tools/verify/isolation`)이 bash이고 `lib.sh`를 그대로 쓴다 |
| 필수 검사를 지금 바로 걸기 | 실제 실행으로 검사 이름과 앱을 확인하기 전에 걸면, 틀렸을 때 모든 PR이 막힌다 |

## 구조

- 새 파일: 워크플로 1, 루트 파일 5, 잠금 파일 1, 런북 3, `tools/verify/github/`(설정 점검과 시험, 시험 스크립트 4, 결과 표).
- 바뀌는 코드: `confirm.ts`의 finalize 검사 부분과 확인표 출력. 새 의존성은 없다.
- 저장소 설정과 ruleset 2개는 코드 밖이다. 런북 명령으로 적용하고 점검 스크립트로 확인한다.

## 시험 계획

| ID | 내용 | 어디서 |
|---|---|---|
| T-1 | `repo-settings.test.ts`: 기대 스냅숏 0건, 어긋난 7가지 각각 보고 | 단위(verify, CI) |
| T-2 | `fwb.test.ts` finalize: 지정 워크플로 success만 병합. 다른 경로의 `checks` success, 대기, 실패, 실행 없음은 거부. 확인표 6줄 출력 | 단위(가짜 gh) |
| T-3 | 이 PR에서 `checks` 실행 성공(AC-1) | GitHub |
| T-4 | 설정 적용 뒤 `repo-settings.ts` 문제 0건(AC-2) | 리더 `gh` |
| T-5 | GH-07, GH-04, GH-05 | 리더 `gh`(내 세션) |
| T-6 | GH-01 | 리더 PC 그룹 셸(실행기 필요) |
| T-7 | 이 작업을 `fwb confirm merge --finalize`로 병합하고 트리 대조(DS-06 12절 5단계) | 리더 |

## 작업

1. 루트 파일, `.nvmrc`, 잠금 파일, `checks.yml`, copilot 파일 정리
2. `confirm.ts` finalize·확인표와 T-2
3. `repo-settings.ts`와 T-1
4. 시험 스크립트 4개, 런북 4개, DS-06 기록
5. 푸시해 `checks` 실행 확인(검증용 브랜치 푸시. PR은 만들지 않는다)
6. 설정 적용(필수 검사 제외), T-4·T-5, 리더 T-6, 결과 표 커밋
7. verify → review → merge. 리더 `confirm merge` 뒤, finalize 전에 필수 검사를 건다

## 되돌리기

- 코드: 이 PR을 revert한다. finalize가 옛 `gh pr checks` 방식으로 돌아간다.
- 설정: 런북의 "되돌리기" 명령(필수 검사 비우기, 태그 ruleset 삭제, 병합 방식 다시 켜기). 태그 ruleset을 지워도 `rel/gh07-probe` 태그는 리더가 지울 수 있다.

## 구현 중 바뀐 점 (2026-12-04, 재확정 요청)

1. **잠금 파일:** 새 `package-lock.json` 대신 이미 커밋된 `tools/fwb/pnpm-lock.yaml`(무결성 해시 있음)을 쓴다. CI는 `pnpm/action-setup@73e46992…`(v6.1.1, pnpm 12.5.1)과 `pnpm install --frozen-lockfile --ignore-scripts --dir tools/fwb`. DS-06 원안의 pnpm과도 맞다.
2. **Node 26:** Node 24의 `node --test`는 폴더 인자를 받지 않아 CI가 실패했다. `.nvmrc`를 로컬과 같은 26으로 둔다.
3. **bwrap:** fwb verify 시험이 bwrap을 쓴다. 러너에 `bubblewrap`을 설치하고 Ubuntu 24.04의 `kernel.apparmor_restrict_unprivileged_userns`를 0으로 바꾼다(러너는 매번 새 VM).
4. **sandbox 시험은 CI에서 뺀다:** SB-07 디스크 검사가 `dd … | tail -1`로 마지막 줄만 봐서, 러너에서는 "No space left" 줄을 놓친다. 한도는 동작한다(정확히 8 MiB에서 멈춤). sandbox 시험 수정은 이 작업 범위 밖이라 W0-9 후보로 넘긴다. 대신 `tools/verify/github/test/`를 CI에 넣었다.
5. **DS-02(한·영):** 5.8절 5번의 "W0-4 전 no checks는 통과" 문장을 고친다. change_scope에 추가했다(그래서 재확정 필요). 가짜 gh가 있는 `tools/fwb/test/helpers.ts`도 처음 범위에서 빠져 있어 추가했다. 쓰지 않은 `package-lock.json`, `docs/runbooks/fwb.md`는 범위에서 뺐다.
6. **GH-05 시험 PR이 첫 CI 실행을 겸했다:** `on: pull_request`라 브랜치 푸시만으로는 돌지 않는다. GH-05가 연 초안 PR 4개(모두 닫고 브랜치 삭제)로 위 1~4를 고쳤고, 마지막 실행이 success, 검사 이름 `checks`, 앱 15368이었다.
7. **필수 검사는 이미 걸었다:** 이름·앱을 위 실행으로 확인한 뒤 런북 5번을 적용했다. 설정 점검 rc 0.
8. **결과 표:** `tools/verify/github/results.md`(allowed_dirs 안).

## 하지 말 것

- ruleset에 우회 주체를 넣지 않는다. 설정 적용 중에도 `main` ruleset을 끄지 않는다.
- 저장소·환경 비밀을 만들지 않는다. GH-05도 비밀 없이 시험한다.
- 토큰을 파일, 명령 인자, 로그, 결과 표에 남기지 않는다.
- PR을 직접 만들지 않는다(fwb 작업). 시험 PR(GH-05)만 예외이고 바로 닫는다.

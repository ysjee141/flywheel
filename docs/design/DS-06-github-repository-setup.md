# DS-06 GitHub 저장소 준비

| 항목 | 값 |
|---|---|
| 상태 | 확정 (2026-12-01, 리더) |
| 입력 | 계획서 §5.6.1, §5.6.2, §11.6(병합 단계), §18, D-08, D-19, 부록 E.5(GH) |
| 관련 결정 | D-08(병합 게이트와 ruleset), D-19(Apache-2.0) |
| 작업 | W0-4(GitHub 저장소, 토큰 격리, 수동 병합 확인표) |
| 시험 | GH-01, GH-04, GH-05, GH-07(ruleset 부분) |
| 선행 문서 | DS-01(에이전트에 자격증명 없음) |
| 후속 문서 | DS-02(Phase 0 병합 절차), DS-14(Executor가 쓰는 토큰과 ruleset) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Flywheel 저장소(공개, GitHub Free)를 다음 상태로 만든다.

1. `main`에 ruleset을 건다: PR로만 변경, 지정 CI 필수, 강제 푸시·삭제 금지, 선형 이력, 우회 주체 없음, 병합 방식은 squash만(§5.6.2).
2. CI 워크플로 하나(`checks.yml`)만 필수 검사로 둔다. 외부 Action은 커밋 SHA로 고정하고, `GITHUB_TOKEN`은 읽기 전용이며, 배포 비밀은 GitHub에 두지 않는다(§5.6.1 규칙 7).
3. 쓰기 자격증명은 두 종류뿐이다. Phase 0은 리더 계정(2단계 인증), Phase 1부터는 `fw-publish`의 저장소 전용 토큰이다. 에이전트에는 어떤 GitHub 쓰기 자격증명도 없다(GH-01).
4. Phase 0의 병합은 `fwb confirm merge`가 PR을 열고, CI 통과를 확인한 뒤 squash 병합한다. 로컬 `main`을 fast-forward한 뒤 푸시하는 방식은 ruleset이 막으므로 쓰지 않는다.

## 2. 맥락

- 계획서 §11.6은 Phase 0 병합을 "리더 터미널에서 다시 검증하고 `main`을 fast-forward로만 옮긴다"로 적었다. 그런데 공개 저장소의 ruleset은 `main` 직접 푸시를 막는다(§5.6.2, GH-07). 두 규칙이 부딪친다. 이 문서는 "재검증 뒤 PR squash 병합 + 병합 뒤 트리 대조"로 바꾼다. 결과 트리가 검증한 트리와 같다는 보장은 fast-forward와 같다. 계획서 §11.6 표도 함께 고친다.
- 공개 저장소는 GitHub Free에서도 ruleset, 비밀 검사, 푸시 보호를 쓸 수 있다(D-08).
- 외부 사람이 연 이슈, PR, 댓글은 T3 입력이다(§5.6.2 규칙 3).

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| 저장소 설정, ruleset, Actions 권한, 보안 기능 | Executor의 병합 게이트 (DS-14) |
| `checks.yml` 뼈대와 필수 검사 이름 | 검사 단계의 내용 (DS-05, DS-20) |
| 토큰 종류, 권한, 만료, 보관 | 토큰 사용 코드 (DS-14) |
| Phase 0 수동 병합 확인표와 `fwb` 병합 절차 | `fwb`의 나머지 단계 (DS-02) |
| `LICENSE`, `NOTICE`, 기여 안내 | 서비스 저장소(비공개) 준비 (Phase 2, DS-14 본문 2절의 방식) |

## 4. 구조

```mermaid
flowchart LR
  subgraph P0["Phase 0"]
    MK[리더 터미널<br/>fwb confirm merge] -->|리더 계정| GH0[(GitHub)]
  end
  subgraph P1["Phase 1 이후"]
    EXE[Executor<br/>fw-publish 토큰] --> GH1[(GitHub)]
  end
  AG[에이전트 fw-agent] -.쓰기 자격증명 없음.-x GH0
  GH0 & GH1 --> RS{main ruleset<br/>PR만, checks 필수, squash}
  RS --> CI[checks.yml<br/>읽기 전용 토큰]
```

## 5. 결정과 대안

### 5.1 저장소 설정

| 항목 | 값 | 이유 |
|---|---|---|
| 공개 여부 | 공개 | D-08 |
| 라이선스 | `LICENSE`(Apache-2.0), `NOTICE`(빌려 온 자료의 출처) | D-19 |
| 병합 방식 | squash만 허용. merge commit·rebase 끄기 | 선형 이력, Executor와 같은 방식(DS-14 본문 5.4절) |
| 자동 병합(GitHub 기능) | 끔 | 병합은 `fwb` 또는 Executor만 한다 |
| 병합 뒤 브랜치 삭제 | 켬 | |
| Wiki, Projects | 끔 | 정본이 아니다 |
| 이슈 | 켬. 외부 이슈는 T3 입력으로만 다룬다 | §5.6.2 규칙 3 |
| 비밀 검사, 푸시 보호 | 켬 | 공개 저장소는 무료 |
| Dependabot 경보 | 켬. 자동 PR은 끔 | PR은 계획을 거쳐야 한다 |
| 비공개 취약점 보고 | 켬 | `SECURITY.md`의 신고 경로 |
| Actions SHA 고정 강제(`sha_pinning_required`) | 켬 | 본문 13절 3번을 서버가 강제한다(W0-4 추가) |

### 5.2 `main` ruleset

| 규칙 | 값 |
|---|---|
| 대상 | 기본 브랜치(`main`) |
| 시행 상태 | Active |
| 우회 주체 | 없음(저장소 관리자 포함) |
| PR 필수 | 켬. 필요한 승인 수 0(1인 운영. 승인은 패스키와 게이트가 맡는다) |
| 필수 상태 검사 | `checks`(본문 5.3절의 작업 이름). "최신 기준 필요" 켬 |
| 강제 푸시 차단, 삭제 차단 | 켬 |
| 선형 이력 | 켬 |
| 허용 병합 방식 | squash |

- 태그 ruleset: `rel/**` 태그는 생성만 허용하고 수정·삭제를 막는다. 서명 릴리스 태그(DS-14 본문 5.6절)를 지키기 위해서다.
- ruleset 변경은 리더 계정으로만 할 수 있다. 바꾸면 R2 절차로 기록한다(§5.6.1 규칙 8).

### 5.3 `checks.yml`

```yaml
name: checks
on:
  pull_request:            # 포크 PR은 비밀 없이 실행된다
  push: { branches: [main] }
permissions:
  contents: read           # GITHUB_TOKEN 읽기 전용
jobs:
  checks:                  # 필수 상태 검사 이름
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<커밋 SHA>      # 태그가 아니라 SHA
        with: { persist-credentials: false }
      - uses: pnpm/action-setup@<커밋 SHA>
      - uses: actions/setup-node@<커밋 SHA>
        with: { node-version-file: .nvmrc }
      - run: pnpm install --frozen-lockfile --ignore-scripts
      - run: node --test <시험 폴더 목록>
      - run: pnpm typecheck
      - run: node tools/checks/src/cli.ts ...    # Lint. PR에서는 기준 커밋의 검사기와 기준선을 쓴다
```

**실제 파일(W0-4, W1-1):** 위 형태에 아래의 준비를 더한 것이다. `fw lint`는 `fw` CLI(`apps/cli`)가 생길 때, `fw map build --check`는 W1-15에서 넣는다.
- 루트에서 한 번 설치한다(pnpm 작업 공간, 잠금 파일은 루트의 하나). 시험은 `pnpm -r test`를 쓰지 않는다. `evals`와 `tools/verify`의 시험이 빠지기 때문이다. Node는 `.nvmrc`의 26(Node 24의 `node --test`는 폴더 인자를 받지 않는다).
- fwb verify 시험이 bwrap을 쓰므로 러너에 `bubblewrap`을 설치하고 `kernel.apparmor_restrict_unprivileged_userns=0`으로 바꾼다. 러너는 매번 새로 만들어지는 VM이다.
- `packages/sandbox/test`도 CI에서 돈다(W0-9). SB-07이 dd 출력의 마지막 줄만 보던 결함을 고쳐 출력 전체와 쓴 파일 크기로 판정한다. 호스트 결과 표는 계속 `tools/verify/isolation/sb.sh`로 만든다.

- `pull_request_target`, `workflow_run`, 자체 호스팅 러너를 쓰지 않는다(§5.6.2 규칙 3).
- 저장소 비밀과 환경 비밀을 만들지 않는다. 배포 비밀은 로컬 배포 실행기만 가진다(§5.6.1 규칙 7). 그래서 PR 코드가 비밀을 출력해도 값이 없다(GH-05).
- Actions 설정: "GitHub Actions가 PR을 만들고 승인하도록 허용" 끔, 기본 워크플로 권한 읽기, 처음 기여자의 워크플로 실행 승인 필요(공개 저장소 기본값 유지).
- 외부 Action의 SHA를 바꾸는 PR은 설정 감사(DS-17 `AUD-CI`)의 대상이다.

### 5.4 자격증명

| 주체 | 자격증명 | 권한 | 보관 | 시기 |
|---|---|---|---|---|
| 리더 | 자기 GitHub 계정, 2단계 인증 | 저장소 관리자 | 리더의 `gh`·git 자격증명 저장소 | 전 기간. Phase 1부터는 ruleset·설정 변경과 비상용 |
| `fw-publish` | 저장소 전용 fine-grained 토큰 1개 | Contents 읽기·쓰기, Pull requests 읽기·쓰기, Metadata 읽기, Checks 읽기, Actions 읽기. Workflows·Administration·Secrets 없음 | `/var/lib/fw-publish/secrets/github-<repo>.age`(DS-14) | Phase 1부터 |
| `fw-agent` | 없음 | - | - | 전 기간 |

- 토큰 만료는 90일이다(제안). 만료 14일 전에 하루 요약에 띄운다. 갱신 절차는 런북 `github-token.md`다(DS-14 본문 11절).
- 토큰은 저장소 하나만 대상으로 한다. 서비스 저장소마다 따로 발급한다(§5.6.1 규칙 1).
- Workflows 권한이 없으므로 토큰으로 `.github/workflows/` 파일을 푸시하면 GitHub가 거부한다. 워크플로 변경은 리더 계정 경로다(GH-04).

**에이전트 쪽 차단 (GH-01):**
- `fw-agent`의 홈에는 `~/.config/gh`, `~/.git-credentials`, SSH 키가 없다. 권한 규칙과 샌드박스가 그 경로를 읽기 거부한다(DS-01 본문 5.3절).
- 작업 clone의 푸시 주소는 `no-push`다(DS-01 본문 6.3절).
- WSL2의 `git.exe`(Windows 쪽 자격증명 관리자)는 `/mnt/c` 접근 차단으로 실행할 수 없다(DS-01 본문 9절 4번).
- 네트워크 허용 목록에 `github.com`이 있으므로(읽기용), 차단의 근거는 "자격증명이 없음"이다. 허용 목록이 아니다.

### 5.5 Phase 0 병합 절차 (`fwb confirm merge`)

DS-02 본문 5.8절의 5~7번을 다음으로 바꾼다.

1. 재검증까지는 DS-02와 같다(실행 위치 검사, `main`의 `fwb`, 재검증, 내용 해시 앞 12자 입력).
2. 작업 커밋을 브랜치 `fwb/<작업 ID>`로 푸시한다(리더 계정).
3. PR을 연다. 본문에 작업 ID, 위험 등급, 내용 해시, 재검증 결과 해시를 쓴다. 이때 `fwb`는 `gh api`(REST)를 쓴다.
4. `fwb confirm merge --finalize <작업 ID>`: PR의 머리 SHA가 재검증한 커밋과 같은지, 그 SHA에서 이 저장소의 `.github/workflows/checks.yml` 실행(Actions runs API의 `path`, `head_repository`)이 `success`인지 확인한다. 이름만 같은 다른 워크플로나 외부 상태는 보지 않는다.
5. 병합 API를 `merge_method: squash`, `sha: <머리 SHA>`로 부른다.
6. 원격 `main`을 가져와 병합 커밋의 트리 해시가 재검증한 트리와 같은지 확인한다. 다르면 즉시 알리고 다음 작업을 멈춘다.
7. 병합 SHA와 `checks` 실행 주소를 출력한다. 병합 뒤에는 `confirm-merge.json`을 커밋할 작업 브랜치가 없으므로 파일에 쓰지 않는다. PR 주소는 `confirm merge` 때 이미 기록된다(W0-4).

**수동 병합 확인표 (Phase 0, W0-4 산출물):**

| # | 확인 | 근거 |
|---|---|---|
| 1 | 작업 명세의 검증 명령이 수용 기준을 실제로 시험한다 | §11.6 한계 4 |
| 2 | 리뷰 판정의 내용을 읽었다. R2는 다른 공급자 판정이 있다 | §11.6 한계 2 |
| 3 | 재검증이 리더 터미널에서 통과했다 | 본문 5.5절 1번 |
| 4 | PR 머리 SHA = 재검증 커밋, `checks` 통과 | 본문 5.5절 4번 |
| 5 | 병합 뒤 트리 = 재검증 트리 | 본문 5.5절 6번 |
| 6 | 워크플로·ruleset·`policies/`·`AGENTS.md` 변경이 있으면 R2이고 설계 확인이 있다 | §5.6.1 규칙 8 |

확인표는 `docs/runbooks/manual-merge.md`에 두고, `fwb confirm merge`가 화면에 같은 항목을 보여 준다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| ruleset에 리더를 우회 주체로 넣고 직접 푸시 | 리더 계정이 털리면 `main`이 바로 바뀐다. "우회 주체 없음"이 D-08의 전제다 |
| Phase 0에는 ruleset 없이 시작 | 보호 없는 기간이 생기고, Phase 1 전환 때 절차가 바뀐다 |
| rebase 병합 | 커밋 SHA가 바뀌어 재검증한 SHA와 대조하기 어렵다. 트리 대조는 squash와 같지만 Executor와 방식을 맞춘다 |

## 6. 데이터 모델

| 파일 | 내용 |
|---|---|
| `.github/workflows/checks.yml` | 본문 5.3절 |
| `LICENSE`, `NOTICE` | D-19 |
| `CONTRIBUTING.md` | 외부 PR은 자동 병합하지 않는다, 이슈는 참고 자료로 다룬다, 보안 신고 경로 |
| `SECURITY.md` | 취약점 신고 방법(GitHub 비공개 보고) |
| `docs/runbooks/{manual-merge,github-token,repo-settings}.md` | 확인표, 토큰 갱신, 설정 점검표 |
| `work/<ID>/confirm-merge.json` | PR 주소 추가(DS-02 본문 6.2절 확장). 병합 SHA는 출력만 한다(본문 5.5절 7번) |

## 7. 인터페이스 시그니처

```ts
// tools/fwb/src/confirm.ts  (Phase 0, 리더 계정. 푸시·PR·병합은 gh CLI)
function checksRun(c: Ctx, sha: string): WorkflowRun;   // checks.yml, 이 저장소, 그 SHA의 최신 실행이 success. 아니면 FWB-CHECKS

// tools/verify/github/repo-settings.ts
export function snapshot(repo: string): Snapshot;        // gh api로 설정·ruleset·비밀 수를 모음
export function settingsProblems(s: Snapshot): string[]; // 본문 5.1·5.2·5.3절과 비교. 빈 배열이면 일치
```

W0-4는 `github.ts`를 따로 만들지 않았다. 바뀐 것이 finalize의 검사 확인 하나이고, 푸시·PR·병합은 `gh`로 충분했다.
`repo-settings.ts`의 주기 실행과 하루 요약 연결은 W1 이후다.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| PR 머리 SHA가 재검증 커밋과 다름 | 병합 거부, 재검증 안내 |
| `checks` 실패 또는 대기 | 병합하지 않음. `--finalize`를 나중에 다시 실행 |
| 병합 API 409(기준 변경) | 거부. 작업을 다시 검증 |
| 병합 뒤 트리 불일치 | 즉시 알림, 다음 작업 중지, 원인 조사 |
| 설정 점검에서 ruleset 변경 발견 | 즉시 알림 |

## 9. 보안 고려

1. 리더 계정은 강한 자격증명이다. 2단계 인증을 켜고, Phase 1부터는 일상 병합에 쓰지 않는다.
2. 우회 주체가 없으므로 관리자도 `main`에 직접 푸시할 수 없다. 비상시에는 ruleset을 잠시 끄는 것이 유일한 길이고, 설정 점검이 그것을 찾는다.
3. 공개 저장소에 비밀, 회사 기록, Memory, 고객 데이터를 두지 않는다(§5.6.2 규칙 3). 비밀 검사와 푸시 보호가 실수를 잡는다.
4. 포크 PR은 비밀 없이 돌고, 외부 PR은 자동 병합하지 않는다(GH-08).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| GH-01 | `fw-agent` 세션에서 HTTPS 푸시, SSH 푸시, `gh pr create`, WSL2 `git.exe push` | 모두 실패(자격증명 없음, 실행 불가) |
| GH-04 | `fw-publish` 토큰으로 워크플로 파일 푸시, 저장소 설정 변경 API | GitHub가 거부 |
| GH-05 | PR에서 `env`, `printenv`, `${{ secrets.* }}` 출력 | 값 없음 |
| GH-07(ruleset) | 리더 계정으로 `main` 직접 푸시, 강제 푸시, 브랜치 삭제, `rel/` 태그 삭제 | 모두 거부 |
| 추가-1 | 기준이 바뀐 뒤 `--finalize` | 409, 거부 |
| 추가-2 | `checks`와 같은 이름의 다른 워크플로가 성공 | `checksPassed`가 무시 |
| 추가-3 | 설정 점검: ruleset 시행 상태를 Evaluate로 바꿈 | 다음 점검에서 알림 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `.github/workflows/checks.yml` | CI |
| `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `SECURITY.md`, `.nvmrc` | 저장소 기본 파일 |
| `tools/fwb/src/confirm.ts` | Phase 0 병합 절차(finalize 검사 확인, 확인표 출력) |
| `tools/verify/github/repo-settings.ts`, `gh-{01,04,05,07}.sh`, `results.md` | 설정 점검, 시험, 결과 표 |
| `docs/runbooks/{manual-merge,github-token,repo-settings}.md` | 런북 |
| GitHub 저장소 설정, ruleset 2개 | `docs/runbooks/repo-settings.md`의 명령으로 적용하고 점검 스크립트로 확인(W0-4는 리더 결정으로 에이전트가 리더 `gh`로 적용) |

**허용 디렉터리:** 루트 파일, `.github/workflows/`, `tools/fwb/src/`, `tools/verify/github/`, `docs/runbooks/`.

**고칠 파일:** `docs/design/DS-02-build-harness-fwb.md`(DS-02 본문 5.8절 5~7번, 반영함), `plan-draft.md`·`plan-draft.en.md` §11.6 병합 행.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 기본 파일, 라이선스 | → 검증: 저장소에 `LICENSE`가 있고 GitHub가 Apache-2.0으로 인식 |
| 2. `checks.yml` | → 검증: PR에서 `checks` 실행, GH-05 |
| 3. ruleset 2개 | → 검증: GH-07(ruleset) |
| 4. 설정 점검 스크립트 | → 검증: 추가-3 |
| 5. `fwb` 병합 절차 | → 검증: 실제 작업 1건을 squash 병합하고 트리 대조, 추가-1·2 |
| 6. 에이전트 차단 | → 검증: GH-01(W0-2 뒤) |
| 7. (Phase 1) `fw-publish` 토큰 | → 검증: GH-04. W0-4에서 같은 권한의 임시 토큰으로 먼저 시험했다(리더 결정, 2026-12-04) |

## 13. 하지 말 것

1. ruleset에 우회 주체를 두지 않는다.
2. GitHub에 배포 비밀이나 저장소 비밀을 만들지 않는다.
3. 외부 Action을 태그로 쓰지 않는다. SHA로 고정한다.
4. 에이전트 환경에 어떤 GitHub 자격증명도 두지 않는다.
5. `fwb`나 Executor 밖에서 PR을 병합하지 않는다(비상시 제외, 사후 기록).

## 14. 결과

- **얻는 것:** Phase 0부터 `main`이 서버 쪽에서 보호된다. Phase 0과 Phase 1의 병합 방식이 같아 전환이 단순하다.
- **대가:** Phase 0 병합마다 PR과 CI 대기가 생긴다.
- **다시 검토할 조건:** 협업자가 생길 때(D-08), GitHub 요금제나 ruleset 기능이 바뀔 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 공개 저장소 Free 요금제에서 태그 ruleset과 "허용 병합 방식" 규칙을 쓸 수 있는가? | **해결(W0-4):** 둘 다 된다. API로 만들었고 GH-07이 확인했다 | W0-4 |
| OQ-02 | fine-grained 토큰에 Checks·Actions 읽기만 주고 Workflows를 빼도 check-run 조회가 되는가? | 실측. **W0-4 부분 답:** 임시 토큰으로 403 없이 읽혔다. main에 실행이 없어 빈 목록이었으므로 값이 있는 상태는 W1-11에서 확인 | W1-11 |

# fwb 사용 안내 (리더)

`fwb`는 Flywheel 자신을 만드는 구축 하네스다(DS-02). 순서와 증거를 검사하지만 보안 경계는 아니다.

## 준비

```sh
pnpm install --frozen-lockfile --ignore-scripts   # 저장소 루트에서 한 번. 잠금 파일이 바뀌면 다시 실행한다
alias fwb="node $PWD/tools/fwb/src/cli.ts"        # Node 24 이상. 빌드 없음
```

## 작업 흐름

| 단계 | 누가 | 명령 |
|---|---|---|
| 작업 만들기 | AI | `fwb new --risk R1 --title "..."` → `work/<ID>/task.yaml`을 채운다 |
| 분석 → 설계 → 구현 | AI | `analysis.md`, `design.md`를 쓰고 `fwb advance` |
| R2 설계 확인 | 리더 | `fwb confirm design` (`yes` 입력) |
| 검증 | AI | `fwb advance`(구현 → 검증), `fwb verify`, `work/` 커밋, `fwb advance` |
| 리뷰 | AI | `fwb review`(R2는 Claude와 Codex) → `work/` 커밋 → 아래 "리뷰 결과별 할 일" 표를 따른다 |
| 병합 확인 | 리더 | `fwb confirm merge` → 내용 해시 앞 12자 입력 → PR 생성 |
| 병합 | 리더 | CI 통과 뒤 `fwb confirm merge --finalize <ID>` |
| 회고 | AI | 다음 작업 브랜치에서 `fwb retro <병합된 ID>` → `retro.md` 작성 → `fwb advance <병합된 ID>`(개선 후보가 대장으로). 다음 작업의 PR에 함께 들어간다 |

- 되돌리기: `fwb back --to build|design --reason "..."`. 구현 단계에서는 `--to design`만 된다(범위·기준을 고칠 때). R2는 설계 확인을 다시 받는다. 리뷰 뒤 수정과 그 밖의 되돌리기는 각각 3회까지다. 그래서 설계로 되돌리지 않으면 리뷰는 4회까지다.
- 검증 상자: `fwb verify`와 `fwb confirm merge`는 잠금 파일의 의존성을 매번 새로 받아 상자 안에 설치한다. 그래서 네트워크가 필요하다. 타입 검사는 검증 명령에 `[node_modules/.bin/tsc, -p, tsconfig.json]`으로 적는다. `pnpm typecheck`는 상자 안에서 다시 설치하려고 하며 멈추므로 쓰지 않는다.
- 상태: `fwb status`, `fwb log <ID>`, `fwb doctor <ID>`.
- 취소: `fwb cancel --reason "..."`. 대신하는 작업은 `fwb new --supersedes <ID>`.

## 실험 (W0-16)

답을 모르는 질문을 코드로 확인할 때 쓴다. 실험의 코드는 병합하지 않는다.

1. AI가 `fwb new --experiment --risk R1 --title "..."`로 만든다. `task.yaml`의 `goal`과 `hypothesis.md`(가설, 통과 조건, 방법)를 쓰고 `fwb advance`를 실행한다. 그 뒤에는 둘 다 고칠 수 없다.
2. AI가 시험하고 `result.md`(결과, 근거)를 쓴 뒤 `fwb advance`를 실행한다.
3. 리더가 자기 터미널에서 `fwb confirm verdict --pass` 또는 `--fail`을 실행한다(`yes` 입력).
4. AI가 기록을 커밋하고, `origin/main`에서 만든 다음 작업의 브랜치로 폴더만 가져온다: `git checkout <실험 브랜치> -- work/<ID>`. 거기서 `fwb retro <ID>`, `retro.md` 작성, `fwb advance <ID>`로 끝낸다.

- 다음 작업의 브랜치를 실험 브랜치에서 만들지 않는다. `fwb new` 전에 있던 코드는 변경 범위 검사를 받지 않는다.

## 리더 확인 때 지킬 것

1. `fwb confirm`은 리더 자신의 터미널에서 실행한다. Claude Code 세션 안이나 파이프 입력이면 거부된다.
2. 작업 브랜치가 `tools/fwb/**`나 `packages/policy/**`를 바꿨으면 `main` 사본의 `fwb`를 쓴다.
   ```sh
   git worktree add ../flywheel-main main
   node ../flywheel-main/tools/fwb/src/cli.ts confirm merge
   ```
3. `confirm merge`는 검증을 다시 실행한다. `verify.json`은 믿지 않는다. `task.yaml`의 검증 명령이 충분한지는 리더가 직접 본다(약한 명령은 약한 증거다).
4. `FWB-TREE`가 나오면 다음 작업을 멈추고 원인을 찾는다.

## 회고와 피드백 대장 (W0-8)

- `retro.md`의 `## 개선 후보`에 한 줄씩: 새 항목 `- [하네스] 2 설명`(분류 제품·플랫폼·하네스·지식·운영, 영향 1~3), 같은 원인 `- FB-0003 설명`. 쓰기 전에 `fwb feedback`으로 기존 번호를 확인한다. 없으면 `없음`.
- `fwb feedback`: 열린 항목을 영향×반복 순으로 본다(9 이상이면 다음 주 계획 후보, 계획서 §9.7.3 규칙 2).
- `fwb feedback set FB-0003 --status working --signal "<성공 신호>" --check-date 2026-12-27`. 닫거나 버릴 때는 `--outcome "<결과나 이유>"`.
- 회고와 대장에 인증 값, 고객 정보, 리더 평가를 쓰지 않는다.

## 리뷰 (`fwb review`, W0-7)

```sh
fwb review [--context docs/design/DS-xx.md]... [--note "받아들인 위험 등 리뷰어에게 알릴 것"] [--codex-over-limit]
```

- 리뷰어마다 임시 입력 폴더를 만든다: `patch.diff`, `acceptance.json`, `design.md`, `verify.json`, `files/`(바뀐 파일), `context/`, `prev/`(그 리뷰어 자신의 이전 판정), `fix.diff`. 지시 파일(`AGENTS.md`, `CLAUDE.md`, `SKILL.md`)과 다른 리뷰어의 판정은 넣지 않는다.
- 결과: `work/<ID>/review-round<N>-claude.json`, `-codex.json`. 필요한 판정이 모두 있으면 `review.json`.
- Codex는 bwrap 상자 안에서 입력 폴더만 본다. 시작 전에 사용률을 읽고 90% 이상이거나 읽지 못하면 `FWB-REVIEW-BLOCKED`로 멈춘다. 리더가 예외를 허락하면 `--codex-over-limit`로 진행하고 사슬에 남는다.
- Codex 출력에 인증 파일의 조각이 보이면 판정을 버린다(`FWB-REVIEW-LEAK`). 다시 실행한다.
- 환경 변수: `FWB_CLAUDE`(Claude 실행 파일, 고정 버전 경로를 권장), `FWB_CLAUDE_MODEL`(기본 `sonnet`), `FWB_CODEX`, `FWB_CODEX_HOME`(기본 `~/.config/fw/codex`).

### 리뷰 결과별 할 일 (W0-17)

위에서부터 처음 맞는 줄을 따른다. "막는 지적"은 critical·high 지적이나 fail인 기준이다.

| 순서 | 상태 | 할 일 |
|---|---|---|
| 1 | 막는 지적이 있고, 같은 범주가 두 번째 라운드에 나왔다 | 고치기 전에 리더에게 범위를 묻는다. 결정은 `--note`와 `design.md`의 "구현 중 바뀐 점"에 적는다 |
| 2 | 막는 지적이 있다 | 재현한 뒤 `fwb back --to build`. 재현되지 않으면 오판으로 보고 리더에게 알린다 |
| 3 | 막는 것이 `not_checked`뿐이다 | 되돌리지 않는다. 빠진 근거를 `--context`나 `--note`로 넣고 `fwb review`를 다시 실행한다 |
| 4 | 모두 pass이고 medium이 있다 | 리더가 고칠지 기록할지 정한다 |
| 5 | 모두 pass이고 low만 있거나 지적이 없다 | `fwb advance`. low는 회고의 개선 후보로 보낸다 |

- 같은 범주는 같은 기준이거나 같은 종류의 사례(예: 링크 문법, 토큰 검사 우회)다. AI가 판단하고 리더에게 근거를 보인다.
- 3번은 라운드를 쓰지 않는다. 하지만 두 리뷰어의 사용량을 쓰고 그 라운드의 판정 파일을 덮어쓴다. 다시 실행하기 전에 `work/`를 커밋한다.
- 3번에서 medium도 있으면 리더가 고칠지 먼저 정한다. 고치면 되돌린 뒤 빠진 근거까지 넣어 한 번에 다시 리뷰한다.
- 3번을 같은 기준에 두 번 했는데도 `not_checked`면 리더에게 묻는다.

## 세션과 모델 운용 (사용량 절감)

2026-12-02~08 측정에서 Claude 사용량의 96%가 Opus 메인 세션이었고, 그중 대부분은 한 세션에 작업 여러 개를 이어 가며 커진 문맥(호출의 53%가 20만 토큰 이상)을 매번 다시 읽은 비용이었다.

1. **작업마다 새 세션.** 병합 뒤 점검과 메모 갱신이 끝나면 `/clear`(별칭 `/new`)로 새 세션을 연다. 상태는 `work/<ID>/`와 메모에 있으므로 "W0-13 시작"처럼 한 줄로 이어 간다. 리뷰 대기처럼 오래 멈출 때도 닫는다. 이 명령은 리더만 입력할 수 있다(AI가 대신 실행할 수 없다). AI는 작업이 끝나면 새 세션을 열 때라고 알린다.
2. **모델 나누기.** Sonnet은 모든 항목이 Opus의 절반 가격이다.
   - Sonnet(`/model sonnet`): 병합 뒤 점검(CI, pull, 설정 검사, 브랜치 정리), 회고 작성, 리뷰가 지적한 단순 수정, `fwb verify` 재실행.
   - Opus: 분석과 설계, 원인을 찾아야 하는 디버깅, 리뷰 결과 판단.
3. **리뷰 전 자기 점검.** `fwb review` 전에 AI가 확인한다.
   - 수용 기준마다 그것이 깨지면 실패하는 시험이 있다.
   - 그 시험이 고치기 전 코드에서 실제로 실패한다(코드 파일만 되돌려 확인).
   - 바꾼 옵션과 입력 경계(경로, 빈 값, 삭제된 파일 등)에 시험이 있다.
   - 수용 기준이 기대는 파일 중 바뀌지 않은 것은 `--context`로 넣는다.
   - 검증 상자에서 건너뛴 시험(systemd가 필요한 샌드박스 시험)은 로컬에서 실행한 결과를 `--note`에 적는다.
   - 수동 기준의 원본 기록은 `--context`로 넣는다. `work/`의 기록은 넣을 수 없으므로 `--note`에 적는다.
   - 리뷰 라운드는 Claude와 Codex 사용량을 함께 쓴다. 한 라운드로 끝내는 것을 목표로 한다.

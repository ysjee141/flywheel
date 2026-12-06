# fwb 사용 안내 (리더)

`fwb`는 Flywheel 자신을 만드는 구축 하네스다(DS-02). 순서와 증거를 검사하지만 보안 경계는 아니다.

## 준비

```sh
cd tools/fwb && pnpm install --frozen-lockfile   # 의존성은 yaml 하나
alias fwb="node $PWD/src/cli.ts"                  # Node 24 이상. 빌드 없음
```

## 작업 흐름

| 단계 | 누가 | 명령 |
|---|---|---|
| 작업 만들기 | AI | `fwb new --risk R1 --title "..."` → `work/<ID>/task.yaml`을 채운다 |
| 분석 → 설계 → 구현 | AI | `analysis.md`, `design.md`를 쓰고 `fwb advance` |
| R2 설계 확인 | 리더 | `fwb confirm design` (`yes` 입력) |
| 검증 | AI | `fwb advance`(구현 → 검증), `fwb verify`, `work/` 커밋, `fwb advance` |
| 리뷰 | AI | `fwb review`(R2는 Claude와 Codex) → `work/` 커밋 → 모두 pass면 `fwb advance`, 아니면 `fwb back --to build` |
| 병합 확인 | 리더 | `fwb confirm merge` → 내용 해시 앞 12자 입력 → PR 생성 |
| 병합 | 리더 | CI 통과 뒤 `fwb confirm merge --finalize <ID>` |
| 회고 | AI | 다음 작업 브랜치에서 `fwb retro <병합된 ID>` → `retro.md` 작성 → `fwb advance <병합된 ID>`(개선 후보가 대장으로). 다음 작업의 PR에 함께 들어간다 |

- 되돌리기: `fwb back --to build|design --reason "..."`. 구현 단계에서는 `--to design`만 된다(범위·기준을 고칠 때). R2는 설계 확인을 다시 받는다. 리뷰 라운드와 그 밖의 되돌리기는 각각 3회까지다.
- 상태: `fwb status`, `fwb log <ID>`, `fwb doctor <ID>`.
- 취소: `fwb cancel --reason "..."`. 대신하는 작업은 `fwb new --supersedes <ID>`.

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

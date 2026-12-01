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
| 리뷰 | AI | `review.json`(부록 D.4 판정 배열)을 커밋하고 `fwb advance` |
| 병합 확인 | 리더 | `fwb confirm merge` → 내용 해시 앞 12자 입력 → PR 생성 |
| 병합 | 리더 | CI 통과 뒤 `fwb confirm merge --finalize <ID>` |

- 되돌리기: `fwb back --to build|design --reason "..."`. 각각 3회까지다.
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

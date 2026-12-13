# 분석: W0-12c

## 소개

- W0-12b(`tsk_01M96SXYGV31E8743MSSNMNBNW`)가 리뷰 한도(4회 리뷰, 3회 수정)에 닿아 취소됐다. 4차 리뷰에서 Claude가 medium 1건을 냈고, Codex는 사용량 100%로 판정을 내지 못했다.
- 리더 결정(A): 대신하는 작업으로 고쳐 두고, Codex 사용량이 초기화되는 2026-12-13 14:09 KST 뒤에 리뷰한다.

## 기존 방식

- `tools/checks/src/cli.ts`: `root`는 `--root` 값이나 `git rev-parse --show-toplevel`이다. `git ls-files`는 cwd 기준, `git diff --name-only`는 최상위 기준 경로를 낸다. 하위 폴더를 root로 주면 두 목록의 기준이 다르고, `existsSync(root/경로)`가 거짓이 되어 파일이 "지운 파일"로 빠진다.

## 모르는 것

- 없다. 하위 폴더만 검사하는 기능은 요구가 없으므로 거부한다.

## 참고

- `work/tsk_01M96SXYGV31E8743MSSNMNBNW/review-round4-claude.json`

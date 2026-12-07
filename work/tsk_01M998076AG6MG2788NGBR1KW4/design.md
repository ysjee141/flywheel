# 설계: W0-12c

ADR: docs/design/DS-05-check-tools-and-schemas.md (새 패키지·의존성 변경 없음)

## 제안 방식과 대안

- `--root`를 받으면 `git -C <root> rev-parse --show-toplevel`의 실제 경로와 `realpath(<root>)`를 비교해 다르면 `InputError`(종료 코드 2)로 멈춘다.
- 대안: 하위 폴더를 최상위로 바꿔 검사. 사용자가 하위 폴더만 검사하길 기대했다면 범위가 조용히 넓어진다. 탈락.
- 대안: 하위 폴더 기준으로 경로를 다시 계산해 그 폴더만 검사. 요구가 없는 기능이다. 탈락.

## 구조

- 구조는 W0-12 그대로다. 바뀌는 곳은 `tools/checks/src/cli.ts`의 root 결정 한 곳과 `tools/checks/test/run.test.ts`.

## 시험 계획

### 시험 사례

- `run.test.ts`: 하위 폴더 `--root`(--changed-from 유무) → 2. 최상위 `--root`, 링크를 거친 최상위 `--root`, `--root` 없이 하위 폴더 cwd → 지금처럼 검사(위반이 있으면 1).
- 새 시험이 고치기 전 코드에서 실패하는지 확인한다.

### 단계별 검증

1. 고침과 시험, 저장소 전체 검사(기준선 31건 그대로)
2. fwb verify → Codex 초기화 뒤 리뷰(R2)

## 작업

### 변경 범위

- `tools/checks/**`

### 자기 수정 변경 목록

- `tools/checks`(R2 하네스). fwb 코드는 바꾸지 않는다.

## 되돌리기

- 이 작업의 커밋을 되돌린다.

## 하지 말 것

- non_goals의 받아들인 위험을 다시 열지 않는다.
- CI 단계와 기준선 내용을 바꾸지 않는다.

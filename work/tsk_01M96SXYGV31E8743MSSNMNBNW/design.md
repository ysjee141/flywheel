# 설계: W0-12b

ADR: docs/design/DS-05-check-tools-and-schemas.md (새 패키지·의존성 변경 없음)

## 제안 방식과 대안

| 지적(4차) | 고침 |
|---|---|
| Claude medium: Python 빈 줄 시험이 실패할 수 없다(덧붙인 줄이 함수 범위 밖) | 빈 줄·주석 줄을 마지막 문장 앞에 끼운 코드 22줄 사례. 빈 줄을 세는 가짜 계산으로 실패함을 확인 |
| Codex medium: `--write-baseline`이 쓰이지 않은·기한 지난 면제를 무시하고 0 | 면제 위반이나 PARSE-ERROR가 있으면 쓰지 않고 보이고 1 |
| Claude low: PARSE-ERROR가 기준선에 들어간다 | 위와 같이 거부 |
| Claude low: 재귀 회귀 시험이 실효 없음 | 기본 한도에서 RecursionError가 나는 이항 연산 사슬 사례. 한도를 올리기 전 코드로 실패 확인 |
| Claude low: 여러 줄 JSX 텍스트 안의 빈 줄을 센다 | JsxText는 공백이 아닌 글자가 있는 줄만 코드 줄 |
| Claude low: U+2028·U+2029·CR 줄 번호 차이 | `lines`를 컴파일러의 `getLineStarts()`로 자른다 |
| Claude low: 작업 트리에서 지운 파일로 70 | 전체 검사에서 없는 파일은 건너뛴다 |

- 대안: 이 지적들을 받아들인 위험으로 두기. medium 2건은 시험 공백과 AC-4 위반이라 받아들이지 않는다.

## 구조

- 구조는 W0-12 그대로다(`tools/checks/src` 공통 실행기, `tools/checks/loc` 언어별 범위와 공통 계산기). 바뀌는 곳:
  - `loc/ts.ts`: 코드 줄 집합(JsxText 줄 단위), `lines`를 `getLineStarts()`로 자름.
  - `loc/check.ts`·`src/cli.ts`: 전체 검사에서 없는 파일 건너뛰기, `--write-baseline` 거부 조건.
  - 시험 두 파일.

## 시험 계획

### 시험 사례

- `tools/checks/test/loc.test.ts`: AC-1, AC-3, AC-4.
- `tools/checks/test/run.test.ts`: AC-2, AC-5.

### 단계별 검증

1. 고침과 시험, 저장소 전체 검사(기준선 31건 그대로)
2. fwb verify → 리뷰(R2, Codex 예외는 리더가 W0-12에 허락한 것을 이어 씀)

## 작업

### 변경 범위

- `tools/checks/**`

### 자기 수정 변경 목록

- `tools/checks`(R2 하네스). fwb 코드는 바꾸지 않는다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. W0-12 검사기는 그대로 남는다.

## 하지 말 것

- 받아들인 위험으로 결정된 것(non_goals)을 다시 열지 않는다.
- CI 단계와 기준선 내용을 바꾸지 않는다.

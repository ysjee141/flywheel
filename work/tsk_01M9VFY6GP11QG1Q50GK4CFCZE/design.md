# 설계: W0-15b

ADR: docs/design/DS-05-check-tools-and-schemas.md 5.6, docs/design/DS-17-registry-config-audit-eval.md 5.5. W0-15 설계(`work/tsk_01M9V8M05CW2GENFGSB38D1ZFW/design.md`)를 그대로 따르고, 아래만 바꾼다.

리더 결정(2026-12-15): W0-15 리뷰 4회차의 Claude medium을 고친다. 되돌리기가 남지 않아 W0-15를 취소하고 이 작업으로 대신한다.

## 제안 방식과 대안

- **`filesWithSecret(dir, secret)`** (`session.ts`)를 직접 순회로 바꾼다. 링크는 따라가지 않는다.
  - 폴더를 읽지 못하거나 파일을 읽지 못하면 그 경로를 누출로 돌려준다. 예외를 던지지 않는다.
  - 파일 첫 바이트가 zlib 머리(`0x78`)이면 `inflateSync`로 푼 내용도 찾는다. 풀기에 실패하면 무시한다. git 느슨한 객체가 이 경우다.
- **`removeRun(dir)`** (`session.ts`): 폴더마다 권한을 `0o700`으로 되돌린 뒤 `rmSync`로 지운다. 지운 뒤에도 남은 경로를 돌려준다(없으면 빈 목록).
- **`runOne`** (`run.ts`): 누출이면 `removeRun`을 부른다. 남은 경로가 없으면 사유는 "folder was deleted"이고, 있으면 "could not delete: <경로>"다. 어느 쪽이든 세트를 멈추고 앞선 결과를 저장한다.
- 찾지 못하는 경우(base64, 쪼갠 문자열, git pack 파일)는 `results.md` 검사 한계에 적는다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| 읽기 실패를 무시 | 권한 000 파일에 토큰을 숨기면 그대로 남는다 |
| 누출이 의심되면 실행기 전체를 `die` | 앞선 실행 결과가 사라진다(W0-15 리뷰 2회차 지적) |
| base64·쪼갠 문자열까지 찾기 | 끝이 없다. 근본 대책은 DS-12 중계다 |

## 구조

| 파일 | 바뀌는 것 |
|---|---|
| `evals/baseline/session.ts` | `filesWithSecret`를 직접 순회로 바꾼다. `removeRun`을 더한다 |
| `evals/baseline/run.ts` | `runOne`의 누출 처리에서 `removeRun`을 부르고 사유를 정한다 |
| `evals/baseline/test/baseline.test.ts` | 단위 시험과 끝까지 시험 |
| `evals/baseline/results.md` | 토큰 검사 한계 문단 |

```ts
export function filesWithSecret(dir: string, secret: string): string[]; // 누출 경로(읽을 수 없는 경로 포함)
export function removeRun(dir: string): string[];                       // 지운 뒤 남은 경로
```

## 시험 계획

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1~3 | W0-15 시험 그대로 | 통과 |
| AC-4 | 평문 파일, zlib 압축 파일(`deflateSync`), 권한 000 파일, 권한 000 폴더, 폴더 밖을 가리키는 링크 | 앞의 넷은 누출, 링크는 아님. 예외 없음 |
| AC-4 | 권한 000 폴더가 든 실행 폴더에 `removeRun` | 다 지워지고 빈 목록 |
| AC-4 | 가짜 claude가 토큰을 권한 000 파일에 쓰는 끝까지 시험 | 앞선 결과 저장, 사유에 경로, 폴더 없음 |
| AC-5 | 결과 파일과 `results.md` | 60건, 토큰 검사 한계 문단 |

- 새 판정을 하나씩 지우면 해당 시험이 실패하는지 확인한다(변형 시험).
- root로 실행하면 권한 000도 읽힌다. 시험은 root가 아닐 때만 권한 사례를 판정한다.

### 단계별 검증

1. `filesWithSecret`, `removeRun`과 단위 시험
2. `runOne` 연결과 끝까지 시험
3. `results.md` 검사 한계
4. fwb verify, 리뷰(R2). W0-15 전체 파일을 `--context`로 준다

## 작업

### 변경 범위

- `evals/baseline/session.ts`, `evals/baseline/run.ts`, `evals/baseline/test/baseline.test.ts`, `evals/baseline/results.md`

### 자기 수정 변경 목록

- 없음. fwb, CI, `AGENTS.md`는 바꾸지 않는다.

## 되돌리기

- 이 작업의 커밋을 되돌리면 W0-15의 검사로 돌아간다.

## 하지 말 것

- 60회 실행을 다시 하지 않는다. 결과와 점수는 바꾸지 않는다.
- W0-15 범위를 넓히지 않는다.

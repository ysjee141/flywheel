# 설계: W0-16

ADR: docs/design/DS-02-build-harness-fwb.md (5.9 실험 모드, 6.1, 10 BH-11, 15 OQ-04·OQ-06).

리더 결정(2026-12-16): 분석의 제안 1~6을 모두 승인했다. LOC 시험 PR을 공개 저장소에 한 번 여는 것도 승인했다. 1회차가 기준에 미달해, 시험 방식을 강화해 한 번 더 여는 것을 승인했다.

## 제안 방식과 대안

### 실험 모드

| 단계 | 다음으로 가는 명령 | 조건 |
|---|---|---|
| `hypothesis` | `fwb advance` | `hypothesis.md`에 "가설", "통과 조건", "방법" 절이 있고 "통과 조건"에 내용이 있다 |
| `test` | `fwb advance` | `result.md`에 "결과", "근거" 절이 있다. `hypothesis.md`와 `task.yaml`이 그대로다 |
| `verdict` | `fwb confirm verdict --pass` 또는 `--fail` | 리더 터미널. `main`의 `fwb`다. 파일 세 개가 기록과 같다 |
| `verdict`(판정 뒤) | `fwb retro <ID>` | 리더 판정 기록이 있다 |
| `retro` | `fwb advance <ID>` | 지금의 회고와 같다. 개선 후보가 대장으로 간다 |

- 실험인지는 사슬의 첫 기록이 `hypothesis` 단계인지로 정한다. `task.yaml`의 `mode`가 이와 다르면 `FWB-SPEC`이다.
- 실험의 `task.yaml`에는 `acceptance`, `verify`, `change_scope`가 없어도 된다. `hypothesis.md`의 통과 조건이 그 일을 한다.
- 실험에는 되돌리기가 없다. 가설이 틀렸으면 취소하고 새로 만든다. 가설을 고쳐 쓰면 통과 조건을 시험 전에 쓴다는 규칙이 깨지기 때문이다.
- 판정 `fail`도 정상 결과다. 회고까지 똑같이 간다.

### 실험 기록의 반입

1. 실험은 자기 브랜치에서 한다. 판정 뒤 `origin/main`에서 만든 다음 작업의 브랜치로 `work/<ID>/` 폴더만 가져온다.
2. 그 브랜치에서 `fwb retro`와 `fwb advance`로 `done`까지 간다. 그러면 대장이 한 브랜치에서만 바뀐다.
3. 다음 작업이 build에서 verify로 갈 때 `fwb`가 폴더를 검사한다. 조건이 하나라도 어긋나면 `FWB-PATH`다.

- 폴더 검사 조건:
  - base에 그 작업의 사슬이 없다.
  - 사슬이 온전하고, 첫 단계가 `hypothesis`이고, 리더의 `confirm-verdict`가 있고, `done`으로 끝난다.
  - 파일은 `chain.jsonl`과, 사슬에 기록된 다섯 개(`task.yaml`, `hypothesis.md`, `result.md`, `confirm-verdict.json`, `retro.md`)뿐이다. 다섯 개 모두 있고 해시가 기록과 같다.
- 실험 코드는 다음 작업의 변경 범위 밖이므로 기존 경로 검사가 막는다.

### LOC 차단 실증

- `gh-05.sh`와 같은 방식이다. 임시 worktree를 `origin/main`에서 만들고 함수 하나(60줄 이상)를 든 파일을 더한다. 그 위반을 PR 자신의 `tools/checks/baseline/loc.json`에 등록한다. draft PR을 열고 `checks`가 끝나기를 기다린다.
- **기준선에 등록하는 이유(1회차 결과, PR 31):** `tools/checks/test/run.test.ts`의 AC-5가 저장소 전체를 검사한다. 등록하지 않으면 이 시험이 먼저 실패하고 `Lint`는 건너뛰어진다. 등록하면 시험은 PR의 기준선을 읽어 통과한다. `Lint`는 기준 커밋의 검사기와 기준선을 쓰므로 막아야 한다. 즉 PR이 자기 기준선을 고쳐도 막히는지를 함께 본다.
- 로컬에서 같은 변경으로 확인했다. 저장소 전체 시험은 통과했고 기준 커밋의 기준선을 쓴 검사는 실패했다.
- 통과 조건은 세 가지다. 결론이 `failure`다. 실패한 단계가 `Lint` 하나다. 로그에 시험 파일 이름이 든 LOC 지적이 있다.
- 스크립트는 끝날 때 성공과 실패에 관계없이 PR을 닫고 브랜치를 지운다.

### 종료 표

- `docs/evaluations/phase0-exit.md`에 조건, 증거 경로, 잰 날짜, 판정을 적는다. 증거 뒤에 대상 코드가 바뀌었는지도 적는다.
- HC 필수 항목은 HC-01~09로 정하고 계획서 §20에 적는다. HC-10의 자동 압축은 미판정이며 종료를 막지 않는다.
- D-11 결과: Phase 1에서도 `fwb`를 쓴다. W0-17에서 리뷰 멈춤 기준(FB-0019)을 먼저 고친다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| BH-11을 종료 조건에서 미루기 | 리더가 지금 구현을 골랐다 |
| 실험 브랜치에서 `done`까지 가고 대장도 함께 병합 | 두 브랜치에서 대장을 바꾸면 FB 번호가 겹친다 |
| 실험 단계를 `stages.ts`에 넣기 | `advance`가 이미 길다. 실험은 흐름이 달라 파일을 나누는 편이 읽기 쉽다 |
| LOC 차단을 로컬 모의 실행으로 대신하기 | 종료 조건은 CI에서 실제로 막는 것이다 |

## 구조

| 파일 | 변경 |
|---|---|
| `tools/fwb/src/experiment.ts` | 새 파일. `advanceExperiment`, `checkVerdictReady`, `experimentRecord` |
| `tools/fwb/src/chain.ts` | 단계 `hypothesis`, `test`, `verdict` 추가 |
| `tools/fwb/src/task.ts` | `mode` 필드, 실험의 필수 필드, 실험용 초안 |
| `tools/fwb/src/stages.ts` | `newTask`의 실험 표시, `advance`의 분기, 범위 예외, 판정 뒤 작업을 진행 중에서 빼기, `doctor`의 파일 목록 |
| `tools/fwb/src/confirm.ts` | `confirmVerdict` |
| `tools/fwb/src/retro.ts` | 판정받은 실험의 회고 시작과 초안의 첫 절 |
| `tools/fwb/src/cli.ts` | `--experiment`, `confirm verdict --pass\|--fail` |

```ts
// experiment.ts
export const isExperiment: (chain: ChainEntry[]) => boolean;
export function advanceExperiment(c: Ctx): Stage;
export function checkVerdictReady(c: Ctx): void;                       // 파일 해시가 사슬 기록과 같은지
export function experimentRecord(c: Ctx, base: string, id: string): string | null; // 문제 설명. 없으면 null
```

- `confirm-verdict.json`의 필드는 `verdict`(`pass`·`fail`), `hypothesis_sha256`, `result_sha256`, `confirmed_by`, `at`, `tty`, `fwb_blob`이다.

## 시험 계획

### 시험 사례

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1 | `hypothesis.md` 없음, 절 빠짐, 통과 조건이 비었거나 주석뿐, 정상. `result.md` 없음 | 정상만 진행, 나머지 `FWB-ARTIFACT` |
| AC-1 | 일반 작업에 `mode: experiment`, 실험에서 `mode` 삭제 | `FWB-SPEC` |
| AC-2 | 판정 전 `advance`, `retro` | `FWB-CONFIRM-NEEDED`, `FWB-STAGE` |
| AC-2 | 파이프 입력, AI 세션, 옵션 없음, 옵션 둘, `yes` 아닌 입력, `test` 단계에서 판정 | 거부. 사슬과 파일이 그대로다 |
| AC-2 | `--pass`, `--fail` 각각 | `retro`를 거쳐 `done` |
| AC-3 | `test` 뒤 `hypothesis.md`·`task.yaml` 변경, `verdict`에서 `result.md` 변경, 판정 뒤 `result.md` 변경 | `FWB-SPEC-FROZEN` |
| AC-4 | 정상 반입과 명세에 적은 실패 사례 7개. 실험 코드를 함께 실은 경우 | 정상만 통과, 나머지 `FWB-PATH` |
| AC-5 | 기준선까지 바꾼 실제 draft PR(2회차) | 위 통과 조건 세 가지 |

- 시험을 먼저 쓰고 실패를 확인한 뒤 구현한다.
- 구현 뒤 반입 검사의 조건을 하나씩 지워, 시험이 실패하는지 확인한다.

### 단계별 검증

1. `experiment.test.ts`를 쓰고 실패를 확인한다.
2. 실험 모드를 구현한다. AC-1~3이 통과한다.
3. 반입 검사를 구현한다. AC-4와 기존 `fwb` 시험 전체가 통과한다.
4. `loc-ci.sh`를 고쳐 2회차를 실행하고 결과 행을 적는다(AC-5).
5. 종료 표, DS-02, DS-05, 계획서, 런북을 고친다. `docs`와 `loc` 검사가 새 지적 없이 끝난다.
6. `fwb verify` 안에서는 의존성이 없어 `fwb` 시험이 건너뛰어진다. 그래서 로컬 결과를 리뷰 note에 넣는다.

## 작업

### 변경 범위

- 위 구조 표의 파일과 `tools/fwb/test/experiment.test.ts`
- `tools/verify/github/loc-ci.sh`, `tools/verify/github/results.md`
- `docs/evaluations/phase0-exit.md`와 영어판
- DS-02(한·영): 5.9 실제 구현, 6.1 `mode`, 6.2 판정 기록, 12절 8단계, OQ-04와 OQ-06의 결과
- DS-05(한·영): 12절 3단계에 실증 결과
- `plan-draft.md`, `plan-draft.en.md`: §20의 HC 필수 범위, D-11 재검토 결과, 부록 F.2의 W0-16·W0-17 행과 시간 합계
- `docs/runbooks/fwb.md`: 실험 절차

부록 F.2의 추정은 W0-16 3시간, W0-17 4시간으로 적는다. Phase 0은 43시간에서 50시간, 합계는 529시간에서 536시간이 된다.

### 자기 수정 변경 목록

- `tools/fwb/**`(R2)를 바꾼다. 리더의 `confirm`은 `../flywheel-main`의 `fwb`로 실행한다.
- 일반 작업의 단계, 검사, 되돌리기 상한은 바꾸지 않는다. 범위 예외가 하나 늘어난다.
- CI 파일과 검사기는 바꾸지 않는다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. 실험 작업이 아직 없으므로 옛 `fwb`가 읽지 못하는 기록은 남지 않는다.
- LOC 시험 PR이 닫히지 않고 남으면 `gh pr close <번호> --delete-branch`로 닫는다.

## 하지 말 것

- 실험에 되돌리기나 가설 수정 길을 만들지 않는다.
- 반입 예외를 취소된 작업이나 일반 작업으로 넓히지 않는다.
- LOC 시험 PR을 병합하거나, 승인받은 두 번(1회차 PR 31, 2회차)을 넘겨 열지 않는다. 다시 열어야 하면 리더에게 먼저 묻는다.
- 실행하지 않은 시험을 종료 표에 "통과"라고 적지 않는다.

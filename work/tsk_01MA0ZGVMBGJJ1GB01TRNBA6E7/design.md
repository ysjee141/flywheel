# 설계: W1-1

ADR: docs/design/DS-10-control-plane.md (11절, 12절 1단계), docs/design/DS-06-github-repository-setup.md (5.3절).

리더 결정(2026-12-17): 분석의 제안 1~5를 모두 승인했다. 새 개발 의존성 `@types/node`와 `@types/jsdom`도 승인했다.

## 제안 방식과 대안

### 작업 공간

- `pnpm-workspace.yaml`은 `apps/*`, `packages/*`, `tools/*`를 묶는다. `evals`는 패키지가 아니므로 넣지 않는다.
- 루트 `package.json`은 비공개다. 개발 의존성은 `typescript` 6.0.3(지금 쓰는 버전), `@types/node` 26.6.12, `@types/jsdom` 30.0.0이고, 스크립트는 `typecheck` 하나다.
- 패키지별 잠금 파일 3개를 지우고 루트의 하나만 둔다. 각 패키지의 의존성 선언은 바꾸지 않는다.

### 타입 검사

- 루트 `tsconfig.json` 하나로 `apps`, `packages`, `tools`, `evals`를 검사한다. `strict`, `noEmit`, `erasableSyntaxOnly`를 켠다. Node가 실행할 수 없는 문법도 이 설정이 막는다.
- 남은 오류 13개는 동작을 바꾸지 않고 고친다.

| 파일 | 고치는 방법 |
|---|---|
| `packages/sandbox/test/contract.test.ts` | 도우미의 인자 타입에서 `limits`를 빼고 부분 타입으로 다시 넣는다(7개) |
| `packages/schemas/src/yaml.ts`, `tools/checks/src/baseline.ts` | 효과가 없던 `maxAliasCount`를 지운다. 별칭은 바로 뒤의 검사가 거부한다 |
| `tools/fwb/src/review/review.ts` | `secrets`에 `AuthEntry[]`를 적는다(2개) |
| `tools/checks/loc/ts.ts` | `ts.skipTrivia`를 시그니처를 적은 타입으로 바꿔 부른다 |
| `tools/launch/fw-agent-launch.ts` | `stdio`가 `pipe`이므로 `child.stderr!`로 적는다 |

### CI

- 설치 세 줄을 루트 설치 한 줄로 바꾼다.
- 시험 단계 뒤, Lint 단계 앞에 `pnpm typecheck`를 넣는다. 시험 목록과 Lint 단계는 그대로 둔다.
- Lint 단계는 기준 커밋의 `tools/checks`를 `--dir`로 설치한다. 이 PR의 기준 커밋에는 옛 잠금 파일이 있고, 다음 PR의 기준 커밋에는 작업 공간이 있다. 둘 다 같은 명령으로 설치된다.

### 면제와 기준선

두 PR로 나눠 옮긴다. PR의 Lint는 기준 커밋의 기준선을 쓰고 면제는 PR의 것을 쓰기 때문이다.

1. 이 PR은 금지어 한 건과 기존 경고를 기준선에 등록한다. `tools/checks/waivers.yaml`은 바꾸지 않는다.
2. W1-1b가 면제를 지운다. 기한은 2027-01-31이다.

`--write-baseline`은 면제된 위반을 빼고 쓴다. 그래서 면제 파일을 잠시 치우고 기준선을 쓴 뒤 되돌린다.

### 문서

| 문서 | 바꿀 내용 |
|---|---|
| 계획서 Q-19(한·영) | 승인된 문구 |
| 계획서 F.3(한·영) | W1-1은 "모노레포, 타입 검사, CI" 4시간, W1-2는 스키마 타입 생성을 더해 17시간이다. 합계는 그대로다 |
| DS-06 5.3절(한·영) | 실제 파일에 맞춘다. `fw lint`는 `fw` CLI가 생길 때, `fw map`은 W1-15에 넣는다고 적는다 |
| DS-10(한·영) | `tsconfig.base.json`을 `tsconfig.json`으로, 스키마 타입을 W1-2로 고친다 |
| DS-02(한·영) | 잠금 파일 줄을 고친다. OQ-03에 실측 결과와 W1-1b를 적는다 |
| `AGENTS.md`, `docs/runbooks/fwb.md` | 루트 설치 명령, `pnpm typecheck` |

W1-1b의 시간은 아직 산정하지 않았으므로 계획서의 합계에 넣지 않는다. 부록 F.1 규칙 2의 재산정 때 실제 시간으로 반영한다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| 패키지마다 `tsconfig.json`과 프로젝트 참조 | 전체 검사가 이미 빠르고 패키지가 작다. 느려지면 나눈다 |
| 타입 오류를 기준선으로 두기 | 13개뿐이고 모두 한 줄씩 고치면 된다 |
| CI 시험을 `pnpm -r test`로 바꾸기 | `evals`와 `tools/verify`의 시험이 빠지고, 시험 스크립트가 없는 패키지도 건너뛴다 |
| `ts.skipTrivia`를 공개 API로 다시 쓰기 | 함수 범위 계산이 바뀔 수 있다. 이 작업에 필요하지 않다 |
| 금지어 지문 하나만 기준선에 손으로 넣기 | 기준선은 도구가 쓰는 파일이다. 남는 경고도 대부분 완료 기록이라 고칠 수 없다 |

## 구조

```
package.json  pnpm-workspace.yaml  pnpm-lock.yaml  tsconfig.json
apps/*  packages/*  tools/*     작업 공간의 패키지
evals/                          타입 검사만 받는다
```

## 시험 계획

| 기준 | 확인 | 지금 코드에서 |
|---|---|---|
| AC-1 | 새 clone에서 설치 한 번 뒤 CI의 시험 목록 전체 | **실패한다**(루트 설치가 없다) |
| AC-2 | `pnpm typecheck` | **실패한다**(오류 13개) |
| AC-3 | 오류를 넣은 파일로 같은 명령 | 명령이 없다 |
| AC-4 | 기존 시험. 별칭 거부는 `packages/schemas/test`와 `run.test.ts`에 있다 | 통과한다. 고친 뒤에도 통과해야 한다 |
| AC-5 | `cli.ts all`, 이 PR의 Lint, 면제를 지운 다음 PR의 Lint | 다음 PR의 Lint가 **실패한다**(기준선에 없다) |
| AC-6 | 문서를 한·영으로 대조 | 해당 없음 |

- 새 시험 파일은 만들지 않는다. 바뀌는 동작은 설치와 타입 검사이고, CI 단계가 그 시험이다.
- 데코레이터가 있는 함수의 시작 줄은 `loc.test.ts`의 기존 시험이 확인한다.
- 임시 복제본에서 이 설계 전체를 먼저 시험했다. 타입 오류 0개, 시험 210개 통과, 검사 새 위반 0건이었다. 새 clone의 설치와 Lint 단계의 `--dir` 설치도 성공했다.
- `fwb verify`의 상자에는 의존성이 없다. 그래서 타입 검사는 거기서 돌지 않고 시험 101개가 건너뛰어진다. 리뷰 note에 로컬 출력을 넣고, 병합 전에는 CI 결과를 본다.

## 작업

1. 작업 공간 파일과 루트 설정을 넣는다. `pnpm typecheck`의 실패 13개를 확인한다.
2. 타입 오류와 `helpers.ts`를 고친다.
3. CI를 바꾼다.
4. 문서를 한·영으로 고친다.
5. 기준선을 다시 쓴다. 면제는 남긴다.
6. 새 clone에서 AC-1~5를 확인한다.

**자기 수정 변경:** `tools/fwb/**`를 바꾼다(타입 한 줄, 시험 도우미 한 줄). 리더의 `confirm merge`는 `../flywheel-main`의 `fwb`로 실행한다.

**전환:** 병합 뒤 `flywheel`과 `flywheel-main`의 루트에서 `pnpm install --frozen-lockfile --ignore-scripts`를 한 번 실행한다. 옛 `node_modules`가 있는 복제본에서 이 전환이 되는 것을 확인했다.

## 구현 중 바뀐 점

- **AC-5의 문구:** "빠진 지문은 없다"를 고쳤다. 기준선을 다시 쓰자 지문 29개가 더해지고 1개가 빠졌다. 빠진 `9adc8792fd95ba5e`는 `plan-draft.en.md`의 긴 문장이었고 W0-14에서 이미 고쳐졌다. `main`에도 이 위반이 없다.
- **간접 의존성:** 잠금 파일을 합치면서 `tldts`, `tldts-core`, `whatwg-url`의 패치 버전이 올라갔다. 옛 버전으로 되돌려 고정했다. 새로 들어온 것은 타입 선언 패키지뿐이다.
- **면제(리뷰 1회차의 medium, 리더 결정 2026-12-17):** 처음에는 이 PR에서 면제를 지우기로 했다. 그러면 PR의 Lint가 금지어에서 실패하는 것을 확인했다. 그래서 면제 삭제를 W1-1b로 옮겼다. 나눈 두 단계는 로컬에서 모두 통과했다.
- **low 2건:** 고치지 않는다. 설치하지 않은 clone에서 fwb 시험은 실패하지 않고 건너뛰어진다. 지운 `maxAliasCount`는 원래 효과가 없었고 별칭을 거부하는 시험이 있다.

## 되돌리기

이 작업의 커밋을 되돌리고 옛 방식으로 패키지 3개를 다시 설치한다. 저장 형식은 바뀌지 않는다.

## 하지 말 것

- 타입 오류를 `any`나 무시 주석으로 감추지 않는다.
- 의존성 버전을 올리지 않는다. 잠금 파일을 합칠 때 기존 직접 의존성의 버전이 그대로인지 본다.
- CI의 시험 목록이나 Lint 단계를 줄이지 않는다.

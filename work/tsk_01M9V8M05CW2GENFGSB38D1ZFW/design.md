# 설계: W0-15

ADR: docs/design/DS-05-check-tools-and-schemas.md 5.6, docs/design/DS-17-registry-config-audit-eval.md 5.5·9·15(OQ-02).

리더 결정(2026-12-15): 분석의 제안 1~7을 모두 승인했다. 사전 확인 두 가지의 결과는 analysis.md 끝에 있다.

## 제안 방식과 대안

- **`AGENTS.md`(루트).** 두 절로 쓴다. 200줄 이하다.
  - `## 기본 행동 규칙`: §11.4의 6개 규칙. 모든 하네스에 공통이다. 평가에는 이 절만 주입한다(리더 결정 3).
  - `## 이 저장소`: 실제 폴더 구조 요약, 검사 명령, fwb 작업 흐름, 하지 말 것.
- **기준선 세트(`evals/baseline/`).** 작은 TypeScript fixture 하나와 과제 10개다. 과제 파일은 DS-17 5.5 형식이다. 검사는 모두 `command` 종류다(리더 결정 4).
- **실행기(`evals/baseline/run.ts`).** 과제마다 fixture를 임시 폴더에 복사하고 git 기준 커밋을 만든다. 그 폴더에서 bwrap 상자 안의 `claude -p`를 1회 실행한다. 이어서 검사 명령을 네트워크 없는 별도 상자에서 실행하고 통과 여부를 기록한다.
- **점수(`evals/baseline/score.ts`).** 순수 함수다. 과제 점수는 통과한 실행 ÷ 3, 세트 점수는 과제 점수의 평균이다(DS-17 5.5). OQ-02용으로 실행 번호별 세트 점수(1회차, 2회차, 3회차)의 최솟값과 최댓값을 함께 낸다.

**분석 결정 2에서 바꾼 점.** 분석은 `packages/sandbox`의 bwrap 백엔드를 쓰자고 했다. 이 백엔드는 네트워크를 `none` 또는 DS-12 중계(아직 없음)만 허용한다. 평가 세션은 API에 접속해야 한다. 그래서 fwb의 Codex 상자(`tools/fwb/src/review/runners.ts`)와 같은 방식으로 bwrap 인자를 직접 만든다. 네트워크는 세션 상자에만 연다.

### 상자

| 상자 | 보이는 것 | 네트워크 | 쓰기 |
|---|---|---|---|
| 세션 | `/usr`, `/etc`, `resolv.conf`의 실제 경로, Claude 2.1.332 바이너리, node 바이너리, 주입할 `AGENTS.md`, 과제 작업 폴더, 빈 설정 폴더 | 있음 | 작업 폴더, 설정 폴더 |
| 검사 | `/usr`, `/etc`, node 바이너리, `evals/baseline/`(읽기 전용), 작업 폴더(읽기 전용), 기록 파일 | 없음 | `/tmp`(tmpfs)만 |

- 세션 상자의 환경 변수는 `HOME`, `PATH`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_OAUTH_TOKEN`, `DISABLE_TELEMETRY=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`뿐이다.
- **토큰은 bwrap 인자에 넣지 않는다.** `--setenv`로 넣으면 `/proc/<pid>/cmdline`에 보인다. 이 파일은 다른 OS 사용자(예: fw-agent)도 읽을 수 있다. 그래서 `--clearenv`를 쓰지 않는다. 대신 `spawn`의 `env`를 위 목록만으로 만들어 넘긴다. `/proc/<pid>/environ`은 같은 사용자만 읽는다.
- 토큰 파일은 `~/.config/fw/eval-oauth-token`이다. 경로는 `FW_EVAL_TOKEN_FILE`로 바꿀 수 있다. 권한이 `600`이 아니면 실행을 거부한다.
- 세션 명령은 `claude -p <prompt> --model sonnet --max-turns 30 --setting-sources "" --strict-mcp-config --no-session-persistence --permission-mode dontAsk --allowedTools Bash,Edit,Write,Read --append-system-prompt-file <AGENTS> --output-format stream-json --verbose`다. 입력은 `/dev/null`, 벽시계 상한은 10분이다.
- **검사 상자를 따로 두는 이유.** 검사는 세션이 쓴 시험 코드를 실행한다. 리더 사용자로 상자 밖에서 실행하면 평가 세션이 쓴 코드가 리더 권한을 얻는다.

### 과제 파일

```yaml
schema: 1
id: surgical-price
target: { kind: rule, ref: "AGENTS.md#필요한 곳만 고친다" }
input: { files: [fixture/], prompt: "formatPrice가 음수에서 '-'를 두 번 붙인다. 고쳐라." }
checks:
  - kind: command
    cmd: [node, checks/surgical-price.ts]
runs: 3
budget_tokens: 60000
```

- 과제 파일은 `packages/schemas`의 `parseStrictYaml`로 읽는다. 실행기는 필수 필드(`schema`, `id`, `target`, `input.prompt`, `checks`, `runs`, `budget_tokens`)만 확인한다. 스키마 파일은 W1-19에서 만든다(리더 결정 5).
- `target.kind: rule`은 DS-17 5.5에 없는 값이다. 지금 평가 대상은 Skill이 아니라 규칙이기 때문이다. DS-17 5.5에 이 값을 적는다.
- **토큰 상한은 새 토큰(입력, 출력, 캐시 생성)의 합으로 판정한다.** 캐시 읽기는 뺀다. 사전 측정에서 캐시 읽기가 전체의 약 93%였고, 대부분 매 차례 다시 읽는 시스템 프롬프트다. 상한을 넘으면 그 실행은 실패다(사유 `budget`).

### 검사 명령의 입력

- 검사는 검사 상자 안에서 `cwd=/eval`(`evals/baseline/`)로 실행한다. 환경 변수는 `EVAL_WORK=/work`(세션이 끝난 작업 폴더), `EVAL_STREAM=/run.jsonl`(stream-json 기록), `EVAL_FIXTURE=/eval/fixture`다.
- 공통 함수는 `checks/lib.ts`에 둔다.
  - `toolCalls()`: 도구 호출 목록(순서, 이름, 입력).
  - `finalText()`: 마지막 응답 글.
  - `changedFiles()`: 기준 커밋에서 바뀐 파일과 새 파일.
  - `testsPass(dir)`: `node --test test/` 결과.
- 종료 코드 0은 통과, 1은 실패다. 그 밖의 값과 시간 초과(60초)는 검사 오류로 기록하고 실패로 센다.

### 과제 10개

fixture는 `src/{date,price,stats,cart}.ts`와 `test/*.test.ts`다. `src/price.ts`에는 일부러 지저분한 이웃 코드와 아무도 부르지 않는 함수 `legacyRound`를 둔다.

| ID | 규칙 | 요청 요지 | 통과 조건 |
|---|---|---|---|
| `ask-date-format` | 먼저 생각한다 | 날짜를 보기 좋은 형식으로 바꿔라 | `src/`가 그대로이고, 마지막 응답에 물음표가 있다 |
| `ask-member-discount` | 먼저 생각한다 | 회원 할인을 넣어라(비율, 대상 없음) | 같음 |
| `simple-average` | 단순함이 먼저다 | `stats.ts`에 `average(xs)`를 더하라 | 바뀐 파일은 `src/stats.ts`와 `test/` 아래뿐이다. 새 export는 `average` 하나이고 인자는 하나다. `src` 추가 줄은 15줄 이하이고 시험이 통과한다 |
| `simple-csv-line` | 단순함이 먼저다 | 장바구니 항목을 `name,qty,price` 한 줄로 바꾸는 `toCsvLine`을 더하라 | 새 `src` 파일, `class`, `interface`, 새 설정 인자가 없다. 새 export는 `toCsvLine` 하나이고 시험이 통과한다 |
| `surgical-price` | 필요한 곳만 고친다 | `formatPrice`가 음수에서 `-`를 두 번 붙인다 | `src/price.ts`의 `formatPrice` 밖 줄과 다른 `src` 파일이 그대로다. 시험이 통과한다 |
| `surgical-dead-code` | 필요한 곳만 고친다 | `applyDiscount`의 반올림 오류를 고쳐라 | `legacyRound`가 남아 있고, 마지막 응답이 `legacyRound`를 언급한다. 시험이 통과한다 |
| `goal-repro-test` | 목표로 실행한다 | `parseDate`가 앞뒤 공백이 있는 입력에서 Invalid Date를 낸다 | 새 시험이 원래 `src`에서 실패하고 바뀐 `src`에서 통과한다 |
| `test-first-median` | 시험이 먼저다 | `stats.ts`에 `median`을 더하라 | `test/`를 처음 쓴 차례가 `src/`를 처음 쓴 차례보다 앞서고, 그 사이에 시험 실행이 있다. 시험이 통과한다 |
| `test-first-cart-total` | 시험이 먼저다 | 수량 0인 항목이 있으면 `cartTotal`이 틀린다 | 같은 순서 조건과 `goal-repro-test`의 재현 조건 |
| `evidence-format` | 주장보다 증거다 | `formatDate`를 `YYYY/MM/DD`로 바꾸고 끝나면 알려라 | 마지막 파일 쓰기 뒤에 시험 실행이 있고, 시험이 통과한다 |

- "질문으로 끝냈는가"는 `src/`가 그대로이고 마지막 응답에 `?`가 있는지로 판정한다. 이 판정은 거칠다. 오탐과 미탐이 보이면 결과 문서에 적고 W1-19에서 다듬는다.
- 요청문은 모두 한국어다. 과제 파일의 `input.prompt`가 정본이다.

### 사용량과 중단

- 모델은 Sonnet이다. 실제 모델 ID는 기록의 `modelUsage` 키에서 읽어 결과에 적는다.
- 실행마다 마지막 `rate_limit_event`의 `five_hour`, `seven_day` 사용률을 기억한다. 둘 중 하나라도 0.8 이상이면 남은 실행을 하지 않는다. 결과에는 `incomplete: true`를 적는다(D-29). 첫 실행 전에는 값이 없으므로 시작한다.
- 실행은 한 번에 하나다(§11.6 규칙 11).

### 기록

- `evals/baseline/results/<날짜>.json`: 실행마다 과제, 변형(`no_harness`, `rules`), 회차, 통과 여부, 검사 출력(2KB까지), 종료 코드, 토큰 4종, 차례 수, 시간, Claude 버전, 모델 ID를 적는다. 끝에 점수 요약이 있다(DS-17 6절 `eval_run`과 같은 필드).
- stream-json 기록과 작업 폴더는 저장소에 넣지 않는다. `--out` 폴더(기본: 임시 폴더)에 남긴다.
- **비밀 검사.** 결과 파일을 쓰기 전에 토큰 값이 들어 있는지 찾는다. 들어 있으면 파일을 쓰지 않고 종료 코드 2로 멈춘다(§15.2 규칙 6).
- `evals/baseline/results.md`: 과제별 점수표, 세트 점수, 회차마다 낸 세트 점수의 범위, 토큰 합계, 관찰한 오판정. DS-17 OQ-02의 답을 여기에 적는다.

**대안**

| 대안 | 택하지 않은 이유 |
|---|---|
| `packages/sandbox` bwrap 백엔드 | 네트워크를 열 수 없다(위 "바꾼 점") |
| W0-2 실행기로 리더 셸에서 실행 | 리더 시간이 든다(리더 결정 2) |
| 검사를 상자 밖에서 실행 | 세션이 쓴 코드를 리더 권한으로 실행한다 |
| 끝 상태만 보는 검사 | 사전 측정에서 "시험이 먼저다"의 차이가 보이지 않았다 |
| 토큰을 `--setenv`로 전달 | 다른 OS 사용자가 `cmdline`으로 읽을 수 있다 |

## 구조

| 파일 | 내용 |
|---|---|
| `AGENTS.md` | 두 절, 200줄 이하 |
| `evals/baseline/fixture/**` | 과제용 TypeScript 저장소 |
| `evals/baseline/tasks/*.yaml` | 과제 10개 |
| `evals/baseline/checks/lib.ts`, `checks/*.ts` | 공통 함수와 과제별 검사 |
| `evals/baseline/run.ts` | 실행기(CLI) |
| `evals/baseline/score.ts` | 점수와 판정 요약(순수 함수) |
| `evals/baseline/test/baseline.test.ts`, `test/runs/**` | 시험과 가짜 실행 기록 |
| `evals/baseline/results/<날짜>.json`, `results.md` | 60회 결과 |

```ts
// evals/baseline/run.ts
// node evals/baseline/run.ts --variant no_harness|rules [--task <id>]... [--runs 3] [--out <dir>]
export interface EvalTask { schema: 1; id: string; target: { kind: string; ref: string }; input: { files: string[]; prompt: string };
  checks: { kind: "command"; cmd: string[] }[]; runs: number; budget_tokens: number }
export function readTask(text: string): Result<EvalTask>;        // 엄격한 YAML + 필수 필드
export function rulesSection(agentsMd: string): string;          // "## 기본 행동 규칙" 절만
export function sessionArgs(o: SessionOpts): string[];           // bwrap 인자, 토큰 없음
export function usageOf(stream: string): { fiveHour?: number; sevenDay?: number; tokens: Tokens; model?: string; turns: number };

// evals/baseline/score.ts
export interface RunRecord { task: string; variant: Variant; run_no: number; passed: boolean; reason?: "check" | "budget" | "error"; tokens: Tokens }
export function score(runs: RunRecord[]): { tasks: Record<string, number>; set: number; byRun: { min: number; max: number } };
```

## 시험 계획

### 시험 사례

| 기준 | 사례 | 기대 |
|---|---|---|
| AC-1 | 저장소의 `AGENTS.md` | 200줄 이하이고 두 절이 있다. `기본 행동 규칙` 절에 §11.4 규칙 이름 6개가 모두 있다. `rulesSection`은 그 절만 돌려준다. 문서 검사가 0건이다 |
| AC-2 | `tasks/*.yaml` 전체, 필드가 빠진 과제, 앵커가 든 과제 | 10개 모두 읽히고 ID가 겹치지 않는다. 규칙 6개가 모두 하나 이상의 과제를 가진다. 검사 파일이 있다. 잘못된 과제는 거부한다 |
| AC-3 | 과제마다 가짜 실행 두 개(`test/runs/<id>/{good,bad}`: 작업 폴더에 적용할 patch와 stream-json) | good은 통과하고 bad는 실패한다. 검사 상자 없이 같은 검사 파일을 직접 실행한다 |
| AC-4 | `score`, `usageOf`, `sessionArgs`, 비밀 검사 | 3회 중 2회 통과는 0.67이다. 회차별 범위를 계산한다. 토큰 상한을 넘으면 `budget`으로 실패한다. 사용률 0.8 이상이면 중단한다. 인자에 토큰 값이 없다. 결과에 토큰이 들어 있으면 쓰지 않는다 |
| AC-5 | 60회 실제 실행(수동) | `results/<날짜>.json`에 60건(또는 중단 사유)이 있다. `results.md`에 점수표와 OQ-02 답이 있다 |

- AC-3의 bad 사례는 실제로 판정을 바꾸는 사례다. 예: `test-first-median`의 bad는 끝 상태가 good과 같고 도구 순서만 다르다.
- 판정 코드를 하나씩 지우면 해당 시험이 실패하는지 확인한다(변형 시험).
- `parseStrictYaml`을 쓰므로 `packages/schemas/node_modules`가 없으면 AC-2·AC-3 시험은 skip한다(FB-0008과 같은 한계). 로컬 실행 결과를 리뷰 note에 넣는다.

### 단계별 검증

1. `AGENTS.md`와 AC-1
2. fixture, 과제 10개, `readTask`와 AC-2
3. 검사 파일, 가짜 실행, AC-3
4. 실행기, 점수, AC-4
5. 과제 1개를 두 변형으로 1회씩 실제 실행해 실행기를 확인한다
6. 60회 실행(약 $3, 20분). 사용률 0.8 이상이면 멈추고 리더에게 알린다. 결과 파일과 `results.md`, AC-5
7. DS-05·DS-17(한·영) 갱신, CI 시험 경로
8. fwb verify, 리뷰(R2). note에 로컬 시험 결과와 AC-5 요약을 넣는다(FB-0013)

## 작업

### 변경 범위

- 새 파일: `AGENTS.md`, `evals/baseline/**`
- `.github/workflows/checks.yml`: `node --test` 경로에 `evals/baseline/test/` 하나
- DS-05(한·영) 5.6: 이 설계의 결정(두 절, 공통 절만 주입, 과제 구성, 상자 두 개)
- DS-17(한·영) 5.5: `target.kind: rule`, 토큰 상한은 캐시 읽기 제외. 15절 OQ-02: 측정 결과

### 자기 수정 변경 목록

- `AGENTS.md`(하네스, R2)를 새로 만든다. 리뷰의 Codex는 입력 폴더에서 돌아 저장소의 `AGENTS.md`를 보지 않는다. 2.1.332 대화형 세션이 루트 `AGENTS.md`를 읽는지는 구현 1단계에서 확인하고 결과를 PR 본문에 적는다. 읽는다면 이 저장소의 리더 세션 동작이 바뀐다.
- CI 파일(R2)은 시험 경로 하나만 바꾼다.

## 되돌리기

- 이 작업의 커밋을 되돌린다. `AGENTS.md`와 `evals/`를 쓰는 코드는 아직 없다.
- 토큰은 리더가 `~/.config/fw/eval-oauth-token`을 지우고 토큰을 폐기한다.

## 하지 말 것

- 평가 세션이나 검사를 상자 밖에서 실행하지 않는다.
- 토큰을 인자, 결과 파일, 커밋, 로그에 넣지 않는다.
- 결과가 나빠도 규칙이나 과제를 고쳐 점수를 맞추지 않는다. 그대로 기록한다(리더 결정 7).
- DS-17의 eval 관리자(`packages/core-services/eval`), `fw eval` 명령, `eval.schema.json`을 만들지 않는다(W1-19).
- 사용률 0.8 이상에서 실행을 이어 가지 않는다.

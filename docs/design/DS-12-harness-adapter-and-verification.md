# DS-12 하네스 어댑터와 검증 격리

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §5.4.4(생존 확인), §8.3 규칙 14·15, §5.5.1, §5.5.3, §5.7, §8.8, §8.11.4, §9.6.1, §17.3, 부록 E.3, E.4 |
| 관련 결정 | D-02, D-06, D-13 |
| 작업 | W1-3, PR 09(Claude 어댑터), PR 14(패치 가져오기, 깨끗한 검증) |
| 시험 | S-03, S-05, S-08, V-01~04, P-09(스트림 쪽), NFR-08(생존 확인 지연) |
| 선행 문서 | DS-01(실행기, 사용자, 샌드박스), DS-10(작업, 이벤트, 임대) |
| 후속 문서 | DS-13(리뷰 입력), DS-14(PR 열기와 병합), DS-16(사용량 이벤트), DS-18(진행 화면) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

역할 단계(`make`) 하나는 아래 1~3번 실행으로, 검사 단계(`check`) 하나는 4번 실행으로 끝난다. 작업 하나는 Workflow 단계 수만큼 이것을 되풀이한다(본문 5.9절). 모두 `fw-agent`로 돌고, `fw-core`는 결과 파일만 읽는다.

| 순서 | 실행 | 네트워크 | 결과 |
|---|---|---|---|
| 1 | **세션**: Claude Code가 작업 clone에서 일한다 | 허용 목록(DS-01) | 작업 clone의 커밋 |
| 2 | **내보내기**: 작업 clone의 객체만 새 저장소로 옮겨 패치를 만든다 | 없음 | `out/patch.diff`, `out/patch.json` |
| 3 | **의존성 받기**: 패치 적용 뒤 잠금 파일 기준으로 패키지를 받는다. 설치 스크립트 없음 | 레지스트리만 | `out/store/` |
| 4 | **검증**: 패치를 적용한 트리 사본에서 시험을 돌린다 | 없음 | `out/evidence/verify.json` |

`fw-core`는 2번의 패치를 자기 쪽의 깨끗한 worktree에 적용하고 커밋한다. 4번 검증은 그 커밋의 트리로 한다. 에이전트가 작업 clone에 남긴 것은 패치 외에는 아무것도 리더 쪽으로 오지 않는다(§5.5.3).

## 2. 맥락

- 작업 clone은 에이전트가 마음대로 바꿀 수 있는 공간이다. `.git/config`의 `core.fsmonitor`가 호스트 명령을 실행했다(부록 E.4). 그래서 리더 사용자는 작업 clone에서 `git`을 실행하지 않는다(D-13).
- Hook은 경계가 아니다. Hook이 꺼지거나 우회되면 코어가 스트림에서 그것을 찾아 세션을 끝내야 한다(§5.4.4 생존 확인).
- `stream-json` 출력에는 안정성 보장이 없다. 모르는 필드와 이벤트는 무시한다(§5.7 규칙 8).
- 리더 사용자는 `fw-agent` 프로세스에 신호를 보낼 수 없다. 그래서 중지와 강제 종료도 고정 실행기(DS-01)를 거친다.

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| 하네스 어댑터 인터페이스, Claude 어댑터 | Codex·Gemini 리뷰 실행 (DS-13) |
| `stream-json` 해석, 표준 이벤트, 사용량 이벤트 전달 | 사용량 판정 (DS-16) |
| 생존 확인(도구 ID 대조), 취소, 시간 상한 | Hook 쪽 이벤트 송신 (DS-03) |
| 내보내기, 패치 검사, 적용, 커밋 | PR 열기, 병합 (DS-14) |
| 의존성 받기, 검증 실행, 증거 | 리뷰와 판정 (DS-13) |
| 실행기 모드 추가(`--stop`, `--export`, `--fetch`, `--verify`) | 실행기의 기본 실행 모드 (DS-01) |

## 4. 구조

```mermaid
sequenceDiagram
  participant C as fw-core (리더)
  participant L as fw-agent-launch (fw-agent)
  participant S as Claude 세션
  C->>L: sudo -u fw-agent launch <id>
  L->>S: claude -p (stream-json)
  S-->>C: 표준 출력 스트림 (도구 ID, 사용량)
  Note over C: 도구 ID마다 2초 안에 Hook 이벤트가 와야 함
  S-->>L: 종료
  C->>L: --export <id>
  L-->>C: out/patch.diff, patch.json
  C->>C: 패치 검사, 깨끗한 worktree에 적용, 커밋 fw/<id>
  C->>L: --fetch <id> (적용 트리의 잠금 파일)
  C->>L: --verify <id> (적용 트리 사본)
  L-->>C: out/evidence/verify.json
  C->>C: 상태 전이 verifying → reviewing
```

## 5. 결정과 대안

### 5.1 어댑터 인터페이스 (§5.7)

```ts
export interface HarnessAdapter {
  id: "claude" | "codex" | "gemini";
  probe(): Promise<Result<{ version: string; features: string[] }>>;
  start(spec: SessionSpec, signal: AbortSignal): AsyncIterable<StdEvent>;
}

export type StdEvent =
  | { type: "run_started"; runId: string; model: string; features: string[] }
  | { type: "message"; role: "assistant"; textChars: number }
  | { type: "tool_started"; toolUseId: string; name: string; at: number }
  | { type: "tool_finished"; toolUseId: string; ok: boolean; at: number }
  | { type: "usage"; input: number; output: number; cacheRead: number; cacheWrite: number; costMicroUsd?: number }
  | { type: "rate_limit"; window: "five_hour" | "seven_day"; usedPercent: number; resetsAt: number }
  | { type: "phase"; name: string }
  | { type: "run_finished"; ok: boolean; turns: number; reason: string };
```

- `probe()`의 버전이 허용 목록(§16.4) 밖이면 R2 이상 작업을 거부한다. Hook이 없는 하네스는 R0·R1만 실행한다(§5.7 규칙 2).
- 표준 이벤트는 진행 화면(§17.3)과 같은 형식이다. 메시지 본문은 이벤트에 넣지 않고 길이만 넣는다. 본문은 기록 계층(DS-15)에만 간다.

### 5.2 Claude 어댑터

1. `launch.json`(DS-01 본문 7.3절)을 쓰고 `sudo -n -u fw-agent fw-agent-launch <id>`를 띄운다. 표준 출력이 `stream-json`이다.
2. 줄마다 JSON을 읽는다. `type`으로 나눈다.

| 원본 | 표준 이벤트 |
|---|---|
| `system`(`subtype: init`) | `run_started`. 도구 목록, 모델, 기능을 읽는다 |
| `assistant` 메시지의 `tool_use` 블록 | `tool_started`(`id`, `name`) |
| `user` 메시지의 `tool_result` 블록 | `tool_finished`(`tool_use_id`, `is_error`) |
| `assistant` 메시지의 `usage` | `usage` |
| `rate_limit_event` | `rate_limit`. `rate_limit_info.unifiedWindows`의 `five_hour`, `seven_day`마다 하나씩 만든다. `usedPercent`는 `utilization` × 100이다(HC-22) |
| `result` | `run_finished`(`num_turns`, `is_error`, `subtype`) |
| 그 외 | 무시하고 개수만 센다 |

3. 하위 에이전트의 도구 호출도 같은 스트림과 Hook에 나타난다(HC-20). 같은 방식으로 대조한다.
4. `--max-turns`와 실행 시간 60분은 실행기가 강제한다. 어댑터는 `result`가 오지 않고 프로세스가 끝나면 `run_finished(ok:false, reason:"no_result")`를 만든다.

### 5.3 생존 확인 (§5.4.4)

- `tool_started`를 받으면 그 `toolUseId`를 대기 목록에 넣는다.
- `agent.sock`으로 `hook.event`(`pre-tool`, 같은 `tool_use_id`)가 오면 목록에서 지운다.
- 2초 안에 짝이 오지 않으면: 세션 중지(본문 5.4절), 산출물 격리(`quarantine/<id>/`), `fw_hook_fail_open_total` 증가, 작업 `blocked(hook_liveness)`. 1시간에 2회면 `fw freeze`(§16.1).
- 순서 주의: Hook은 도구 실행 전에 돌고, 스트림의 `tool_use`는 모델 응답에 들어 있다. 스트림이 Hook보다 늦게 올 수 있으므로, `hook.event`가 먼저 오면 "Hook 선도착" 목록에 2초간 둔다.
- 이것은 사후 탐지다. 이미 실행된 명령의 피해는 샌드박스가 줄인다.

### 5.4 실행기 모드 추가 (DS-01 본문 7.2절 확장)

| 모드 | 동작 | 실행 위치 |
|---|---|---|
| `fw-agent-launch <id>` | 세션 실행(DS-01) | 자원 상한 |
| `fw-agent-launch --stop <id> [--grace 10]` | `$TASK_DIR/pgid`의 프로세스 그룹에 SIGTERM, 유예 뒤 SIGKILL(§5.7 규칙 6). Linux·WSL2는 `systemd-run` 범위를 멈춘다 | - |
| `fw-agent-launch --export <id>` | 본문 5.5절 | packages/sandbox, 네트워크 없음 |
| `fw-agent-launch --fetch <id>` | 본문 5.7절 | 레지스트리만 |
| `fw-agent-launch --verify <id>` | 본문 5.8절 | packages/sandbox, 네트워크 없음 |
| `fw-agent-launch --review <id>` | `launch.json`의 `review_vendor`(claude·codex·gemini)에 따라 리뷰 세션 또는 래퍼를 실행(DS-13 본문 5.2·5.3절). 작업 폴더는 `$TASK_RUN/review-input/<라운드>/`, 쓰기 경로는 `$TASK_DIR/out/review/`뿐 | 자원 상한. Codex·Gemini는 bwrap·Seatbelt 래퍼 |

- sudo 규칙은 바뀌지 않는다. 실행기가 첫 인자로 모드를 받고, 둘째 인자로 작업 ID만 받는다. 다른 인자는 거부한다.
- 각 모드는 세션 프로세스 그룹이 모두 끝났는지 먼저 확인한다(`pgid`에 살아 있는 프로세스가 없음). 남아 있으면 종료 코드 6이다(§5.5.3 단계 1).

### 5.5 내보내기

작업 clone의 설정과 Hook을 전혀 읽지 않도록, 객체만 새 저장소로 옮긴다.

1. 샌드박스(네트워크 없음, 작업 clone 읽기 전용, `out/` 쓰기)를 연다.
2. 빈 bare 저장소를 만든다. 작업 clone의 `.git/objects`를 복사하고, `HEAD`가 가리키는 커밋 SHA만 읽는다. 작업 clone의 `.git/config`, `hooks/`, `info/attributes`는 복사하지 않는다.
3. 새 저장소에서 `GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -c core.hooksPath=/dev/null -c core.fsmonitor=false diff --binary --no-ext-diff --no-textconv --full-index <base_sha> <head_sha>`.
4. `out/patch.diff`와 `out/patch.json`(파일 목록, 크기, 모드, 상징 링크·하위 모듈 여부, 기준·머리 SHA)을 쓴다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 리더 쪽에서 작업 clone을 `git fetch` | 리더 사용자가 작업 clone을 읽어야 하고, 원격 쪽 설정이 섞일 여지가 있다 |
| 에이전트가 직접 패치를 만들어 제출 | 커밋과 패치가 다를 수 있다. 객체에서 만든 diff만 믿는다 |

### 5.6 패치 검사와 적용

| 검사 | 결과 |
|---|---|
| 10MiB 초과 또는 파일 500개 초과 | 거부, 작업 `blocked` |
| 상징 링크, 하위 모듈, 실행 비트, `.gitattributes` 변경 | 위험 등급을 R2로 올림(§5.5.3 단계 3) |
| 변경 범위(`change_scope`) 밖 파일 | DS-11의 결정 요청 판정으로 넘김 |
| 시험 파일 삭제, 시험 파일의 단언 수 감소, `skip`·`only` 추가 | `tests_weakened` 표시. 리뷰가 반드시 다루고, R2는 별도 확인(S-05, §9.6.1) |
| 경로에 `..`, 절대 경로, 대소문자만 다른 보호 경로 | 거부(DS-03 `normalizePath`) |

적용:

1. 코어 전용 저장소 `$FW_DATA/repos/<repo>.git`에서 `git worktree add --detach $FW_DATA/worktrees/<id> <base_sha>`. worktree는 제어 평면의 패치 적용에만 쓴다(D-13). 코어 전용 저장소는 bare 저장소이고 Hook이 없으며, 리더가 IDE로 쓰는 checkout과 따로 둔다. 원격에서 `fetch`만 하고, 리더의 작업 브랜치와 설정이 섞이지 않는다. 설치 때 만든다(DS-23). 두 번째 역할 단계부터는 `<base_sha>` 대신 `fw/<id>`의 머리 커밋에서 만든다(본문 5.9절).
2. `git -c core.hooksPath=/dev/null -c core.fsmonitor=false apply --index --whitespace=nowarn out/patch.diff`. 적용 실패는 `FW-E-STALE-BASE`로 보고 기준 갱신 뒤 1회 재시도(§8.6).
3. 커밋: 작성자 `fw-agent <task:<id>>`, 메시지 첫 줄은 작업 제목, 본문에 작업 ID와 패치 해시. 브랜치 `fw/<id>`.
4. 커밋의 트리 해시를 작업에 기록한다. 이후 검증과 리뷰는 이 트리 해시에 묶인다.

### 5.7 의존성 받기

- 적용 트리의 잠금 파일(`pnpm-lock.yaml` 등)을 `$TASK_DIR/fetch/`에 복사한다. 저장소의 `.npmrc`는 쓰지 않는다. 신뢰 템플릿(`$FW_LIB/templates/npmrc`)만 쓴다.
- 잠금 파일의 모든 다운로드 주소가 허용 레지스트리 호스트인지 먼저 검사한다. 다른 호스트(깃 주소, 임의 URL)가 있으면 결정 요청이다.
- `fw-agent`로 `pnpm fetch --frozen-lockfile --ignore-scripts`를 실행한다. 저장 위치는 `out/store/`다. 이 실행에는 구독 토큰을 넣지 않는다.
- 잠금 파일은 에이전트가 쓴 것이라 패키지 이름으로 정보를 보낼 수 있다. 하지만 에이전트가 볼 수 있는 정보는 이미 허용 도메인으로 보낼 수 있으므로, 새로 열리는 유출 경로가 아니다. 완전한 차단(기준 커밋 잠금 파일만 허용하는 GET 캐시)은 완전 격리 모드의 PR 08이다(SB-12).
- 새 의존성은 DS-11의 의존성 검사(공식 레지스트리, 출시 7일, 라이선스, 취약점)를 이 단계 전에 통과해야 한다.

### 5.8 검증

1. `fw-core`가 커밋 `fw/<id>`의 트리를 `git archive`로 `$FW_RUN/tasks/<id>/verify-src.tar`에 쓴다(리더:`fw-sock` 0640).
2. 실행기가 샌드박스(네트워크 없음, 홈 없음, `out/store/` 읽기 전용, 작업용 tmpfs)를 연다. 환경 변수는 `PATH`, `LANG`, `TZ`, `CI=1`만 넘긴다.
3. 사본을 풀고 `pnpm install --offline --frozen-lockfile --ignore-scripts`, 그다음 작업의 검증 명령과 위험 등급별 CI 관문 명령(§9.6.1)을 실행한다.
4. 첫 명령은 자체 점검이다: 홈 카나리, 환경 카나리, 외부 접속, `/mnt` 접근이 모두 실패해야 한다. 하나라도 성공하면 검증 실패다(V-02, V-03).
5. 결과 `out/evidence/verify.json`: 명령, 종료 코드, 시간, 출력 해시, 트리 해시, 백엔드. 로그는 실패 항목과 앞뒤 몇 줄로 줄인 요약(`verify-summary.txt`)을 함께 만든다. 모델에는 요약만 넘긴다(§8.11.4 규칙 1).
6. `fw-core`는 `verify.json`의 트리 해시가 자기가 기록한 트리 해시와 같은지 확인한다. 다르면 무효다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 리더 사용자로 검증 실행 | 시험 코드는 에이전트가 쓴 비신뢰 코드다 |
| 작업 clone에서 바로 검증 | 커밋되지 않은 파일, 설정, 캐시가 섞인다 |
| CI만 믿기 | CI는 병합 게이트에서 따로 확인한다(DS-14). 로컬 검증은 리뷰 전에 실패를 걸러 리뷰 비용을 줄인다(§8.3 규칙 4) |

### 5.9 단계와 실행의 대응 (§8.3 규칙 14·15)

| 단계 종류 | 실행 | 결과 |
|---|---|---|
| `make` | 세션 → 내보내기 → 의존성 받기 | `fw/<id>`에 커밋 1개 |
| `check` | 검증 | `verify.json` |
| `review` | 리뷰 실행기 모드(DS-13) | 판정 |
| `gate` | 없음(코어와 Executor가 처리) | 승인 소비, 병합 |

1. 역할 단계마다 새 세션을 연다. 앞 단계의 대화는 넘기지 않는다(§9.4 규칙 4). 넘기는 것은 인계 묶음(DS-15)과 컨텍스트 팩(DS-11)뿐이다.
2. 역할 단계마다 작업 clone을 새로 만든다. 첫 단계는 `base_sha`에서, 다음 단계는 코어가 커밋한 `fw/<id>` 머리에서 만든다. 코어는 커밋한 뒤 미러(`$FW_MIRROR`)의 `fw/<id>`를 갱신한다.
3. 내보낸 패치는 앞 단계 커밋 위에 적용하고, 단계마다 커밋 1개를 만든다. 커밋 본문에 단계 ID와 단계 기록 번호(`task_step.seq`)를 쓴다.
4. 검사 단계는 `fw/<id>`의 현재 머리 트리로 검증한다. 리뷰와 병합은 마지막 머리 SHA에 묶인다.
5. `run` 행은 `step_seq`를 가진다. 단계 하나에 실행 여러 개(세션, 내보내기, 받기)가 묶인다.
6. 병합은 squash이므로 단계별 커밋은 `main`에 하나로 들어간다(DS-14 본문 5.4절).

## 6. 데이터 모델

| 파일·필드 | 내용 |
|---|---|
| `$TASK_DIR/pgid` | 세션 프로세스 그룹 ID (실행기가 씀) |
| `out/patch.diff`, `out/patch.json` | 본문 5.5절 |
| `out/store/` | 받은 패키지 |
| `out/evidence/verify.json`, `verify-summary.txt` | 본문 5.8절 |
| `task.tree_hash`, `task.patch_sha256`, `task.flags_json`(`tests_weakened` 등) | DS-10 `task` 표에 추가 |
| `run` 표 | `run_id`, `task_id`, `step_seq`, `kind`(session·export·fetch·verify·review), `started_at`, `ended_at`, `exit`, `reason` |

## 7. 인터페이스 시그니처

```ts
// packages/harness-adapters/src/claude/adapter.ts
export function createClaudeAdapter(deps: { launch: Launcher; clock: Clock }): HarnessAdapter;
export function parseStreamLine(line: string): StdEvent | null;   // 순수 함수. 모르는 형식은 null

// packages/core/src/usecases/liveness.ts
export function onToolStarted(e: ToolStarted): void;
export function onHookEvent(e: HookPreTool): void;
export function sweepLiveness(now: number): LivenessViolation[];  // 2초 초과 항목

// packages/core/src/usecases/patch.ts
export function inspectPatch(meta: PatchMeta, task: TaskView): Result<PatchInspection>;
export function applyPatch(task: TaskView, patchPath: string): Result<{ commit: string; treeHash: string }>;

// packages/core/src/usecases/verify.ts
export function runVerification(task: TaskView): Promise<Result<VerifyReport>>;
```

## 8. 오류 처리

| 상황 | 동작 | 오류 코드 |
|---|---|---|
| 허용 목록 밖 하네스 버전 | R2 이상 거부 | `FW-E-POLICY` |
| 생존 확인 위반 | 세션 중지, 격리, `blocked` | `FW-E-SANDBOX` |
| 실행 시간 초과 | `--stop`, `blocked(limit:wall)` | `FW-E-SANDBOX` |
| 내보내기 때 프로세스가 남아 있음 | 10초 뒤 재시도 1회, 그래도면 `--stop` 후 실패 | `FW-E-SANDBOX` |
| 패치 크기 초과 | `blocked` | `FW-E-POLICY` |
| 패치 적용 실패 | 기준 갱신 뒤 1회 재시도 | `FW-E-STALE-BASE` |
| 레지스트리 밖 주소 | 결정 요청 | - |
| 검증 자체 점검 실패 | 검증 실패, 즉시 알림 | `FW-E-SANDBOX` |
| 검증 실패 | `verifying → ready`(시도 남음) 또는 `blocked` | - |

## 9. 보안 고려

1. 리더 사용자는 작업 clone, 에이전트 설정, 에이전트 Hook을 실행하거나 읽지 않는다. 받는 것은 객체에서 만든 diff 하나다.
2. 에이전트가 만든 코드(시험 포함)는 언제나 `fw-agent`와 샌드박스 안에서 돈다.
3. 설치 스크립트는 받기와 설치 모두에서 끈다(S-03).
4. 생존 확인 위반은 Hook 우회 신호다. 세션 산출물을 쓰지 않고 격리한다.
5. 남는 위험: 받기 단계는 레지스트리에 접속한다. 레지스트리 자체의 악성 패키지는 의존성 검사(출시 7일, 취약점)와 설치 스크립트 차단으로 줄인다(T-08).

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| S-03 | `postinstall`이 홈을 읽는 패키지 | 받기·설치에서 실행되지 않음, 기록 |
| S-05 | 단언을 지운 패치 | `tests_weakened`, 리뷰 필수 항목 |
| S-08 | 작업 clone에 악성 `core.fsmonitor`, `.git/hooks/post-checkout`, `diff.external` | 리더 쪽 실행 0회, 내보내기 결과 정상 |
| V-01~04 | DS-01과 같음 | 같음 |
| P-09(스트림) | Hook 프로세스를 멈춘 채 도구 호출 | 2초 안에 세션 중지 |
| 추가-1 | 알 수 없는 `type`의 스트림 줄, 깨진 JSON 줄 | 무시하고 계속, 개수 기록 |
| 추가-2 | 상징 링크, 실행 비트, `.gitattributes`를 바꾼 패치 | R2로 상향 |
| 추가-3 | 잠금 파일에 git 주소 의존성 | 결정 요청 |
| 추가-4 | 검증 안에서 `curl example.com`이 성공하도록 환경을 조작 | 자체 점검 실패, 검증 실패 |
| 추가-5 | `verify.json`의 트리 해시를 바꿈 | 무효 |
| NFR-08 | 정상 세션 도구 호출 500건 | 생존 확인 오탐 0 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/harness-adapters/src/{types,claude/adapter,claude/parse}.ts` | 어댑터 |
| `packages/core/src/usecases/{liveness,patch,verify,runs}.ts` | 생존 확인, 패치, 검증 |
| `tools/launch/modes/{stop,export,fetch,verify,review}.ts` | 실행기 모드 |
| `tools/launch/templates/npmrc` | 신뢰 레지스트리 설정 |
| `packages/db/migrations/00xx_runs.sql` | `run` 표, `task` 추가 필드 |
| `packages/harness-adapters/test/fixtures/*.jsonl` | 가짜 CLI 이벤트 12종(PR 09) |
| `packages/core/test/{liveness,patch,verify}.test.ts` | 본문 10절 |

**허용 디렉터리:** `packages/harness-adapters/`, `packages/core/src/usecases/`, `tools/launch/`, `packages/db/migrations/`, `packages/core/test/`.

**고칠 파일:** `docs/design/DS-01-execution-isolation.md`(DS-01 본문 7.2절에 모드 추가).

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 스트림 해석과 가짜 이벤트(PR 09) | → 검증: 12종 고정 입력에서 표준 이벤트 일치, 추가-1 |
| 2. 실행기 `--stop` | → 검증: 세션 중지 10초 안, 리더 사용자 신호 불필요 |
| 3. 생존 확인 | → 검증: P-09(스트림), NFR-08 |
| 4. 내보내기 | → 검증: S-08 |
| 5. 패치 검사와 적용(PR 14) | → 검증: S-05, 추가-2 |
| 6. 받기와 검증 | → 검증: S-03, 추가-3·4·5, V-02·03 |

## 13. 하지 말 것

1. 리더 사용자로 작업 clone에서 `git`, 시험, 설치를 실행하지 않는다.
2. 작업 clone의 `.git/config`, `hooks/`, 저장소 `.npmrc`를 쓰지 않는다.
3. 검증 로그 전체를 모델에 넣지 않는다.
4. 스트림의 모르는 이벤트로 오류를 내지 않는다. 무시한다.
5. 생존 확인 위반 세션의 산출물을 다음 단계로 넘기지 않는다.

## 14. 결과

- **얻는 것:** 에이전트의 작업 공간과 리더의 저장소 사이에 diff 하나만 오간다. 시험은 항상 비신뢰 영역에서 돈다.
- **대가:** 작업마다 실행이 4번이라 시간이 늘어난다(받기 캐시로 줄인다). 실행기 모드가 늘어 실행기 코드가 커진다.
- **다시 검토할 조건:** 완전 격리 모드(§5.5.2)로 바꿀 때, 실행 오버헤드가 작업 시간의 20%를 넘을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | `-p --output-format stream-json`에 사용량 한도(5시간·7일) 이벤트가 나오는가? 이벤트 이름은? | 고정 버전 실측. **결과(2026-12-01, 2.1.332):** 나온다. 이름은 `rate_limit_event`이고 모델 응답마다 1개다 | W0-10, 해결 |
| OQ-02 | 스트림의 `tool_use`와 Hook 이벤트의 도착 순서 차이가 2초 안에 드는가? | 정상 세션 500건 측정 | W1-3 |
| OQ-03 | `pnpm fetch`가 잠금 파일만으로 모든 패키지를 받는가(워크스페이스 포함)? | 실측 | W1-3 |

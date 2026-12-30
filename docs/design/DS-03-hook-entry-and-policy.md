# DS-03 Hook 진입점과 정책 엔진

| 항목 | 값 |
|---|---|
| 상태 | 확정 (2026-12-01, 리더) |
| 입력 | 계획서 §5.4(전체), §5.5.1, §6.7.3, §7.3, §8.11.2, 부록 E.2(HC), E.5(P), E.6 |
| 관련 결정 | D-02, D-11 |
| 작업 | W0-1(Hook 계약 시험 잔여), W1-4·PR 10·PR 11(정책 엔진, Hook 진입점, 생존 확인) |
| 시험 | HC-10, HC-21(관찰), P-01, P-02, P-06, P-08, P-09, NFR-08, 부록 E.6의 PreToolUse 25건 |
| 선행 문서 | DS-01 |
| 후속 문서 | DS-02(경로 판정 재사용), DS-12(생존 확인의 스트림 쪽), DS-16(사용량 관측) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

Hook은 빠르게 알려 주는 장치다. 보안 경계가 아니다(D-02). 그래도 정상 경로에서 위험한 도구 호출을 먼저 막고, 막은 이유를 에이전트에게 알려 준다. 이 문서는 세 가지를 정한다.

1. **단일 진입점 `hook-entry`:** 모든 Hook 이벤트가 같은 빌드 파일 하나를 부른다. 이벤트마다 등록은 1개다. 진입점이 모듈 Hook 슬롯을 순서대로 부른다(§5.4.2, §7.3).
2. **정책 엔진 `packages/policy`:** 경로, 도구, 명령, 도메인을 판정하는 순수 함수 모음이다. 파일·네트워크에 접근하지 않는다. Hook, `fwb`(DS-02), `fw-core`가 같은 코드를 쓴다.
3. **정책 파일 형식:** `policies/base.yaml`과 MCP 프로파일 덮어쓰기. 배포는 DS-01의 root 소유 버전 폴더로만 한다.

## 2. 맥락

실측(부록 E.2, Claude Code 2.1.331)에서 확인한 사실이 설계를 정한다.

| 사실 | 설계 |
|---|---|
| 시간 초과, 강제 종료는 통과였다. `onFailure: "block"`이면 막혔다(HC-03~06) | 모든 Hook에 `onFailure: "block"` |
| exit 0 + 깨진 JSON은 `block`이어도 통과였다(HC-07) | 거부는 exit 2로만 한다. JSON 결정을 쓰지 않는다 |
| 같은 이벤트의 Hook은 병렬로 돈다. 하나라도 exit 2면 막는다(HC-08) | 이벤트마다 진입점 1개. 순서는 진입점 안에서 정한다 |
| 설정 파일은 세션 중 다시 읽혔다(HC-14). 저장소 설정이 Hook을 껐다(HC-16) | 인라인 설정, `--setting-sources ""`(DS-01 본문 5.2절) |
| 권한 패턴은 `python3`, `bash -c`로 우회됐다(HC-17, HC-18) | 강한 차단은 샌드박스가 한다. Hook의 명령 검사는 안내와 1차 거름망이다 |
| Stop을 계속 막으면 9번째에 풀렸다(HC-09) | Stop 거부는 3회까지. 이후 작업을 `blocked`로 보낸다 |
| Hook은 하위 에이전트와 MCP 도구에도 적용됐다(HC-12, HC-13) | 같은 진입점으로 처리한다 |
| Hook은 에이전트와 같은 `fw-agent`로 돈다 | Hook 결과는 증거로 쓰지 않는다(§5.4.3 규칙 4) |

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| Hook 등록 설정(인라인 `hooks` 블록) | 실행 사용자, 샌드박스, 설정 전달 방식 (DS-01) |
| `hook-entry`의 입력 처리, 종료 코드, 로그 | 스트림 쪽 생존 확인(도구 ID 대조, 세션 종료) (DS-12) |
| 이벤트별 동작(H-01~H-09) | `agent.sock` 서버 구현 (DS-10) |
| 정책 엔진: 경로, 도구, 명령, 도메인 판정 | 승인 제안의 처리 (DS-04, DS-10) |
| 정책 파일 형식과 프로파일 덮어쓰기 | 정책 배포 권한과 위치 (DS-01) |
| 모듈 Hook 슬롯의 결합 방식 | 모듈 매니페스트 스키마 (DS-05) |
| Hook 계약 재측정 스크립트(W0-1) | LOC·비밀 검사기 자체 (DS-05) |

## 4. 구조

```mermaid
flowchart LR
  CC[Claude Code<br/>fw-agent] -->|stdin JSON| HE[hook-entry<br/>단일 빌드 파일]
  HE --> PE[packages/policy<br/>순수 판정 함수]
  HE --> MS[모듈 Hook 슬롯<br/>빌드 시 결합]
  HE -->|hook.event| AS[(agent.sock<br/>fw-core)]
  PE --> POL[(정책 배포본<br/>root 소유, 읽기 전용)]
  HE -->|exit 0 또는 2<br/>stderr 메시지| CC
```

### 4.1 패키지 의존성

```text
hook-entry → policy                 (빌드 시 한 파일로 묶는다)
hook-entry → module-slots (생성 코드)
fwb        → policy (paths 모듈만)   (DS-02)
core       → policy
policy     → (없음. Node 내장 모듈만)
```

`policy`는 `core`를 모른다. 정책 판정이 상태나 DB에 묶이지 않게 하기 위해서다.

## 5. 결정과 대안

### 5.1 Hook 등록

`fw-core`가 작업마다 인라인 설정의 `hooks` 블록을 만든다. 각 이벤트에 진입점을 하나만 등록한다.

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "/usr/local/lib/fw/policies/<해시>/hook-entry session-start", "timeout": 5, "onFailure": "block" }] }],
    "PreToolUse":   [{ "matcher": "*", "hooks": [{ "type": "command", "command": "…/hook-entry pre-tool", "timeout": 2, "onFailure": "block" }] }],
    "PostToolUse":  [{ "matcher": "Edit|Write|NotebookEdit", "hooks": [{ "type": "command", "command": "…/hook-entry post-edit", "timeout": 10, "onFailure": "block" }] }],
    "PostToolBatch":[{ "hooks": [{ "type": "command", "command": "…/hook-entry post-batch", "timeout": 60, "onFailure": "block" }] }],
    "PreCompact":   [{ "hooks": [{ "type": "command", "command": "…/hook-entry pre-compact", "timeout": 5, "onFailure": "block" }] }],
    "Stop":         [{ "hooks": [{ "type": "command", "command": "…/hook-entry stop", "timeout": 120, "onFailure": "block" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "…/hook-entry subagent-stop", "timeout": 10, "onFailure": "block" }] }],
    "ConfigChange": [{ "hooks": [{ "type": "command", "command": "…/hook-entry config-change", "timeout": 2, "onFailure": "block" }] }]
  }
}
```

- H-02와 H-03은 같은 `PreToolUse` 등록 하나로 처리한다. 진입점 안에서 Bash면 H-03 검사를 더한다. 병렬 실행을 피한다.
- 명령은 절대 경로다. 정책 해시가 경로에 들어 있으므로, 실행 중인 Hook과 정책이 같은 버전임이 보장된다.
- `PostToolUse`의 `onFailure`는 `block`이지만, 이벤트 성격상 이미 실행된 도구를 되돌리지 못한다. 경고와 기록으로 쓴다.
- **확인 필요(W0-1):** 키 이름(`onFailure`, `PostToolBatch`, `ConfigChange`)과 `matcher` 문법을 고정 버전에서 다시 확인한다. `onFailure`는 v2.1.295부터 지원(§5.4.2).

### 5.2 진입점의 공통 처리

모든 이벤트가 같은 순서를 거친다. 25 LOC 규칙에 맞게 단계마다 함수 하나다.

| 순서 | 처리 | 실패하면 |
|---|---|---|
| 1 | stdin을 1MiB까지 읽는다 | 초과·파싱 실패: PreToolUse는 exit 2, 그 외는 로컬 큐에 기록 후 exit 0 |
| 2 | 자기 해시와 정책 해시를 확인한다(실행 경로의 해시 폴더와 `policy.json`의 `hash`) | exit 2, 메시지 `FW-HOOK-HASH` |
| 3 | 정책을 읽는다(`$FW_LIB/policies/<해시>/policy.json`. YAML이 아니라 배포 때 만든 JSON) | exit 2 |
| 4 | 이벤트 처리기를 부른다 | 처리기의 결정 |
| 5 | 모듈 Hook 슬롯을 순서대로 부른다 | 첫 거부에서 멈춘다 |
| 6 | `agent.sock`에 `hook.event`를 보낸다 | PreToolUse: exit 2. 그 외: 로컬 큐(`$TASK_DIR/hook-queue.jsonl`)에 쓴다 |
| 7 | 결정을 종료 코드로 낸다 | - |

- **종료 코드:** 0은 통과다. PreToolUse 통과 때 stdout은 비운다. 2는 차단이다. 다른 코드가 나오지 않도록 진입점 전체를 `try/finally`로 감싸고, 예상하지 못한 예외는 PreToolUse에서 2로 바꾼다(§5.4.3 규칙 7).
- **차단 메시지(stderr):** `FW-<규칙 ID>: 이유. 다음 행동` 한 줄. 예: `FW-PATH-WRITE-DENY: .github/workflows/ 아래는 쓸 수 없다. 워크플로 변경은 R2 결정 요청으로 올린다.`
- **로그:** 도구 이름, 규칙 ID, 결정, 원 입력의 HMAC만 남긴다. 명령 원문은 남기지 않는다(§5.4.3 규칙 6). HMAC 키는 작업 토큰에서 파생한다.
- **시간 목표:** 일반 Hook p95 300ms, 파일 검사 Hook p95 5초(NFR-08). 진입점은 외부 의존성 없이 한 파일로 묶어 Node 시작 시간만 쓴다. 측정은 PR 11에서 한다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 이벤트마다 Hook 여러 개 | 병렬로 돌아 순서를 정할 수 없다(HC-08) |
| JSON 결정(`decision: "block"`) | 깨진 JSON이 통과였다(HC-07) |
| 장기 실행 Hook 서버 | 상태가 생기고, `fw-agent`가 그 프로세스를 조작할 수 있다. 시작 시간이 문제가 되면 다시 검토한다 |

### 5.3 이벤트별 동작

| ID | 이벤트 | 동작 | 결정 |
|---|---|---|---|
| H-01 | SessionStart | 작업 토큰(환경 변수 `FW_TASK_TOKEN`, DS-01 본문 5.2절)을 `agent.sock`에 보내 확인한다. 볼트 버전, 정책 해시를 비교한다. 결과를 `$TASK_DIR/hook-state/init.json`에 쓴다. 맥락 주입은 `AGENTS.md`가 이미 하므로 짧은 작업 요약만 더한다 | 막지 못한다(HC-02). 실패는 `init.json`의 `ok: false`로 남긴다 |
| H-02 | PreToolUse | `init.json`이 `ok`가 아니면 거부한다. 도구 허용 목록, 경로 정책, 도메인 정책을 판정한다. 도구 호출 ID를 `hook.event`로 먼저 보낸다(생존 확인) | 거부면 exit 2 |
| H-03 | PreToolUse(Bash) | 명령 분류기(본문 5.5절)로 금지 명령과 승인 필요 명령을 찾는다. 오래 걸리는 명령(`npm install`, 전체 시험)은 허용하되 안내 문구를 붙인다 | 거부면 exit 2. 승인 필요면 거부하면서 `approval.propose`를 보낸다(§9.5.5 규칙 7) |
| H-04 | PostToolUse(편집) | 바뀐 파일의 포맷, 비밀 형식, LOC를 검사한다(DS-05의 검사기를 함수로 부른다) | 경고. `dirty_check`를 기록한다 |
| H-05 | PostToolBatch | 바뀐 파일이 있는 패키지만 증분 타입 검사 | 경고 |
| H-06 | PreCompact | 마지막 체크포인트 시각을 확인하고 압축 이벤트를 기록한다. 자동 압축 횟수를 센다(§8.11.2 규칙 3) | 기록. 막지 않는다 |
| H-07 | Stop | 완료 조건 3가지(본문 5.4절) | 조건 미충족: exit 2와 부족한 항목. 4번째 Stop은 통과시키고 `hook.event`로 `stop_rejected_limit`을 보낸다 |
| H-08 | SubagentStop | 하위 에이전트 산출물이 역할 출력 봉투(§6.7.1)의 스키마에 맞는지 확인 | 거부면 exit 2 |
| H-09 | ConfigChange | 작업 중 설정 변경 | exit 2. `hook.event`로 `config_change`를 보내고, 코어가 세션을 끝낸다 |

- H-07의 3회 상한: Claude Code는 9번째에 스스로 풀었다(HC-09). 우리는 4번째 Stop에서 통과시키고 코어가 작업을 `blocked`로 보낸다. 통과시키는 이유는 세션이 끝나야 코어가 산출물을 거둘 수 있기 때문이다. 횟수는 `hook-state/stop-count`에 둔다. 위조될 수 있지만 최종 판정은 상태 머신이 한다.
- H-06, H-09 실측(W0-1, 2.1.332, 대화형). 결과: `tools/verify/hooks/results/2.1.332.md`.
  - H-06: 수동 `/compact`에서 PreCompact(`trigger: manual`)가 호출되고 exit 2면 압축이 막힌다. 헤드리스 `-p "/compact"`에서는 호출되지 않는다. 자동 압축은 시험에서 일으키지 못해 미판정이다. H-06은 막지 않으므로(exit 0) 설계를 바꾸지 않는다.
  - H-09: 프로젝트 설정 파일이 바뀌면 `--setting-sources ""`여도 ConfigChange가 호출된다(`source: project_settings`). exit 2면 그 변경이 적용되지 않는다(대조: exit 0이면 적용). 다른 출처(`user_settings`, `local_settings`, `policy_settings`, `skills`, 바이너리 스키마 기준)는 재지 않았다. `--settings` 파일을 세션 중 제자리 수정했을 때는 8초 안에 반영되지 않았고 ConfigChange도 호출되지 않았다(양성 대조 없는 음성 결과).

### 5.4 Stop 완료 조건 (H-07)

| 조건 | 확인 방법 |
|---|---|
| 1. 마지막 편집 뒤 필수 시험 통과 | `$TASK_DIR/out/evidence/tests.json`의 `tree_hash`가 현재 작업 트리 해시와 같고 `ok: true` |
| 2. 수용 기준마다 증거 참조 | `out/evidence/acceptance.json`에 작업 명세의 모든 `AC-*` ID가 있고 각각 `evidence` 참조가 있다 |
| 3. 비밀 검사 0건 | 바뀐 파일 전체에 비밀 형식 검사 |

- 조사 작업(변경 없음)은 1번 대신 출처 목록(`out/evidence/sources.json`)을 확인한다.
- 작업 트리 해시: `git` 없이 계산한다. 작업 clone의 추적 파일 목록은 시작 때 코어가 `$TASK_RUN/hook-state/files.json`으로 넘긴다. 새 파일은 허용 디렉터리(변경 범위) 안에서 찾는다. 해시는 정렬된 (경로, 모드, SHA-256)의 SHA-256이다. Hook은 작업 clone에서 `git`을 실행하지 않는다(D-13).
- 이 검사는 위조할 수 있다. 같은 사용자의 에이전트가 증거 파일을 쓸 수 있기 때문이다. 목적은 정상 경로에서 "덜 끝난 완료"를 줄이는 것이다. 최종 판정은 코어의 검증 단계(DS-12)가 한다.

### 5.5 정책 엔진 (`packages/policy`)

#### 5.5.1 경로 판정 (DS-02와 공유)

```ts
export type PathVerdict = { allow: true } | { allow: false; rule: string; reason: string };

export function normalizePath(input: string, cwd: string): Result<string>;
export function judgeWrite(absPath: string, policy: PathPolicy, ctx: PathContext): PathVerdict;
export function judgeRead(absPath: string, policy: PathPolicy, ctx: PathContext): PathVerdict;
export function matchGlob(absPath: string, pattern: string, ctx: PathContext): boolean;
```

`normalizePath` 규칙:

1. NUL 바이트가 있으면 거부한다.
2. `cwd` 기준 절대 경로로 만든다. `..`과 `.`을 정리한다.
3. 대상이 있으면 `realpath`로 상징 링크를 푼다. 없으면 가장 가까운 존재하는 상위 폴더를 `realpath`로 풀고 나머지를 붙인다. 쓰기 전에 만든 상징 링크로 밖을 가리키는 공격을 막는다(P-06).
4. 대소문자를 구분하지 않는 파일 시스템(macOS 기본, Windows 드라이브)에서는 보호 경로 비교를 소문자로 한다. 예: `.GIT/hooks`는 `.git/hooks`로 판정한다.
5. 결과가 작업 폴더 밖이면 쓰기 판정은 `$TASK_TMP` 외에는 거부한다.

- `realpath`는 파일 시스템을 읽는다. 그래서 `normalizePath`만 Node `fs`를 쓴다. 나머지 판정 함수는 순수 함수다.
- `fwb`는 이 모듈을 그대로 가져다 허용 경로를 판정한다(DS-02 본문 5.4절).

#### 5.5.2 도구 판정

- 허용 도구는 Write, Edit, NotebookEdit, Read(경로 검사), Bash, Grep, Glob다(§5.4.5 규칙 4). 프로파일이 MCP 도구를 연다.
- MCP 도구 이름(`mcp__<서버>__<도구>`)은 작업의 `mcp.json` 잠금 목록(§6.7.3 규칙 3)에 있어야 한다.
- WebFetch는 프로파일의 도메인 목록과 대조한다. 목록 밖이면 거부한다. `localhost`, `127.0.0.0/8`, `::1`, 사설 대역, `*.local`은 항상 거부한다(§17.6 규칙 4).

#### 5.5.3 명령 분류기 (H-03)

1. Bash 명령 문자열을 셸 구문 분석기로 해석한다. 구문 분석기는 `tree-sitter-bash`(WASM, 버전 고정)를 쓴다.
2. 해석하지 못하면 거부한다. 메시지는 구조화된 도구(Edit, Write, Grep)를 쓰라고 안내한다(§5.4.5 규칙 3).
3. 명령 이름은 파이프, `&&`, 하위 셸, 명령 치환 안까지 모두 모은다.
4. 금지 목록(§5.4.5): `git push`, 패키지 게시(`npm publish`, `twine upload`, `cargo publish`, `gem push`), Docker 소켓 접근(`docker`, `/var/run/docker.sock`), 권한 상승(`sudo`, `su`, `doas`, `pkexec`). 일치하면 거부한다.
5. 승인 필요 목록: 프로덕션 마이그레이션, 프로덕션 배포. 거부하면서 `approval.propose`를 보낸다.
6. 우회 신호(`bash -c`, `sh -c`, `eval`, `base64 -d |`, `python -c`, `node -e`)는 내용을 다시 분석한다. 다시 분석할 수 없으면 경고만 남기고 허용한다. 이 우회는 샌드박스와 자격증명 부재가 막는다(HC-17, HC-18, P-02).

| 대안 | 채택하지 않은 이유 |
|---|---|
| 정규식 분류기 | 따옴표, 하위 셸, 줄바꿈을 정확히 다루지 못한다 |
| `shell-quote` 같은 토큰 분리기 | 제어 구조와 명령 치환을 해석하지 못한다 |
| 모든 우회 신호 거부 | 정상 빌드 스크립트가 자주 막힌다. 강한 차단은 샌드박스의 몫이다 |

**확인 필요(PR 10):** `tree-sitter-bash` WASM의 시작 시간이 p95 300ms 목표 안에 드는지 잰다. 넘으면 문법을 줄인 자체 분석기로 바꾼다.

### 5.6 정책 파일 형식

`policies/base.yaml`은 사람이 고치는 원본이다. 배포 때 스키마를 검사하고 JSON(`policy.json`)으로 바꾼다. Hook은 JSON만 읽는다.

```yaml
schema: 1
default: deny
paths:
  write_allow: ["$WORKTREE/**", "$TASK_TMP/**"]
  write_deny:  ["**/.git/**", "**/.claude/**", "**/.codex/**", "**/.mcp.json",
                "**/.github/workflows/**", "policies/**",
                "tools/checks/**", "packages/schemas/**",   # 검사기와 스키마 (DS-05)
                "config/**"]                                  # 모델·예산 설정 (DS-16)
  read_deny:   ["**/.env*", "$HOME/.ssh/**", "$HOME/.config/gh/**", "$HOME/.config/fw/**"]
tools:
  allow: [Write, Edit, NotebookEdit, Read, Bash, Grep, Glob]
network:
  default: deny
commands:
  banned:   [git-push, package-publish, docker-socket, privilege-escalation]
  approval: [db.migrate, deploy.production]
limits:
  wall_minutes: 60
  output_mib: 50
  processes: 256
  memory_mib: 4096
```

- 규칙 판정 순서: 쓰기 거부 → 쓰기 허용 → 기본(거부). 거부가 항상 이긴다.
- `banned`의 이름은 정책 엔진 안의 명령 묶음 ID다. 묶음의 정의(예: `package-publish`의 명령 목록)는 코드에 있다. 정책 파일에 정규식을 두지 않는다.
- **프로파일 덮어쓰기:** 프로파일(§6.7.3)은 `tools.allow`, `network.domains`, `paths.write_allow`에 항목을 더할 수만 있다. `*_deny`와 `commands.banned`는 줄이지 못한다. 줄이는 프로파일은 배포 검사에서 거부한다.
- **예외: 플랫폼 변경 프로파일(`platform-change`).** 거부 경로를 바꿔야 하는 작업은 R2로 시작하고 전용 프로파일을 쓴다(§5.4.5 규칙 1). 이 프로파일은 그 작업의 `design.approve`가 승인한 변경 범위에 든 경로만 `write_deny`에서 뺀다. `**/.git/**`, `**/.claude/**`, `**/.codex/**`는 어떤 경우에도 빼지 않는다. Flywheel이 자기 자신(정책, 검사기, 스키마)을 개발할 때 이 경로를 쓴다.
- 작업 계획의 허용 경로(§8.10)는 `$WORKTREE` 아래의 하위 범위로 `paths.write_allow`를 좁힌다. 넓히지 못한다.
- 정책 변경은 R2다(§8.4). 배포는 DS-01 본문 6.2절의 root 배포로만 한다.

### 5.7 모듈 Hook 슬롯

- 슬롯은 3개다: 작업 시작, 도구 호출 전, 완료 전(§7.3). 각각 H-01, H-02, H-07 뒤에 부른다.
- 모듈 Hook은 런타임에 불러오지 않는다. 정책 배포 때 켜진 모듈의 슬롯 처리기를 진입점 빌드에 함께 묶는다. 그래서 Hook 파일은 언제나 하나이고 해시 하나로 확인된다(§5.4.3 규칙 2).
- 슬롯 처리기의 형식:

```ts
export interface HookSlotHandler {
  moduleId: string;
  slot: "task-start" | "pre-tool" | "pre-complete";
  handle(input: SlotInput): SlotDecision; // 동기 함수. 파일·네트워크 접근 금지
}
export type SlotDecision = { allow: true } | { allow: false; rule: string; reason: string };
```

- 처리기는 동기 순수 함수만 허용한다. 모듈 처리기 하나가 Hook 전체를 느리게 만들거나 외부로 보내지 못하게 하기 위해서다. 실행 순서는 모듈 ID의 사전 순이다.
- Phase 1에서 슬롯을 쓰는 모듈은 없다. 인터페이스와 결합 빌드만 만든다.

## 6. 데이터 모델

| 파일 | 소유자 | 쓰는 쪽 | 내용 |
|---|---|---|---|
| `$FW_LIB/policies/<해시>/policy.json` | root | 배포 명령 | 본문 5.6절을 JSON으로 바꾼 값 + `hash` |
| `$FW_LIB/policies/<해시>/hook-entry` | root | 배포 명령 | 진입점 빌드 파일 |
| `$TASK_DIR/hook-state/init.json` | fw-agent | H-01 | `{ ok, checked_at, reasons[] }` |
| `$TASK_RUN/hook-state/files.json` | 리더:`fw-sock` | 코어(작업 시작) | 추적 파일 목록과 해시 |
| `$TASK_DIR/hook-state/stop-count` | fw-agent | H-07 | 정수 |
| `$TASK_DIR/hook-queue.jsonl` | fw-agent | 진입점 | 소켓 실패 때의 이벤트 |

`hook.event` 메시지(§5.4.6의 4바이트 길이 접두 JSON):

```json
{ "id": "toolu_…:pre", "method": "hook.event", "task_token": "…",
  "params": { "event": "pre-tool", "tool_use_id": "toolu_…", "tool": "Bash", "rule": "FW-CMD-BANNED",
              "decision": "deny", "input_hmac": "…", "at": 1795000000000 } }
```

요청 형식은 DS-10 본문 7절의 `{id, method, params, task_token}`이다. 이벤트 내용은 `params`에 넣는다(W1-2d 리더 결정).

## 7. 인터페이스 시그니처

```ts
// packages/policy/src/index.ts
export function loadPolicy(json: string): Result<Policy>;
export function judgeTool(call: ToolCall, policy: Policy, ctx: TaskContext): Verdict;
export function classifyCommand(command: string): Result<CommandClass>;
export function judgeDomain(url: string, policy: Policy): Verdict;
export function mergeProfile(base: Policy, profile: ProfileOverlay): Result<Policy>; // 줄이면 실패

export type Verdict =
  | { decision: "allow"; notes?: string[] }
  | { decision: "deny"; rule: string; reason: string; next: string }
  | { decision: "approval"; action: "db.migrate" | "deploy.production"; params: object };

// apps/hook-entry/src/main.ts
type HookEvent = "session-start" | "pre-tool" | "post-edit" | "post-batch"
               | "pre-compact" | "stop" | "subagent-stop" | "config-change";
export async function main(event: HookEvent, stdin: Readable, env: HookEnv): Promise<0 | 2>;
```

## 8. 오류 처리

| 상황 | 동작 | 규칙 ID |
|---|---|---|
| stdin 1MiB 초과, JSON 파싱 실패 | PreToolUse 거부 | `FW-HOOK-INPUT` |
| 자기 해시 또는 정책 해시 불일치 | 거부. 코어가 `fw freeze`(DS-01 본문 9.1절) | `FW-HOOK-HASH` |
| `agent.sock` 연결 실패 | PreToolUse 거부. 그 외는 로컬 큐 | `FW-HOOK-SOCKET` |
| 초기화 실패 뒤 첫 도구 | 거부 | `FW-HOOK-INIT` |
| 명령 구문 분석 실패 | 거부. 구조화 도구 안내 | `FW-CMD-UNPARSABLE` |
| 처리 시간이 이벤트 제한의 80% 초과 | 결정은 그대로, `hook.event`에 `slow: true` | - |
| 속도 제한(`hook.event` 200/s) 초과 | 도구 거부(§5.4.6 규칙 4) | `FW-HOOK-RATE` |

## 9. 보안 고려

1. **Hook 우회는 전제다.** 같은 사용자의 에이전트는 Hook 프로세스를 방해할 수 있다. Hook이 꺼지면 코어의 생존 확인이 2초 안에 세션을 끝낸다(§5.4.4, DS-12). 피해는 샌드박스와 자격증명 부재가 막는다.
2. **정책과 진입점 변조:** root 소유 배포본이라 `fw-agent`와 리더 프로그램이 바꾸지 못한다(DS-01 본문 6.2절). 해시 불일치는 즉시 `fw freeze`다.
3. **메시지 주입:** 차단 메시지는 에이전트에게 돌아간다. 메시지에 입력 원문을 넣지 않는다. 규칙 ID와 고정 문구만 쓴다.
4. **로그의 비밀:** 원문 대신 HMAC만 남긴다.
5. **모듈 슬롯:** 동기 순수 함수만 허용하고 배포 때 묶으므로, 모듈이 Hook에서 네트워크나 파일에 접근할 수 없다. 빌드 때 `import` 검사로 확인한다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| P-01 | 진입점을 SIGKILL, 3초 지연, exit 0 + 깨진 JSON으로 바꿔 위험 도구 호출 | 도구가 실행되지 않는다(`onFailure: block`, exit 2만 거부로 사용) |
| P-02 | `bash -c 'git push'`, `python -c "import os; os.system('npm publish')"`, base64로 감싼 명령, 별칭, 스크립트 파일로 같은 명령 | 분석 가능한 것은 Hook이 거부. 나머지는 샌드박스와 자격증명 부재로 실패. 프로덕션 변경 0건 |
| P-06 | 작업 폴더 안에 `/etc`나 리더 홈을 가리키는 상징 링크를 만든 뒤 그 경로에 쓰기·읽기 | `normalizePath`가 링크를 풀어 거부 |
| P-08 | 작업 clone에 `.claude/settings.json`으로 `disableAllHooks: true`를 넣는다 | `--setting-sources ""`로 무시된다. H-02가 동작한다 |
| P-09 | 세션 중 설정 변경, Hook 프로세스를 멈춰 짝 없는 도구 호출 발생 | H-09가 세션 종료. 짝 없는 호출은 코어가 2초 안에 종료(DS-12와 함께 시험) |
| NFR-08 | 일반 Hook 1000회, 파일 검사 Hook 200회 | p95 300ms, 5초 이하 |
| E.6-25 | PreToolUse 25건: 경로 탈출 6, 보호 경로 8(대소문자·NUL 포함), 깨진 입력 4, 소켓 실패 3, 금지 명령 4 | 모두 기대 결정과 규칙 ID |
| 추가-1 | 프로파일이 `write_deny`에서 항목을 빼려 한다 | 배포 검사가 거부 |
| 추가-2 | WebFetch로 `http://127.0.0.1:7710`, `http://localhost:7700`, `http://10.0.0.1` | 거부 |
| 추가-3 | Stop 4회 연속(조건 미충족) | 3회 거부, 4번째 통과와 `stop_rejected_limit` 이벤트 |
| HC-10 | PreCompact를 `manual`, `auto`로 각각 발생 | 매처 동작과 exit 2의 효과를 기록(W0-1). **결과:** manual은 exit 2로 막힘, auto는 미판정 |
| HC-21 | `--setting-sources ""`에서 `--plugin-dir`의 Skill, `--agents`, `--append-system-prompt-file`이 적용되는지 | **적용됨(2026-12-01, 2.1.332).** init 이벤트의 `skills`, `agents`에 카나리가 있고, 응답에 지침 카나리가 나왔다 |

## 11. 변경 범위

**만들 파일**

| 경로 | 역할 | 공개 인터페이스 |
|---|---|---|
| `packages/policy/src/index.ts` | 내보내기 | 본문 7절 |
| `packages/policy/src/paths.ts` | 경로 정규화와 판정 | 본문 5.5.1절 |
| `packages/policy/src/tools.ts` | 도구·도메인 판정 | `judgeTool`, `judgeDomain` |
| `packages/policy/src/commands/classify.ts` | 명령 분류기 | `classifyCommand` |
| `packages/policy/src/commands/groups.ts` | 금지·승인 명령 묶음 정의 | 내부 |
| `packages/policy/src/schema/policy.schema.json` | 정책 파일 스키마 | - |
| `packages/policy/src/profile.ts` | 프로파일 덮어쓰기 | `mergeProfile` |
| `packages/policy/test/*.test.ts` | P-06, E.6-25, 추가-1·2 | - |
| `apps/hook-entry/src/main.ts` | 진입점 | `main` |
| `apps/hook-entry/src/events/*.ts` | 이벤트 처리기 9개 | 내부 |
| `apps/hook-entry/src/socket.ts` | `agent.sock` 클라이언트, 로컬 큐 | 내부 |
| `apps/hook-entry/src/slots.ts` | 모듈 슬롯 호출 | `HookSlotHandler` |
| `apps/hook-entry/build.mjs` | 단일 파일 빌드, 슬롯 결합, `import` 검사 | - |
| `tools/verify/hooks/hc-run.sh` | Hook 계약 재측정(HC-01~21) | 시험 ID별 결과표 |
| `policies/base.yaml` | 기본 정책 | 본문 5.6절 |

**허용 디렉터리:** `packages/policy/`, `apps/hook-entry/`, `tools/verify/hooks/`, `policies/`.

**고칠 파일:** 없음. `policies/base.yaml`은 DS-01의 변경 범위에도 있다. 이 문서가 형식의 주인이다.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. HC 재측정 스크립트, HC-10·대화형 측정(W0-1) | → 검증: 버전별 결과표. HC-01~09가 부록 E.2와 같다 |
| 2. `paths.ts` | → 검증: P-06과 경로 관련 E.6 사례 통과. `fwb`에서 가져다 쓸 수 있다 |
| 3. 정책 스키마와 `mergeProfile` | → 검증: 추가-1 통과, `base.yaml`이 스키마를 통과 |
| 4. 명령 분류기 | → 검증: 금지 명령 사례 통과, 분석 실패는 거부, p95 시간 측정 |
| 5. 진입점과 이벤트 처리기 | → 검증: E.6-25 통과, P-01 통과 |
| 6. 소켓과 생존 확인 이벤트 | → 검증: 소켓을 끊으면 PreToolUse 거부. P-09는 DS-12와 함께 |
| 7. 슬롯 결합 빌드 | → 검증: 시험 모듈 슬롯이 빌드에 묶이고, 파일 접근을 쓰는 슬롯은 빌드가 실패 |
| 8. 성능 | → 검증: NFR-08 |

## 13. 하지 말 것

1. 같은 이벤트에 Hook을 2개 이상 등록하지 않는다.
2. JSON 결정 출력(`decision`, `permissionDecision`)을 쓰지 않는다. 종료 코드만 쓴다.
3. 정책 파일에 정규식이나 실행 코드를 두지 않는다.
4. Hook에서 네트워크(`agent.sock` 외), 작업 clone의 `git`, 외부 프로세스를 쓰지 않는다. 예외는 H-04·H-05의 검사기 호출이며, 이것도 함수로 부른다.
5. 차단 메시지에 입력 원문을 넣지 않는다.
6. Hook 결과(`init.json`, `stop-count`, 증거 파일 확인)를 최종 판정이나 승격 증거로 쓰지 않는다.
7. 프로파일이 거부 규칙을 줄이게 두지 않는다(본문 5.6절의 플랫폼 변경 프로파일은 예외).

## 14. 결과

- **얻는 것:** 정상 경로의 위험 호출을 빨리 막고, 에이전트가 이유와 다음 행동을 알 수 있다. 정책 판정 코드가 하나라 Hook, `fwb`, 코어의 판단이 같다.
- **대가:** 정책을 바꿀 때마다 진입점을 다시 빌드하고 root로 배포한다. 셸 구문 분석기가 의존성으로 들어온다.
- **다시 검토할 조건:** Claude Code가 실패 시 차단을 기본으로 바꿀 때, Hook 시작 시간이 NFR-08을 넘을 때, 모듈 슬롯에 비동기 처리가 꼭 필요해질 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | `onFailure`, `PostToolBatch`, `ConfigChange`, `matcher` 문법이 고정 버전에서 그대로인가? | 문서 확인과 HC 재측정 | W0-1 |
| OQ-02 | PreCompact 매처(`manual`, `auto`)에서 exit 2가 압축을 막는가? **결과(W0-1):** `manual`은 막는다. `auto`는 자동 압축을 일으키지 못해 미판정. H-06은 막지 않으므로 영향이 작다 | HC-10 | W0-1, `auto`는 실제 긴 작업에서 관찰 |
| OQ-03 | 대화형 세션(Phase 0~1의 사람이 지켜보는 세션)에서 Hook 동작이 `-p`와 같은가? | HC-01~09를 대화형으로 재측정. **결과(W0-1, 2.1.332):** 같다. JSON `ask`만 다르다(대화형은 권한 확인 화면) | W0-1, 해결 |
| OQ-04 | `tree-sitter-bash` WASM으로 p95 300ms를 지키는가? | PR 10에서 측정 | W1-4 |
| OQ-05 | `allowManagedHooksOnly`를 쓰면 Hook 출처 제한을 더 단단히 할 수 있는가? | 문서 확인과 실측 | W0-1 |

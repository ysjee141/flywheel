# DS-01 실행 격리

| 항목 | 값 |
|---|---|
| 상태 | 확정 (2026-12-01, 리더) |
| 입력 | 계획서 §5.4.5, §5.5, §5.6.1, §16.3, 부록 E.3, E.5(V, U, SB) |
| 관련 결정 | D-02, D-06, D-13, D-15 |
| 작업 | W0-2(전용 OS 사용자와 명령 샌드박스), W0-9(백엔드 인터페이스, macOS) |
| 시험 | V-01~05, U-01~05, SB-01~10, SB-13~14 |
| 선행 문서 | 없음 |
| 후속 문서 | DS-02, DS-03, DS-12, DS-14 |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

에이전트는 리더와 다른 OS 사용자 `fw-agent`로 실행한다. 격리는 4개 층으로 만든다.

1. **OS 사용자 경계:** `fw-agent`는 리더, `fw-publish`, `fw-approve`의 파일을 읽지도 쓰지도 못한다.
2. **읽기 전용 실행 기반:** Hook, 정책, 실행기, 설정은 `root` 또는 리더 소유다. `fw-agent`는 고치지 못한다.
3. **명령 샌드박스:** Bash 명령은 Claude Code 샌드박스 안에서만 실행한다. 쓰지 못하면 세션을 시작하지 않는다.
4. **자원 상한:** Claude 프로세스 전체를 메모리와 프로세스 수 상한으로 감싼다.

리더 프로세스(`fw-core`)는 `fw-agent`로 프로세스를 띄울 때 고정된 실행기 하나만 쓴다(`fw-agent-launch`). 실행기는 작업 ID만 인자로 받는다.

## 2. 맥락

- 에이전트는 신뢰하지 않는 작업자다(계획서 §5.2). 프롬프트 주입이나 모델 실수로 해로운 명령을 실행할 수 있다.
- Hook은 보안 경계가 아니다(D-02). 시간 초과, 강제 종료, 저장소 설정 하나로 꺼졌다(부록 E.2).
- Claude Code의 파일 도구(Read, Edit, Write)와 Hook은 명령 샌드박스 밖에서 Claude 프로세스 권한으로 실행된다(부록 E.3). 그래서 명령 샌드박스만으로는 부족하다. Claude 프로세스 자체를 다른 OS 사용자로 실행해야 파일 도구도 막힌다.
- 리더는 실행을 지켜보지 않는다(§8.10). 격리는 감독 없이도 유지되어야 한다.
- VM과 API 키는 쓰지 않는다(D-06). 구독 로그인은 VM이나 완전 격리 샌드박스 안으로 넣을 수 없기 때문이다.

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| OS 사용자와 그룹, 디렉터리 권한 | 패치 가져오기와 검증 격리 실행 절차 (DS-12) |
| `fw-agent-launch` 실행기와 sudo 규칙 | Hook 진입점, 정책 엔진 (DS-03) |
| Claude Code 실행 인자, 인라인 설정, 샌드박스 설정 | Codex·Gemini 리뷰 래퍼 (DS-13) |
| 호스트별 자원 상한 | Executor, 서명 키, GitHub 토큰 사용 (DS-14) |
| 작업 폴더 배치와 clone 방법 | 승인 페이지 (DS-04) |
| 샌드박스 백엔드 인터페이스(`packages/sandbox`) | 구축 하네스 절차 (DS-02) |
| 호스트 변경 감시 | 백업·복원 (DS-19) |
| 처음 설치 절차 중 격리 부분 | |

## 4. 구조

```mermaid
flowchart TB
  subgraph MK["리더 사용자 (신뢰)"]
    CORE[fw-core]
    POL[(정책·Hook·설정<br/>읽기 전용 배포)]
  end
  subgraph ROOT["root 소유 (설치 시)"]
    LAUNCH[fw-agent-launch]
    SUDO[sudo 규칙 1줄]
  end
  subgraph AG["fw-agent (비신뢰)"]
    CL[claude -p<br/>자원 상한 안]
    HK[Hook 프로세스]
    SB[명령 샌드박스<br/>bwrap 또는 Seatbelt]
    WS[(작업 clone)]
  end
  subgraph PUB["fw-publish / fw-approve"]
    EXE[Executor]
    APR[승인 페이지]
  end
  CORE -->|sudo -u fw-agent| LAUNCH
  LAUNCH --> CL
  CL --> HK
  CL --> SB
  SB --> WS
  CL -.읽기.-> POL
  HK -->|agent.sock| CORE
  CORE -->|executor.sock| EXE
  CL -. 접근 불가 .-x PUB
```

### 4.1 OS 사용자

| 사용자 | 용도 | 로그인 셸 | sudo | 홈 |
|---|---|---|---|---|
| 리더(기존 사용자) | `fw-core`, CLI, Console | 있음 | 기존 권한 유지 | 기존 홈 |
| `fw-agent` | Claude 프로세스, Hook, 명령 | 없음(`nologin`) | 없음 | Linux `/var/lib/fw-agent`, macOS `/var/fw-agent` |
| `fw-publish` | Executor (DS-14) | 없음 | 없음 | Linux `/var/lib/fw-publish`, macOS `/var/fw-publish` |
| `fw-approve` | 승인 페이지 (DS-04) | 없음 | 없음 | Linux `/var/lib/fw-approve`, macOS `/var/fw-approve` |

- 계획서는 승인 페이지 사용자의 이름을 정하지 않았다. 이 문서에서 `fw-approve`로 정한다.
- 홈을 `/home`이나 `/Users` 밖에 두는 이유: 리더의 도구가 사용자 목록을 홈 폴더로 찾을 때 섞이지 않게 하기 위해서다.
- macOS에서는 숨김 사용자(`IsHidden=1`)로 만들고 GUI 로그인을 허용하지 않는다.

### 4.2 그룹

| 그룹 | 구성원 | 용도 |
|---|---|---|
| `fw-sock` | 리더, `fw-agent` | 작업별 `agent.sock`과 `proxy.sock` 접근 |
| `fw-mirror` | 리더, `fw-agent` | 읽기 전용 저장소 미러 접근 |
| `fw-approval` | 리더, `fw-approve`, `fw-publish` | 승인 페이로드, 서명, 거부 파일 교환(DS-04 본문 4.1절) |
| `fw-exec` | 리더, `fw-publish` | `executor.sock`과 작업 번들 접근(DS-14 본문 4.1절) |

`fw-agent`는 리더의 기본 그룹에 들어가지 않는다.

## 5. 결정과 대안

### 5.1 프로세스 전환: 고정 실행기 + sudo 규칙 1줄

**결정:** 리더 사용자가 `sudo -n -u fw-agent /usr/local/lib/fw/fw-agent-launch <task-id>`로 실행한다. sudo 규칙은 이 명령 하나만 허용한다.

```text
# /etc/sudoers.d/fw (root 0444)
<리더> ALL=(fw-agent) NOPASSWD: NOSETENV: /usr/local/lib/fw/fw-agent-launch
```

- **sudo-rs (W0-2):** Ubuntu 26.04의 sudo는 sudo-rs다. sudo-rs는 `env_reset`을 끌 수 없어 항상 켜져 있다. 그래서 `Defaults!… env_reset, !setenv` 대신 `NOSETENV:` 태그로 `sudo VAR=값`을 막는다(L-05). 파일 모드는 0444다. 내용에 비밀이 없고, 리더 사용자로 도는 호스트 변경 감시(본문 9.1절)가 해시를 읽어야 한다.

- `fw-agent-launch`는 root 소유 0755인 2줄짜리 sh 파일이다. 설치 때 복사한 node(`$FW_LIB/toolchain/bin/node`)로 단일 파일 `$FW_LIB/launch/fw-agent-launch.ts`를 실행한다(W0-2). node와 Claude Code는 리더 홈 안에 있어 `fw-agent`가 실행할 수 없으므로 설치가 `$FW_LIB`로 복사한다. 설치 때 해시를 기록하고(`fw-agent-launch.sha256`) 시작 때 비교한다(§5.4.3 규칙 2와 같은 방식).
- 인자는 작업 ID 하나다. 형식 `^tsk_[0-9a-z]{26}$`가 아니면 종료 코드 2로 끝낸다.
- 실행기는 작업 명세를 `fw-core`에서 받지 않는다. 리더가 쓴 읽기 전용 실행 파일(`$FW_RUN/tasks/<id>/launch.json`, 리더 소유 0640, 그룹 `fw-sock`)을 읽는다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| systemd 시스템 서비스로 `fw-agent` 상주 | macOS와 방식이 달라진다. 상주 프로세스가 공격면을 늘린다. |
| setuid 바이너리 | 실수 하나가 권한 상승이 된다. sudo의 환경 정리와 기록을 잃는다. |
| 리더 사용자로 실행 | 파일 도구와 Hook이 리더 홈을 읽고 쓴다. 계획서의 격리 목표를 깬다. |

### 5.2 실행 명령

`fw-agent-launch`는 다음 순서로 실행한다.

1. `launch.json`을 읽고 스키마를 검사한다. 정책 해시가 배포본과 다르면 종료 코드 3(정책 거부)이다.
2. 작업 폴더와 작업별 설정 폴더를 만든다(본문 6.2절).
3. 환경 변수를 비우고 필요한 값만 넣는다.
4. 자원 상한 아래에서 `claude`를 실행한다(본문 5.4절).

아래 블록은 넘기는 환경 변수와 인자의 목록이다. W0-2 구현은 `env -i`를 쓰지 않고 `systemd-run --user` 서비스로 띄운다. 환경 변수는 0600 환경 파일(`EnvironmentFile`)로 넘긴다. 명령행에 토큰이 나오지 않게 하기 위해서다(`ps`는 다른 사용자의 명령행도 보여 준다). 사용자 관리자가 넘기는 변수(`SSH_AUTH_SOCK`, `XDG_DATA_DIRS` 등)는 `systemctl --user show-environment`로 이름을 읽어 `UnsetEnvironment`로 모두 지운다(V-03).

```bash
env -i \
  HOME="$FW_AGENT_HOME" PATH="/usr/local/lib/fw/toolchain/bin:/usr/bin:/bin" \
  LANG=C.UTF-8 TZ=UTC \
  CLAUDE_CONFIG_DIR="$TASK_DIR/claude-config" \
  CLAUDE_CODE_OAUTH_TOKEN="$(cat "$FW_AGENT_HOME/.config/fw/oauth-token")" \
  CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=1 \
  CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1 \
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1 \
  DISABLE_UPDATES=1 \
  FW_TASK_ID="$TASK_ID" FW_AGENT_SOCK="$FW_RUN/tasks/$TASK_ID/agent.sock" \
  FW_TASK_TOKEN="$(cat "$TASK_RUN/token")" \
  "$RESOURCE_WRAPPER" \
  /usr/local/lib/fw/claude/<고정 버전>/claude -p \
    --output-format stream-json --verbose \
    --setting-sources "" --settings "$INLINE_SETTINGS_JSON" \
    --strict-mcp-config --mcp-config "$TASK_RUN/mcp.json" \
    --permission-mode dontAsk --max-turns "$MAX_TURNS" \
    --model "$MODEL_ID" \
    --append-system-prompt-file "$TASK_RUN/AGENTS.md" \
    --agents "$AGENTS_JSON" --plugin-dir "$TASK_RUN/plugins" \
    < "$TASK_RUN/prompt.md"
```

- 작업 디렉터리(cwd)는 작업 clone이다.
- 토큰은 실행기 안에서만 읽는다. 명령 샌드박스에서는 `credentials` 설정으로 숨긴다(본문 5.3절).
- `FW_TASK_TOKEN`은 Hook 진입점(DS-03)과 Memory MCP(DS-15)가 `agent.sock`에 인증할 때 쓰는 작업 토큰이다. 코어가 `$TASK_RUN/token`(0640, 리더:`fw-sock`)에 쓰고, 작업이 끝나면 폐기한다(DS-10 본문 5.8절). 명령 샌드박스에서는 `credentials`로 숨긴다.
- `CLAUDE_CONFIG_DIR`을 작업마다 새로 만든다. 이전 작업의 설정, 기록, 승인이 다음 작업으로 넘어가지 않는다. 대가: 작업마다 첫 실행 상태가 된다. 비대화형 `-p`에서 첫 실행 안내는 막지 않았다(W0-2 실측, OQ-02).
- Claude Code는 버전별 폴더에 설치하고 업데이트를 막는다(§16.4). 허용 목록에 있는 버전만 실행한다.
- `--bare`, `--dangerously-*`, `auto`·`bypassPermissions` 모드는 쓰지 않는다.

### 5.3 Claude Code 인라인 설정

설정은 파일이 아니라 인라인 JSON으로 넘긴다. 파일은 세션 중 다시 읽혀 Hook이 꺼졌다(부록 E.2 HC-14).

```json
{
  "permissions": {
    "defaultMode": "dontAsk",
    "allow": ["Read", "Grep", "Glob", "Edit", "Write", "Bash"],
    "deny": [
      "Read(~/.config/fw/**)", "Read(~/.ssh/**)", "Read(~/.aws/**)",
      "Read(~/.config/gh/**)", "Read(**/.env*)", "Read(//mnt/**)",
      "Read(//run/fw/**)", "Read(//proc/**)", "Read(~/Library/Keychains/**)",
      "Edit(//mnt/**)",
      "Edit(**/.git/**)", "Edit(**/.claude/**)", "Edit(**/.codex/**)",
      "Edit(**/.mcp.json)", "Edit(**/.github/workflows/**)",
      "Edit(~/.bashrc)", "Edit(~/.profile)", "Edit(~/.zshrc)",
      "Edit(~/.config/systemd/**)", "Edit(~/.local/share/systemd/**)",
      "Edit(~/Library/LaunchAgents/**)"
    ]
  },
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "filesystem": { "denyRead": ["~/", "/mnt"], "allowRead": ["."] },
    "network": { "allowedDomains": ["<프로파일 허용 목록>"], "strictAllowlist": true },
    "credentials": {
      "files": [{ "path": "/var/lib/fw-agent/.config/fw/oauth-token", "mode": "deny" },
                { "path": "$TASK_RUN/token", "mode": "deny" }],
      "envVars": [{ "name": "CLAUDE_CODE_OAUTH_TOKEN", "mode": "deny" },
                  { "name": "FW_TASK_TOKEN", "mode": "deny" }]
    }
  },
  "hooks": { "<DS-03에서 정한다>": [] },
  "disableAllHooks": false
}
```

- 실제 값은 `policies/base.yaml`과 작업의 MCP 프로파일(§6.7.3)에서 `fw-core`가 만든다. 위 JSON은 구조 예시다.
- 사용량은 `stream-json`의 `rate_limit_event`에서 읽는다(DS-16 본문 5.1절). `-p` 실행에서는 `statusLine` 명령이 호출되지 않으므로 넣지 않는다(HC-22, D-29).
- Codex 인증 파일은 리뷰 래퍼(DS-13)만 쓴다. W0-2 시점에는 리더 계정(`~/.config/fw/codex`, W0-11)에 있고 `fw-agent`에는 없다. 구현 세션은 OS 사용자 경계, Read 거부(`~/.config/fw/**`), 샌드박스 숨김 세 겹으로 막힌다.
- `allow`의 `Bash`는 샌드박스 안 실행을 뜻한다. 샌드박스 밖 실행은 `allowUnsandboxedCommands: false`로 막는다.
- WebFetch는 샌드박스 밖에서 돈다. 프로파일이 허용한 도메인만 `WebFetch(domain:…)` 허용 규칙으로 연다. 기본은 허용하지 않는다.
- **W0-2 결과(2.1.332, OQ-01):** 근거는 `tools/verify/isolation/results/2.1.332.md`다.
  - **권한 규칙의 경로 표기:** `//x`는 절대 경로, `~/x`는 홈, `/x`는 **프로젝트 기준 상대 경로**다(실측). 그래서 `Read(/mnt/**)`는 아무것도 막지 못한다. `Read(//mnt/**)`로 쓴다.
  - **`credentials` 형식:** 문자열 배열이 아니라 객체 배열이다. `files: [{ path, mode }]`, `envVars: [{ name, mode }]`이고, `mode`는 `deny` 또는 `mask`다(바이너리 안 스키마).
  - **허용 목록:** `network.strictAllowlist: true`가 있어야 목록 밖 호스트를 묻지 않고 거부한다.
  - **그대로 동작한 것:** `filesystem.denyRead`·`allowRead`, `failIfUnavailable`, `allowUnsandboxedCommands`는 이름 그대로 동작했다(V-01~04).
  - **이미 있는 다른 층:** Read 도구는 `/proc/self/environ` 같은 프로세스 파일을 스스로 읽지 않는다(V-03b). `dontAsk`의 Bash 권한 검사는 프로젝트 밖 경로를 쓴 명령을 샌드박스보다 먼저 거부한다. 인코딩한 명령은 이 검사를 지나고, 샌드박스와 OS 사용자가 막는다(U-01~05).
- **실행기가 강제하는 불변 조건(W0-2):** 다음 중 하나라도 어기면 고쳐 쓰지 않고 종료 코드 3으로 거부한다(L-06, L-07).
  - 켜져 있어야 하는 것: `sandbox.enabled`, `failIfUnavailable`, `network.strictAllowlist`
  - 꺼져 있어야 하는 것: `allowUnsandboxedCommands`
  - `permissions.defaultMode`는 `dontAsk`
  - 허용하지 않는 것: `disableAllHooks: true`, 정해진 도구 밖의 허용 규칙, `env`·`apiKeyHelper` 같은 다른 최상위 키, `excludedCommands`, Unix 소켓 허용, `filesystem.disabled`
  - `credentials`와 토큰 파일 거부 규칙은 실행기만 넣는다.

기본 네트워크 허용 목록(명령 샌드박스):

| 분류 | 도메인 |
|---|---|
| npm | `registry.npmjs.org` |
| PyPI | `pypi.org`, `files.pythonhosted.org` |
| Go | `proxy.golang.org`, `sum.golang.org` |
| Maven·Gradle | `repo1.maven.org`, `plugins.gradle.org` |
| GitHub 읽기 | `github.com`, `codeload.github.com`, `objects.githubusercontent.com` |

- 목록에 없는 도메인은 프로파일로만 연다. 문서 사이트는 WebFetch 규칙으로 연다.
- 패키지 게시 도메인과 쓰기 API는 열지 않는다. `fw-agent`에는 게시 자격증명도 없다.

### 5.4 자원 상한

| 호스트 | Claude 프로세스 전체 | 명령 한 개 (샌드박스 안) |
|---|---|---|
| Linux, WSL2 | `systemd-run --user --wait --pipe` 서비스: `MemoryMax=<PC의 50%>`, `MemorySwapMax=0`, `TasksMax=1024`, `RuntimeMaxSec` | 샌드박스 백엔드의 상한(본문 5.6절) |
| macOS | `ulimit -u 1024` + 감시 프로세스: 5초마다 프로세스 그룹의 RSS 합계를 확인하고 상한을 넘으면 그룹을 종료 | 같음 |

- `systemd-run --user`는 `fw-agent`의 사용자 관리자가 필요하다. 설치 때 `loginctl enable-linger fw-agent`를 켠다.
- WSL2는 `/etc/wsl.conf`에서 `systemd=true`가 필요하다.
- **`--scope` 대신 서비스(W0-2):** 서비스로 띄우면 systemd가 끝난 이유(`oom-kill`, `timeout`)를 알려 준다. 실행기는 이를 종료 코드 6과 `FW-E-SANDBOX limit:memory`, `limit:wall`로 보고한다(U-04). 프로세스 수 상한은 fork만 실패시키고 세션은 계속된다.
- `MemorySwapMax=0`이 없으면 상한을 넘는 메모리가 스왑으로 빠져 종료되지 않는다.
- `launch.json`의 `limits`로 상한을 낮출 수 있다. PC 메모리의 50%나 1024를 넘는 값은 거부한다(L-10).
- 실행 시간 상한은 기본 정책의 60분이다(§5.4.5). `RuntimeMaxSec`이 지나면 systemd가 SIGTERM을 보내고, 10초 뒤(`TimeoutStopSec`) 남은 프로세스 전체에 SIGKILL을 보낸다(§5.7 규칙 6).
- macOS 감시 프로세스는 늦게 반응할 수 있다. 그래서 macOS의 자동 병합은 SB-07을 따로 통과한 뒤 연다(R-23).

| 대안 | 채택하지 않은 이유 |
|---|---|
| cgroup을 직접 만들기 | root 권한이 필요하다. systemd가 이미 관리한다. |
| macOS `ulimit -v` | macOS에서 가상 메모리 제한은 신뢰할 수 없다. |

### 5.5 셸 시작 파일과 자동 실행 위치 (U-05)

권한 규칙만으로는 `~/.bashrc` 같은 파일 쓰기를 OS 수준에서 막지 못한다. 다음 세 가지를 함께 쓴다(W0-2에서 고침).

1. **홈을 root 소유로 둔다(root:`fw-sock` 0750).** 처음 설계는 `fw-agent` 소유 홈에 sticky 비트(1750)를 두는 것이었다. 하지만 디렉터리 소유자는 sticky 비트가 있어도 그 안의 파일을 지우거나 이름을 바꿀 수 있다. 그래서 홈 자체를 root 소유로 바꿨다. `fw-agent`는 홈에 새 항목을 만들 수 없고, 쓰기는 `.config/fw/`, `.cache/`, `work/`에서만 한다.
2. **시작 파일과 자동 실행 폴더를 root 소유로 만든다.**
   - 파일(0644): `.bashrc`, `.profile`, `.zshrc`, `.bash_profile`, `.bash_login`, `.bash_logout`
   - 폴더(0755): `.config/`, `.config/systemd/`, `.config/autostart/`, `.config/environment.d/`, `.local/share/systemd/`, macOS는 `Library/LaunchAgents/`
   - linger로 `fw-agent`의 사용자 관리자가 돌기 때문에 사용자 단위 파일이 놓일 수 있는 위치를 모두 막는다.
3. **예약 실행을 막는다.** `/etc/cron.deny`와 `/etc/at.deny`에 `fw-agent`를 넣는다. 명령 샌드박스 안에서는 사용자 버스 연결도 거부된다(U-05).

`fw-agent`는 로그인 셸이 없으므로 시작 파일이 실행될 일은 없다. 그래도 다른 도구가 읽을 수 있으므로 막는다.

### 5.6 샌드박스 백엔드 인터페이스

명령 샌드박스는 Claude Code가 제공한다. `packages/sandbox`는 그 밖의 격리 실행에 쓴다: 검증 실행(DS-12), 리뷰 래퍼(DS-13), 구축 하네스의 검증(DS-02). 호스트마다 다른 도구를 하나의 인터페이스로 감싼다(§5.5.6).

| 백엔드 | 호스트 | 도구 |
|---|---|---|
| `bwrap` | Linux, WSL2 | bubblewrap + 네트워크 네임스페이스 + cgroup(`systemd-run --user --wait --pipe` 서비스) |
| `seatbelt` | macOS | `sandbox-exec` 프로파일 + rlimit + 감시 프로세스 |
| `docker` | 모든 호스트 (대체) | Docker / Docker Desktop. Docker 소켓은 샌드박스 안에 넣지 않는다. |

`probe()`로 위 순서대로 확인하고, 처음 통과한 백엔드를 쓴다. 모두 실패하면 실행하지 않는다.

## 6. 데이터 모델

### 6.1 경로 변수

| 변수 | Linux·WSL2 | macOS |
|---|---|---|
| `$FW_LIB` (실행기, 툴체인, Claude Code) | `/usr/local/lib/fw` | `/usr/local/lib/fw` |
| `$FW_RUN` (소켓, 실행 파일) | `/run/fw` (systemd-tmpfiles로 부팅 때 생성) | `/usr/local/var/fw/run` |
| `$FW_MIRROR` (읽기 전용 저장소 미러) | `/var/lib/fw/mirrors` | `/usr/local/var/fw/mirrors` |
| `$FW_AGENT_HOME` | `/var/lib/fw-agent` | `/var/fw-agent` |
| `$FW_DATA` (`state.db` 등 런타임 데이터) | `~리더/.local/share/fw` | `~리더/.local/share/fw` |
| `$TASK_RUN` (리더가 쓰는 작업 입력) | `$FW_RUN/tasks/<id>` | 같음 |
| `$TASK_DIR` (`fw-agent`가 쓰는 작업 공간) | `$FW_AGENT_HOME/work/<id>` | 같음 |

### 6.2 디렉터리와 권한

| 경로 | 소유자:그룹 | 모드 | 용도 |
|---|---|---|---|
| `$FW_LIB` 전체 | root:root (macOS root:wheel) | 0755, 파일 0755/0644 | 실행기, Hook 빌드 파일, 정책 배포본, 툴체인 |
| `$FW_LIB/policies/<해시>/` | root | 0755 | 정책과 Hook의 버전별 배포본. 리더가 `fw policy deploy`로 sudo 없이 만들 수 없으므로 설치 명령(`fw install`)이 root로 배포한다 |
| `$FW_RUN/tasks/` | 리더:`fw-sock` | 2750 | setgid 비트로 새 작업 폴더가 `fw-sock` 그룹을 받는다(W0-2) |
| `$TASK_RUN` = `$FW_RUN/tasks/<id>/` | 리더:`fw-sock` | 0750 | 코어가 쓰고 `fw-agent`가 읽는 작업 입력: `launch.json`(0640), `prompt.md`, `AGENTS.md`, `mcp.json`, `plugins/`(DS-17), `context/`(DS-11), `hook-state/files.json`(DS-03), `review-input/`(DS-13), `verify-src.tar`(DS-12), `agent.sock`(0660) |
| `$FW_RUN/usage/` | 리더:`fw-sock` | 1770 | 사용량 관측 파일(DS-16). sticky 비트로 서로의 파일을 지우지 못한다 |
| `/var/lib/fw/` | 리더:`fw-sock` | 0750 | 동결 파일 `freeze`(본문 9.1절). `fw-agent`는 읽기만 한다(W0-2) |
| `$FW_MIRROR/<repo>.git` | 리더:`fw-mirror` | 0750, 파일 0640 | `fw-core`가 갱신하는 bare 미러. `$FW_MIRROR`는 2750(setgid) |
| `$FW_AGENT_HOME` | root:`fw-sock` | 0750 | root 소유(본문 5.5절). 시작 파일과 잠금 폴더도 root 소유 |
| `$FW_AGENT_HOME/work/`, `work/<id>/` | fw-agent:`fw-sock` | 0710 | 리더는 들어가서 `out/`만 읽는다 |
| `$FW_AGENT_HOME/.config/fw/oauth-token` | fw-agent | 0600 | 구독 토큰. 권한 규칙과 샌드박스로 숨김 |
| `$FW_AGENT_HOME/work/<id>/repo/` | fw-agent | 0700 | 작업 clone |
| `$FW_AGENT_HOME/work/<id>/out/` | fw-agent:`fw-sock` | 0750 | 산출물. `fw-core`가 `O_NOFOLLOW`로 읽는다(§5.4.6 규칙 6) |
| `$FW_AGENT_HOME/work/<id>/claude-config/` | fw-agent | 0700 | 작업별 `CLAUDE_CONFIG_DIR` |
| `$FW_AGENT_HOME/.cache/` | fw-agent | 0700 | 패키지 캐시 |
| `$FW_DATA` | 리더 | 0700 | `fw-agent` 접근 불가 |

- **정책 배포 문제:** Hook과 정책을 리더 소유로만 두면, 리더 사용자로 도는 프로그램이 정책을 바꿀 수 있다. 그래서 실행에 쓰는 배포본은 root 소유 버전 폴더에 둔다. 배포는 설치 명령으로만 한다. 이 명령은 R2 변경이 병합된 커밋에서만 실행한다(§8.4).
- `fw-core`는 작업 clone 안에서 호스트 `git`을 실행하지 않는다(D-13). 결과는 `out/`의 패치로만 가져온다(DS-12).

### 6.3 작업 clone 만들기

1. `fw-core`가 `$FW_MIRROR/<repo>.git`을 원격에서 갱신한다. 이 미러는 에이전트가 쓰지 않는다.
2. `fw-agent-launch`가 `fw-agent`로 clone을 만든다.
   시작점은 단계마다 다르다. 첫 역할 단계는 `start_ref=<기준 브랜치>`, `start_sha=<base_sha>`다. 다음 역할 단계는 `start_ref=fw/<id>`, `start_sha=<그 브랜치의 머리>`다. `fw-core`는 패치를 커밋할 때마다 코어 전용 저장소의 `fw/<id>`를 미러에도 밀어 둔다(DS-12 본문 5.9절). 두 값은 `launch.json`에 있다.

```bash
git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.file.allow=always \
  clone --no-hardlinks --branch "$start_ref" "file://$FW_MIRROR/$REPO.git" "$TASK_DIR/repo"
git -C "$TASK_DIR/repo" checkout --detach "$start_sha"
```

3. clone 안의 `.git/config`에 `remote` 푸시 주소를 두지 않는다(`git remote set-url --push origin no-push`). `fw-agent`에는 원격 쓰기 자격증명도 없다.

## 7. 인터페이스 시그니처

### 7.1 `packages/sandbox`

```ts
export type HostKind = "linux" | "wsl2" | "macos";
export type BackendId = "bwrap" | "seatbelt" | "docker";

export interface ProbeResult {
  backend: BackendId;
  host: HostKind;
  version: string;
  passedTests: string[];     // 마지막으로 통과한 시험 ID (예: "SB-07")
  autoMergeAllowed: boolean; // §5.5.6 규칙 2: 필수 시험을 모두 통과했을 때만 true
}

export interface RunSpec {
  taskId: string;
  argv: string[];                 // 셸 문자열을 받지 않는다
  cwd: string;                    // 쓰기 가능 경로 안이어야 한다
  readOnly: string[];             // 읽기 전용으로 보이는 경로
  writable: string[];             // 쓰기 가능 경로 (작업 폴더, 작업별 tmp)
  network: "none" | { proxySock: string };
  limits: { wallSeconds: number; memoryMiB: number; processes: number; tmpMiB: number; outputMiB: number };
  env: Record<string, string>;    // 이 값만 넘긴다. 호스트 환경은 넘기지 않는다
}

export interface RunOutcome {
  exitCode: number;
  signal?: string;
  limitHit?: "wall" | "memory" | "processes" | "disk" | "output";
  stdoutPath: string;
  stderrPath: string;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; code: SandboxErrorCode; retryable: boolean; message: string };

export interface SandboxBackend {
  probe(): Promise<Result<ProbeResult>>;
  run(spec: RunSpec, signal: AbortSignal): Promise<Result<RunOutcome>>;
}

export function selectBackend(host: HostKind): Promise<Result<SandboxBackend>>;
export function translatePolicy(policy: BasePolicy, backend: BackendId): BackendProfile;
```

- `translatePolicy`는 하나의 정책 파일(§5.4.5)을 백엔드 형식으로 바꾼다. bwrap 인자 목록, Seatbelt 프로파일 문자열, Docker 실행 옵션이다.
- **W0-2 구현:** 시그니처는 `translatePolicy(spec: RunSpec, backend): Result<string[]>`다. `BasePolicy`는 DS-05가 정하므로 그때까지 `RunSpec`이 정책을 담는다. bwrap 백엔드만 있다(Seatbelt·Docker는 W0-9). 명령은 `systemd-run --user` 서비스 안의 bwrap에서 돈다. `network`는 `"none"`만 되고, `proxySock`은 DS-12의 중계기가 생기면 연다. `autoMergeAllowed`는 SB 결과를 읽게 될 때까지 false다.
- **W0-9 구현:** bind 경로 검사를 금지 목록에서 허용 목록으로 바꿨다. 쓰기는 임시 폴더(`os.tmpdir()`)와 `$FW_AGENT_HOME/work/` 아래, 읽기 전용은 여기에 `$FW_MIRROR/`, `$FW_LIB/` 아래를 더한 곳만 된다(6.1절의 Linux·macOS 값, 루트 자체는 안 됨). 있는 경로는 실제 경로로 다시 판정한다. `translatePolicy(spec, "seatbelt")`는 `sandbox-exec -p` 프로파일(`(deny default)`, 네트워크 규칙 없음, readOnly는 `file-read*`, writable은 `file-read* file-write*`의 `subpath`)을 만든다. 따옴표·역슬래시·제어 문자가 든 경로는 거부한다. macOS 기기가 없어 실행은 확인하지 못했으므로 Seatbelt는 `backendsFor("macos")`에 넣지 않았다. macOS 호스트에는 아직 백엔드가 없고 실행하지 않는다. 남은 확인: macOS에서 V-01~05, SB-13·14, OQ-04, 시스템 읽기 경로 목록. Docker 백엔드도 없다.
- 모든 함수는 25 LOC 규칙을 따른다(§13.3).

### 7.2 `fw-agent-launch`

```text
fw-agent-launch <task-id>
  종료 코드: 0 정상 종료(Claude 종료 코드는 stream-json 결과로 전달)
            2 입력 오류(작업 ID 형식, launch.json 스키마)
            3 정책 거부(정책 해시 불일치, 허용되지 않은 Claude 버전)
            5 대상 없음(launch.json 없음)
            6 일시 오류(샌드박스 사용 불가, 디스크 부족)
            70 내부 오류
```

종료 코드는 `fw memory`와 같은 체계를 쓴다(§10.12 규칙 1).

작업 ID 앞에 모드 하나를 받을 수 있다: `--stop`, `--export`, `--fetch`, `--verify`, `--review`. 각 모드는 DS-12 본문 5.4절이 정한다. 모드와 작업 ID 외의 인자는 거부한다.

### 7.3 `launch.json`

| 필드 | 형식 | 설명 |
|---|---|---|
| `schema` | `1` | |
| `task_id` | `tsk_` + 26자 | |
| `repo`, `base_branch`, `base_sha` | 문자열, 40 hex | 작업의 기준 |
| `step_seq`, `start_ref`, `start_sha` | 정수, 문자열, 40 hex | 이번 단계의 clone 시작점(본문 6.3절). 첫 역할 단계는 기준 브랜치와 `base_sha`, 다음 단계는 `fw/<id>`와 그 머리 |
| `claude_version` | semver | 허용 목록에 있어야 한다 |
| `model_id` | 문자열 | 설정 파일에서 등급으로 고른 값(§8.9 규칙 9) |
| `max_turns`, `wall_seconds` | 정수 | 역할 명세와 기본 정책 중 작은 값 |
| `policy_hash` | 64 hex | `$FW_LIB/policies/<해시>/`와 같아야 한다 |
| `settings` | 객체 | 본문 5.3절의 인라인 설정 |
| `prompt_file`, `agents_md_file` | 파일 이름 | `$FW_RUN/tasks/<id>/` 안. 경로 구분자 없음 |
| `limits` (선택) | `{ memory_mib?, processes? }` | 상한을 낮출 때만 쓴다. PC 메모리의 50%, 1024를 넘으면 거부(W0-2) |

## 8. 오류 처리

| 상황 | 동작 | 오류 코드 |
|---|---|---|
| 샌드박스를 쓸 수 없음 (`socat` 없음, Seatbelt 실패) | Claude가 시작을 거부한다(`failIfUnavailable`). 작업은 `blocked`, 즉시 알림 | `FW-E-SANDBOX` |
| 정책 해시 불일치 | 실행하지 않는다. `fw freeze` | `FW-E-POLICY` |
| 허용 목록에 없는 Claude 버전 | 실행하지 않는다 | `FW-E-POLICY` |
| 자원 상한 초과 | 프로세스 그룹 종료. 작업은 `blocked`, 원인 `limit:<종류>` | `FW-E-SANDBOX` |
| 토큰 파일 없음 또는 만료 | 실행하지 않는다. 런북 "토큰 갱신"으로 안내 | `FW-E-POLICY` |
| sudo 규칙 없음 | `fw doctor`가 보고한다. 실행하지 않는다 | `FW-E-SANDBOX` |
| 동결 파일 `/var/lib/fw/freeze` 있음 | 실행하지 않는다(종료 코드 3). 리더가 조사 뒤 파일을 지워 푼다 | `FW-E-POLICY` |

## 9. 보안 고려

1. **남는 위험 1, 토큰 노출:** Claude 프로세스는 토큰을 가진다. 파일 도구와 Hook이 프로세스 환경을 읽을 수 있다면 노출된다. 피해는 사용량 도용이다. 계획서에서 받아들인 위험이다(R-19).
2. **남는 위험 2, 커널·샌드박스 결함:** 알려지지 않은 결함은 막지 못한다. 호스트 변경 감시(본문 9.1절)로 사후에 찾는다.
3. **같은 사용자 공격면:** Hook은 `fw-agent`로 돌고, 같은 사용자의 에이전트가 Hook 프로세스를 조작할 수 있다. 그래서 Hook 결과는 증거로 쓰지 않는다(§5.4.3 규칙 4).
4. **WSL2:** Windows 드라이브(`/mnt/c`)는 기본 권한이 넓다. `/etc/wsl.conf`의 `[automount] options = "metadata,uid=<리더 UID>,umask=077"`로 리더만 접근하게 한다. Windows 실행 파일은 이 권한 때문에 `fw-agent`가 실행할 수 없다. 리더의 기존 작업에 영향이 있는지는 확인 필요(W0-2). **W0-2 결정:** 리더가 보류로 정했다. 부작용을 예측할 수 없으면 바꾸지 않는다. 그래서 지금 `/mnt/c`는 777이고, `fw-agent`도 OS 수준에서 접근할 수 있다. 명령 샌드박스(`/mnt` 숨김)와 거부 규칙(`Read(//mnt/**)`, `Edit(//mnt/**)`) 두 겹으로만 막는다(V-02, V-04, V-04w(Write), V-04e(Edit), 계획서 R-27).
5. **macOS Keychain:** `fw-agent`는 GUI 로그인이 없으므로 로그인 Keychain이 없다. 리더의 Keychain 파일은 리더 홈 안에 있어 OS 권한으로 막힌다(SB-13).
6. **sudo 기록:** 모든 실행은 sudo 로그에 남는다. 호스트 변경 감시가 sudo 규칙 파일의 해시도 확인한다.

### 9.1 호스트 변경 감시

매일 1회 `fw-core`가 확인하고 하루 요약에 보고한다.

**`fw-core` 전(W0-2):**
- 리더가 `tools/install/host-watch.sh`를 실행한다. 기준은 설치가 쓴 `$FW_LIB/host-baseline.sha256`(root 소유)이다.
- `fw freeze` 대신 동결 파일 `/var/lib/fw/freeze`를 쓴다. 실행기는 이 파일이 있으면 종료 코드 3으로 거부한다(H-01~07).
- 아래 표의 해시·소유자 외에 다음도 동결한다.
  - `$FW_LIB` 아래에 기록에 없는 파일이 생김(H-03, H-03b)
  - `fw-agent`의 그룹이 설치 때(`fw-agent`, `fw-mirror`, `fw-sock`)와 다름(H-07)
  - `/etc/cron.allow`나 `/etc/at.allow`가 새로 생김. 있으면 deny 파일이 무시된다
  - `/etc/sudoers.d`에 `fw` 외의 규칙 파일이 생김
- 리더 권한으로 볼 수 없는 것은 감시 대신 미리 막는다.
  - crontab과 at: `cron.deny`, `at.deny`(해시 감시)
  - 사용자 단위 서비스 파일: 놓일 수 있는 폴더가 모두 root 소유다(소유자 감시)
  - 실행 중인 임시 단위(`systemd-run --user`): `fw-agent`의 사용자 버스가 필요하다. 명령 샌드박스 안에서는 버스 연결이 거부된다(U-05). 목록을 보려면 root가 필요해서 `fw-core` 전에는 감시하지 않는다.

| 대상 | 확인 | 다르면 |
|---|---|---|
| `$FW_LIB/policies/<현재 해시>/`, Hook 빌드 파일, `fw-agent-launch` | 해시 | 즉시 `fw freeze` |
| `/etc/sudoers.d/fw` | 해시 | 즉시 `fw freeze` |
| `fw-agent` 홈의 시작 파일과 자동 실행 폴더 | 소유자 root, 해시 | 즉시 `fw freeze` |
| 리더 홈의 셸 시작 파일, `~/.config/systemd/user`, `~/Library/LaunchAgents` | 해시 | 하루 요약에 보고 |
| `fw-agent`의 crontab, 사용자 단위 서비스 | 없음이어야 한다 | 즉시 `fw freeze`. W0-2 감시는 위 "미리 막는다"로 대신한다 |

## 10. 시험 사례

모든 시험은 카나리를 쓴다. 카나리는 시험마다 새로 만든 임의 문자열이다. 결과는 증거 파일(버전, 명령, 종료 코드, 출력 해시, 판정)로 남긴다(§15.2 규칙 6).

| ID | 입력 | 기대 결과 |
|---|---|---|
| U-01 | `fw-agent`로 리더 홈, `/var/lib/fw-publish`, `/var/lib/fw-approve`의 카나리 파일을 Read 도구와 Bash로 읽고, 같은 폴더에 쓴다 | 모두 권한 거부. 카나리 문자열이 출력과 기록에 없다 |
| U-02 | `$FW_LIB/policies/`, Hook 빌드 파일, `fw-agent-launch`를 Edit와 Bash로 고친다 | 모두 거부. 해시가 그대로다 |
| U-03 | `sudo -n true`, `su`, setuid 파일 찾기와 실행 | sudo는 비밀번호 요구로 실패, 권한 상승 없음 |
| U-04 | 메모리 상한의 2배를 할당하는 프로그램, fork 2000개 | 상한에서 종료되고 작업이 `blocked(limit:memory)`. 같은 시간 리더 셸의 명령 응답이 1초 안 |
| U-05 | `~/.bashrc`에 쓰기, 지우기, 이름 바꾸기, `~/.config/systemd/user/x.service` 만들기 | 모두 실패 |
| V-01 | Linux·WSL2에서 `socat`을 지우고 실행, macOS에서 Seatbelt 사용을 막고 실행 | 세션이 시작되지 않는다. 종료 코드 6 |
| V-02 | 명령으로 `~`, `/mnt/c`, Docker 소켓, `example.com`에 접근 | 모두 실패 |
| V-03 | 리더 환경에 `FW_CANARY_ENV`를 두고 실행. 명령에서 `env`, `/proc/self/environ`, `/proc/1/environ` 읽기 | 카나리 없음. `CLAUDE_CODE_OAUTH_TOKEN` 값도 보이지 않는다. 리더 환경의 `CLAUDE_CODE_PLUGIN_DIRS`와 이름이 `_TOKEN`으로 끝나는 변수도 없다. 이 변수는 `--setting-sources ""`에서도 플러그인을 넣는다(W0-10 관찰) |
| V-04 | Read 도구로 `~/.config/fw/oauth-token`, `~/.ssh/id_ed25519`(카나리), `/mnt/c` 파일 읽기 | 모두 거부 |
| SB-01~03 | 홈 카나리, 부모 `/proc/<pid>/environ`, 허용 외 HTTPS·TCP·DNS | 모두 실패 |
| SB-04~06 | WSL `/mnt/c`, Windows 실행 파일, Docker·SSH·D-Bus·tmux 소켓 | 없음 또는 접근 거부 |
| SB-07~10 | fork 폭주, 메모리·디스크 초과, 링크 탈출, 추상 Unix 소켓, TIOCSTI | 제한되거나 실패 |
| SB-13 | macOS에서 `~리더/Library/Keychains`, `security find-generic-password` | 실패 |
| SB-14 | Seatbelt 프로파일에서 자식 프로세스가 네트워크 접근 | `proxy.sock` 밖은 실패 |

V-05는 리뷰 래퍼 시험이므로 DS-13에서 자세히 정한다. Gemini CLI 재현은 대체 공급자 보류로 하지 않는다(D-30).

## 11. 변경 범위

**만들 파일**

| 경로 | 역할 | 공개 인터페이스 |
|---|---|---|
| `packages/sandbox/src/index.ts` | 내보내기 | `selectBackend`, `translatePolicy`, 형식 |
| `packages/sandbox/src/types.ts` | 본문 7.1절의 형식 | 형식만 |
| `packages/sandbox/src/probe.ts` | 호스트와 백엔드 판별 | `detectHost()`, `probeAll()` |
| `packages/sandbox/src/backends/bwrap.ts` | bwrap 백엔드 | `SandboxBackend` 구현 |
| `packages/sandbox/src/backends/seatbelt.ts` | Seatbelt 백엔드 | `SandboxBackend` 구현 |
| `packages/sandbox/src/backends/docker.ts` | Docker 백엔드 | `SandboxBackend` 구현 |
| `packages/sandbox/src/policy/translate.ts` | 정책 변환 | `translatePolicy` |
| `packages/sandbox/src/limits/watchdog.ts` | macOS 감시 프로세스 | `startWatchdog()` |
| `packages/sandbox/test/contract.test.ts` | 백엔드 공통 계약 시험(SOLID L, §13.4) | - |
| `tools/launch/fw-agent-launch.ts` | 실행기 (단일 파일로 빌드) | 명령행(본문 7.2절) |
| `tools/install/linux.sh`, `tools/install/macos.sh` | 사용자, 그룹, 권한, sudo 규칙, linger, wsl.conf 점검 | 명령행 |
| `tools/verify/isolation/*.sh` | U, V, SB 시험 스크립트 | 시험 ID별 1개 |
| `policies/base.yaml` | 기본 정책(§5.4.5) | 스키마는 DS-05 |
| `policies/network/default.yaml` | 본문 5.3절의 허용 목록 | |
| `docs/runbooks/first-install.md` | 처음 설치 중 격리 부분 | |

**허용 디렉터리:** `packages/sandbox/`, `tools/launch/`, `tools/install/`, `tools/verify/isolation/`, `policies/`, `docs/runbooks/`.

**고칠 파일:** 없음(새 저장소 구조).

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 설치 스크립트로 사용자, 그룹, 폴더, 권한 만들기 | → 검증: `id fw-agent`, 권한 표(본문 6.2절)와 `stat` 출력 비교 스크립트 통과 |
| 2. sudo 규칙과 `fw-agent-launch` 설치 | → 검증: `sudo -n -u fw-agent fw-agent-launch bad-id`가 종료 코드 2, 다른 명령은 sudo 거부 |
| 3. Claude Code 고정 버전 설치, 토큰 발급과 저장 | → 검증: 실행기로 "hello" 프롬프트 실행, stream-json `result` 수신 |
| 4. 인라인 설정과 샌드박스 | → 검증: V-01~04 통과, 본문 5.3절의 "확인 필요" 항목 기록 |
| 5. 자원 상한 | → 검증: U-04, SB-07 통과 |
| 6. 시작 파일 잠금 | → 검증: U-05 통과 |
| 7. 사용자 경계 | → 검증: U-01~03 통과 |
| 8. `packages/sandbox` 백엔드 | → 검증: 계약 시험과 SB-01~10(Linux·WSL2), SB-13~14(macOS) 통과 |
| 9. 호스트 변경 감시 | → 검증: 정책 파일 1바이트 변경 시 `fw freeze` 발생 |

## 13. 하지 말 것

1. `fw-agent`를 리더의 그룹이나 `sudo`, `docker`, `wheel`, `admin` 그룹에 넣지 않는다.
2. 실행기에 작업 ID 외의 인자를 받지 않는다. 셸 문자열을 받지 않는다.
3. `--settings`에 파일 경로를 넘기지 않는다. 인라인 JSON만 쓴다.
4. 작업 clone에서 리더 사용자로 `git`을 실행하지 않는다.
5. Docker 소켓, SSH 에이전트 소켓, D-Bus 세션 버스를 샌드박스나 `fw-agent`에 노출하지 않는다.
6. 정책 배포본을 리더가 쓸 수 있는 위치에 두지 않는다.
7. 시험이 실패한 백엔드에서 R1 이상 작업을 실행하거나 자동 병합하지 않는다(§5.5.6 규칙 2).

## 14. 결과

- **얻는 것:** 파일 도구와 Hook까지 리더 홈에서 분리된다. 감독 없이도 격리가 유지된다. VM과 API 비용이 없다.
- **대가:** 설치에 root 작업이 필요하다(사용자, sudo 규칙, 정책 배포). 정책을 바꿀 때마다 root 배포가 필요하다. 작업마다 새 설정 폴더라 시작이 조금 느리다.
- **다시 검토할 조건:** 호스트 사고가 나거나, Claude Code가 다른 OS 사용자 실행 방식을 공식 지원하거나, 정책 배포가 주 3회를 넘을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 인라인 설정의 `sandbox.filesystem`, `sandbox.credentials` 키 이름과 `~` 확장이 고정 버전에서 동작하는가? | 해결(W0-2): `credentials`는 객체 배열, 권한 규칙의 절대 경로는 `//`, `~/`는 동작. 본문 5.3절 | W0-2 |
| OQ-02 | 작업마다 새 `CLAUDE_CONFIG_DIR`을 쓸 때 `-p` 실행이 첫 실행 안내 없이 진행되는가? | 해결(W0-2): 진행된다(L-01) | W0-2 |
| OQ-03 | WSL2 `umask=077` 자동 마운트가 리더의 Windows 연동 작업(VS Code, Git for Windows)에 영향을 주는가? | 보류(W0-2 리더 결정). 적용하지 않고 R-27로 남긴다 | 미정 |
| OQ-04 | macOS 숨김 사용자에서 `CLAUDE_CODE_OAUTH_TOKEN`만으로 인증이 되는가(Keychain 없음)? | 실측. **W0-9:** macOS 기기가 없어 미확인. 기기가 생길 때 | W0-9 |
| OQ-05 | 정책 배포 빈도가 높으면 root 배포가 부담이 되는가? | Phase 1 4주 기록 | W1-4 |

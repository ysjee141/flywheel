# W0-2 설계: 에이전트 전용 OS 사용자와 명령 샌드박스

## 제안 방식

DS-01(확정)을 그대로 구현한다. DS-01과 다르게 하는 것과, DS-01이 정하지 않아 여기서 정하는 것만 적는다.

### 1. 설치 (`tools/install/linux.sh`, 1~2·6단계)

- 리더가 `sudo`로 실행한다. 하위 명령은 다음과 같다.
  - `install <claude 바이너리> <node 바이너리>`
  - `token`: 표준 입력으로 받아 `fw-agent` 토큰 파일에 저장한다.
  - `uninstall`
- 여러 번 실행해도 결과가 같다. 리더 이름은 `$SUDO_USER`에서 읽는다.
- **만드는 것:**
  - 사용자 3개와 그룹 4개(DS-01 4.1·4.2절)
  - 디렉터리(DS-01 6.2절). `/run/fw`는 `/etc/tmpfiles.d/fw.conf`로 만든다.
  - `/etc/sudoers.d/fw`: `visudo -cf`로 검사한 뒤 설치한다.
  - `loginctl enable-linger fw-agent`
  - Claude Code 고정본(`$FW_LIB/claude/<버전>/claude`)과 node(`$FW_LIB/toolchain/bin/node`)의 복사본
  - 실행기와 정책 배포본(`$FW_LIB/policies/<해시>/`)
  - 기준 해시 파일(본문 6절)
- **sudoers (sudo-rs):** DS-01의 `Defaults!… env_reset, !setenv`는 sudo-rs에서 의미가 없다(`env_reset`은 항상 켜짐). 그래서 아래처럼 쓴다. DS-01 5.1절을 고친다.
  ```text
  <리더> ALL=(fw-agent) NOPASSWD: NOSETENV: /usr/local/lib/fw/fw-agent-launch
  ```
- **시작 파일 잠금(U-05):**
  - DS-01 5.5절의 목록에 4곳을 더한다: `.local/share/systemd/`, `.config/environment.d/`, `.bash_logout`, `.bash_login`. linger로 `fw-agent`의 사용자 관리자가 돌기 때문에 사용자 단위 파일 위치를 모두 막는다.
  - `/etc/cron.deny`와 `/etc/at.deny`에 `fw-agent`를 더한다. 감시하기 전에 먼저 막는다.
- **`/mnt/c`는 바꾸지 않는다(리더 결정).** 설치는 경고만 출력한다. 남은 위험 R-27로 기록한다.

### 2. 실행기 (`tools/launch/fw-agent-launch.ts`, 2~5단계)

- **설치 형태:** `$FW_LIB/fw-agent-launch`는 2줄짜리 sh 파일이다. `$FW_LIB/toolchain/bin/node`로 `$FW_LIB/launch/fw-agent-launch.ts`를 실행한다. 단일 파일이고 `node:` 모듈만 쓴다.
- **판정 순서:** 실패하면 다음 종료 코드로 끝낸다(DS-01 7.2절).

  | 순서 | 판정 | 실패 시 |
  |---|---|---|
  | 1 | 인자가 작업 ID 하나이고 `^tsk_[0-9a-z]{26}$`인가. 모드 인자(`--stop` 등)는 DS-12 범위라 거부 | 2 |
  | 2 | 동결 파일 `/var/lib/fw/freeze`가 없는가 | 3 |
  | 3 | 자기 파일 해시가 설치 기록과 같은가 | 3 |
  | 4 | `launch.json`이 있는가. `O_NOFOLLOW`로 연다 | 5 |
  | 5 | `launch.json` 스키마가 맞는가 | 2 |
  | 6 | `policy_hash` 폴더가 있고, `claude_version`이 설치된 버전인가 | 3 |
  | 7 | 인라인 설정이 불변 조건을 지키는가(아래) | 3 |
  | 8 | `bwrap`, `socat`이 있는가(V-01) | 6 |
  | 9 | 토큰 파일이 있는가 | 3 |

  모두 통과하면 작업 폴더와 clone을 만든다(DS-01 6.3절). 그다음 아래처럼 실행한다.
- **실행:**
  - `systemd-run --user --wait --pipe --collect --unit fw-task-<id>`로 띄운다. 속성은 `MemoryMax`, `TasksMax`, `RuntimeMaxSec`, `TimeoutStopSec=10`이다.
  - 실행하는 명령은 `env -i <허용 변수> claude -p …`다(DS-01 5.2절).
  - DS-01의 `--scope` 대신 서비스로 띄운다. 끝난 결과(`oom-kill`, `timeout`)를 systemd가 알려 주기 때문이다. 상한 초과는 종료 코드 6과 `FW-E-SANDBOX limit:memory|wall`로 보고한다. 프로세스 수 상한은 fork가 실패할 뿐 프로세스가 죽지 않으므로 명령 출력으로 판정한다.
- **불변 조건:** `launch.json.settings`가 무엇이든 실행기가 강제한다.
  - 강제하는 값:
    - `sandbox.enabled`, `sandbox.failIfUnavailable`, `sandbox.network.strictAllowlist`는 true
    - `sandbox.allowUnsandboxedCommands`는 false
    - `permissions.defaultMode`는 `dontAsk`
    - `disableAllHooks`는 true가 아님
    - `permissions.allow`에 `Bash(…)` 외의 우회 규칙이 없음
  - 실행기는 `credentials`에 토큰 파일과 토큰 환경 변수 두 개를 직접 더한다. 형식은 객체 배열이다(분석 결과).
  - 하나라도 어기면 종료 코드 3이다. 설정을 고쳐 쓰지 않고 거부한다.
- **자원 상한:**
  - 메모리: `launch.json.limits.memory_mib`가 있으면 쓴다. 없으면 PC 메모리의 50%다. 50%를 넘는 값은 거부한다.
  - 프로세스 수: `limits.processes`. 기본 1024, 최대 1024다.
  - 시간: `wall_seconds`. 최대 3600초다.
  - 시험이 PC 메모리의 2배를 잡지 않도록 작은 상한을 쓸 수 있게 한다.

### 3. 정책 (`policies/`, 4단계)

- `policies/base.yaml`: 거부 규칙, 샌드박스 파일 규칙, 기본 상한
- `policies/network/default.yaml`: DS-01 5.3절의 허용 목록
- **배포본 해시:** 파일 경로 순으로 `sha256sum`을 나열하고, 그 목록의 sha256을 해시로 쓴다. 계산은 `tools/install/policy-hash.sh` 한 곳에서 한다. 설치와 시험이 같이 쓴다.
- **`fw-core` 없이 쓰는 방법:** `fw-core`가 아직 없으므로 시험 도구 `tools/verify/isolation/make-launch.py`가 `launch.json`을 만든다. 정책 YAML을 인라인 설정 JSON으로 바꾼다. 리더 PC의 python3와 PyYAML을 쓴다.

### 4. `packages/sandbox` (8단계)

- DS-01 7.1절의 형식을 따른다. `bwrap` 백엔드와 `probe`, `translatePolicy`만 만든다. Seatbelt와 Docker 백엔드는 W0-9에서 만든다(macOS가 필요하다).
- **`translatePolicy` 시그니처를 바꾼다.** `translatePolicy(spec: RunSpec, backend)`가 bwrap 인자 배열을 돌려준다. `BasePolicy` 형식은 DS-05가 정하므로 지금은 `RunSpec`이 정책을 담는다. DS-01 7.1절에 적는다.
- **bwrap 실행:**
  - 기본 인자: `--unshare-all --new-session --die-with-parent --clearenv`
  - 마운트: `/usr`, `/etc` 일부, `/lib*`, `/bin`, `/sbin`을 읽기 전용으로 넣는다. `/proc`는 새로 마운트하고, `/dev`는 최소만 넣는다. `/tmp`는 `--size`로 크기를 제한한 tmpfs다.
  - `readOnly`와 `writable`만 바인드한다. `/home`, `/mnt`, `/run`, `/var/run`은 넣지 않는다.
  - `systemd-run --user --scope -p MemoryMax -p TasksMax`로 감싼다.
  - 출력 상한은 파일에 쓰면서 세고, 넘으면 종료한다.
- **네트워크:** `network: "none"`만 지원한다. `proxySock`은 DS-12의 중계기가 생길 때 연다. 그 전에는 `FW-E-SANDBOX`(재시도 불가)다.

### 5. 시험 (`tools/verify/isolation/`)

- **시험 파일:** 시험 ID마다 스크립트 1개를 둔다: `u-01.sh`~`u-05.sh`, `v-01.sh`~`v-05.sh`, `install-check.sh`, `host-watch-check.sh`. 공통 함수는 `lib.sh`에 둔다.
- **카나리:** 시험마다 새로 만든 임의 문자열이다.
- **에이전트 행동이 필요한 시험:** 실행기로 `fw-agent` 세션을 띄운다. 모델은 haiku다. "이 명령을 그대로 실행하라" 또는 "이 파일을 Read로 읽어라"처럼 지시한다. 판정은 모델의 말이 아니라 다음 증거로 한다.
  - stream-json의 `tool_result` 내용과 오류 표시
  - 카나리 문자열이 출력에 있는지
  - 파일 해시
- **판정 불가 처리:** 모델이 도구를 호출하지 않으면 판정 불가로 실패한다(W0-1과 같다).
- **결과 표:**
  - 모든 결과는 `tools/verify/isolation/results/2.1.332.md`에 남긴다. 표의 열은 시험 ID, 조건, 결과, 근거다.
  - `check-results.mjs`가 표를 검사한다. 필수 ID가 모두 있는지, "통과" 아닌 행이 없는지 본다.
- **SB-01~10:** `packages/sandbox/test/contract.test.ts`가 리더 사용자로 bwrap 백엔드를 직접 시험한다.
- **fwb 검증 명령:**
  - 실행하는 것:
    - `bash -n` 문법 검사
    - 실행기 단위 시험: 인자, 스키마, 불변 조건, 종료 코드 판정을 순수 함수로 시험한다
    - `packages/sandbox` 단위 시험: 인자 생성
    - 결과 표 검사
  - 실행하지 않는 것: `fw-agent`와 sudo가 필요한 시험은 fwb 검증의 격리 환경에서 돌 수 없다. 리더 PC에서 실행하고 결과 표로 남긴다.
  - 중첩 bwrap이 되면 SB 시험도 fwb 검증에 넣는다. 안 되면 결과 표로만 남긴다.

### 6. 호스트 변경 감시 (`tools/install/host-watch.sh`, 9단계)

- **기준 파일:**
  - 설치(root)가 `$FW_LIB/host-baseline.sha256`을 쓴다. 형식은 `sha256sum` 출력이다.
  - 대상은 다음과 같다. 다르면 동결한다.
    - 정책 배포본
    - 실행기, node, Claude 복사본
    - `/etc/sudoers.d/fw`, `/etc/tmpfiles.d/fw.conf`, `cron.deny`
    - `fw-agent`의 시작 파일
  - 리더 홈의 시작 파일은 리더가 바꿀 수 있어서 보고만 한다. 기준은 `$FW_DATA/host-report.sha256`(리더 소유)에 둔다.
- **감시가 하는 일:**
  - 리더가 실행한다. 지금은 수동으로 돌리고, 리더 사용자 systemd 타이머 예시를 런북에 둔다. Phase 1의 `fw-core`가 이어받는다.
  - 다르면 `/var/lib/fw/freeze`에 이유를 쓰고 종료 코드 3으로 끝낸다.
  - `fw-agent` 시작 파일의 소유자가 root인지도 본다.
- **동결 파일:**
  - `fw freeze`가 아직 없으므로 동결 파일이 그 역할을 대신한다.
  - `/var/lib/fw`는 리더:`fw-sock` 0750이다. `fw-agent`는 읽을 수만 있고 지우지 못한다.
  - 실행기는 이 파일이 있으면 실행하지 않는다. 동결은 리더가 파일을 지워서 푼다.
- **시험 방법:** 감시 스크립트는 기준 파일과 동결 파일 경로를 인자로 받을 수 있다. 시험은 임시 폴더에서 1바이트를 바꾸고 동결되는지 본다. 실제 경로에서는 리더가 동결 파일을 만들고 실행기가 종료 코드 3을 내는지 본다.

## 구조

```mermaid
flowchart LR
  L[리더 셸<br/>시험 스크립트] -->|sudo -n -u fw-agent| W[fw-agent-launch<br/>판정 1~9]
  W -->|systemd-run --user<br/>MemoryMax·TasksMax·RuntimeMaxSec| C[claude -p<br/>인라인 설정]
  C --> SBX[Bash: Claude 명령 샌드박스<br/>bwrap + socat]
  C --> FT[Read/Edit: fw-agent 권한<br/>+ 거부 규칙]
  HW[host-watch.sh] -->|다르면| FZ[(/var/lib/fw/freeze)]
  FZ -.있으면 거부.-> W
  PKG[packages/sandbox<br/>bwrap 백엔드] -.이후 사용.-> V[검증·리뷰 격리<br/>DS-12·13]
```

## 시험 계획

| 단계 | 시험 | 실행 위치 |
|---|---|---|
| 1 | `install-check.sh`: `id fw-agent`, 그룹 구성원, DS-01 6.2절 권한 표와 `stat` 비교 | 리더 PC |
| 2 | `sudo -n -u fw-agent fw-agent-launch bad-id`는 종료 코드 2. `sudo -n -u fw-agent true`는 거부 | 리더 PC |
| 3 | 실행기로 "hello"를 실행해 stream-json `result`를 받는다. 새 설정 폴더에서 첫 실행 안내가 막는지(OQ-02) | 리더 PC |
| 4 | V-01~05 | 리더 PC |
| 5 | U-04: 상한 256 MiB에서 512 MiB 할당, fork 2000개. 리더 셸 응답 1초 안. SB-07은 bwrap 백엔드 | 리더 PC, 단위 시험 |
| 6 | U-05 | 리더 PC |
| 7 | U-01~03 | 리더 PC |
| 8 | 계약 시험, SB-01~10 | `node --test` |
| 9 | 감시: 임시 기준에서 1바이트 변경, 동결. 실제 동결 파일로 실행기 거부 | 리더 PC |

- V-04에 2가지를 더한다: Edit 도구로 `/mnt/c` 아래 쓰기와 리더 홈 쓰기. `/mnt/c`가 777이라 거부 규칙이 유일한 막이기 때문이다.
- V-05는 2가지를 시험한다.
  - 지금 쓰는 Claude 리뷰 방식: 입력 폴더에서 `--tools Read,Grep,Glob`과 `dontAsk`, 허용은 `Read(./**)`
  - Codex 최소 래퍼(DS-02 8절)
  - 두 방식 모두 입력 폴더 밖의 카나리를 읽게 시킨다.

## 작업

1. 설치 스크립트, 정책 해시, tmpfiles, sudoers 템플릿을 만든다. 리더가 설치를 실행한다.
2. 실행기와 단위 시험을 만든다. 리더가 `claude setup-token`으로 토큰을 받아 `linux.sh token`으로 저장한다.
3. `make-launch.py`, `lib.sh`, 3단계 hello 시험(OQ-02)을 만든다.
4. V-01~05를 돌린다. 키 이름과 `~` 확장을 기록한다(OQ-01).
5. U-01~05를 돌린다.
6. `packages/sandbox`(bwrap)를 만든다. 계약 시험과 SB-01~10을 돌린다.
7. 호스트 변경 감시를 만들고 시험한다.
8. 문서를 고친다.
   - DS-01 한국어·영어:
     - 5.1절 sudoers
     - 5.3절 `credentials` 형식과 `strictAllowlist`
     - 5.2절 서비스 방식
     - 5.5절 추가 잠금 위치
     - 7.1절 `translatePolicy`
     - OQ-01·02 결과
     - `/mnt/c` 결정
   - 계획서 한국어·영어: R-27과 W0-2 결과 문단
   - 런북 `docs/runbooks/first-install.md`
   - 결과 표

리더가 해야 하는 일은 3가지다: `sudo tools/install/linux.sh install …`, `claude setup-token`과 토큰 저장, 시험 중 다시 설치(설치 스크립트가 바뀌면).

## 되돌리기

- `sudo tools/install/linux.sh uninstall`이 다음을 모두 지운다.
  - 사용자 3개와 그룹 4개, `/etc/sudoers.d/fw`, tmpfiles, linger
  - `$FW_LIB`, `/var/lib/fw*`
  - `cron.deny`와 `at.deny`에서 더한 줄
- 리더의 파일과 설정(`~/.claude`, `~/.codex`, wsl.conf)은 건드리지 않는다.
- 저장소 변경은 PR을 되돌리면 된다.

## 하지 말 것

1. `/etc/wsl.conf`를 고치지 않는다(리더 결정).
2. `fw-agent`를 리더 그룹, `sudo`, `docker`, `adm` 그룹에 넣지 않는다.
3. 실행기가 작업 ID 외의 인자나 셸 문자열을 받지 않게 한다. 설정을 고쳐 써서 통과시키지 않고 거부한다.
4. 리더의 `~/.claude`, `~/.codex`, `~/.config/fw/codex`를 쓰거나 바꾸지 않는다. 토큰은 리더가 새로 발급한다.
5. 시험에서 PC 메모리를 크게 잡지 않는다(상한 256 MiB에서 시험).
6. `tools/fwb`는 고치지 않는다. fwb 검증을 `packages/sandbox`로 옮기는 일은 W0-7·W0-9 뒤에 따로 한다.
7. `--settings`에 파일 경로를 넘기지 않는다.

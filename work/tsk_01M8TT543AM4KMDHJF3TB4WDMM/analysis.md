# W0-2 분석: 에이전트 전용 OS 사용자와 명령 샌드박스

## 소개

DS-01(확정)을 리더 PC(WSL2)에 처음 구현한다. 리더 결정(2026-12-02):

- 범위는 DS-01 12절 1~9단계 전부다.
- 위험 등급은 R2다. 그래서 설계 확인과 두 공급자 리뷰를 받는다.
- `/etc/wsl.conf`의 `umask=077`은 보류한다. 부작용을 예측할 수 없으면 바꾸지 않는다.

통과 조건은 부록 F.2의 V-01~05, U-01~05다. 9단계를 모두 하므로 SB-01~10과 계약 시험도 더한다.

## 기존 방식

- **에이전트를 리더 사용자로 실행한다.** 지금 `fw-agent` 사용자는 없다. Claude Code는 리더 홈에서 리더 권한으로 돈다.
- **샌드박스는 fwb 검증에만 있다.** fwb 검증(DS-02)이 bwrap을 직접 호출한다(`tools/fwb/src/verify.ts`). `packages/sandbox`는 없다.
- **설치 스크립트, 실행기, 정책 배포본이 없다.**

### 리더 PC 사실 (2026-12-02 확인)

| 항목 | 값 | 영향 |
|---|---|---|
| OS | Ubuntu 26.04.1 (WSL2), systemd 259 동작 중 | `systemd-run --user --scope` 사용 가능. linger 필요 |
| sudo | **sudo-rs 0.2.13** | `env_reset`은 끌 수 없다(항상 켜짐). `Defaults!cmd env_reset, !setenv`도 문법은 통과한다. 명령별 환경 설정 금지는 `NOSETENV:` 태그로 쓴다 |
| bwrap, socat | 0.11.1, 있음 | Claude Code 명령 샌드박스 조건 충족 |
| node | `~/.nvm/.../v26.10.0` | 리더 홈(0750) 안이라 `fw-agent`가 실행할 수 없다. 설치 때 `$FW_LIB/toolchain/bin/node`로 복사한다 |
| Claude Code | `~/.local/share/claude/versions/2.1.332` | 리더 홈 안이다. 설치 때 `$FW_LIB/claude/2.1.332/claude`로 복사한다 |
| `/mnt/c` | 9p, `uid=1000`, 모드 777 | **`fw-agent`도 OS 수준에서 읽고 쓸 수 있다.** 리더 결정으로 wsl.conf는 그대로 둔다. 명령 샌드박스 `denyRead`와 Read·Edit 거부 규칙 두 겹으로만 막는다 |
| Docker 소켓 | `root:docker 0660`, 리더는 docker 그룹 | `fw-agent`는 docker 그룹에 넣지 않는다 |
| 리더 홈 | 0750 `ysjee:ysjee` | `fw-agent`는 리더 그룹이 아니므로 접근 불가 |
| TIOCSTI | `dev.tty.legacy_tiocsti=0` | 커널이 이미 막는다. bwrap `--new-session`도 더한다 |
| root 권한 | 에이전트(나)는 sudo 비밀번호가 없다 | 설치와 토큰 저장은 리더가 `sudo`로 실행한다 |

### Claude Code 2.1.332 설정 스키마 (바이너리 안 스키마에서 확인, DS-01 OQ-01)

- `sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands`: DS-01과 같다.
- `sandbox.filesystem`의 `allowWrite`, `denyWrite`, `denyRead`, `allowRead`: DS-01과 같다. `denyRead`에는 Read 거부 규칙이 합쳐진다.
- `sandbox.network.allowedDomains`: 같다. `strictAllowlist: true`를 더해야 목록 밖 호스트를 묻지 않고 거부한다. `-p`의 `dontAsk`에서도 결정적으로 거부하기 위해서다.
- **`sandbox.credentials`는 DS-01과 다르다.** 문자열 배열이 아니라 객체 배열이다.
  - `files: [{ path, mode: "deny"|"mask" }]`
  - `envVars: [{ name, mode: "deny"|"mask" }]`
  - DS-01 5.3절의 예시를 고친다.
- `~` 확장과 상대 경로의 실제 동작은 아직 실측하지 않았다. V-02, V-04에서 확인한다.

## 모르는 것

1. 작업마다 새로 만든 `CLAUDE_CONFIG_DIR`에서 `-p`가 첫 실행 안내 없이 도는가(DS-01 OQ-02)? 실측으로 확인한다.
2. `CLAUDE_CODE_OAUTH_TOKEN`만으로 `fw-agent`가 인증되는가? 리더가 `claude setup-token`으로 발급해야 한다.
3. `fw-agent`의 `systemd-run --user`가 sudo 아래에서 동작하는가? linger, `XDG_RUNTIME_DIR`, 사용자 버스가 필요하다.
4. Claude Code 명령 샌드박스 안의 프로세스도 바깥 scope의 cgroup 상한(MemoryMax, TasksMax)을 받는가? 받을 것으로 예상하지만 U-04로 확인한다.
5. `/mnt/c`가 777이면 Edit·Write 도구는 OS 권한으로 막히지 않는다. 거부 규칙 `Edit(/mnt/**)`가 실제로 막는지 실측해야 한다(V-04 확장).
6. 호스트 변경 감시(9단계)는 `fw-core`와 `fw freeze`가 아직 없다. 감시 결과를 무엇으로 강제할지 정해야 한다. 설계에서 "동결 파일을 실행기가 읽는다"로 정한다.
7. 리뷰 도구(V-05): 리뷰 래퍼(DS-13)는 W0-7 범위다. W0-2는 지금 쓰는 Claude 리뷰 방식(`--tools Read,Grep,Glob`)과 Codex 최소 래퍼를 시험한다.

## 참고

- DS-01 실행 격리(전체), DS-02 7절(검증 격리), DS-13(리뷰 래퍼), 계획서 §5.4.5, §5.5, 부록 E.3, E.5
- W0-10 기록: `--setting-sources ""`에서도 `CLAUDE_CODE_PLUGIN_DIRS`가 플러그인을 넣는다(V-03 대상)
- W0-1 결과: `--settings` 파일 제자리 수정은 ConfigChange로 탐지되지 않는다. DS-01은 인라인 JSON만 쓰므로 해당 없다(본문 13절 규칙 3)
- sudo-rs 문서: `man sudoers`(env_reset은 끌 수 없음)

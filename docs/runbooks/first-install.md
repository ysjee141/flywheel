# 처음 설치: 실행 격리 (Linux, WSL2)

DS-01의 격리 부분을 리더 PC에 설치하는 순서다. 계획서 §8.1 "처음 설치"의 두 번째 단계(샌드박스 확인)까지 다룬다. macOS는 W0-9에서 더한다.

## 준비

| 확인 | 명령 | 기대 |
|---|---|---|
| systemd 동작 | `ps -p 1 -o comm=` | `systemd`. WSL2는 `/etc/wsl.conf`에 `[boot] systemd=true` |
| bwrap, socat | `bwrap --version; command -v socat` | 둘 다 있음(`apt install bubblewrap socat`) |
| 고정 Claude Code | `ls ~/.local/share/claude/versions/` | 허용 버전 폴더(지금은 2.1.332) |
| node 24 이상 | `node --version` | v24 이상 |

## 1. 설치 (root)

```sh
cd ~/workspace/flywheel
sudo tools/install/linux.sh install ~/.local/share/claude/versions/2.1.332 "$(readlink -f "$(which node)")"
```

- **만드는 것:**
  - 사용자 `fw-agent`, `fw-publish`, `fw-approve`
  - 그룹 `fw-sock`, `fw-mirror`, `fw-approval`, `fw-exec`. 리더도 이 4개 그룹에 들어간다.
  - 폴더: `/usr/local/lib/fw`(실행기, node, Claude Code 복사본, 정책 배포본), `/var/lib/fw*`, `/run/fw`
  - `/etc/sudoers.d/fw`(1줄), `/etc/tmpfiles.d/fw.conf`
  - 그 밖: `fw-agent` linger, `cron.deny`·`at.deny`, 기준 해시
- `/etc/cron.allow`나 `/etc/at.allow`가 `fw-agent`를 담고 있으면 아무것도 만들기 전에 멈춘다. 그 줄을 지우고 다시 실행한다.
- 여러 번 실행해도 결과가 같다. **실행기나 정책을 바꾸면 다시 실행한다.** 실행기는 설치 때 기록한 해시와 다르면 실행을 거부한다.
- `/etc/wsl.conf`는 바꾸지 않는다. `/mnt/c`가 777이라는 경고가 나오면 정상이다(R-27).
- 끝나면 **새 터미널을 연다.** 그룹 가입은 새 셸부터 적용된다.

## 2. `fw-agent` 토큰 (root)

```sh
claude setup-token
```

브라우저 인증이 끝나면 `sk-ant-oat01-…` 값이 나온다. 그 값을 아래 명령의 입력란에만 붙여 넣는다. 화면에는 보이지 않는다.

```sh
sudo tools/install/linux.sh token
```

- 기대 출력: `token saved for fw-agent (108 characters)`처럼 글자 수가 나온다.
- 토큰 값을 채팅, 이슈, 로그에 붙이지 않는다. 붙였다면 claude.ai 설정의 Claude Code 항목에서 폐기하고 다시 발급한다.
- 토큰 유효 기간은 1년이다. 만료되면 이 절을 다시 한다.

## 3. 확인

1. 새 터미널에서 전체 시험을 돌린다. 15분쯤 걸리고, `fw-agent` 토큰으로 haiku 세션을 20여 번 실행한다.
   ```sh
   tools/verify/isolation/run-all.sh
   ```
2. 마지막 줄이 `N rows ok`면 통과다. 결과는 `tools/verify/isolation/results/<버전>.md`에 쓰인다.
3. 실패한 행이 있으면 그 시험 스크립트만 다시 돌려 근거를 본다. 예: `tools/verify/isolation/v-02.sh`

| 묶음 | 확인하는 것 |
|---|---|
| I-01~08 | 권한 표, 그룹, sudo 규칙, linger, cron 차단, cron.allow 사전 거부 |
| L-01~12 | 실행기의 hello 실행과 거부(잘못된 ID, 설정 위반, 정책 해시, 상징 링크, 동결), 토큰 파일(`launch.env`) 삭제 |
| V-01~05 | 샌드박스 없으면 시작 안 함, 홈·`/mnt`·소켓·외부망 차단, 환경 변수, 파일 도구, 리뷰 도구 |
| U-01~05 | 다른 사용자 파일, 정책·실행기 변경, 권한 상승, 자원 상한, 시작 파일 |
| C-00~05, SB-01~10 | `packages/sandbox` bwrap 백엔드 |
| H-01~09 | 호스트 변경 감시와 동결(새 파일, 그룹 변경, 새 cron.allow, 다른 sudoers 파일 포함) |

## 4. 호스트 변경 감시

`fw-core`가 생기기 전에는 리더가 돌린다.

```sh
tools/install/host-watch.sh
```

| 종료 코드 | 뜻 | 할 일 |
|---|---|---|
| 0 | 변경 없음 | 없음 |
| 2 | 확인 불가 | 설치 뒤 새 셸에서 다시 실행. `/etc/sudoers.d`를 읽을 수 없다고 나오면 그 폴더 권한을 확인한다 |
| 3 | 동결됨 | 아래 "동결 풀기" |

- 리더 셸 시작 파일의 변경은 보고만 한다. 동결하지 않는다.
- **매일 자동으로 돌리기(선택):** 리더 사용자 타이머를 쓴다.
  ```sh
  systemd-run --user --on-calendar=daily --unit=fw-host-watch "$PWD/tools/install/host-watch.sh"
  ```
  이 타이머는 재부팅 뒤에 사라진다. 계속 쓰려면 `~/.config/systemd/user/`에 단위 파일로 만든다.

### 동결 풀기

1. 이유를 읽는다: `cat /var/lib/fw/freeze`
2. 바뀐 파일이 정당한 변경인지 확인한다.
   - 정당한 변경: `git log`에 있는 병합에서 나온 것이고, 설치를 다시 실행했다.
   - 그 밖의 변경은 사고로 다룬다. 모든 작업을 멈추고 조사한다.
3. 정당한 변경이면 설치를 다시 실행해 기준을 새로 쓴 뒤, 동결 파일을 지운다: `rm /var/lib/fw/freeze`

## 되돌리기

```sh
sudo tools/install/linux.sh uninstall
```

- 지우는 것: 사용자 3개, 그룹, `/usr/local/lib/fw`, `/var/lib/fw*`, `/run/fw`, sudo 규칙, tmpfiles, linger, `cron.deny`·`at.deny`의 줄
- 지우지 않는 것: 리더의 `~/.claude`, `~/.codex`, `~/.config/fw`

## 알려진 사실

- **sudo-rs:** sudo가 sudo-rs라서 `NOSETENV:` 태그로 환경 변수 설정을 막는다.
- **`fw-agent` 홈:** root 소유다. `fw-agent`는 `.config/fw/`, `.cache/`, `work/`에만 쓴다.
- **그룹이 없는 셸:** 이 PC에는 `sg`와 `newgrp`가 없다. 설치 전에 연 셸이나 세션(예: 이미 떠 있는 Claude Code)은 새 그룹이 없다. 그래서 `/var/lib/fw-agent` 안을 볼 수 없다. 설치 확인(I)과 감시(H-06)는 새 터미널에서 돌린다.

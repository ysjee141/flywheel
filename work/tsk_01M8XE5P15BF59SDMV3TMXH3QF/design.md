# 설계: W0-2b

## 제안 방식

1. **신호 처리:** `fw-agent-launch.ts`에 `guardSecret(file)`을 둔다.
   - SIGINT, SIGTERM, SIGHUP 처리기를 단다. 처리기는 파일을 지우고 `128+신호 번호`로 끝낸다.
   - 해제 함수를 돌려준다. `main`은 파일을 쓰기 직전에 걸고, `finally`에서 파일을 지운 뒤 해제한다.
   - 세션 유닛은 지금처럼 신호를 따로 전달하지 않는다. 터미널 Ctrl-C는 같은 프로세스 그룹의 systemd-run도 받는다.
2. **남은 파일 정리:** `staleEnvFiles(workDir, now)`를 둔다.
   - `work/*/launch.env` 가운데 `lstat` 기준으로 5분보다 오래된 일반 파일과 상징 링크를 고른다.
   - `main`이 `gateChecks` 뒤, 새 파일을 쓰기 전에 지운다. 링크는 링크만 지운다.
3. **linux.sh:**
   - allow 파일 검사를 `check_allow_files [etc 폴더]`로 뺀다. `cmd_install`은 인자 확인 바로 뒤, `users_and_groups` 전에 부른다.
   - 파일 끝의 `case`는 직접 실행할 때만 돈다(`BASH_SOURCE` 확인). 그래서 시험이 source할 수 있다.
4. **host-watch.sh:** `--etc DIR` 옵션을 둔다. 기본은 `/etc`다. 5·6번 검사가 이 폴더를 본다.
5. **시험 행:**
   - I-08(install-check): 임시 폴더의 `cron.allow`가 fw-agent를 담으면 `check_allow_files`가 실패한다. 담지 않으면 통과한다.
   - L-12(launch-check): 실행기 단위 시험의 "launch.env" 묶음을 돌려 통과 수를 적는다(v-01과 같은 방식).
   - H-08, H-09(host-watch-check): 복사본 `etc`에 `cron.allow`가 새로 생기면 동결. `sudoers.d`에 다른 파일이 생기면 동결.
   - `check-results.mjs` REQUIRED에 넣는다.
6. **런북:** C-00~05, H-01~09, I-01~08, L-01~12로 고친다.

| 대안 | 고르지 않은 이유 |
|---|---|
| 유닛이 시작되면 바로 launch.env를 지움 | systemd-run 출력의 "Running as unit"이 환경 파일을 읽은 뒤라는 보장이 없다 |
| 시작 때 모든 launch.env를 지움 | 동시에 시작하는 다른 작업의 파일을 지울 수 있다 |
| 남은 파일을 유닛 상태로 판단 | 쓰기와 유닛 생성 사이에는 유닛이 없어 같은 경쟁이 있다 |

## 구조

- 실행기: 순수 함수 두 개를 추가하고 `main`에서 부른다. 새 의존성은 없다.
- 설치·감시 스크립트: 함수 하나와 옵션 하나를 추가한다. 기본 동작은 같다.

## 시험 계획

| ID | 내용 | 어디서 |
|---|---|---|
| T-1 | `launch.env signals`: 자식 node가 `guardSecret`을 걸고 파일을 쓴 뒤 기다린다. SIGINT·SIGTERM·SIGHUP마다 파일이 없어지고 종료 코드가 130·143·129다. 해제 뒤에는 처리기가 남지 않는다 | 단위(verify에서도) |
| T-2 | `stale launch.env`: 6분 전 파일과 링크는 고르고, 1분 전 파일, 다른 이름, 링크 대상은 고르지 않는다 | 단위 |
| T-3 | I-08, L-12, H-08, H-09 | 리더 PC |
| T-4 | 기존 run-all 전체 통과 | 리더 PC |

## 작업

1. 실행기 함수 두 개와 T-1·T-2
2. linux.sh·host-watch.sh 변경과 I-08·L-12·H-08·H-09
3. check-results.mjs, 런북
4. 리더 PC: 다시 설치, run-all

## 되돌리기

- 이 PR을 revert하고 설치를 다시 실행한다. 기준 해시가 새로 써진다.

## 하지 말 것

- W0-9 항목 손대기
- 실행 중인 세션 유닛의 동작 바꾸기
- 다른 작업의 5분 안 launch.env 지우기

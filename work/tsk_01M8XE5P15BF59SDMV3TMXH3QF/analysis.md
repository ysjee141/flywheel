# 분석: W0-2b

## 소개

- W0-2(PR #9) 리뷰 4회차의 low 가운데 실행기·설치·감시 4건을 닫는다. 나머지 3건은 W0-9로 갔다(리더 결정, 2026-12-03).
- 위험 등급은 R2다. 실행기와 설치 스크립트는 격리 경계 코드다.

## 기존 방식

- **launch.env(`fw-agent-launch.ts` `main`):**
  - 이 파일에 토큰이 들어 있다. 세션 직전에 `wx`로 쓰고 `finally`에서 지운다.
  - Node는 SIGINT·SIGTERM·SIGHUP의 기본 동작으로 바로 끝난다. 그래서 `finally`가 돌지 않고 파일이 남는다.
  - 파일은 `fw-agent` 소유 0600이고 정책이 읽기를 막는다. 새 노출은 아니지만 비밀이 작업 폴더에 남는다.
- **systemd:** `EnvironmentFile`을 유닛의 프로세스를 시작할 때 읽는다. 시작 뒤에는 파일이 필요 없다.
- **linux.sh `cmd_install`:**
  - allow 파일 검사(`deny_schedulers`)가 `sudo_rule`과 `enable-linger` 뒤에 있다.
  - 그래서 거부되면 사용자와 sudo 규칙은 있고 기준 해시는 없는 상태로 멈춘다.
- **host-watch:** 5·6번 검사(새 allow 파일, sudoers.d의 다른 파일)는 실제 `/etc`만 읽는다. 그래서 `host-watch-check.sh`의 복사본 시험이 다루지 못한다.
- **런북 표:** 샌드박스 행이 C-00~04다. 결과 표는 C-05까지 있다.

## 모르는 것

1. **남은 파일을 언제 지워도 안전한가:** 다른 작업이 파일을 쓰고 유닛이 시작하기 전이면 지우면 안 된다. 그 사이는 수 초다. 그래서 5분보다 오래된 파일만 지운다.
2. **신호 시험:** 실제 실행기를 리더가 신호로 멈추는 시험은 어렵다. sudo 아래 다른 사용자 프로세스라 신호를 보내기 힘들다. 그래서 신호 처리를 함수로 빼고, 자식 node 프로세스로 단위 시험한다. 이 시험은 fwb verify에서도 돈다.
3. **linux.sh 시험:** 스크립트를 source해서 검사 함수만 부를 수 있어야 한다.

## 참고

- `work/tsk_01M8TT543AM4KMDHJF3TB4WDMM/review.json`(W0-2 4회차 low)
- DS-01 9.1절(호스트 변경 감시), `docs/runbooks/first-install.md`

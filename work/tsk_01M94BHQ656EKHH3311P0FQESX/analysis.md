# 분석: W0-9

## 소개

- 계획서 W0-9: "샌드박스 백엔드 인터페이스, macOS Seatbelt 확인", 4시간, 통과 조건 "macOS에서 V-01~05".
- 문제 1: 이 PC는 WSL2이고 macOS 기기가 없다. 통과 조건을 이번에 채울 수 없다.
- 문제 2: W0-2 리뷰에서 넘긴 샌드박스 보완이 남았다(리더 결정 12-03): `translate.ts` 금지 목록 → 허용 목록, SB-10 TIOCSTI 시험 보강, C-05 빠른 실패 구별. W0-4에서 찾은 SB-07 `tail -1` 결함 때문에 `packages/sandbox/test`가 CI에 없다(DS-06).
- 목표: 인터페이스는 이미 있다(DS-01 7.1, W0-2). 이번에는 경로 검사를 허용 목록으로 바꾸고, 시험의 판정력을 높여 CI에 넣고, Seatbelt는 실측 없이 확인할 수 있는 부분(프로파일 변환과 그 시험)까지 만든다.
- 가정: macOS 실측은 기기가 생기면 리더가 한다. 그때까지 macOS 호스트에서는 백엔드가 없어 실행하지 않는다(DS-01 5.6의 "모두 실패하면 실행하지 않는다").

## 기존 방식

- `packages/sandbox`: `types.ts`(DS-01 7.1 형식), `probe.ts`(`detectHost`, `backendsFor`: macOS는 빈 목록), `backends/bwrap.ts`(systemd-run 서비스 안의 bwrap), `policy/translate.ts`(bwrap 인자, 경로 검사).
- 경로 검사(`pathProblem`): 절대·정규화 경로이고 `/`와 FORBIDDEN(`/proc`, `/etc`, `/home` 등 11개)의 안이나 위가 아니면 허용. 목록에 없는 `/opt`, `/srv`, `/var/x`는 통과한다. 상징 링크는 문자열만 본다.
- 시험(`contract.test.ts`): C-00(명세 검사, 어디서나), C-01~05와 SB-01~10(백엔드가 있는 호스트). `sb.sh`가 결과 표를 만든다.
  - SB-07: `dd … 2>&1 | tail -1`에서 "No space left"를 찾는다. dd의 마지막 줄은 통계 줄이라 러너에 따라 거짓 실패한다. fork 시험도 `tail -1`.
  - SB-10: `/dev/tty`를 열고 TIOCSTI를 시도한다. `tiocsti=fail`이면 통과지만, 이 PC는 커널 `legacy_tiocsti=0`이라 어떤 이유로 실패했는지 보지 않는다.
  - C-05: 이미 중단된 신호로 `sleep 300`을 돌려 10초 안에 끝나는지만 본다. 명령이 바로 실패해도 통과한다.
- 사용처: `tools/verify/isolation/sb.sh`. `tools/fwb/src/verify.ts`는 아직 bwrap을 직접 부른다.
- 경로 변수(DS-01 6.1): `$FW_LIB=/usr/local/lib/fw`, `$FW_MIRROR=/var/lib/fw/mirrors`(macOS `/usr/local/var/fw/mirrors`), `$FW_AGENT_HOME=/var/lib/fw-agent`(macOS `/var/fw-agent`).

## 모르는 것

1. Seatbelt 프로파일이 실제로 명령을 돌리는가(시스템 경로, mach-lookup 등 필요한 허용). 이 PC에서 확인할 수 없다. 그래서 백엔드로 등록하지 않고 변환과 문자열 시험까지만 한다.
2. 허용 목록이 기존 사용처를 깨는가. `sb.sh`와 시험은 `os.tmpdir()` 아래 폴더만 쓴다. 다른 사용처는 아직 없다.
3. GitHub 러너에서 SB 시험이 도는가. CI는 이미 bubblewrap을 설치하고 AppArmor 설정을 바꾼다. W0-4 때 SB-07만 실패했다고 기록돼 있다. PR의 checks로만 확인할 수 있다(이 저장소의 checks는 PR과 main push에서만 돈다).

## 참고

- 계획서 부록 F(W0-9), §5.5.6
- DS-01 5.6·6.1·7.1·10·11절, DS-06 5.3(116행)
- 에이전트 메모리 phase0-progress의 W0-2 리더 결정(12-03)과 W0-4 메모

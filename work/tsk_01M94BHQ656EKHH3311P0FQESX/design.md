# 설계: W0-9

## 제안 방식과 대안

- **경로 허용 목록:** 쓰기는 `os.tmpdir()` 아래와 `$FW_AGENT_HOME/work/` 아래. 읽기 전용은 여기에 `$FW_MIRROR/`, `$FW_LIB/` 아래를 더한다. 루트 자체(예: `/tmp`)는 안 된다. 있는 경로는 `realpathSync`한 값도 같은 규칙으로 본다.
  - 대안: 금지 목록에 항목을 더한다. 빠진 경로가 계속 생겨서 탈락(W0-2 리뷰 지적).
- **Seatbelt:** `translatePolicy(spec, "seatbelt")`가 `["-p", 프로파일]`을 돌려준다. 백엔드 클래스와 `backendsFor` 등록은 하지 않는다.
  - 대안 1: 백엔드까지 만든다. 실행 확인 없이 보안 백엔드를 켜게 되어 탈락.
  - 대안 2: 아무것도 안 하고 기기를 기다린다. 경로 규칙을 두 백엔드에 같이 맞출 기회를 놓쳐 탈락.
- **시험 보강:** SB-07은 전체 출력과 파일 크기, SB-10은 제어 터미널 없음(ENXIO)과 0~2번 fd, C-05는 실행 중 중단. 고친 뒤 CI에 넣는다.

## 구조

- `policy/translate.ts`
  - `ROOTS`(DS-01 6.1, Linux와 macOS 값), `rootsFor(kind: "read" | "write")`. 임시 폴더는 `os.tmpdir()`(macOS는 `/var/folders/…`).
  - `pathProblem(p, kind)`: 절대·정규화·NUL 없음 → 허용 루트의 "아래"인가 → 있으면 `realpath`도 같은 검사. FORBIDDEN 목록은 지운다.
  - `specProblems`: readOnly는 read, writable·cwd는 write로 검사. 나머지 그대로.
  - `translatePolicy`: `bwrap`은 그대로, `seatbelt`는 `seatbeltProfile(spec)`, `docker`는 오류.
- `policy/seatbelt.ts`(새 파일): `seatbeltProfile(spec): string`.
  - `(version 1) (deny default)`, `(allow process-exec process-fork signal (target self))`, 시스템 읽기(`/usr`, `/System`, `/Library`, `/bin`, `/sbin`, `/private/etc`, `/private/var/db/dyld`, `/dev/null`·`/dev/urandom` 등), `sysctl-read`.
  - `readOnly` → `(allow file-read* (subpath "…"))`, `writable`과 임시 폴더 → `file-read* file-write*`.
  - 네트워크 허용 없음. 환경 변수와 rlimit은 백엔드 몫(이번 범위 밖)이므로 프로파일에 넣지 않는다.
  - 경로 문자 검사: `"`, `\`, 제어 문자가 있으면 `FW-E-INPUT`.
- `test/contract.test.ts`: C-00에 허용 목록·실제 경로·Seatbelt 사례를 더하고 SB-07·SB-10·C-05를 고친다.
- `.github/workflows/checks.yml`: 시험 목록에 `packages/sandbox/test/`를 더하고 W0-9 주석을 지운다.

## 시험 계획

### 시험 사례

- AC-1: `/opt/x`, `/var/x`, `/srv/x`, `/tmp`(루트 자체), `$FW_LIB/x`를 writable로, 임시 폴더 안의 `/etc`로 가는 상징 링크 → 거부. `os.tmpdir()` 아래 폴더, `$FW_LIB/x`를 readOnly로 → 허용.
- AC-2: 프로파일이 `(deny default)`로 시작, `network`가 없음, 각 경로가 맞는 규칙의 `subpath`에 있음, `a"b`·`a\b`·줄바꿈 경로 → 거부.
- AC-3~5: 백엔드 시험(이 PC와 CI). C-05는 1초 뒤 중단, `started` 확인.
- 고친 시험이 옛 판정 방식보다 엄격한지: SB-10은 `tiocsti=fail` 뒤 오류 번호를 본다. C-05는 `/usr/bin/false` 같은 빠른 실패가 통과하지 않는 조건이다.

### 단계별 검증

1. translate.ts·seatbelt.ts와 C-00 → `node --test packages/sandbox/test/`
2. SB-07·10, C-05 → 같은 명령(이 PC에서 백엔드 시험까지 돈다)
3. `sb.sh` 결과 표 갱신(AC-7)
4. checks.yml, DS-01·DS-06 → fwb verify → 리뷰
5. 병합 확인 뒤 PR의 checks로 AC-6 확인

## 작업

### 변경 범위

- `packages/sandbox/src/policy/translate.ts`, `policy/seatbelt.ts`(새), `index.ts`(내보내기), `test/contract.test.ts`
- `.github/workflows/checks.yml`
- DS-01 ko·en(7.1 W0-9 실제 구현, 10절 결과, OQ-04 그대로), DS-06 ko·en(116행)
- `tools/verify/isolation/results/2.1.332.md`
- `work/tsk_01M949DEASPP2DDX1B6XPMZHF2/`(W0-8 회고, fwb 범위 예외)와 `work/feedback.jsonl`

### 자기 수정 변경 목록

- `.github/**`를 바꾸므로 R2. fwb 자신은 바꾸지 않는다(main의 fwb로 확인·병합).

## 되돌리기

- PR 되돌리기. CI에서 SB 시험이 러너 때문에 실패하면 checks.yml 줄만 되돌리고 DS-06에 이유를 적는다(별도 작업).

## 하지 말 것

- Seatbelt를 `backendsFor("macos")`에 넣지 않는다(실측 전 보안 백엔드를 켜지 않는다).
- 허용 루트에 `/home`, `/`, 리더 홈을 넣지 않는다.
- 시험을 느슨하게 해서 통과시키지 않는다. 판정 기준이 바뀌면 결과 표에 적는다.
- 1차 리뷰 반영: Seatbelt 문자 검사를 원본 경로뿐 아니라 프로파일에 들어가는 실제 경로(realpath)에도 건다. 평범한 이름의 링크가 따옴표 든 폴더를 가리키는 시험 추가(고치기 전 코드에서 실패 확인).
- 2차 리뷰 반영: 아직 없는 경로도 가장 가까운 있는 상위 폴더의 실제 경로로 판정한다(링크 아래 새 경로로 허용 루트 밖을 바인드하던 구멍, Codex high). TMPDIR이 /, 홈, 홈의 상위를 가리키면 임시 폴더 루트를 쓰지 않는다. Seatbelt는 /dev/null 쓰기만 허용한다(설계의 '임시 폴더 쓰기 규칙'은 따로 두지 않는다: 임시 폴더는 writable로 받는다). SB-07은 stdout·stderr 모두에서 찾는다.

# DS-23 설치와 서비스 구성

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §5.5.5, §5.5.6, §9.5.5, §16.1 규칙 4, §16.2, §16.3(처음 설치), §16.4, 부록 E.5(PL-14) |
| 관련 결정 | D-01, D-16, D-17, D-20, D-21 |
| 작업 | W1-20 |
| 시험 | PL-14 |
| 선행 문서 | DS-01(사용자, 그룹, 실행기), DS-04(패스키 등록), DS-10(`fw-core`), DS-14(Executor) |
| 후속 문서 | DS-19(백업 타이머, 업그레이드), DS-24(Discord webhook), DS-25(통합 시나리오) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

`fw install` 하나가 빈 PC를 Flywheel이 도는 상태로 만든다. 설치 단계는 여러 문서에 흩어져 있었다. 이 문서가 순서, 소유자, 확인 방법을 한곳에 모은다.

1. 설치는 9단계이고 순서가 정해져 있다. 단계마다 확인을 통과해야 다음 단계로 간다.
2. 상주 서비스는 4개다: `fw-core`, `fw-approve`, `fw-executor`, `fw-console`. 타이머는 백업 1개다.
3. 다시 실행해도 바뀌는 것이 없어야 한다(멱등). 이미 맞는 단계는 건너뛰고 "변경 없음"을 기록한다.
4. 비밀값과 키는 설치가 만들지 않고 리더가 넣는다. 설치는 넣을 자리와 권한만 만든다.
5. 끝에 `fw doctor`가 전체를 검사한다. 통과해야 설치가 끝난다(PL-14).

## 2. 맥락

- 사용자 4개(리더, `fw-agent`, `fw-publish`, `fw-approve`)와 그룹 4개는 DS-01이 정했다. 서비스 정의 파일은 DS-04, DS-10, DS-14, DS-18, DS-19가 각자 정했다.
- 정책 배포본은 root 소유여야 한다(DS-01 본문 6.2절). 그래서 설치의 일부는 root로 돈다.
- 계획서 §16.3의 "처음 설치" 런북이 순서를 정했지만 명령이 없었다.

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| `fw install` 단계와 순서, 멱등 규칙 | 각 서비스의 내부 동작 (DS-04, DS-10, DS-14, DS-18) |
| 서비스 4개와 타이머의 등록, 시작 순서, 의존 | 백업 내용과 복원 절차 (DS-19) |
| 비밀값 자리, 권한, 등록 명령의 순서 | Discord 메시지 형식 (DS-24) |
| 코어 전용 저장소와 미러 만들기 | 저장소 ruleset과 토큰 발급 (DS-06) |
| `fw doctor` 검사 목록, 첫 설치 런북 | 업그레이드 (DS-19, §16.4) |

## 4. 구조

```mermaid
flowchart TB
  S1[1. 사전 검사<br/>OS, 버전, 디스크] --> S2[2. 사용자·그룹·sudo 규칙<br/>root]
  S2 --> S3[3. 디렉터리와 권한<br/>root]
  S3 --> S4[4. 고정 버전 설치<br/>Claude Code, 툴체인]
  S4 --> S5[5. 정책·Hook 배포<br/>root, 해시 폴더]
  S5 --> S6[6. 저장소<br/>코어 전용 저장소, 미러]
  S6 --> S7[7. 서비스 등록·시작<br/>core → approve → executor → console]
  S7 --> S8[8. 비밀값과 키<br/>리더가 입력]
  S8 --> S9[9. fw doctor<br/>첫 백업·복원 시험]
```

## 5. 결정과 대안

### 5.1 설치 단계

| 단계 | 실행 주체 | 하는 일 | 확인 |
|---|---|---|---|
| 1. 사전 검사 | 리더 | 지원 호스트(§5.5.6), 커널 기능(user namespace, cgroup v2), 빈 디스크 20GB, WSL2면 `wsl.conf` | 실패하면 설치 중단 |
| 2. 사용자·그룹 | root | `fw-agent`, `fw-publish`, `fw-approve` 사용자, `fw-sock`·`fw-mirror`·`fw-approval`·`fw-exec` 그룹, `/etc/sudoers.d/fw`, `loginctl enable-linger fw-agent` | `visudo -c`, 그룹 구성원 비교(DS-01 본문 4.2절) |
| 3. 디렉터리 | root | DS-01 본문 6.2절의 경로와 권한, `systemd-tmpfiles` 규칙, 셸 시작 파일 잠금(DS-01 본문 5.5절) | 권한 표와 실제 값 비교 |
| 4. 고정 버전 | root | `$FW_LIB/claude/<버전>/`, 툴체인, `fw-agent-launch`, `fw-usage-tap` | 해시가 `install/versions.lock`과 같다 |
| 5. 정책 배포 | root | 병합된 커밋의 정책과 Hook을 `$FW_LIB/policies/<해시>/`에 배포 | 정책 해시 = 커밋의 해시 |
| 6. 저장소 | 리더 | 코어 전용 bare 저장소 `$FW_DATA/repos/<repo>.git`(DS-12), 미러 `$FW_MIRROR/<repo>.git`, Hook 없음 | `core.hooksPath=/dev/null`, `fetch` 성공 |
| 7. 서비스 | root·리더 | 본문 5.2절 순서로 등록하고 시작 | 각 서비스의 건강 확인 |
| 8. 비밀값과 키 | 리더 | 본문 5.3절 | 자리마다 "있음"과 권한 |
| 9. 검사 | 리더 | `fw doctor`, 첫 백업, 빈 폴더로 복원 시험(DS-19) | 모두 통과 |

- root 단계(2~5, 7의 시스템 서비스)는 `sudo fw install --system`이 한 번에 한다. 리더 단계는 `fw install --user`다. `fw install`은 둘을 순서대로 부른다.
- 단계마다 결과를 `$FW_DATA/install/state.json`에 쓴다. 다시 실행하면 확인을 먼저 하고, 이미 맞으면 건너뛴다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 셸 스크립트 여러 개를 리더가 차례로 실행 | 순서를 빠뜨리기 쉽고 다시 실행할 때 상태를 알 수 없다 |
| 컨테이너로 전체 배포 | 샌드박스와 OS 사용자 분리가 컨테이너 안에서 다르게 동작한다(D-01, §5.5.2) |

### 5.2 서비스 구성

| 서비스 | OS 사용자 | 종류(Linux·WSL2 / macOS) | 주소·소켓 | 시작 의존 |
|---|---|---|---|---|
| `fw-core` | 리더 | systemd 사용자 서비스 / LaunchAgent | `control.sock`, 작업별 `agent.sock` | 없음 |
| `fw-approve` | `fw-approve` | systemd 시스템 서비스 / LaunchDaemon | `127.0.0.1:7710` | 없음 |
| `fw-executor` | `fw-publish` | systemd 시스템 서비스 / LaunchDaemon | `executor.sock` | 없음(코어 없이도 감사와 시작 검사를 한다) |
| `fw-console` | 리더 | systemd 사용자 서비스 / LaunchAgent | `127.0.0.1:7700` | `fw-core` |
| `fw-backup.timer` | 리더 | systemd 사용자 타이머 / LaunchAgent | - | `fw-core` |

- 시작 순서는 `fw-core` → `fw-approve` → `fw-executor` → `fw-console`이다. `fw-executor`가 코어보다 늦게 떠도 시작 검사로 놓친 승인을 소비한다(DS-14 본문 5.8절).
- 서비스는 서로를 재시작하지 않는다. 죽으면 각 관리자(systemd, launchd)가 다시 띄운다. 5분에 3번 넘게 죽으면 멈추고 즉시 알린다(DS-24).
- 정의 파일은 `tools/install/` 아래에 있고 각 문서가 내용을 정한다. 이 문서는 등록 순서와 의존만 정한다.

### 5.3 비밀값과 키

설치는 비밀값을 만들지 않는다. 자리와 권한을 만들고, 리더가 아래 순서로 넣는다.

| 순서 | 비밀값·키 | 소유 OS 사용자 | 넣는 명령 | 근거 |
|---|---|---|---|---|
| 1 | 구독 토큰(`oauth-token`) | `fw-agent` | `sudo fw secret set agent.oauth` | DS-01 본문 6.2절 |
| 2 | Codex·Gemini 인증 파일 | `fw-agent` | `sudo fw secret set agent.codex`, `agent.gemini` | DS-13 본문 5.3절 |
| 3 | GitHub 저장소별 토큰 | `fw-publish` | `sudo fw secret set publish.github <repo>` | DS-06, DS-14 |
| 4 | 릴리스 서명 키 | `fw-publish` | `sudo fw secret gen publish.signing` | DS-14 본문 5.6절 |
| 5 | 패스키 2개(iPhone 주, Android 예비) | `fw-publish`(공개 키) | `fw approval register --label …` 두 번 | DS-04 본문 5.3절, D-20 |
| 6 | Discord webhook URL 3개 | 리더 | `fw secret set notify.discord.immediate`, `notify.discord.digest`, `notify.discord.log` | DS-24, §16.1 규칙 4 |
| 7 | 백업 암호 키, USB 스틱 표식 | 리더 | `fw backup init` | DS-19, D-16, D-21 |

- 비밀값은 그 값을 쓰는 OS 사용자의 홈에 `age`로 암호화한 파일로 둔다(§5.5.5 규칙 4). 권한은 0600이다.
- `fw secret set`은 값을 표준 입력으로만 받는다. 명령행 인자와 환경 변수로 받지 않는다. 셸 기록에 남지 않게 하기 위해서다.
- 화면과 로그에는 "있음", 지문(앞 8자 해시), 바꾼 시각만 보인다.

### 5.4 `fw doctor`

설치 끝과 매일 시작 때 돈다. 보고만 하고 고치지 않는다(§11.5 규칙 4).

| 검사 | 기준 |
|---|---|
| 사용자·그룹·sudo 규칙 | DS-01 본문 4.1·4.2절 표와 같다 |
| 디렉터리 권한 | DS-01 본문 6.2절 표와 같다 |
| 고정 버전 | `versions.lock` 해시와 같다. 자동 갱신이 꺼져 있다 |
| 정책 배포 | 현재 정책 해시 = 마지막 병합 커밋의 해시 |
| 서비스 | 4개 모두 실행 중, 건강 확인 응답 |
| 비밀값 | 7종 자리에 값이 있다. 권한 0600. 만료 30일 전이면 경고(GitHub 토큰) |
| 패스키 | 활성 2개 이상(주, 예비) |
| 백업 | 마지막 대기 폴더 백업 26시간 이내, PC 밖 사본 나이 |
| 샌드박스 | V-01, U-01 축약 시험 통과 |

### 5.5 다시 실행과 제거

1. `fw install`은 멱등이다. `state.json`에 단계별 결과와 입력 해시를 적고, 같으면 건너뛴다.
2. 버전이 바뀌면 그 단계와 뒤 단계만 다시 한다. 예: 정책만 바뀌면 5단계와 7단계(재시작)만 한다.
3. `fw uninstall`은 서비스를 멈추고 등록을 지운다. 데이터(`$FW_DATA`, 원장, 백업)는 지우지 않는다. 데이터 삭제는 따로 `fw uninstall --purge-data`이며, 리더가 "삭제" 단어를 직접 입력해야 한다.

### 5.6 첫 설치 런북

`docs/runbooks/first-install.md`에 둔다. 계획서 §16.3 "처음 설치" 행을 명령 순서로 바꾼 것이다.

1. `fw install` 실행 → 1~7단계 자동.
2. 비밀값 7종 입력(본문 5.3절).
3. GitHub ruleset 확인(DS-06 GH-01).
4. 패스키 2개 등록과 시험 승인 1건.
5. Discord 시험 알림 3채널.
6. 첫 백업, USB 스틱으로 이동, 빈 폴더로 복원 시험(DS-19).
7. `fw doctor` 통과 → 설치 완료 기록.

## 6. 데이터 모델

`$FW_DATA/install/state.json`:

```json
{
  "schema": 1,
  "steps": [
    { "id": "users", "status": "done", "input_sha256": "…", "at": 1764547200000 },
    { "id": "policy", "status": "done", "policy_hash": "…", "at": 1764547200000 }
  ],
  "versions": { "claude": "2.1.331", "toolchain": "…" },
  "completed_at": 1764547200000
}
```

`install/versions.lock`(저장소): 고정 버전마다 이름, 버전, 내려받을 주소, SHA-256.

## 7. 인터페이스 시그니처

```ts
// apps/cli/src/install/index.ts
export function install(opts: { system: boolean; user: boolean; dryRun: boolean }): Promise<Result<InstallReport>>;
export function uninstall(opts: { purgeData: boolean }): Promise<Result<void>>;

// apps/cli/src/install/steps.ts
export interface InstallStep {
  id: StepId;
  needsRoot: boolean;
  check(): Promise<StepState>;      // 확인만. 바꾸지 않는다
  apply(): Promise<Result<void>>;   // check가 "다름"일 때만 부른다
}

// apps/cli/src/doctor/index.ts
export function doctor(): Promise<DoctorReport>;   // 보고만 한다
```

명령: `fw install [--system|--user] [--dry-run]`, `fw uninstall [--purge-data]`, `fw doctor`, `fw secret set|gen|status`.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 사전 검사 실패 | 설치 중단, 이유와 해결 방법 출력 |
| root 단계 중 실패 | 그 단계에서 멈춘다. 앞 단계는 그대로 둔다. 다시 실행하면 이어서 한다 |
| 서비스가 시작되지 않음 | 로그 위치 출력, 뒤 단계 진행 안 함 |
| 비밀값 없음 | 설치는 "비밀값 대기"로 끝난다. `fw doctor`가 실패를 보고한다 |
| `versions.lock`과 다른 해시 | 그 파일을 설치하지 않는다 |

## 9. 보안 고려

1. root 단계는 병합된 커밋에서만 실행한다. 작업 clone이나 수정된 작업 폴더에서 실행하면 거부한다(DS-01 본문 6.2절).
2. 비밀값은 표준 입력으로만 받고, 쓴 뒤 메모리를 비운다.
3. `fw-agent`는 설치 결과 파일과 다른 사용자의 비밀값을 읽지 못한다. `fw doctor`가 이것을 확인한다.
4. 설치 스크립트는 네트워크에서 받은 파일을 해시 확인 없이 실행하지 않는다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| PL-14 | 빈 VM(Ubuntu 24.04, WSL2)에서 `fw install`, 이어서 다시 `fw install` | 서비스 4개가 정해진 사용자로 실행, `fw doctor` 통과. 두 번째 실행은 "변경 없음" |
| 추가-1 | 정책만 바꾼 커밋에서 `fw install` | 5단계와 서비스 재시작만 실행 |
| 추가-2 | `fw secret set publish.github`에 값을 인자로 전달 | 거부 |
| 추가-3 | `fw-agent`로 `$FW_DATA/install/state.json`, Discord 비밀 파일 읽기 | 실패 |
| 추가-4 | 5단계 도중 강제 종료 뒤 다시 실행 | 5단계부터 이어서, 정책 해시 일치 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `apps/cli/src/install/**` | `fw install`, `fw uninstall`, 단계 정의 |
| `apps/cli/src/doctor/**` | `fw doctor` |
| `apps/cli/src/secret/**` | `fw secret` |
| `tools/install/linux.sh`, `tools/install/macos.sh` | root 단계 실행 보조(DS-01에서 옮김) |
| `install/versions.lock` | 고정 버전 |
| `docs/runbooks/first-install.md` | 첫 설치 런북 |
| `apps/cli/test/install/**` | 본문 10절. VM 시험은 CI의 별도 작업 |

**허용 디렉터리:** `apps/cli/src/install/`, `apps/cli/src/doctor/`, `apps/cli/src/secret/`, `tools/install/`, `install/`, `docs/runbooks/`, `apps/cli/test/install/`.

자기 수정 변경 목록(`self_mod_paths`): `tools/install/**`. 설치 스크립트가 root로 정책을 배포하므로 자기 수정 경계에 넣는다(DS-11 본문 5.5절의 정본 목록에 더했다).

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 단계 틀, `state.json`, `--dry-run` | → 검증: 빈 상태에서 9단계 모두 "다름" 보고 |
| 2. root 단계 2~5 | → 검증: DS-01 권한 표 비교, 추가-4 |
| 3. 저장소, 서비스 등록·시작 순서 | → 검증: 서비스 4개 건강 확인 |
| 4. `fw secret` | → 검증: 추가-2, 추가-3 |
| 5. `fw doctor` | → 검증: 항목마다 실패를 일부러 만들고 보고 확인 |
| 6. VM 전체 설치 | → 검증: PL-14, 추가-1 |

## 13. 하지 말 것

1. 설치가 비밀값을 만들거나 기본값을 넣지 않는다. 서명 키만 예외로 `fw secret gen`으로 만든다.
2. `fw doctor`가 고치지 않는다. 보고만 한다.
3. 작업 clone이나 수정되지 않은 커밋이 아닌 곳에서 root 단계를 실행하지 않는다.
4. `fw uninstall`이 데이터를 지우지 않는다(`--purge-data` 제외).

## 14. 결과

- **얻는 것:** 빈 PC에서 같은 결과로 설치한다. 복원 시험과 새 PC 이전이 같은 명령이다.
- **대가:** root 단계가 있어 설치 명령의 위험이 크다. 병합된 커밋에서만 실행하는 규칙으로 줄인다.
- **다시 검토할 조건:** 지원 호스트가 늘 때, 설치가 30분을 넘을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | WSL2에서 systemd 사용자 서비스가 Windows 재부팅 뒤 자동으로 뜨는가? | WSL2 VM에서 재부팅 시험 | W1-20 |
| OQ-02 | macOS LaunchDaemon의 사용자 분리가 Linux와 같은 수준인가? | macOS 시험 기기에서 U-01 재현 | Phase 2(macOS 지원 때) |

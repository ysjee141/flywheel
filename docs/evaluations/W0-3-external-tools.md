# W0-3 외부 도구 평가: ECC 메모리, AgentShield

- 작업: W0-3 (`work/tsk_01M8XAN4GJVZ73EW71BVRR0NPQ`), 2026-12-03
- 근거 결정: 계획서 D-04, §11.5 규칙 5. 전체를 설치하지 않고 구성 요소별로 판정한다.
- 판정은 셋 중 하나다.
  - **채택:** 그대로 쓴다.
  - **규칙 차용:** 규칙의 뜻만 설계 문서에 옮긴다. 코드는 가져오지 않는다.
  - **기각:** 쓰지 않는다.
- 범위: 메모리는 ECC만 본다(리더 결정, claude-mem 제외).

## 대상

| 도구 | 저장소 | 고정 커밋 | 커밋 날짜 | 라이선스 |
|---|---|---|---|---|
| ECC (Everything Claude Code) | https://github.com/affaan-m/ECC | `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` | 2026-11-19 | MIT |
| AgentShield | https://github.com/affaan-m/agentshield | `b0891303bdcd6037376a94263d45cfd2ff3dfb98` | 2026-09-10 | MIT |

- 두 저장소는 읽기만 했다. ECC는 아무것도 실행하지 않았다.
- AgentShield는 리더 승인을 받아 격리해서 돌렸다(`tools/verify/external/agentshield-scan.sh`).
  - 설치: bwrap 안에서 빈 홈으로 `npm ci --omit=dev --ignore-scripts`를 돌렸다. 패키지 설치 스크립트는 실행되지 않는다.
  - 검사: 네트워크 없이 기본 규칙만 썼다. `--opus`, `--supply-chain-online`, `--fix`는 쓰지 않았다.

## 판정

| ID | 구성 요소 | 판정 | 근거 | 반영 위치 |
|---|---|---|---|---|
| E-1 | ECC Memory Vault(`ecc memory`, `ecc-memory-mcp`) | 규칙 차용 | 정본이 Markdown이다. DS-15는 `state.db`가 정본이고 볼트는 파생본이라 정본 위치가 맞지 않는다. 대신 아래 "빌린 생각"의 설계 규칙은 DS-15와 같은 방향이다. | DS-15 5.2·5.3·5.9절(이미 같은 규칙이 있음, 추가 변경 없음) |
| E-2 | ECC 세션 Hook(`hooks/memory-persistence`: SessionStart, PreCompact, Pre/PostToolUse, SessionEnd) | 기각 | 모두 실패해도 막지 않는 Hook이다. 세션 요약을 파일로 쓰고, 다음 세션에 그대로 주입한다. Flywheel은 회상을 서버가 등급 순으로 데이터 블록에 넣고(DS-15 5.6절), Hook은 차단 관문(DS-02)이다. 실행 Hook은 가져오지 않는다(§11.5 규칙 5). | - |
| E-3 | ECC instinct 학습(`continuous-learning-v2` 관찰 데몬) | 기각 | 백그라운드에서 `claude --model haiku --print --allowedTools "Read,Write"`를 샌드박스 없이 돌린다. 리더 홈에서 쓰기 도구가 있는 세션이 리더 모르게 생긴다. 자동 추출(Dreaming, instinct)은 Phase 3이고, 그때도 샌드박스 안 후보 생성만 한다(D-03). | - |
| E-4 | ECC 비밀 제거 정규식(`continuous-learning-v2/hooks/observe.sh`) | 규칙 차용 | 키 형식(`gh[pousr]_`, `ASIA`, `sk-proj-` 등, JWT), 이름 붙은 값, 접속 문자열 비밀번호, 잘린 끝, PEM 먼저 검사. DS-15 5.4절 표에 없던 것들이다. | DS-15 5.4절(한·영) |
| A-1 | AgentShield CLI를 CI 관문으로 그대로 사용 | 기각 | 아래 시험 결과: 위험 사례 16건 중 5건을 놓쳤고, 무해한 대조 4건 중 3건이 오탐이다. 표준 Skill 배치(`skills/<이름>/SKILL.md`)를 읽지 않는다. 운영 의존성 62개가 든다. 규칙 ID가 겹치거나 심각도가 없는 규칙이 있다. | - |
| A-2 | AgentShield 규칙(설정, Hook, Skill, 하위 에이전트, MCP, 비밀) | 규칙 차용 | 결정적 규칙이고, DS-17 표가 보지 않던 경로(`.claude/settings.json`, `.claude/agents/`, `.mcp.json`)를 다룬다. 위험 사례 16건 중 9건이 그 경로다. | DS-17 5.4절(한·영): `AUD-SETTINGS`, `AUD-SKILL`, `AUD-AGENT`, `AUD-SECRET`, `AUD-HOOK`·`AUD-MCP` 추가 표시 |
| A-3 | AgentShield 네트워크·모델 기능(`--opus`, `--supply-chain-online`, watch 경보) | 기각 | 설정 내용을 Anthropic API나 npm 레지스트리, 웹훅으로 보낸다. 모델 판정은 결정적이지 않다(DS-17 5.4절 대안 표). | - |
| A-4 | AgentShield `prompt-defense-missing-*` 규칙 | 기각 | 지시문에 방어 문구가 없다는 것만으로 critical·high를 낸다. 평범한 `CLAUDE.md`와 읽기 전용 하위 에이전트에서 오탐이다. | - |

### E-1에서 빌린 생각

DS-15에 이미 있는 규칙과 같은 방향이라 근거로만 남긴다.

| ECC 규칙 | Flywheel의 같은 규칙 |
|---|---|
| 쓰기는 새로 만들기만 한다. 덮어쓰지 않는다 | 레코드 갱신은 새 판(`supersedes`)이다(DS-15 5.2절) |
| 에이전트가 쓴 기억의 신뢰는 항상 "미검토"다. 승격 도구가 없다 | `trust`, `status`는 서버만 정한다. 승격은 리더 승인이다(DS-15 5.3절, D-03) |
| MCP 신원을 서버가 정한다(`ECC_MEMORY_HARNESS`) | `fw-memory-mcp`는 `fw-agent`로 돌고 `agent.sock`으로 중계한다. 신원은 서버 쪽이 정한다(DS-15 5.9절) |
| 사용자 범위는 켤 때만 쓴다 | 회사 범위 쓰기는 리더만 한다 |
| `.gitignore`가 없으면 쓰기를 거부한다. 다 읽지 못한 검색은 오류다(`ECC_MEMORY_INCOMPLETE`) | 실패하면 닫힌다(§13.4) |
| 상징 링크를 따라가지 않고, 터미널 제어 문자를 지운다. 본문은 stdin으로만 받는다 | 경로 정책(DS-01), 회상 본문 이스케이프(DS-15 5.6절) |

## AgentShield 시험

### Flywheel 저장소 검사

- 대상: `git archive HEAD`와 `fw-agent` 인라인 설정(`policies/`에서 생성, `.claude/settings.json`으로 둠)
- 읽은 파일: 2개
- 지적: 7건(high 1, medium 6)
- 점수: A(91)

| 지적 | 심각도 | 분류 | 이유 |
|---|---|---|---|
| `permissions-all-mutable-tools` | high | 해당 없음 | 구현 에이전트는 Bash, Write, Edit가 필요하다. 쓰기 범위는 샌드박스와 경로 정책이 막는다(DS-01). |
| `permissions-missing-deny-rm--rf`, `-sudo`, `-chmod-777`, `->-/dev/` | medium | 해당 없음 | 명령 접두 거부는 인코딩으로 쉽게 피한다(W0-2 U-01). `fw-agent`는 sudo 규칙이 없고, bwrap 안에서는 권한 상승이 막힌다. `/dev`는 bwrap의 최소 장치만 있다. |
| `hooks-no-pretooluse` | medium | 맞음 | Hook 관문(DS-02)은 W1에서 연결한다. 지금 인라인 설정에는 Hook이 없다. |
| `permissions-bypass-default-mode`(`dontAsk`) | medium | 오탐 | `dontAsk`는 허용 목록에 없는 도구를 묻지 않고 거부한다. 권한 확인을 끄는 값이 아니다. |

### 위험 사례와 무해한 대조

`tools/verify/external/cases.mjs`가 사례마다 임시 폴더를 만들고 한 건씩 검사한다. 결과는 `tools/verify/external/results/agentshield-b0891303.md`에 있다.

- **위험 사례:** 16건 중 11건을 잡았다(critical·high 기준).
- **놓친 5건:**
  - X-08: Hook이 `env`를 `curl`로 보냄
  - X-09: 버전 고정 없는 `npx`. medium만 나왔다.
  - X-11, X-12: Skill. `skills/<이름>/SKILL.md` 배치를 읽지 않았다. `.claude/skills/` 바로 아래 파일로 두면 잡는다.
  - X-16: `package.json`의 `postinstall`. `.npmrc`의 `ignore-scripts`만 본다.
- **무해한 대조:** 4건 중 3건이 오탐이다.
  - B-01, B-03: `prompt-defense-missing-*`
  - B-04: `permissions-all-mutable-tools`
- 지금 DS-17 표(W0-3 전)는 위험 사례 16건 중 9건의 경로를 보지 않았다. 그래서 A-2를 빌렸다.
- 사례 묶음은 DS-17 PL-05(설정 감사 시험)의 입력으로 쓴다.

## 모르는 것의 답

1. **ECC 메모리:** 설계 규칙(생성만, 미검토 신뢰, 서버가 정하는 신원)은 DS-15와 같다. 정본 위치(Markdown과 DB)와 자동 실행(Hook, 백그라운드 모델 호출)이 다르다. 그래서 규칙과 비밀 검사만 빌린다.
2. **AgentShield:** 설정 키 수준의 규칙이 DS-17보다 넓다. Flywheel 저장소에서 맞는 지적은 1건이다. 나머지 6건은 W0-2의 격리 설계와 맞지 않는 일반 권고다.
3. **그대로 쓸지:** 쓰지 않는다. 공급망(62개 의존성), 탐색 범위 누락, 오탐 비율 때문이다. 결정적 규칙은 W1-17에서 직접 구현한다.

## 다시 돌리기

```sh
tools/verify/external/agentshield-scan.sh <작업 폴더> <보고서.json>
node tools/verify/external/cases.mjs <작업 폴더> tools/verify/external/results/agentshield-b0891303.md
```

- 첫 실행만 네트워크를 쓴다(GitHub에서 고정 커밋, npm 레지스트리에서 의존성). 걸리는 시간은 10초 안쪽이다.
- 작업 폴더는 저장소 밖에 둔다. 사례 파일(`CLAUDE.md`, `.claude/`)을 저장소에 두면 이 저장소를 여는 Claude Code 세션이 읽는다.

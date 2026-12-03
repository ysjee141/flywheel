# W0-3 분석: 외부 도구 평가(메모리, 설정 감사 도구)

## 소개

- 계획서 D-04: 외부 Skill 묶음과 도구는 전체를 설치하지 않고 구성 요소별로 평가한다. Everything Claude Code(ECC)의 메모리와 AgentShield 설정 감사가 대상이다.
- 산출물은 채택 기록이다(부록 F.2 W0-3, 3시간). 구성 요소마다 판정(채택, 규칙 차용, 기각)과 근거를 남긴다.
- DS-17 OQ-01(외부 설정 감사 도구에서 빌릴 규칙이 있는가)을 닫는다.
- 리더 결정(2026-12-03):
  - AgentShield는 격리해서 실제로 돌린다. bwrap 안에서 `npm ci --ignore-scripts`로 설치하고, 검사는 네트워크 없이 돌린다.
  - 메모리 평가는 ECC만 한다. claude-mem은 범위 밖이다.

## 기존 방식

- **메모리(DS-15):**
  - 정본은 `state.db`이고, Markdown 볼트는 파생본이다.
  - 에이전트는 `trust`, `status`, `scope`를 정하지 못한다. 자동화는 후보만 만든다(D-03).
  - 저장 전 비밀·개인정보 검사: 공급자 접두, PEM, 고엔트로피, 전화·이메일, 주민번호.
  - 회상 블록은 데이터 블록으로 감싼다.
  - Dreaming과 instinct 자동 추출은 Phase 3이다.
- **설정 감사(DS-17 5.4절):** PR diff의 경로·내용 규칙 8종(AUD-HOOK, PERM, MCP, HARNESS, CI, DESTRUCT, TELEMETRY, VENDOR)으로 판정한다. 결정적 규칙이고, 모델 판정은 쓰지 않는다.
- **차용 원칙(§11.5 규칙 5, DS-17 5.6절):** 지시문과 참고 문서만 고정 커밋으로 가져온다. 실행 파일, Hook, 설치 스크립트는 가져오지 않는다.

## 모르는 것

1. **ECC(affaan-m/ECC, MIT, 고정 커밋 4adeee6):** 메모리는 세 부분으로 나뉜다.
   - 세션 Hook(memory-persistence)
   - instinct 학습(continuous-learning-v2)
   - Memory Vault(`ecc memory`, `ecc-memory-mcp`)

   각 부분이 Flywheel 요구와 어디서 맞고 어디서 다른가?
2. **AgentShield(affaan-m/agentshield, MIT, 고정 커밋 b089130):** 규칙 271개 중 DS-17이 놓치는 것은 무엇인가? Flywheel 저장소에 실제로 돌리면 무엇을 잡고 무엇을 잘못 잡는가?
3. **도구를 그대로 쓰는 것이 차용보다 나은가?** 판단할 점은 세 가지다.
   - 공급망: npm 의존성과 그 하위 의존성
   - 원격 전송
   - 결정성: 같은 입력에 같은 결과가 나오는가

## 참고

- 계획서 D-04, §11.5, R-13, Q-12
- DS-15 5.2·5.4·5.6절, 13절
- DS-17 5.4·5.6절, OQ-01
- ECC: `docs/design/ecc-memory-vault.md`, `skills/unified-memory/SKILL.md`, `skills/continuous-learning-v2/`, `hooks/memory-persistence/`
- AgentShield: `src/rules/*.ts`, `README.md`

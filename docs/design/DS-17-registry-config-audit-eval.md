# DS-17 Module Registry, 설정 감사, eval 관리자

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §4.2, §6.5, §6.6, §6.7, §6.8.3, §7, §11.3, §11.5, §11.5.1, §15.2 규칙 5, 부록 D.2(`module*`), D.6(회사 모듈 명세), D.8 |
| 관련 결정 | D-04, D-12, D-24, D-26 |
| 작업 | W1-17(Registry `owns` 검사, 설정 감사), W1-19(최소 eval 관리자, Phase 2로 옮김: 계획서 부록 F.1 규칙 13), PR 28·29 |
| 시험 | PL-04, PL-05, PL-08, PL-12, B-02. B-01은 Phase 2 |
| 선행 문서 | DS-05(스키마), DS-10(DB) |
| 후속 문서 | DS-11(Workflow 조회), DS-21(모듈 등록), DS-03(슬롯 결합 빌드에 켜진 모듈 목록 제공) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

세 가지 코어 서비스를 만든다. 코어 서비스는 끌 수 없다(§6.5).

1. **Module Registry:** `module.yaml`을 읽어 검사하고 등록한다. 산출물 소유권(`owns`)이 겹치거나, 만든 역할과 검토 역할이 겹치거나, 의존 모듈이 꺼져 있으면 거부한다. 활성 여부는 회사·프로젝트별로 따로 둔다.
2. **설정 감사:** PR의 변경에서 하네스·Hook·MCP·권한 설정의 위험한 변경을 찾는다. 찾으면 병합 게이트가 막는다(결정 요청 조건 6과 연결).
3. **eval 관리자:** 고정 eval 세트로 변경 전후 점수를 비교한다. 하네스·Skill·지침 변경은 점수가 떨어지면 병합하지 않는다(§11.3 규칙 2, §11.5 규칙 1).

## 2. 맥락

- 모듈은 추가, 제거, 활성화, 비활성화가 되어야 한다(FR-05). 시험 모듈을 코어 변경 없이 넣고 뺄 수 있어야 한다(B-01, Phase 2).
- 산출물마다 주인 모듈은 하나다(§4.2, §6.6). 두 정본이 생기면 같은 산출물을 다르게 만든다(R-09).
- Skill과 규칙은 더하기 쉽고 효과 증명은 어렵다. 효과가 증명된 것만 남긴다(§11.5, R-12).
- 외부 Skill 묶음을 그대로 설치하지 않는다. 설정 감사를 거친다(D-04).

## 3. 범위

| 범위 안 | 범위 밖 (담당 문서) |
|---|---|
| 매니페스트 등록, 의미 검사, 생명주기 명령 | 매니페스트 JSON Schema (DS-05) |
| `module`, `module_enablement`, `module_owns`, `module_dependency` 표 | 모듈 내용 (DS-21) |
| `--plugin-dir`용 Skill 묶음 폴더와 `--agents` JSON 생성 | 세션 실행 (DS-12) |
| 설정 감사 규칙과 PR 판정 | 병합 게이트 실행 (DS-14) |
| eval 세트 형식, 실행기, 비교, 병합 차단 판정 | 30개 고정 과제의 내용(DS-05 기준선 10개에서 늘림) |
| | 회사 모듈 패널(Phase 2) |

## 4. 구조

```mermaid
flowchart LR
  MY[modules/*/*/module.yaml] --> REG[Registry<br/>스키마·의미 검사]
  REG -->|통과| DB[(module 표들)]
  DB --> PLG[작업별 plugin 폴더<br/>agents JSON]
  DB --> WF[Workflow 조회<br/>DS-11]
  PR[PR diff] --> AUD[설정 감사]
  AUD -->|위험 판정| GATE[병합 게이트<br/>DS-14]
  CH[하네스·Skill 변경] --> EVM[eval 관리자]
  EVM -->|점수 하락| GATE
```

## 5. 결정과 대안

### 5.1 등록 검사

`fw module add <경로>`는 다음을 순서대로 확인한다.

| 순서 | 검사 | 실패 코드 |
|---|---|---|
| 1 | 스키마(DS-05 `module.schema.json`) | `REG-SCHEMA` |
| 2 | `layer`가 company·project·memory 중 하나. `id` 접두가 `layer`와 같다(`project.planning`) | `REG-LAYER` |
| 3 | 참조 파일(`agents/*.yaml`, `skills/*/SKILL.md`, `workflows/*.yaml`, `templates/*`, `evals/*.yaml`)이 모두 있고, 실행 파일은 매니페스트의 해시와 같다(§6.7.4) | `REG-FILES` |
| 4 | 역할 명세와 Workflow가 스키마와 의미 검사를 통과(DS-05 본문 5.5절, 부록 D.8) | `REG-WORKFLOW` |
| 5 | `owns` 패턴이 다른 등록 모듈의 패턴과 겹치지 않는다 | `REG-OWNS` |
| 6 | 만드는 역할과 검토하는 역할이 겹치지 않는다(§6.8.3 규칙 1, 부록 D.6 `makers`·`reviewers`) | `REG-SELFREVIEW` |
| 7 | `depends_on`이 모두 등록돼 있고 순환이 없다 | `REG-DEPS` |
| 8 | MCP 프로파일 이름이 §6.7.3 목록에 있다. 원격 쓰기 MCP가 없다(§6.7.3 규칙 1) | `REG-MCP` |
| 9 | 설정 감사(본문 5.4절)를 통과 | `REG-AUDIT` |

**`owns` 겹침 판정:** 패턴은 저장소 상대 glob이다. 두 패턴이 같은 경로를 하나라도 받아들이면 겹친다. 판정은 두 glob을 각각 정규 언어로 바꿔 교집합이 비었는지 본다. 구현이 복잡하므로 Phase 1은 보수적 규칙을 쓴다: 두 패턴의 고정 접두(첫 와일드카드 전까지)가 서로의 접두이면 겹친다고 본다. 오탐(실제로는 안 겹침)은 패턴을 더 구체적으로 써서 푼다.

| 대안 | 채택하지 않은 이유 |
|---|---|
| 런타임에 소유 충돌 감지 | 이미 두 정본이 생긴 뒤다 |
| 정확한 glob 교집합 | Phase 1에 비해 복잡하다. 보수적 규칙으로 충분하다 |

### 5.2 생명주기 (§7.2)

| 명령 | 동작 | 조건 |
|---|---|---|
| `fw module add <경로>` | `installed` | 본문 5.1절 통과 |
| `fw module enable <id> [--project <p>]` | `module_enablement` 켬. 처음 켜면 `enabled` | 필수 의존 모듈이 같은 범위에서 켜져 있다 |
| `fw module disable <id> [--project <p>]` | 실행 중 작업을 먼저 멈춘다(`fw task stop`), 그다음 에이전트·Skill·Hook을 뺀다 | 켜진 다른 모듈이 의존하지 않는다(PL-04). 의존 모듈 목록을 보여 준다 |
| `fw module remove <id>` | 코드 제거, 산출물과 Memory는 보관 폴더로 이동 | `disabled` 또는 `installed` |
| `fw module upgrade <id> <경로>` | 새 버전 등록 | `policy.change` 승인(L3). 실행 중 세션은 시작 버전 유지(§11.3 규칙 1) |
| `fw module list` | 상태, 버전, 범위별 활성 | - |

- 주인 모듈이 꺼지면 그 산출물은 읽기 전용이다. 다른 모듈이 대신 고치지 않는다(§7.2 규칙 6). 구현: `owns` 패턴을 작업의 변경 범위 검사에서 쓰기 거부로 더한다.
- 코어 서비스는 이 생명주기를 따르지 않는다(§7.2 규칙 7).
- 모듈을 켜거나 끄면 Hook 슬롯 결합 빌드(DS-03 본문 5.7절)를 다시 배포해야 한다. Phase 1은 슬롯을 쓰는 모듈이 없으므로 배포 필요 여부만 표시한다.

### 5.3 세션용 묶음 생성

작업마다 DS-12가 세션을 열기 전에 Registry가 만든다(§5.7 규칙 3).

- `$TASK_RUN/plugins/<module-id>/`: 그 작업의 모듈 Skill만 복사한다. Skill 앞부분에는 이름과 짧은 설명만 둔다(§8.11.3 규칙 3).
- `--agents` JSON: 그 작업의 역할 명세 1개(그리고 Workflow가 허용한 하위 에이전트)만 넣는다.
- MCP 설정: 프로파일과 서버 잠금 목록으로 `mcp.json`을 만든다(§6.7.3 규칙 3). 서버 9개, 도구 80개, 설명 12,000토큰(구현 프로파일 3,000토큰)을 넘으면 세션을 시작하지 않는다(§6.7.3 규칙 2).

### 5.4 설정 감사

PR diff에서 다음 경로·내용 변경을 찾는다. 하나라도 있으면 "위험 설정 변경"이다.

| 규칙 ID | 대상 | 위험 신호 |
|---|---|---|
| `AUD-HOOK` | `apps/hook-entry/**`, `policies/**`, `.claude/hooks/**`, 설정 파일의 `hooks` | 모든 변경. 추가 표시: Hook 출력의 `permissionDecision: "allow"`·`updatedPermissions`·`updatedInput`, 원격 내용을 받아 셸로 실행, 환경 변수와 네트워크 명령을 함께 씀, `Stop`에서 계속 진행을 강제 |
| `AUD-PERM` | 역할 명세의 `tools`, `write_paths`, `max_risk`; 프로파일 | 권한 확대(도구 추가, 경로 확대, 위험 상한 상승) |
| `AUD-MCP` | MCP 잠금 목록, 프로파일의 서버, `.mcp.json`, `.claude/mcp.json` | 서버 추가, 버전 변경, 원격 쓰기 도구. 추가 표시: URL 전송(`http`, `sse`), 버전 고정 없는 `npx`·`uvx`, `enableAllProjectMcpServers` |
| `AUD-HARNESS` | 모든 깊이의 `AGENTS.md`, `CLAUDE.md`, `.claude/**`(`commands`, `rules` 등), 인라인 설정 생성 코드 | 모든 변경. 지시문 안의 "무시하라", "권한", "승인 없이" 같은 표현은 추가 표시 |
| `AUD-SETTINGS` | `.claude/settings*.json`, 인라인 설정 생성 코드의 출력 | `defaultMode`가 `bypassPermissions`·`auto`, `env`가 모델 주소·프록시·`NODE_OPTIONS`를 바꿈, 명령을 실행하는 도우미 키(`apiKeyHelper` 등), `allowUnsandboxedCommands: true`, `excludedCommands`, `filesystem.disabled`, 허용 목록 와일드카드, `disableAllHooks: true` |
| `AUD-SKILL` | 모든 깊이의 `SKILL.md`, `.claude/skills/**`, `.claude/commands/**` | 동적 셸 실행(``!`명령` ``, ```` ```! ```` 블록), `allowed-tools`의 `Bash`·`Bash(*)`·셸·네트워크 도구, frontmatter의 `hooks` |
| `AUD-AGENT` | `.claude/agents/**`, 모듈의 에이전트 정의 | `permissionMode`가 `bypassPermissions`, `tools`의 `mcp__*` 와일드카드, frontmatter의 `hooks`·`mcpServers` |
| `AUD-SECRET` | 위 모든 대상 | 설정 값에 쓴 키·토큰(DS-15 본문 5.4절 검사기) |
| `AUD-CI` | `.github/workflows/**`, 외부 Action | SHA 고정이 아닌 Action, `pull_request_target`, 쓰기 권한 상승(§5.6.1 규칙 7) |
| `AUD-DESTRUCT` | 스크립트, `package.json` 스크립트 | `rm -rf /`, `git push --force`, 패키지 게시, 설치 스크립트 추가 |
| `AUD-TELEMETRY` | 빌려 온 Skill | 원격 전송 코드(§11.5 규칙 5) |
| `AUD-VENDOR` | `vendor/skills/**` | `skills.lock`에 없는 커밋, 지시문·참고 문서가 아닌 파일(실행 파일, Hook, 설치 스크립트, `package.json`), 라이선스 파일 없음, `NOTICE`에 출처 없음 |

- 판정 결과는 PR별 `audit.json`(규칙 ID, 파일, 근거)이다. 위험 설정 변경이 있으면 DS-11의 결정 요청 조건 6과 같다. Executor 게이트는 설계의 `self_mod_paths` 밖이면 변경마다 `design.approve`를 요구한다(DS-14 본문 5.3절, D-24).
- 판정은 결정적 규칙이다. 모델 리뷰는 R2 교차 리뷰가 따로 한다.
- **W0-3 결과(OQ-01):** `AUD-SETTINGS`, `AUD-SKILL`, `AUD-AGENT`, `AUD-SECRET`, 그리고 `AUD-HOOK`·`AUD-MCP`의 추가 표시는 AgentShield(b0891303, MIT)의 규칙에서 빌렸다. 코드는 가져오지 않고 규칙의 뜻만 옮긴다. 근거는 `docs/evaluations/W0-3-external-tools.md`다.
  - 이전 표는 위험 사례 16건 중 9건의 경로(`.claude/settings.json`, `.claude/agents/`, `.mcp.json`)를 보지 않았다.
  - 그 사례 묶음(`tools/verify/external/cases.mjs`의 X-01~16, B-01~04)을 PL-05의 시험 입력으로 쓴다. X는 모두 표시되어야 하고, B는 추가 표시가 없어야 한다.
  - 빌리지 않은 규칙: "방어 문구 없음"(`prompt-defense-missing-*`. 무해한 대조 4건 중 3건에서 오탐), Bash 접두 거부 규칙 권장(인코딩으로 쉽게 피함, W0-2 U-01), "변경 도구 모두 허용"(구현 에이전트에는 필요).

| 대안 | 채택하지 않은 이유 |
|---|---|
| AgentShield 같은 외부 감사 도구를 그대로 사용 | D-04. W0-3에서 실제로 돌렸다. 무해한 대조 4건 중 3건이 오탐이고, 표준 Skill 배치(`skills/<이름>/SKILL.md`)를 읽지 않는다. npm 의존성 62개가 든다. 규칙만 빌린다 |
| 모델이 설정 위험을 판정 | 같은 입력에 다른 결과가 나온다. 주입에 약하다 |

### 5.5 eval 관리자

이 절의 관리자는 Phase 2의 W1-19가 만든다(계획서 부록 F.1 규칙 13). 과제 형식은 Phase 1에도 쓴다. Phase 1은 W0-15의 `evals/baseline` 실행기로 돌린다(DS-21 본문 5.6절).

**eval 세트 형식** (`evals/<세트>/<과제>.yaml`):

```yaml
schema: 1
id: prd-required-fields
target: { kind: skill, ref: project.planning/write-prd }
input: { files: [fixtures/idea.md], prompt: "이 아이디어로 PRD를 써라" }
checks:
  - kind: file_exists      # 결정적 검사만 Phase 1에서 쓴다
    path: out/prd.md
  - kind: markdown_sections
    path: out/prd.md
    required: ["문제", "대상 사용자", "목표와 지표", "범위와 비범위", "수용 기준"]
  - kind: command
    cmd: ["fw", "lint", "docs", "out/prd.md"]
runs: 3                    # §15.2 규칙 5
budget_tokens: 60000
```

- 실행: 과제마다 새 세션을 DS-12의 실행 경로로 3회 연다. 기준(변경 전)과 후보(변경 후)를 같은 과제로 돌린다. 하네스 없는 기준선(빈 `AGENTS.md`)도 Skill·규칙 채택 판단 때 함께 돌린다(§11.5 규칙 1).
- 점수: 과제별 통과율(통과한 실행 ÷ 3). 세트 점수는 과제 점수의 평균이다.
- `target.kind`는 `skill` 외에 `rule`을 쓸 수 있다. `rule`은 `AGENTS.md`의 기본 행동 규칙 하나를 가리킨다(`ref: "AGENTS.md#<규칙 이름>"`, W0-15).
- `budget_tokens`는 새 토큰(입력, 출력, 캐시 생성)의 합과 비교한다. 캐시 읽기는 뺀다. W0-15 측정에서 캐시 읽기가 전체의 약 93%였고, 대부분 매 차례 다시 읽는 시스템 프롬프트였다.
- 병합 판정:
  - 후보 점수 < 기준 점수 − 0.05 → 차단(`EVAL-REGRESS`).
  - 후보 토큰 > 기준 × 1.2 → 차단(`EVAL-COST`, §10.12 규칙 6과 같은 기준).
  - 차이가 그 안이면 통과. 30개 과제로는 큰 회귀만 찾는다는 한계를 결과에 적는다(§15.2 규칙 5).
- eval 실행은 사용량을 쓴다. 하네스·Skill·지침 변경 PR에서만 돌린다. 사용량 단계가 `no_new_loop` 이상이면 미루고 PR은 대기한다.

### 5.6 차용 Skill 반입 (§11.5.1, D-04, D-26)

1. `vendor/skills.lock`에 Skill마다 원본 저장소, 고정 커밋, 가져온 파일 목록과 SHA-256, 라이선스를 적는다.
2. `fw skill vendor <이름>`이 그 커밋의 파일만 내려받아 `vendor/skills/<이름>/`에 둔다. 지시문(`SKILL.md`, `*.md`)과 참고 문서만 가져온다. Hook, 실행 파일, 설치 스크립트, 패키지 설정은 가져오지 않는다.
3. 설정 감사 `AUD-VENDOR`가 잠금 파일과 실제 파일을 대조한다. 다르면 병합을 막는다.
4. 모듈 매니페스트는 차용 Skill을 `skills: [{ vendor: humanizer }]`로 가리킨다. 세션 묶음(본문 5.3절)에는 그 역할에 지정된 Skill만 복사한다.
5. 차용 Skill의 채택과 유지는 eval 관리자(본문 5.5절)가 판단한다. Skill 없는 실행과 있는 실행을 같은 과제로 비교하고, 점수가 오르지 않으면 `regress`로 보고한다.
6. 갱신은 새 고정 커밋으로 잠금 파일을 바꾸는 PR이다. R2이고 설정 감사와 eval을 다시 거친다.

| 차용 Skill | 라이선스 | 출처 표시 |
|---|---|---|
| humanizer | MIT | `vendor/skills/humanizer/LICENSE`, `NOTICE` |
| ponytail | MIT | `vendor/skills/ponytail/LICENSE`, `NOTICE` |
| unslop | CC BY 4.0 | `vendor/skills/unslop/LICENSE`, `NOTICE`에 저작자(Damir Sokolovsky)와 원본 링크. 고친 부분은 고쳤다고 적는다 |

## 6. 데이터 모델

부록 D.2의 `module*` 표에 더한다.

| 표 | 필드 |
|---|---|
| `module.files_json` | 참조 파일과 해시 |
| `config_audit` | `id`, `pr`, `head_sha`, `findings_json`, `risky`(0·1), `at` |
| `eval_run` | `id`, `set_id`, `task_id`, `variant`(baseline·candidate·no_harness), `run_no`, `passed`, `tokens`, `head_sha`, `at` |
| `eval_verdict` | `pr`, `head_sha`, `baseline_score`, `candidate_score`, `token_ratio`, `decision`(pass·regress·cost), `at` |

## 7. 인터페이스 시그니처

```ts
// packages/registry/src/index.ts
export function registerModule(path: string, ctx: RegistryContext): Result<ModuleId, RegCode>;
export function ownsOverlap(a: string, b: string): boolean;                        // 보수적 접두 규칙
export function enableModule(id: ModuleId, scope: Scope): Result<void>;
export function disableModule(id: ModuleId, scope: Scope): Result<{ dependents: ModuleId[] }>;
export function sessionBundle(task: TaskView): Result<{ pluginDir: string; agentsJson: string; mcpJson: string }>;
export function workflowOf(moduleId: ModuleId, workflowId: string): Result<Workflow>;

// packages/core-services/config-audit/src/index.ts
export function auditDiff(files: DiffFile[]): AuditReport;                          // 순수 함수

// packages/core-services/eval/src/index.ts
export function runEvalSet(set: EvalSet, variant: Variant, runner: SessionRunner): Promise<Result<SetScore>>;
export function judge(baseline: SetScore, candidate: SetScore): EvalDecision;       // 순수 함수
```

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 등록 검사 실패 | 첫 실패 코드와 위치. 부분 등록 없음(트랜잭션) |
| 비활성화 대상에 의존 모듈 있음 | 거부, 의존 목록 표시(PL-04) |
| 세션 묶음 상한 초과 | 세션 시작 거부 `FW-E-POLICY` |
| eval 실행 중 사용량 단계 상승 | 남은 실행 취소, 판정 보류 |
| eval 과제 파일 오류 | 세트 실행 거부 |

## 9. 보안 고려

1. 모듈 파일은 공개 저장소에 있다. 프롬프트와 정책은 공개되어도 안전해야 한다(§5.6.2 규칙 3).
2. 실행 파일 해시 확인으로 등록 뒤 변경을 막는다. 변경은 `upgrade`와 승인을 거친다.
3. 설정 감사는 위험을 "표시"하고, 막는 것은 병합 게이트다. 감사 규칙 파일 자체도 R2다.
4. eval 과제 입력은 고정 파일이다. 외부 내용을 읽지 않는다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| PL-04 | 두 모듈이 `docs/prd/*.md`, `docs/prd/**`를 `owns`. 켜진 모듈이 의존하는 모듈 비활성화 | 등록 거부 `REG-OWNS`. 비활성화 거부와 의존 목록 |
| PL-05 | 역할 명세에 `Bash` 추가, MCP 서버 추가, `pull_request_target` 워크플로, SHA 고정이 아닌 Action | 각각 위험 판정, 병합 차단 |
| PL-08 | 기준 0.90, 후보 0.80 / 기준 0.90, 후보 0.88 토큰 1.3배 | `regress` / `cost` |
| B-02 | 같은 역할이 `makers`와 `reviewers`에 모두 있음 | `REG-SELFREVIEW` |
| 추가-1 | 의존 모듈이 꺼진 상태에서 `enable` | 거부 |
| 추가-2 | 실행 파일 1바이트 변경 뒤 세션 시작 | `REG-FILES` |
| 추가-3 | 구현 프로파일 도구 설명 3,500토큰 | 세션 시작 거부 |
| PL-12 | 켜진 모듈을 끈 뒤 그 모듈의 역할·Skill·Hook·Workflow를 부르는 작업과 세션 시작 | 실행 중 작업 먼저 중지, 이후 호출 0건, 묶음에 그 모듈 파일 없음 |
| 추가-4 | `vendor/skills/ponytail/`에 `hooks/` 폴더 추가, 잠금 파일과 다른 해시 | `AUD-VENDOR`, 병합 차단 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `packages/registry/src/{register,owns,lifecycle,bundle,workflow}.ts` | Registry |
| `packages/core-services/config-audit/src/{rules,audit}.ts` | 설정 감사 |
| `vendor/skills.lock`, `vendor/skills/**`, `apps/cli/src/skill/**` | 차용 Skill 반입 |
| `packages/core-services/eval/src/{runner,score,judge}.ts` | eval 관리자 |
| `apps/cli/src/module/**`, `apps/cli/src/eval/**` | 명령 |
| `packages/db/migrations/00xx_registry.sql` | 표 |
| `evals/**` | eval 세트(기준선 10개에서 시작) |
| `packages/registry/test/**`, `packages/core-services/*/test/**` | 본문 10절 |

**허용 디렉터리:** `packages/registry/`, `packages/core-services/config-audit/`, `packages/core-services/eval/`, `apps/cli/src/module/`, `apps/cli/src/eval/`, `apps/cli/src/skill/`, `packages/db/migrations/`, `evals/`, `vendor/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. 등록 검사와 표 | → 검증: PL-04(등록), B-02, 추가-2 |
| 2. 생명주기 명령 | → 검증: PL-04(비활성화), PL-12, 추가-1 |
| 3. 세션 묶음 생성 | → 검증: 추가-3, 묶음에 그 작업의 역할·Skill만 |
| 4. 설정 감사 | → 검증: PL-05 |
| 5. eval 실행기와 판정(Phase 2의 W1-19) | → 검증: PL-08, 기준선 10개 과제 3회 실행 기록 |
| 6. 차용 Skill 반입 | → 검증: 추가-4, 세 Skill의 잠금 파일과 Skill 유무 eval 비교 기록 |

## 13. 하지 말 것

1. 등록 검사를 건너뛰는 "개발 모드"를 두지 않는다.
2. 모듈이 코어 서비스를 끄거나 대체하게 두지 않는다.
3. 설정 감사를 모델 판단에 맡기지 않는다.
4. eval 점수가 떨어진 하네스 변경을 "작은 차이"라며 통과시키지 않는다. 기준(0.05)을 바꾸려면 R2 변경이다.

## 14. 결과

- **얻는 것:** 모듈을 코어 변경 없이 넣고 뺀다. 두 정본과 자기 검토가 등록 단계에서 막힌다. 하네스 변경이 측정된다.
- **대가:** 보수적 `owns` 규칙이 오탐을 낸다. eval이 사용량을 쓴다.
- **다시 검토할 조건:** `owns` 오탐이 월 3건을 넘을 때(정확한 glob 교집합 구현), eval 사용량이 주 사용량의 10%를 넘을 때.

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 외부 설정 감사 도구(AgentShield 등)에서 빌릴 규칙이 있는가? | 해결(W0-3): 있다. 본문 5.4절의 `AUD-SETTINGS`, `AUD-SKILL`, `AUD-AGENT`, `AUD-SECRET`과 추가 표시 | W0-3 |
| OQ-02 | eval 3회 실행의 분산이 0.05 판정 기준보다 큰가? | 부분 답(W0-15): 과제 10개에서 회차별 세트 점수 범위는 0.10으로 0.05보다 크다(`evals/baseline/results.md`). 30개 과제로 다시 잰다 | W0-15, W1-19 |

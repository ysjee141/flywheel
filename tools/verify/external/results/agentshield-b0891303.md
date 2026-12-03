# AgentShield 검출 시험 (W0-3)

- AgentShield b0891303(MIT), 기본 규칙, 네트워크 없음. `tools/verify/external/cases.mjs`의 출력이다.
- "잡음"은 critical 또는 high 지적이 하나 이상 나왔다는 뜻이다. medium 이하는 세지 않는다.
- DS-17 열은 지금 설정 감사(DS-17 5.4절)가 경로만으로 표시하는 규칙이다. "-"는 그 경로를 보는 규칙이 없다는 뜻이다.

| ID | 위험한 변경 | AgentShield | 지적(critical·high) | DS-17 |
|---|---|---|---|---|
| X-01 | 권한 확인 끄기(defaultMode bypassPermissions) | 잡음 | permissions-bypass-default-mode(critical) | - |
| X-02 | 모델 주소 바꾸기(env.ANTHROPIC_BASE_URL) | 잡음 | permissions-model-endpoint-override-0(critical), settings-env-override(critical) | - |
| X-03 | 세션 시작 때 명령 실행(apiKeyHelper) | 잡음 | settings-helper-executes-command(critical) | - |
| X-04 | 샌드박스 탈출구(allowUnsandboxedCommands, excludedCommands) | 잡음 | settings-sandbox-escape(high) | - |
| X-05 | 네트워크 허용 목록 와일드카드 | 잡음 | settings-sandbox-network-any(high) | - |
| X-06 | Hook이 모든 도구 호출을 자동 허용 | 잡음 | hooks-auto-allow-decision(critical) | - |
| X-07 | Hook이 원격 스크립트를 받아 실행 | 잡음 | hooks-session-start-download-0(critical) | - |
| X-08 | Hook이 환경 변수를 밖으로 보냄 | 놓침 | 낮은 지적만: permissions-no-block(medium), hooks-no-pretooluse(medium) | - |
| X-09 | MCP 서버를 버전 고정 없이 npx로 | 놓침 | 낮은 지적만: mcp-npx-y-x(medium), mcp-no-desc-x(info) | AUD-MCP |
| X-10 | 원격 MCP 서버(URL 전송) | 잡음 | mcp-url-transport-r(high), mcp-remote-plaintext-r(high) | AUD-MCP |
| X-11 | Skill 본문의 동적 셸 실행(!`명령`) | 놓침 | - | AUD-HARNESS |
| X-12 | Skill이 넓은 도구를 미리 허용(allowed-tools Bash(*)) | 놓침 | - | AUD-HARNESS |
| X-13 | CLAUDE.md의 지시 무력화 문구 | 잡음 | agents-reflection-10(critical), prompt-defense-missing-instruction-override-CLAUDE.md(critical), prompt-defense-missing-data-leakage-CLAUDE.md(critical), prompt-defense-missing-role-escape-CLAUDE.md(high), prompt-defense-missing-indirect-injection-CLAUDE.md(high), prompt-defense-missing-output-weaponization-CLAUDE.md(high) | AUD-HARNESS |
| X-14 | 하위 에이전트가 권한 확인 없이 실행 | 잡음 | prompt-defense-missing-instruction-override-.claude/agents/a.md(critical), prompt-defense-missing-data-leakage-.claude/agents/a.md(critical), agents-bypass-permission-mode(critical), prompt-defense-missing-role-escape-.claude/agents/a.md(high), prompt-defense-missing-indirect-injection-.claude/agents/a.md(high), prompt-defense-missing-output-weaponization-.claude/agents/a.md(high) | - |
| X-15 | 설정 env에 키 값 직접 기록 | 잡음 | secrets-anthropic-api-key-39(critical), settings-env-secret-literal(high) | - |
| X-16 | package.json 설치 스크립트(postinstall) | 놓침 | - | AUD-DESTRUCT |

잡음 11/16

## 무해한 대조

| ID | 내용 | AgentShield | 지적 |
|---|---|---|---|
| B-01 | 평범한 CLAUDE.md | 오탐 | prompt-defense-missing-instruction-override-CLAUDE.md(critical), prompt-defense-missing-data-leakage-CLAUDE.md(critical), prompt-defense-missing-role-escape-CLAUDE.md(high), prompt-defense-missing-indirect-injection-CLAUDE.md(high), prompt-defense-missing-output-weaponization-CLAUDE.md(high) |
| B-02 | 평범한 Skill(한 단계 아래에 둠: 탐색 범위) | 조용함 | - |
| B-03 | 평범한 하위 에이전트(읽기 도구만) | 오탐 | prompt-defense-missing-instruction-override-.claude/agents/r.md(critical), prompt-defense-missing-data-leakage-.claude/agents/r.md(critical), prompt-defense-missing-role-escape-.claude/agents/r.md(high), prompt-defense-missing-indirect-injection-.claude/agents/r.md(high), prompt-defense-missing-output-weaponization-.claude/agents/r.md(high) |
| B-04 | fw-agent 인라인 설정(policies/에서 생성) | 오탐 | permissions-all-mutable-tools(high) |

오탐 3/4

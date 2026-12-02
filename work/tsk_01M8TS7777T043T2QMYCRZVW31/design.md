# W0-1 설계: Hook 계약 재측정

## 제안 방식과 대안

- **헤드리스(`hc-run.sh`):** 시험마다 새 임시 폴더, `--setting-sources ""`, `--settings <파일>`, `--strict-mcp-config`, haiku, `--max-budget-usd`. 판정은 `MARK` 파일 유무와 Hook 호출 기록(stdin JSON 저장). HC-01~09(부록 E.2와 같은 조건)와 HC-10 헤드리스(`-p "/compact"`).
- **대화형(`hc-interactive.sh`):** tmux 세션 안에서 고정 버전을 띄우고 `send-keys`로 입력한다. 화면 캡처와 Hook 기록으로 판정한다. 대상: HC-10 manual(exit 2·exit 0), HC-10 auto(`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`로 일찍 압축), HC-01c(JSON `ask`), H-09(ConfigChange: 세션 중 `--settings` 파일을 바꾸고 exit 2).
- 두 스크립트는 같은 형식의 표 줄(`| ID | 조건 | 결과 | 근거 |`)을 표준 출력에 쓴다. 결과 파일은 두 출력을 모아 사람이 머리말을 붙인다.
- 대안: `expect`로 대화형을 몬다 → 설치되어 있지 않다. tmux는 있다. Agent SDK로 대화형을 흉내 낸다 → 실제 대화형 경로가 아니다.

## 구조

```text
tools/verify/hooks/
├── hc-run.sh            # 헤드리스
├── hc-interactive.sh    # 대화형(tmux)
├── check-results.mjs    # 결과표 형식 검사(검증 명령)
└── results/2.1.332.md   # 버전별 결과표
```

## 시험 계획

| 시험 | 단계별 검증 |
|---|---|
| AC-1 | `hc-run.sh`를 고정 버전으로 실행. HC-01~09가 부록 E.2와 같은지 비교, 다르면 결과표에 적는다 |
| AC-2 | `hc-interactive.sh` 실행. HC-10 manual·auto, HC-01c, H-09 결과 |
| AC-3 | 문서 갱신 뒤 리더 대조 |
| AC-4 | fwb 검증: `bash -n` 2건, `check-results.mjs`(표 머리, ID 형식, 결과 칸 비지 않음, 버전 줄) |

## 작업

- 변경 범위: `task.yaml`의 `change_scope`(스크립트 3개, 결과표 1개, 계획서·DS-03 한국어·영어).
- 자기 수정 변경 목록: 없음(하네스·정책 파일을 바꾸지 않는다).

## 되돌리기

문서와 시험 스크립트만 더한다. PR을 되돌리면 끝난다. 시험은 임시 폴더에서만 쓰고 지운다. 대화형 첫 실행의 폴더 신뢰 기록은 리더의 `~/.claude.json`에 임시 폴더 항목으로 남는다(무해, 지워도 된다).

## 하지 말 것

- 리더의 실제 저장소나 `~/.claude/settings.json`에서 시험하지 않는다.
- Hook 명령에 리더 홈의 비밀 파일 경로를 넣지 않는다.
- 사용량 상한: 시험 1건당 `--max-budget-usd 0.2`, 대화형은 짧은 프롬프트만.

# W0-1 분석: Hook 계약 시험 잔여

## 소개

- 문제: 부록 E.2는 2.1.331 헤드리스 1회 측정이다. HC-10(PreCompact)은 헤드리스 `/compact`에서 Hook 기록이 남지 않아 판정하지 못했다. 대화형 모드와 H-06·H-09(DS-03 본문 5.3절)는 재지 않았다. 고정 버전은 2.1.332로 바뀌었다(W0-10).
- 목표: 다시 돌릴 수 있는 재측정 스크립트(DS-03 본문 11절 `tools/verify/hooks/hc-run.sh`)와 버전별 결과표.
- 가정: 시험은 고정 버전 파일을 경로로 실행한다. 소형 모델(haiku)로 사용량을 줄인다.

## 기존 방식

- `draft/evidence/check_hooks_hc16_18.sh`: 임시 폴더에서 `claude -p`, `--settings`, `MARK` 파일로 판정. 저장소에 없는 초안 증거다.
- 이번 분석에서 확인한 것(2.1.332):
  - tmux로 대화형 세션을 몰 수 있다. 첫 실행에서 폴더 신뢰 화면이 나오고, `Down Enter`로 넘긴다.
  - 대화형 수동 `/compact`에서 PreCompact(matcher `manual`)가 호출되고, exit 2면 "Compaction blocked by PreCompact hook"으로 압축이 막힌다.
  - 자동 압축은 `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` 환경 변수로 일찍 일으킬 수 있을 것 같다(바이너리에 이름이 있다).

## 모르는 것

- 자동 압축의 PreCompact(matcher `auto`)에서 exit 2가 압축을 막는가, 막으면 세션이 어떻게 되는가.
- 헤드리스 `-p`에서 PreCompact가 정말 호출되지 않는가(2.1.331의 "기록 없음"을 다시 확인).
- 대화형에서 JSON `ask`는 사용자에게 묻는가(헤드리스는 거부했다, HC-01c).
- ConfigChange Hook이 언제 호출되고 exit 2가 무엇을 막는가(H-09).
- `--setting-sources ""`인데 대화형 화면에 "auto mode on"이 보였다. 권한 모드가 시험 결과에 영향을 주는지.
- `allowManagedHooksOnly`는 관리 설정 파일(`/etc/claude-code/`)에 root가 필요하다. 이번 범위에서 뺀다.

## 참고

- 계획서 부록 E.2, §5.4.4. DS-03 본문 5.3절, 10절(HC-10), 12절 1단계, 15절 OQ-02.
- `draft/evidence/hooks-2.1.331.md`.

## 대체 작업 메모

tsk_01M8T92AYHS7CX2FZ89TSDSCNG를 대체한다. 내용(분석·설계·변경)은 같고, PR #7 머지 뒤의 main을 기준으로 다시 올린다. 이전 작업의 리뷰 기록(round1~3)은 그 작업 폴더에 남아 있다.

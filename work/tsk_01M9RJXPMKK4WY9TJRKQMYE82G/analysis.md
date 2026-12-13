# 분석: W0-13a

## 소개

- DS-05의 W0-13(문서·Mermaid 검사기, STE-KO 규칙)은 범위가 커서 셋으로 나눈다(리더 결정 2026-12-14). W0-12는 LOC 검사기 하나로 리뷰 한도에 두 번 닿았다.
  - W0-13a: Mermaid 검사기, 실행기를 검사기 여러 개로 넓히기, CI 연결(이 작업)
  - W0-13b: 문서 구조 규칙 DOC-LINK·SECREF·ID-DUP·ID-UNDEF·INJECT
  - W0-13c: 문장 규칙 DOC-SENT·BANNED·TERM·NOUNCHAIN(경고), `docs/ste-ko.md`, `docs/glossary.yaml`, OQ-01·03 측정
  - DOC-TEMPLATE은 Phase 1 문서부터 켠다(phase0-review-checklist).
- 새 의존성 mermaid 11, jsdom 추가는 리더가 승인했다(2026-12-14).

## 기존 방식

- `tools/checks/src/cli.ts`는 `loc` 하나만 받는다. 파일 목록은 `loc/check.ts`의 `supported`와 `loc/exclude.txt`로 거른다.
- `run.ts`의 `runChecks`는 검사기 1개를 받고, 면제 전체를 그 검사기 기준으로 판정한다. 검사기가 둘이 되면 loc 면제가 mermaid에서 "쓰이지 않음"으로 나온다.
- CI(`checks.yml` LOC 단계)는 기준 커밋에 `cli.ts`가 있으면 기준 커밋 검사기로 `loc`을 부른다. 기준 커밋의 CLI는 `mermaid`를 모른다.

## 사전 시험(scratchpad)

- mermaid 11.17.2 + jsdom 31.2.0, DS-05 5.4대로 전역 6개를 두고 `mermaid.parse`: 추적되는 .md 148개의 mermaid 블록 100개 모두 통과, 불러오기 0.2초, 전체 1.3초. 깨진 flowchart 2종은 거부.
- jsdom 없이는 100개 중 88개가 `DOMPurify.addHook is not a function`으로 실패한다. jsdom은 필요하다.
- `grep -c '```mermaid'`는 104를 세지만 4개는 본문 속 인라인 언급이다. 펜스 판별은 줄 단위 CommonMark 규칙이 필요하다.
- mermaid 최신은 12.4.1이다. DS-05 5.4는 11이므로 11.17.2로 고정한다.

## 모르는 것

- 없다.

## 참고

- docs/design/DS-05-check-tools-and-schemas.md 5.4, 7, 13
- 사전 시험 스크립트: scratchpad mspike/spike.mjs(저장소에 넣지 않음)

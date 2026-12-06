# 분석: W0-12b

## 소개

- W0-12(tsk_01M96R9HG7NVN37AYWXYMZ570H)가 리뷰 한도(4회 리뷰, 3회 수정)에 닿아 취소됐다. 리더 결정(A): 같은 브랜치에서 남은 지적만 고치는 새 작업으로 대신한다.
- 4차 리뷰: Codex pass(medium 1), Claude inconclusive(medium 1, low 5). high는 없다.
- 이 작업의 기준 커밋은 취소 직후다. 리뷰는 남은 수정만 본다. 검사기 전체는 취소된 작업의 4회 리뷰가 봤다(`work/tsk_01M96R9HG7NVN37AYWXYMZ570H/review-round*.json`).

## 기존 방식

- `tools/checks`: LOC 검사기, 공통 실행기, 기준선·면제, CI 단계(취소된 작업의 design.md "구현 중 바뀐 점"에 결정과 받아들인 위험).

## 모르는 것

1. Python 재귀 한도 시험 입력: 기본 한도에서 실제로 RecursionError가 나는 정상 파일이 필요하다. 왼쪽으로 깊어지는 이항 연산 사슬(`1+1+…`)로 만들고, 한도를 올리기 전 코드에서 실패하는지 확인한다.

## 참고

- `work/tsk_01M96R9HG7NVN37AYWXYMZ570H/review-round4-claude.json`, `work/tsk_01M96R9HG7NVN37AYWXYMZ570H/review-round4-codex.json`
- DS-05 5.1·5.2·8절

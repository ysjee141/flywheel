# 분석: confirm merge PR 본문

## 소개

- `fwb confirm merge`(`tools/fwb/src/confirm.ts`)는 `gh pr create`를 직접 부른다. 본문은 `fwb task <ID> (<위험>)`와 `content <해시>` 두 줄이다.
- 리더는 PR 화면에서 무엇이 바뀌었고 어떻게 확인했는지 알 수 없다. 그래서 작업 폴더를 따로 열어야 한다.
- 리더 결정(2026-12-03): 본문은 기존 기록으로 만든다. 요약 파일을 저장소에 더하지 않는다.
- `tools/fwb/**`는 하네스 경로라 R2다(`stages.ts`의 `HARNESS`).

## 기존 방식

- **본문에 쓸 수 있는 기록은 이미 다 있다.**
  - `task.yaml`: 목표, 수용 기준, 하지 않은 것
  - 재검증 결과: confirm merge가 방금 만든 `VerifyReport`
  - `review.json`: 판정 목록. R0에는 없다
  - `chain.jsonl`: 단계 이력, 되돌림(`back`)
  - git: 시작 커밋(`chain[0].commit`)부터 HEAD까지의 변경
- **기존 시험:** happy path는 가짜 gh가 URL만 돌려주고, 인자는 보지 않는다.

## 모르는 것

1. **본문 상한:** GitHub 본문 상한은 65,536자다. 인자 하나의 상한은 Linux에서 128KiB(`MAX_ARG_STRLEN`)다. 그래서 60,000자에서 자르면 둘 다 안전하다.
2. **task.yaml 글을 그대로 넣을 때 생기는 문제:** 에이전트가 쓴 글이라 세 가지가 생긴다.
   - `@이름`이 알림을 보낸다.
   - `<!-- -->`가 리더 화면에서 내용을 숨긴다.
   - `|`가 표를 깬다.

   그래서 `<`, `>`, `&`는 엔티티로 바꾸고, `@` 뒤에 보이지 않는 문자를 넣는다. 자유 글은 표 대신 목록으로 쓴다.
3. **리뷰 횟수:** `chain`에서 `action: back`이고 `from: review`인 항목 수에 1을 더하면 된다.

## 참고

- DS-02 6.1절 5단계(PR과 병합), DS-06 5.5절
- `tools/fwb/src/confirm.ts`, `stages.ts`(`back` 기록), `verify.ts`(`VerifyReport`)

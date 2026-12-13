# AC-6: CI Lint 단계 로컬 모의 실행 (2026-12-14)

checks.yml의 Lint 단계 run을 그대로 꺼내 bash로 실행했다. BASE=22dc6d2(origin/main), HEAD=9dab23c. 종료 코드 0.

```text
+ node $RUNNER_TEMP/base/tools/checks/src/cli.ts loc --root $GITHUB_WORKSPACE --changed-from 22dc6d2cf91271ed680a9854cd50814d8e6b9c33 --baseline $RUNNER_TEMP/base/tools/checks/baseline/loc.json
loc: 9 files, 0 new findings
+ node $RUNNER_TEMP/base/tools/checks/src/cli.ts mermaid --root $GITHUB_WORKSPACE --changed-from 22dc6d2cf91271ed680a9854cd50814d8e6b9c33 --baseline $RUNNER_TEMP/base/tools/checks/baseline/mermaid.json
mermaid: 5 files, 0 new findings
+ node tools/checks/src/cli.ts docs --changed-from 22dc6d2cf91271ed680a9854cd50814d8e6b9c33
docs: 5 files, 0 new findings
```

- loc·mermaid는 기준 커밋에 검사기가 있어 기준 커밋 것으로, docs는 기준 커밋에 tools/checks/docs/가 없어 PR 쪽 것으로 돈다.
- docs의 "5 files"는 바뀐 파일 수다. 검사는 추적 .md 전체(154개)를 본다(설계: 항상 전체 범위).
- main push는 `cli.ts all`이고 CHECKERS에 docs가 있다(로컬 all: loc 88, mermaid 154, docs 154 파일, 0건).

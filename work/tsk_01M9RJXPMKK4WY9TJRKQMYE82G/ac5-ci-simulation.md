# AC-5 CI 단계 로컬 모의 실행 (2026-12-14, HEAD 27f7207, BASE cb5e8d1 = origin/main)

checks.yml Lint 단계의 run 스크립트를 그대로 꺼내 BASE·RUNNER_TEMP·GITHUB_WORKSPACE만 주고 bash -e로 실행했다. 기준 커밋에는 tools/checks/loc만 있고 tools/checks/mermaid는 없다. 따라서 loc는 기준 커밋 검사기, mermaid는 PR 쪽 검사기로 돈다.

## 1. 이 브랜치 그대로 (PR)
```
loc: 7 files, 0 new findings
mermaid: 8 files, 0 new findings
exit=0
```

## 2. 깨진 mermaid 블록을 커밋에 더한 경우 (PR)
```
loc: 7 files, 0 new findings
MERMAID-PARSE zz-broken.md:4 mermaid parse failed: Parse error on line 3:
mermaid: 9 files, 1 new findings
exit=1
```

## 3. main push (BASE 없음)
```
loc: 82 files, 0 new findings
mermaid: 150 files, 0 new findings
exit=0
```

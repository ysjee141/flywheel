# 분석: W0-4

## 소개

- DS-06(확정 2026-12-01)의 Phase 0 부분을 만든다. 로드맵 W0-4의 수용은 GH-01, GH-04, GH-05다. DS-06 시험의 GH-07(ruleset 부분)을 더한다.
- 위험 등급은 R2다. 워크플로·ruleset·병합 절차를 바꾼다(§5.6.1 규칙 8).
- 리더 결정(2026-12-04):
  - GH-04는 Phase 1까지 미루지 않는다. 임시 fine-grained 토큰(1일 만료)으로 지금 시험하고 지운다.
  - 저장소 설정은 설계 확정 뒤 에이전트가 리더의 `gh`로 적용한다. 적용 명령은 런북에 남기고 점검 스크립트로 확인한다.

## 기존 방식 (2026-12-04 조회)

| 항목 | 지금 | DS-06 |
|---|---|---|
| 공개 여부 | 공개 | 같음 |
| 병합 방식(저장소) | merge commit·rebase·squash 모두 켬 | squash만 |
| Wiki, Projects | 켬 | 끔 |
| 자동 병합, 병합 뒤 브랜치 삭제 | 끔, 켬 | 같음 |
| 비밀 검사, 푸시 보호 | 켬 | 같음 |
| Dependabot 경보 | 끔(404) | 켬, 자동 PR 끔 |
| Actions 기본 권한, PR 승인 | read, 끔 | 같음 |
| Actions 허용 범위, SHA 고정 강제 | all, 끔 | SHA 고정(본문 13절 3번) |
| `main` ruleset | active, 우회 없음, PR(승인 0, squash만), 선형, 삭제·강제 푸시 금지 | 같음 |
| 필수 상태 검사 | 비어 있음, 최신 기준 끔 | `checks`, 최신 기준 켬 |
| `rel/**` 태그 ruleset | 없음 | 수정·삭제 금지 |
| 워크플로 | 없음 | `checks.yml` |
| LICENSE 등 | 없음(GitHub 인식 null) | Apache-2.0, NOTICE, CONTRIBUTING, SECURITY |

- **fwb finalize(`confirm.ts`):** `gh pr checks`가 모든 검사 통과면 병합한다. 검사가 없으면("no checks reported") 통과로 본다(W0-4 전 임시 규칙). 이름이 같은 다른 검사를 구별하지 않는다(추가-2).
- **병합 뒤 트리 대조:** 이미 있다(`FWB-TREE`). `confirm-merge.json`에는 PR URL이 있고 병합 SHA는 없다.
- **확인표:** `fwb confirm merge`는 제목·위험·파일 수·리뷰 요약만 보여 준다.
- **CI가 돌릴 시험:** `tools/fwb/test/`(yaml 의존, 잠금 파일 없음), `tools/launch/test/`, `packages/sandbox/test/`(bwrap·systemd 사용자 관리자가 없으면 skip).
- **에이전트 쪽:** 작업 clone 푸시 주소는 `no-push`(실행기 173행). `/mnt/c`는 정책으로 막힌다(V-04). GitHub 자격증명이 홈에 없는지는 W0-2가 파일 읽기로만 봤고, 푸시를 직접 시도한 시험은 없다.
- **`.github/copilot-instructions.md`:** claude-mem 플러그인이 만든 빈 안내문이 공개 저장소에 커밋되어 있다.
- **계획서 §11.6 병합 행:** 이미 PR·squash·트리 대조로 고쳐져 있다. DS-06 11절의 "고칠 파일"은 끝났다.

## 모르는 것

1. **OQ-01:** Free 공개 저장소에서 태그 ruleset을 만들 수 있는가. 적용할 때 API 응답으로 확인한다. 안 되면 DS-06에 기록하고 리더에게 묻는다.
2. **OQ-02:** Workflows 권한이 없는 토큰으로 check-run을 읽을 수 있는가. GH-04 양성 대조에서 기록만 한다(W1-11 판단 입력).
3. **GH-07 태그 시험:** `rel/` 태그 삭제가 막히면 시험 태그를 지울 수 없다. 그래서 시험 태그 하나(`rel/gh07-probe`)가 영구히 남는다. 이름으로 시험용임을 밝힌다.
4. **GH-05 시험 PR:** PR이 `checks.yml`을 고치면 그 PR의 실행은 고친 워크플로로 돈다. 그래서 시험 PR이 직접 `env`와 `secrets` 출력 단계를 넣는다. 실행 뒤 PR을 닫고 브랜치를 지운다.
5. **CI에서 fwb 시험:** fwb e2e 시험은 git과 가짜 gh로 돈다. GitHub 러너에서 git 사용자 설정이 없으면 실패할 수 있다. 첫 PR 실행에서 확인한다.

## 참고

- DS-06(본문 5~13절), DS-02 5.8절, DS-01 5.3·6.3·9절
- `draft/10-p0-test-spec.md` 4절(GH-01~07), `draft/09-roadmap.md` W0-4
- D-08, D-19, §5.6.1, §5.6.2

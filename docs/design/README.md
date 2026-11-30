# 상세 설계 문서

이 폴더는 Flywheel 상세 설계 문서(DS)를 둔다. 문서 목록, 순서, 착수 조건은 계획서 부록 G를 따른다([plan-draft.md](../../plan-draft.md)).

## 작성 규칙

1. 문서는 STE-KO로 쓴다(계획서 §19).
2. 문서는 ADR과 Technical Spec을 합친 양식을 쓴다(계획서 §19.2). 필수 항목: 결론, 맥락, 범위, 구조 다이어그램, 결정과 대안, 인터페이스 시그니처, 데이터 모델, 오류 처리, 보안 고려, 시험 사례, 변경 범위, 단계별 검증, 하지 말 것, 열린 질문.
3. 계획서와 다른 결정을 하면 문서에 이유를 쓰고, 계획서 §23 결정 기록에 새 행을 더한다.
4. Phase 0~1의 문서는 구축 하네스의 설계 단계(계획서 §11.6)로 확정한다. 확정 전 상태는 "초안"이다.
5. 실측이 필요한 사실은 "확인 필요"로 표시하고, 확인할 작업 ID를 적는다.

## 문서 목록

번호는 Phase별 대역으로 나눈다(계획서 부록 G).

| 대역 | 대상 | 지금 쓰는 번호 |
|---|---|---|
| DS-01~09 | Phase 0 | DS-01~06. DS-07~09는 예비 번호 |
| DS-10~29 | Phase 1 | DS-10~22. DS-23~29는 예비 번호 |
| DS-30~ | Phase 2 이후 | Phase 1 게이트 뒤에 정한다 |

번호는 다시 쓰지 않는다. 문서를 폐기하면 상태를 "폐기"로 두고 번호를 남긴다. 현재 문서는 19개다.

| ID | 문서 | 상태 | 선행 |
|---|---|---|---|
| DS-01 | [실행 격리](DS-01-execution-isolation.md) | 초안 | - |
| DS-02 | [구축 하네스 `fwb`](DS-02-build-harness-fwb.md) | 초안 | DS-01 |
| DS-03 | [Hook 진입점과 정책 엔진](DS-03-hook-entry-and-policy.md) | 초안 | DS-01 |
| DS-04 | [승인 시제품(WebAuthn)](DS-04-approval-prototype.md) | 초안 | - |
| DS-05 | [검사 도구와 스키마](DS-05-check-tools-and-schemas.md) | 초안 | - |
| DS-06 | [GitHub 저장소 준비](DS-06-github-repository-setup.md) | 초안 | DS-01 |
| DS-10 | [제어 평면](DS-10-control-plane.md) | 초안 | DS-05 |
| DS-11 | [Orchestrator, Workflow 실행, 계획 실행기](DS-11-orchestrator-and-plan-runner.md) | 초안 | DS-10 |
| DS-12 | [하네스 어댑터와 검증 격리](DS-12-harness-adapter-and-verification.md) | 초안 | DS-01, DS-10 |
| DS-13 | [교차 리뷰](DS-13-cross-review.md) | 초안 | DS-12 |
| DS-14 | [Executor, 병합 게이트, 원장](DS-14-executor-merge-gate-ledger.md) | 초안 | DS-04, DS-10 |
| DS-15 | [Memory](DS-15-memory.md) | 초안 | DS-10 |
| DS-16 | [예산 라우터와 토큰 측정](DS-16-budget-router-and-token-metrics.md) | 초안 | DS-10 |
| DS-17 | [Module Registry, 설정 감사, eval 관리자](DS-17-registry-config-audit-eval.md) | 초안 | DS-05, DS-10 |
| DS-18 | [Console](DS-18-console.md) | 초안 | DS-10 |
| DS-19 | [백업, 복원, `freeze`, 업그레이드](DS-19-backup-restore-freeze-upgrade.md) | 초안 | DS-10 |
| DS-20 | [코드 가이드 맵 1단계](DS-20-code-guide-map.md) | 초안 | - |
| DS-21 | [Phase 1 모듈 8개](DS-21-phase1-modules.md) | 초안 | DS-11 |
| DS-22 | [피드백 대장](DS-22-feedback-ledger.md) | 초안 | DS-10 |

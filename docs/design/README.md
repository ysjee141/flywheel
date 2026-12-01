# 상세 설계 문서

이 폴더는 Flywheel 상세 설계 문서(DS)를 둔다. 문서 목록, 순서, 착수 조건은 계획서 부록 G를 따른다([plan-draft.md](../../plan-draft.md)).

## 작성 규칙

1. 문서는 STE-KO로 쓴다(계획서 §19).
2. 문서는 계획서 §19.2의 Technical Spec 양식(jayolin)을 설계 문서용으로 줄인 형식을 쓴다. 필수 항목: 결론, 맥락, 범위, 구조 다이어그램, 결정과 대안, 인터페이스 시그니처, 데이터 모델, 오류 처리, 보안 고려, 시험 사례, 변경 범위, 단계별 검증, 하지 말 것, 열린 질문. 바탕 양식과의 대응은 아래 "양식 대응" 표다.
3. 계획서와 다른 결정을 하면 문서에 이유를 쓰고, 계획서 §23 결정 기록에 새 행을 더한다.
4. Phase 0~1의 문서는 구축 하네스의 설계 단계(계획서 §11.6)로 확정한다. 확정 전 상태는 "초안"이다.
5. 실측이 필요한 사실은 "확인 필요"로 표시하고, 확인할 작업 ID를 적는다.
6. 설계 문서도 사람이 읽는 산출물이다. 고칠 때 차용 Skill humanizer의 패턴 목록으로 AI 글투를 점검한다(계획서 §11.5.1). STE-KO와 다르면 STE-KO를 따른다.
7. 자기 수정 경로를 바꾸는 문서는 "변경 범위" 절에 자기 수정 변경 목록(`self_mod_paths`)을 적는다(계획서 §8.10 규칙 11).

## 문서 목록

번호는 Phase별 대역으로 나눈다(계획서 부록 G).

| 대역 | 대상 | 지금 쓰는 번호 |
|---|---|---|
| DS-01~09 | Phase 0 | DS-01~06. DS-07~09는 예비 번호 |
| DS-10~29 | Phase 1 | DS-10~25. DS-26~29는 예비 번호 |
| DS-30~ | Phase 2 이후 | Phase 1 게이트 뒤에 정한다 |

번호는 다시 쓰지 않는다. 문서를 폐기하면 상태를 "폐기"로 두고 번호를 남긴다. 현재 문서는 22개다.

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
| DS-23 | [설치와 서비스 구성](DS-23-install-and-services.md) | 초안 | DS-01, DS-10, DS-14 |
| DS-24 | [알림과 지표](DS-24-alerts-and-metrics.md) | 초안 | DS-10, DS-16 |
| DS-25 | [Phase 1 통합 시나리오](DS-25-phase1-integration-scenario.md) | 초안 | DS-10~24 |

## Phase 0 확정과 양식 파일

- Phase 0 문서(DS-01~06)는 [확인 목록](phase0-review-checklist.md)으로 리더가 확정한다(계획서 부록 B).
- PRD, ADR, Spec, 결정 기록의 양식 초안은 [`templates/docs/`](../../templates/docs/)에 있다(계획서 §19.2).

## 양식 대응

설계 문서의 절은 Technical Spec 양식(계획서 §19.2, 부록 C)의 절에 다음과 같이 대응한다.

| Technical Spec 양식의 절 | 설계 문서의 절 |
|---|---|
| 소개(문제, 목표, 가정) | 1 결론, 2 맥락 |
| 기존 방식·제안 방식(장단점) | 5 결정과 대안(대안 표) |
| 외부 구성 요소 | 3 범위(범위 밖과 담당 문서) |
| 구조 | 4 구조, 6 데이터 모델, 7 인터페이스 시그니처 |
| 성능 | 5 결정과 대안 안의 상한과 시간 값. 해당하지 않으면 쓰지 않는다 |
| 시험 계획 | 10 시험 사례, 12 단계별 검증 |
| 관측·경보 | 8 오류 처리. 지표와 알림은 DS-24 |
| 비용 | 머리 표의 작업 ID(계획서 부록 F의 시간) |
| 보안·개인정보 | 9 보안 고려 |
| 작업(일정, 마일스톤, 이후 작업) | 11 변경 범위, 12 단계별 검증, 15 열린 질문 |
| 관련 작업, 참고 | 머리 표의 입력과 관련 결정, 계획서 부록 C |
| (Flywheel 추가) | 13 하지 말 것, 14 결과(ADR의 결과 절) |

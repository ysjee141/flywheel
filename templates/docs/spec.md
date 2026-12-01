---
schema: 1
change_scope:
  modify: []          # 고칠 파일 경로
  create: []          # { path, role, interface }
  allowed_dirs: []    # 목록에 없는 보조 파일을 만들 수 있는 위치
self_mod_paths: []    # 자기 수정 경로를 바꿀 때만. 파일 경로 또는 한 단계 패턴(§8.10 규칙 11)
---

# Spec: <!-- 안내: 기능 이름 -->

<!-- 안내: jayolin 기술 명세 양식을 바탕으로 한다(계획서 §19.2, D-25). 굵게 표시한 항목은 Flywheel 필수 항목이다. 구현 모델이 이 문서만으로 한 번에 구현할 수 있어야 한다(§8.11.1). 해당하지 않는 절은 "해당 없음 — 이유"로 쓴다. 안내 주석이 남으면 양식 검사가 실패한다. -->

| 항목 | 값 |
|---|---|
| PRD | <!-- 안내: 링크 --> |
| ADR | <!-- 안내: 링크 --> |
| 위험 등급 | <!-- 안내: R0~R3 --> |

## 1. 소개 (Introduction)

### 1.1 문제 (Problem Description)
### 1.2 목표 (Goals)
### 1.3 가정 (Assumptions)

## 2. 기존 방식 (Existing Solution)

- 장점 (Pros):
- 단점 (Cons):

## 3. 제안 방식 (Proposed Solution)

- 장점 (Pros):
- 단점 (Cons):

### 3.1 외부 구성 요소 (External Components)

## 4. 구조 (Architecture)

<!-- 안내: Mermaid 다이어그램 1개 이상(§19.1 규칙 8). -->

### 4.1 데이터 모델
### 4.2 **인터페이스 시그니처**
### 4.3 오류 처리

## 5. 성능 (Performance)

## 6. 시험 계획 (Test Plan)

### 6.1 **시험 사례**

| ID | 입력 | 기대 결과 |
|---|---|---|

### 6.2 **단계별 검증**

| 단계 | 검증 |
|---|---|
| 1. | → 검증: |

## 7. 관측과 경보 (Monitoring and Alerting)

## 8. 비용 (Cost)

<!-- 안내: 예상 구독 사용량(5시간 창 비율)과 작업 시간. -->

## 9. 보안과 개인정보 (Security and Privacy)

### 9.1 위협 (Potential Threats)
### 9.2 대응 (Mitigation Strategies)

## 10. 작업 (Work)

### 10.1 **변경 범위**

<!-- 안내: 앞머리 YAML의 change_scope와 같은 내용을 표로 쓴다. -->

| 경로 | 역할 | 공개 인터페이스 |
|---|---|---|

**허용 디렉터리:**

### 10.2 자기 수정 변경 목록

<!-- 안내: 앞머리 YAML의 self_mod_paths와 같다. 없으면 "없음". -->

### 10.3 우선순위와 마일스톤 (Prioritization, Milestones)
### 10.4 이후 작업 (Future Work)

## 11. 관련 작업 (Related Works)

## 12. 참고 (Acknowledgements)

## 13. **하지 말 것**

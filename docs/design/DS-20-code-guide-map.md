# DS-20 코드 가이드 맵 1단계

| 항목 | 값 |
|---|---|
| 상태 | 초안 |
| 입력 | 계획서 §8.11.3, §10.8 |
| 관련 결정 | Q-13(코드 그래프는 Phase 2 시범) |
| 작업 | W1-15, PR 26 |
| 시험 | PL-06 |
| 선행 문서 | 없음 |
| 후속 문서 | DS-11(컨텍스트 팩), DS-18(코드 지도 보기, Phase 2) |

`§`는 계획서([plan-draft.md](../../plan-draft.md))의 절이다. 이 문서 안의 절은 "본문 N절"로 쓴다.

## 1. 결론

코드 가이드 맵 1단계는 코드에서만 만드는 **구조 지도**와, 그 요약인 **맨 위 지도**다. 모델을 쓰지 않으므로 토큰 비용이 0이다(§10.8.1). 설계 역할은 맨 위 지도로 변경 범위를 정하고, Orchestrator는 구조 지도로 작업별 컨텍스트 팩의 파일을 고른다. CI가 지도를 다시 만들어 커밋된 지도와 다르면 실패한다(PL-06).

## 2. 맥락

- 분석 작업의 가장 큰 토큰 소비는 "어디를 볼지 찾기"다(§10.8).
- 오래된 지도는 지도가 없는 것보다 나쁘다. 틀린 파일을 고치게 만든다(§10.8.1 규칙 4).
- 작은 저장소에서는 효과가 적지만 1단계는 비용이 없으므로 항상 쓴다(§10.8.1 규칙 6). 2·3단계(모듈 요약, 질의 도구)는 Phase 2 시범이다.

## 3. 범위

| 범위 안 | 범위 밖 |
|---|---|
| 구조 지도 생성기(TypeScript, Python) | 모듈 요약(Haiku, 2단계), 코드 그래프와 MCP 질의(3단계) — Phase 2 |
| 맨 위 지도 생성 | 지도 화면(Console) — Phase 2 |
| CI 신선도 검사 | 다른 언어(Kotlin, Swift, Go) — 스택 팩을 켤 때 |
| 컨텍스트 팩용 조회 함수 | 효과 측정 실행(DS-16의 주간 지표가 받는다) |

## 4. 구조

```mermaid
flowchart LR
  CODE[저장소 코드] --> GEN[fw map build<br/>AST 분석]
  GEN --> SM[(.fw/map/structure.json)]
  GEN --> TM[.fw/map/TOP.md<br/>100줄 이하]
  SM --> CP[컨텍스트 팩<br/>DS-11]
  TM --> DS[설계 역할<br/>안정 접두부]
  CI[CI] -->|다시 생성 후 비교| SM
```

## 5. 결정과 대안

### 5.1 단위와 내용

- **모듈**은 패키지 경계다. TypeScript는 `package.json`이 있는 폴더(`packages/*`, `apps/*`, `tools/*`), Python은 `pyproject.toml` 또는 최상위 패키지 폴더다.
- 구조 지도에 담는 것:

| 항목 | 내용 |
|---|---|
| `modules[]` | `id`(경로), `name`, `entry`(진입 파일), `tests`(시험 폴더), `files`(파일 수, 줄 수) |
| `exports[]` | 공개 심볼: 이름, 종류(함수·클래스·형식·상수), 시그니처 한 줄, 파일과 줄 |
| `imports[]` | 모듈 간 의존(모듈 A → 모듈 B, 사용 심볼 목록) |
| `files[]` | 파일 경로, 줄 수, 그 파일이 내보내는 심볼 ID |
| `generated_from` | 커밋 SHA, 생성기 버전 |

- 공개 심볼은 모듈 진입 파일이 내보내는 것만이다. 내부 심볼은 파일 목록에만 남는다. 지도가 원본보다 커지지 않게 하기 위해서다(§10.8.1 규칙 5).

### 5.2 맨 위 지도 `TOP.md`

```markdown
# 코드 지도 (자동 생성, 커밋 <sha 12자>)
| 모듈 | 한 줄 설명 | 의존 |
|---|---|---|
| packages/core | <package.json description> | db, policy, memory |
...
```

- 한 줄 설명은 `package.json`의 `description` 또는 `pyproject.toml`의 `description`에서 가져온다. 없으면 빈칸이다. 모델이 쓰지 않는다.
- 100줄을 넘으면 생성기가 실패한다. 모듈이 너무 많다는 신호다. 이때는 상위 폴더 단위로 묶는다.
- `TOP.md`는 작업 세션의 안정 접두부(§8.11.3 규칙 2)에 `AGENTS.md` 다음으로 넣는다. 순서와 내용이 커밋마다만 바뀌므로 캐시를 해치지 않는다.

### 5.3 생성 방법

| 언어 | 도구 |
|---|---|
| TypeScript | TypeScript 컴파일러 API(`ts.createProgram`)로 내보내기와 시그니처를 얻는다. 형식 검사 결과는 쓰지 않고 구문 정보만 쓴다 |
| Python | 표준 `ast`. `__all__`이 있으면 그것을, 없으면 밑줄로 시작하지 않는 최상위 이름 |

- 출력 JSON은 키와 배열을 정렬한다. 같은 커밋이면 같은 바이트가 나와야 한다. 그래야 CI 비교가 의미가 있다.
- 생성은 커밋 때 Git Hook이 아니라 CI와 `fw map build` 명령으로만 한다. 에이전트 작업 clone에서 Git Hook을 쓰지 않기 때문이다(D-13).

### 5.4 신선도

- CI는 `fw map build --check`를 실행한다. 다시 만든 지도와 커밋된 지도가 다르면 실패한다(PL-06). 메시지는 `fw map build`를 실행해 커밋하라고 안내한다.
- 지도는 `generated_from`에 커밋 SHA를 적는다. 단, 지도 파일 자신이 그 커밋에 포함되므로 비교 때 `generated_from`은 뺀다.
- 지도가 커밋보다 오래됐는지 작업 시작 때 Orchestrator가 확인한다. 오래됐으면 컨텍스트 팩에 지도를 쓰지 않고 경고를 남긴다.

### 5.5 컨텍스트 팩용 조회

```ts
// tools/codemap/src/query.ts
export function loadMap(repoRoot: string): Result<StructureMap>;
export function filesForScope(map: StructureMap, scope: ChangeScope): string[];       // 변경 범위의 파일 + 같은 모듈 진입 파일
export function dependentsOf(map: StructureMap, moduleId: string): string[];           // 영향 범위(1단계는 직접 의존만)
export function signaturesOf(map: StructureMap, moduleIds: string[]): ExportSig[];     // 관련 인터페이스
```

- DS-11은 `change_scope`(부록 D.1)를 받아 `filesForScope`와 `signaturesOf`로 팩을 만든다. 저장소 전체 탐색을 하지 않는다(§8.11.3 규칙 1).

| 대안 | 채택하지 않은 이유 |
|---|---|
| graphify를 1단계부터 도입 | 2·3단계 시범 대상이다(Q-13). 1단계는 의존성 없이 충분하다 |
| `ctags` | 시그니처와 모듈 의존을 정확히 주지 않는다 |
| 사람이 쓰는 지도 | 바로 낡는다(§10.8 결론) |

## 6. 데이터 모델

| 파일 | 내용 |
|---|---|
| `.fw/map/structure.json` | 본문 5.1절. `schema: 1` |
| `.fw/map/TOP.md` | 본문 5.2절 |

두 파일은 저장소에 커밋한다. 크기 목표: `structure.json`은 원본 코드 크기의 10% 이하. 넘으면 내보내기 목록을 점검한다.

## 7. 인터페이스 시그니처

```ts
// tools/codemap/src/build.ts
export function buildMap(repoRoot: string, commit: string): Promise<Result<StructureMap>>;
export function renderTop(map: StructureMap): Result<string>;      // 100줄 초과 시 실패
export function writeMap(repoRoot: string, map: StructureMap, top: string): Result<void>;
export function checkMap(repoRoot: string): Promise<Result<{ fresh: boolean; diff: string[] }>>;
```

CLI: `fw map build [--check]`. 종료 코드 0, 1(차이 있음), 2(입력 오류), 70.

## 8. 오류 처리

| 상황 | 동작 |
|---|---|
| 해석 실패 파일 | 파일 목록에만 남기고 `parse_errors[]`에 기록. 지도는 만든다 |
| `TOP.md` 100줄 초과 | 실패. 묶음 단위 조정 안내 |
| 지원하지 않는 언어 | 파일 목록과 줄 수만 넣는다 |

## 9. 보안 고려

- 생성기는 코드를 실행하지 않는다. 구문 분석만 한다. `import`를 따라가 모듈을 불러오지 않는다.
- 지도는 공개 저장소에 커밋된다. 비밀값이 아닌 구조 정보만 담는다. 문자열 상수 값은 넣지 않는다.

## 10. 시험 사례

| ID | 입력 | 기대 결과 |
|---|---|---|
| PL-06 | 공개 함수 시그니처를 바꾸고 지도를 고치지 않은 PR | CI 실패 |
| 추가-1 | 같은 커밋에서 두 번 생성 | 바이트 단위로 같다 |
| 추가-2 | 모듈 120개 저장소 | `renderTop` 실패 |
| 추가-3 | 변경 범위 2개 파일 | 컨텍스트 팩 파일이 그 파일 + 모듈 진입 파일 + 직접 의존 모듈의 시그니처뿐 |
| 추가-4 | 문법 오류 파일 1개 | 지도 생성, `parse_errors`에 기록 |

## 11. 변경 범위

| 경로 | 역할 |
|---|---|
| `tools/codemap/src/{build,ts,python,render,query,check,cli}.ts` | 생성기, 조회, CLI |
| `tools/codemap/test/**` | 본문 10절 |
| `.fw/map/structure.json`, `.fw/map/TOP.md` | 생성 결과 |
| `.github/workflows/checks.yml` | `fw map build --check` 단계 추가(R2) |

**허용 디렉터리:** `tools/codemap/`, `.fw/map/`, `.github/workflows/`.

## 12. 단계별 검증

| 단계 | 검증 |
|---|---|
| 1. TypeScript 생성기 | → 검증: Flywheel 저장소에서 지도 생성, 추가-1 |
| 2. `TOP.md` | → 검증: 100줄 이하, 추가-2 |
| 3. CI 신선도 | → 검증: PL-06 |
| 4. 조회 함수 | → 검증: 추가-3 |
| 5. Python 생성기 | → 검증: 기준 Python 예제에서 지도 생성 |

## 13. 하지 말 것

1. 지도 생성에 모델을 쓰지 않는다(1단계).
2. 지도를 손으로 고치지 않는다.
3. 지도가 오래됐을 때 컨텍스트 팩에 쓰지 않는다.

## 14. 결과

- **얻는 것:** 설계와 구현이 저장소 전체를 탐색하지 않는다. 비용 없이 항상 최신이다.
- **대가:** 공개 인터페이스를 바꿀 때마다 지도 커밋이 하나 더 생긴다.
- **다시 검토할 조건:** 탐색 토큰 지표(지도 사용 전·후, §8.11.6 규칙 3)에서 효과가 없을 때. 저장소가 파일 50개 또는 1만 줄을 넘어 2·3단계를 켤 때(§10.8.1 규칙 6).

## 15. 열린 질문

| ID | 질문 | 확인 방법 | 작업 |
|---|---|---|---|
| OQ-01 | 지도 커밋을 개발자가 잊는 일이 잦은가? 잦으면 `fwb`·Executor가 병합 전에 자동 생성 커밋을 더할지 | Phase 1 4주 기록 | W1-15 |

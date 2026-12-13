# 분석: W0-12

## 소개

- 계획서 W0-12: "LOC 검사기(언어별 도구 연결, `fw lint loc`, CI 차단)", 4시간, 통과 조건 "위반 PR이 CI에서 실패".
- 요구: FR-11, §13.3(25 이하 허용, 26~50은 `LOC-EXCEPTION:` 이유 주석, 51 이상 금지), Q-08(시그니처부터 닫는 줄까지, 빈 줄·주석만 있는 줄 제외), KPI-06(위반 병합 0건).
- 설계: DS-05(확정). 12절 1~3단계(공통 실행기·기준선·면제, LOC 계산기와 TS·Python 범위, CI 연결)가 이 작업이다.
- 목표: 새 위반이 있는 PR이 CI에서 실패한다. 지금 코드의 위반은 기준선에 둔다.

## 기존 방식

- 검사기가 없다. 25 LOC 규칙은 리뷰와 AGENTS 지시로만 지켜졌다. 이미 긴 함수가 많다(예: `bwrap.ts`의 `run`, 시험 콜백).
- 저장소 코드: TypeScript(`.ts`, Node 24 타입 제거로 실행), JavaScript(`.mjs`), Python 소수, 셸. Kotlin·Swift·Go는 없다.
- 패키지 방식: `tools/fwb`처럼 도구 폴더마다 `package.json`과 `pnpm-lock.yaml`. CI는 `pnpm install --frozen-lockfile --ignore-scripts --dir tools/fwb`.
- CI(`checks.yml`): PR과 main push에서 `node --test` 묶음. `actions/checkout` 기본 깊이 1.
- `fw` CLI는 아직 없다(Phase 1). DS-05의 `fw lint loc`는 `node tools/checks/src/cli.ts loc`로 부른다.

## 모르는 것

1. TypeScript 버전. npm 최신 7.0.2는 네이티브 판이고 JS API가 `unstable/*`뿐이다. 6.0.3은 기존 컴파일러 API(`createSourceFile`, `createScanner`)를 준다. 6.0.3을 고정한다.
2. "주석만 있는 줄"을 언어와 관계없이 어떻게 같게 셀까. 공통 규칙: 범위 안 줄 중 "코드 토큰이 하나라도 걸친 줄" 수. 토큰 줄 집합은 언어별 토크나이저(TS 스캐너, Python `tokenize`)가 주고, 세는 일은 `count.ts` 하나가 한다. 여러 줄 문자열은 걸친 모든 줄이 코드다.
3. 익명 함수의 심볼 이름. 지문이 줄 번호와 무관해야 하므로 `바깥이름>arrow#순번` 꼴로 짓는다. 같은 바깥 안에서 앞에 함수를 끼우면 순번이 바뀌어 새 위반으로 보일 수 있다(받아들임).
4. CI에서 "main의 검사기"를 쓰려면 기준 커밋이 필요하다. checkout을 `fetch-depth: 0`으로 바꾸고, 기준 커밋에 `tools/checks`가 있으면 그 트리를 따로 꺼내 의존성을 깔아 돌린다.
5. fwb verify의 깨끗한 복제본에는 `node_modules`가 없다(FB-0008). TypeScript가 필요한 시험은 거기서 건너뛰고, 호스트와 CI에서 돈다.

## 참고

- 계획서 §13.3, §12.6, 부록 F, Q-08, KPI-06
- DS-05 전체(특히 5.1·5.2·6·7·8·10·12·13절)

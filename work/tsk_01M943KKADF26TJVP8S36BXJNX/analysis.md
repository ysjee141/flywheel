# 분석: W0-7

## 소개

- 계획서 W0-7: "구축 하네스 보완: 리뷰 입력, Codex 연결, 안전 검사, 작업 관리", 통과 조건 BH-13~17, 4시간.
- DS-02 12절의 6·7단계(리뷰 입력과 Claude 리뷰, Codex 래퍼와 인증 값 검사)와 8단계 중 BH-16·17이 남아 있다.
- 목표: 에이전트가 손으로 만든 리뷰 스크립트 대신 `fwb review`가 같은 일을 정해진 규칙으로 한다. 리더는 리뷰 입력이 규칙대로인지 코드로 확인할 수 있다.
- 위험 등급 R2: `tools/fwb/**`는 하네스 파일이다(BH-04).

## 기존 방식

- **리뷰:** W0-2b부터 에이전트가 scratchpad의 `review-w0X.sh`로 돌렸다. 입력 폴더(patch, acceptance, design, verify.json, files/, prev/, fix.diff), Claude 2.1.332 sonnet(Read/Grep/Glob, dontAsk), bwrap 안 Codex(`--sandbox read-only --ephemeral --output-schema`, 엄격 스키마). 결과를 jq로 옮기고 criterion을 `AC-n`으로 맞췄다(W0-2b에서 FWB-REVIEW 실패 뒤).
  - 이 스크립트는 저장소에 없고, 작업마다 손으로 고친다. 인증 값 검사가 없다. 사용률 확인은 별도 `usage.mjs`(가끔 시간 초과).
  - prev/에 두 공급자의 판정을 모두 넣었다. DS-13 5.1은 "다른 리뷰어의 판정"을 넣지 않는다고 한다.
- **이미 있는 것(W0-6):** BH-15(`work/`를 읽는 검증 명령 거부, `task.ts`·`verify.ts`), BH-17(설계 확인이 `task.yaml` 해시에 묶임, 취소된 작업 advance 거부)과 그 시험. 판정 검사(BH-05·06)는 `stages.ts`에 있다.
- **없는 것:**
  - BH-16·09: 아키텍처 경계 변경과 ADR 경로 검사가 없다.
  - DS-02 OQ-02: 리더 쪽 git의 필터·diff 드라이버 차단. 지금은 hooksPath와 fsmonitor만 끈다. `verify.ts`는 clone 뒤 `status --porcelain --ignored`로 추가 파일만 본다.
  - `back`은 verify·review에서만 된다. W0-4에서 build 중 범위를 고치려고 임시 되돌림 커밋을 만들어야 했다.
- **fwb 시험:** `tools/fwb/test/fwb.test.ts`(e2e는 node_modules가 없으면 건너뜀), `helpers.ts`의 `Sandbox`(임시 저장소, 가짜 gh).
- **Codex 인증 파일 모양:** `~/.config/fw/codex/auth.json`. 비밀 값은 `tokens.id_token`, `tokens.access_token`(JWT), `tokens.refresh_token`, 계정 ID들이다. `issuer`, `client_id`, `last_refresh`는 공개 값이거나 시각이다.

## 모르는 것

1. 필터·diff 드라이버를 끄는 옵션 조합(OQ-02). 가설: 필터와 드라이버는 `.gitattributes`가 이름만 걸고 실제 명령은 git 설정에 있다. 새 clone의 `.git/config`에는 없으므로 전역·시스템 설정만 끊으면 된다(`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`). 커밋 사이 diff는 smudge·clean을 쓰지 않고 textconv·외부 diff만 쓴다(`--no-textconv --no-ext-diff`). 바뀐 파일 내용은 `git cat-file blob`으로 읽는다. 시험으로 확인한다.
2. 12자 조각 검사의 오탐. JWT 머리(`eyJhbGciOi…`)는 모든 JWT에 같다. 리뷰 출력에 JWT가 나올 일은 드물다. 오탐이면 판정을 버리고 다시 돌리면 된다(DS-13 8절).
3. 이 작업 자신의 리뷰를 이 브랜치의 `fwb review`로 해도 되는가. 리뷰 도구는 입력을 만들 뿐 판정을 하지 않는다. 병합 확인은 main의 fwb가 한다(BH-06). 입력이 틀리면 리뷰어가 볼 것이 빠질 수 있으므로, 첫 실행의 입력 목록을 예전 스크립트와 비교한다.

## 참고

- 계획서 §9.6.2(교차 리뷰 규칙), §11.6, 부록 D.4(판정 스키마), E.5(BH)
- DS-02 5.4·5.7·9·10·12·15절, DS-13 5.1~5.5·7·8절
- W0-2b·W0-4·W0-5의 리뷰 스크립트(scratchpad `review-w0X.sh`)

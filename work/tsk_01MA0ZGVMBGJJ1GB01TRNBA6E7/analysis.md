# 분석: W1-1

## 소개

- **문제:** 패키지마다 따로 설치하고, 타입 검사가 없다. Phase 1은 `packages/db`, `packages/core`, `apps/cli`를 더하므로 공통 바탕이 먼저 필요하다.
- **목표:** 새 clone에서 명령 하나로 설치하고, 시험과 타입 검사가 통과한다(부록 F.3의 "새 clone 통과").
- **계획:** 6시간이다. PR 01(workspace, 린트, 타입, CI) 4시간과 PR 02(스키마 생성 타입, 검사) 2시간이다.
- **리더 결정(2026-12-17, 분석 뒤):** 아래 "결정이 필요한 것"의 제안 1~5를 모두 승인했다.
- **함께 할 일:** 리더가 이미 정한 두 가지다. Q-19 결정을 계획서에 적고, W0-16 회고의 면제를 기준선으로 옮긴다.

## 기존 방식

| 항목 | 지금 |
|---|---|
| 설치 | 의존성이 있는 패키지 3개(`tools/fwb`, `tools/checks`, `packages/schemas`)를 각자의 잠금 파일로 따로 설치한다 |
| 시험 | CI가 시험 폴더 9개를 한 줄에 적어 실행한다 |
| 타입 검사 | 없다. Node가 타입을 지우고 실행하므로 타입 오류는 드러나지 않는다 |
| 린트 | `tools/checks`의 함수 길이, Mermaid, 문서 검사. ESLint는 없다 |
| 빌드 | 없다. TypeScript 파일을 그대로 실행한다 |
| 스키마 | `packages/schemas`에 module과 workflow가 있다(W0-14). 타입은 손으로 썼다. 다른 스키마 6개는 `draft/schemas/`에 있다 |

## 알아낸 것

1~5번은 `main`(ddaa523)의 임시 복제본에서 실행한 결과다. 저장소의 코드는 바꾸지 않았다.

1. **작업 공간으로 바꾸는 일은 작다.** 루트에 `pnpm-workspace.yaml`, `package.json`, 잠금 파일 하나를 두고 옛 잠금 파일 3개를 지웠다. `tools/fwb/test/helpers.ts`가 옛 잠금 파일을 복사하므로 그 경로만 뺐다. 그 뒤 시험 210개가 모두 통과했다.
2. **CI의 Lint 단계는 전환 뒤에도 동작할 것으로 본다.** 이 단계는 기준 커밋의 `tools/checks`만 `--dir`로 설치한다. 작업 공간의 새 clone에서 같은 명령이 성공했다. GitHub에서는 확인하지 않았다.
3. **타입 오류는 14개다.** 엄격 설정, TypeScript 6.0.3, `@types/node` 26으로 쟀다. 24로 재도 같다.

   | 위치 | 수 | 내용 |
   |---|---|---|
   | `packages/sandbox/test/contract.test.ts` | 7 | 시험 도우미의 인자 타입이 너무 좁다 |
   | `packages/schemas/src/yaml.ts`, `tools/checks/src/baseline.ts` | 2 | `maxAliasCount`는 `parseDocument`의 옵션이 아니다. 별칭은 바로 뒤의 검사가 거부하므로 구멍은 아니다 |
   | `tools/fwb/src/review/review.ts` | 2 | `secrets` 배열에 타입이 없다 |
   | `tools/checks/loc/ts.ts` | 1 | 공개되지 않은 `ts.skipTrivia`를 쓴다 |
   | `tools/checks/mermaid/check.ts` | 1 | `jsdom`의 타입 선언이 없다 |
   | `tools/launch/fw-agent-launch.ts` | 1 | `child.stderr`가 null일 수 있다 |

4. **`fwb verify`는 시험의 절반만 실행한다(FB-0008).** 검증 상자를 흉내 내 같은 시험 210개를 돌렸다.

   | 조건 | 통과 | 건너뜀 | 실패 |
   |---|---|---|---|
   | 의존성 없음(지금) | 109 | 101 | 0 |
   | 상자 안에서 오프라인 설치 | 184 | 14 | 12 |

   - 실패 12개 중 9개는 상자에 `/etc/resolv.conf`의 대상이 없어서, 2개는 `.git`이 없어서 생긴다. 나머지 1개(BH-12)의 원인은 찾지 않았다.
   - 남는 건너뜀 14개는 systemd가 필요한 샌드박스 시험이다.
5. **DS-02 OQ-03의 답은 "된다"이다.** 미리 `pnpm fetch`로 저장소를 채우면 네트워크 없는 상자에서 설치된다. 새 홈에서는 패키지 정보 캐시가 없어 실패했고, `minimum-release-age=0`을 주자 성공했다. 이 값은 상자 안의 설치에만 쓰고, 내려받는 쪽의 기본값은 그대로 둔다.
6. **설계 문서끼리 맞지 않는다.** DS-06 5.3절은 `fw lint`와 `fw map`을 W1-1에 넣는다고 적었다. 하지만 `fw map`은 W1-15(DS-20)의 일이고, `fw` CLI(`apps/cli`)는 아직 없다.
7. **`draft/schemas/task.schema.json`은 낡았다.** 부록 D.1의 `kind`, `workflow`, `change_scope`, `plan_id`, `token_budget`, `model_tier`가 없다. 그대로 옮기거나 타입을 만들 수 없다.
8. **"스키마 검사"의 뜻이 하나로 정해지지 않는다.** module과 workflow의 검사는 W0-14가 이미 했다. PR 02의 "예제 8개"가 무엇인지 적은 곳은 찾지 못했다. `fw lint schema`는 DS-21의 일이다.
9. **면제를 기준선으로 옮기는 방법을 확인했다.** `--write-baseline`은 면제 한 건과 함께 기존 문서 경고 28건도 기준선에 넣는다. 경고 중 27건은 완료된 작업 기록에 있어 고칠 수 없다. 옮긴 뒤 문서 검사의 새 위반은 0건이다.

## 제안

W1-1은 바탕만 만든다.

- 루트에 `pnpm-workspace.yaml`(`apps/*`, `packages/*`, `tools/*`), `package.json`, `pnpm-lock.yaml`, 타입 설정을 둔다. 옛 잠금 파일 3개는 지운다.
- 타입 오류 14개를 고치고 CI에 타입 검사를 넣는다. 기준선은 두지 않는다.
- "빌드"는 타입 검사로 본다. 산출물을 만드는 빌드는 넣지 않는다.
- CI의 설치 세 줄을 한 줄로 줄인다. 시험 목록은 그대로 둔다. `evals`와 `tools/verify`의 시험은 작업 공간의 패키지가 아니어서 `pnpm -r test`로는 빠진다.
- DS-06, DS-10, DS-02, `AGENTS.md`의 설치 안내를 고친다. DS 문서는 영어판도 고친다.
- 계획서 Q-19 행과 면제를 처리한다.

새 개발 의존성은 `@types/node`와 `@types/jsdom`이다. `typescript`는 지금 쓰는 6.0.3을 루트에서도 쓴다.

위험 등급은 R2다. `.github/**`, `AGENTS.md`, `tools/fwb/**`를 바꾸기 때문이다.

## 결정이 필요한 것

1. **검증 상자의 의존성(FB-0008, OQ-03)을 어디서 할지.** 제안: 바로 다음 작업 W1-1b로 나눈다. 검증 격리를 바꾸는 일이라 리뷰할 내용이 다르다. 대안은 W1-1에 넣는 것이다. 그때까지 "새 clone 통과"의 증거는 CI다.
2. **스키마 생성 타입(PR 02)을 언제 할지.** 제안: W1-2로 옮긴다. 새 타입을 쓸 첫 코드가 W1-2의 `task`이고, 그 전에 `task.schema.json`을 부록 D.1에 맞춰야 한다. 대안은 W1-1에서 module과 workflow의 타입만 생성하는 것이다. 이때는 타입을 만드는 도구가 새 의존성으로 들어온다.
3. **ESLint 같은 일반 린터를 넣을지.** 제안: 넣지 않는다. 기존 검사기와 엄격한 타입 검사를 "린트, 타입"으로 본다. 대안은 지금 도입하고 위반을 정리하는 것이다.
4. **새 개발 의존성 2개를 승인할지.** 제안: `@types/node`와 `@types/jsdom`을 승인한다.
5. **Q-19 행의 문구.** 제안: "**확정:** 허용으로 하고 진행한다(2026-12-17, 리더). 근거는 리더가 Claude CLI를 같은 방식으로 써 온 경험이다. 약관 원문은 확인하지 않았다. R-24의 대비책은 유지한다."

## 모르는 것

- 이미 설치된 작업 폴더(`flywheel`, `flywheel-main`)에서 전환 뒤 첫 설치가 옛 `node_modules`를 문제없이 바꾸는지 확인하지 않았다. 구현 때 확인하고 런북에 적는다.
- macOS에서는 설치도 시험도 하지 않았다.
- `@types/jsdom`을 넣으면 `jsdom` 오류가 사라지는지 확인하지 않았다. 최신판은 30.0.0이고 지금 쓰는 `jsdom`은 31.2.0이다.

## 범위 밖

- `fw` CLI, `fw map`, `fw lint schema`.
- `packages/db`, `packages/core`, `apps/*`의 새 코드(W1-2 이후).
- 상대 경로 import를 패키지 이름으로 바꾸는 일. 지금 방식으로도 동작한다.
- 부록 F.2의 시간 차이. W0 행의 합은 53시간이고 F.1의 Phase 0 값은 50시간이다.

## 참고

- plan-draft.md §20, 부록 D.1, F.1~F.3의 W1-1 행과 PR 01·02
- docs/design/DS-10-control-plane.md 11절, 12절
- docs/design/DS-06-github-repository-setup.md 5.3절
- docs/design/DS-02-build-harness-fwb.md 5.5절, 15절의 OQ-03
- work/feedback.jsonl의 FB-0008

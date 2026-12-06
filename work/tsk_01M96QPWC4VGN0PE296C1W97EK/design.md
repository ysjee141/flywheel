# 설계: W0-9b

## 제안 방식과 대안

- `killed` 표시를 없애고, 중단을 원한 뒤에는 명령(systemd-run)이 끝날 때까지 200ms마다 kill을 반복한다.
- 대안: 이미 중단된 신호면 실행하지 않고 바로 돌려준다. 실행 중 중단의 같은 창(unit 생성 직후)은 남고, RunOutcome의 뜻이 바뀌어 탈락.

## 구조

- `bwrap.ts`의 `kill`·`stop` 두 줄과 주석. kill의 출력은 버린다(`stdio: "ignore"`).

## 시험 계획

### 시험 사례

- 기존 C-05(이미 중단), C-05b(실행 중 중단), 나머지 샌드박스 시험.
- 경쟁 재현(scratchpad `c05-loop.mts`, 이미 중단된 신호로 `sleep 20` 실행, 5초 넘으면 느림): 8개 동시 실행. 고치기 전 15회×8 = 120회 중 1회 느림(재현). 고친 뒤 30회×8 = 240회 중 0회.

### 단계별 검증

1. `node --test packages/sandbox/test/`
2. 위 반복 시험
3. PR checks, 병합 뒤 main checks

## 작업

### 변경 범위

- `packages/sandbox/src/backends/bwrap.ts`
- `work/tsk_01M94BHQ656EKHH3311P0FQESX/`(W0-9 회고), `work/feedback.jsonl`

### 자기 수정 변경 목록

- 없음(fwb·하네스 파일을 바꾸지 않는다).

## 되돌리기

- 커밋 되돌리기. 되돌리면 경쟁 조건이 돌아온다.

## 하지 말 것

- 시험의 시간 기준을 늘려 통과시키지 않는다.
- 시험을 CI에서 빼지 않는다(원인이 코드에 있다).

## 구현 중 바뀐 점

- 1차 리뷰 low: `stop`은 처음 한 번만 즉시 kill하고 그 뒤는 200ms interval에 맡긴다(출력 상한을 넘은 청크마다 동기 `systemctl`이 뜨던 문제). `spawnSync`에 5초 시간 제한. 다른 low(결정적 회귀 시험 없음)는 받아들인다: 창이 systemd 내부 시점이라 시험에서 강제할 수 없고, 부하 반복 결과를 근거로 둔다.

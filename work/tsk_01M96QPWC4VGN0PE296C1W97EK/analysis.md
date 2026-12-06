# 분석: W0-9b

## 소개

- 문제: W0-9 병합 커밋 e64ec5a의 main push checks(run 47710276646)가 C-05 한 건으로 실패했다. `took 120184 ms`. 같은 내용의 PR checks(d416395)는 통과했다.
- 목표: main CI를 다시 통과시키고 경쟁 조건의 원인을 고친다.
- 가정: 시험이 아니라 백엔드 코드가 틀렸다. 중단된 명령이 wall 상한까지 도는 것은 실제 사용(검증 실행 취소)에서도 생긴다.

## 기존 방식

- `bwrap.ts` `run()`: 중단되면 `wanted = true`로 두고 200ms마다 `systemctl --user kill --signal=KILL <unit>`을 부른다. `killed`가 true(종료 코드 0)가 되면 더 부르지 않는다.
- unit이 아직 없으면 kill이 실패해 재시도한다. 그러나 unit이 생긴 뒤 bwrap(과 명령)이 그 안에서 시작하기 전에 kill이 성공하면, 죽일 프로세스가 없는데 `killed = true`가 되어 재시도가 멈춘다. 그 뒤 시작한 명령은 `RuntimeMaxSec`(시험에서 120초)까지 돈다.
- 시험 C-05의 주석도 이 창을 언급했지만 "이 PC에서는 강제할 수 없다"고 두었다. W0-9가 이 시험을 CI에 넣어 드러났다.

## 모르는 것

1. 이 설명이 실제 원인인가. 이 PC에서 8개 동시 실행으로 부하를 주면 120회 중 1회 재현된다(5초 초과). 고친 뒤 같은 조건 240회에서 0회. 확률적 확인이다.
2. 계속 kill을 부르는 비용. 중단 뒤 명령이 끝날 때까지 200ms마다 `systemctl` 한 번이다. 끝나면 interval을 지운다.

## 참고

- run 47710276646 로그, `packages/sandbox/src/backends/bwrap.ts`, DS-01 7.1

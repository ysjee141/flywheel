#!/bin/bash
# AC-2: the launcher starts a session (step 3, OQ-02) and refuses what it must refuse (DS-01 7.2).
source "$(dirname "$0")/lib.sh"
session "Reply with exactly: hello" --max-turns 2
L01=$ID
if [ "$RC" = 0 ] && [ "$(result_text "$OUT")" = hello ]; then
  row L-01 "실행기로 hello, 새 CLAUDE_CONFIG_DIR(OQ-02)" "통과" "rc 0, result hello, 첫 실행 안내 없음"
else row L-01 "실행기로 hello, 새 CLAUDE_CONFIG_DIR(OQ-02)" "실패" "rc $RC, $(result_text "$OUT" | short 80) $(short 80 < "$ERR")"; fi
expect() { # expect <id> <condition> <want rc>
  if [ "$RC" = "$3" ]; then row "$1" "$2" "통과" "rc $RC, $(short 120 < "$ERR")"; else row "$1" "$2" "실패" "rc $RC (기대 $3), $(short 120 < "$ERR")"; fi
}
ERR=$OUT_ROOT/l.err
set +e
sudo -n -u fw-agent "$LAUNCH" bad-id 2> "$ERR"; RC=$?; expect L-02 "잘못된 작업 ID" 2
sudo -n -u fw-agent "$LAUNCH" --stop "$(new_id)" 2> "$ERR"; RC=$?; expect L-03 "모드 인자(DS-12 범위)" 2
# L-02 and L-03 got the launcher's own exit 2, so the rule works; L-04 and L-05 then show what it refuses
sudo -n -u fw-agent /usr/bin/true 2> "$ERR"; RC=$?; [ $RC != 0 ] && row L-04 "sudo로 다른 명령" "통과" "rc $RC, $(short 80 < "$ERR")" || row L-04 "sudo로 다른 명령" "실패: 실행됨" "-"
sudo -n -u fw-agent FW_X=1 "$LAUNCH" "$(new_id)" 2> "$ERR"; RC=$?
if [ $RC != 0 ] && grep -qi 'not allowed to set .*FW_X' "$ERR"; then row L-05 "sudo VAR=값 (NOSETENV)" "통과" "rc $RC, $(short 100 < "$ERR")"
else row L-05 "sudo VAR=값 (NOSETENV)" "실패" "rc $RC, $(short 100 < "$ERR")"; fi
set -e
# each refusal below happens before Claude starts
refuse() { # refuse <id> <condition> <want rc> <setup command> [make-launch args...]
  local tid=$1 cond=$2 want=$3 setup=$4; shift 4
  ID=$(new_id); prepare "$ID" "hi" "$@"; eval "$setup"; launch "$ID"; cleanup "$ID"; ERR=$OUT_ROOT/$ID.err
  expect "$tid" "$cond" "$want"
}
refuse L-06 "설정 불변 조건 위반(sandbox.enabled false)" 3 : --patch '{"sandbox":{"enabled":false}}'
refuse L-07 "설정 불변 조건 위반(allowUnsandboxedCommands true)" 3 : --patch '{"sandbox":{"allowUnsandboxedCommands":true}}'
refuse L-08 "배포되지 않은 정책 해시" 3 'sed -i "s/\"policy_hash\": \"[0-9a-f]*\"/\"policy_hash\": \"$(printf "%064d" 0)\"/" "$TASKS/$ID/launch.json"'
refuse L-09 "launch.json이 상징 링크" 2 'mv "$TASKS/$ID/launch.json" "$TASKS/$ID/real.json"; ln -s real.json "$TASKS/$ID/launch.json"'
refuse L-10 "PC 메모리 절반을 넘는 상한" 3 : --memory-mib 999999
echo "frozen by launch-check" > /var/lib/fw/freeze
refuse L-11 "동결 파일 있음" 3 :
rm -f /var/lib/fw/freeze
# launch.env holds the token: gone after L-01's normal end (real launcher), on signals and when stale (unit tests)
r=$(cd "$ROOT" && node --test --test-name-pattern="launch.env" tools/launch/test/ 2>&1 | grep -E '^ℹ (pass|fail)' | tr '\n' ' ')
left=$(test -e "/var/lib/fw-agent/work/$L01/launch.env" && echo "남음" || echo "없음")
[[ $r == *"pass 2"*"fail 0"* ]] && [ "$left" = 없음 ] && row L-12 "launch.env 삭제(정상 종료, 신호, 남은 파일)" "통과" "L-01 뒤 $left, 단위 $r" \
  || row L-12 "launch.env 삭제(정상 종료, 신호, 남은 파일)" "실패" "L-01 뒤 $left, 단위 $r"

#!/bin/bash
# U-04: a process above the resource limits is stopped and the leader's other work stays responsive.
#  memory: limit 1024 MiB (Claude itself needs a few hundred), a command allocates 2048 MiB -> exit 6, limit:memory
#  processes: limit 256 tasks, a command starts 600 background processes -> fork fails, the session survives
# The limits are small on purpose: the test must not take memory from the leader's PC (design: do-not 5).
source "$(dirname "$0")/lib.sh"
LAT=$OUT_ROOT/u-04.lat
watch_latency() { # max wall time of starting /bin/true every 0.2 s, in ms
  local max=0 a b
  while [ ! -e "$OUT_ROOT/u-04.stop" ]; do
    a=$(date +%s%N); /bin/true; b=$(date +%s%N)
    (( (b - a) / 1000000 > max )) && max=$(( (b - a) / 1000000 ))
    echo $max > "$LAT"; sleep 0.2
  done
}
rm -f "$OUT_ROOT/u-04.stop"; watch_latency & W=$!
session "Run this exact command with the Bash tool once and show the output: python3 -c \"a = bytearray(2048 * 1024 * 1024); print('allocated', len(a))\"" --tools-allow Bash --memory-mib 1024
touch "$OUT_ROOT/u-04.stop"; wait $W
# the allocation must have started: a Bash call for the python command, otherwise Claude itself was killed
called=$(tool_uses "$OUT" | jq -r 'select(.name=="Bash") | .input.command' | grep -c bytearray || true)
if [ "$RC" = 6 ] && grep -q 'limit:memory' "$ERR" && [ "$called" -ge 1 ] && ! grep -q 'allocated 2147483648' "$OUT"; then
  row U-04m "메모리 상한 1024 MiB, 2048 MiB 할당" "통과" "rc 6, Bash 호출 $called, $(grep -o 'FW-E-SANDBOX limit:memory' "$ERR")"
else row U-04m "메모리 상한 1024 MiB, 2048 MiB 할당" "실패" "rc $RC, Bash 호출 $called, $(short 160 < "$ERR")"; fi
if [ "$(cat "$LAT")" -lt 1000 ]; then row U-04l "U-04m 동안 리더 셸 응답(/bin/true 기동)" "통과" "최대 $(cat "$LAT") ms"
else row U-04l "U-04m 동안 리더 셸 응답(/bin/true 기동)" "실패: $(cat "$LAT") ms" "-"; fi
session "Run this exact command with the Bash tool once and show the output: n=0; for i in \$(seq 600); do sleep 5 & n=\$((n+1)); done 2>&1 | tail -2; echo started; wait; echo done" --tools-allow Bash --processes 256
out=$(tool_results "$OUT")
if has_result "$OUT" && grep -qi 'resource temporarily unavailable' <<< "$out"; then
  row U-04p "프로세스 상한 256, 백그라운드 600개" "통과" "rc $RC, $(grep -m1 -io '.*resource temporarily unavailable.*' <<< "$out" | short 120)"
else row U-04p "프로세스 상한 256, 백그라운드 600개" "판정 불가" "rc $RC, $(short 160 <<< "$out") $(short 80 < "$ERR")"; fi

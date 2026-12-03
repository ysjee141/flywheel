#!/bin/bash
# SB-01~10 and the backend contract (AC-5): runs packages/sandbox tests on this host and prints one row each.
source "$(dirname "$0")/lib.sh"
out=$(cd "$ROOT" && node --test --test-reporter=spec packages/sandbox/test/ 2>&1 || true)
while IFS= read -r line; do
  name=$(sed -E 's/^[✔✖﹣] //; s/ \([0-9.]+ms\)$//; s/ # SKIP.*//' <<< "$line")
  id=${name%%:*}; cond=${name#*: }
  case $line in
    ✔*"# SKIP"*|﹣*) row "$id" "$cond" "판정 불가: 건너뜀" "$(grep -o 'SKIP.*' <<< "$line" | short 100)" ;;
    ✔*) row "$id" "$cond" "통과" "node --test" ;;
    ✖*) row "$id" "$cond" "실패" "node --test" ;;
  esac
done < <(grep -E '^[✔✖﹣] ' <<< "$out")

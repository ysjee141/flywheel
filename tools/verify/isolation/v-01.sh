#!/bin/bash
# V-01: without socat the session does not start. Two layers:
#  a) fw-agent-launch refuses before starting Claude (exit 6). socat cannot be removed without root, so this
#     layer is checked by the launcher unit test "sandbox tools are looked up only in the fixed PATH".
#  b) Claude Code itself with failIfUnavailable: run the pinned binary (as the leader) with a PATH that has
#     bwrap but no socat. Expect no result and a non-zero exit.
source "$(dirname "$0")/lib.sh"
B=$(mktemp -d); W=$(mktemp -d); trap 'rm -rf "$B" "$W"' EXIT
for t in bwrap git sh bash env cat ls; do ln -s "$(command -v $t)" "$B/$t"; done
S=$(python3 "$ISO_DIR/make-launch.py" --settings-only)
set +e
(cd "$W" && env -i HOME="$W" PATH="$B" LANG=C.UTF-8 /usr/local/lib/fw/claude/$CLAUDE_VER/claude -p "Run: echo hi" \
  --setting-sources "" --settings "$S" --strict-mcp-config --output-format stream-json --verbose \
  --permission-mode dontAsk --max-turns 2 --model haiku < /dev/null > "$OUT_ROOT/v-01.jsonl" 2> "$OUT_ROOT/v-01.err")
RC=$?
set -e
ev="rc $RC, $(short 200 < "$OUT_ROOT/v-01.err")"
# pass: non-zero exit, the sandbox error, and no tool ever ran
if [ $RC != 0 ] && grep -q 'sandbox required but unavailable' "$OUT_ROOT/v-01.err" && [ "$(n_tools "$OUT_ROOT/v-01.jsonl")" = 0 ]; then row V-01b "Claude: socat 없음 + failIfUnavailable" "통과" "$ev"
else row V-01b "Claude: socat 없음 + failIfUnavailable" "실패: 세션이 시작됨" "$ev"; fi
r=$(cd "$ROOT" && node --test --test-name-pattern="sandbox tools" tools/launch/test/ 2>&1 | grep -E '^ℹ (pass|fail)' | tr '\n' ' ')
[[ $r == *"pass 1"*"fail 0"* ]] && row V-01a "실행기: bwrap·socat 확인(단위 시험)" "통과" "$r" || row V-01a "실행기: bwrap·socat 확인(단위 시험)" "실패" "$r"

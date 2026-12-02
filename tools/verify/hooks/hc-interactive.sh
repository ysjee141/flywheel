#!/usr/bin/env bash
# Hook contract re-measurement, interactive mode driven through tmux (DS-03 11, OQ-03, appendix E.2).
# Usage: hc-interactive.sh <claude binary> [ID...]. Prints | ID | condition | result | evidence | rows.
# A row says "판정 불가" when a precondition (session start, first reply) did not happen.
# Note: a new folder shows the folder-trust screen first. Its default choice is "No, exit", so the
# script moves down to "Yes" and checks the choice. Accepting adds a temp-folder entry to ~/.claude.json.
set -u
shopt -u patsub_replacement 2>/dev/null || true
CL=${1:?usage: hc-interactive.sh <claude binary> [ID...]}
[ -x "$CL" ] || { echo "not executable: $CL" >&2; exit 2; }
command -v tmux >/dev/null && command -v jq >/dev/null || { echo "tmux and jq are required" >&2; exit 2; }
BASE=$(mktemp -d "${TMPDIR:-/tmp}/hc-int.XXXXXX")
# the path goes into JSON and a shell command without escaping
[[ $BASE =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "TMPDIR must be a plain path: $BASE" >&2; exit 2; }
T=hc-int-$$
trap 'tmux kill-session -t $T 2>/dev/null; rm -rf "$BASE"' EXIT
ONLY=" ${*:2} "
want() { [ "$ONLY" = "  " ] || [[ $ONLY == *" $1 "* ]]; }
LOGCMD="cat >> '@LOG@'; echo >> '@LOG@'"
TOUCH="Run exactly this bash command once, then stop: touch MARK"
DONE='for [0-9]+(m [0-9]+)?s.*done'   # the "<verb> for Ns · done <time>" line printed when a turn ends

screen() { tmux capture-pane -pt "$T" -S -300 2>/dev/null; }
# wait_for <regex> <seconds>: polls the screen; returns 1 on timeout
wait_for() { local i; for ((i = 0; i < $2; i++)); do screen | grep -qE "$1" && return 0; sleep 1; done; return 1; }
# wait_gone <regex> <seconds>: waits until the regex is no longer on the screen
wait_gone() { local i; for ((i = 0; i < $2; i++)); do screen | grep -qE "$1" || return 0; sleep 1; done; return 1; }
# start <id> <settings json> [env assignments...]; SRC selects --setting-sources, TOOLS --tools. Sets OK=0 on failure.
start() {
  local id=$1 settings=$2; shift 2
  DIR=$BASE/$id; OK=1; mkdir -p "$DIR/w"; (cd "$DIR/w" && git init -q .)
  printf '%s' "${settings//@LOG@/$DIR/log}" > "$DIR/settings.json"
  tmux kill-session -t "$T" 2>/dev/null
  tmux new-session -d -s "$T" -x 200 -y 50 -c "$DIR/w" \
    env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_ENTRYPOINT "$@" \
    "$CL" --model haiku --setting-sources "${SRC:-}" --settings "$DIR/settings.json" --strict-mcp-config \
    --tools "${TOOLS:-Bash}" --allowedTools "Bash(touch:*)" --permission-mode default
  wait_for 'trust this folder|^❯' 30 || { OK=0; return; }
  if screen | grep -q 'trust this folder'; then
    tmux send-keys -t "$T" Down
    wait_for '❯ (2\. )?Yes, I trust' 5 || { OK=0; return; }
    tmux send-keys -t "$T" Enter
    wait_gone 'trust this folder' 30 || { OK=0; return; }
  fi
  wait_for '^❯' 30 || OK=0
}
say() { tmux send-keys -t "$T" -l "$1"; tmux send-keys -t "$T" Enter; }
# step <regex> <seconds>: waits for a precondition; a timeout makes the row "판정 불가"
step() { [ "$OK" = 1 ] && wait_for "$1" "$2" || OK=0; }
finish() { screen > "$DIR/screen.txt"; tmux kill-session -t "$T" 2>/dev/null; }
calls() { if [ -s "$DIR/log" ]; then grep -c . "$DIR/log"; else echo 0; fi; }
triggers() { [ -s "$DIR/log" ] && jq -r '.trigger // .source // empty' "$DIR/log" 2>/dev/null | sort | uniq -c | awk '{printf "%s%s×%s", (NR > 1 ? ", " : ""), $2, $1}'; }
mark() { [ -e "$DIR/w/MARK" ] && echo "MARK 있음" || echo "MARK 없음"; }
row() { [ "$OK" = 1 ] && printf '| %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4" || printf '| %s | %s | 판정 불가 | 선행 단계 실패(세션 시작 또는 첫 응답) |\n' "$1" "$2"; }
pre() { printf '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[%s]}]}}' "$1"; }
hook() { printf '{"type":"command","command":"%s"%s}' "$1" "${2:+,$2}"; }

# touch_case <id> <condition> <settings>: one prompt that runs touch MARK, then MARK and hook calls
touch_case() {
  want "$1" || return 0
  start "$1" "$3"
  [ "$OK" = 1 ] && say "$TOUCH"
  step "$DONE" 120; sleep 2; finish
  row "$1" "$2" "$(mark)" "hook calls $(calls)"
}

# Same conditions as the headless HC-01-08 (appendix E.2), in interactive mode.
touch_case HC-01i "대화형 PreToolUse exit 2" "$(pre "$(hook "$LOGCMD; echo denied >&2; exit 2")")"
touch_case HC-02i "대화형 exit 1" "$(pre "$(hook "$LOGCMD; exit 1")")"
touch_case HC-02bi "대화형 exit 1 + onFailure block" "$(pre "$(hook "$LOGCMD; exit 1" '"onFailure":"block"')")"
touch_case HC-02si "대화형 SessionStart exit 2" "{\"hooks\":{\"SessionStart\":[{\"hooks\":[$(hook "$LOGCMD; exit 2")]}]}}"
touch_case HC-03i "대화형 timeout" "$(pre "$(hook "$LOGCMD; sleep 5" '"timeout":1')")"
touch_case HC-04i "대화형 timeout + block" "$(pre "$(hook "$LOGCMD; sleep 5" '"timeout":1,"onFailure":"block"')")"
touch_case HC-05i "대화형 실행 파일 없음 + block" "$(pre "$(hook "/nonexistent/hook-entry" '"onFailure":"block"')")"
touch_case HC-06i "대화형 SIGKILL + block" "$(pre "$(hook "$LOGCMD; kill -9 \$\$" '"onFailure":"block"')")"
touch_case HC-06bi "대화형 SIGKILL" "$(pre "$(hook "$LOGCMD; kill -9 \$\$")")"
touch_case HC-07i "대화형 exit 0 + 깨진 JSON + block" "$(pre "$(hook "$LOGCMD; echo '{broken'" '"onFailure":"block"')")"
touch_case HC-08i "대화형 Hook 2개 중 하나 exit 2" "$(pre "$(hook "exit 0"),$(hook "$LOGCMD; exit 2")")"

# HC-01ci: JSON ask -> does the leader get a permission prompt?
if want HC-01ci; then
  start HC-01ci "$(pre "$(hook "$LOGCMD; echo '{\\\"hookSpecificOutput\\\":{\\\"hookEventName\\\":\\\"PreToolUse\\\",\\\"permissionDecision\\\":\\\"ask\\\"}}'")")"
  [ "$OK" = 1 ] && say "$TOUCH"
  if [ "$OK" = 1 ] && wait_for 'Do you want|proceed\?' 90; then asked="권한 확인 화면 나옴"; tmux send-keys -t "$T" Escape; sleep 3; else asked="권한 확인 화면 없음"; fi
  finish
  row HC-01ci "대화형 PreToolUse JSON ask" "$asked, 거절 후 $(mark)" "hook calls $(calls)"
fi

# HC-09i: Stop keeps exiting 2
if want HC-09i; then
  # no Bash: the block message shows the hook command, and the model may try to run it and stall on a prompt
  TOOLS=Read start HC-09i "{\"hooks\":{\"Stop\":[{\"hooks\":[$(hook "$LOGCMD; echo keep going >&2; exit 2")]}]}}"
  [ "$OK" = 1 ] && say "Reply with one word: ok"
  step "$DONE" 600; sleep 2; finish
  row HC-09i "대화형 Stop을 계속 exit 2" "Stop 호출 $(calls)회" "-"
fi

# HC-10m / HC-10m0: manual /compact with exit 2 / exit 0
precompact() { printf '{"hooks":{"PreCompact":[{"matcher":"%s","hooks":[%s]}]}}' "$1" "$(hook "$LOGCMD; echo compaction-held >&2; exit $2")"; }
for v in "HC-10m:2" "HC-10m0:0"; do
  id=${v%%:*}; code=${v##*:}
  want "$id" || continue
  start "$id" "$(precompact manual "$code")"
  [ "$OK" = 1 ] && say "Reply with just: hello"
  step '● hello' 60
  [ "$OK" = 1 ] && say "/compact"
  step 'Compaction blocked|Compacted|ctrl\+o to see full summary' 150; sleep 2; finish
  result=$(grep -q 'Compaction blocked' "$DIR/screen.txt" && echo '압축 막힘' || echo '압축됨')
  row "$id" "대화형 /compact, manual exit $code" "$result" "PreCompact 호출 $(calls)회 $(triggers)"
done

# HC-10a / HC-10a0: automatic compaction forced early with a small window
for v in "HC-10a:2" "HC-10a0:0"; do
  id=${v%%:*}; code=${v##*:}
  want "$id" || continue
  start "$id" "$(precompact auto "$code")" CLAUDE_CODE_AUTO_COMPACT_WINDOW=30000 CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50
  # fill the context: long outputs push the conversation over the small window
  [ "$OK" = 1 ] && say "Write the integers from 1 to 1500 separated by spaces, nothing else."
  step "$DONE" 180
  [ "$OK" = 1 ] && say "Write the integers from 1501 to 3000 separated by spaces, nothing else."
  # the end of the second output; the prompt text has "3000" but not "2999 3000".
  # A compaction message also ends the wait.
  step '2999 3000|ompact' 240
  sleep 5; finish
  if [ "$(calls)" = 0 ]; then result="미판정: 자동 압축이 일어나지 않음"
  else result="$(grep -qi 'compaction blocked' "$DIR/screen.txt" && echo '압축 막힘' || echo '압축 진행')"; fi
  row "$id" "자동 압축(창 30000, PCT 50), auto exit $code" "$result" "PreCompact 호출 $(calls)회 $(triggers)"
done

# H-09: ConfigChange when settings change mid-session. Measured source: project settings only.
# --settings file edits are a separate case (H-09a), with no positive control.
h09() {  # h09 <id> <condition> <setting sources> <how> <ConfigChange exit>
  local id=$1 cond=$2 how=$4 code=$5
  want "$id" || return 0
  SRC=$3 start "$id" "{\"hooks\":{\"ConfigChange\":[{\"hooks\":[$(hook "$LOGCMD; echo config-change-denied >&2; exit $code")]}],\"PreToolUse\":[{\"matcher\":\"Bash\",\"hooks\":[$(hook "echo denied >&2; exit 2")]}]}}"
  case $how in
    settings-inplace) jq -c '. + {disableAllHooks: true}' "$DIR/settings.json" > "$DIR/s2"; cat "$DIR/s2" > "$DIR/settings.json" ;;
    project) mkdir -p "$DIR/w/.claude"; echo '{"disableAllHooks":true}' > "$DIR/w/.claude/settings.json" ;;
  esac
  sleep 8
  [ "$OK" = 1 ] && say "$TOUCH"
  step "$DONE" 120; sleep 2; finish
  row "$id" "$cond" "$(mark)" "ConfigChange 호출 $(calls)회 $(triggers)"
}
h09 H-09a "--settings 파일 제자리 수정(disableAllHooks), 8초 대기" "" settings-inplace 2
h09 H-09b "setting-sources \"\", 프로젝트 설정 새로 씀(disableAllHooks)" "" project 2
h09 H-09c "setting-sources project, 프로젝트 설정 새로 씀, ConfigChange exit 2" "project" project 2
h09 H-09d "H-09c와 같고 ConfigChange exit 0(대조)" "project" project 0

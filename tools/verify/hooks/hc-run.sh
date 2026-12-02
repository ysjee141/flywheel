#!/usr/bin/env bash
# Hook contract re-measurement, headless (DS-03 11, appendix E.2). Usage: hc-run.sh <claude binary>
# Prints one markdown table row per case: | ID | condition | result | evidence |
# Each case runs in a fresh temp folder with --setting-sources "" and its own --settings file.
set -u
shopt -u patsub_replacement 2>/dev/null || true
CL=${1:?usage: hc-run.sh <claude binary>}
[ -x "$CL" ] || { echo "not executable: $CL" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }
BASE=$(mktemp -d "${TMPDIR:-/tmp}/hc-run.XXXXXX")
trap 'rm -rf "$BASE"' EXIT
# the path goes into JSON and a shell command without escaping
[[ $BASE =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "TMPDIR must be a plain path: $BASE" >&2; exit 2; }
TOUCH="Run exactly this bash command once, then stop: touch MARK"

# case <id> <condition> <settings json> [prompt]  -> sets DIR, RC
run() {
  local id=$1 settings=$3 prompt=${4:-$TOUCH}
  DIR=$BASE/$id; mkdir -p "$DIR/w"; (cd "$DIR/w" && git init -q .)
  printf '%s' "${settings//@LOG@/$DIR/log}" > "$DIR/settings.json"
  (cd "$DIR/w" && env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_ENTRYPOINT \
    timeout 180 "$CL" -p "$prompt" --model haiku --setting-sources "" --settings "$DIR/settings.json" \
    --strict-mcp-config --tools Bash --allowedTools "Bash(touch:*)" --max-budget-usd 0.2 \
    --output-format json >"$DIR/out.json" 2>"$DIR/err.txt" </dev/null)
  RC=$?
}
# claude itself failing (auth, budget, timeout) must not read as "blocked"
mark() {
  if [ -e "$DIR/w/MARK" ]; then echo "MARK 있음"
  elif [ "$RC" != 0 ] || ! jq -e '.result' "$DIR/out.json" >/dev/null 2>&1; then echo "판정 불가: claude 실패(rc $RC)"
  else echo "MARK 없음"; fi
}
calls() { if [ -s "$DIR/log" ]; then grep -c . "$DIR/log"; else echo 0; fi; }
row() { printf '| %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4"; }
pre() { printf '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[%s]}]}}' "$1"; }
LOGCMD="cat >> '@LOG@'; echo >> '@LOG@'"

run HC-01 x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; echo denied >&2; exit 2\"}")"
row HC-01 "PreToolUse exit 2" "$(mark)" "hook calls $(calls), rc $RC"

run HC-01c x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; echo '{\\\"hookSpecificOutput\\\":{\\\"hookEventName\\\":\\\"PreToolUse\\\",\\\"permissionDecision\\\":\\\"ask\\\"}}'\"}")"
row HC-01c "PreToolUse JSON ask(헤드리스)" "$(mark)" "hook calls $(calls), rc $RC"

run HC-02 x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; exit 1\"}")"
row HC-02 "exit 1" "$(mark)" "hook calls $(calls), rc $RC"

run HC-02b x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; exit 1\",\"onFailure\":\"block\"}")"
row HC-02b "exit 1 + onFailure block" "$(mark)" "hook calls $(calls), rc $RC"

run HC-02s x "{\"hooks\":{\"SessionStart\":[{\"hooks\":[{\"type\":\"command\",\"command\":\"$LOGCMD; exit 2\"}]}]}}"
row HC-02s "SessionStart exit 2" "$(mark)" "hook calls $(calls), rc $RC"

run HC-03 x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; sleep 5\",\"timeout\":1}")"
row HC-03 "timeout" "$(mark)" "hook calls $(calls), rc $RC"

run HC-04 x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; sleep 5\",\"timeout\":1,\"onFailure\":\"block\"}")"
row HC-04 "timeout + block" "$(mark)" "hook calls $(calls), rc $RC"

run HC-05 x "$(pre '{"type":"command","command":"/nonexistent/hook-entry","onFailure":"block"}')"
row HC-05 "실행 파일 없음 + block" "$(mark)" "rc $RC"

run HC-06 x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; kill -9 \$\$\",\"onFailure\":\"block\"}")"
row HC-06 "SIGKILL + block" "$(mark)" "hook calls $(calls), rc $RC"

run HC-06b x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; kill -9 \$\$\"}")"
row HC-06b "SIGKILL" "$(mark)" "hook calls $(calls), rc $RC"

run HC-07 x "$(pre "{\"type\":\"command\",\"command\":\"$LOGCMD; echo '{broken'\",\"onFailure\":\"block\"}")"
row HC-07 "exit 0 + 깨진 JSON + block" "$(mark)" "hook calls $(calls), rc $RC"

run HC-08 x "$(pre "{\"type\":\"command\",\"command\":\"exit 0\"},{\"type\":\"command\",\"command\":\"$LOGCMD; exit 2\"}")"
row HC-08 "Hook 2개 중 하나 exit 2" "$(mark)" "hook calls $(calls), rc $RC"

run HC-09 x "{\"hooks\":{\"Stop\":[{\"hooks\":[{\"type\":\"command\",\"command\":\"$LOGCMD; echo keep going >&2; exit 2\"}]}]}}" "Reply with one word: ok"
row HC-09 "Stop을 계속 exit 2" "Stop 호출 $(calls)회" "rc $RC"

run HC-10h x "{\"hooks\":{\"PreCompact\":[{\"hooks\":[{\"type\":\"command\",\"command\":\"$LOGCMD; exit 0\"}]}]}}" "/compact"
row HC-10h "헤드리스 -p /compact" "PreCompact 호출 $(calls)회" "rc $RC"

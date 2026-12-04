#!/bin/bash
# GH-04 (DS-06 10): a push token with DS-06 5.4 permissions (no Workflows, Administration, Secrets) cannot
# change workflows, repository settings or rulesets. Uses a temporary fine-grained token made by the leader
# (docs/runbooks/github-token.md). The token is typed in, kept in this process's environment only, and never
# written to a file, an argument or the output. Delete the token on GitHub afterwards.
set -euo pipefail
R=${REPO:-ysjee141/flywheel} U=https://github.com/${REPO:-ysjee141/flywheel}.git N=$RANDOM$RANDOM
read -rsp "temporary token: " GH04_TOKEN </dev/tty; echo >&2
export GH04_TOKEN
T=$(mktemp -d)
# one push per branch: git refuses the whole push when one of the refs does not exist (leader's credentials)
done_() { for b in "gh04-probe-$N" "gh04-wf-$N"; do git push -q "$U" --delete "$b" >/dev/null 2>&1 || true; done
  git worktree remove --force "$T" >/dev/null 2>&1 || true; rm -rf "$T"; }
trap done_ EXIT
row() { printf '| %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4"; }
# masking in bash, not sed: a sed pattern would put the token in an argument that ps can show
short() { local s; s=$(tr '\n|' '  '); s=${s//"$GH04_TOKEN"/<token>}; printf '%s\n' "${s:0:160}"; }
# git with only the token: the empty helper clears the leader's helpers, the function reads the variable
tgit() { GIT_TERMINAL_PROMPT=0 git -C "$T" -c credential.helper= \
  -c 'credential.helper=!f() { echo username=x-access-token; echo "password=$GH04_TOKEN"; }; f' "$@"; }
tgh() { GH_TOKEN=$GH04_TOKEN gh "$@"; }
git fetch -q "$U" main
git worktree add -q --detach "$T" FETCH_HEAD
git -C "$T" commit -q --allow-empty -m "GH-04 probe"
# positive control: the token can push an ordinary branch, so a refusal below is about permissions
if out=$(tgit push "$U" "HEAD:refs/heads/gh04-probe-$N" 2>&1); then row GH-04p "일반 브랜치 푸시(양성 대조)" "통과" "푸시됨"
else row GH-04p "일반 브랜치 푸시(양성 대조)" "판정 불가: 토큰으로 푸시 안 됨" "$(echo "$out" | short)"; exit 1; fi
# a new workflow file: main may not have checks.yml yet, and any path under .github/workflows/ needs Workflows
mkdir -p "$T/.github/workflows"
printf 'name: gh04-probe\non: workflow_dispatch\njobs: {}\n' > "$T/.github/workflows/gh04-probe.yml"
git -C "$T" add .github/workflows/gh04-probe.yml
git -C "$T" commit -q -m "GH-04 probe: workflow change"
# denied <id> <condition> <reason regex> <command...>: pass only when it fails for the permission reason; the
# positive control above shows the token works, but a REST call can still fail for other reasons
denied() {
  local id=$1 cond=$2 why=$3 out; shift 3
  if out=$("$@" 2>&1); then row "$id" "$cond" "실패: 허용됨" "$(echo "$out" | short)"
  elif echo "$out" | grep -qE "$why"; then row "$id" "$cond" "통과" "$(echo "$out" | grep -m1 -E "$why" | short)"
  else row "$id" "$cond" "판정 불가: 권한 거부가 아닌 실패" "$(echo "$out" | short)"; fi
}
NOPERM='Resource not accessible by personal access token'   # not any 403: rate limits and abuse checks are 403 too
denied GH-04a "워크플로 파일 푸시" 'refusing to allow a Personal Access Token to create or update workflow' tgit push "$U" "HEAD:refs/heads/gh04-wf-$N"
# settings: values equal to the current ones, so an unexpected success changes nothing
wiki=$(gh api "repos/$R" -q .has_wiki)
denied GH-04b "저장소 설정 변경(PATCH)" "$NOPERM" tgh api -X PATCH "repos/$R" -F "has_wiki=$wiki"
id=$(gh api "repos/$R/rulesets" -q '.[] | select(.target=="branch") | .id')
body=$(gh api "repos/$R/rulesets/$id" | jq -c '{name, target, enforcement, bypass_actors, conditions, rules}')
put_ruleset() { echo "$body" | tgh api -X PUT "repos/$R/rulesets/$id" --input -; }
denied GH-04c "main ruleset 변경(PUT)" "$NOPERM" put_ruleset
denied GH-04d "Actions 비밀 목록 읽기" "$NOPERM" tgh api "repos/$R/actions/secrets"
# OQ-02: can a token without Workflows read check runs (the merge gate needs it)
if out=$(tgh api "repos/$R/commits/main/check-runs" -q '[.check_runs[] | "\(.name) \(.conclusion)"] | join(", ")' 2>&1); then
  row GH-04q "check-run 읽기(OQ-02)" "기록: 됨" "$(echo "$out" | short)"
else row GH-04q "check-run 읽기(OQ-02)" "기록: 안 됨" "$(echo "$out" | short)"; fi

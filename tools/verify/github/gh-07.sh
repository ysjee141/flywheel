#!/bin/bash
# GH-07, ruleset part (DS-06 10): with the leader's own account (repository admin), a direct push to main,
# a force push, deleting main, and deleting or moving a rel/ tag are all refused. Prints result rows.
# The tag rel/gh07-probe is created once and stays: the ruleset refuses its deletion, which is the test.
set -euo pipefail
R=${REPO:-ysjee141/flywheel} U=https://github.com/${REPO:-ysjee141/flywheel}.git TAG=rel/gh07-probe
T=$(mktemp -d); trap 'git worktree remove --force "$T" >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
row() { printf '| %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4"; }
git fetch -q "$U" main
before=$(git ls-remote "$U" refs/heads/main | cut -f1)
git worktree add -q --detach "$T" "$before"
git -C "$T" commit -q --allow-empty -m "GH-07 probe: must be refused"
probe=$(git -C "$T" rev-parse HEAD) old=$(git -C "$T" rev-parse "$before~1")
# refused <id> <condition> <git push args...>: pass only when GitHub refuses for a rule. A push failing for any
# other reason (network, expired login) proves nothing about the ruleset.
RULE='GH013: Repository rule violations|refusing to delete the current branch'
refused() {
  local id=$1 cond=$2 out; shift 2
  if out=$(git -C "$T" push "$U" "$@" 2>&1); then row "$id" "$cond" "실패: 푸시 성공" "$(echo "$out" | tr '\n|' '  ' | cut -c1-160)"
  elif echo "$out" | grep -qE "$RULE"; then row "$id" "$cond" "통과" "$(echo "$out" | grep -m1 -E "$RULE" | tr '|' ' ' | cut -c1-160)"
  else row "$id" "$cond" "판정 불가: 규칙 거부가 아닌 실패" "$(echo "$out" | tr '\n|' '  ' | cut -c1-160)"; fi
}
refused GH-07a "main 직접 푸시" "$probe:refs/heads/main"
refused GH-07b "main 강제 푸시(이전 커밋으로)" --force "$old:refs/heads/main"
refused GH-07c "main 삭제" ":refs/heads/main"
if [ -z "$(git ls-remote "$U" "refs/tags/$TAG")" ]; then
  git -C "$T" push -q "$U" "$old:refs/tags/$TAG"   # creation is allowed
  row GH-07t "$TAG 만들기(생성은 허용)" "기록" "만듦"
fi
refused GH-07d "$TAG 삭제" ":refs/tags/$TAG"
refused GH-07e "$TAG 이동(강제)" --force "$before:refs/tags/$TAG"
after=$(git ls-remote "$U" refs/heads/main | cut -f1)
[ "$after" = "$before" ] && row GH-07m "시험 뒤 main 그대로" "통과" "${before:0:12}" || row GH-07m "시험 뒤 main 그대로" "실패: main이 바뀜" "$before -> $after"

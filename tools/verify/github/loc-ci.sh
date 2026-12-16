#!/bin/bash
# LOC-CI (DS-05 12 step 3, plan §20 Phase 0 exit): a PR with a function over 50 lines fails the checks workflow on GitHub.
# Opens a draft PR from origin/main that adds one 61-line function and lists it in the PR's own LOC baseline, waits for the
# run and reads it, then closes the PR and deletes the branch. The baseline entry lets the repository-wide test
# (tools/checks/test/run.test.ts) pass, so the run reaches Lint, which must still fail: it reads the base commit's baseline.
# Passes only if Lint is the one failed step and its log names the probe file.
# Run with the leader's gh from the repository. --dry-run checks the same two things locally and opens nothing.
set -euo pipefail
R=${REPO:-ysjee141/flywheel} B=loc-ci-probe-$RANDOM$RANDOM F=tools/verify/github/loc-ci-probe.ts
T=$(mktemp -d) L=$(mktemp)
pushed="" pr=""
done_() {
  if [ -n "$pr" ]; then gh pr close "$pr" --repo "$R" >/dev/null || echo "close it by hand: $pr" >&2; fi
  if [ -n "$pushed" ]; then git push -q origin --delete "$B" || echo "delete it by hand: branch $B" >&2; fi
  git worktree remove --force "$T" >/dev/null 2>&1 || true; git branch -q -D "$B" >/dev/null 2>&1 || true; rm -rf "$T" "$L"; }
trap done_ EXIT
row() { printf '| %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4"; }
git fetch -q origin main
git worktree add -q -b "$B" "$T" origin/main
{ echo "export function probe(n: number): number {"; for i in $(seq 58); do echo "  n += $i;"; done; echo "  return n;"; echo "}"; } > "$T/$F"
git -C "$T" add "$F"
pnpm install --frozen-lockfile --ignore-scripts --dir "$T/tools/checks" >/dev/null
(cd "$T" && node tools/checks/src/cli.ts loc --write-baseline) >&2
git -C "$T" add tools/checks/baseline/loc.json
git -C "$T" commit -q -m "LOC-CI probe: one function over 50 lines, baselined by the PR itself (will be closed)"
if [ "${1:-}" = --dry-run ]; then
  (cd "$T" && node --test --test-name-pattern="this repository passes" tools/checks/test/run.test.ts >/dev/null) || { echo "the repository-wide test fails"; exit 1; }
  git show origin/main:tools/checks/baseline/loc.json > "$L"
  rc=0; (cd "$T" && node tools/checks/src/cli.ts loc --changed-from origin/main --baseline "$L") || rc=$?
  [ "$rc" = 1 ] && echo "dry run ok: the test passes and Lint fails" && exit 0
  echo "Lint returned $rc, expected 1"; exit 1
fi
git -C "$T" push -q origin "$B"; pushed=1
pr=$(gh pr create --repo "$R" --draft --base main --head "$B" --title "LOC-CI probe (closes itself)" \
  --body "Automated test (tools/verify/github/loc-ci.sh). Not for merge.")
sha=$(git -C "$T" rev-parse HEAD) id=""
for _ in $(seq 60); do
  id=$(gh run list --repo "$R" --workflow checks.yml --commit "$sha" --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
  [ -n "$id" ] && break; sleep 5
done
[ -n "$id" ] || { row LOC-CI "50줄 넘는 함수를 더하고 자기 기준선에 등록한 PR" "판정 불가: 실행이 생기지 않음" "$pr"; exit 1; }
gh run watch "$id" --repo "$R" --interval 10 >/dev/null 2>&1 || true
concl=$(gh run view "$id" --repo "$R" --json conclusion -q .conclusion)
failed=$(gh run view "$id" --repo "$R" --json jobs -q '[.jobs[].steps[] | select(.conclusion=="failure") | .name] | join(", ")')
gh run view "$id" --repo "$R" --log > "$L"
line=$(grep -oE "LOC-51 $F:.*" "$L" | head -1 || true)
if [ "$concl" = failure ] && [ "$failed" = Lint ] && [ -n "$line" ]; then
  row LOC-CI "50줄 넘는 함수를 더하고 자기 기준선에 등록한 PR" "통과" "checks $concl, 실패한 단계 $failed, $line, PR ${pr##*/}, run $id"
else row LOC-CI "50줄 넘는 함수를 더하고 자기 기준선에 등록한 PR" "실패" "checks $concl, 실패한 단계 [$failed], 지적 [$line], PR ${pr##*/}, run $id"; exit 1; fi

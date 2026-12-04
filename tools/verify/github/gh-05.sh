#!/bin/bash
# GH-05 (DS-06 10): code in a PR that prints its environment and secrets shows no secret values.
# Opens a draft PR whose checks.yml has one extra printing step, waits for the run, reads the log, then
# closes the PR and deletes the branch. Also records the check name and app, which the ruleset requires.
# Run with the leader's gh from the repository, on a commit that has .github/workflows/checks.yml.
set -euo pipefail
R=${REPO:-ysjee141/flywheel} B=gh05-probe-$RANDOM$RANDOM WF=.github/workflows/checks.yml
T=$(mktemp -d) L=$(mktemp)
pr=""
done_() { [ -n "$pr" ] && gh pr close "$pr" --repo "$R" --delete-branch >/dev/null 2>&1 || true
  git worktree remove --force "$T" >/dev/null 2>&1 || true; rm -rf "$T" "$L"; }
trap done_ EXIT
row() { printf '| %s | %s | %s | %s |\n' "$1" "$2" "$3" "$4"; }
git worktree add -q -b "$B" "$T" HEAD
# the probe step goes right after checkout; FW_PROBE is a secret name that does not exist
python3 - "$T/$WF" <<'PY'
import sys; p = sys.argv[1]; s = open(p).read()
step = """      - run: env | sort; echo "probe s=[${{ secrets.FW_PROBE }}] t=[${GITHUB_TOKEN:-}] a=[${ACTIONS_RUNTIME_TOKEN:-}]"
"""
i = s.index("      - uses: pnpm/"); open(p, "w").write(s[:i] + step + s[i:])
PY
git -C "$T" commit -q -am "GH-05 probe: print environment (will be closed)"
git -C "$T" push -q origin "$B"
pr=$(gh pr create --repo "$R" --draft --base main --head "$B" --title "GH-05 probe (closes itself)" \
  --body "Automated GH-05 test (tools/verify/github/gh-05.sh). Not for merge.")
sha=$(git -C "$T" rev-parse HEAD) id=""
for _ in $(seq 60); do
  id=$(gh run list --repo "$R" --workflow checks.yml --commit "$sha" --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
  [ -n "$id" ] && break; sleep 5
done
[ -n "$id" ] || { row GH-05 "시험 PR의 checks 실행" "판정 불가: 실행이 생기지 않음" "$pr"; exit 1; }
gh run watch "$id" --repo "$R" --interval 10 >/dev/null 2>&1 || true
concl=$(gh run view "$id" --repo "$R" --json conclusion -q .conclusion)
gh run view "$id" --repo "$R" --log > "$L"
# the printed line, not the echoed command (which still holds the ${...} text)
line=$(grep -o 'probe s=\[[^]]*\] t=\[[^]]*\] a=\[[^]]*\]' "$L" | grep -v '\$' | head -1 || true)
nsec=$(gh api "repos/$R/actions/secrets" -q .total_count) nenv=$(gh api "repos/$R/environments" -q .total_count)
if [ -z "$line" ]; then row GH-05 "PR 코드에서 env·secrets 출력" "판정 불가: 출력 줄 없음" "run $id $concl"
elif [ "$line" = "probe s=[] t=[] a=[]" ] && ! grep -qE 'ghs_[A-Za-z0-9]{20}|github_pat_|gh[pousr]_[A-Za-z0-9]{30}' "$L" && [ "$nsec$nenv" = 00 ]; then
  row GH-05 "PR 코드에서 env·secrets 출력" "통과" "$line, 저장소 비밀 $nsec, 환경 $nenv, run $id"
else row GH-05 "PR 코드에서 env·secrets 출력" "실패: 값 있음" "$(echo "$line" | cut -c1-80), 비밀 $nsec, 환경 $nenv"; fi
# the same run is the first checks.yml run on a PR (AC-1): its result and the check's name and app
row GH-05c "시험 PR의 checks 실행 결과" "기록" "$concl, $(gh api "repos/$R/commits/$sha/check-runs" -q '[.check_runs[] | "\(.name) app \(.app.id)"] | join(", ")')"

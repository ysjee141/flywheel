#!/bin/bash
# W0-3 AC-2: runs AgentShield (pinned commit) on Flywheel in isolation and writes a JSON report.
#   agentshield-scan.sh <work dir> <report.json> [target dir]
# Without a target dir the target is Flywheel itself (below); cases.mjs passes one generated case at a time.
# - install: bwrap, network on, home and /tmp empty, only <work dir> writable, `npm ci --ignore-scripts`
#   (no package lifecycle scripts run)
# - scan: bwrap, no network, the target read-only, default rules only (no --opus, --supply-chain-online, --fix)
# Target: the committed tree (git archive HEAD) plus the fw-agent inline settings as .claude/settings.json.
set -euo pipefail
REPO=https://github.com/affaan-m/agentshield.git
COMMIT=b0891303bdcd6037376a94263d45cfd2ff3dfb98
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
W=${1:?usage: agentshield-scan.sh <work dir> <report.json> [target dir]} OUT=${2:?usage: agentshield-scan.sh <work dir> <report.json> [target dir]}
TARGET=${3:-}
mkdir -p "$W"; W=$(cd "$W" && pwd); OUT=$(realpath -m "$OUT")
NODE_DIR=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")   # .../node/vX (bin/node, lib/node_modules/npm)
RESOLV=$(readlink -f /etc/resolv.conf)

if [ ! -d "$W/as/.git" ]; then
  git init -q "$W/as"
  git -C "$W/as" -c core.hooksPath=/dev/null fetch -q --depth 1 "$REPO" "$COMMIT"
  git -C "$W/as" -c core.hooksPath=/dev/null checkout -q FETCH_HEAD
fi
[ "$(git -C "$W/as" rev-parse HEAD)" = "$COMMIT" ] || { echo "agentshield checkout is not $COMMIT" >&2; exit 1; }

box() { # box <net|nonet> <extra bwrap args...> -- <command...>
  local net=$1; shift
  local n=(--unshare-all); [ "$net" = net ] && n+=(--share-net)
  bwrap --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin \
    --ro-bind "$RESOLV" "$RESOLV" --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home --dir /home/u \
    --ro-bind "$NODE_DIR" /opt/node "${n[@]}" --new-session --die-with-parent --clearenv \
    --setenv HOME /home/u --setenv PATH /opt/node/bin:/usr/bin:/bin --setenv LANG C.UTF-8 "$@"
}

if [ ! -d "$W/as/node_modules" ]; then
  box net --bind "$W/as" /as --chdir /as -- npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --update-notifier=false
fi

if [ -z "$TARGET" ]; then
  TARGET=$W/target; rm -rf "$TARGET"; mkdir -p "$TARGET/.claude"
  git -C "$ROOT" archive HEAD | tar -x -C "$TARGET"
  python3 "$ROOT/tools/verify/isolation/make-launch.py" --settings-only > "$TARGET/.claude/settings.json"
fi
box nonet --ro-bind "$W/as" /as --ro-bind "$TARGET" /target --bind "$(dirname "$OUT")" /out --chdir /as -- \
  node dist/index.js scan --path /target --format json --output "/out/$(basename "$OUT")" || true
[ -s "$OUT" ] || { echo "no report written" >&2; exit 1; }
[ -n "${QUIET:-}" ] || node -e 'const r=require(process.argv[1]); console.log(`findings ${r.findings.length}, files ${r.summary.filesScanned}, grade ${r.score.grade}`)' "$OUT"

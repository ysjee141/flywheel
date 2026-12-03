#!/bin/bash
# Host change watch (DS-01 9.1, W0-2 design 6). Run by the leader (manually or from a user timer) until
# fw-core takes it over. A difference in a freeze-class item writes the freeze file, which makes
# fw-agent-launch refuse every task (exit 3). Lift a freeze by deleting the file after investigating.
#   host-watch.sh [--lib DIR] [--baseline FILE] [--freeze FILE] [--agent-home DIR] [--report FILE] [--owner NAME]
#                 [--agent-user NAME "GROUPS"] [--etc DIR]
# Not checked (blocked in advance instead, DS-01 9.1): fw-agent's crontab (the spool is root-only; cron.deny and
# at.deny are hashed) and running transient user units (listing them needs root; the sandbox refuses the user bus).
# The options exist for tools/verify/isolation/host-watch-check.sh, which runs it on a copy.
# Exit: 0 no change, 3 frozen, 2 cannot check (run from a shell that has the fw-sock group).
set -euo pipefail
LIB=/usr/local/lib/fw BASE= FREEZE=/var/lib/fw/freeze AGENT_HOME=/var/lib/fw-agent OWNER=root ETC=/etc
AGENT_USER=fw-agent AGENT_GROUPS="fw-agent fw-mirror fw-sock"
REPORT=${XDG_DATA_HOME:-$HOME/.local/share}/fw/host-report.sha256
while [ $# -gt 0 ]; do
  case $1 in
    --lib) LIB=$2 ;; --baseline) BASE=$2 ;; --freeze) FREEZE=$2 ;; --agent-home) AGENT_HOME=$2 ;; --report) REPORT=$2 ;; --owner) OWNER=$2 ;; --etc) ETC=$2 ;; --agent-user) AGENT_USER=$2 AGENT_GROUPS=$3; shift ;;
    *) echo "host-watch: unknown argument $1" >&2; exit 2 ;;
  esac
  shift 2
done
BASE=${BASE:-$LIB/host-baseline.sha256}
STARTUP=(.bashrc .profile .zshrc .bash_profile .bash_login .bash_logout)
LOCKED=(. .config .config/systemd .config/autostart .config/environment.d .local .local/share .local/share/systemd)
problems=()

[ -r "$BASE" ] || { echo "host-watch: cannot read $BASE" >&2; exit 2; }
[ -x "$AGENT_HOME" ] || { echo "host-watch: cannot enter $AGENT_HOME (open a new shell so you are in fw-sock)" >&2; exit 2; }
# check 6 lists this folder; an unreadable one would make that check pass without looking
[ -r "$ETC/sudoers.d" ] && [ -x "$ETC/sudoers.d" ] || { echo "host-watch: cannot list $ETC/sudoers.d" >&2; exit 2; }

# 1. hashes of everything recorded at install
while IFS= read -r line; do problems+=("hash: $line"); done < <(sha256sum -c --quiet "$BASE" 2>&1 | grep -v '^sha256sum: WARNING' || true)
# 2. anything under $LIB that the install did not record (exact path match; links and folders count too)
while IFS= read -r f; do problems+=("new file: $f"); done < <(
  comm -13 <(sed 's/^[0-9a-f]*  //' "$BASE" | sort) <(find "$LIB" ! -type d ! -path "$BASE" | sort))
# 3. start-up files and locked folders of fw-agent stay root-owned
for x in "${STARTUP[@]}" "${LOCKED[@]}"; do
  o=$(stat -c %U "$AGENT_HOME/$x" 2>/dev/null || echo missing)
  [ "$o" = "$OWNER" ] || problems+=("owner: $AGENT_HOME/$x is $o")
done
# 4. fw-agent's groups are exactly the installed ones (a new group such as docker or sudo is escalation)
g=$(id -nG "$AGENT_USER" 2>/dev/null | tr ' ' '\n' | sort | xargs)
[ "$g" = "$AGENT_GROUPS" ] || problems+=("groups: $AGENT_USER is in: $g")
# 5. a cron.allow or at.allow that appeared after the install (it makes the deny file ignored)
for a in "$ETC/cron.allow" "$ETC/at.allow"; do
  [ ! -e "$a" ] || grep -qF "  $a" "$BASE" || problems+=("new file: $a")
done
# 6. no extra sudo rule files
extra=$(find "$ETC/sudoers.d" -maxdepth 1 ! -type d ! -name README ! -name fw -printf '%f ')
[ -z "$extra" ] || problems+=("sudoers.d has other files: $extra")

# leader's own start-up files: report only (the leader may change them)
mkdir -p "$(dirname "$REPORT")"
lead=("$HOME/.bashrc" "$HOME/.profile" "$HOME/.zshrc" "$HOME/.config/systemd/user")
cur=$(for f in "${lead[@]}"; do [ -f "$f" ] && sha256sum "$f"; [ -d "$f" ] && find "$f" -type f -exec sha256sum {} +; done 2>/dev/null | sort -k2 || true)
if [ -f "$REPORT" ] && [ "$cur" != "$(cat "$REPORT")" ]; then
  echo "report: the leader's start-up files changed since the last run:"; diff <(cat "$REPORT") <(echo "$cur") | grep '^[<>]' | sed 's/^/  /' || true
fi
echo "$cur" > "$REPORT"

if [ ${#problems[@]} -gt 0 ]; then
  { echo "frozen by host-watch at $(date -u +%FT%TZ)"; printf '%s\n' "${problems[@]}"; } > "$FREEZE"
  printf 'FROZEN: %s\n' "${problems[@]}" >&2
  exit 3
fi
echo "host-watch: no change"

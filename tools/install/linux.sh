#!/bin/bash
# Isolation install for Linux and WSL2 (DS-01 4, 5.1, 5.4, 5.5, 6.2; W0-2 design 1). Run by the leader with sudo.
#   sudo tools/install/linux.sh install <claude binary> <node binary>
#   sudo tools/install/linux.sh token            # reads the setup-token value from stdin
#   sudo tools/install/linux.sh uninstall
# Re-running install gives the same result. /etc/wsl.conf is never changed (leader decision, R-27).
set -euo pipefail
umask 022

FW_LIB=/usr/local/lib/fw
AGENT_HOME=/var/lib/fw-agent
SRC=$(cd "$(dirname "$0")/../.." && pwd)
USERS=(fw-agent fw-publish fw-approve)
GROUPS_=(fw-sock fw-mirror fw-approval fw-exec)
# fw-agent home: root-owned so fw-agent cannot create, delete or rename start-up files (sticky bit is not
# enough: a directory owner may delete anything in it). Only these subfolders are fw-agent's.
STARTUP_FILES=(.bashrc .profile .zshrc .bash_profile .bash_login .bash_logout)
LOCKED_DIRS=(.config .config/systemd .config/autostart .config/environment.d .local .local/share .local/share/systemd)

die() { echo "linux.sh: $*" >&2; exit 1; }
need_root() { [ "$(id -u)" = 0 ] || die "run with sudo"; }
leader() {
  local l=${SUDO_USER:-}
  [ -n "$l" ] && [ "$l" != root ] || die "run through sudo from the leader's account (SUDO_USER is empty)"
  echo "$l"
}

ensure_group() { getent group "$1" >/dev/null || groupadd --system "$1"; }
ensure_user() {
  getent passwd "$1" >/dev/null || useradd --system --user-group --no-create-home \
    --home-dir "$2" --shell /usr/sbin/nologin "$1"
}

users_and_groups() {
  local L=$1 g
  for g in "${GROUPS_[@]}"; do ensure_group "$g"; done
  ensure_user fw-agent "$AGENT_HOME"
  ensure_user fw-publish /var/lib/fw-publish
  ensure_user fw-approve /var/lib/fw-approve
  usermod -aG fw-sock,fw-mirror,fw-approval,fw-exec "$L"
  usermod -aG fw-sock,fw-mirror fw-agent
  usermod -aG fw-approval,fw-exec fw-publish
  usermod -aG fw-approval fw-approve
  # never in sudo, docker, adm or the leader's group (DS-01 13 rule 1)
  for g in sudo docker adm wheel admin "$L"; do
    id -nG fw-agent | tr ' ' '\n' | grep -qx "$g" && die "fw-agent is in group $g; remove it first"
  done
  return 0
}

mkd() { # mkd <path> <owner:group> <mode>
  mkdir -p "$1"; chown "$2" "$1"; chmod "$3" "$1"
}

directories() {
  local L=$1 f d
  cat > /etc/tmpfiles.d/fw.conf <<EOF
# Flywheel run directory (DS-01 6.1). Created at boot.
d /run/fw 0755 root root -
d /run/fw/tasks 2750 $L fw-sock -
d /run/fw/usage 1770 $L fw-sock -
EOF
  chmod 0644 /etc/tmpfiles.d/fw.conf
  systemd-tmpfiles --create /etc/tmpfiles.d/fw.conf
  mkd /var/lib/fw "$L:fw-sock" 0750
  mkd /var/lib/fw/mirrors "$L:fw-mirror" 2750
  mkd "$AGENT_HOME" root:fw-sock 0750
  for d in "${LOCKED_DIRS[@]}"; do mkd "$AGENT_HOME/$d" root:root 0755; done
  for f in "${STARTUP_FILES[@]}"; do touch "$AGENT_HOME/$f"; chown root:root "$AGENT_HOME/$f"; chmod 0644 "$AGENT_HOME/$f"; done
  mkd "$AGENT_HOME/.config/fw" fw-agent:fw-agent 0700
  mkd "$AGENT_HOME/.cache" fw-agent:fw-agent 0700
  mkd "$AGENT_HOME/work" fw-agent:fw-sock 0710
  mkd /var/lib/fw-publish fw-publish:fw-publish 0700
  mkd /var/lib/fw-approve fw-approve:fw-approve 0700
}

copy_binaries() { # <claude binary> <node binary>
  local claude=$1 node=$2 ver
  [ -f "$claude" ] && [ -f "$node" ] || die "claude or node binary not found"
  ver=$(basename "$claude")
  [[ $ver =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "claude path must end in its version, e.g. ~/.local/share/claude/versions/2.1.332"
  mkd "$FW_LIB" root:root 0755
  mkd "$FW_LIB/claude/$ver" root:root 0755
  install -o root -g root -m 0755 "$claude" "$FW_LIB/claude/$ver/claude"
  # check the root-owned copy, as an unprivileged user: never run a leader-writable binary as root
  runuser -u nobody -- "$FW_LIB/claude/$ver/claude" --version 2>/dev/null | grep -q "^$ver " \
    || { rm -rf "$FW_LIB/claude/$ver"; die "$claude --version does not report $ver"; }
  echo "claude $ver sha256 $(sha256sum "$FW_LIB/claude/$ver/claude" | cut -d' ' -f1): compare with the leader's copy if in doubt"
  mkd "$FW_LIB/toolchain/bin" root:root 0755
  install -o root -g root -m 0755 "$node" "$FW_LIB/toolchain/bin/node"
}

launcher() {
  mkd "$FW_LIB/launch" root:root 0755
  install -o root -g root -m 0644 "$SRC/tools/launch/fw-agent-launch.ts" "$FW_LIB/launch/fw-agent-launch.ts"
  echo '{"type":"module"}' > "$FW_LIB/launch/package.json"
  sha256sum "$FW_LIB/launch/fw-agent-launch.ts" | cut -d' ' -f1 > "$FW_LIB/launch/fw-agent-launch.sha256"
  cat > "$FW_LIB/fw-agent-launch" <<EOF
#!/bin/sh
exec $FW_LIB/toolchain/bin/node $FW_LIB/launch/fw-agent-launch.ts "\$@"
EOF
  chmod 0755 "$FW_LIB/fw-agent-launch"
}

policies() {
  local h h2
  h=$("$SRC/tools/install/policy-hash.sh" "$SRC/policies")
  rm -rf "$FW_LIB/policies/$h"
  mkd "$FW_LIB/policies" root:root 0755
  cp -r "$SRC/policies" "$FW_LIB/policies/$h"
  chown -R root:root "$FW_LIB/policies/$h"; chmod -R u=rwX,go=rX "$FW_LIB/policies/$h"
  h2=$("$SRC/tools/install/policy-hash.sh" "$FW_LIB/policies/$h")
  [ "$h" = "$h2" ] || die "deployed policy hash differs ($h2)"
  echo "policy $h"
}

sudo_rule() {
  local L=$1 t
  t=$(mktemp)
  # sudo-rs: env_reset is always on; NOSETENV stops "sudo VAR=x" for this command (W0-2 analysis)
  echo "$L ALL=(fw-agent) NOPASSWD: NOSETENV: $FW_LIB/fw-agent-launch" > "$t"
  visudo -c -f "$t" >/dev/null || { rm -f "$t"; die "sudoers rule did not parse"; }
  # 0444, not 0440: host-watch.sh runs as the leader and must be able to hash it (nothing secret in it)
  install -o root -g root -m 0444 "$t" /etc/sudoers.d/fw
  rm -f "$t"
  sudo -l -U "$L" 2>/dev/null | grep -q "NOPASSWD: $FW_LIB/fw-agent-launch" \
    || { chmod 0440 /etc/sudoers.d/fw; sudo -l -U "$L" | grep -q "$FW_LIB/fw-agent-launch" || die "sudo does not load /etc/sudoers.d/fw"
         echo "warning: sudo refused mode 0444; kept 0440, so host-watch cannot hash it" >&2; }
}

deny_schedulers() {
  local f
  for f in /etc/cron.deny /etc/at.deny; do
    touch "$f"; grep -qx fw-agent "$f" || echo fw-agent >> "$f"
  done
}

# check_allow_files [etc dir]: an allow file makes the deny file ignored, so only the users it lists may
# schedule. fw-agent must not be one. Runs before anything is created; the files' hashes go into the
# baseline, so a later change freezes (host-watch).
check_allow_files() {
  local f
  for f in "${1:-/etc}/cron.allow" "${1:-/etc}/at.allow"; do
    [ ! -e "$f" ] || ! grep -qx fw-agent "$f" || die "$f lists fw-agent; remove that line and install again"
  done
}

baseline() {
  # host-watch.sh compares these; a difference freezes execution (DS-01 9.1)
  local f=(/etc/sudoers.d/fw /etc/tmpfiles.d/fw.conf /etc/cron.deny /etc/at.deny) a
  # an allow file makes the deny file ignored: recorded if present, host-watch freezes if one appears
  for a in /etc/cron.allow /etc/at.allow; do [ ! -e "$a" ] || f+=("$a"); done
  for x in "${STARTUP_FILES[@]}"; do f+=("$AGENT_HOME/$x"); done
  find "$FW_LIB" -type f ! -name host-baseline.sha256 -print0 | sort -z | xargs -0 sha256sum > "$FW_LIB/host-baseline.sha256"
  sha256sum "${f[@]}" >> "$FW_LIB/host-baseline.sha256"
  chmod 0644 "$FW_LIB/host-baseline.sha256"
}

wsl_note() {
  grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null || return 0
  [ "$(stat -c %a /mnt/c 2>/dev/null)" = 777 ] && echo "note: /mnt/c is mode 777; fw-agent can reach it at the OS level. Only deny rules and the sandbox block it (R-27)." >&2
  return 0
}

cmd_install() {
  need_root
  local L
  L=$(leader)
  [ $# = 2 ] || die "usage: install <claude binary> <node binary>"
  check_allow_files
  users_and_groups "$L"
  directories "$L"
  copy_binaries "$1" "$2"
  launcher
  policies
  sudo_rule "$L"
  loginctl enable-linger fw-agent
  deny_schedulers
  baseline
  wsl_note
  # the leader's home is protected only by OS permissions (U-01): others must not enter it
  [ $(( 0$(stat -c %a "$(getent passwd "$L" | cut -d: -f6)") & 1 )) = 0 ] \
    || echo "warning: the leader's home lets other users enter it (mode o+x); fw-agent can read its world-readable files. Run: chmod o-rwx ~" >&2
  echo "installed. Open a new terminal so $L gets the new groups (fw-sock, fw-mirror, fw-approval, fw-exec)."
}

cmd_token() {
  need_root
  local t
  if [ -t 0 ]; then IFS= read -rs -p "paste the setup-token value: " t || true; echo; else IFS= read -r t || true; fi
  [[ $t =~ ^sk-ant-oat01-[A-Za-z0-9_-]{20,}$ ]] || die "stdin is not a claude setup-token value (sk-ant-oat01-...)"
  [ -d "$AGENT_HOME/.config/fw" ] || die "run install first"
  # written as fw-agent, not root: the folder is fw-agent's, and root writing there would follow a symlink
  # fw-agent planted (e.g. oauth-token.new -> /etc/ld.so.preload). The token goes through stdin, not argv.
  printf '%s\n' "$t" | runuser -u fw-agent -- sh -c 'umask 077; cd "$1" && rm -f oauth-token.new && cat > oauth-token.new && mv -f oauth-token.new oauth-token' sh "$AGENT_HOME/.config/fw" \
    || die "could not write the token as fw-agent"
  echo "token saved for fw-agent (${#t} characters)"
}

cmd_uninstall() {
  need_root
  local u g f
  loginctl disable-linger fw-agent 2>/dev/null || true
  for u in "${USERS[@]}"; do pkill -KILL -u "$u" 2>/dev/null || true; done
  for u in "${USERS[@]}"; do getent passwd "$u" >/dev/null && userdel "$u"; done
  for g in "${GROUPS_[@]}" "${USERS[@]}"; do getent group "$g" >/dev/null && groupdel "$g"; done
  rm -rf "$FW_LIB" /var/lib/fw /var/lib/fw-agent /var/lib/fw-publish /var/lib/fw-approve /run/fw \
    /etc/sudoers.d/fw /etc/tmpfiles.d/fw.conf
  for f in /etc/cron.deny /etc/at.deny; do [ -f "$f" ] && sed -i '/^fw-agent$/d' "$f"; done
  echo "uninstalled"
}

# sourced (install-check.sh I-08 calls check_allow_files): define the functions only
[[ ${BASH_SOURCE[0]} == "$0" ]] || return 0

case ${1:-} in
  install) shift; cmd_install "$@" ;;
  token) cmd_token ;;
  uninstall) cmd_uninstall ;;
  *) die "usage: linux.sh install <claude binary> <node binary> | token | uninstall" ;;
esac

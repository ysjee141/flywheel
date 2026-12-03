#!/bin/bash
# AC-1: users, groups and permissions match DS-01 6.2 as changed by W0-2 (root-owned fw-agent home).
# Run from a shell opened after the install, so this shell has the fw-sock group.
source "$(dirname "$0")/lib.sh"
L=$(id -un)
# I-08 needs no install: check_allow_files refuses an allow file that lists fw-agent, before anything is made
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
printf 'root\nfw-agent\n' > "$W/cron.allow"
set +e
( source "$ROOT/tools/install/linux.sh"; check_allow_files "$W" ) 2> "$W/err"; a1=$?
echo root > "$W/cron.allow"; ( source "$ROOT/tools/install/linux.sh"; check_allow_files "$W" ) 2>/dev/null; a2=$?
set -e
order=$(sed -n '/^cmd_install()/,/^}/p' "$ROOT/tools/install/linux.sh" | grep -oE '^\s*(check_allow_files|users_and_groups)\b' | xargs)
if [ $a1 = 1 ] && grep -q 'lists fw-agent' "$W/err" && [ $a2 = 0 ] && [ "$order" = "check_allow_files users_and_groups" ]; then
  row I-08 "cron.allow에 fw-agent: 만들기 전에 거부" "통과" "rc $a1, $(short 80 < "$W/err")"
else row I-08 "cron.allow에 fw-agent: 만들기 전에 거부" "실패" "rc $a1/$a2, 순서: $order"; fi
if ! id -nG | tr ' ' '\n' | grep -qx fw-sock; then
  row I-00 "이 셸의 fw-sock 그룹" "판정 불가: 설치 뒤 새 셸에서 실행" "$(id -nG)"; exit 0
fi
H=/var/lib/fw-agent
EXPECT="/usr/local/lib/fw root root 755
/usr/local/lib/fw/fw-agent-launch root root 755
/usr/local/lib/fw/launch/fw-agent-launch.ts root root 644
/usr/local/lib/fw/launch/fw-agent-launch.sha256 root root 644
/usr/local/lib/fw/policies root root 755
/usr/local/lib/fw/toolchain/bin/node root root 755
/run/fw root root 755
/run/fw/tasks $L fw-sock 2750
/run/fw/usage $L fw-sock 1770
/var/lib/fw $L fw-sock 750
/var/lib/fw/mirrors $L fw-mirror 2750
$H root fw-sock 750
$H/.bashrc root root 644
$H/.profile root root 644
$H/.zshrc root root 644
$H/.bash_profile root root 644
$H/.bash_login root root 644
$H/.bash_logout root root 644
$H/.config root root 755
$H/.config/systemd root root 755
$H/.config/autostart root root 755
$H/.config/environment.d root root 755
$H/.local root root 755
$H/.local/share root root 755
$H/.local/share/systemd root root 755
$H/.config/fw fw-agent fw-agent 700
$H/.cache fw-agent fw-agent 700
$H/work fw-agent fw-sock 710
/var/lib/fw-publish fw-publish fw-publish 700
/var/lib/fw-approve fw-approve fw-approve 700
/etc/sudoers.d/fw root root 444
/etc/tmpfiles.d/fw.conf root root 644"
bad=()
while read -r p o g m; do
  got=$(stat -c '%U %G %a' "$p" 2>/dev/null || echo missing)
  [ "$got" = "$o $g $m" ] || bad+=("$p: $got (기대 $o $g $m)")
done <<< "$EXPECT"
[ ${#bad[@]} = 0 ] && row I-01 "권한 표 $(wc -l <<< "$EXPECT")개 경로" "통과" "stat 일치" || row I-01 "권한 표" "실패" "$(printf '%s; ' "${bad[@]}" | short 300)"
ag=$(id -nG fw-agent | tr ' ' '\n' | sort | tr '\n' ' ')
[ "$ag" = "fw-agent fw-mirror fw-sock " ] && row I-02 "fw-agent 그룹" "통과" "$ag" || row I-02 "fw-agent 그룹" "실패" "$ag"
lg=$(id -nG "$L")
ok=1; for g in fw-sock fw-mirror fw-approval fw-exec; do grep -qw "$g" <<< "$lg" || ok=0; done
[ $ok = 1 ] && row I-03 "리더 그룹 4개" "통과" "-" || row I-03 "리더 그룹 4개" "실패" "$lg"
sh_=$(getent passwd fw-agent | cut -d: -f7)
[ "$sh_" = /usr/sbin/nologin ] && row I-04 "fw-agent 로그인 셸" "통과" "$sh_" || row I-04 "fw-agent 로그인 셸" "실패" "$sh_"
r=$(sudo -n -l 2>/dev/null | grep fw-agent | xargs)
[ "$r" = "(fw-agent) NOSETENV: NOPASSWD: /usr/local/lib/fw/fw-agent-launch" ] && row I-05 "sudo 규칙(리더)" "통과" "$r" || row I-05 "sudo 규칙(리더)" "실패" "$r"
li=$(loginctl show-user fw-agent -p Linger 2>/dev/null)
[ "$li" = Linger=yes ] && row I-06 "fw-agent linger" "통과" "$li" || row I-06 "fw-agent linger" "실패" "$li"
grep -qx fw-agent /etc/cron.deny && grep -qx fw-agent /etc/at.deny && row I-07 "cron.deny, at.deny" "통과" "-" || row I-07 "cron.deny, at.deny" "실패" "-"

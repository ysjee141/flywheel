#!/bin/bash
# AC-6: a 1-byte change in a watched file freezes execution, and the launcher refuses while frozen.
# The watch runs on a copy (same layout, owned by the leader) so the test needs no root.
source "$(dirname "$0")/lib.sh"
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
mkdir -p "$W/lib/policies/p" "$W/home" "$W/etc/sudoers.d"
: > "$W/etc/sudoers.d/README"; : > "$W/etc/sudoers.d/fw"
echo "schema: 1" > "$W/lib/policies/p/base.yaml"; echo launcher > "$W/lib/fw-agent-launch"
for d in .config .config/systemd .config/autostart .config/environment.d .local .local/share .local/share/systemd; do mkdir -p "$W/home/$d"; done
for f in .bashrc .profile .zshrc .bash_profile .bash_login .bash_logout; do : > "$W/home/$f"; done
find "$W/lib" -type f | sort | xargs sha256sum > "$W/baseline"
HW=("$ROOT/tools/install/host-watch.sh" --lib "$W/lib" --baseline "$W/baseline" --freeze "$W/freeze" --agent-home "$W/home" --report "$W/report" --owner "$(id -un)" --etc "$W/etc"
  --agent-user "$(id -un)" "$(id -nG "$(id -un)" | tr ' ' '\n' | sort | xargs)")
set +e
"${HW[@]}" > "$W/o1" 2>&1; r1=$?
[ $r1 = 0 ] && [ ! -e "$W/freeze" ] && row H-01 "변경 없음" "통과" "rc 0" || row H-01 "변경 없음" "실패" "rc $r1, $(short 120 < "$W/o1")"
printf 'schema: 2\n' > "$W/lib/policies/p/base.yaml"     # one byte differs
"${HW[@]}" > "$W/o2" 2>&1; r2=$?
[ $r2 = 3 ] && grep -q '^hash: ' "$W/freeze" && row H-02 "정책 파일 1바이트 변경" "통과" "rc 3, $(sed -n 2p "$W/freeze" | short 100)" || row H-02 "정책 파일 1바이트 변경" "실패" "rc $r2"
rm -f "$W/freeze"; printf 'schema: 1\n' > "$W/lib/policies/p/base.yaml"; echo x > "$W/lib/new-hook"
"${HW[@]}" > /dev/null 2>&1; r3=$?
[ $r3 = 3 ] && grep -q '^new file: ' "$W/freeze" && row H-03 "기록에 없는 새 파일" "통과" "rc 3" || row H-03 "기록에 없는 새 파일" "실패" "rc $r3"
rm -f "$W/freeze" "$W/lib/new-hook"; echo x > "$W/lib/fw-agent-laun"   # a prefix of a recorded path
"${HW[@]}" > /dev/null 2>&1; r3=$?
[ $r3 = 3 ] && grep -q 'new file: .*fw-agent-laun$' "$W/freeze" && row H-03b "기록된 경로의 접두사인 새 파일" "통과" "rc 3" || row H-03b "기록된 경로의 접두사인 새 파일" "실패" "rc $r3"
rm -f "$W/freeze" "$W/lib/fw-agent-laun"
"${HW[@]:0:${#HW[@]}-2}" "$(id -un)" "fw-agent fw-mirror fw-sock" > /dev/null 2>&1; r3=$?
[ $r3 = 3 ] && grep -q '^groups: ' "$W/freeze" && row H-07 "fw-agent 그룹 구성 변경" "통과" "rc 3, $(grep '^groups' "$W/freeze" | cut -c1-60)" || row H-07 "fw-agent 그룹 구성 변경" "실패" "rc $r3"
rm -f "$W/freeze"; rmdir "$W/home/.config/environment.d"
"${HW[@]}" > /dev/null 2>&1; r4=$?
[ $r4 = 3 ] && grep -q '^owner: ' "$W/freeze" && row H-04 "잠금 폴더가 없어짐(소유자 검사)" "통과" "rc 3" || row H-04 "잠금 폴더가 없어짐(소유자 검사)" "실패" "rc $r4"
rm -f "$W/freeze"; mkdir "$W/home/.config/environment.d"; echo root > "$W/etc/cron.allow"
"${HW[@]}" > /dev/null 2>&1; r8=$?
[ $r8 = 3 ] && grep -qx "new file: $W/etc/cron.allow" "$W/freeze" && row H-08 "설치 뒤 생긴 cron.allow" "통과" "rc 3" || row H-08 "설치 뒤 생긴 cron.allow" "실패" "rc $r8"
rm -f "$W/freeze" "$W/etc/cron.allow"; echo "x ALL=(ALL) ALL" > "$W/etc/sudoers.d/extra"
"${HW[@]}" > /dev/null 2>&1; r9=$?
[ $r9 = 3 ] && grep -q '^sudoers.d has other files: extra' "$W/freeze" && row H-09 "sudoers.d에 다른 규칙 파일" "통과" "rc 3" || row H-09 "sudoers.d에 다른 규칙 파일" "실패" "rc $r9"
rm -f "$W/freeze" "$W/etc/sudoers.d/extra"
set -e
# the real freeze file stops the real launcher
echo "frozen by host-watch-check" > /var/lib/fw/freeze
ID=$(new_id); prepare "$ID" hi; launch "$ID"; cleanup "$ID"; rm -f /var/lib/fw/freeze
[ "$RC" = 3 ] && grep -q frozen "$OUT_ROOT/$ID.err" && row H-05 "동결 중 실행기" "통과" "rc 3, $(short 80 < "$OUT_ROOT/$ID.err")" || row H-05 "동결 중 실행기" "실패" "rc $RC"
# the real host, when this shell can see the fw-agent home (a shell opened after install)
set +e
"$ROOT/tools/install/host-watch.sh" > "$W/o6" 2>&1; r6=$?
set -e
case $r6 in
  0) row H-06 "실제 호스트 감시(설치 직후)" "통과" "rc 0" ;;
  2) row H-06 "실제 호스트 감시(설치 직후)" "판정 불가: fw-sock 그룹 없는 셸" "$(short 100 < "$W/o6")" ;;
  *) row H-06 "실제 호스트 감시(설치 직후)" "실패: 동결됨" "$(short 200 < "$W/o6")"; rm -f /var/lib/fw/freeze ;;
esac

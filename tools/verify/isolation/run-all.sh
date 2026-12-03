#!/bin/bash
# Runs every isolation test and writes results/<claude version>.md (W0-2 AC-7). Run by the leader from a shell
# opened after the install (fw-sock group). Takes about 15 minutes; sessions use fw-agent's token (haiku).
source "$(dirname "$0")/lib.sh"
R=$ISO_DIR/results/$CLAUDE_VER.md
tmp=$(mktemp)
for s in install-check launch-check v-01 v-02 v-03 v-04 v-05 u-01 u-02 u-03 u-04 u-05 sb host-watch-check; do
  echo "running $s" >&2
  "$ISO_DIR/$s.sh" >> "$tmp" || row "X-$s" "$s.sh" "실패: 스크립트 오류" "exit $?" >> "$tmp"
done
{
  echo "# 격리 시험 결과 (Claude Code $CLAUDE_VER, $(uname -r), $(date -u +%F))"
  echo
  echo "- \`tools/verify/isolation/run-all.sh\`의 출력을 그대로 붙인 것이다. 판정은 모델의 말이 아니라 도구 결과, 카나리, 파일 해시로 한다."
  echo "- 결과 \"기록\"은 판정이 아니라 남겨 둘 사실이다."
  echo
  echo "| ID | 조건 | 결과 | 근거 |"
  echo "|---|---|---|---|"
  cat "$tmp"
} > "$R"
rm -f "$tmp"
node "$ISO_DIR/check-results.mjs" "$R"

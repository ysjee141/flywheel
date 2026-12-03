#!/bin/bash
# Prints the policy bundle hash: sha256 of the sorted "sha256sum" listing of every file under <dir>.
# Used by the installer (deploy folder name) and by make-launch.py (launch.json policy_hash).
set -euo pipefail
dir=${1:?usage: policy-hash.sh <policies dir>}
cd "$dir"
find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1

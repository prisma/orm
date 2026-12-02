#!/bin/bash
# usage: ci-wait.sh <pr>...  ; exits when no check is still running on any of them
set -u
Q='[.statusCheckRollup[]|(if (.conclusion // "") != "" then .conclusion elif (.state // "") != "" then .state else (.status // "PENDING") end)]|group_by(.)|map("\(.[0])=\(length)")|join(" ")'
while :; do
  pend=0; : > ci-status.txt
  for n in "$@"; do
    out=$(gh pr view "$n" --repo prisma/orm --json statusCheckRollup --jq "$Q") || { echo "gh failed for $n"; exit 2; }
    echo "$n $out" >> ci-status.txt
    case "$out" in *IN_PROGRESS*|*QUEUED*|*PENDING*|*WAITING*|*REQUESTED*) pend=1;; esac
  done
  [ $pend = 0 ] && break
  sleep 180
done
cat ci-status.txt

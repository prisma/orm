#!/bin/bash
set -u
while true; do
  out=$(gh pr view 31295 --repo prisma/orm --json state,reviewDecision 2>&1) || { echo "gh failed: $out"; exit 2; }
  state=$(echo "$out" | jq -r .state); rev=$(echo "$out" | jq -r .reviewDecision)
  if [ "$state" != "OPEN" ]; then echo "PR $state"; exit 0; fi
  if [ "$rev" = "APPROVED" ]; then echo "PR approved"; exit 0; fi
  sleep 300
done

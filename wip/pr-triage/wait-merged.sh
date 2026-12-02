#!/bin/bash
# usage: wait-merged.sh <pr> ; exits when the PR merges, closes, or leaves the merge queue
set -u
while :; do
  out=$(gh api graphql -f query="{repository(owner:\"prisma\",name:\"orm\"){pullRequest(number:$1){state mergeQueueEntry{state}}}}" --jq '.data.repository.pullRequest|"\(.state) \(.mergeQueueEntry.state // "none")"') || { echo "gh failed"; exit 2; }
  case "$out" in MERGED*|CLOSED*|"OPEN none") echo "$1 $out"; exit 0;; esac
  sleep 120
done

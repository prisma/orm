#!/bin/bash
# usage: approve-head.sh <pr>...  ; approves CI runs waiting on each PR's current head
set -u
for n in "$@"; do
  s=$(gh pr view "$n" --repo prisma/orm --json headRefOid --jq .headRefOid)
  for id in $(gh api "repos/prisma/orm/actions/runs?head_sha=${s}" --jq '.workflow_runs[]|select(.conclusion=="action_required")|.id'); do
    gh api -X POST "repos/prisma/orm/actions/runs/${id}/approve" --silent && echo "${n} ${s:0:8} ${id} ok"
  done
done | tee -a approve.log

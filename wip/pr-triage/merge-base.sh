#!/bin/bash
# usage: merge-base.sh <pr> <owner> <branch> <base>
set -euo pipefail
pr=$1; owner=$2; branch=$3; base=$4
git fetch -q origin "pull/$pr/head" "$base"
head=$(git rev-parse FETCH_HEAD)
basesha=$(git rev-parse "origin/$base")
if git merge-base --is-ancestor "$basesha" "$head"; then echo "$pr already up to date"; exit 0; fi
tree=$(git merge-tree --write-tree "$head" "$basesha") || { echo "$pr CONFLICT"; echo "$tree"; exit 3; }
msg="Merge branch '$base' into $branch

Signed-off-by: willbot <w.a.madden+machine@gmail.com>
Signed-off-by: Will Madden <madden@prisma.io>"
commit=$(git commit-tree "$tree" -p "$head" -p "$basesha" -m "$msg")
git push "git@github-wmadden-electric:$owner.git" "$commit:refs/heads/$branch"
echo "$pr pushed $commit (was $head)"

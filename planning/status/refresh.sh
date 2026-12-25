#!/usr/bin/env bash
# Precheck of the Orca automation "MongoDB GA status page". It always fails, so that no agent starts.
cd "$(dirname "$0")/../.." || exit 1
mkdir -p wip/drive/mongodb-ga
python3 planning/status/update.py >> wip/drive/mongodb-ga/status-news.log 2>&1
exit 1

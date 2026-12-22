#!/bin/sh
hash=$(prisma db migrate --json | jq -r .markerHash)
prisma db verify --json | grep -q 'CONTRACT.MARKER_MISSING' && echo "not signed"

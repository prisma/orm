#!/bin/sh
hash=$(prisma db migrate --json | jq -r .signatureHash)
prisma db verify --json | grep -q 'CONTRACT.SIGNATURE_MISSING' && echo "not signed"

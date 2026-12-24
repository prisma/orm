W=/home/dev/orca/workspaces/orm/missing-migration-error
export DO_NOT_TRACK=1 PRISMA_NEXT_DISABLE_TELEMETRY=1
P() { node $W/test/prisma-bin/bin/prisma.mjs "$@" 2>&1; }
M8() { podman exec inv-mongo8 mongosh --quiet "mongodb://localhost:27017/$1" --eval "$2"; }
M7() { podman exec inv-mongo7 mongosh --quiet "mongodb://localhost:27017/$1" --eval "$2"; }

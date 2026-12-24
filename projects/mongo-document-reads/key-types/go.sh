# From the root of the repository: bash projects/mongo-document-reads/key-types/go.sh
set -eu
here=projects/mongo-document-reads/key-types; name=mongo-key-types
trap 'for c in $name-p6 $name; do podman rm -f -v $c >/dev/null 2>&1 || true; done' EXIT
podman run -d --rm --name $name docker.io/library/mongo:8 --replSet rs0 --bind_ip_all >/dev/null
until podman exec $name mongosh --quiet --eval 'try { rs.status().ok } catch { rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] }).ok }' >/dev/null 2>&1; do sleep 1; done
sleep 3
podman run -d --rm --name $name-p6 --network container:$name -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 -e DATABASE_URL='mongodb://127.0.0.1:27017/r6?directConnection=true' docker.io/library/node:24 sleep 900 >/dev/null
podman exec $name-p6 mkdir /w
podman cp $here/run.js $name-p6:/w/; podman cp $here/schema.prisma $name-p6:/w/
echo '{"name":"w","private":true,"packageManager":"pnpm@10.27.0","pnpm":{"onlyBuiltDependencies":["prisma","@prisma/engines","@prisma/client"]}}' | podman exec -i $name-p6 sh -c 'cat > /w/package.json'
podman exec -w /w $name-p6 sh -c 'corepack enable pnpm && pnpm add prisma@6.19.3 @prisma/client@6.19.3 mongodb@6 >/dev/null 2>&1 && pnpm exec prisma generate --schema schema.prisma >/dev/null 2>&1'
podman exec -w /w $name-p6 node run.js

corepack enable pnpm; export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir /w; cd /w; cp /in/* .
echo '{"name":"w","private":true,"packageManager":"pnpm@10.27.0","pnpm":{"onlyBuiltDependencies":["prisma","@prisma/engines","@prisma/client"]}}' > package.json
pnpm add prisma@6.19.3 @prisma/client@6.19.3 mongodb@6 bson@6 2>&1 | tail -3
export DATABASE_URL="mongodb://127.0.0.1:27017/r6?directConnection=true"
for f in *.prisma; do echo "=== $f"; pnpm exec prisma validate --schema $f 2>&1 | grep -v "^Prisma schema loaded\|^Environment\|^$" | tail -22; done
echo "=== PUSH"; pnpm exec prisma db push --schema main.prisma 2>&1 | tail -30; node run.js

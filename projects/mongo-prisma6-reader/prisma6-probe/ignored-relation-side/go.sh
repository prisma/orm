corepack enable pnpm; export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir /w; cd /w; cp /in/* .
echo '{"name":"w","private":true,"packageManager":"pnpm@10.27.0","pnpm":{"onlyBuiltDependencies":["prisma","@prisma/engines","@prisma/client"]}}' > package.json
pnpm add prisma@6.19.3 @prisma/client@6.19.3 mongodb@6 2>&1 | tail -3
export DATABASE_URL="mongodb://127.0.0.1:27017/r6?directConnection=true"

echo "=== validate"; pnpm exec prisma validate --schema main.prisma 2>&1 | grep -v "^$"
echo "=== push"; pnpm exec prisma db push --schema main.prisma 2>&1 | grep -v "^$"
echo "=== run"; node run.js

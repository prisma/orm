corepack enable pnpm; export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir /w; cd /w; cp /in/* .
echo '{"name":"w","private":true,"packageManager":"pnpm@10.27.0","pnpm":{"onlyBuiltDependencies":["prisma","@prisma/engines","@prisma/client"]}}' > package.json
pnpm add prisma@6.19.3 @prisma/client@6.19.3 2>&1 | tail -3
export DATABASE_URL="mongodb://127.0.0.1:${PORT}/r6?directConnection=true"
pnpm exec prisma validate --schema self.prisma 2>&1 | tail -25
pnpm exec prisma db push --schema push.prisma 2>&1 | tail -15; node run.js

corepack enable pnpm; export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir /w; cd /w; cp /in/* .
echo '{"name":"w","private":true,"packageManager":"pnpm@10.27.0","pnpm":{"onlyBuiltDependencies":["prisma","@prisma/engines","@prisma/client"]}}' > package.json
pnpm add prisma@6.19.3 @prisma/client@6.19.3 mongodb@6 2>&1 | tail -1
export DATABASE_URL="mongodb://127.0.0.1:27017/r6?directConnection=true"
for v in required optional; do pnpm exec prisma generate --schema $v.prisma 2>&1 | grep -i "error\|Generated"; done
node run.js
echo "=== the relation's type in each generated client"
grep -n "author: Prisma.\$AuthorPayload" required/index.d.ts optional/index.d.ts

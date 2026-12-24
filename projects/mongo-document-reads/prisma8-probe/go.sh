corepack enable pnpm; export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir /w; cd /w; cp /in/*.ts .
echo '{"name":"w","private":true,"type":"module","packageManager":"pnpm@10.27.0"}' > package.json
pnpm add @prisma/orm-mongo@8.0.1-ea.0 mongodb@7 2>&1 | tail -3
node run.ts

// Seeds 1,000,000 documents of 20 fields that all lack one, runs find-unreadable-documents.ts over them and samples its peak memory. After a build, from the root: node projects/mongo-document-reads/script-cost/run.mjs
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const req = createRequire(`${root}/packages/3-targets/mongo/9-facade/package.json`);
const load = (n) => import(pathToFileURL(req.resolve(n)).href);
const { MongoMemoryReplSet } = await load('mongodb-memory-server');
const { MongoClient } = await load('mongodb');
const f = (n) =>
  import(pathToFileURL(`${root}/packages/3-targets/mongo/9-facade/dist/${n}.mjs`).href);
const { defineContract, field, model, type } = await f('contract-builder');
const { mongoTargetDescriptor } = await load('@internal/target-mongo/control');
const names = Array.from({ length: 19 }, (_, i) => `f${i}`);
const contract = defineContract({
  models: {
    Row: model('Row', {
      collection: 'rows',
      fields: {
        _id: field.scalar(type.ObjectId()),
        ...Object.fromEntries([...names, 'added'].map((n) => [n, field.scalar(type.String())])),
      },
    }),
  },
});
writeFileSync(
  `${root}/wip/million.json`,
  JSON.stringify(mongoTargetDescriptor.contractSerializer.serializeContract(contract)),
);
const total = Number(process.argv[2] ?? 1_000_000);
const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
const client = await new MongoClient(rs.getUri()).connect();
const rows = client.db('million').collection('rows');
for (let i = 0; i < total; i += 20_000)
  await rows.insertMany(
    Array.from({ length: Math.min(20_000, total - i) }, () =>
      Object.fromEntries(names.map((n) => [n, 'value'])),
    ),
    { ordered: false },
  );
await client.close();
const uri = rs.getUri('million');
const started = performance.now();
const child = spawn(
  process.execPath,
  [
    `${root}/skills/prisma-8/references/scripts/find-unreadable-documents.ts`,
    `${root}/wip/million.json`,
  ],
  {
    cwd: `${root}/examples/mongo-demo`,
    env: { ...process.env, DATABASE_URL: uri },
    stdio: ['ignore', 'inherit', 'inherit'],
  },
);
let peak = '';
const timer = setInterval(() => {
  try {
    peak = /VmHWM:\s+(.*)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1] ?? peak;
  } catch {}
}, 500);
const status = await new Promise((r) => child.on('close', r));
clearInterval(timer);
console.log(
  `${total} documents: ${((performance.now() - started) / 1000).toFixed(0)} s, peak memory ${peak}, exit ${status}`,
);
await rs.stop();

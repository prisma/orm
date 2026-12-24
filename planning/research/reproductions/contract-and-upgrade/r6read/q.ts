import mongo from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/runtime.mjs';
import { readFileSync } from 'node:fs';
const contract = JSON.parse(readFileSync('out/contract.json','utf8'));
const db = mongo({ contract, url: process.env.URL });
const rows = await db.orm.Doc.all(); console.log(rows);
console.log(await db.orm.Doc.create({ n: 5, n32: 6, big: 7n, f: 8, j: {a:1}, addr: {city:'y'}, list: [1], flag: true }));
for (const w of [{list: []},{opt: null}, {f: 4}]) console.log(w, (await db.orm.Doc.where(w).all()).length);
await db.close();

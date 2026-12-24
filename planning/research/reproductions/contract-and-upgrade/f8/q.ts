import mongo from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/runtime.mjs';
import { readFileSync } from 'node:fs';
const contract = JSON.parse(readFileSync('out/contract.json','utf8'));
const db = mongo({ contract, url: process.env.URL });
for (const d of [{f:1.5,n:1,list:[1.5]},{f:8,n:1,list:[1.5]},{f:1.5,n:1,list:[2]},{f:1.5,n:1,list:[],addr:{lat:3,labels:[]}}]) {
 try { console.log('ok', await db.orm.Doc.create(d)); } catch (e) { console.log('FAIL', JSON.stringify(d), e.code, e.message); } }
try { await db.orm.Doc.where({n:1}).updateFirst(d=>[d.f.inc(1)]); console.log(await db.orm.Doc.all()) } catch(e){console.log('FAIL inc',e.message)}
await db.close();

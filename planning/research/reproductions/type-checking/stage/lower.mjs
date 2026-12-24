const R='/home/dev/orca/workspaces/orm/old-records-backslashes/packages/9-public/@prisma/';
const S=await import(R+'orm-mongo/dist/static.mjs');const fs=await import('node:fs');
const c=S.contractFromJson(JSON.parse(fs.readFileSync('contract.json')));const q=S.default({contract:c}).query;
const {createMongoAdapter}=await import(R+'orm-target-mongo/dist/adapter/index.mjs').catch(()=>import(R+'orm-target-mongo/dist/adapter.mjs'));
const a=createMongoAdapter();
for(const [n,p] of [['set',q.from('deals').match(f=>f.amount.eq('1')).updateMany(f=>[f.stage.set('lost')])],['unset',q.from('deals').match(f=>f.amount.eq('1')).updateMany(f=>[f.stage.unset()])]]){
try{console.log(n,JSON.stringify(await a.lower(p,{})))}catch(e){console.log(n,'ERR',e.name,e.message)}}

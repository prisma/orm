const P='/home/dev/orca/workspaces/orm/old-records-backslashes/packages/9-public/@prisma/orm-mongo/dist/';
const mongoStatic=(await import(P+'static.mjs')); const fs=await import('node:fs');
const c=mongoStatic.contractFromJson(JSON.parse(fs.readFileSync('contract.json')));const q=mongoStatic.default({contract:c}).query;
try{console.log(JSON.stringify(q.from('deals').match(f=>f.stage.eq('won')).build().command))}catch(e){console.log('ERR',e.name,e.message)}
try{console.log(JSON.stringify(q.from('deals').match(f=>f.amount.eq('1')).updateMany(f=>[f.stage.set('lost')]).command))}catch(e){console.log('ERR',e.name,e.message)}
try{console.log(JSON.stringify(q.from('deals').match(f=>f.rawPath('stage').eq('won')).build().command))}catch(e){console.log('ERR',e.name,e.message)}

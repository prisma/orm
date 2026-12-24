// The include as TML-4378 sends it: localField and foreignField with conditions in a pipeline.
print('SERVER',db.version());
const N=5000,oid=i=>ObjectId(String(i).padStart(24,'0')),zero=ObjectId('0'.repeat(24));
const mk=(n,k,o)=>{const c=db.getCollection(n);c.drop();c.insertMany([...Array(N).keys()].map(i=>({a:i%10==9?null:oid(i),kind:i%2?'A':'B'})));if(k)c.createIndex(k,o||{});return n};
const u=db.users;u.drop();u.insertMany([...Array(20).keys()].map(i=>({_id:oid(i),k:i==5?null:oid(i)})));
const nn={$match:{a:{$ne:null}}},va={$match:{kind:'A'}},l1={$limit:1};
const look=(n,l,pipeline)=>{const pipe=[{$lookup:{from:n,localField:l,foreignField:'a',pipeline,as:'r'}}];const e=JSON.stringify(u.explain('executionStats').aggregate(pipe),(k,v)=>v&&v.constructor&&v.constructor.name==='Long'?Number(v):v);return 'docs '+Math.max(...[...e.matchAll(/"totalDocsExamined":(\d+)/g)].map(m=>+m[1]))+' ix '+(e.match(/"indexesUsed":(\[[^\]]*\])/)||[])[1]+' rows '+u.aggregate(pipe).toArray().reduce((s,d)=>s+d.r.length,0)};
const kinds={none:[],full:[{a:1}],'optional unique':[{a:1},{unique:false,partialFilterExpression:{a:{$gte:zero}}}],'variant scoped':[{a:1},{partialFilterExpression:{kind:'A'}}],'variant scoped, optional':[{a:1},{partialFilterExpression:{a:{$gte:zero},kind:'A'}}]};
for(const [name,ix] of Object.entries(kinds)){const n=mk('t',...ix);
 print(name.padEnd(26),'| not null:',look(n,'_id',[nn,l1]),'| parent key may be null:',look(n,'k',[nn,l1]),'| variant:',look(n,'_id',[va]),'| variant, not null:',look(n,'_id',[va,nn]));}

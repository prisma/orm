print('SERVER',db.version());
const t=f=>{try{f();return 'accepted'}catch(e){return 'REFUSED '+e.message.slice(0,90)}};
const c=db.e;const oid='64b000000000000000000001';
for(const [n,v] of Object.entries({'{$oid}':{$oid:oid},'{$eq:{$oid}}':{$eq:{$oid:oid}},'{$gte:{$oid}}':{$gte:{$oid:oid}},'{$gte:{$date}}':{$gte:{$date:'2020-01-01T00:00:00Z'}},'{$gte:{$numberDouble}}':{$gte:{$numberDouble:'-Infinity'}},'{$in:[{$oid}]}':{$in:[{$oid:oid}]}})){c.drop();print('partial filter',n.padEnd(24),t(()=>c.createIndex({a:1},{name:'x',partialFilterExpression:{a:JSON.parse(JSON.stringify(v))}})))}
const ix=(col,q,o)=>{let k=col.find(q);if(o)k=k.collation(o);return (JSON.stringify(k.explain().queryPlanner.winningPlan).match(/"indexName":"([^"]+)"/)||[,'none'])[1]};
const ins=(col,d)=>{try{col.insertOne(d);return 'ok'}catch(e){return 'refused'}};
const en={locale:'en',strength:2};const f={email:{$gte:''}};
db.k1.drop();db.createCollection('k1',{collation:en});db.k1.createIndex({email:1},{unique:true,name:'u',partialFilterExpression:f});
print('collection default collation: insert a,A,null,null',ins(db.k1,{email:'a'}),ins(db.k1,{email:'A'}),ins(db.k1,{email:null}),ins(db.k1,{email:null}),'| where uses',ix(db.k1,{email:'a'}));
db.k2.drop();db.k2.createIndex({email:1},{unique:true,name:'u',partialFilterExpression:f,collation:en});
print('index collation             : insert a,A,null,null',ins(db.k2,{email:'a'}),ins(db.k2,{email:'A'}),ins(db.k2,{email:null}),ins(db.k2,{email:null}),'| where uses',ix(db.k2,{email:'a'}),'| with collation',ix(db.k2,{email:'a'},en));

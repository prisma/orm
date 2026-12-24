import { createRequire } from 'node:module';
const require = createRequire(process.env.DRIVER_PKG ?? new URL('../../../../packages/3-targets/mongo/3-driver/package.json', import.meta.url));
const { MongoClient, ObjectId, Binary } = require('mongodb');
const uri='mongodb://127.0.0.1:27983/?directConnection=true';
const c=new MongoClient(uri); await c.connect();
try{await c.db('admin').command({replSetInitiate:{_id:'rs',members:[{_id:0,host:'127.0.0.1:27983'}]}});}catch(e){console.log(e.message)}
await new Promise(r=>setTimeout(r,3000));
const db=c.db('s');
const log=(n,v)=>console.log(n, JSON.stringify(v));
// upsert marker
const M='__ins';
const ins={$ne:[{$type:'$'+M},'missing']};
const pipe=[{$addFields:{v:{$cond:[ins,'created','updated']},[M]:'$$REMOVE'}}];
const up=(f)=>db.collection('u').findOneAndUpdate({$and:[f,{[M]:null}]},pipe,{upsert:true,returnDocument:'after'});
log('insert', await up({_id:1})); await db.collection('u').insertOne({_id:2});
log('bare match', await up({_id:2})); log('again', await up({_id:1}));
let dup=0; for(let i=0;i<200;i++){ const r=await Promise.allSettled([1,2,3,4].map(()=>up({_id:'r'+i}))); dup+=r.filter(x=>x.status==='rejected'&&x.reason.code===11000).length }
log('E11000 with marker', dup); dup=0;
for(let i=0;i<200;i++){ const r=await Promise.allSettled([1,2,3,4].map(()=>db.collection('u').findOneAndUpdate({_id:'s'+i},[{$addFields:{v:1}}],{upsert:true}))); dup+=r.filter(x=>x.status==='rejected').length }
log('E11000 without marker', dup);
// forceServerObjectId
const f=new MongoClient(uri,{forceServerObjectId:true}); await f.connect(); const fc=f.db('s').collection('f');
log('forced', (await fc.insertOne({a:1})).insertedId); const r=await fc.insertOne({a:2},{forceServerObjectId:false}); log('override', r.insertedId);
log('override stored', !!(await fc.findOne({_id:r.insertedId})));
const m=await fc.insertMany([{a:3},{a:4}],{forceServerObjectId:false}); log('many', m.insertedIds);
const mf=await fc.insertMany([{a:3},{a:4}]); log('many forced', mf.insertedIds);
await f.close();
// includes
await db.collection('o').insertMany([{_id:1,email:'a'},{_id:2},{_id:3,email:null},{_id:4,email:'d'}]);
await db.collection('p').insertMany([{_id:1,oe:'a'},{_id:2,oe:'a'},{_id:3},{_id:4,oe:null},{_id:5,oe:[null,'d']}]);
const agg=(s)=>db.collection('o').aggregate(s).toArray();
log('before', await agg([{$lookup:{from:'p',localField:'email',foreignField:'oe',as:'p'}}]));
log('foreign ne null', await agg([{$lookup:{from:'p',localField:'email',foreignField:'oe',pipeline:[{$match:{oe:{$ne:null}}}],as:'p'}}]));
log('limit1+unwind', await agg([{$lookup:{from:'p',localField:'email',foreignField:'oe',pipeline:[{$match:{oe:{$ne:null}}},{$limit:1}],as:'p'}},{$unwind:{path:'$p',preserveNullAndEmptyArrays:true}}]));
log('first', await agg([{$lookup:{from:'p',localField:'email',foreignField:'oe',as:'p'}},{$addFields:{p:{$first:'$p'}}}]));
// index use with pipeline
await db.collection('p').createIndex({oe:1});
const ex=await db.collection('o').aggregate([{$lookup:{from:'p',localField:'email',foreignField:'oe',pipeline:[{$match:{oe:{$ne:null}}},{$limit:1}],as:'p'}}]).explain('executionStats');
log('explain', (ex.stages??[ex]).map(s=>({k:Object.keys(s)[0],docs:s.totalDocsExamined,idx:s.indexesUsed,coll:s.collectionScans})));
// binary subtypes
await db.collection('b').insertOne({_id:1,u:new Binary(Buffer.alloc(16,1),4)});
log('subtype0 filter finds subtype4', await db.collection('b').countDocuments({u:new Binary(Buffer.alloc(16,1),0)}));
await c.close();

import { createRequire } from 'node:module';
const require = createRequire(process.env.DRIVER_PKG);
const { MongoClient, Binary, UUID } = require('mongodb');
const c=new MongoClient('mongodb://127.0.0.1:27983/?directConnection=true'); await c.connect();
await c.db('admin').command({replSetInitiate:{_id:'rs',members:[{_id:0,host:'127.0.0.1:27983'}]}}); await new Promise(r=>setTimeout(r,3000));
const u=c.db('s').collection('u'); const t='a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const bi=(b,s)=>new Binary(b,s); const bytes=new UUID(t).buffer;
await u.insertMany([{_id:1,v:bi(bytes,0)},{_id:2,v:bi(bytes,4)},{_id:3,v:t}]);
const show=async(n,p)=>{try{console.log(n,JSON.stringify((await u.aggregate([{$sort:{_id:1}},{$project:p}]).toArray()).map(d=>[d._id,d.r?._bsontype,d.r?.sub_type])))}catch(e){console.log(n,'ERR',e.message)}};
console.log((await c.db('admin').command({buildInfo:1})).version);
await show('text $toUUID', {r:{$cond:[{$eq:[{$type:'$v'},'string']},{$toUUID:'$v'},null]}});
await show('sub0->4 $convert', {r:{$cond:[{$eq:[{$type:'$v'},'binData']},{$convert:{input:'$v',to:{type:'binData',subtype:4}}},null]}});
await show('literal uuid', {r:{$literal:new UUID('00000000-0000-0000-0000-000000000000')}});
await show('js', {r:{$function:{body:'function(v){return typeof v==="string"?UUID(v):null}',args:['$v'],lang:'js'}}});
// filter equality of subtype
console.log('range by sort', (await u.find({v:{$gte:new UUID('00000000-0000-0000-0000-000000000000'),$lte:new UUID('ffffffff-ffff-ffff-ffff-ffffffffffff')}}).toArray()).map(d=>d._id));
await u.insertMany([{_id:4,v:bi(Buffer.alloc(16,255),3)},{_id:5,v:bi(Buffer.alloc(16,255),5)},{_id:6,v:bi(Buffer.alloc(3),4)},{_id:7},{_id:8,v:null},{_id:9,v:new UUID('ffffffff-ffff-ffff-ffff-ffffffffffff')}]);const R={$gte:new UUID('00000000-0000-0000-0000-000000000000'),$lte:new UUID('ffffffff-ffff-ffff-ffff-ffffffffffff')};console.log('fits',(await u.find({v:R}).toArray()).map(d=>d._id),'does not fit',(await u.find({v:{$ne:null,$not:R}}).toArray()).map(d=>d._id));await c.close();

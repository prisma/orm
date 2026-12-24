const W='/home/dev/orca/workspaces/orm/release-8-ga/packages/';
const F=W+'3-targets/mongo/9-facade/';
const {default:mongo}=await import(F+'dist/runtime.mjs');
const {defineContract,model,field,type,rel,index}=await import(F+'dist/contract-builder.mjs');
const {createRequire}=await import('node:module');
const {MongoClient,ObjectId}=createRequire(F+'package.json')('mongodb');
const {all}=await import(W+'2-mongo-family/5-query-builders/orm/dist/index.mjs');
const {MongoFieldFilter}=await import('/home/dev/orca/workspaces/orm/release-8-ga/packages/2-mongo-family/4-query/query-ast/dist/exports/execution.mjs');
const s=(t)=>field.scalar(t);
const Owner=model('Owner',{collection:'owners',fields:{_id:s(type.ObjectId()),email:s(type.String()).optional()},
  relations:{pets:rel.hasMany('Pet',{from:'email',to:'ownerEmail'}),profile:rel.hasOne('Profile',{from:'_id',to:'ownerId'})}});
const Pet=model('Pet',{collection:'pets',fields:{_id:s(type.ObjectId()),name:s(type.String()),ownerEmail:s(type.String()).optional()}});
const Profile=model('Profile',{collection:'profiles',fields:{_id:s(type.ObjectId()),ownerId:s(type.ObjectId()),n:s(type.Int32())}});
const Task=model('Task',{collection:'tasks',fields:{_id:s(type.ObjectId()),type:s(type.String()),title:s(type.String()),ownerId:s(type.ObjectId()).optional()},
  relations:{owner:rel.belongsTo('Owner',{from:'ownerId',to:'_id'})},
  indexes:[index({title:1},{unique:true})],
  discriminator:{field:'type',variants:{Bug:{value:'bug'},Feature:{value:'feature'}}}});
const Bug=model('Bug',{collection:'tasks',base:Task,fields:{severity:s(type.String()),reviewerId:s(type.ObjectId()),note:s(type.String()).optional()}});
const Feature=model('Feature',{collection:'tasks',base:Task,fields:{priority:s(type.String())}});
const Doc=model('Doc',{collection:'docs',fields:{_id:s(type.ObjectId()),n:s(type.Int32()),tags:s(type.String()).many(),taskId:s(type.ObjectId()).optional()},
  relations:{task:rel.belongsTo('Task',{from:'taskId',to:'_id'})}});
const contract=defineContract({models:{Owner,Pet,Profile,Task,Bug,Feature,Doc}});
const url='mongodb://127.0.0.1:27977/?directConnection=true';
const raw=new MongoClient(url); await raw.connect();
try{await raw.db('admin').command({replSetInitiate:{_id:'rs',members:[{_id:0,host:'127.0.0.1:27977'}]}})}catch(e){console.log('rs',e.codeName)}
for(;;){const h=await raw.db('admin').command({hello:1});if(h.isWritablePrimary)break;await new Promise(r=>setTimeout(r,200))}
const d=raw.db('probe'); await d.dropDatabase(); await d.collection('tasks').createIndex({title:1},{unique:true});
const db=mongo({contract,url,dbName:'probe'});
console.log('roots',Object.keys(db.orm));
const t=async(n,f)=>{try{console.log('\n#',n,'\n ',JSON.stringify(await f(),(k,v)=>v instanceof ObjectId?'ObjectId!':v)?.slice(0,900))}catch(e){console.log('\n#',n,'\n  THROWS',e.code,e.message?.slice(0,300))}};
const o=db.orm;
await t('A dup push/inc in one ORM callback',async()=>{const x=await o.docs.create({n:0,tags:[]});return o.docs.where({_id:x._id}).updateFirst(u=>[u.tags.push('a'),u.tags.push('b'),u.n.inc(1),u.n.inc(2)])});
await t('B 1:1 include with two matches',async()=>{const a=await o.owners.create({email:'a'});await o.owners.create({email:'b'});await o.profiles.createAll([{ownerId:a._id,n:1},{ownerId:a._id,n:2}]).toArray();return {rows:await o.owners.include('profile').orderBy({email:1}).all(),limit2:await o.owners.include('profile').orderBy({email:1}).limit(2).select('email').all()}});
await t('C 1:N include on a null join key',async()=>{await o.owners.create({});await o.pets.create({name:'stray'});return o.owners.where({email:null}).include('pets').all()});
await t('D builder filters on ObjectId hex',async()=>{const rt=await db.runtime();const x=await o.docs.create({n:5,tags:[]});const q=db.query.from('docs');return {eq:(await rt.query(q.match(f=>f._id.eq(x._id)).build())).length,total:await d.collection('docs').countDocuments(),ne:await rt.execute(q.match(f=>f._id.ne(x._id)).updateMany(f=>[f.n.set(99)])),kept:await o.docs.where({_id:x._id}).first()}});
await t('D2 builder insertOne with hex string',async()=>{const rt=await db.runtime();await rt.query(db.query.from('docs').insertOne({n:1,tags:[],taskId:'65f000000000000000000001'}));return typeof (await d.collection('docs').findOne({n:1})).taskId});
const r1=new ObjectId().toHexString();
await t('E base read/variant read/include of variant field',async()=>{const b=await o.tasks.variant('bug').create({title:'x',severity:'hi',reviewerId:r1});await o.docs.create({n:7,tags:[],taskId:b._id});return{created:b,base:await o.tasks.all(),variant:await o.tasks.variant('bug').all(),inc:await o.docs.where({n:7}).include('task').all()}});
await t('F upsert bug where a feature holds the key',async()=>{await o.tasks.variant('feature').create({title:'taken',priority:'1'});return o.tasks.variant('bug').where({title:'taken'}).upsert({create:{title:'taken',severity:'s',reviewerId:r1},update:{severity:'z'}})});
await t('G base update sets discriminator',()=>o.tasks.where({title:'x'}).updateFirst({type:'feature'}));
await t('G2 variant update sets discriminator',()=>o.tasks.variant('feature').where({title:'x'}).updateFirst({type:'bug'}));
await t('G3 base create of a bug without its fields (no validator)',()=>o.tasks.create({title:'half',type:'bug'}));
await t('G4 base create with an undeclared discriminator',()=>o.tasks.create({title:'odd',type:'nonsense'}));
await t('G5 variant create missing required',()=>o.tasks.variant('bug').create({title:'nosev'}));
await t('G6 variant create given another discriminator',()=>o.tasks.variant('bug').create({title:'clash',type:'feature',severity:'s',reviewerId:r1}));
await t('G7 base create with a variant field',()=>o.tasks.create({title:'v',type:'bug',severity:'s'}));
await t('H updateAndCount no change',async()=>{await d.collection('docs').deleteMany({});await o.docs.createAll([{n:1,tags:[]},{n:2,tags:[]}]).toArray();return o.docs.where(all()).updateAndCount({n:1})});
await t('I dangling to-one',async()=>{await o.docs.create({n:50,tags:[],taskId:r1});const r=await o.docs.where({n:50}).include('task').first();return {hasKey:'task' in r,row:r}});
await t('K variant where/select/orderBy own field',()=>o.tasks.variant('bug').where({severity:'hi'}).select('severity').orderBy({severity:1}).all());
await t('K2 where on variant field from base',()=>o.tasks.where({severity:'hi'}).all());
await t('K3 variant field op via expression',()=>o.tasks.variant('bug').where(MongoFieldFilter.eq('reviewerId',r1)).all());
await t('M limit(0)',()=>o.docs.limit(0).all());
await t('N updateAll({})',()=>o.docs.where(all()).updateAll({}).toArray());
await t('O builder eq undefined',async()=>{const rt=await db.runtime();return (await rt.query(db.query.from('docs').match(f=>f.taskId.eq(undefined)).build())).length});
await t('P group decoded?',async()=>{const rt=await db.runtime();return rt.query(db.query.from('docs').group(f=>({_id:f.taskId})).build())});
await t('P2 lookup decoded?',async()=>{const rt=await db.runtime();const r=await rt.query(db.query.from('docs').lookup(from=>from('owners').on((l,f)=>({local:l.taskId,foreign:f._id})).as('x')).build());return r[0]});
// transactions, raw driver
await t('T1 caught duplicate key then commit',async()=>{const c=d.collection('tx');await c.deleteMany({});await c.createIndex({k:1},{unique:true});await c.insertOne({k:0});const s=raw.startSession();s.startTransaction();await c.insertOne({k:1},{session:s});let first;try{await c.insertOne({k:0},{session:s})}catch(e){first=[e.code,e.codeName,e.errorLabels]}let commit='resolved';try{await s.commitTransaction()}catch(e){commit=[e.code,e.codeName,e.message,e.errorLabels]}await s.endSession();return{first,commit,stored:await c.countDocuments()}});
await t('T2 withTransaction with caught duplicate',async()=>{const c=d.collection('tx');let n=0;const s=raw.startSession();let out='resolved';try{await s.withTransaction(async()=>{n++;if(n>5)throw new Error('stopped after 5 callback runs');await c.insertOne({k:100},{session:s});try{await c.insertOne({k:0},{session:s})}catch{}})}catch(e){out=[e.message,e.code]}await s.endSession();return{n,out,stored:await c.countDocuments()}});
await t('T3 next statement after caught error',async()=>{const c=d.collection('tx');const s=raw.startSession();s.startTransaction();try{await c.insertOne({k:0},{session:s})}catch{}let r;try{await c.insertOne({k:9},{session:s});r='ok'}catch(e){r=[e.code,e.codeName,e.errorLabels]}await s.abortTransaction();await s.endSession();return r});
await t('T4 write conflict',async()=>{const c=d.collection('tx');const s=raw.startSession(),u=raw.startSession();s.startTransaction();u.startTransaction();await c.updateOne({k:0},{$set:{v:1}},{session:s});let r;try{await c.updateOne({k:0},{$set:{v:2}},{session:u});r='ok'}catch(e){r=[e.code,e.codeName,e.errorLabels]}await s.abortTransaction();try{await u.abortTransaction()}catch{}await s.endSession();await u.endSession();return r});
await t('T5 two parallel operations in one session',async()=>{const c=d.collection('tx');const s=raw.startSession();s.startTransaction();const r=await Promise.allSettled([1,2,3].map(i=>c.insertOne({k:200+i},{session:s})));let commit='ok';try{await s.commitTransaction()}catch(e){commit=[e.code,e.message]}await s.endSession();return{r:r.map(x=>x.status+' '+(x.reason?.codeName??'')),commit}});
await db.close(); await raw.close();

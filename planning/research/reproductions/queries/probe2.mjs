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
const ent=Object.values(contract.storage.namespaces)[0].entries.collection;
const url='mongodb://127.0.0.1:27977/?directConnection=true';
const raw=new MongoClient(url); await raw.connect();
try{await raw.db('admin').command({replSetInitiate:{_id:'rs',members:[{_id:0,host:'127.0.0.1:27977'}]}})}catch(e){console.log('rs',e.codeName)}
for(;;){const h=await raw.db('admin').command({hello:1});if(h.isWritablePrimary)break;await new Promise(r=>setTimeout(r,200))}
const d=raw.db('probe'); await d.dropDatabase(); await d.collection('tasks').createIndex({title:1},{unique:true});
const db=mongo({contract,url,dbName:'probe'});
console.log('roots',Object.keys(db.orm));
const t=async(n,f)=>{try{console.log('\n#',n,'\n ',JSON.stringify(await f(),(k,v)=>v instanceof ObjectId?'ObjectId!':v)?.slice(0,900))}catch(e){console.log('\n#',n,'\n  THROWS',e.code,e.message?.slice(0,300))}};
const o=db.orm;
const r1=new ObjectId().toHexString();

await t('E instance types',async()=>{const b=await o.tasks.variant('bug').create({title:'x',severity:'hi',reviewerId:r1});await o.docs.create({n:7,tags:[],taskId:b._id});const k=v=>v===undefined?'undefined':v===null?'null':v.constructor.name;const base=(await o.tasks.first()),v=(await o.tasks.variant('bug').first()),i=(await o.docs.include('task').first()).task;const rt=await db.runtime();const g=(await rt.query(db.query.from('docs').group(f=>({_id:f.taskId})).build()))[0];const l=(await rt.query(db.query.from('docs').lookup(from=>from('tasks').on((l,f)=>({local:l.taskId,foreign:f._id})).as('x')).build()))[0];return{base:[k(base.reviewerId),k(base.note)],variant:[k(v.reviewerId),k(v.note)],inc:[k(i.reviewerId),k(i.note)],group:k(g._id),lookup:[k(l._id),k(l.x?.[0]?._id??l.x?._id)]}});
await d.collection('tasks').deleteMany({});
console.log('\nvalidator?',JSON.stringify(ent.tasks.validator??ent.tasks.options).slice(0,1500));
const v=ent.tasks.validator; await d.command({collMod:'tasks',validator:v?.jsonSchema?{$jsonSchema:v.jsonSchema}:v.validator??v,validationLevel:v?.validationLevel??'strict',validationAction:'error'});
await o.tasks.variant('bug').create({title:'x',severity:'hi',reviewerId:r1});
for(const [n,f] of [['G base update discriminator',()=>o.tasks.where({title:'x'}).updateFirst({type:'feature'})],['G3 base create half',()=>o.tasks.create({title:'half',type:'bug'})],['G4 undeclared',()=>o.tasks.create({title:'odd',type:'nonsense'})],['G5 variant missing',()=>o.tasks.variant('bug').create({title:'nosev'})]]) await t('validator '+n,f);
await d.collection('tasks').dropIndexes();
await t('F2 upsert bug, key held by feature, no unique index',async()=>{await o.tasks.variant('feature').create({title:'taken',priority:'1'});await o.tasks.variant('bug').where({title:'taken'}).upsert({create:{title:'taken',severity:'s',reviewerId:r1},update:{severity:'z'}});return o.tasks.where({title:'taken'}).all()});
await t('Q orm $elemMatch/$regex operands',async()=>{const x=await o.tasks.variant('bug').where(MongoFieldFilter.of('title','$regex','^ta')).all();return x.length});
await t('R update set and push same field',async()=>{const x=await o.docs.create({n:0,tags:['q']});return o.docs.where({_id:x._id}).updateFirst(u=>[u.tags.push('a'),u.tags.pull('q')])});
await t('S orm not-encoded $all/$not on ObjectId',async()=>(await o.docs.where(MongoFieldFilter.of('taskId','$not',{$eq:(await o.docs.first()).taskId})).all()).length+' of '+await d.collection('docs').countDocuments());
await db.close(); await raw.close();

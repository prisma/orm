const N=1000;
const plan=e=>{const s=JSON.stringify(e.queryPlanner??e.stages?.[0]?.$cursor?.queryPlanner??e);const w=s.replace(/"rejectedPlans":\[.*$/,'');const st=[...new Set([...w.matchAll(/"stage":"([A-Z_]+)"/g)].map(m=>m[1]))];const ix=[...new Set([...w.matchAll(/"indexName":"([^"]+)"/g)].map(m=>m[1]))];return (ix.length?ix.join('+'):'NONE')+' '+st.filter(x=>/SCAN|IDHACK|SORT|EXPRESS/.test(x)).join(',')};
const hex=i=>String(i).padStart(12,'0');
const T={
 string:[i=>'v'+hex(i),'string',''],
 int:[i=>NumberInt(i),'int',-Infinity], long:[i=>NumberLong(String(i)),'long',-Infinity], double:[i=>i+0.5,'double',-Infinity], decimal:[i=>NumberDecimal(i+'.25'),'decimal',-Infinity],
 objectId:[i=>ObjectId('000000000000'+hex(i)),'objectId',ObjectId('0'.repeat(24))],
 date:[i=>new Date(1e12+i*1000),'date',new Date(-8.64e15)],
 uuid:[i=>UUID('00000000-0000-4000-8000-'+hex(i)),'binData',BinData(0,'')],
 bool:[i=>i%2==0,'bool',false]};
const exp=(cmd)=>{try{return plan(db.runCommand({explain:cmd,verbosity:'queryPlanner'}))}catch(e){return 'ERR '+e.message}};
print('SERVER',db.version());
for(const [t,[mk,b,min]] of Object.entries(T)) for(const [f,flt] of Object.entries({type:{v:{$type:b}},gte:{v:{$gte:min}},exists:{v:{$exists:true}}})){
  const n='c_'+t+'_'+f,c=db.getCollection(n);c.drop();
  c.insertMany([...Array(N).keys()].map(i=>({v:mk(i),o:i%7})));
  try{c.createIndex({v:1},{unique:t!='bool',partialFilterExpression:flt,name:'px'})}catch(e){print(t,f,'CREATE FAILS',e.message);continue}
  let nulls='nulls ok';try{c.insertOne({v:null});c.insertOne({v:null});c.insertOne({});c.insertOne({})}catch(e){nulls='SECOND NULL FAILS'}
  let dup='dup refused';if(t!='bool')try{c.insertOne({v:mk(1)});dup='DUP ALLOWED'}catch(e){}
  const x=mk(42),y=mk(43),a=(...p)=>exp({aggregate:n,pipeline:p,cursor:{}});
  print([t,f,nulls,dup].join(' | '));
  print('   eq',a({$match:{v:x}}),'| in',a({$match:{v:{$in:[x,y]}}}),'| inNull',a({$match:{v:{$in:[x,null]}}}),'| gt',a({$match:{v:{$gt:x}}}),'| lt',a({$match:{v:{$lt:x}}}),'| null',a({$match:{v:null}}),'| ne null',a({$match:{v:{$ne:null}}}),'| sort',a({$sort:{v:1}},{$limit:5}),'| or',a({$match:{$or:[{v:x},{v:y}]}}),'| eq+other',a({$match:{v:x,o:1}}));
  print('   update-upsert',exp({update:n,updates:[{q:{v:x},u:{$set:{o:1}},upsert:true}]}),'| findAndModify-upsert',exp({findAndModify:n,query:{v:x},update:{$set:{o:1}},upsert:true}),'| delete',exp({delete:n,deletes:[{q:{v:x},limit:1}]}));
  if(t!='bool'){const p=db.getCollection('par_'+t);p.drop();p.insertMany([...Array(20).keys()].map(i=>({k:mk(i)})));
   for(const [g,l] of Object.entries({plain:{},pipe:{pipeline:[{$limit:1}]}})){
    const e=JSON.stringify(p.explain('executionStats').aggregate([{$lookup:{from:n,localField:'k',foreignField:'v',as:'r',...l}}]),(k,v)=>v&&v.constructor&&v.constructor.name==='Long'?Number(v):v);
    const d=[...e.matchAll(/"totalDocsExamined":(\d+)/g)].map(m=>+m[1]);const hits=p.aggregate([{$lookup:{from:n,localField:'k',foreignField:'v',as:'r',...l}},{$match:{'r.0':{$exists:true}}}]).toArray().length;
    print('   lookup',g,'docsExamined',d.join(','),'| strategy',(e.match(/"strategy":"(\w+)"/)||[])[1],'| indexesUsed',(e.match(/"indexesUsed":(\[[^\]]*\])/)||[])[1],'| matched',hits,'of 20');}}
}

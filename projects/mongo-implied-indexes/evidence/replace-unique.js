// Can the filtered unique index be built while the plain one still exists?
print('SERVER',db.version());
const t=f=>{try{return 'ok '+JSON.stringify(f())}catch(e){return 'FAILS '+e.codeName+': '+e.message.slice(0,160)}};
const f={email:{$gte:''}},c=db.r;const fresh=()=>{c.drop();c.insertMany([{email:'a'},{email:'b'},{email:null}]);};
const names=()=>c.getIndexes().map(i=>i.name).join(',');
fresh();c.createIndex({email:1},{unique:true,name:'User_email_key'});
print('other name, plain unique exists :',t(()=>c.createIndex({email:1},{unique:true,name:'email_1',partialFilterExpression:f})),'|',names());
print('repeat refused with both        :',t(()=>c.insertOne({email:'a'})));
print('drop the old one                :',t(()=>c.dropIndex('User_email_key').ok),'|',names());
print('repeat refused, null accepted   :',t(()=>c.insertOne({email:'a'})),'|',t(()=>c.insertOne({email:null}).acknowledged));
fresh();c.createIndex({email:1},{unique:true,name:'email_1'});
print('same name                       :',t(()=>c.createIndex({email:1},{unique:true,name:'email_1',partialFilterExpression:f})));
fresh();c.createIndex({email:1},{name:'email_sort'});
print('beside a plain index            :',t(()=>c.createIndex({email:1},{unique:true,name:'email_1',partialFilterExpression:f})),'|',names());
fresh();c.createIndex({email:1},{sparse:true,name:'s'});c.createIndex({email:1},{name:'p'});
print('sparse beside plain             :',names());
// compound: what a filter on the optional second field costs
const d=db.r2;d.drop();for(let i=0;i<200;i++)d.insertOne({org:i%5,email:i%2?'e'+i:null});
const ix=q=>(JSON.stringify(d.find(q).explain().queryPlanner.winningPlan).match(/"indexName":"([^"]+)"/)||[,'none'])[1];
for(const [n,o] of [['plain',{}],['filtered',{partialFilterExpression:f}]]){d.dropIndexes();d.createIndex({org:1,email:1},{unique:false,name:'oe',...o});print('compound',n.padEnd(9),'org only:',ix({org:1}),'| org + email:',ix({org:1,email:'e1'}),'| org + null:',ix({org:1,email:null}));}

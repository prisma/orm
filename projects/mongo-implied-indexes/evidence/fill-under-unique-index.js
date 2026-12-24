// A plan writes a default or [] into old documents. Which unique index refuses that write?
print('SERVER',db.version());
const t=f=>{try{f();return 'ok'}catch(e){return 'REFUSED by '+(e.message.match(/index: (\S+)/)||[,e.message.slice(0,80)])[1]}};
const run=(label,docs,keys,filter,fill,q)=>{for(const order of ['old index during the fill','new index first']){const c=db.f;c.drop();c.insertMany(docs.map(d=>({...d})));c.createIndex(keys,{unique:true,name:'old'});
 let build='';if(order=='new index first'){build=t(()=>c.createIndex(keys,{unique:true,name:'new',partialFilterExpression:filter}));c.dropIndex('old');}
 const w=t(()=>c.updateMany(q,{$set:fill}));let after='';if(order!='new index first')after=t(()=>c.createIndex(keys,{unique:true,name:'new',partialFilterExpression:filter}));
 print(label.padEnd(34),'|',order.padEnd(26),'| build',build||after,'| fill',w)}};
const code={code:{$gte:''}};
run('default, code null in both',[{org:1,code:null},{org:1,active:false,code:null}],{org:1,active:1,code:1},code,{active:false},{active:{$exists:false}});
run('list, code null in both',[{org:1,code:null},{org:1,tags:[],code:null}],{org:1,tags:1,code:1},code,{tags:[]},{tags:{$exists:false}});
run('default, same code in both',[{org:1,code:'x'},{org:1,active:false,code:'x'}],{org:1,active:1,code:1},code,{active:false},{active:{$exists:false}});

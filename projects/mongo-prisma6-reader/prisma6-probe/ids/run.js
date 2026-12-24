const {PrismaClient}=require('@prisma/client');
(async()=>{const p=new PrismaClient();
await p.d.createMany({data:[{v:1},{v:2}]}).then(x=>console.log('createMany now id',x),e=>console.log('createMany now id',e.code,e.message.slice(-200)));
console.log('upsert by id', await p.u.upsert({where:{id:'x'},create:{u:'a'},update:{v:1}}));
console.log('upsert differing', await p.u.upsert({where:{id:'y'},create:{id:'z',u:'b'},update:{v:1}}));
await p.$disconnect()})()

const {PrismaClient}=require('@prisma/client');(async()=>{const p=new PrismaClient();
await p.doc.create({data:{n:1,n32:2,big:3n,f:4,j:{a:1,b:[1.5]},addr:{city:'x'}}});await p.str.create({data:{v:'q'}});console.log(await p.doc.findMany(),await p.str.findMany());await p.$disconnect()})()

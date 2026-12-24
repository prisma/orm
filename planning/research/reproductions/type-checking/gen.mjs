import fs from 'node:fs';
const B='/home/dev/orca/workspaces/orm/old-records-backslashes', P=B+'/packages/9-public/@prisma';
const g=i=>`type Address${i} {
  street String
  city   String
  zip    String?
}
model Organization${i} {
  id ObjectId @id @map("_id")
  name String
  slug String @unique
  settings Json?
  createdAt temporal.CreatedAt
  users User${i}[]
  projects Project${i}[]
}
model User${i} {
  id ObjectId @id @map("_id")
  email String @unique
  name String?
  isActive Boolean
  address Address${i}?
  orgId ObjectId
  org Organization${i} @relation(fields: [orgId], references: [id])
  projects Project${i}[]
  tasks Task${i}[]
  comments Comment${i}[]
}
model Project${i} {
  id ObjectId @id @map("_id")
  name String
  budget Decimal?
  orgId ObjectId
  ownerId ObjectId
  org Organization${i} @relation(fields: [orgId], references: [id])
  owner User${i} @relation(fields: [ownerId], references: [id])
  tasks Task${i}[]
}
model Task${i} {
  id ObjectId @id @map("_id")
  title String
  priority Int
  estimate Float?
  dueAt DateTime?
  tags String[]
  projectId ObjectId
  assigneeId ObjectId
  project Project${i} @relation(fields: [projectId], references: [id])
  assignee User${i} @relation(fields: [assigneeId], references: [id])
  comments Comment${i}[]
}
model Comment${i} {
  id ObjectId @id @map("_id")
  body String
  createdAt temporal.CreatedAt
  taskId ObjectId
  authorId ObjectId
  task Task${i} @relation(fields: [taskId], references: [id])
  author User${i} @relation(fields: [authorId], references: [id])
}
`;
const cases={client:`import {db} from '../db'; export const c=db;`,
where:`import {db} from '../db'; export const f=()=>db.orm.Task0.where({title:'x'}).orderBy({priority:-1}).limit(5).all();`,
include:`import {db} from '../db'; export const f=()=>db.orm.Task0.include('project').where({title:'x'}).select('id','title').all();`,
create:`import {db} from '../db'; export const f=()=>db.orm.Comment0.create({body:'x',taskId:'a',authorId:'b'});`,
update:`import {db} from '../db'; export const f=()=>db.orm.User0.where({email:'x'}).updateFirst((u)=>[u.name.set('y'),u('address.city').set('z')]);`,
pipeline:`import {db} from '../db'; import {acc} from '@prisma/orm-mongo/query-builder'; export const f=()=>db.query.from('Task0').match((t)=>t.title.eq('x')).group((t)=>({_id:t.projectId,n:acc.count()})).sort({n:-1}).build();`,
lookup:`import {db} from '../db'; export const f=()=>db.query.from('Task0').lookup((from)=>from('Comment0').on((l,r)=>({local:l._id,foreign:r.taskId})).as('comments')).limit(3).build();`};
for(const n of [10,500]){const d='m'+n;fs.rmSync(d,{recursive:true,force:true});fs.mkdirSync(d+'/cases',{recursive:true});
fs.writeFileSync(d+'/package.json','{"private":true,"type":"module","dependencies":{"@prisma/orm-mongo":"8.0.1-ea.0"}}');
fs.writeFileSync(d+'/contract.prisma','// use prisma-8\n'+Array.from({length:n/5},(_,i)=>g(i)).join('\n'));
fs.writeFileSync(d+'/prisma.config.ts',`import { definePrismaConfig } from '${B}/test/prisma-bin/config.mjs';
import { defineConfig } from '${P}/orm-mongo/dist/config.mjs';
export default definePrismaConfig({orm: defineConfig({contract:'./contract.prisma'})});`);
fs.writeFileSync(d+'/db.ts',`import mongo from '@prisma/orm-mongo/runtime';
import { contractFromJson } from '@prisma/orm-mongo/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };
export const contract = contractFromJson<Contract>(contractJson);
export const db = mongo({ contract, url: 'mongodb://localhost/x' });`);
const paths={};for(const p of ['orm-mongo','orm-family-mongo','orm-target-mongo','orm-framework','orm-toolchain']){const e=JSON.parse(fs.readFileSync(`${P}/${p}/package.json`)).exports;for(const [k,v] of Object.entries(e)){if(k==='./package.json')continue;const t=typeof v==='string'?v:(v.types??v.import??v.default);const f=(typeof t==='string'?t:t.types??t.default).replace(/\.mjs$/,'.d.mts');paths['@prisma/'+p+k.slice(1)]=[`${P}/${p}/${f}`];}}
for(const [c,s] of Object.entries(cases)){fs.writeFileSync(`${d}/cases/${c}.ts`,s);fs.writeFileSync(`${d}/${c}.tsconfig.json`,JSON.stringify({compilerOptions:{module:'preserve',target:'esnext',lib:['esnext'],strict:true,noEmit:true,skipLibCheck:true,resolveJsonModule:true,types:[],paths},files:[`cases/${c}.ts`]}));}}

import {db} from '../db'; import {acc,fn} from '@prisma/orm-mongo/query-builder';
export const byStage = db.query.from('deals').match((f)=>f.stage.eq('won')).build();
export const upd = db.query.from('deals').match((f)=>f.amount.eq(1)).updateMany((f)=>[f.stage.set('lost')]);
const s = db.query.from('deals').group((f)=>({_id:null,total:acc.sum(f.amount), t: acc.count()})).build();
async function x(){ const row=(await (await db.runtime()).query(s).toArray())[0]!; const w: symbol = row; const u=(await db.orm.deals.first())!; const w2: symbol=u;
 const p=(await (await db.runtime()).query(db.query.from('deals').project((f)=>({d: fn.multiply(f.amount,fn.literal(2)), tags: 1, b: fn.add(f.big, f.big)})).build()).toArray())[0]!; const w3: symbol=p;}

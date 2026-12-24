import type { Contract } from '/home/dev/orca/workspaces/orm/release-8-ga/packages/2-mongo-family/1-foundation/mongo-contract/test/fixtures/orm-contract';
import type { MongoOrmClient } from '/home/dev/orca/workspaces/orm/release-8-ga/packages/2-mongo-family/5-query-builders/orm/dist/index.mjs';
declare const o: MongoOrmClient<Contract>;
const bugs = o.tasks.variant('bug');
export const a = bugs.where({ severity: 'x' });
export const b = bugs.select('severity');
export const c = bugs.orderBy({ severity: 1 });
export const d = bugs.updateFirst({ severity: 'x' });
export const e = bugs.updateFirst({ type: 'feature' });
export const f = o.tasks.updateFirst({ type: 'nonsense' });
export const g = bugs.create({ title: 't', assigneeId: 'x' });
export const h = o.tasks.create({ title: 't', assigneeId: 'x', type: 'nonsense' });
export async function row() { const r = (await bugs.first())!; const s: string = r.severity; return s; }
export async function row2() { const r = (await bugs.first())!; if (r.type === 'bug') { const s: string = r.severity; return s; } return ''; }
export async function row3() { const r = await bugs.create({ title: 't', assigneeId: 'x', severity: 's' }); const s: string = r.severity; return s; }
export async function inc() { const u = (await o.users.include('tasks').first())!; const t = u.tasks[0]!; const s: string = t.severity; return s; }
export const w = o.users.where({ homeAddress: { nonsense: 1 } });
export const w2 = o.users.where({ homeAddress: 5 });

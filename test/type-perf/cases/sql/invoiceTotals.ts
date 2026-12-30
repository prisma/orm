import { db } from '#db';
import { sql } from '../client';

export async function invoiceTotals(orgId: string) {
  const plan = sql.Invoice0.select('id', 'number', 'total', 'issuedAt')
    .where((f, fns) => fns.eq(f.orgId, orgId))
    .orderBy('issuedAt', { direction: 'desc' })
    .limit(20)
    .build();
  return db.query(plan);
}

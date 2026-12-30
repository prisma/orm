import { orm } from '../client';

export async function invoiceTotals(orgId: string) {
  return orm.Invoice0.where({ orgId }).aggregate((aggregate) => ({
    total: aggregate.sum('total'),
    count: aggregate.count(),
  }));
}

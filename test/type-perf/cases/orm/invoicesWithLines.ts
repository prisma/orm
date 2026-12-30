import { orm } from '../client';

export async function invoicesWithLines(orgId: string) {
  const invoices = await orm.Invoice0.where({ orgId })
    .include('lines', (line) => line.include('project'))
    .orderBy((invoice) => invoice.issuedAt.desc())
    .all();
  return invoices.map((invoice) => ({
    id: invoice.id,
    number: invoice.number,
    lineCount: invoice.lines.length,
    projects: invoice.lines.map((line) => line.project?.name ?? null),
  }));
}

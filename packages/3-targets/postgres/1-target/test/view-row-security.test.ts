import { describe, expect, it } from 'vitest';
import { PostgresContractSerializer } from '../src/core/postgres-contract-serializer';
import { contractWithViewJson } from './fixtures/contract-with-view';

const reading = (kind: string, name: string, entity: Record<string, unknown>) => () => {
  const contract = contractWithViewJson();
  contract.storage.namespaces.public.entries[kind] = { [name]: entity };
  return new PostgresContractSerializer().deserializeContract(contract);
};

const rls = (tableName: string) => ({ kind: 'rls', tableName, namespaceId: 'public' });
const policy = (tableName: string) => ({
  kind: 'policy',
  name: 'read_own_a1b2c3d4',
  prefix: 'read_own',
  tableName,
  namespaceId: 'public',
  operation: 'select',
  roles: ['app_user'],
  using: 'true',
  permissive: true,
});

describe('row-level security in a contract with a view', () => {
  it.each([
    ['rls', 'customer_totals', rls('customer_totals')],
    ['policy', 'read_own', policy('customer_totals')],
  ])('refuses a stored "%s" entry on the view', (kind, name, entity) => {
    expect(reading(kind, name, entity)).toThrow(
      `Namespace "public" ${kind} "${name}" is declared on "customer_totals", which is a view; only a table can have it`,
    );
  });

  it.each([
    ['rls', 'customer', rls('customer')],
    ['policy', 'read_own', policy('customer')],
  ])('accepts a stored "%s" entry on a table beside it', (kind, name, entity) => {
    expect(reading(kind, name, entity)).not.toThrow();
  });
});

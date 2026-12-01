import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { sql } from '@internal/sql-contract/sql-expression';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { resolveRowIdentityColumns } from '../src/collection-contract';
import { defineContract, field, model } from './contract-builder';
import { buildTestContextFromContract, createMockRuntime } from './helpers';

function indexedContact(
  kind: 'full' | 'partial' | 'expression' | 'plain' = 'full',
  primaryKey = true,
  nullable = false,
) {
  const phone = field.column(textColumn);
  const id = field.column(int4Column);
  const Contact = model('Contact', {
    fields: {
      id: primaryKey ? id.id() : id,
      tenantId: field.column(int4Column).column('tenant_id'),
      phone: nullable ? phone.optional() : phone,
    },
  }).sql(({ cols, constraints }) => ({
    table: 'contact',
    indexes: [
      kind === 'expression'
        ? constraints.index({
            expression: sql`lower(phone)`,
            unique: true,
            name: 'contact_phone_expr',
          })
        : constraints.index([cols.tenantId, cols.phone], {
            unique: kind !== 'plain',
            ...(kind === 'partial' ? { where: sql`phone IS NOT NULL` } : {}),
          }),
    ],
  }));
  const contract = defineContract({ models: { Contact } });
  const runtime = createMockRuntime();
  const context = buildTestContextFromContract(contract);
  return {
    contract,
    runtime,
    collection: new Collection({ runtime, context }, 'Contact', { namespaceId: 'public' }),
  };
}

describe('unique indexes as ORM keys', () => {
  it('accepts a complete full unique index using mapped field names', () => {
    const { collection } = indexedContact();
    const criterion = { tenantId: 1, phone: '123' };
    expect(collection.whereUnique(criterion as never).state).toEqual(
      collection.where(criterion).state,
    );
  });

  it.each(['partial', 'expression', 'plain'] as const)(
    'does not treat a %s index as an unconditional unique key',
    (kind) => {
      const { collection, runtime } = indexedContact(kind);
      expect(() => collection.whereUnique({ tenantId: 1, phone: '123' } as never)).toThrow(
        expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
      );
      expect(runtime.executions).toHaveLength(0);
    },
  );

  it.each([{ tenantId: 1 }, { tenantId: 1, phone: null }, { tenantId: 1, phone: undefined }])(
    'requires every index column to have a non-null value: %j',
    (criterion) => {
      const { collection } = indexedContact('full', true, true);
      expect(() => collection.whereUnique(criterion as never)).toThrow(
        expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
      );
    },
  );

  it('uses a full nonnullable unique index for row identity when there is no primary key', () => {
    const { contract } = indexedContact('full', false);
    expect(resolveRowIdentityColumns(contract, 'public', 'contact')).toEqual([
      'tenant_id',
      'phone',
    ]);
  });

  it.each([
    ['partial', false],
    ['expression', false],
    ['plain', false],
    ['full', true],
  ] as const)('does not use a %s index with nullable=%s as row identity', (kind, nullable) => {
    const { contract } = indexedContact(kind, false, nullable);
    expect(resolveRowIdentityColumns(contract, 'public', 'contact')).toEqual([]);
  });
});

import type { Contract } from '@internal/contract/types';
import { sql } from '@internal/sql-contract/sql-expression';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { check, field, type ModelLike, model, rel } from '../src/contract-builder';
import { columnDescriptor } from './helpers/column-descriptor';
import { defineTestContract } from './helpers/define-test-contract';

const int = columnDescriptor('pg/int4@1');
const text = columnDescriptor('pg/text@1');

const Customer = model('Customer', {
  fields: { id: field.column(int).id(), email: field.column(text).unique() },
});

const totalFields = {
  customerId: field.column(int).unique().column('customer_id'),
  region: field.column(text),
  spent: field.column(int).optional(),
};
const Totals = model('Totals', {
  fields: totalFields,
  relations: { customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id' }) },
}).sql({ view: 'customer_totals' });

/** Builds a contract whose models the types refuse, as a JavaScript caller does. */
const build = (models: Record<string, unknown>, rest = {}): Contract<SqlStorage> =>
  defineTestContract({ models: models as Record<string, ModelLike>, ...rest });

const refused = (code: string, message: string) =>
  expect.objectContaining({ code, message: expect.stringContaining(message) });

const viewsOf = (contract: Contract<SqlStorage>) =>
  JSON.parse(JSON.stringify(contract.storage.namespaces['public']?.entries.view ?? {}));

describe('a model read from a view', () => {
  it('is stored under the kind view and creates no table', () => {
    const contract = build({ Customer, Totals });
    expect(viewsOf(contract)).toEqual({
      customer_totals: {
        columns: {
          customer_id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false, many: false },
          region: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false, many: false },
          spent: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: true, many: false },
        },
        uniqueKeys: [{ columns: ['customer_id'] }],
        control: 'external',
      },
    });
    expect(Object.keys(contract.storage.namespaces['public']?.entries.table ?? {})).toEqual([
      'Customer',
    ]);
    expect(contract.domain.namespaces['public']?.models['Totals']).toMatchObject({
      storage: { view: 'customer_totals', namespaceId: 'public' },
      relations: { customer: { cardinality: 'N:1', nullable: false } },
    });
  });

  it('takes the callback form, compound unique keys and the policy observed', () => {
    const contract = build({
      Totals: model('Totals', { fields: { ...totalFields, customerId: field.column(int) } })
        .attributes(({ fields, constraints }) => ({
          uniques: [constraints.unique([fields.region, fields.customerId])],
        }))
        .sql(() => ({ view: 'customer_totals', control: 'observed' })),
    });
    expect(viewsOf(contract).customer_totals).toMatchObject({
      uniqueKeys: [{ columns: ['region', 'customerId'] }],
      control: 'observed',
    });
  });

  it('names its columns by the naming convention, and keeps the name of the view', () => {
    const contract = build(
      {
        Totals: model('Totals', { fields: { customerId: field.column(int) } }).sql({
          view: 'CustomerTotals',
        }),
      },
      { naming: { tables: 'snake_case', columns: 'snake_case' } },
    );
    expect(viewsOf(contract)).toMatchObject({ CustomerTotals: { columns: { customer_id: {} } } });
  });

  it('may have an optional relation over a required field', () => {
    const contract = build({
      Customer,
      Totals: model('Totals', {
        fields: totalFields,
        relations: {
          customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
        },
      }).sql({ view: 'customer_totals' }),
    });
    expect(contract.domain.namespaces['public']?.models['Totals']?.relations).toMatchObject({
      customer: { nullable: true },
    });
  });

  it('treats `view: undefined` as not given', () => {
    const contract = build({
      Customer: Customer.sql({ table: 'customer', view: undefined } as { table: string }),
    });
    expect(Object.keys(contract.storage.namespaces['public']?.entries.table ?? {})).toEqual([
      'customer',
    ]);
  });
});

describe('what a model read from a view may not state', () => {
  const totals = (fields = totalFields) => model('Totals', { fields });
  const withField = (extra: Record<string, unknown>) =>
    model('Totals', { fields: { ...totalFields, ...extra } as typeof totalFields }).sql({
      view: 'customer_totals',
    });

  it.each([
    [
      'a table beside the view',
      totals().sql({ view: 'customer_totals', table: 'totals' }),
      'states both `table` and `view` in .sql(). A model is stored in a table or read from a view; keep one of them.',
    ],
    [
      'indexes',
      totals().sql(({ cols, constraints }) => ({
        view: 'customer_totals',
        indexes: [constraints.index([cols.region])],
      })),
      'states `indexes` in .sql(). Remove them',
    ],
    [
      'checks',
      totals().sql({
        view: 'customer_totals',
        checks: [check({ name: 'c', expression: sql`true` })],
      }),
      'states `checks` in .sql(). Remove them',
    ],
    [
      'foreign keys',
      totals().sql(({ cols, constraints }) => ({
        view: 'customer_totals',
        foreignKeys: [constraints.foreignKey(cols.customerId, Customer.refs.id)],
      })),
      'states `foreignKeys` in .sql(). Remove them; a relation with rel.belongsTo() needs none',
    ],
    [
      'a property this version does not know',
      totals().sql({ view: 'customer_totals', materialized: true } as { view: string }),
      'states `materialized` in .sql(), which is not allowed for a view',
    ],
    [
      'an id on a field',
      withField({ customerId: field.column(int).id() }),
      'has .id() on the field "customerId". A view has no primary key. If the field identifies a row, write .unique() instead.',
    ],
    [
      'an id in .attributes()',
      totals()
        .attributes(({ fields, constraints }) => ({ id: constraints.id([fields.customerId]) }))
        .sql({ view: 'customer_totals' }),
      'has an `id` in .attributes(). A view has no primary key. If the fields identify a row, write them in `uniques` instead.',
    ],
    [
      'a default',
      withField({ spent: field.column(int).default(0) }),
      'has .default() on the field "spent". A view is never written, so its fields take no default. Remove it.',
    ],
    [
      'a generated value',
      withField({ spent: field.column(int).onCreate({ kind: 'generatorCall' } as never) }),
      'has a value that Prisma generates on the field "spent"',
    ],
    [
      'a name for a unique key on a field',
      withField({ customerId: field.column(int).unique({ name: 'totals_key' }) }),
      'names the unique key on the field "customerId" "totals_key". A view has no constraint that could have a name. Write .unique() without one.',
    ],
    [
      'a name for a unique key in .attributes()',
      totals()
        .attributes(({ fields, constraints }) => ({
          uniques: [constraints.unique([fields.region], { name: 'totals_key' })],
        }))
        .sql({ view: 'customer_totals' }),
      'names a unique key "totals_key" in .attributes()',
    ],
    [
      'an attribute this version does not know',
      totals()
        .attributes(() => ({ checks: [] }) as object)
        .sql({ view: 'customer_totals' }),
      'states `checks` in .attributes(), which is not allowed for a view. Remove it.',
    ],
    [
      'a property of a unique key this version does not know',
      totals()
        .attributes(({ fields, constraints }) => ({
          uniques: [{ ...constraints.unique([fields.region]), nullsNotDistinct: true }],
        }))
        .sql({ view: 'customer_totals' }),
      'states `nullsNotDistinct` for a unique key in .attributes().',
    ],
    [
      'an option of a relation this version does not know',
      model('Totals', {
        fields: totalFields,
        relations: {
          customer: rel
            .belongsTo(Customer, { from: 'customerId', to: 'id' })
            .sql({ index: true } as object),
        },
      }).sql({ view: 'customer_totals' }),
      'states `index` in .sql() of the relation "customer"',
    ],
    [
      'the foreign key of a relation',
      model('Totals', {
        fields: totalFields,
        relations: {
          customer: rel
            .belongsTo(Customer, { from: 'customerId', to: 'id' })
            .sql({ fk: { onDelete: 'cascade' } }),
        },
      }).sql({ view: 'customer_totals' }),
      'gives the relation "customer" a foreign key with .sql({ fk }). Remove it and keep the relation.',
    ],
  ])('refuses %s', (_, view, message) => {
    const attempt = () => build({ Customer, Totals: view });
    expect(attempt).toThrow(
      refused(
        'CONTRACT.ARGUMENT_INVALID',
        'Model "Totals" is read from the view "customer_totals"',
      ),
    );
    expect(attempt).toThrow(message);
  });

  it.each(['managed', 'tolerated'] as const)('refuses the control policy %s', (control) => {
    expect(() => build({ Totals: totals().sql({ view: 'customer_totals', control }) })).toThrow(
      refused('CONTRACT.ARGUMENT_INVALID', `the control policy "${control}"`),
    );
  });

  it.each([[42], [''], [null]])('refuses the view name %j', (view) => {
    expect(() => build({ Totals: totals().sql({ view } as { view: string }) })).toThrow(
      refused('CONTRACT.ARGUMENT_INVALID', 'Model "Totals" needs the name of the view'),
    );
  });
});

describe('a table and a view', () => {
  it('may not share a name, and neither may two views', () => {
    const Same = model('Same', { fields: { id: field.column(int) } });
    expect(() => build({ Totals, Same: Same.sql({ table: 'customer_totals' }), Customer })).toThrow(
      refused('CONTRACT.NAME_DUPLICATE', 'a table already has that name'),
    );
    expect(() => build({ Totals, Same: Same.sql({ view: 'customer_totals' }), Customer })).toThrow(
      refused('CONTRACT.NAME_DUPLICATE', 'another view already has that name'),
    );
  });

  it('refuses a foreign key from a table to the view', () => {
    const Order = model('Order', {
      fields: { id: field.column(int).id(), customerId: field.column(int) },
      relations: {
        totals: rel
          .belongsTo(Totals, { from: 'customerId', to: 'customerId' })
          .sql({ fk: { onDelete: 'cascade' } }),
      },
    });
    expect(() => build({ Customer, Totals, Order })).toThrow(
      refused('CONTRACT.FOREIGN_KEY_INVALID', 'which is read from view "customer_totals"'),
    );
  });
});

import postgresAdapter from '@internal/adapter-postgres/runtime';
import { BigDecimal } from '@internal/postgres/runtime';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { rejectionShape } from './error-shape';
import type { Contract } from './fixtures/decimal-postgres/generated/contract';
import contractJson from './fixtures/decimal-postgres/generated/contract.json' with {
  type: 'json',
};
import { type IncludeStrategy, includeStrategies, withIncludeStrategy } from './helpers';
import { timeouts, withCollectionRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const MANY_DIGITS = '-123456789012345678901234567890.123456789012345678901234567891';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
function contextOf(strategy: IncludeStrategy) {
  return createExecutionContext<Contract>({
    contract: withIncludeStrategy(contract, strategy),
    stack: createSqlExecutionStack({
      target: postgresTarget,
      adapter: postgresAdapter,
      extensions: [],
    }),
  });
}

function collections(runtime: PgIntegrationRuntime, strategy: IncludeStrategy) {
  const context = contextOf(strategy);
  return {
    invoices: new Collection({ runtime, context }, 'Invoice', { namespaceId: 'public' }),
    lines: new Collection({ runtime, context }, 'InvoiceLine', { namespaceId: 'public' }),
    prices: new Collection({ runtime, context }, 'Price', { namespaceId: 'public' }),
  };
}

async function setupTables(runtime: PgIntegrationRuntime): Promise<void> {
  await runtime.query('drop table if exists decimal_price');
  await runtime.query('drop table if exists decimal_invoice_line');
  await runtime.query('drop table if exists decimal_invoice');
  await runtime.query(`
    create table decimal_invoice (
      id integer primary key,
      total numeric not null,
      rebate numeric,
      printed numeric not null
    )
  `);
  await runtime.query(`
    create table decimal_price (
      id integer primary key,
      amount numeric not null unique,
      history numeric[] not null
    )
  `);
  await runtime.query(`
    create table decimal_invoice_line (
      id integer primary key,
      invoice_id integer not null references decimal_invoice(id),
      amount numeric not null
    )
  `);
}

const described = (value: unknown) =>
  value instanceof BigDecimal ? { bigDecimal: value.toString() } : value;

describe.each(includeStrategies)('integration/Decimal on PostgreSQL (%s)', (strategy) => {
  it('emits pg/numeric-bigdecimal@1 for Decimal and pg/numeric@1 for Decimal(as: string)', () => {
    const columns = contractJson.storage.namespaces.public.entries.table.decimal_invoice.columns;
    expect({
      total: columns.total.codecId,
      rebate: columns.rebate.codecId,
      printed: columns.printed.codecId,
    }).toEqual({
      total: 'pg/numeric-bigdecimal@1',
      rebate: 'pg/numeric-bigdecimal@1',
      printed: 'pg/numeric@1',
    });
  });

  it(
    'writes and reads a BigDecimal with more than 20 significant digits, NaN and both infinities, and reads Decimal(as: string) as text',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupTables(runtime);
        const { invoices } = collections(runtime, strategy);

        await invoices.create({
          id: 1,
          total: new BigDecimal(MANY_DIGITS),
          rebate: null,
          printed: '12.50',
        });
        await invoices.create({
          id: 2,
          total: new BigDecimal('NaN'),
          rebate: new BigDecimal('Infinity'),
          printed: '-0.10',
        });
        await invoices.create({
          id: 3,
          total: new BigDecimal('-Infinity'),
          rebate: new BigDecimal('0.000000000000000000000000000001'),
          printed: 'NaN',
        });

        const rows = await invoices
          .select('id', 'total', 'rebate', 'printed')
          .orderBy((invoice) => invoice.id.asc())
          .all();

        expect({
          allBigDecimal: rows.every(
            (row) =>
              row.total instanceof BigDecimal &&
              (row.rebate === null || row.rebate instanceof BigDecimal),
          ),
          nanIsNaN: rows[1]?.total.isNaN(),
          rows: rows.map((row) => ({
            id: row.id,
            total: described(row.total),
            rebate: described(row.rebate),
            printed: row.printed,
          })),
        }).toEqual({
          allBigDecimal: true,
          nanIsNaN: true,
          rows: [
            { id: 1, total: { bigDecimal: MANY_DIGITS }, rebate: null, printed: '12.50' },
            {
              id: 2,
              total: { bigDecimal: 'NaN' },
              rebate: { bigDecimal: 'Infinity' },
              printed: '-0.10',
            },
            {
              id: 3,
              total: { bigDecimal: '-Infinity' },
              rebate: { bigDecimal: '0.000000000000000000000000000001' },
              printed: 'NaN',
            },
          ],
        });
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'filters and orders by a BigDecimal, comparing values rather than text',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupTables(runtime);
        const { invoices } = collections(runtime, strategy);
        await invoices.create({ id: 1, total: new BigDecimal('12.5'), rebate: null, printed: '0' });
        await invoices.create({ id: 2, total: new BigDecimal('9'), rebate: null, printed: '0' });

        const equal = await invoices
          .select('id')
          .where((invoice) => invoice.total.eq(new BigDecimal('12.50')))
          .all();
        const greater = await invoices
          .select('id')
          .where((invoice) => invoice.total.gt(new BigDecimal('10')))
          .all();
        const ordered = await invoices
          .select('id')
          .orderBy((invoice) => invoice.total.asc())
          .all();

        expect({ equal, greater, ordered }).toEqual({
          equal: [{ id: 1 }],
          greater: [{ id: 1 }],
          ordered: [{ id: 2 }, { id: 1 }],
        });
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'carries a BigDecimal through an include without losing a digit',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupTables(runtime);
        const { invoices, lines } = collections(runtime, strategy);
        await invoices.create({ id: 1, total: new BigDecimal('1'), rebate: null, printed: '1' });
        await lines.create({ id: 1, invoiceId: 1, amount: new BigDecimal(MANY_DIGITS) });

        const rows = await invoices
          .select('id')
          .include('lines', (line) => line.select('id', 'amount'))
          .all();

        expect(
          rows.map((row) => ({
            id: row.id,
            lines: row.lines.map((line) => ({ id: line.id, amount: described(line.amount) })),
          })),
        ).toEqual([{ id: 1, lines: [{ id: 1, amount: { bigDecimal: MANY_DIGITS } }] }]);
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'writes and reads a Decimal list holding more than 20 significant digits, NaN and trailing zeros',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupTables(runtime);
        const { prices } = collections(runtime, strategy);
        await prices.create({
          id: 1,
          amount: new BigDecimal('1'),
          history: [new BigDecimal(MANY_DIGITS), new BigDecimal('NaN'), new BigDecimal('1.50')],
        });

        const rows = await prices.select('id', 'history').all();

        expect(rows.map((row) => ({ id: row.id, history: row.history.map(described) }))).toEqual([
          {
            id: 1,
            history: [{ bigDecimal: MANY_DIGITS }, { bigDecimal: 'NaN' }, { bigDecimal: '1.5' }],
          },
        ]);
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'finds rows by a unique Decimal written as a BigDecimal, in concurrent lookups',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupTables(runtime);
        const { prices } = collections(runtime, strategy);
        await prices.create({ id: 1, amount: new BigDecimal('2.40'), history: [] });
        await prices.create({ id: 2, amount: new BigDecimal(MANY_DIGITS), history: [] });

        const found = await Promise.all([
          prices.select('id', 'amount').first({ amount: new BigDecimal('2.4') }),
          prices.select('id', 'amount').first({ amount: new BigDecimal(MANY_DIGITS) }),
          prices.select('id', 'amount').first({ amount: new BigDecimal('7') }),
        ]);

        expect(
          found.map((row) => (row === null ? null : { id: row.id, amount: described(row.amount) })),
        ).toEqual([
          { id: 1, amount: { bigDecimal: '2.4' } },
          { id: 2, amount: { bigDecimal: MANY_DIGITS } },
          null,
        ]);
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'refuses decimal text written to a bare Decimal field, naming Decimal(as: string)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupTables(runtime);
        const { invoices } = collections(runtime, strategy);
        const shape = await rejectionShape(
          invoices.create({
            id: 1,
            total: '12.50' as never,
            rebate: null,
            printed: '12.50',
          }),
        );
        expect(shape).toMatchObject({
          code: 'RUNTIME.ENCODE_FAILED',
          message: "Codec 'pg/numeric-bigdecimal@1' writes a BigDecimal, but received a string.",
        });
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );
});

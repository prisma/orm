import type { BigNumber } from '@internal/postgres/runtime';
import type { Collection } from '@internal/sql-orm-client';
import { describe, expectTypeOf, test } from 'vitest';
import type {
  Contract,
  FieldInputTypes,
  FieldOutputTypes,
} from './fixtures/decimal-postgres/generated/contract';

declare const invoices: Collection<Contract, 'Invoice'>;

describe('a PostgreSQL Decimal field', () => {
  test('is typed BigNumber in the emitted contract, and Decimal(as: string) as text', () => {
    type Invoice = FieldOutputTypes['public']['Invoice'];
    type InvoiceInput = FieldInputTypes['public']['Invoice'];
    expectTypeOf<Invoice['total']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<Invoice['rebate']>().toEqualTypeOf<BigNumber | null>();
    expectTypeOf<InvoiceInput['total']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<Invoice['printed']>().toEqualTypeOf<string>();
  });

  test('reads as a BigNumber through the ORM', () => {
    const rows = invoices.select('total', 'rebate', 'printed').all();
    type Row = Awaited<typeof rows>[number];
    expectTypeOf<Row['total']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<Row['rebate']>().toEqualTypeOf<BigNumber | null>();
    expectTypeOf<Row['printed']>().toEqualTypeOf<string>();
  });

  test('a value read from a row is a BigNumber to its methods, a variable and create', async () => {
    const [row] = await invoices.select('id', 'total').all();
    if (row === undefined) return;
    const sum: BigNumber = row.total.plus(row.total);
    const kept: BigNumber = row.total;
    expectTypeOf(kept).toEqualTypeOf<BigNumber>();
    expectTypeOf(
      invoices.create({ id: row.id + 1, total: row.total, rebate: sum, printed: '1' }),
    ).resolves.toExtend<object>();
  });

  test('answers sum, avg, min and max as a BigNumber, and avgDecimal as text', () => {
    const result = invoices.aggregate((agg) => ({
      sum: agg.sum('total'),
      avg: agg.avg('total'),
      min: agg.min('total'),
      max: agg.max('total'),
      exactMean: agg.avgDecimal('total'),
    }));
    type Result = Awaited<typeof result>;
    expectTypeOf<Result['sum']>().toEqualTypeOf<BigNumber | null>();
    expectTypeOf<Result['avg']>().toEqualTypeOf<BigNumber | null>();
    expectTypeOf<Result['min']>().toEqualTypeOf<BigNumber | null>();
    expectTypeOf<Result['max']>().toEqualTypeOf<BigNumber | null>();
    expectTypeOf<Result['exactMean']>().toEqualTypeOf<string | null>();
  });
});

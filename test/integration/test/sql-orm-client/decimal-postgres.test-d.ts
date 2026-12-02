import type { BigDecimal } from '@internal/postgres/runtime';
import type { Collection } from '@internal/sql-orm-client';
import { describe, expectTypeOf, test } from 'vitest';
import type {
  Contract,
  FieldInputTypes,
  FieldOutputTypes,
} from './fixtures/decimal-postgres/generated/contract';

declare const invoices: Collection<Contract, 'Invoice'>;

describe('a PostgreSQL Decimal field', () => {
  test('is typed BigDecimal in the emitted contract, and Decimal(as: string) as text', () => {
    type Invoice = FieldOutputTypes['public']['Invoice'];
    type InvoiceInput = FieldInputTypes['public']['Invoice'];
    expectTypeOf<Invoice['total']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<Invoice['rebate']>().toEqualTypeOf<BigDecimal | null>();
    expectTypeOf<InvoiceInput['total']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<Invoice['printed']>().toEqualTypeOf<string>();
  });

  test('reads as a BigDecimal through the ORM', () => {
    const rows = invoices.select('total', 'rebate', 'printed').all();
    type Row = Awaited<typeof rows>[number];
    expectTypeOf<Row['total']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<Row['rebate']>().toEqualTypeOf<BigDecimal | null>();
    expectTypeOf<Row['printed']>().toEqualTypeOf<string>();
  });

  test('a value read from a row is a BigDecimal to its methods, a variable and create', async () => {
    const [row] = await invoices.select('id', 'total').all();
    if (row === undefined) return;
    const sum: BigDecimal = row.total.plus(row.total);
    const kept: BigDecimal = row.total;
    expectTypeOf(kept).toEqualTypeOf<BigDecimal>();
    expectTypeOf(
      invoices.create({ id: row.id + 1, total: row.total, rebate: sum, printed: '1' }),
    ).resolves.toExtend<object>();
  });

  test('answers sum, avg, min and max as a BigDecimal, and avgDecimal as text', () => {
    const result = invoices.aggregate((agg) => ({
      sum: agg.sum('total'),
      avg: agg.avg('total'),
      min: agg.min('total'),
      max: agg.max('total'),
      exactMean: agg.avgDecimal('total'),
    }));
    type Result = Awaited<typeof result>;
    expectTypeOf<Result['sum']>().toEqualTypeOf<BigDecimal | null>();
    expectTypeOf<Result['avg']>().toEqualTypeOf<BigDecimal | null>();
    expectTypeOf<Result['min']>().toEqualTypeOf<BigDecimal | null>();
    expectTypeOf<Result['max']>().toEqualTypeOf<BigDecimal | null>();
    expectTypeOf<Result['exactMean']>().toEqualTypeOf<string | null>();
  });
});

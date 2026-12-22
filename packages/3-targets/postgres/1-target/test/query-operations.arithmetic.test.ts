import { BinaryExpr, ColumnRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { postgresQueryOperations } from '../src/core/query-operations';

type CT = {
  'pg/int4@1': { input: number; output: number; traits: 'equality' | 'order' | 'numeric' };
  'pg/unboundedint@1': { input: bigint; output: bigint; traits: 'equality' | 'order' | 'numeric' };
  'pg/numeric@1': { input: string; output: string; traits: 'equality' | 'order' | 'numeric' };
};

const int4 = {
  codecId: 'pg/int4@1' as const,
  nullable: false as const,
  codec: { codecId: 'pg/int4@1' },
};
const column = (name: string) => new ExpressionImpl(ColumnRef.of('post', name), int4);
const operations = postgresQueryOperations<CT>();

describe('the Postgres arithmetic operations', () => {
  it.each([
    ['add', operations.add, operations.add.impl(column('views'), column('bonus'))],
    ['subtract', operations.subtract, operations.subtract.impl(column('views'), column('bonus'))],
    ['multiply', operations.multiply, operations.multiply.impl(column('views'), column('bonus'))],
    ['divide', operations.divide, operations.divide.impl(column('views'), column('bonus'))],
  ] as const)(
    '%s builds a node of its operator of the first argument codec, with no self',
    (name, entry, result) => {
      expect(entry).not.toHaveProperty('self');
      expect(result.buildAst()).toEqual(
        new BinaryExpr(name, ColumnRef.of('post', 'views'), ColumnRef.of('post', 'bonus')),
      );
      expect(result.returnType).toEqual(int4);
    },
  );

  it('divide returns a numeric for an unbounded integer, which can hold a fraction', () => {
    const units = new ExpressionImpl(ColumnRef.of('ledger', 'units'), {
      codecId: 'pg/unboundedint@1' as const,
      nullable: false as const,
      codec: { codecId: 'pg/unboundedint@1' },
    });
    expect(operations.divide.impl(units, units).returnType).toEqual({
      codecId: 'pg/numeric@1',
      nullable: false,
      codec: { codecId: 'pg/numeric@1' },
    });
  });

  it('divide keeps the first argument codec reference, type parameters included, for every other numeric codec', () => {
    const price = {
      codecId: 'pg/numeric@1' as const,
      nullable: false as const,
      codec: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
    };
    const column = new ExpressionImpl(ColumnRef.of('item', 'price'), price);

    expect(operations.divide.impl(column, '3').returnType).toEqual(price);
  });
});

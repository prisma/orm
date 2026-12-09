import { BinaryExpr, ColumnRef, ParamRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { mysqlQueryOperations } from '../src/core/query-operations';

type Numeric = { input: number; output: number; traits: 'equality' | 'order' | 'numeric' };
type CT = {
  'mysql/int@1': Numeric;
  'mysql/decimal@1': Numeric;
  'mysql/decimal-bigdecimal@1': Numeric;
  'mysql/double@1': Numeric;
};

const column = <CodecId extends keyof CT>(codecId: CodecId) =>
  new ExpressionImpl(ColumnRef.of('t', 'c'), {
    codecId,
    nullable: true as const,
    codec: { codecId },
  });
const operations = mysqlQueryOperations<CT>();

describe('the MySQL arithmetic operations', () => {
  it.each([
    [
      'add',
      'add',
      'mysql/int@1',
      'mysql/int@1',
      operations.add,
      operations.add.impl(column('mysql/int@1'), 3),
    ],
    [
      'subtract',
      'subtract',
      'mysql/int@1',
      'mysql/int@1',
      operations.subtract,
      operations.subtract.impl(column('mysql/int@1'), 3),
    ],
    [
      'multiply',
      'multiply',
      'mysql/decimal@1',
      'mysql/decimal@1',
      operations.multiply,
      operations.multiply.impl(column('mysql/decimal@1'), 3),
    ],
    [
      'divide',
      'divide',
      'mysql/int@1',
      'mysql/decimal@1',
      operations.divide,
      operations.divide.impl(column('mysql/int@1'), 3),
    ],
    [
      'divide',
      'divide',
      'mysql/decimal@1',
      'mysql/decimal@1',
      operations.divide,
      operations.divide.impl(column('mysql/decimal@1'), 3),
    ],
    [
      'divide',
      'divide',
      'mysql/decimal-bigdecimal@1',
      'mysql/decimal-bigdecimal@1',
      operations.divide,
      operations.divide.impl(column('mysql/decimal-bigdecimal@1'), 3),
    ],
    [
      'divide',
      'divide',
      'mysql/double@1',
      'mysql/double@1',
      operations.divide,
      operations.divide.impl(column('mysql/double@1'), 3),
    ],
    [
      'integerDivide',
      'integerDivide',
      'mysql/int@1',
      'mysql/int@1',
      operations.integerDivide,
      operations.integerDivide.impl(column('mysql/int@1'), 3),
    ],
  ] as const)(
    '%s builds a %s node on %s and returns %s, with no self',
    (_name, op, self, codecId, entry, result) => {
      expect(entry).not.toHaveProperty('self');
      expect(result.buildAst()).toEqual(
        new BinaryExpr(op, ColumnRef.of('t', 'c'), ParamRef.of(3, { codec: { codecId: self } })),
      );
      expect(result.returnType).toEqual({ codecId, nullable: true, codec: { codecId } });
    },
  );

  it('divide returns a bare decimal for a decimal column, without the column precision and scale', () => {
    const price = new ExpressionImpl(ColumnRef.of('t', 'price'), {
      codecId: 'mysql/decimal@1' as const,
      nullable: false as const,
      codec: { codecId: 'mysql/decimal@1', typeParams: { precision: 10, scale: 2 } },
    });

    expect(operations.divide.impl(price, 3).returnType).toEqual({
      codecId: 'mysql/decimal@1',
      nullable: false,
      codec: { codecId: 'mysql/decimal@1' },
    });
  });
});

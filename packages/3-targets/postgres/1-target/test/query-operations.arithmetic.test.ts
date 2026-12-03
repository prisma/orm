import { BinaryExpr, ColumnRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { postgresQueryOperations } from '../src/core/query-operations';

const int4 = { codecId: 'pg/int4@1', nullable: false, codec: { codecId: 'pg/int4@1' } };
const column = (name: string) => new ExpressionImpl(ColumnRef.of('post', name), int4);

describe('the Postgres arithmetic operations', () => {
  it.each(['add', 'subtract', 'multiply', 'divide'] as const)(
    '%s builds a node of its operator of the first argument codec, with no self',
    (name) => {
      const entry = postgresQueryOperations()[name];
      const result = entry.impl(column('views'), column('bonus'));

      expect(entry).not.toHaveProperty('self');
      expect(result.buildAst()).toEqual(
        new BinaryExpr(name, ColumnRef.of('post', 'views'), ColumnRef.of('post', 'bonus')),
      );
      expect(result.returnType).toEqual(int4);
    },
  );
});

import { createPostgresAdapter } from '@internal/adapter-postgres/adapter';
import { validateSqlContractFully } from '@internal/sql-contract/validators';
import {
  type AnyExpression,
  ColumnRef,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { sqlFamilyQueryOperations } from '@internal/sql-relational-core/query-operations';
import { describe, expect, it } from 'vitest';
import { contract as contractJson } from '../fixtures/contract';
import type { Contract } from '../fixtures/generated/contract';

const contract = validateSqlContractFully<Contract>(contractJson);
const { add, subtract, multiply } = sqlFamilyQueryOperations();
const int4 = { codecId: 'pg/int4@1', nullable: false, codec: { codecId: 'pg/int4@1' } };
const column = (name: string) => new ExpressionImpl(ColumnRef.of('users', name), int4);

function render(expression: { buildAst(): AnyExpression }): string {
  const ast = SelectAst.from(TableSource.named('users')).withProjection([
    ProjectionItem.of('value', expression.buildAst()),
  ]);
  return createPostgresAdapter().lower(ast, { contract }).sql;
}

describe('the SQL family operations on Postgres', () => {
  it('render a nested call with the inner operation in parentheses', () => {
    expect(render(multiply.impl(add.impl(column('id'), 1), 2))).toBe(
      'SELECT (("users"."id" + $1) * $2) AS "value" FROM "users"',
    );
  });

  it('keep the grouping of a right-nested subtraction', () => {
    expect(render(subtract.impl(column('id'), subtract.impl(column('id'), 1)))).toBe(
      'SELECT ("users"."id" - ("users"."id" - $1)) AS "value" FROM "users"',
    );
  });
});

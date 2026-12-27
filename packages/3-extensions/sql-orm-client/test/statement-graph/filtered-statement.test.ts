import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import {
  BinaryExpr,
  ColumnRef,
  ParamRef,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../../3-targets/postgres/2-adapter/src/core/types';
import { deriveParamsFromAst } from '../../src/query-plan-meta';
import { FilterData } from '../../src/statement-graph/filter-data';
import type { StatementAst } from '../../src/statement-graph/node';
import { baseContract } from '../collection-fixtures';
import { printExpression } from './print-expression';
import {
  columnMappings,
  deleteUsers,
  findUsers,
  nameIsAda,
  positions,
  recordingRun,
  updateUsers,
} from './statements';

const idIs = (value: number) => ({
  condition: BinaryExpr.eq(ColumnRef.of('users', 'id'), ParamRef.of(value)),
  key: { id: value },
});
const emailColumn = columnMappings('users', 'users', [['email', 'email']]).map(
  ([source]) => source,
);
const [filterFrom] = positions();
const adapter = createPostgresAdapter();
const postgresContract = blindCast<PostgresContract, 'the test contract targets postgres'>(
  baseContract,
);

function keyMatches(
  mapping: ReturnType<typeof columnMappings>,
  rows: readonly Record<string, unknown>[],
) {
  const edge = new FilterData(filterFrom, mapping);
  return rows.map((row) => edge.output(row));
}

function lower(ast: StatementAst) {
  return adapter.lower(ast, {
    contract: postgresContract,
    params: deriveParamsFromAst(ast).params,
  });
}

function whereOf(ast: StatementAst): string | undefined {
  return ast.kind === 'insert' || ast.where === undefined
    ? undefined
    : printExpression(ast.where, 'users');
}

describe.each([
  ['Find', () => findUsers([nameIsAda]), 'select'],
  ['Update', () => updateUsers({ email: 'a@b.c' }, nameIsAda, ['id']), 'update'],
  ['Delete', () => deleteUsers(nameIsAda, ['id']), 'delete'],
] as const)('%s', (_name, make, kind) => {
  it('holds its statement as SQL AST and is frozen', () => {
    const node = make();

    expect(node.ast.kind).toBe(kind);
    expect(Object.isFrozen(node)).toBe(true);
  });

  it('runs its statement as it is when the filter slot has no edge', async () => {
    const node = make();
    const run = recordingRun([{ id: 1 }]);

    const rows = await node.execute(
      { filter: null, payload: null, link: null, state: null, requires: null },
      run,
    );

    expect(rows).toEqual([{ id: 1 }]);
    expect(run.queried).toEqual([node.ast]);
  });

  it('adds the conditions of one edge to its where, as an IN list when each compares one column with a value', async () => {
    const run = recordingRun();

    await make().execute(
      { filter: [[idIs(7), idIs(8)]], payload: null, link: null, state: null, requires: null },
      run,
    );

    expect(run.queried.map(whereOf)).toEqual(["(name = 'Ada' and id in (7, 8))"]);
  });

  it('keeps an OR between conditions on different columns or with no value parameter', async () => {
    const run = recordingRun();
    const emailIs = {
      condition: BinaryExpr.eq(ColumnRef.of('users', 'email'), ParamRef.of('a')),
      key: { email: 'a' },
    };
    const idIsName = {
      condition: BinaryExpr.eq(ColumnRef.of('users', 'id'), ColumnRef.of('users', 'name')),
      key: {},
    };

    await make().execute(
      { filter: [[idIs(7), emailIs]], payload: null, link: null, state: null, requires: null },
      run,
    );
    await make().execute(
      { filter: [[idIs(7), idIsName]], payload: null, link: null, state: null, requires: null },
      run,
    );

    expect(run.queried.map(whereOf)).toEqual([
      "(name = 'Ada' and (id = 7 or email = 'a'))",
      "(name = 'Ada' and (id = 7 or id = name))",
    ]);
  });

  it('puts and between the edges', async () => {
    const run = recordingRun();

    await make().execute(
      {
        filter: [[idIs(7)], [idIs(8), idIs(9)]],
        payload: null,
        link: null,
        state: null,
        requires: null,
      },
      run,
    );

    expect(run.queried.map(whereOf)).toEqual(["(name = 'Ada' and id = 7 and id in (8, 9))"]);
  });

  it('returns no rows and runs nothing when an edge has no source row', async () => {
    const run = recordingRun([{ id: 1 }]);

    const rows = await make().execute(
      { filter: [[idIs(7)], []], payload: null, link: null, state: null, requires: null },
      run,
    );

    expect(rows).toEqual([]);
    expect(run.queried).toEqual([]);
    expect(run.executed).toEqual([]);
  });

  it('returns no rows and runs nothing when a node it requires produced no row', async () => {
    const run = recordingRun([{ id: 1 }]);

    expect(
      await make().execute(
        { filter: null, payload: null, link: null, state: null, requires: [[]] },
        run,
      ),
    ).toEqual([]);
    expect(run).toMatchObject({ queried: [], executed: [] });
  });

  it('gives a node that also returns the columns it is asked for, once each', () => {
    const node = make();

    const widened = node.withReturning([...emailColumn, ...node.returns]);

    expect(widened).toBeInstanceOf(node.constructor);
    expect(widened.returns.map((column) => column.alias)).toEqual(['id', 'email']);
    expect(node.returns.map((column) => column.alias)).toEqual(['id']);
  });
});

describe.each([
  ['Update', () => updateUsers({ email: 'a@b.c' }, nameIsAda)],
  ['Delete', () => deleteUsers(nameIsAda)],
] as const)('%s that returns no column', (_name, make) => {
  it('gives the affected row count', async () => {
    const node = make();
    const run = recordingRun([], 3);

    expect(
      await node.execute(
        { filter: null, payload: null, link: null, state: null, requires: null },
        run,
      ),
    ).toEqual({ affectedRows: 3 });
    expect(run.executed).toEqual([node.ast]);
    expect(run.queried).toEqual([]);
  });

  it('returns columns once it is asked to', async () => {
    const run = recordingRun([{ email: 'a@b.c' }]);

    const rows = await make()
      .withReturning(emailColumn)
      .execute({ filter: null, payload: null, link: null, state: null, requires: null }, run);

    expect(rows).toEqual([{ email: 'a@b.c' }]);
    expect(run.executed).toEqual([]);
  });
});

describe.each([
  ['Update', () => updateUsers({ email: 'a@b.c' }, nameIsAda)],
  ['Delete', () => deleteUsers(nameIsAda)],
] as const)('%s with a link edge', (_name, make) => {
  const linkedTo = (value: number) =>
    BinaryExpr.in(
      ColumnRef.of('users', 'id'),
      SubqueryExpr.of(
        SelectAst.from(TableSource.named('posts'))
          .withProjection([ProjectionItem.of('user_id', ColumnRef.of('posts', 'user_id'))])
          .withWhere(BinaryExpr.eq(ColumnRef.of('posts', 'id'), ParamRef.of(value))),
      ),
    );

  it('adds the condition of each source row to its where, with or between the rows and and between the edges', async () => {
    const run = recordingRun([], 1);

    await make().execute(
      {
        filter: [[idIs(7)]],
        payload: null,
        link: [[linkedTo(1), linkedTo(2)], [linkedTo(3)]],
        state: null,
        requires: null,
      },
      run,
    );

    expect(run.executed.map(whereOf)).toEqual([
      "(name = 'Ada' and id = 7 and (id in (select user_id from posts where id = 1) or id in (select user_id from posts where id = 2)) and id in (select user_id from posts where id = 3))",
    ]);
  });

  it('returns no rows and runs nothing when a link edge has no source row', async () => {
    const run = recordingRun([], 1);

    const result = await make().execute(
      { filter: null, payload: null, link: [[]], state: null, requires: null },
      run,
    );

    expect(result).toEqual([]);
    expect(run).toMatchObject({ queried: [], executed: [] });
  });
});

describe('key lists as array parameters', () => {
  it('binds more keys than the PostgreSQL limit as one array parameter for delete and update', async () => {
    const rows = Array.from({ length: 65_536 }, (_, index) => ({ id: index + 1 }));
    const matches = keyMatches(columnMappings('users', 'users', [['id', 'id']]), rows);
    const run = recordingRun();

    await deleteUsers(undefined, ['id']).execute(
      { filter: [matches], link: null, state: null, requires: null },
      run,
    );
    await updateUsers({ name: 'Ada' }, undefined, ['id']).execute(
      { filter: [matches], payload: null, link: null, state: null, requires: null },
      run,
    );

    expect(run.queried).toHaveLength(2);
    const deleteAst = run.queried[0];
    const updateAst = run.queried[1];
    if (deleteAst === undefined || updateAst === undefined) {
      throw new Error('both statements should have run');
    }
    expect(deriveParamsFromAst(deleteAst).params).toEqual([rows.map(({ id }) => id)]);
    expect(lower(deleteAst).sql).toContain('"users"."id" = ANY($1::int4[])');
    expect(deriveParamsFromAst(updateAst).params).toEqual(['Ada', rows.map(({ id }) => id)]);
    expect(lower(updateAst).sql).toContain('"users"."id" = ANY($2::int4[])');
  });

  it('binds a composite key list as one array parameter per column with unnest', async () => {
    const rows = Array.from({ length: 70_000 }, (_, index) => ({
      id: index + 1,
      name: `name-${index + 1}`,
    }));
    const matches = keyMatches(
      columnMappings('users', 'users', [
        ['id', 'id'],
        ['name', 'name'],
      ]),
      rows,
    );
    const run = recordingRun();

    await deleteUsers(undefined, ['id']).execute(
      { filter: [matches], link: null, state: null, requires: null },
      run,
    );
    await updateUsers({ name: 'Ada' }, undefined, ['id']).execute(
      { filter: [matches], payload: null, link: null, state: null, requires: null },
      run,
    );

    expect(run.queried).toHaveLength(2);
    const deleteAst = run.queried[0];
    const updateAst = run.queried[1];
    if (deleteAst === undefined || updateAst === undefined) {
      throw new Error('both statements should have run');
    }
    const ids = rows.map(({ id }) => id);
    const names = rows.map(({ name }) => name);
    expect(deriveParamsFromAst(deleteAst).params).toEqual([ids, names]);
    expect(lower(deleteAst).sql).toContain('unnest($1::int4[], $2::text[])');
    expect(deriveParamsFromAst(updateAst).params).toEqual(['Ada', ids, names]);
    expect(lower(updateAst).sql).toContain('unnest($2::int4[], $3::text[])');
  });
});

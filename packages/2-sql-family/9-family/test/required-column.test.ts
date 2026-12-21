import { asNamespaceId, crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import {
  requiredColumnMeta,
  requiredColumnOf,
  requiredColumnsOfMigration,
  rowsWithoutValueFailure,
  rowsWithoutValueSummary,
} from '../src/core/migrations/required-column';
import { contractOf } from './statement-fixtures';

const step = (meta?: Record<string, unknown>) => ({
  description: 'ensure no NULL values in "note"',
  sql: 'SELECT …',
  ...(meta === undefined ? {} : { meta }),
});

describe('requiredColumnOf', () => {
  it('reads the column a step checks before it becomes required, and nothing from other meta', () => {
    expect([
      requiredColumnOf(step(requiredColumnMeta('Item', 'note', 'nullValues'))),
      requiredColumnOf(step(requiredColumnMeta('User', 'code', 'newField'))),
      requiredColumnOf(step(requiredColumnMeta('User', 'email', 'backfillMissedRows'))),
      requiredColumnOf(
        step(
          requiredColumnMeta('task', 'severity', 'nullValues', {
            discriminatorColumn: 'type',
            values: ['bug'],
          }),
        ),
      ),
      requiredColumnOf(step({ convertedColumn: { table: 'Item', column: 'note', by: 'cast' } })),
      requiredColumnOf(step()),
    ]).toEqual([
      { table: 'Item', column: 'note', reason: 'nullValues' },
      { table: 'User', column: 'code', reason: 'newField' },
      { table: 'User', column: 'email', reason: 'backfillMissedRows' },
      {
        table: 'task',
        column: 'severity',
        reason: 'nullValues',
        variants: { discriminatorColumn: 'type', values: ['bug'] },
      },
      undefined,
      undefined,
    ]);
  });
});

describe('rowsWithoutValueSummary', () => {
  it('counts the rows that hold NULL, or that a new required column has no value for', () => {
    expect([
      rowsWithoutValueSummary({ table: 'Item', column: 'note', reason: 'nullValues' }, 3),
      rowsWithoutValueSummary({ table: 'Item', column: 'note', reason: 'nullValues' }, 1),
      rowsWithoutValueSummary({ table: 'User', column: 'code', reason: 'newField' }, 2),
      rowsWithoutValueSummary({ table: 'User', column: 'email', reason: 'backfillMissedRows' }, 1),
    ]).toEqual([
      '3 rows of "Item" hold NULL in "note", so it cannot become required.',
      '1 row of "Item" holds NULL in "note", so it cannot become required.',
      '"User" has 2 rows, so the new required column "code" cannot be added: it can be added to an empty table only.',
      '1 row of "User" still holds NULL in "email" after its backfill step, so it cannot become required.',
    ]);
  });

  it('counts only the rows of the variants a column is required in', () => {
    const variants = { discriminatorColumn: 'type', values: ['bug', 'epic'] };
    expect([
      rowsWithoutValueSummary(
        { table: 'task', column: 'severity', reason: 'nullValues', variants },
        2,
      ),
      rowsWithoutValueSummary({ table: 'task', column: 'rank', reason: 'newField', variants }, 1),
      rowsWithoutValueSummary(
        { table: 'task', column: 'rank', reason: 'backfillMissedRows', variants },
        3,
      ),
    ]).toEqual([
      `2 rows of "task" whose "type" is 'bug' or 'epic' hold NULL in "severity", so it cannot become required.`,
      `"task" has 1 row whose "type" is 'bug' or 'epic', so the new column "rank" cannot be required while they have no value.`,
      `3 rows of "task" whose "type" is 'bug' or 'epic' still hold NULL in "rank" after its backfill step, so it cannot become required.`,
    ]);
  });
});

describe('requiredColumnsOfMigration', () => {
  const op = (...marks: ReturnType<typeof requiredColumnMeta>[]) => ({
    precheck: marks.map((meta) => step(meta)),
    execute: [step()],
    postcheck: [],
  });
  const operations = [
    op(requiredColumnMeta('Item', 'a', 'newField')),
    op(),
    op(requiredColumnMeta('Item', 'b', 'nullValues'), requiredColumnMeta('Item', 'c', 'newField')),
    op(requiredColumnMeta('Item', 'd', 'nullValues')),
  ];

  it('reads the marks of every operation of the migration that holds the failed operation', () => {
    expect(
      requiredColumnsOfMigration(
        operations,
        [{ operationCount: 1 }, { operationCount: 2 }, { operationCount: 1 }],
        1,
      ).map(({ operationIndex, required }) => [operationIndex, required.column]),
    ).toEqual([
      [2, 'b'],
      [2, 'c'],
    ]);
  });

  it('reads the whole plan when the edges do not cover the operation', () => {
    expect(
      requiredColumnsOfMigration(operations, [], 3).map(({ required }) => required.column),
    ).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('rowsWithoutValueFailure', () => {
  const contract = contractOf({ Item: { table: 'Item', fields: { a: 'a', b: 'b', c: 'c' } } });
  const mark = (column: string, reason: 'nullValues' | 'newField', operationIndex: number) => ({
    operation: undefined,
    operationIndex,
    required: { table: 'Item', column, reason },
  });
  const field = (name: string) => ({
    kind: 'field',
    namespaceId: asNamespaceId('app'),
    model: 'Item',
    field: name,
  });

  it('names the first mark of the failed operation with rows, then every other mark with rows until a count fails', async () => {
    const rows: Record<string, number | Error> = {
      a: 0,
      b: 3,
      c: 2,
      x: new Error('no such column'),
    };
    const failure = await rowsWithoutValueFailure({
      failed: [mark('a', 'nullValues', 1), mark('b', 'nullValues', 1)],
      others: [
        mark('b', 'nullValues', 1),
        mark('c', 'newField', 2),
        mark('x', 'newField', 3),
        mark('a', 'newField', 4),
      ],
      count: async ({ required }) => {
        const counted = rows[required.column] ?? 0;
        if (counted instanceof Error) throw counted;
        return counted;
      },
      contract,
    });
    expect(failure).toEqual({
      summary: '3 rows of "Item" hold NULL in "b", so it cannot become required.',
      reports: [
        { field: field('b'), reason: 'nullValues', rows: 3, operationIndex: 1 },
        { field: field('c'), reason: 'newField', rows: 2, operationIndex: 2 },
      ],
    });
  });

  const inSchema = (
    schema: string,
    column: string,
    operationIndex: number,
    reason: 'nullValues' | 'backfillMissedRows' = 'nullValues',
  ) => ({
    operation: { schema },
    operationIndex,
    required: { table: 'Item', column, reason },
  });
  const schemaOf = ({ operation }: { readonly operation: { readonly schema: string } }) =>
    operation.schema;

  it('reports one table and column once for each schema it is in', async () => {
    const failure = await rowsWithoutValueFailure({
      failed: [inSchema('a', 'a', 0)],
      others: [inSchema('a', 'b', 1), inSchema('b', 'b', 2)],
      count: async () => 2,
      schemaOf,
      contract,
    });
    expect(failure?.reports.map(({ operationIndex }) => operationIndex)).toEqual([0, 1, 2]);
  });

  it('reports the failed table and column again for another schema', async () => {
    const failure = await rowsWithoutValueFailure({
      failed: [inSchema('a', 'a', 0)],
      others: [inSchema('a', 'a', 0), inSchema('b', 'a', 1)],
      count: async () => 2,
      schemaOf,
      contract,
    });
    expect(failure?.reports.map(({ operationIndex }) => operationIndex)).toEqual([0, 1]);
  });

  it('reports marks on the same values of two discriminator columns separately', async () => {
    const byDiscriminator = (discriminatorColumn: string, operationIndex: number) => ({
      operation: { schema: 'public' },
      operationIndex,
      required: {
        table: 'Item',
        column: 'a',
        reason: 'nullValues' as const,
        variants: { discriminatorColumn, values: ['bug'] },
      },
    });
    const failure = await rowsWithoutValueFailure({
      failed: [byDiscriminator('type', 0)],
      others: [byDiscriminator('category', 1)],
      count: async () => 2,
      schemaOf,
      contract,
    });
    expect(failure?.reports.map(({ operationIndex }) => operationIndex)).toEqual([0, 1]);
  });

  it('reports a failed backfill once, though the next operation also marks its column', async () => {
    const backfill = inSchema('public', 'a', 0, 'backfillMissedRows');
    const failure = await rowsWithoutValueFailure({
      failed: [backfill],
      others: [backfill, inSchema('public', 'a', 1)],
      count: async () => 2,
      schemaOf,
      contract,
    });
    expect(failure?.reports.map(({ operationIndex, reason }) => [operationIndex, reason])).toEqual([
      [0, 'backfillMissedRows'],
    ]);
  });

  it('marks every report when the target says its data transforms take an invariant', async () => {
    const failure = await rowsWithoutValueFailure({
      failed: [mark('a', 'nullValues', 0)],
      others: [mark('b', 'nullValues', 0)],
      count: async () => 2,
      contract,
      dataTransformTakesInvariant: true,
    });
    expect(
      failure?.reports.map(({ dataTransformTakesInvariant }) => dataTransformTakesInvariant),
    ).toEqual([true, true]);
  });

  it('reports nothing when no mark of the failed operation has rows', async () => {
    expect(
      await rowsWithoutValueFailure({
        failed: [mark('a', 'nullValues', 0)],
        others: [mark('c', 'newField', 1)],
        count: async () => 0,
        contract,
      }),
    ).toBeUndefined();
  });
});

describe('rowsWithoutValueFailure for a column variants share', () => {
  const tables = contractOf({
    Task: { table: 'task', fields: { type: 'type' } },
    Bug: { table: 'task', base: 'Task', fields: { severity: 'severity' } },
    Epic: { table: 'task', base: 'Task', fields: { severity: 'severity' } },
  });
  const app = tables.domain.namespaces['app'];
  const task = app?.models['Task'];
  if (app === undefined || task === undefined) throw new Error('fixture has no Task');
  const contract = {
    ...tables,
    domain: {
      namespaces: {
        app: {
          ...app,
          models: {
            ...app.models,
            Task: {
              ...task,
              discriminator: { field: 'type' },
              variants: { bug: crossRef('Bug', 'app'), epic: crossRef('Epic', 'app') },
            },
          },
        },
      },
    },
  };
  const field = (model: string) => ({
    kind: 'field',
    namespaceId: asNamespaceId('app'),
    model,
    field: 'severity',
  });

  it('counts and names the field of each variant whose rows lack a value', async () => {
    const counted: string[][] = [];
    const failure = await rowsWithoutValueFailure({
      failed: [
        {
          operation: undefined,
          operationIndex: 0,
          required: {
            table: 'task',
            column: 'severity',
            reason: 'nullValues',
            variants: { discriminatorColumn: 'type', values: ['bug', 'epic'] },
          },
        },
      ],
      others: [],
      count: async ({ required }) => {
        counted.push([...(required.variants?.values ?? [])]);
        return required.variants?.values[0] === 'bug' ? 0 : 2;
      },
      contract,
    });
    expect({ counted, failure }).toEqual({
      counted: [['bug'], ['epic']],
      failure: {
        summary: `2 rows of "task" whose "type" is 'epic' hold NULL in "severity", so it cannot become required.`,
        reports: [{ field: field('Epic'), reason: 'nullValues', rows: 2, operationIndex: 0 }],
      },
    });
  });
});

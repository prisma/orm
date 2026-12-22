import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { sql } from '@internal/sql-contract/sql-expression';
import { autoincrement } from '@internal/sql-contract-ts/contract-builder';
import { describe, expect, it } from 'vitest';
import type { DescribeCollectionRowsOptions } from '../../src/collection-dispatch';
import { createCollectionTables } from '../../src/collection-tables';
import {
  conflictKeysOf,
  requireRowsThatCanConflict,
  requireUpsertThatCanConflict,
  resolveConflict,
  rowThatCannotConflict,
} from '../../src/statement-graph/conflict-keys';
import { createRowsOf } from '../../src/statement-graph/storage-rows';
import { emptyState } from '../../src/types';
import { defineContract, field, model } from '../contract-builder';
import { getTestContext } from '../helpers';
import { generatedContext } from './generated-keys-contract';

const context: DescribeCollectionRowsOptions['context'] = getTestContext();
const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };

describe('conflictKeysOf', () => {
  it.each([
    ['skip without conflictOn', 'skip', [], [['id'], ['email']]],
    ['connect without conflictOn', 'connect', [], [['id']]],
    ['skip with conflictOn', 'skip', ['email', 'name'], [['email', 'name']]],
    ['connect with conflictOn', 'connect', ['email'], [['email']]],
  ] as const)('gives the keys of %s', (_, onConflict, conflictColumns, keys) => {
    expect(
      conflictKeysOf(context.contract, 'public', 'users', onConflict, conflictColumns),
    ).toEqual(keys);
  });
});

describe('resolveConflict', () => {
  it.each([
    ['skip', 'skip on any unique key of the table'],
    ['connect', 'connect on the primary key'],
  ] as const)(
    'refuses an empty conflictOn with %s, saying what leaving it out does',
    (onConflict, omitted) => {
      expect(() =>
        resolveConflict(
          context.contract,
          { action: 'create()', modelName: 'User', meta: {} },
          'public',
          { onConflict, conflictOn: [] },
          ['skip', 'connect'],
          undefined,
        ),
      ).toThrow(
        expect.objectContaining({
          code: 'ORM.ARGUMENT_INVALID',
          message: `create() on model "User" takes no empty conflictOn. Leave conflictOn out to ${omitted}, or name the fields of one key: ['id'], ['email'].`,
        }),
      );
    },
  );
});

const invitedBy = [['invited_by_id']];

describe('rowThatCannotConflict', () => {
  it.each([
    ['its own value', 'User', invitedBy, [{ ...ada, invitedById: 2 }], [], undefined],
    ['a create default the ORM fills in', 'Tag', [['id']], [{ name: 'Go' }], [], undefined],
    ['a column the parent link fills in', 'User', invitedBy, [ada], ['invited_by_id'], undefined],
    [
      'null, at the first such row',
      'User',
      invitedBy,
      [
        { ...ada, invitedById: 2 },
        { ...ada, invitedById: null },
      ],
      [],
      1,
    ],
    ['an auto-increment column', 'Counter', [['id']], [{ label: 'a', slug: 's' }], [], 0],
    [
      'an auto-increment column next to a key with a value',
      'Counter',
      [['id'], ['slug']],
      [{ label: 'a', slug: 's' }],
      [],
      undefined,
    ],
    ['a database default', 'Note', [['id']], [{ body: 'a' }], [], 0],
  ] as const)('counts %s', (_, modelName, keys, rows, parentLink, expected) => {
    const rowContext = modelName === 'Counter' || modelName === 'Note' ? generatedContext : context;
    const storageRows = createRowsOf(
      {
        context: rowContext,
        state: emptyState(createCollectionTables(rowContext.contract, 'public', modelName)),
        modelName,
        namespaceId: 'public',
      },
      rows,
    );

    expect(rowThatCannotConflict(storageRows, keys, new Set(parentLink))).toBe(expected);
  });
});

describe('the row check of onConflict skip on a table', () => {
  const Badge = model('Badge', {
    fields: {
      id: field.column(int4Column).default(autoincrement()).id(),
      code: field.column(textColumn),
    },
  }).sql(({ cols, constraints }) => ({
    table: 'badges',
    indexes: [constraints.index([cols.code], { unique: true })],
  }));
  const Log = model('Log', { fields: { message: field.column(textColumn) } }).sql({
    table: 'logs',
  });
  const lowerCodeIndex = (table: string) =>
    model(table === 'events' ? 'Event' : 'Stamp', {
      fields:
        table === 'events'
          ? { code: field.column(textColumn) }
          : {
              id: field.column(int4Column).default(autoincrement()).id(),
              code: field.column(textColumn),
            },
    }).sql(({ constraints }) => ({
      table,
      indexes: [
        constraints.index({ expression: sql`(lower(code))`, unique: true, name: `${table}_code` }),
      ],
    }));
  const Event = lowerCodeIndex('events');
  const Stamp = lowerCodeIndex('stamps');
  const contract = defineContract({ models: { Badge, Log, Event, Stamp } });
  const call = { action: 'createAll()', modelName: 'Badge', meta: { method: 'createAll()' } };

  it.each([
    ['a table whose only unique structure is an expression index', 'Event', 'events'],
    [
      'a row that gives only the columns of an expression index next to a generated key',
      'Stamp',
      'stamps',
    ],
  ])(
    'accepts %s, since the database decides whether the expression collides',
    (_case, modelName, tableName) => {
      expect(() =>
        requireRowsThatCanConflict(
          contract,
          { ...call, modelName },
          { namespaceId: 'public', tableName },
          { onConflict: 'skip', columns: [] },
          [{ code: 'gold' }],
          () => [],
        ),
      ).not.toThrow();
    },
  );

  it('accepts a row that gives only the column of a unique index next to a generated key', () => {
    expect(
      requireRowsThatCanConflict(
        contract,
        call,
        { namespaceId: 'public', tableName: 'badges' },
        { onConflict: 'skip', columns: [] },
        [{ code: 'gold' }],
        () => [],
      ),
    ).toEqual([['id'], ['code']]);
  });

  it('refuses a table with no primary key, unique constraint or unique index', () => {
    expect(() =>
      requireRowsThatCanConflict(
        contract,
        { ...call, modelName: 'Log' },
        { namespaceId: 'public', tableName: 'logs' },
        { onConflict: 'skip', columns: [] },
        [{ message: 'hello' }],
        () => [],
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'createAll() on model "Log" has nothing to skip on: table "logs" has no primary key, unique constraint or unique index, so onConflict "skip" cannot skip any row',
        meta: { method: 'createAll()', problem: 'no-conflict-key' },
      }),
    );
  });

  it('refuses onConflict connect without conflictOn on a table with no primary key', () => {
    const nested = {
      action: 'create() nested mutation for relation "logs"',
      modelName: 'Log',
      meta: { kind: 'create', relation: 'logs' },
    };

    expect(() =>
      requireRowsThatCanConflict(
        contract,
        nested,
        { namespaceId: 'public', tableName: 'logs' },
        { onConflict: 'connect', columns: [] },
        [{ message: 'hello' }],
        () => [],
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'create() nested mutation for relation "logs" on model "Log" has nothing to connect on: table "logs" has no primary key, so onConflict "connect" needs conflictOn',
        meta: { kind: 'create', relation: 'logs', problem: 'no-conflict-key' },
      }),
    );
  });
});

describe('requireUpsertThatCanConflict', () => {
  const Seat = model('Seat', {
    fields: {
      id: field.column(int4Column).default(autoincrement()).id(),
      tenant: field.column(textColumn).defaultSql("current_setting('app.tenant')").unique(),
      room: field.column(textColumn).default('main').optional(),
      number: field.column(int4Column).optional(),
    },
  })
    .attributes(({ fields, constraints }) => ({
      uniques: [constraints.unique([fields.room, fields.number])],
    }))
    .sql({ table: 'seats' });
  const contract = defineContract({ models: { Seat } });
  const check = (create: Record<string, unknown>, conflictColumns: readonly string[]) => () =>
    requireUpsertThatCanConflict(
      contract,
      'Seat',
      { namespaceId: 'public', tableName: 'seats' },
      create,
      conflictColumns,
    );

  it.each([
    ['a value for every conflict column', { room: 'main', number: 0 }, ['room', 'number']],
    ['a column left to a literal default', { number: 1 }, ['room', 'number']],
    ['a column left to a default the database computes', { number: 1 }, ['tenant']],
    ['null in a column that is not a conflict column', { id: 1, number: null }, ['id']],
  ])('accepts %s', (_case, create, conflictColumns) => {
    expect(check(create, conflictColumns)).not.toThrow();
  });

  it.each([
    ['null', { room: 'main', number: null }, ['room', 'number'], 'number'],
    ['no value', { room: 'main' }, ['room', 'number'], 'number'],
    ['undefined', { room: 'main', number: undefined }, ['room', 'number'], 'number'],
    ['null in place of a literal default', { room: null, number: 1 }, ['room', 'number'], 'room'],
    ['null in every column', { room: null, number: null }, ['room', 'number'], 'room", "number'],
    ['a column left to an auto-increment number', { number: 1 }, ['id'], 'id'],
  ])('refuses %s', (_case, create, conflictColumns, missing) => {
    expect(check(create, conflictColumns)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `upsert() on model "Seat" cannot match an existing row: create gives no value for conflict column "${missing}"`,
        meta: {
          method: 'upsert()',
          model: 'Seat',
          problem: 'row-cannot-conflict',
          conflictKeys: [conflictColumns],
        },
      }),
    );
  });
});

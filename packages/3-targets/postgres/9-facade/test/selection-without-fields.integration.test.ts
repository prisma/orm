import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '../src/exports/contract-builder';
import postgres from '../src/exports/runtime';

const text = { codecId: 'pg/text@1' } as const;
const Item = model('Item', {
  fields: { id: field.column(text).id(), label: field.column(text) },
});
const Note = model('Note', {
  fields: { id: field.column(text).id(), itemId: field.column(text) },
  relations: { item: rel.belongsTo(Item, { from: 'itemId', to: 'id' }) },
}).sql({ table: 'notes' });
const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Item: Item.relations({ notes: rel.hasMany(Note, { by: 'itemId' }) }).sql({ table: 'items' }),
    Note,
    Log: model('Log', { fields: { label: field.column(text) } }).sql({ table: 'logs' }),
  },
});

/** `select()` without a field, which the types refuse and untyped code can call. */
interface Untyped {
  select(): Untyped;
  where(filter: unknown): Untyped;
  all(): PromiseLike<unknown>;
  create(data: unknown): Promise<unknown>;
  createAll(data: unknown): PromiseLike<unknown>;
  upsert(data: unknown): Promise<unknown>;
  updateFirst(data: unknown): Promise<unknown>;
  updateAll(data: unknown): PromiseLike<unknown>;
  deleteFirst(): Promise<unknown>;
  deleteAll(): PromiseLike<unknown>;
}

const withNote = (id: string) => (notes: Untyped) => notes.create([{ id }]);

describe('select() without a field', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;
  let items: Untyped;
  let logs: Untyped;

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    await pool.query('CREATE TABLE items (id TEXT PRIMARY KEY, label TEXT NOT NULL)');
    await pool.query('CREATE TABLE notes (id TEXT PRIMARY KEY, "itemId" TEXT NOT NULL)');
    await pool.query('CREATE TABLE logs (label TEXT NOT NULL)');
    const db = postgres({ contract, pg: pool, verifyContractSignature: false });
    items = (db.orm.public.Item as unknown as Untyped).select();
    logs = (db.orm.public.Log as unknown as Untyped).select();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('DELETE FROM items');
    await pool.query('DELETE FROM notes');
    await pool.query('DELETE FROM logs');
    await pool.query("INSERT INTO items VALUES ('a', 'x'), ('b', 'x'), ('c', 'y')");
    await pool.query("INSERT INTO logs VALUES ('x'), ('x'), ('y')");
  });

  const stored = async (table: 'items' | 'logs', column: string) =>
    (await pool.query(`SELECT ${column} AS value FROM ${table} ORDER BY 1`)).rows.map(
      ({ value }) => value,
    );

  it.each<[string, () => PromiseLike<unknown>, unknown, string[]]>([
    ['all()', () => items.where({ label: 'x' }).all(), [{}, {}], ['a', 'b', 'c']],
    [
      'create()',
      () => items.create({ id: 'd', label: 'z' }),
      { id: 'd', label: 'z' },
      ['a', 'b', 'c', 'd'],
    ],
    [
      'create() with a nested create',
      () => items.create({ id: 'd', label: 'z', notes: withNote('n') }),
      { id: 'd', label: 'z' },
      ['a', 'b', 'c', 'd'],
    ],
    [
      'createAll()',
      () => items.createAll([{ id: 'd', label: 'z' }]),
      [{ id: 'd', label: 'z' }],
      ['a', 'b', 'c', 'd'],
    ],
    [
      'upsert() of a new row',
      () => items.upsert({ create: { id: 'd', label: 'z' }, update: { label: 'w' } }),
      { id: 'd', label: 'z' },
      ['a', 'b', 'c', 'd'],
    ],
    [
      'upsert() of a stored row',
      () => items.upsert({ create: { id: 'a', label: 'z' }, update: { label: 'w' } }),
      { id: 'a', label: 'w' },
      ['a', 'b', 'c'],
    ],
    [
      'upsert() with a filter',
      () =>
        items
          .where({ label: 'w' })
          .upsert({ create: { id: 'd', label: 'w' }, update: { label: 'w' } }),
      { id: 'd', label: 'w' },
      ['a', 'b', 'c', 'd'],
    ],
    [
      'upsert() that changes nothing',
      () => items.upsert({ create: { id: 'a', label: 'z' }, update: {} }),
      { id: 'a', label: 'x' },
      ['a', 'b', 'c'],
    ],
    [
      'updateFirst()',
      () => items.where({ id: 'a' }).updateFirst({ label: 'w' }),
      { id: 'a', label: 'w' },
      ['a', 'b', 'c'],
    ],
    [
      'updateFirst() with a nested create',
      () => items.where({ id: 'a' }).updateFirst({ label: 'w', notes: withNote('n') }),
      { id: 'a', label: 'w' },
      ['a', 'b', 'c'],
    ],
    [
      'updateAll()',
      () => items.where({ id: 'a' }).updateAll({ label: 'w' }),
      [{ id: 'a', label: 'w' }],
      ['a', 'b', 'c'],
    ],
    ['deleteFirst() by key', () => items.where({ id: 'a' }).deleteFirst(), {}, ['b', 'c']],
    ['deleteFirst()', () => items.where({ label: 'y' }).deleteFirst(), {}, ['a', 'b']],
    [
      'deleteFirst() of no row',
      () => items.where({ id: 'z' }).deleteFirst(),
      null,
      ['a', 'b', 'c'],
    ],
    ['deleteAll()', () => items.where({ label: 'x' }).deleteAll(), [{}, {}], ['c']],
  ])(
    '%s returns the rows it reads, writes or deletes',
    async (_, call, returned, left) => {
      expect({ returned: await call(), left: await stored('items', 'id') }).toEqual({
        returned,
        left,
      });
    },
    timeouts.databaseOperation,
  );

  it.each<[string, () => PromiseLike<unknown>, unknown, string[]]>([
    ['create()', () => logs.create({ label: 'z' }), { label: 'z' }, ['x', 'x', 'y', 'z']],
    [
      'updateAll()',
      () => logs.where({ label: 'x' }).updateAll({ label: 'w' }),
      [{ label: 'w' }, { label: 'w' }],
      ['w', 'w', 'y'],
    ],
    ['deleteAll()', () => logs.where({ label: 'x' }).deleteAll(), [{}, {}], ['y']],
  ])(
    '%s on a table without a key returns the rows it writes or deletes',
    async (_, call, returned, left) => {
      expect({ returned: await call(), left: await stored('logs', 'label') }).toEqual({
        returned,
        left,
      });
    },
    timeouts.databaseOperation,
  );
});

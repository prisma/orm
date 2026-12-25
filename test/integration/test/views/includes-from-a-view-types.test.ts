/** The types a relation of a view can join on in PostgreSQL, and what the list of keys meets on its way to the database. */
import citext from '@internal/extension-citext/pack';
import citextRuntime from '@internal/extension-citext/runtime';
import {
  defineContract,
  nativeEnum,
  pg,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { and } from '@internal/sql-orm-client';
import {
  AndExpr,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  ParamRef,
  RawExpr,
} from '@internal/sql-relational-core/ast';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { capabilitiesFor, type Loading, loadings } from './includes-from-a-view-contract';

const Mood = nativeEnum('Mood', 'calm', 'cross').map('mood');

const contractOf = (loading: Loading) =>
  defineContract(
    {
      extensions: { citext },
      requiredCapabilities: capabilitiesFor(loading, [...postgres18, ...postgresDriver]),
    },
    ({ field, model, rel, type }) => {
      const columns = {
        text: field.column(type.String()).optional(),
        code: field.column(type.citext.Citext()).optional(),
        big: field.column(type.BigInt()).optional(),
        uid: field.column(type.Uuid()).optional(),
        mood: field.column(pg.enum(Mood)).optional(),
        amount: field.column(type.Decimal()).optional(),
        at: field.column(type.TimestamptzTemporal(6)).optional(),
        date: field.column(type.TimestamptzJsDate(3)).optional(),
        token: field.column(type.Bytes()).optional(),
        json: field.column(type.Jsonb()).optional(),
        precise: field.column(type.TimestamptzJsDate(6)).optional(),
        unstated: field.column(type.TimestamptzJsDate()).optional(),
        rounded: field.column(type.Jsonb()).optional(),
        document: field.column(type.PlainJson()).optional(),
      };
      const Ref = model('Ref', { fields: { id: field.column(type.Int()).id(), ...columns } }).sql({
        table: 'ref',
      });
      const Entry = model('Entry', {
        fields: { n: field.column(type.Int()), ...columns },
        relations: {
          byText: rel.hasMany(() => Ref, { by: 'text', localFields: 'text' }),
          byCode: rel.hasMany(() => Ref, { by: 'code', localFields: 'code' }),
          byBig: rel.hasMany(() => Ref, { by: 'big', localFields: 'big' }),
          byUid: rel.hasMany(() => Ref, { by: 'uid', localFields: 'uid' }),
          byMood: rel.hasMany(() => Ref, { by: 'mood', localFields: 'mood' }),
          byAmount: rel.hasMany(() => Ref, { by: 'amount', localFields: 'amount' }),
          byAt: rel.hasMany(() => Ref, { by: 'at', localFields: 'at' }),
          byDate: rel.hasMany(() => Ref, { by: 'date', localFields: 'date' }),
          byToken: rel.hasMany(() => Ref, { by: 'token', localFields: 'token' }),
          byJson: rel.hasMany(() => Ref, { by: 'json', localFields: 'json' }),
          byPrecise: rel.hasMany(() => Ref, { by: 'precise', localFields: 'precise' }),
          byUnstated: rel.hasMany(() => Ref, { by: 'unstated', localFields: 'unstated' }),
          byRounded: rel.hasMany(() => Ref, { by: 'rounded', localFields: 'rounded' }),
          byDocument: rel.hasMany(() => Ref, { by: 'document', localFields: 'document' }),
        },
      }).sql({ view: 'entry' });
      return { models: { Ref, Entry }, nativeEnums: [Mood] };
    },
  );

const columnsSql = `
  text text, code citext, big bigint, uid uuid, mood mood, amount numeric, at timestamptz(6),
  date timestamptz(3), token bytea, json jsonb, precise timestamptz(6), unstated timestamptz, rounded jsonb, document json`;

/** Two sets of values that a rounded number, a `Date` or a comparison without the type's own rules would confuse. */
const first = `'Ada', 'Ada', 9007199254740993, '0190a000-0000-7000-8000-000000000001', 'calm',
  9007199254740993.01, '2026-01-02 03:04:05.678901Z', '2026-01-02 03:04:05.678Z', '\\x0102', '{"a": [1, 2]}', '2026-01-02 03:04:05.678901Z', '2026-01-02 03:04:05.678901Z', '{"n": 9007199254740993}', '{}'`;
const second = `'ada', 'Bob', 9007199254740992, '0190a000-0000-7000-8000-000000000002', 'cross',
  9007199254740992.01, '2026-01-02 03:04:05.678902Z', '2026-01-02 03:04:05.679Z', '\\x0103', '{"a": [2, 1]}', '2026-01-02 03:04:05.678902Z', '2026-01-02 03:04:05.678Z', '{"n": 9007199254740992}', '{}'`;
const firstWrittenDifferently = `'Ada', 'aDA', 9007199254740993, '0190A000-0000-7000-8000-000000000001', 'calm',
  9007199254740993.0100, '2026-01-02 04:04:05.678901+01', '2026-01-02 03:04:05.678Z', '\\x0102', '{"a":[1,2]}', '2026-01-02 03:04:05.678901Z', '2026-01-02 03:04:05.678901Z', '{"n": 9007199254740993}', '{}'`;

let database: DevDatabase;

const connect = (loading: Loading, middleware: readonly SqlMiddleware[] = []) =>
  postgres({
    contract: contractOf(loading),
    url: database.connectionString,
    extensions: [citextRuntime],
    middleware: [...middleware],
    verifyContractSignature: false,
  });

async function using(
  db: ReturnType<typeof connect>,
  run: (entry: ReturnType<typeof connect>['orm']['public']['Entry']) => Promise<void>,
): Promise<void> {
  try {
    await run(db.orm.public.Entry);
  } finally {
    await db.close();
  }
}

beforeAll(async () => {
  database = await createDevDatabase();
  const client = new Client({ connectionString: database.connectionString });
  await client.connect();
  await client.query(`
    create extension if not exists citext;
    create type mood as enum ('calm', 'cross');
    create table ref (id int primary key, ${columnsSql});
    create table entry_data (n int not null, ${columnsSql});
    insert into ref values (1, ${first}), (2, ${second});
    insert into entry_data values (1, ${firstWrittenDifferently}), (2, ${second}), (4, ${first});
    insert into entry_data (n) values (3);
    insert into ref (id, json) values (2000, '1'), (2001, '"1"'), (2002, 'null');
    insert into entry_data (n, json) values (2000, '1'), (2001, '"1"'), (2002, 'null');
    insert into ref (id, text) select id, 'many ' || id from generate_series(1000, 1400) id;
    insert into entry_data (n, text) select n, 'many ' || n from generate_series(1000, 1400) n;
    create view entry as select * from entry_data;
  `);
  await client.end();
}, timeouts.spinUpPpgDev);

afterAll(() => database?.close(), timeouts.spinUpPpgDev);

describe.each(loadings)('a relation of a view, loaded in %s', (loading) => {
  it.each([
    'byText',
    'byCode',
    'byBig',
    'byUid',
    'byMood',
    'byAmount',
    'byAt',
    'byDate',
    'byToken',
    'byJson',
    'byPrecise',
    'byUnstated',
    'byRounded',
  ] as const)('matches the exact value of its column by the rules of its type: %s', (relation) =>
    using(connect(loading), async (entry) => {
      expect(
        await entry
          .select('n')
          .where((row) => row.n.lt(1000))
          .orderBy((row) => row.n.asc())
          .include(relation, (refs) => refs.select('id'))
          .all(),
      ).toEqual([
        { n: 1, [relation]: [{ id: 1 }] },
        { n: 2, [relation]: [{ id: 2 }] },
        { n: 3, [relation]: [] },
        { n: 4, [relation]: [{ id: 1 }] },
      ]);
    }),
  );

  it('keeps apart a number, a string of the same text and null in a JSON column', () =>
    using(connect(loading), async (entry) => {
      expect(
        await entry
          .select('n')
          .where((row) => row.n.gte(2000))
          .orderBy((row) => row.n.asc())
          .include('byJson', (refs) => refs.select('id'))
          .all(),
      ).toEqual([
        { n: 2000, byJson: [{ id: 2000 }] },
        { n: 2001, byJson: [{ id: 2001 }] },
        { n: 2002, byJson: [{ id: 2002 }] },
      ]);
    }));

  it('keeps the first row of each group with distinctOn(), and gives equal rows values of their own', () =>
    using(connect(loading), async (entry) => {
      const rows = await entry
        .select('n')
        .where((row) => row.n.in([1, 4]))
        .orderBy((row) => row.n.asc())
        .include('byMood', (refs) =>
          refs
            .select('id', 'json')
            .orderBy([(ref) => ref.mood.asc(), (ref) => ref.id.desc()])
            .distinctOn('mood'),
        )
        .all();
      const calm = [{ id: 1, json: { a: [1, 2] } }];
      expect(rows).toEqual([
        { n: 1, byMood: calm },
        { n: 4, byMood: calm },
      ]);
      expect(rows[1]?.byMood[0]?.json).not.toBe(rows[0]?.byMood[0]?.json);
    }));

  it('reads more different values than one statement takes', () =>
    using(connect(loading), async (entry) => {
      const rows = await entry
        .select('n')
        .where((row) => and(row.n.gte(1000), row.n.lt(2000)))
        .orderBy((row) => row.n.asc())
        .include('byText', (refs) => refs.select('id'))
        .all();
      expect(rows).toEqual(
        Array.from({ length: 401 }, (_, index) => ({
          n: 1000 + index,
          byText: [{ id: 1000 + index }],
        })),
      );
    }));

  it('works with middleware that adds a condition to every select from a table or view, and copies every parameter', () => {
    const copyParam = ({ value, codec }: ParamRef) => ParamRef.of(value, codec && { codec });
    const onlyWith = (source: string, column: string, value: number): SqlMiddleware => ({
      name: `only-${source}`,
      familyId: 'sql',
      async beforeCompile(draft) {
        const ast = draft.ast.rewrite({
          paramRef: copyParam,
          rawExpr: ({ parts, returns }) =>
            new RawExpr({
              parts: parts.map((part) =>
                typeof part !== 'string' && part.kind === 'param-ref' ? copyParam(part) : part,
              ),
              returns,
            }),
          select: (select) => {
            if (select.from?.kind !== 'table-source' || select.from.name !== source) return select;
            const condition = BinaryExpr.lte(
              ColumnRef.of(select.from.alias ?? source, column),
              LiteralExpr.of(value),
            );
            return select.withWhere(
              select.where === undefined ? condition : AndExpr.of([select.where, condition]),
            );
          },
        });
        return { ...draft, ast };
      },
    });
    return using(
      connect(loading, [onlyWith('entry', 'n', 2), onlyWith('ref', 'id', 1)]),
      async (entry) => {
        expect(
          await entry
            .select('n')
            .orderBy((row) => row.n.asc())
            .include('byUnstated', (refs) => refs.select('id'))
            .all(),
        ).toEqual([
          { n: 1, byUnstated: [{ id: 1 }] },
          { n: 2, byUnstated: [] },
        ]);
      },
    );
  });
});

it('fails loudly with middleware that adds a condition to every select, whatever it reads from', () => {
  const everywhere: SqlMiddleware = {
    name: 'everywhere',
    familyId: 'sql',
    async beforeCompile(draft) {
      const always = BinaryExpr.eq(LiteralExpr.of(1), LiteralExpr.of(1));
      const ast = draft.ast.rewrite({
        select: (select) =>
          select.withWhere(
            select.where === undefined ? always : AndExpr.of([select.where, always]),
          ),
      });
      return { ...draft, ast };
    },
  };
  return using(connect('one query per relation', [everywhere]), async (entry) => {
    await expect(entry.select('n').include('byBig').all()).rejects.toThrow('syntax error');
  });
});

it('refuses a relation on a column that PostgreSQL cannot compare, with one query per relation', () =>
  using(connect('one query per relation'), async (entry) => {
    await expect(entry.select('n').include('byDocument').all()).rejects.toMatchObject({
      code: 'ORM.ROW_IDENTITY_MISSING',
      message:
        'Cannot load include "byDocument" of model "Entry": "entry" is a view, so the included rows are matched by the relation\'s columns, and values of column "document" can\'t be compared for equality.',
      fix: 'Relate the models by a column of another type, or query the related model separately.',
      meta: { model: 'Entry', view: 'entry', include: 'byDocument', column: 'document' },
    });
  }));

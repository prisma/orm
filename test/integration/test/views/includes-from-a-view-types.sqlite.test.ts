/** The forms a value can have in SQLite, which compares what is stored: an include from a view has to find it in each. */
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { defineContract, sqlite3_39, sqliteDriver } from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { capabilitiesFor, type Loading, loadings } from './includes-from-a-view-contract';

const contractOf = (loading: Loading) =>
  defineContract(
    { requiredCapabilities: capabilitiesFor(loading, [...sqlite3_39, ...sqliteDriver]) },
    ({ field, model, rel, type }) => {
      const columns = {
        date: field.column(type.DateTime()).optional(),
        text: field.column(type.String()).optional(),
        big: field.column(type.BigInt()).optional(),
        amount: field.column(type.Decimal()).optional(),
        flag: field.column(type.Boolean()).optional(),
        float: field.column(type.Float()).optional(),
        token: field.column(type.Bytes()).optional(),
        json: field.column(type.Json()).optional(),
      };
      const Ref = model('Ref', { fields: { id: field.column(type.Int()).id(), ...columns } }).sql({
        table: 'ref',
      });
      const Entry = model('Entry', {
        fields: { n: field.column(type.Int()), ...columns },
        relations: {
          byDate: rel.hasMany(() => Ref, { by: 'date', localFields: 'date' }),
          byText: rel.hasMany(() => Ref, { by: 'text', localFields: 'text' }),
          byBig: rel.hasMany(() => Ref, { by: 'big', localFields: 'big' }),
          byAmount: rel.hasMany(() => Ref, { by: 'amount', localFields: 'amount' }),
          byFlag: rel.hasMany(() => Ref, { by: 'flag', localFields: 'flag' }),
          byFloat: rel.hasMany(() => Ref, { by: 'float', localFields: 'float' }),
          byToken: rel.hasMany(() => Ref, { by: 'token', localFields: 'token' }),
          byJson: rel.hasMany(() => Ref, { by: 'json', localFields: 'json' }),
        },
      }).sql({ view: 'entry' });
      return { models: { Ref, Entry } };
    },
  );

/** For each relation, SQL values of which no two are equal to SQLite, although Prisma reads some of them as the same value. */
const values = {
  byDate: [
    '1767323045678',
    "'2026-01-02 03:04:05'",
    "'2026-01-02T03:04:05.000Z'",
    "'2026-01-02T03:04:05.678901Z'",
    "'2026-01-02T03:04:05.678Z'",
  ],
  byText: ["'Ada'", "'Bob'"],
  byBig: ['9007199254740993', '9007199254740992', '1'],
  byAmount: ["'007.50'", "'7.50'", "'9007199254740993.01'"],
  byFlag: ['0', '1'],
  byFloat: ['0.1', '0.30000000000000004', '2.0'],
  byToken: ["x'0102'", "x'0103'"],
  byJson: ['\'{"a": 1}\'', '\'{"a":1}\'', "'1'", '\'"1"\'', "'null'", "'[9007199254740993]'"],
} as const;
type Relation = keyof typeof values;
const columnOf = (relation: Relation) => relation.slice(2).toLowerCase();

withTempDir(({ createTempDir }) => {
  let path: string;

  beforeAll(() => {
    path = join(createTempDir(), 'types.db');
    const db = new DatabaseSync(path);
    const columns =
      'date datetime, text text collate nocase, big integer, amount text, flag integer, float real, token blob, json text';
    db.exec(`
      create table ref (id integer primary key, ${columns});
      create table entry_data (n integer not null, ${columns});
      create view entry as select * from entry_data;
    `);
    let id = 0;
    for (const relation of Object.keys(values) as Relation[]) {
      for (const value of values[relation]) {
        id += 1;
        db.exec(`
          insert into ref (id, ${columnOf(relation)}) values (${id}, ${value});
          insert into entry_data (n, ${columnOf(relation)}) values (${id}, ${value});
        `);
      }
    }
    db.exec("insert into entry_data (n, text) values (100, 'aDA')");
    db.close();
  });

  afterAll(() => rmSync(dirname(path), { recursive: true, force: true }));

  describe.each(loadings)('a relation of a SQLite view, loaded in %s', (loading) => {
    it.each(Object.keys(values) as Relation[])(
      'finds each stored value by itself: %s',
      async (relation) => {
        const db = sqlite({ contract: contractOf(loading), path, verifyContractSignature: false });
        try {
          const rows = await db.orm.Entry.select('n')
            .orderBy((entry) => entry.n.asc())
            .include(relation, (refs) => refs.select('id'))
            .all();
          const found = rows.filter(
            (row) => (row as unknown as Record<Relation, unknown[]>)[relation].length > 0,
          );
          const before = Object.keys(values).slice(0, Object.keys(values).indexOf(relation));
          const first = before.reduce((sum, name) => sum + values[name as Relation].length, 1);
          const own = values[relation].map((_, index) => ({
            n: first + index,
            [relation]: [{ id: first + index }],
          }));
          expect(found).toEqual(
            relation === 'byText' ? [...own, { n: 100, byText: [{ id: first }] }] : own,
          );
        } finally {
          await db.close();
        }
      },
    );
  });
});

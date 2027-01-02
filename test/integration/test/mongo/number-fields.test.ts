/**
 * The validators of `Int`, `BigInt` and `Float` on a real MongoDB: each accepts a number in any BSON type when the field's type holds it exactly, and the client reads what it accepts.
 */

import {
  defineContract,
  enumType,
  field,
  member,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { acc } from '@internal/mongo-query-builder';
import { timeouts } from '@repo/test-utils';
import { type Db, Decimal128, Double, Int32, Long, type ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { withMongod } from './setup';

const numbers = {
  int: field.scalar(type.Int()),
  big: field.scalar(type.BigInt()),
  float: field.scalar(type.Float()),
};
const Level = enumType('Level', { codecId: 'mongo/int32@1' } as const, member('Five', 5));
const Rate = enumType(
  'Rate',
  { codecId: 'mongo/double@1' } as const,
  member('Five', 5),
  member('Half', 0.5),
);
const Inner = valueObject('Inner', { fields: numbers });

const Task = model('Task', {
  collection: 'tasks',
  fields: { _id: field.scalar(type.ObjectId()), kind: field.scalar(type.String()) },
  relations: { part: rel.hasOne('Part') },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const Bug = model('Bug', { base: Task, fields: numbers });
const Part = model('Part', { owner: Task, fields: numbers });

const contract = defineContract({
  enums: { Level, Rate },
  valueObjects: { Inner },
  models: {
    Task,
    Bug,
    Part,
    Reading: model('Reading', {
      collection: 'readings',
      fields: { _id: field.scalar(type.ObjectId()), name: field.scalar(type.String()), ...numbers },
    }),
    Place: model('Place', {
      collection: 'places',
      fields: {
        _id: field.scalar(type.ObjectId()),
        int: field.scalar(type.Int()).optional(),
        big: field.scalar(type.BigInt()).optional(),
        float: field.scalar(type.Float()).optional(),
        ints: field.scalar(type.Int()).many().optional(),
        bigs: field.scalar(type.BigInt()).many().optional(),
        floats: field.scalar(type.Float()).many().optional(),
        intGaps: field.scalar(type.Int()).many({ elementsNullable: true }).optional(),
        bigGaps: field.scalar(type.BigInt()).many({ elementsNullable: true }).optional(),
        floatGaps: field.scalar(type.Float()).many({ elementsNullable: true }).optional(),
        jsonGaps: field.scalar(type.Json()).many({ elementsNullable: true }).optional(),
        inner: field.valueObject(Inner).optional(),
      },
    }),
    Graded: model('Graded', {
      collection: 'graded',
      fields: {
        _id: field.scalar(type.ObjectId()),
        level: field.namedType(Level),
        rate: field.namedType(Rate),
      },
    }),
    BigKey: model('BigKey', {
      collection: 'bigKeys',
      fields: { _id: field.scalar(type.BigInt()), name: field.scalar(type.String()) },
    }),
    FloatKey: model('FloatKey', {
      collection: 'floatKeys',
      fields: { _id: field.scalar(type.Float()), name: field.scalar(type.String()) },
    }),
  },
});

async function createCollections(db: Db): Promise<void> {
  const collections = contract.storage.namespaces['unbound']?.entries.collection ?? {};
  for (const [name, { validator }] of Object.entries(collections)) {
    if (validator === undefined) throw new Error(`${name} has no validator`);
    await db.createCollection(name, {
      validator: { $jsonSchema: validator.jsonSchema },
      validationLevel: validator.validationLevel,
      validationAction: validator.validationAction,
    });
  }
}

const MAX_INT = 2147483647;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
type FieldName = keyof typeof numbers;
const EVERY: readonly FieldName[] = ['int', 'big', 'float'];

/** Each stored number with the fields whose type holds it. */
const CELLS: readonly (readonly [string, unknown, readonly FieldName[]])[] = [
  ['the int 5', new Int32(5), EVERY],
  ['the long 5', Long.fromNumber(5), EVERY],
  ['the double 5', new Double(5), EVERY],
  ['the largest int', new Int32(MAX_INT), EVERY],
  ['the largest int as a long', Long.fromNumber(MAX_INT), EVERY],
  ['the largest int as a double', new Double(MAX_INT), EVERY],
  ['the smallest int as a double', new Double(-MAX_INT - 1), EVERY],
  ['the long after the largest int', Long.fromNumber(MAX_INT + 1), ['big', 'float']],
  ['the double 3000000000', new Double(3_000_000_000), ['big', 'float']],
  ['the long 2^53 - 1', Long.fromNumber(MAX_SAFE), ['big', 'float']],
  ['the double 2^53 - 1', new Double(MAX_SAFE), ['big', 'float']],
  ['the long 2^53 + 1', Long.fromString('9007199254740993'), ['big']],
  ['the long 2^60, which a Float could hold', Long.fromString('1152921504606846976'), ['big']],
  ['the double 2^53', new Double(MAX_SAFE + 1), ['float']],
  ['the double 2.5', new Double(2.5), ['float']],
  ['NaN', new Double(Number.NaN), ['float']],
  ['infinity', new Double(Number.POSITIVE_INFINITY), ['float']],
  ['the decimal 5', Decimal128.fromString('5'), []],
  ['text', '5', []],
];

describe('the validator of a number field', () => {
  it(
    'accepts a number in any BSON type that the field holds exactly, wherever the field is',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const accepted = async (document: Record<string, unknown>, collection = 'places') =>
          db
            .collection(collection)
            .insertOne({ ...document })
            .then(
              () => true,
              (error: { code?: number }) => {
                if (error.code !== 121) throw error;
                return false;
              },
            );
        const good = { int: new Int32(1), big: Long.fromNumber(1), float: new Double(1) };

        const found: Record<string, unknown> = {};
        for (const [name, value] of CELLS) {
          const fits = async (
            documentOf: (field: FieldName) => Record<string, unknown>,
            collection?: string,
          ) => {
            const taken: FieldName[] = [];
            for (const each of EVERY)
              if (await accepted(documentOf(each), collection)) taken.push(each);
            return taken;
          };
          found[name] = [
            await fits((each) => ({ [each]: value })),
            await fits((each) => ({ [`${each}s`]: [good[each], value] })),
            await fits((each) => ({ [`${each}Gaps`]: [null, value] })),
            await fits((each) => ({ inner: { ...good, [each]: value } })),
            await fits((each) => ({ kind: 'bug', ...good, [each]: value }), 'tasks'),
            await fits(
              (each) => ({ kind: 'bug', ...good, part: { ...good, [each]: value } }),
              'tasks',
            ),
          ];
        }

        expect(found).toEqual(
          Object.fromEntries(CELLS.map(([name, , fields]) => [name, Array(6).fill(fields)])),
        );
        expect(await accepted({ int: null, big: null, float: null })).toBe(true);
        expect(await accepted({ jsonGaps: [null, { a: 1 }, 'x'] })).toBe(true);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'lets the client read, filter, sort, increment and sum them beside its own',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const orm = mongo({ contract, mongoClient: client, dbName }).orm;
        await orm.readings.create({ name: 'a', int: 1, big: 1n, float: 1 });
        const stored = (name: string, value: unknown) => ({
          name,
          int: value,
          big: value,
          float: value,
        });
        await db
          .collection('readings')
          .insertMany([
            stored('d', new Double(4)),
            stored('c', Long.fromNumber(3)),
            stored('b', new Int32(2)),
          ]);

        const row = (name: string, n: number) => ({ name, int: n, big: BigInt(n), float: n });
        const read = orm.readings.select('name', 'int', 'big', 'float');
        for (const each of EVERY) {
          expect(await read.orderBy({ [each]: 1 }).all()).toEqual([
            row('a', 1),
            row('b', 2),
            row('c', 3),
            row('d', 4),
          ]);
        }
        expect([
          await read.where({ int: 3 }).all(),
          await read.where({ big: 4n }).all(),
          await read.where({ float: 2 }).all(),
        ]).toEqual([[row('c', 3)], [row('d', 4)], [row('b', 2)]]);

        for (const name of ['b', 'c', 'd']) {
          await orm.readings
            .where({ name })
            .updateFirst((r) => [r.int.inc(1), r.big.inc(1n), r.float.inc(1)]);
        }
        expect(await read.orderBy({ int: 1 }).all()).toEqual([
          row('a', 1),
          row('b', 3),
          row('c', 4),
          row('d', 5),
        ]);

        const builder = mongo({ contract, mongoClient: client, dbName });
        const sums = async () => {
          const plan = builder.query
            .from('readings')
            .group((f) => ({
              _id: null,
              int: acc.sum(f.int),
              big: acc.sum(f.big),
              float: acc.sum(f.float),
            }))
            .build();
          return (await builder.runtime()).query(plan);
        };
        const mixed = await sums();
        expect(mixed).toEqual([{ _id: null, int: 13, big: 13, float: 13 }]);
        await db.collection('readings').deleteMany({});
        await orm.readings.createAll([row('a', 6), row('b', 7)]);
        expect(await sums()).toEqual(mixed);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'takes a member of an enum in each BSON type, and nothing else',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const graded = db.collection('graded');
        const fives = [new Int32(5), Long.fromNumber(5), new Double(5)];
        await graded.insertMany(fives.map((five) => ({ level: five, rate: five })));
        await expect(
          graded.insertOne({ level: new Int32(6), rate: new Int32(5) }),
        ).rejects.toMatchObject({ code: 121 });

        const orm = mongo({ contract, mongoClient: client, dbName }).orm;
        expect(await orm.graded.where({ level: 5, rate: 5 }).select('level', 'rate').all()).toEqual(
          Array(3).fill({ level: 5, rate: 5 }),
        );
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'works for a BigInt and a Float stored as _id',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const orm = mongo({ contract, mongoClient: client, dbName }).orm;
        await orm.bigKeys.create({ _id: 1n, name: 'own' });
        await orm.floatKeys.create({ _id: 0.5, name: 'own' });
        const script = { _id: 7 as unknown as ObjectId, name: 'script' };
        await db.collection('bigKeys').insertOne({ ...script });
        await db.collection('floatKeys').insertOne({ ...script });

        expect([
          await orm.bigKeys.orderBy({ _id: 1 }).all(),
          await orm.bigKeys.where({ _id: 7n }).all(),
          await orm.floatKeys.orderBy({ _id: 1 }).all(),
          await orm.floatKeys.where({ _id: 7 }).all(),
        ]).toEqual([
          [
            { _id: 1n, name: 'own' },
            { _id: 7n, name: 'script' },
          ],
          [{ _id: 7n, name: 'script' }],
          [
            { _id: 0.5, name: 'own' },
            { _id: 7, name: 'script' },
          ],
          [{ _id: 7, name: 'script' }],
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

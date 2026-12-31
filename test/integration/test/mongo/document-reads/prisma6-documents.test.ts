import { readFileSync } from 'node:fs';
import mongo from '@internal/mongo/runtime';
import { timeouts } from '@repo/test-utils';
import { BSON, Double, Int32, Long, ObjectId, Timestamp } from 'mongodb';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withMongoPort } from '../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

/** What the Prisma 6.19.3 client stored for three creates: one that leaves out what it can, one that leaves out the list of a composite value in a list, and one that sets the lists. */
const documents: BSON.Document[] = BSON.EJSON.parse(
  readFileSync(join(__dirname, '_fixture/documents.json'), 'utf-8'),
  { relaxed: false },
);

describe('documents that Prisma 6 wrote, read with the contract of the Prisma 6 schema', () => {
  it(
    'read as they did there, except that a list missing inside a composite value is empty and not null',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await mongoDb.collection('T').insertMany(documents);
        const scalars = {
          s: 'a',
          i: 5,
          i32: 6,
          f: 2,
          b: true,
          big: 9007199254740993n,
          dt: new Date('2020-01-02T03:04:05.678Z'),
          oid: '64aa64aa64aa64aa64aa64aa',
          bytes: new Uint8Array([1, 2]),
          role: 'ADMIN',
          json: { a: [1, null] },
        };
        const ids = documents.map(({ _id }) => _id.toHexString());

        expect(await db.T.orderBy({ id: 1 }).all().toArray()).toEqual([
          {
            ...scalars,
            id: ids[0],
            so: null,
            tags: [],
            point: { x: 1, s: [] },
            pointo: null,
            points: [],
          },
          {
            ...scalars,
            id: ids[1],
            so: null,
            tags: [],
            point: { x: 1, s: [] },
            pointo: null,
            points: [
              { x: 2, s: [] },
              { x: 3, s: ['b'] },
            ],
          },
          {
            ...scalars,
            id: ids[2],
            so: 'c',
            tags: ['a', 'b'],
            point: { x: 1, s: ['a'] },
            pointo: { x: 4, s: [] },
            points: [],
          },
        ]);
        expect(await db.T.where({ tags: [] }).all().toArray()).toEqual([]);
        expect(await mongoDb.collection('T').find({}, { promoteValues: false }).toArray()).toEqual(
          documents,
        );
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  // The values in the table "With a Prisma 6 schema" of upgrade-instructions/pending/mongo-reads-refuse/app/instructions.md, or the guide it was merged into.
  it(
    'fail for the values that Prisma 6 reads and Prisma 8 refuses',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        const hex = '64aa64aa64aa64aa64aa64aa';
        const refused = {
          s: new ObjectId(hex),
          oid: hex,
          i: new Double(5.5),
          i32: Long.fromNumber(2 ** 40),
          dt: new Timestamp({ t: 1700000000, i: 1 }),
          json: new Date(0),
          pointo: 'x',
          points: [null],
        };
        await mongoDb.collection('T').insertOne({ ...documents[0], ...refused });

        for (const field of Object.keys(refused) as (keyof typeof refused)[]) {
          await expect(db.T.select(field).all().toArray(), field).rejects.toMatchObject({
            code: 'RUNTIME.DECODE_FAILED',
            details: { collection: 'T', path: field === 'points' ? 'points.0' : field },
          });
        }
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'keep the check of a list after a pipeline writes a key inside it, and are refused without the list',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ contract, client, mongoDb }) => {
        const db = mongo({ contract, mongoClient: client, dbName: mongoDb.databaseName });
        const labelled = async () =>
          (await db.runtime())
            .query(
              db.query
                .from('T')
                .addFields((f) => ({ 'points.label': f.s }))
                .build(),
            )
            .toArray();
        const documentsOf = mongoDb.collection('T');
        await documentsOf.insertOne({ ...documents[0], points: [{ x: 2 }] });
        expect(await labelled()).toMatchObject([{ points: [{ x: 2, s: [], label: 'a' }] }]);

        await documentsOf.updateOne({}, { $set: { points: [{ x: 2 }, { x: 'x' }] } });
        await expect(labelled()).rejects.toMatchObject({ details: { path: 'points.1.x' } });

        await documentsOf.updateOne({}, { $unset: { points: '' } });
        await expect(labelled()).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
          message: expect.stringContaining('has a single value where a list belongs'),
          details: { path: 'points' },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'hold numbers in another BSON type of the same value',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        const numbers = { i: new Double(5), i32: Long.fromNumber(6), f: new Int32(2) };
        await mongoDb.collection('T').insertOne({ ...documents[0], ...numbers, big: new Int32(7) });
        expect(await db.T.select('i', 'i32', 'f', 'big').all().toArray()).toEqual([
          { i: 5, i32: 6, f: 2, big: 7n },
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

import { readFileSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import type { Document } from 'mongodb';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { type MongoPortContext, withMongoPort } from '../../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

/** The documents the Prisma 6.19.3 client stored for this schema with `create`, `createMany` and nested creates; the script that made them is in `projects/mongo-prisma6-reader/prisma6-probe/generated-ids`. */
const documents: Record<string, Document[]> = JSON.parse(
  readFileSync(join(__dirname, '_fixture/documents.json'), 'utf-8'),
);

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CUID_V1 = /^c[0-9a-z]{24}$/;
const CUID_V2 = /^[a-z][0-9a-z]{23}$/;
const ULID = /^[0-9A-Z]{26}$/;

function withPrisma6Documents(
  run: (context: MongoPortContext<Contract>) => Promise<void>,
): Promise<void> {
  return withMongoPort<Contract>({ contractJson }, async (context) => {
    for (const [collection, stored] of Object.entries(documents)) {
      await context.mongoDb.collection(collection).insertMany(stored);
    }
    await run(context);
  });
}

function prisma6Documents(collection: string): Document[] {
  const stored = documents[collection];
  if (stored === undefined) throw new Error(`no documents of ${collection}`);
  return stored;
}

describe('a Prisma 6 schema with generated ids and fields', () => {
  it(
    'the client reads each document the Prisma 6 client stored, and finds it by its id',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const [uuid] = prisma6Documents('Uuid');
        const [cuid] = prisma6Documents('Cuid');
        const [nanoid] = prisma6Documents('Nanoid');
        expect(await db.Uuid.where({ id: uuid?.['_id'] }).all().toArray()).toEqual([
          { id: uuid?.['_id'], token: uuid?.['token'], label: null },
        ]);
        expect(await db.Cuid.where({ id: cuid?.['_id'] }).all().toArray()).toEqual([
          { id: cuid?.['_id'], code: cuid?.['short_code'] },
        ]);
        expect(await db.Nanoid.where({ id: nanoid?.['_id'] }).all().toArray()).toEqual([
          { id: nanoid?.['_id'], slug: nanoid?.['slug'] },
        ]);

        const readIds = {
          Uuid4: await db.Uuid4.all().toArray(),
          Uuid7: await db.Uuid7.all().toArray(),
          Cuid2: await db.Cuid2.all().toArray(),
          Ulid: await db.Ulid.all().toArray(),
        };
        for (const [collection, rows] of Object.entries(readIds)) {
          expect(rows, collection).toEqual(
            prisma6Documents(collection).map(({ _id }) => ({ id: _id })),
          );
        }
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'the client adds documents with ids of the same kind, and version 2 CUIDs for cuid()',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        await db.Uuid.create({ label: 'new' });
        await db.Uuid4.create({});
        await db.Uuid7.create({});
        await db.Cuid.create({});
        await db.Cuid2.create({});
        await db.Ulid.create({});
        await db.Nanoid.create({});

        const kinds = {
          Uuid: { by6: UUID_V4, by8: UUID_V4 },
          Uuid4: { by6: UUID_V4, by8: UUID_V4 },
          Uuid7: { by6: UUID_V7, by8: UUID_V7 },
          Cuid: { by6: CUID_V1, by8: CUID_V2 },
          Cuid2: { by6: CUID_V2, by8: CUID_V2 },
          Ulid: { by6: ULID, by8: ULID },
          Nanoid: { by6: /^[\w-]{21}$/, by8: /^[\w-]{21}$/ },
        };
        for (const [collection, { by6, by8 }] of Object.entries(kinds)) {
          const before = prisma6Documents(collection).map(({ _id }) => _id);
          const added = (await mongoDb.collection(collection).find().toArray())
            .map(({ _id }) => String(_id))
            .filter((id) => !before.includes(id));
          expect(before[0], collection).toMatch(by6);
          expect(added, collection).toEqual([expect.stringMatching(by8)]);
        }
        const added = await mongoDb
          .collection('Cuid')
          .find()
          .sort({ $natural: -1 })
          .limit(1)
          .toArray();
        expect(added).toEqual([
          { _id: expect.stringMatching(CUID_V2), short_code: expect.stringMatching(CUID_V2) },
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'a relation joins children of both clients to one parent',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const parentId = prisma6Documents('Event')[0]?.['uuidId'];
        const added = await db.Event.create({ uuidId: parentId });

        const parent = await db.Uuid.where({ id: parentId }).include('events').first();

        expect(parent?.events.map(({ id }) => id).sort()).toEqual(
          [...prisma6Documents('Event').map(({ _id }) => _id), added.id].sort(),
        );
        expect(await db.Event.where({ id: added.id }).include('uuid').first()).toMatchObject({
          uuid: { id: parentId, label: 'parent' },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

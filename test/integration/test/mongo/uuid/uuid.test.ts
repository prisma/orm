import {
  defineContract,
  field,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { all } from '@internal/mongo-orm';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { MongoParamRef } from '@internal/mongo-value';
import { Binary, type Db, MongoClient, type MongoClientOptions, ObjectId, UUID } from 'mongodb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

const ada = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const bob = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const cid = 'c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const first = '00000000-0000-4000-8000-000000000001';
const second = '00000000-0000-4000-8000-000000000002';
const third = '00000000-0000-4000-8000-000000000003';

const bytesOf = (text: string) => new Uint8Array(Buffer.from(text.replaceAll('-', ''), 'hex'));

function connect(client: MongoClient, dbName: string) {
  return mongo({ contract: contractFromJson<Contract>(contractJson), mongoClient: client, dbName });
}

/** Runs `fn` with a Prisma client over a passed-in client that has `options`, and a plain driver handle, on a database the contract manages. */
function withClient(
  options: MongoClientOptions,
  fn: (db: ReturnType<typeof connect>, mongoDb: Db) => Promise<void>,
): Promise<void> {
  return withMongoPort<Contract>({ contractJson }, async ({ client, mongoDb }) => {
    const passedIn = new MongoClient(
      `mongodb://${client.options.hosts.map(String).join(',')}/?directConnection=true`,
      options,
    );
    const db = connect(passedIn, mongoDb.databaseName);
    try {
      await fn(db, mongoDb);
    } finally {
      await db.close();
      await passedIn.close();
    }
  });
}

const stored = (value: unknown) =>
  value instanceof Binary ? [value.sub_type, new UUID(value.value()).toString()] : value;

describe.each<[string, MongoClientOptions]>([
  ['the default options', {}],
  ['promoteBuffers: true', { promoteBuffers: true }],
])(
  'a Uuid field, over a client with %s',
  {
    timeout: timeouts.spinUpMongoMemoryServer,
  },
  (_name, options) => {
    it('is an _id in every read and write, and both keys of an include', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        const owner = { badge: null, tokens: [], device: null };

        const created = await orm.owners.create({ id: ada, name: 'Ada', tokens: [] });
        expect(created).toEqual({ id: ada, name: 'Ada', ...owner });
        expectTypeOf(created.id).toEqualTypeOf<string>();
        expectTypeOf(created.badge).toEqualTypeOf<string | null>();

        const posts = await orm.posts
          .createAll([
            { id: first, title: 'one', ownerId: ada },
            { id: second, title: 'two', ownerId: ada },
            { id: third, title: 'three', ownerId: bob },
          ])
          .toArray();
        expect(posts.map(({ id }) => id)).toEqual([first, second, third]);

        const raw = await mongoDb.collection('posts').findOne({ title: 'one' });
        expect([stored(raw?._id), stored(raw?.['ownerId'])]).toEqual([
          [4, first],
          [4, ada],
        ]);

        expect(await orm.owners.where({ id: ada }).first()).toEqual(created);
        expect(await orm.owners.where({ id: ada }).updateFirst({ name: 'Ada L.' })).toEqual({
          ...created,
          name: 'Ada L.',
        });

        const upsertBob = (name: string) =>
          orm.owners
            .where({ id: bob })
            .upsert({ create: { id: bob, name, tokens: [] }, update: { name } });
        expect(await upsertBob('Bob')).toEqual({ id: bob, name: 'Bob', ...owner });
        expect(await upsertBob('Bobby')).toEqual({ id: bob, name: 'Bobby', ...owner });
        expect(
          (await mongoDb.collection('owners').find().sort({ _id: 1 }).toArray()).map(({ _id }) =>
            stored(_id),
          ),
        ).toEqual([
          [4, ada],
          [4, bob],
        ]);

        const withOwner = await orm.posts.include('owner').orderBy({ id: 1 }).all();
        expect(withOwner.map(({ id, owner: found }) => [id, found?.id])).toEqual([
          [first, ada],
          [second, ada],
          [third, bob],
        ]);
        const withPosts = await orm.owners.include('posts').orderBy({ id: 1 }).all();
        expect(withPosts.map(({ id, posts: found }) => [id, found.map((post) => post.id)])).toEqual(
          [
            [ada, [first, second]],
            [bob, [third]],
          ],
        );

        const updated = await orm.posts
          .where({ ownerId: ada })
          .updateAll({ title: 'new' })
          .toArray();
        expect(updated.map(({ id, title }) => [id, title])).toEqual([
          [first, 'new'],
          [second, 'new'],
        ]);
        expect((await orm.posts.where({ id: first }).deleteFirst())?.id).toBe(first);
        const deleted = await orm.posts.where(all()).deleteAll().toArray();
        expect(deleted.map(({ id }) => id)).toEqual([second, third]);
        expect(await mongoDb.collection('posts').countDocuments()).toBe(0);
      }));

    it('reads and finds what another program stored with the driver', () =>
      withClient(options, async (db, mongoDb) => {
        await mongoDb
          .collection<{ _id: UUID }>('owners')
          .insertMany(
            [ada, bob, cid].map((id) => ({ _id: new UUID(id), name: id[0], tokens: [] })),
          );
        const ids = async (filter: Parameters<typeof db.orm.owners.where>[0]) =>
          (await db.orm.owners.where(filter).orderBy({ id: 1 }).all()).map(({ id }) => id);

        expect({
          text: await ids({ id: bob }),
          upperCase: await ids({ id: bob.toUpperCase() }),
          withoutHyphens: await ids({ id: bob.replaceAll('-', '') }),
          driverUuid: await ids({ id: new UUID(bob) as never }),
          eq: await ids(MongoFieldFilter.eq('id', bob)),
          in: await ids(MongoFieldFilter.in('id', [ada, cid.toUpperCase()])),
          gt: await ids(MongoFieldFilter.gt('id', ada)),
          param: await ids(MongoFieldFilter.eq('id', new MongoParamRef(new UUID(bob)))),
        }).toEqual({
          text: [bob],
          upperCase: [bob],
          withoutHyphens: [bob],
          driverUuid: [bob],
          eq: [bob],
          in: [ada, cid],
          gt: [bob, cid],
          param: [bob],
        });
      }));

    it('is found in the query builder by the driver`s UUID, and by a prepared statement`s text', () =>
      withClient(options, async (db) => {
        await db.orm.owners.create({ id: ada, name: 'Ada', tokens: [] });
        const runtime = await db.runtime();
        const names = async (id: UUID | string) =>
          (
            await runtime
              .query(
                db.query
                  .from('owners')
                  .match((f) => f._id.eq(id))
                  .build(),
              )
              .toArray()
          ).map(({ name }) => name);
        const prepared = await db.prepare({ id: 'mongo/uuid@1' }, (p) =>
          db.orm.owners.where({ id: p.id }).prepared.first(),
        );

        expect(await names(new UUID(ada))).toEqual(['Ada']);
        expect(await names(ada)).toEqual([]);
        expect((await prepared.query(runtime, { id: ada.toUpperCase() }))?.name).toBe('Ada');
      }));

    it('reads, writes and filters in a list, an optional field and an embedded document', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        const device = { serial: first, slots: [second, third] };
        const written = { id: ada, name: 'Ada', badge: bob, tokens: [first, second], device };
        expect(await orm.owners.create(written)).toEqual(written);
        await orm.owners.create({ id: bob, name: 'Bob', tokens: [] });

        const raw = await mongoDb.collection('owners').findOne({ name: 'Ada' });
        expect({
          badge: stored(raw?.['badge']),
          tokens: raw?.['tokens'].map(stored),
          serial: stored(raw?.['device'].serial),
          slots: raw?.['device'].slots.map(stored),
        }).toEqual({
          badge: [4, bob],
          tokens: [
            [4, first],
            [4, second],
          ],
          serial: [4, first],
          slots: [
            [4, second],
            [4, third],
          ],
        });

        const names = async (filter: Parameters<typeof orm.owners.where>[0]) =>
          (await orm.owners.where(filter).all()).map(({ name }) => name);
        expect({
          optional: await names({ badge: bob }),
          missing: await names({ badge: null }),
          listItem: await names(MongoFieldFilter.eq('tokens', second)),
          embeddedWhole: await names({ device }),
          embeddedField: await names(MongoFieldFilter.eq('device.serial', first)),
          embeddedList: await names(MongoFieldFilter.in('device.slots', [third])),
        }).toEqual({
          optional: ['Ada'],
          missing: ['Bob'],
          listItem: ['Ada'],
          embeddedWhole: ['Ada'],
          embeddedField: ['Ada'],
          embeddedList: ['Ada'],
        });

        const one = orm.owners.where({ id: ada });
        expect((await one.updateFirst((u) => [u.tokens.push(third)]))?.tokens).toEqual([
          first,
          second,
          third,
        ]);
        expect((await one.updateFirst((u) => [u.tokens.addToSet(third)]))?.tokens).toHaveLength(3);
        expect((await one.updateFirst((u) => [u.tokens.pull(first)]))?.tokens).toEqual([
          second,
          third,
        ]);
        expect((await one.updateFirst({ badge: cid }))?.badge).toBe(cid);
      }));

    it('refuses text that is not a UUID, naming the field', () =>
      withClient(options, async ({ orm }) => {
        const refusal = {
          code: 'RUNTIME.ENCODE_FAILED',
          message: expect.stringMatching(
            /field ownerId in collection 'posts'.*received string "ada"/,
          ),
        };
        await expect(
          orm.posts.create({ id: first, title: 'one', ownerId: 'ada' }),
        ).rejects.toMatchObject(refusal);
        await expect(orm.posts.where({ ownerId: 'ada' }).all()).rejects.toMatchObject(refusal);
      }));

    it('refuses plain bytes another program stored, which the collection validator accepts', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        await mongoDb.collection('posts').insertOne({
          _id: new Binary(bytesOf(first)) as never,
          title: 'one',
          ownerId: new UUID(ada),
        });

        await expect(orm.posts.all()).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
          meta: { path: 'id', collection: 'posts', received: 'binData', subtype: 0 },
        });
        await expect(
          mongoDb
            .collection('posts')
            .insertOne({ _id: first as never, title: 'one', ownerId: ada }),
        ).rejects.toThrow('Document failed validation');
      }));

    it('leaves a Bytes field to subtype 0, and Bson keeps the subtype', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        const bytes = bytesOf(ada);
        const created = await orm.blobs.create({
          data: bytes,
          parts: [bytes],
          part: { data: bytes },
          raw: new UUID(ada),
        });
        const read = await orm.blobs.where({ id: created.id }).first();
        for (const row of [created, read]) {
          expect([row?.data, row?.parts, row?.part]).toEqual([bytes, [bytes], { data: bytes }]);
          expect(stored(row?.raw)).toEqual([4, ada]);
        }

        const byId = orm.blobs.where({ id: created.id });
        const raw = read?.raw;
        if (raw === undefined || raw === null) throw new Error('raw was not read');
        await byId.updateFirst({ raw });
        expect(stored((await mongoDb.collection('blobs').findOne())?.['raw'])).toEqual([4, ada]);

        const blobs = mongoDb.collection('blobs');
        for (const [path, document] of [
          ['data', { data: new UUID(ada), parts: [] }],
          ['parts.1', { parts: [new Binary(bytes), new UUID(ada)] }],
          ['part.data', { parts: [], part: { data: new UUID(ada) } }],
        ] as const) {
          const _id = new ObjectId();
          await blobs.insertOne({ _id, ...document });

          const refused = orm.blobs.where({ id: _id.toHexString() });
          await expect(refused.first()).rejects.toMatchObject({
            code: 'RUNTIME.DECODE_FAILED',
            message: expect.stringContaining('Declare the field Uuid.'),
            meta: {
              path,
              collection: 'blobs',
              documentId: _id.toHexString(),
              received: 'binData',
              subtype: 4,
            },
          });
          expect(await refused.select('id').first()).toEqual({ id: _id.toHexString() });
        }
      }));

    it('comes back from db.raw as a Binary with its subtype', () =>
      withClient(options, async (db) => {
        await db.orm.owners.create({ id: ada, name: 'Ada', tokens: [] });
        const plan = db.raw.collection('owners').aggregate([{ $match: { _id: new UUID(ada) } }]);

        const [row] = await (await db.runtime()).query(plan.build()).toArray();

        expect(stored(row?.['_id'])).toEqual([4, ada]);
      }));
  },
);

const Device = valueObject('Device', {
  fields: { serial: field.scalar(type.Uuid()), slots: field.scalar(type.Uuid()).many() },
});
const Part = valueObject('Part', { fields: { data: field.scalar(type.Bytes()) } });
const Owner = model('Owner', {
  collection: 'owners',
  fields: {
    id: field.scalar(type.Uuid()).mongo({ field: '_id' }),
    name: field.scalar(type.String()),
    badge: field.scalar(type.Uuid()).optional(),
    tokens: field.scalar(type.Uuid()).many(),
    device: field.valueObject(Device).optional(),
  },
  relations: { posts: rel.hasMany('Post', { from: 'id', to: 'ownerId' }) },
});
const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.Uuid()).mongo({ field: '_id' }),
    title: field.scalar(type.String()),
    ownerId: field.scalar(type.Uuid()),
  },
  relations: { owner: rel.belongsTo(Owner, { from: 'ownerId', to: Owner.ref('id') }) },
});
const Blob = model('Blob', {
  collection: 'blobs',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    data: field.scalar(type.Bytes()).optional(),
    parts: field.scalar(type.Bytes()).many(),
    part: field.valueObject(Part).optional(),
    raw: field.scalar(type.Bson()).optional(),
  },
});
const authoredInTypeScript = defineContract({
  valueObjects: { Device, Part },
  models: { Owner, Post, Blob },
});

describe('a contract with Uuid fields', () => {
  it('is the same written in PSL and in TypeScript', () => {
    const { domain, storage, roots } = contractJson;
    expect(JSON.parse(JSON.stringify(authoredInTypeScript))).toMatchObject({
      domain,
      storage,
      roots,
    });
  });
});

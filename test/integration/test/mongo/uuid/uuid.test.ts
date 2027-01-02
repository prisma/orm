import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { all } from '@internal/mongo-orm';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { acc } from '@internal/mongo-query-builder';
import { MongoParamRef } from '@internal/mongo-value';
import { Binary, type Db, MongoClient, type MongoClientOptions, ObjectId, UUID } from 'mongodb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };
import typescriptJson from './_typescript/generated/contract.json' with { type: 'json' };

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

type Owners = ReturnType<typeof connect>['orm']['owners'];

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

    it.each([
      ['id', (owners: Owners, uuid: string) => owners.where({ id: uuid }), {}],
      ['badge', (owners: Owners, uuid: string) => owners.where({ badge: uuid }), { badge: ada }],
    ] as const)('is upserted once by its %s, in any spelling', (_field, byUuid, given) =>
      withClient(options, async ({ orm }, mongoDb) => {
        const owners = mongoDb.collection('owners');
        const upsertBy = (uuid: string) =>
          byUuid(orm.owners, uuid).upsert({
            create: { id: ada, name: 'created', tokens: [], ...given },
            update: { name: uuid },
          });
        const upper = ada.toUpperCase();

        for (const [uuid, name] of [
          [upper, 'created'],
          [ada, ada],
          [upper, upper],
          [ada.replaceAll('-', ''), ada.replaceAll('-', '')],
        ] as const) {
          await upsertBy(uuid);
          const rows = await owners.find().toArray();
          expect(rows.map((row) => [stored(row._id), row['name']])).toEqual([[[4, ada], name]]);
          if ('badge' in given) expect(stored(rows[0]?.['badge'])).toEqual([4, ada]);
        }
      }),
    );

    it('keeps the subtype in what an upsert stores and in its list operations', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        const upsertAda = (change: 'addToSet' | 'pull' | 'push', token: string) =>
          orm.owners.where({ id: ada, name: 'Ada' }).upsert({
            create: { id: ada, name: 'Ada', badge: bob, tokens: [first] },
            update: (u) => [u.tokens[change](token)],
          });
        const tokens = async () => {
          const owner = await mongoDb.collection('owners').findOne();
          return owner?.['tokens'].map(stored);
        };

        expect(await upsertAda('push', second)).toMatchObject({ badge: bob, tokens: [first] });
        expect(stored((await mongoDb.collection('owners').findOne())?.['badge'])).toEqual([4, bob]);
        await upsertAda('addToSet', first.toUpperCase());
        expect(await tokens()).toEqual([[4, first]]);
        await upsertAda('addToSet', second);
        await upsertAda('push', third);
        await upsertAda('pull', first.toUpperCase());
        expect(await tokens()).toEqual([
          [4, second],
          [4, third],
        ]);

        const blobs = mongoDb.collection('blobs');
        const parts = [new UUID(ada), new Binary(bytesOf(ada))];
        await blobs.insertOne({ data: new Binary(bytesOf(bob)), parts });
        await orm.blobs
          .where({ data: bytesOf(bob) })
          .select('id')
          .upsert({ create: { parts: [] }, update: (u) => [u.parts.pull(bytesOf(ada))] });
        expect((await blobs.findOne())?.['parts'].map(stored)).toEqual([[4, ada]]);
      }));

    it('reads and finds what another program stored with the driver', () =>
      withClient(options, async (db, mongoDb) => {
        await mongoDb
          .collection<{ _id: UUID }>('owners')
          .insertMany(
            [ada, bob, cid].map((id) => ({ _id: new UUID(id), name: id[0], tokens: [] })),
          );
        const { owners } = db.orm;
        const ids = async (found: typeof owners) =>
          (await found.orderBy({ id: 1 }).all()).map(({ id }) => id);

        expect({
          text: await ids(owners.where({ id: bob })),
          upperCase: await ids(owners.where({ id: bob.toUpperCase() })),
          withoutHyphens: await ids(owners.where({ id: bob.replaceAll('-', '') })),
          driverUuid: await ids(owners.where({ id: new UUID(bob) as never })),
          eq: await ids(owners.where(MongoFieldFilter.eq('id', bob))),
          in: await ids(owners.where(MongoFieldFilter.in('id', [ada, cid.toUpperCase()]))),
          gt: await ids(owners.where(MongoFieldFilter.gt('id', ada))),
          param: await ids(
            owners.where(MongoFieldFilter.eq('id', new MongoParamRef(new UUID(bob)))),
          ),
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

        const { owners } = orm;
        const names = async (found: typeof owners) => (await found.all()).map(({ name }) => name);
        expect({
          optional: await names(owners.where({ badge: bob })),
          missing: await names(owners.where({ badge: null })),
          listItem: await names(owners.where(MongoFieldFilter.eq('tokens', second))),
          embeddedWhole: await names(owners.where({ device })),
          embeddedField: await names(owners.where(MongoFieldFilter.eq('device.serial', first))),
          embeddedList: await names(owners.where(MongoFieldFilter.in('device.slots', [third]))),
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

    it('refuses to create a document without its Uuid id', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        // @ts-expect-error the id is missing
        const created = orm.posts.create({ title: 'one', ownerId: ada });

        await expect(created).rejects.toMatchObject({ code: 'ORM.FIELD_REQUIRED' });
        expect(await mongoDb.collection('posts').countDocuments()).toBe(0);
      }));

    it('refuses text that is not a UUID, naming the field', () =>
      withClient(options, async ({ orm }) => {
        const refusal = {
          code: 'RUNTIME.ENCODE_FAILED',
          message: expect.stringMatching(
            /field ownerId in collection 'posts'.*received string "ada"/,
          ),
          nextActions: [
            { kind: 'edit-file', label: expect.stringContaining('Pass the UUID as text') },
          ],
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
          details: { path: '_id', collection: 'posts', received: 'binData', subtype: 0 },
          nextActions: [
            { label: expect.stringContaining('with $type') },
            { label: expect.stringContaining('Write a new document with the right _id') },
            { kind: 'edit-file' },
            { kind: 'edit-file' },
            { kind: 'open-url' },
          ],
        });
        await expect(
          mongoDb
            .collection('posts')
            .insertOne({ _id: first as never, title: 'one', ownerId: ada }),
        ).rejects.toThrow('Document failed validation');
      }));

    it.each([
      ['a field', 'badge', { badge: new Binary(bytesOf(first)) }],
      ['a list', 'tokens.1', { tokens: [new UUID(first), new Binary(bytesOf(second))] }],
      [
        'an embedded document',
        'device.serial',
        { device: { serial: new Binary(bytesOf(first)), slots: [] } },
      ],
      [
        'a list in an embedded document',
        'device.slots.0',
        { device: { serial: new UUID(first), slots: [new Binary(bytesOf(second))] } },
      ],
    ])('refuses plain bytes in %s', (_place, path, value) =>
      withClient(options, async ({ orm }, mongoDb) => {
        await mongoDb
          .collection<{ _id: UUID; name: string; [field: string]: unknown }>('owners')
          .insertOne({ _id: new UUID(ada), name: 'Ada', tokens: [], ...value });

        await expect(orm.owners.where({ id: ada }).first()).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
          details: { path, collection: 'owners', received: 'binData', subtype: 0 },
        });
      }),
    );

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
            message: expect.stringContaining('wire value is a UUID, binary data of subtype 4'),
            details: {
              path,
              collection: 'blobs',
              documentId: _id.toHexString(),
              received: 'binData',
              subtype: 4,
            },
            nextActions: [
              { kind: 'user-choice', label: expect.stringContaining('declare the field Uuid') },
              { kind: 'edit-file' },
              { kind: 'open-url' },
            ],
          });
          expect(await refused.select('id').first()).toEqual({ id: _id.toHexString() });
        }
      }));

    it('is read by the field`s type in the query builder, and as a Binary in db.raw and after a group', () =>
      withClient(options, async (db) => {
        const bytes = bytesOf(bob);
        await db.orm.owners.create({ id: ada, name: 'Ada', tokens: [] });
        await db.orm.blobs.create({ data: bytes, parts: [] });
        const runtime = await db.runtime();

        const [owner] = await runtime.query(db.query.from('owners').build()).toArray();
        const [blob] = await runtime.query(db.query.from('blobs').build()).toArray();
        const [grouped] = await runtime
          .query(
            db.query
              .from('owners')
              .group((f) => ({ _id: null, latest: acc.max(f._id) }))
              .build(),
          )
          .toArray();
        const [raw] = await runtime
          .query(
            db.raw
              .collection('owners')
              .aggregate([{ $match: { _id: new UUID(ada) } }])
              .build(),
          )
          .toArray();

        expect({ id: owner?._id, data: blob?.data }).toEqual({ id: ada, data: bytes });
        expect([stored(grouped?.latest), stored(raw?.['_id'])]).toEqual([
          [4, ada],
          [4, ada],
        ]);
      }));

    it('finds nothing of another subtype with a filter, so an upsert inserts a second document', () =>
      withClient(options, async ({ orm }, mongoDb) => {
        const blobs = mongoDb.collection('blobs');
        await blobs.insertOne({ data: new UUID(ada), parts: [] });
        const byData = orm.blobs.where({ data: bytesOf(ada) });

        expect(await byData.first()).toBeNull();
        await byData.upsert({ create: { data: bytesOf(ada), parts: [] }, update: { parts: [] } });
        expect(await blobs.countDocuments()).toBe(2);

        const owners = mongoDb.collection('owners');
        await owners.insertOne({
          _id: new Binary(bytesOf(ada)) as never,
          name: 'Ada',
          tokens: [],
        });
        expect(await orm.owners.where({ id: ada }).first()).toBeNull();
      }));
  },
);

describe('a contract with Uuid fields', () => {
  it('is the same written in PSL and in TypeScript', () => {
    const parts = ({ domain, storage, roots }: typeof contractJson | typeof typescriptJson) => ({
      domain,
      storage,
      roots,
    });
    expect(parts(typescriptJson)).toEqual(parts(contractJson));
  });
});

describe('a write that returns a document it cannot read', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  it.each([
    ['updateFirst', 'after', 1],
    ['updateAll', 'after', 1],
    ['upsert', 'after', 1],
    ['deleteFirst', 'after', 0],
    ['deleteAll', 'before', 1],
  ] as const)('%s fails %s the write', (method, order, left) =>
    withClient({}, async ({ orm }, mongoDb) => {
      const blobs = mongoDb.collection('blobs');
      await blobs.insertOne({ data: new UUID(ada), parts: [] });
      const every = orm.blobs.where({ part: null });
      const parts = [bytesOf(bob)];
      const write = {
        updateFirst: () => every.updateFirst({ parts }),
        updateAll: () => every.updateAll({ parts }).toArray(),
        upsert: () => every.upsert({ create: { parts: [] }, update: { parts } }),
        deleteFirst: () => every.deleteFirst(),
        deleteAll: () => every.deleteAll().toArray(),
      }[method];

      await expect(write()).rejects.toMatchObject({ code: 'RUNTIME.DECODE_FAILED' });

      const documents = await blobs.find().toArray();
      expect(documents).toHaveLength(left);
      if (method.startsWith('delete')) return;
      expect(documents[0]?.['parts']).toHaveLength(order === 'after' ? 1 : 0);
    }),
  );
});

import { defineContract } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import { MongoClient, UUID } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const contract = defineContract({}, ({ field, model, type, gen }) => {
  const id = field.scalar(type.String()).mongo({ field: '_id' });
  const Entry = model('Entry', {
    collection: 'entries',
    fields: {
      id: id.onCreate(gen.cuid(2)),
      kind: field.scalar(type.String()),
      slug: field.scalar(type.String()).onCreate(gen.nanoid(8)).mongo({ field: 'short_slug' }),
    },
    discriminator: { field: 'kind', variants: { Article: { value: 'article' } } },
  });
  return {
    models: {
      Entry,
      Article: model('Article', {
        collection: 'entries',
        base: Entry,
        fields: { title: field.scalar(type.String()) },
      }),
      Device: model('Device', {
        collection: 'devices',
        fields: {
          id: field.scalar(type.Uuid()).mongo({ field: '_id' }).onCreate(gen.uuid()),
          label: field.scalar(type.String()),
          token: field.scalar(type.Uuid()).onCreate(gen.uuid(7)),
        },
      }),
      Account: model('Account', {
        collection: 'accounts',
        fields: {
          id: id.onCreate(gen.uuid()),
          label: field.scalar(type.String()),
          token: field.scalar(type.String()).optional().onCreate(gen.uuid(7)),
          revision: field.scalar(type.String()).onCreate(gen.ulid()).onUpdate(gen.ulid()),
        },
      }),
    },
  };
});

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ULID = /^[0-9A-Z]{26}$/;

describe('generated ids on MongoDB', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const dbName = 'generated_ids';

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await client.db(dbName).dropDatabase();
  });

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  const orm = () => mongo({ contract, mongoClient: client, dbName }).orm;
  const stored = (collection: string) => client.db(dbName).collection(collection).find().toArray();
  const generatedAccount = (label: string) => ({
    _id: expect.stringMatching(UUID_V4),
    label,
    token: expect.stringMatching(UUID_V7),
    revision: expect.stringMatching(ULID),
  });

  it('create stores and returns them', async () => {
    const created = await orm().accounts.create({ label: 'a' });

    const { id: _id, ...rest } = created;
    expect({ _id, ...rest }).toEqual(generatedAccount('a'));
    expect(await stored('accounts')).toEqual([{ _id, ...rest }]);
    expect(await orm().accounts.where({ id: created.id }).first()).toEqual(created);
  });

  it('createAll and createAndCount give each document its own', async () => {
    const { accounts } = orm();
    const created = await accounts.createAll([{ label: 'a' }, { label: 'b' }]).toArray();
    expect(await accounts.createAndCount([{ label: 'c' }, { label: 'd' }])).toBe(2);

    const documents = await stored('accounts');
    expect(documents).toEqual(['a', 'b', 'c', 'd'].map(generatedAccount));
    expect(created.map(({ id }) => id)).toEqual(documents.slice(0, 2).map(({ _id }) => _id));
    for (const field of ['_id', 'token', 'revision']) {
      expect(new Set(documents.map((document) => document[field])).size, field).toBe(4);
    }
  });

  it('a given value wins, null in an optional field among them', async () => {
    await orm().accounts.create({ id: 'own', label: 'a', token: null });

    expect(await stored('accounts')).toEqual([
      { _id: 'own', label: 'a', token: null, revision: expect.stringMatching(ULID) },
    ]);
  });

  it('an update generates only the fields with an update generator', async () => {
    const { accounts } = orm();
    const created = await accounts.create({ label: 'a' });

    const updated = await accounts.where({ id: created.id }).updateFirst({ label: 'b' });

    expect(updated).toEqual({
      ...created,
      label: 'b',
      revision: expect.stringMatching(ULID),
    });
    expect(updated?.revision).not.toBe(created.revision);
  });

  it('a variant gets the ones of its base', async () => {
    const created = await orm().entries.variant('article').create({ title: 't' });

    expect(created).toEqual({
      id: expect.stringMatching(/^[a-z][0-9a-z]{23}$/),
      kind: 'article',
      slug: expect.stringMatching(/^[\w-]{8}$/),
      title: 't',
    });
    expect(await stored('entries')).toEqual([
      { _id: created.id, kind: 'article', short_slug: created.slug, title: 't' },
    ]);
  });

  it('an upsert generates one unless its filter names it', async () => {
    const upsert = { create: { label: 'new' }, update: { label: 'old' } };

    const generated = await orm().accounts.where({ label: 'new' }).upsert(upsert);
    const named = await orm().accounts.where({ id: 'given' }).upsert(upsert);
    const again = await orm().accounts.where({ id: 'given' }).upsert(upsert);

    expect(generated.id).toMatch(UUID_V4);
    expect([named.id, again.id]).toEqual(['given', 'given']);
    expect((await stored('accounts')).map(({ _id }) => _id)).toEqual([generated.id, 'given']);
  });

  it('an upsert by an $all of one id is refused by MongoDB, and stores nothing', async () => {
    const text = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
    const { accounts, devices } = orm();
    const upsert = { create: { label: 'new' }, update: { label: 'old' } };

    await expect(
      devices.where(MongoFieldFilter.of('id', '$all', [text])).upsert(upsert),
    ).rejects.toThrow('_id');
    await expect(
      accounts.where(MongoFieldFilter.of('id', '$all', [text])).upsert(upsert),
    ).rejects.toThrow('_id');
    expect([...(await stored('devices')), ...(await stored('accounts'))]).toEqual([]);
  });

  it('an update of several documents gives them all one value', async () => {
    const { accounts } = orm();
    await accounts.createAndCount([{ label: 'a' }, { label: 'a' }]);

    await accounts.where({ label: 'a' }).updateAndCount({ label: 'b' });

    const [first, second] = await stored('accounts');
    expect(first?.['revision']).toMatch(ULID);
    expect(second?.['revision']).toBe(first?.['revision']);
  });

  it('a Uuid field stores one as a BSON UUID, and a filter by it finds the document', async () => {
    const { devices } = orm();
    const created = await devices.create({ label: 'a' });
    const upserted = await devices
      .where({ label: 'b' })
      .upsert({ create: { label: 'b' }, update: {} });

    for (const device of [created, upserted]) {
      expect(device).toEqual({
        id: expect.stringMatching(UUID_V4),
        label: expect.any(String),
        token: expect.stringMatching(UUID_V7),
      });
      expect(await devices.where({ id: device.id }).first()).toEqual(device);
    }
    expect(await stored('devices')).toEqual(
      [created, upserted].map(({ id, label, token }) => ({
        _id: new UUID(id),
        label,
        token: new UUID(token),
      })),
    );
  });
});

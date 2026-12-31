import {
  MongoAndExpr,
  MongoFieldFilter,
  type MongoFilterExpr,
  MongoOrExpr,
} from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import {
  Binary,
  BSON,
  BSONRegExp,
  BSONSymbol,
  Code,
  Decimal128,
  type Document,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
} from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollections, ormOver, startServer, type UpsertServer } from './setup';

type Orm = ReturnType<typeof ormOver>['orm'];
type DocUpdate = Parameters<Orm['docs']['updateFirst']>[0];
type DocCreate = Parameters<Orm['docs']['create']>[0];

const MAX = 9223372036854775807n;
const MIN = -9223372036854775808n;

const long = (value: bigint) => Long.fromBigInt(value);

const create = {
  int32: 1,
  int64: 2n,
  double: 3.5,
  decimal: '4.50',
  tags: ['created'],
  items: [{ label: 'created', size: null, marks: [] }],
} satisfies Omit<DocCreate, 'id' | 'key'>;

const inserted = {
  int32: new Int32(1),
  int64: long(2n),
  double: new Double(3.5),
  decimal: Decimal128.fromString('4.50'),
  tags: ['created'],
  items: [{ label: 'created', size: null, marks: [] }],
};

const stored = {
  int32: new Int32(10),
  int64: long(9007199254740993n),
  double: new Double(1.5),
  decimal: Decimal128.fromString('1.10'),
  tags: ['a', 'b', 'a'],
  items: [
    { label: 'x', size: new Int32(1), marks: ['m', 'n'] },
    { label: 'x', size: null, marks: [] },
    { size: new Int32(1), marks: ['m'] },
    { marks: ['n', 'm'] },
  ],
  place: { city: 'Paris', zip: '75001' },
  note: 'note',
};

const { note: _note, place: _place, ...withoutOptional } = stored;

const operations: Record<string, DocUpdate> = {
  'set several fields': (u) => [u.int32.set(7), u.note.set('updated'), u.items.set([])],
  'set a string that looks like a field path': (u) => [
    u.note.set('$key'),
    u.tags.set(['$$ROOT', '$tags']),
  ],
  'set null': (u) => [u.note.set(null), u.place.set(null)],
  'set an int64 and a document': (u) => [u.int64.set(5n), u.place.set({ city: 'Oslo', zip: null })],
  unset: (u) => [u.note.unset(), u.place.unset()],
  'inc int32': (u) => [u.int32.inc(5)],
  'inc int32 past the 32-bit range': (u) => [u.int32.inc(2147483647)],
  'inc int64': (u) => [u.int64.inc(2n)],
  'inc int64 to the maximum': (u) => [u.int64.inc(MAX - 9007199254740993n)],
  'inc int64 past the maximum': (u) => [u.int64.inc(MAX)],
  'inc int64 by the minimum': (u) => [u.int64.inc(MIN)],
  'inc double': (u) => [u.double.inc(0.25)],
  'inc decimal': (u) => [u.decimal.inc('2.20')],
  'mul int32': (u) => [u.int32.mul(3)],
  'mul int64': (u) => [u.int64.mul(3n)],
  'mul int64 past the range': (u) => [u.int64.mul(9007199254740993n)],
  'mul int64 past the minimum': (u) => [u.int64.mul(-9007199254740993n)],
  'mul double': (u) => [u.double.mul(-2)],
  'mul decimal': (u) => [u.decimal.mul('2.20')],
  'push a value': (u) => [u.tags.push('c')],
  'push a document': (u) => [u.items.push({ label: 'pushed', size: null, marks: ['$key'] })],
  'addToSet a new value': (u) => [u.tags.addToSet('c')],
  'addToSet a value that is there': (u) => [u.tags.addToSet('b')],
  'addToSet a document that is there': (u) => [
    u.items.addToSet({ label: 'x', size: null, marks: [] }),
  ],
  'addToSet a new document': (u) => [u.items.addToSet({ label: 'new', size: null, marks: [] })],
  'pop the last': (u) => [u.tags.pop(1)],
  'pop the first': (u) => [u.tags.pop(-1)],
  'pull a value': (u) => [u.tags.pull('a')],
  'pull a value that is not there': (u) => [u.tags.pull('z')],
  'pull by a member': (u) => [u.items.pull({ label: 'x' })],
  'pull by two members': (u) => [u.items.pull({ label: 'x', size: 1 })],
  'pull by a null member': (u) => [u.items.pull({ label: null })],
  'pull by a list member': (u) => [u.items.pull({ marks: ['m', 'n'] })],
  'pull by an empty list member': (u) => [u.items.pull({ marks: [] })],
  'pull by an empty match': (u) => [u.items.pull({})],
  'several fields': (u) => [u.int32.inc(1), u.tags.push('c'), u.note.set('n'), u.items.pop(1)],
};

const storedDocuments: Record<string, Document> = {
  'every field': stored,
  'no optional field': withoutOptional,
  'one item in each list': { ...stored, tags: ['a'], items: [{ label: null, marks: [] }] },
  'empty lists': { ...stored, tags: [], items: [] },
  'nothing but the key': {},
};

/** A document with its BSON types. The order of its own fields is left out: `updateFirst` and `upsert` add absent fields in different orders. */
const text = (document: Document) =>
  BSON.EJSON.stringify(
    Object.fromEntries(Object.entries(document).sort(([a], [b]) => (a < b ? -1 : 1))),
    { relaxed: false },
  );

describe('Mongo upsert', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let server: UpsertServer;

  beforeAll(async () => {
    server = await startServer();
    await Promise.all([
      createCollections(server.client, 'plain', { validators: false }),
      createCollections(server.client, 'validated', { validators: true }),
    ]);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(() => server?.stop(), timeouts.spinUpMongoMemoryServer);

  function setup(dbName: string) {
    const docs = server.client
      .db(dbName)
      .collection<Document & { _id: string }>('docs', { promoteValues: false });
    const orm = ormOver(server.client, dbName).orm;
    const read = async (id: string) => {
      const document = await docs.findOne({ _id: id });
      if (document === null) return null;
      const { _id, key, ...rest } = document;
      return text(rest);
    };
    return { docs, orm, read };
  }

  const uniqueId = () => new ObjectId().toHexString();

  /** What `write` leaves of `document`, with its BSON types, and whether it failed. */
  async function resultOf(
    dbName: string,
    document: Document,
    write: (orm: Orm, id: string) => Promise<unknown>,
  ) {
    const { docs, orm, read } = setup(dbName);
    const id = uniqueId();
    await docs.insertOne({ _id: id, key: id, ...document }, { bypassDocumentValidation: true });
    // A document that lacks a required field can't be returned, and the write is stored all the same.
    const failed = await write(orm, id).then(
      () => false,
      (error: { details?: { write?: unknown } }) => error.details?.write !== 'applied',
    );
    return { failed, stored: await read(id) };
  }

  describe.each(['plain', 'validated'])('in a %s collection', (dbName) => {
    describe.each(Object.entries(storedDocuments))('storing %s', (_, document) => {
      it.each(Object.entries(operations))('%s matches updateFirst', async (_name, update) => {
        const expected = await resultOf(dbName, document, (orm, id) =>
          orm.docs.where({ id }).updateFirst(update),
        );
        const byId = await resultOf(dbName, document, (orm, id) =>
          orm.docs.where({ id }).upsert({ create: { ...create, id, key: id }, update }),
        );
        const byKey = await resultOf(dbName, document, (orm, id) =>
          orm.docs.where({ key: id }).upsert({ create: { ...create, id, key: id }, update }),
        );
        expect({ byId, byKey }).toEqual({ byId: expected, byKey: expected });
      });
    });

    it.each(Object.entries(operations))('%s inserts what create says', async (_name, update) => {
      const { orm, read } = setup(dbName);
      const [byId, byKey] = [uniqueId(), uniqueId()];
      await orm.docs
        .where({ id: byId })
        .upsert({ create: { ...create, id: byId, key: byId }, update });
      await orm.docs
        .where({ key: byKey })
        .upsert({ create: { ...create, id: byKey, key: byKey }, update });
      expect([JSON.parse((await read(byId)) ?? ''), JSON.parse((await read(byKey)) ?? '')]).toEqual(
        [JSON.parse(text(inserted)), JSON.parse(text(inserted))],
      );
    });

    it('returns the inserted and the updated document as a read returns them', async () => {
      const { orm } = setup(dbName);
      const id = uniqueId();
      const upsert = () =>
        orm.docs
          .where({ id })
          .upsert({ create: { ...create, id, key: id }, update: (u) => [u.int32.inc(5)] });
      const first = await upsert();
      expect(first).toEqual(await orm.docs.where({ id }).first());
      const second = await upsert();
      expect(second).toEqual({ ...first, int32: 6 });
      expect(second).toEqual(await orm.docs.where({ id }).first());
    });

    it('stores create once and changes nothing afterwards when update is empty', async () => {
      const { orm, read } = setup(dbName);
      const id = uniqueId();
      const upsert = (int32: number) =>
        orm.docs.where({ id }).upsert({ create: { ...create, int32, id, key: id }, update: {} });
      await upsert(1);
      await upsert(2);
      expect(await read(id)).toContain('"int32":{"$numberInt":"1"}');
    });

    it('lets MongoDB generate _id when create holds none', async () => {
      const tasks = server.client.db(dbName).collection('tasks');
      const code = uniqueId();
      await setup(dbName)
        .orm.tasks.variant('bug')
        .where({ code })
        .upsert({ create: { code, count: 0, severity: 'low' } as never, update: { count: 9 } });
      expect(await tasks.findOne({ code })).toEqual({
        _id: expect.any(Object),
        kind: 'bug',
        code,
        count: 0,
        severity: 'low',
      });
    });
  });

  it.each<[string, (id: string) => MongoFilterExpr]>([
    ['$in with one value', (id) => MongoFieldFilter.in('id', [id])],
    ['$in with two values', (id) => MongoFieldFilter.in('id', [id, `${id}-other`])],
    ['$or with one branch', (id) => MongoOrExpr.of([MongoFieldFilter.eq('id', id)])],
    [
      'a nested $or with one branch',
      (id) => MongoOrExpr.of([MongoAndExpr.of([MongoFieldFilter.in('id', [id])])]),
    ],
  ])('tells an insert from a match when the filter gives _id by %s', async (_, filterOn) => {
    const { orm } = setup('plain');
    const id = uniqueId();
    const upsert = () =>
      orm.docs.where(filterOn(id)).upsert({
        create: { ...create, id, key: id },
        update: { int32: 7, note: 'updated' },
      });
    const first = await upsert();
    expect(first).toMatchObject({ id, key: id, int32: 1, note: null });
    expect(await upsert()).toEqual({ ...first, int32: 7, note: 'updated' });
  });

  it.each([['note'], ['key']] as const)(
    'returns the document when update changes the field the filter names, %s',
    async (field) => {
      const { orm } = setup('plain');
      const [id, old, renamed] = [uniqueId(), uniqueId(), uniqueId()];
      const upsert = {
        create: { ...create, id, key: id, [field]: old },
        update: { [field]: renamed },
      };
      const filtered = orm.docs.where({ [field]: old });

      const first = await filtered.upsert(upsert);
      expect(first).toMatchObject({ id, [field]: old });
      expect(first).toEqual(await orm.docs.where({ id }).first());

      expect(await filtered.select('id', field).upsert(upsert)).toEqual({ id, [field]: renamed });

      await orm.docs.where({ id }).updateFirst({ [field]: old });
      expect(await filtered.upsert(upsert)).toEqual({ ...first, [field]: renamed });
      expect(await orm.docs.where({ id }).first()).toEqual({ ...first, [field]: renamed });
    },
  );

  it('returns the document when update changes the field the filter names, through variant()', async () => {
    const { orm } = setup('plain');
    const [old, renamed] = [uniqueId(), uniqueId()];
    const bugs = orm.tasks.variant('bug');
    const upsert = {
      create: { code: old, count: 0, severity: 'low' } as never,
      update: { code: renamed },
    };
    const first = await bugs.where({ code: old }).upsert(upsert);
    expect(first).toEqual({
      id: expect.any(String),
      kind: 'bug',
      code: old,
      count: 0,
      severity: 'low',
    });
    expect(await bugs.where({ code: old }).upsert(upsert)).toEqual({ ...first, code: renamed });
    await bugs.where({ code: renamed }).updateFirst({ code: old });
    expect(await bugs.where({ code: old }).select('id', 'code').upsert(upsert)).toEqual({
      id: first.id,
      code: renamed,
    });
  });

  it('stores the equality values of the filter, and the value of create for a field that both give', async () => {
    const { orm, read } = setup('plain');
    const id = uniqueId();
    await orm.docs
      .where({ id })
      .where({ note: 'from where', int32: 99 })
      .upsert({ create: { ...create, id, key: id }, update: { double: 0 } });
    expect(JSON.parse((await read(id)) ?? '')).toEqual(
      JSON.parse(text({ ...inserted, note: 'from where' })),
    );
  });

  it.each<[string, DocUpdate]>([
    ['with fields', (u) => [u.int32.set(7)]],
    ['that is empty', () => []],
  ])('refuses a create whose _id differs from the filter, with an update %s', async (_, update) => {
    const { docs, orm } = setup('plain');
    const [filtered, given] = [uniqueId(), uniqueId()];
    await expect(
      orm.docs
        .where({ id: filtered })
        .upsert({ create: { ...create, id: given, key: given }, update }),
    ).rejects.toMatchObject({ code: 66 });
    expect(await docs.find({ _id: { $in: [filtered, given] } }).toArray()).toEqual([]);
  });

  describe.each<[string, DocUpdate]>([
    ['with fields', (u) => [u.int32.set(7), u.place.set({ city: 'Oslo', zip: '2' })]],
    ['that is empty', () => []],
  ])('inserting for a filter on a dot path, with an update %s', (_, update) => {
    it.each<[string, Pick<DocCreate, 'place'>, Document]>([
      [
        'stores the document create gives',
        { place: { city: 'Lima', zip: '1' } },
        { city: 'Lima', zip: '1' },
      ],
      ['stores the member of the filter when create leaves the document out', {}, { city: 'Rome' }],
    ])('%s', async (_name, given, place) => {
      const { orm, read } = setup('plain');
      const id = uniqueId();
      await orm.docs
        .where({ key: id })
        .where(MongoFieldFilter.eq('place.city', 'Rome'))
        .upsert({ create: { ...create, ...given, id, key: id }, update });
      expect(await read(id)).toEqual(text({ ...inserted, place }));
    });
  });

  it('fills a field that has only an update default on a match, and not in a new document', async () => {
    const { orm } = setup('plain');
    const id = uniqueId();
    const accounts = server.client.db('plain').collection<{ _id: string }>('accounts');
    const upsert = () =>
      orm.accounts.where({ id }).upsert({
        create: { id, owner: 'me', name: id, balance: 0 },
        update: (u) => [u.balance.inc(1)],
      });
    await upsert();
    expect(await accounts.findOne({ _id: id })).toEqual({
      _id: id,
      owner: 'me',
      name: id,
      balance: 0,
    });
    await upsert();
    expect(await accounts.findOne({ _id: id })).toEqual({
      _id: id,
      owner: 'me',
      name: id,
      balance: 1,
      changedAt: expect.any(Date),
    });
  });

  it.each<[string, (pattern: string) => unknown]>([
    ['a RegExp', (pattern) => new RegExp(pattern)],
    ['a BSONRegExp', (pattern) => new BSONRegExp(pattern)],
  ])(
    'stores create for a filter that is $all with %s on _id, which is a pattern and no id',
    async (_, patternOf) => {
      const { orm, read } = setup('plain');
      const id = uniqueId();
      const upsert = () =>
        orm.docs
          .where(MongoFieldFilter.of('id', '$all', [patternOf(`^${id}$`) as never]))
          .upsert({ create: { ...create, id, key: id }, update: { int32: 7 } });
      await upsert();
      expect(JSON.parse((await read(id)) ?? 'null')).toEqual(JSON.parse(text(inserted)));
      expect(await upsert()).toMatchObject({ id, int32: 7 });
    },
  );

  describe('when a stored document holds only the fields of the filter', () => {
    it('updates it for a filter on another field', async () => {
      const { docs, orm } = setup('plain');
      const id = uniqueId();
      await docs.insertOne({ _id: id, key: id });
      await orm.docs
        .where({ key: id })
        .select('id')
        .upsert({ create: { ...create, id, key: id }, update: { int32: 7 } });
      expect(await docs.findOne({ _id: id }, { promoteValues: true })).toEqual({
        _id: id,
        key: id,
        int32: 7,
      });
    });

    it('updates it for a filter on _id when every other field of the model is optional', async () => {
      const { orm } = setup('plain');
      const id = uniqueId();
      await orm.memos.create({ id });
      const updated = await orm.memos
        .where({ id })
        .upsert({ create: { id, visits: 0 }, update: { visits: 7 } });
      expect(updated).toMatchObject({ id, visits: 7 });
    });

    it.each<[string, (id: string) => MongoFilterExpr]>([
      ['an equality', (id) => MongoFieldFilter.eq('id', id)],
      ['$in with one value', (id) => MongoFieldFilter.in('id', [id])],
      ['$all with one value', (id) => MongoFieldFilter.of('id', '$all', [id])],
      ['$or with one branch', (id) => MongoOrExpr.of([MongoFieldFilter.eq('id', id)])],
    ])(
      'stores create when the filter is one _id, by %s, and the document lacks a required field',
      async (_, filterOn) => {
        const { docs, orm, read } = setup('plain');
        const id = uniqueId();
        await docs.insertOne({ _id: id });
        const upsert = () =>
          orm.docs
            .where(filterOn(id))
            .upsert({ create: { ...create, id, key: id }, update: { int32: 7 } });
        await upsert();
        expect(JSON.parse((await read(id)) ?? '')).toEqual(JSON.parse(text(inserted)));
        await upsert();
        expect(JSON.parse((await read(id)) ?? '')).toEqual(
          JSON.parse(text({ ...inserted, int32: new Int32(7) })),
        );
      },
    );
  });

  describe.each<[string, unknown]>([
    ['null', null],
    ['a list with null', [null]],
    ['another value', 5],
  ])('when another tool stored %s under the reserved field', (_name, foreign) => {
    const document = {
      ...stored,
      tags: ['x', 'y'],
      place: { city: 'Paris', zip: '75001' },
      note: 'old',
      prisma_upsert_inserting: foreign,
    };

    async function storeForeign() {
      const { docs, orm } = setup('plain');
      const id = uniqueId();
      await docs.insertOne({ _id: id, key: id, ...document });
      const read = async () => text((await docs.findOne({ _id: id })) ?? {});
      return { docs, orm, id, read, before: await read() };
    }

    it.each<[string, MongoFilterExpr, Partial<DocCreate>]>([
      ['one item of a list', MongoFieldFilter.eq('tags', 'x'), { tags: [] }],
      [
        'one member of an embedded document',
        MongoFieldFilter.eq('place.city', 'Paris'),
        { place: { city: 'Paris', zip: null } },
      ],
      ['a value that create replaces', MongoFieldFilter.eq('note', 'old'), { note: 'new' }],
    ])('fails and changes nothing, for a filter on _id and %s', async (_, filter, given) => {
      const { orm, id, read, before } = await storeForeign();
      await expect(
        orm.docs
          .where({ id })
          .where(filter)
          .upsert({ create: { ...create, ...given, id, key: uniqueId() }, update: { int32: 7 } }),
      ).rejects.toMatchObject({ code: 11000, keyPattern: { _id: 1 } });
      expect(await read()).toBe(before);
    });

    it('updates the document and keeps the field, for a filter on _id alone', async () => {
      const { orm, id, read, before } = await storeForeign();
      await orm.docs
        .where({ id })
        .upsert({ create: { ...create, id, key: id }, update: { int32: 7 } });
      expect(JSON.parse(await read())).toEqual({
        ...JSON.parse(before),
        int32: { $numberInt: '7' },
      });
    });

    it('inserts a new document, for a filter that does not fix one _id', async () => {
      const { docs, orm, id, read, before } = await storeForeign();
      const [other, created] = [uniqueId(), uniqueId()];
      await orm.docs
        .where(MongoFieldFilter.in('id', [id, other]))
        .upsert({ create: { ...create, id: created, key: created }, update: { int32: 7 } });
      expect(await read()).toBe(before);
      expect(await docs.findOne({ _id: created })).not.toBeNull();
    });
  });

  describe.each(['plain', 'validated'])('in a %s collection, with null in the field', (dbName) => {
    const nulls = { rating: null, labels: null };

    it.each<[string, string, DocUpdate]>([
      ['$inc', 'rating', (u) => [u.rating.inc(5)]],
      ['$mul', 'rating', (u) => [u.rating.mul(3)]],
      ['$push', 'labels', (u) => [u.labels.push('a')]],
      ['$addToSet', 'labels', (u) => [u.labels.addToSet('a')]],
      ['$pull', 'labels', (u) => [u.labels.pull('a')]],
      ['$pop', 'labels', (u) => [u.labels.pop(1)]],
    ])(
      '%s fails on a match, as in updateFirst, and does not affect an insert, also of a filter on null',
      async (operator, field, update) => {
        const document = { ...stored, ...nulls };
        const unchanged = { failed: true, stored: text(document) };
        const upsertBy = (filter: 'id' | 'key') => (orm: Orm, id: string) =>
          orm.docs
            .where({ [filter]: id })
            .upsert({ create: { ...create, ...nulls, id, key: id }, update });
        expect(
          await resultOf(dbName, document, (orm, id) => orm.docs.where({ id }).updateFirst(update)),
        ).toEqual(unchanged);
        expect(await resultOf(dbName, document, upsertBy('id'))).toEqual(unchanged);
        expect(await resultOf(dbName, document, upsertBy('key'))).toEqual(unchanged);

        const { docs, read } = setup(dbName);
        let statements = 0;
        const { orm } = ormOver(server.client, dbName, [
          {
            name: 'statements',
            familyId: 'mongo',
            activityStarted: async () => {
              statements++;
            },
          },
        ]);
        const id = uniqueId();
        await docs.insertOne({ _id: id, key: id, ...document });
        await expect(upsertBy('id')(orm, id)).rejects.toThrow(
          `upsert: ${operator} cannot change "${field}", because the stored value is null`,
        );
        expect(statements).toBe(1);

        const [byId, byKey] = [uniqueId(), uniqueId()];
        await upsertBy('id')(orm, byId);
        await upsertBy('key')(orm, byKey);
        expect([await read(byId), await read(byKey)]).toEqual([
          text({ ...inserted, ...nulls }),
          text({ ...inserted, ...nulls }),
        ]);

        const [withValue, withoutField] = [uniqueId(), uniqueId()];
        const values = { rating: 4, labels: ['given'] };
        const upsertWhereNull = (id: string, given: Partial<typeof values>) =>
          orm.docs
            .where({ key: id })
            .where(MongoFieldFilter.eq(field, null))
            .upsert({ create: { ...create, ...given, id, key: id }, update });
        await upsertWhereNull(withValue, values);
        await upsertWhereNull(withoutField, {});
        expect([await read(withValue), await read(withoutField)]).toEqual([
          text({ ...inserted, rating: new Int32(4), labels: ['given'] }),
          text({ ...inserted, [field]: null }),
        ]);
      },
    );
  });

  it.each<[string, Document, DocUpdate]>([
    ['inc of a double by a decimal', { decimal: new Double(1.1) }, (u) => [u.decimal.inc('2.20')]],
    ['mul of a double by a decimal', { decimal: new Double(1.1) }, (u) => [u.decimal.mul('2.20')]],
    [
      'inc of an int64 by a double',
      { double: long(9007199254740993n) },
      (u) => [u.double.inc(0.5)],
    ],
    [
      'mul of an int64 by a double',
      { double: long(9007199254740993n) },
      (u) => [u.double.mul(0.5)],
    ],
  ])('stores the digits updateFirst stores, on %s', async (_, document, update) => {
    const expected = await resultOf('plain', document, (orm, id) =>
      orm.docs.where({ id }).updateFirst(update),
    );
    expect(expected.stored).not.toEqual(text(document));
    expect(
      await resultOf('plain', document, (orm, id) =>
        orm.docs.where({ id }).upsert({ create: { ...create, id, key: id }, update }),
      ),
    ).toEqual(expected);
  });

  it.each<[string, Document, DocUpdate]>([
    ['maximum', { int64: long(MAX) }, (u) => [u.int64.inc(1n)]],
    ['minimum', { int64: long(MIN) }, (u) => [u.int64.inc(-1n)]],
    ['maximum, multiplied', { int64: long(MAX) }, (u) => [u.int64.mul(2n)]],
    ['minimum, multiplied', { int64: long(MIN) }, (u) => [u.int64.mul(-1n)]],
    ['a date', { int64: new Date(5) }, (u) => [u.int64.inc(1n)]],
    ['a text', { int64: '5', tags: 'a' }, (u) => [u.int64.inc(1n)]],
    ['a text for a list', { tags: 'a' }, (u) => [u.tags.pull('a')]],
    ['a text to pop from', { tags: 'a' }, (u) => [u.tags.pop(1)]],
    ['a pop of neither end', { tags: ['a', 'b'] }, (u) => [u.tags.pop(0 as never)]],
  ])('fails and changes nothing, as updateFirst does, on %s', async (_, document, update) => {
    const unchanged = { failed: true, stored: text(document) };
    expect(
      await resultOf('plain', document, (orm, id) => orm.docs.where({ id }).updateFirst(update)),
    ).toEqual(unchanged);
    expect(
      await resultOf('plain', document, (orm, id) =>
        orm.docs.where({ id }).upsert({ create: { ...create, id, key: id }, update }),
      ),
    ).toEqual(unchanged);
  });

  describe('when create sets a field with an update default, and a document is stored', () => {
    const old = new Date('2000-01-01T00:00:00Z');
    const given = new Date('2001-01-01T00:00:00Z');

    async function storePage() {
      const pages = server.client.db('plain').collection('pages');
      const page = { _id: new ObjectId(), key: uniqueId(), visits: 1, title: 'stored' };
      await pages.insertOne({ ...page, updatedAt: old });
      const statements: string[] = [];
      const { orm } = ormOver(server.client, 'plain', [
        {
          name: 'outcomes',
          familyId: 'mongo',
          activityEnded: async (_activity, result) => {
            statements.push(result.outcome);
          },
        },
      ]);
      const upsert = (filter: { id?: string; key: string }) =>
        orm.pages.where(filter).upsert({
          create: { key: filter.key, visits: 100, title: 'created', updatedAt: given },
          update: (u) => [u.visits.inc(1)],
        });
      return { page, statements, upsert, stored: () => pages.findOne({ _id: page._id }), pages };
    }

    it.each([
      ['its id and a second field', true],
      ['the second field alone', false],
    ])('updates it for a filter on %s, and writes nothing from create', async (_, byId) => {
      const { page, statements, upsert, stored, pages } = await storePage();
      await upsert({ key: page.key, ...(byId ? { id: page._id.toHexString() } : {}) });
      const { updatedAt, ...rest } = (await stored()) as Document;
      expect(rest).toEqual({ ...page, visits: 2 });
      expect(updatedAt.getTime()).toBeGreaterThan(given.getTime());
      expect(await pages.countDocuments({ key: page.key })).toBe(1);
      expect(statements).toEqual(['succeeded']);
    });

    it('fails with a duplicate key when the second field has another value', async () => {
      const { page, statements, upsert, stored, pages } = await storePage();
      const key = uniqueId();
      await expect(upsert({ id: page._id.toHexString(), key })).rejects.toMatchObject({
        code: 11000,
      });
      expect(await stored()).toEqual({ ...page, updatedAt: old });
      expect(await pages.countDocuments({ key })).toBe(0);
      expect(statements).toEqual(['failed']);
    });
  });

  describe('pull from a list of BSON values', () => {
    const kinds: Record<string, unknown> = {
      text: 'apple',
      Int32: new Int32(1),
      'Double equal to an Int32': new Double(1),
      'Decimal128 equal to an Int32': Decimal128.fromString('1'),
      Long: long(2n),
      Double: new Double(1.5),
      NaN: new Double(Number.NaN),
      Decimal128: Decimal128.fromString('2.5'),
      boolean: true,
      Date: new Date(5),
      ObjectId: new ObjectId(),
      Binary: new Binary(Buffer.from('x')),
      Uint8Array: new Uint8Array([121]),
      Timestamp: new Timestamp({ t: 1, i: 1 }),
      Code: new Code('f()'),
      'Code with a scope': new Code('f()', { a: 1 }),
      MinKey: new MinKey(),
      MaxKey: new MaxKey(),
      BSONSymbol: new BSONSymbol('pear'),
      'text equal to a BSONSymbol': 'pear',
      list: ['apple'],
    };
    const document = { anything: [...Object.values(kinds), 'other'] };
    const upsertWith = (update: DocUpdate) => (orm: Orm, id: string) =>
      orm.docs.where({ id }).upsert({ create: { ...create, id, key: id }, update });

    /** `updateFirst` and `upsert` both succeed, change the document, and leave the same. */
    async function expectSameRemoval(document: Document, update: DocUpdate) {
      const untouched = await resultOf('plain', document, async () => undefined);
      const expected = await resultOf('plain', document, (orm, id) =>
        orm.docs.where({ id }).updateFirst(update),
      );
      expect(expected.failed).toBe(false);
      expect(expected.stored).not.toEqual(untouched.stored);
      expect(await resultOf('plain', document, upsertWith(update))).toEqual(expected);
    }

    it.each(Object.entries(kinds))(
      'removes what updateFirst removes, for a %s',
      async (_, value) => {
        await expectSameRemoval(document, (u) => [u.anything.pull(value as never)]);
      },
    );

    it.each(Object.entries({ ...kinds, document: { a: 1 }, 'empty list': [] }))(
      'removes what updateFirst removes, for a %s in a member',
      async (_, value) => {
        const members = [...Object.values(kinds), { a: 1 }, { a: 1, b: 2 }, [], [['apple']]];
        const tagged = { tagged: [...members.map((extra) => ({ extra })), {}] };
        await expectSameRemoval(tagged, (u) => [u.tagged.pull({ extra: value } as never)]);
      },
    );

    it.each([
      ['RegExp', /^a/],
      ['BSONRegExp', new BSONRegExp('^a')],
    ])('refuses a %s, which MongoDB reads as a pattern', async (_, pattern) => {
      const { orm } = setup('plain');
      const refused = { code: 'ORM.OPERATION_UNSUPPORTED' };
      await expect(
        upsertWith((u) => [u.anything.pull(pattern as never)])(orm, uniqueId()),
      ).rejects.toMatchObject(refused);
      await expect(
        upsertWith((u) => [u.tagged.pull({ extra: pattern } as never)])(orm, uniqueId()),
      ).rejects.toMatchObject(refused);
    });
  });

  it.each<[string, DocUpdate]>([
    ['a dot path', (u) => [u('place.city').set('Oslo')]],
    ['a push of $each', (u) => [u.tags.push({ $each: ['a'] } as never)]],
    ['an addToSet of $each', (u) => [u.tags.addToSet({ $each: ['a'] } as never)]],
    ['a pull by $in', (u) => [u.tags.pull({ $in: ['a'] } as never)]],
    ['a pull by a member named by a dot path', (u) => [u.items.pull({ 'a.b': 1 } as never)]],
    ['a pull of a document from a list of BSON values', (u) => [u.anything.pull({ a: 1 })]],
  ])('refuses %s and changes nothing, on a match and on an insert', async (_, update) => {
    const refused = { code: 'ORM.OPERATION_UNSUPPORTED', meta: { method: 'upsert' } };
    const { docs, orm, read } = setup('plain');
    const [id, absent] = [uniqueId(), uniqueId()];
    await docs.insertOne({ _id: id, key: id, ...stored });
    for (const each of [id, absent]) {
      await expect(
        orm.docs.where({ id: each }).upsert({ create: { ...create, id: each, key: each }, update }),
      ).rejects.toMatchObject(refused);
    }
    expect([await read(id), await read(absent)]).toEqual([text(stored), null]);
  });

  it('says what went out of range', async () => {
    const { docs, orm } = setup('plain');
    const id = uniqueId();
    await docs.insertOne({ _id: id, key: id, int64: long(MAX) });
    await expect(
      orm.docs
        .where({ id })
        .upsert({ create: { ...create, id, key: id }, update: (u) => [u.int64.inc(1n)] }),
    ).rejects.toThrow('the result of $inc on "int64" is out of range');
  });
});

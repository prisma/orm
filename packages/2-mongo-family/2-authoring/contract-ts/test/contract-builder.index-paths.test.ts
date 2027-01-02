import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model, rel, valueObject } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

type Indexes = NonNullable<Parameters<typeof model>[1]['indexes']>;

const string = () => field.scalar(type.String());
const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

const Geo = valueObject('Geo', { fields: { lat: field.scalar(type.Double()) } });
const Address = valueObject('Address', {
  fields: {
    city: string(),
    street: string().optional(),
    geo: field.valueObject(Geo),
    meta: field.scalar(type.PlainJson()),
    raw: field.scalar(type.Bson()),
    tags: string().many(),
  },
});
const Part = valueObject('Part', { fields: { code: string() } });
const Item = valueObject('Item', {
  fields: {
    _id: string(),
    sku: string(),
    note: string().optional(),
    parts: field.valueObject(Part).many(),
    detail: field.valueObject(Part).optional(),
    labels: string().many(),
  },
});
const Key = valueObject('Key', { fields: { region: string() } });

function build(indexes: Indexes, kioskIndexes: Indexes = []) {
  const User = model('User', { collection: 'users', fields: { _id: id(), name: string() } });
  const Cover = model('Cover', {
    owner: 'Shop',
    fields: { id: id(), title: string().mongo({ field: 't' }) },
  });
  const Shop = model('Shop', {
    collection: 'shops',
    storageRelations: { cover: { field: 'cvr' }, photos: { field: 'photos' } },
    fields: {
      id: id(),
      name: string(),
      kind: string(),
      authorId: field.scalar(type.ObjectId()),
      address: field.valueObject(Address).mongo({ field: 'addr' }),
      second: field.valueObject(Address).optional(),
      items: field.valueObject(Item).many(),
      tags: string().many(),
      loose: field.valueObject(Item).many({ elementsNullable: true }),
    },
    relations: {
      cover: rel.hasOne('Cover'),
      photos: rel.hasMany('Cover'),
      author: rel.belongsTo(User, { from: 'authorId', to: User.ref('_id') }),
    },
    indexes,
    discriminator: { field: 'kind', variants: { Kiosk: { value: 'kiosk' } } },
  });
  const Kiosk = model('Kiosk', {
    base: Shop,
    fields: { spot: field.valueObject(Address), extras: field.valueObject(Item).many() },
    indexes: kioskIndexes,
  });
  const Region = model('Region', {
    collection: 'regions',
    fields: { id: field.valueObject(Key).mongo({ field: '_id' }) },
    indexes: [index({ 'id.region': 1 })],
  });
  return defineContract({
    family: mongoFamilyPack,
    target: mongoTargetPack,
    models: { User, Cover, Shop, Kiosk, Region },
    valueObjects: { Address, Geo, Item, Key, Part },
  });
}

interface StoredCollections {
  readonly namespaces: {
    readonly unbound: {
      readonly entries: {
        readonly collection: Record<string, { readonly indexes?: readonly unknown[] }>;
      };
    };
  };
}

function storedIndexes(collection: string, contract: { readonly storage: unknown }) {
  const storage: StoredCollections = JSON.parse(JSON.stringify(contract.storage));
  return storage.namespaces.unbound.entries.collection[collection]?.indexes;
}

function endingWith(text: string): RegExp {
  return new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}

function refusalOf(indexes: Indexes, kioskIndexes?: Indexes) {
  try {
    build(indexes, kioskIndexes);
  } catch (error) {
    const { code, message, meta, nextActions } = error as {
      code: string;
      message: string;
      meta: Record<string, unknown>;
      nextActions: readonly unknown[] | undefined;
    };
    return { code, message, meta, nextActions };
  }
  throw new Error('expected a refusal');
}

describe('an index on a path into an embedded document', () => {
  it.each([
    ['a value object under another stored name', { 'address.city': 1 }, ['addr.city', 1]],
    ['two levels', { 'address.geo.lat': -1 }, ['addr.geo.lat', -1]],
    ['a value object itself', { 'address.geo': 1 }, ['addr.geo', 1]],
    ['a list', { 'items.sku': 1 }, ['items.sku', 1]],
    ['a text index', { 'address.city': 'text' }, ['addr.city', 'text']],
    ['a wildcard below a path', { 'address.meta.$**': 1 }, ['addr.meta.$**', 1]],
    ['an embedded model', { 'cover.title': 1 }, ['cvr.t', 1]],
    ['an embedded model itself', { cover: 1 }, ['cvr', 1]],
    ['the id of an embedded model', { 'photos.id': 1 }, ['photos._id', 1]],
    ['a field named _id in a list', { 'items._id': 1 }, ['items._id', 1]],
    ['a hashed id', { id: 'hashed' }, ['_id', 'hashed']],
  ] as const)('accepts %s, and stores and names it by its stored path', (_, fields, stored) => {
    const [path, direction] = stored;
    expect(storedIndexes('shops', build([index(fields)]))).toEqual([
      { kind: 'mongo-index', name: `${path}_${direction}`, keys: [{ field: path, direction }] },
    ]);
  });

  it('accepts a path, and the id, beside another field', () => {
    const indexes = [index({ 'address.city': -1, name: 1 }), index({ id: 1, name: 1 })];
    expect(storedIndexes('shops', build(indexes))).toMatchObject([
      { name: 'addr.city_-1_name_1' },
      { name: '_id_1_name_1' },
    ]);
  });

  it('accepts a field of a value object stored as _id', () => {
    expect(storedIndexes('regions', build([]))).toEqual([
      { kind: 'mongo-index', name: '_id.region_1', keys: [{ field: '_id.region', direction: 1 }] },
    ]);
  });

  it('takes a field whose name contains a dot as that field', () => {
    const Doc = model('Doc', {
      collection: 'docs',
      fields: { _id: field.scalar(type.ObjectId()), 'a.b': string().mongo({ field: 'ab' }) },
      indexes: [index({ 'a.b': 1 })],
    });
    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { Doc },
    });
    expect(storedIndexes('docs', contract)).toMatchObject([
      { name: 'ab_1', keys: [{ field: 'ab', direction: 1 }] },
    ]);
  });

  it('stores an embedded model named like an object method under its own name', () => {
    const Part = model('Part', { owner: 'Doc', fields: { sku: string() } });
    const Doc = model('Doc', {
      collection: 'docs',
      fields: { _id: field.scalar(type.ObjectId()) },
      storageRelations: {},
      relations: { constructor: rel.hasMany('Part') },
      indexes: [index({ 'constructor.sku': 1 })],
    });
    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { Doc, Part },
    });
    expect(storedIndexes('docs', contract)).toMatchObject([{ name: 'constructor.sku_1' }]);
  });

  it('gives a variant index the condition of the variant', () => {
    expect(storedIndexes('shops', build([], [index({ 'spot.city': 1 })]))).toEqual([
      {
        kind: 'mongo-index',
        name: 'spot.city_1',
        keys: [{ field: 'spot.city', direction: 1 }],
        partialFilterExpression: { kind: 'kiosk' },
      },
    ]);
  });

  it('merges a plain index into a unique one on the same path', () => {
    const indexes = [index({ 'address.city': 1 }), index({ 'address.city': 1 }, { unique: true })];
    expect(storedIndexes('shops', build(indexes))).toEqual([
      {
        kind: 'mongo-index',
        name: 'addr.city_1',
        keys: [{ field: 'addr.city', direction: 1 }],
        unique: true,
      },
    ]);
  });

  it.each([
    [
      'a missing nested field',
      { 'address.town': 1 },
      'references unknown field "address.town": "Address" has no field "town".',
      { fieldName: 'town', path: 'address.town', declaredIn: 'Address' },
    ],
    [
      'a missing first field',
      { 'adress.city': 1 },
      'references unknown field "adress.city": "Shop" has no field "adress".',
      { fieldName: 'adress', path: 'adress.city', declaredIn: 'Shop' },
    ],
    [
      'a name every object has',
      { 'constructor.x': 1 },
      'references unknown field "constructor.x": "Shop" has no field "constructor".',
      { fieldName: 'constructor' },
    ],
    [
      'a path that ends in a dot',
      { 'address.': 1 },
      'references unknown field "address.": "Address" has no field "".',
      { fieldName: '' },
    ],
    [
      'a missing field below a wildcard',
      { 'address.town.$**': 1 },
      '"Address" has no field "town".',
      { path: 'address.town' },
    ],
  ] as const)('refuses %s, naming the part that is wrong', (_, fields, message, meta) => {
    expect(refusalOf([index(fields)])).toMatchObject({
      code: 'CONTRACT.FIELD_UNKNOWN',
      message: expect.stringContaining(message),
      meta,
    });
  });

  it.each([
    [
      'a path into a plain value',
      index({ 'address.city.x': 1 }),
      '"address.city" is not an embedded document. Index "address.city" itself, or a field of an embedded document.',
      'path-into-value',
    ],
    [
      'a path into Json, offering a wildcard',
      index({ 'address.meta.a': 1 }),
      'Declare what "address.meta" holds as a valueObject, or index everything inside it with the key "address.meta.$**".',
      'path-into-any-value',
    ],
    [
      'a unique path into Bson, offering no wildcard',
      index({ 'address.raw.a': 1 }, { unique: true }),
      'Declare what "address.raw" holds as a valueObject.',
      'path-into-any-value',
    ],
    [
      'a path into a model stored in another collection',
      index({ 'author.name': 1 }),
      '"author" is stored in another collection. Put the index on model "User".',
      'path-into-other-collection',
    ],
  ])('refuses %s', (_, refused, message, reason) => {
    expect(refusalOf([refused])).toMatchObject({
      code: 'CONTRACT.INDEX_INVALID',
      message: expect.stringContaining(message),
      meta: { modelName: 'Shop', reason },
      nextActions: [{ kind: 'edit-file', label: expect.stringMatching(/^(Index|Declare|Put) /) }],
    });
  });

  it('refuses a path of a variant that starts at a field of its base', () => {
    expect(refusalOf([], [index({ 'address.city': 1 })])).toMatchObject({
      code: 'CONTRACT.FIELD_UNKNOWN',
      meta: { modelName: 'Kiosk', fieldName: 'address' },
    });
  });
});

describe('a unique index on a path', () => {
  it.each([
    [{ 'address.street': 1 }, 'address.street', 'is optional'],
    [{ 'second.city': 1 }, 'second', 'is optional'],
    [{ 'items.sku': 1 }, 'items', 'is a list, which may be empty'],
    [{ 'address.tags': 1 }, 'address.tags', 'is a list, which may be empty'],
    [{ 'cover.title': 1 }, 'cover', 'is an embedded model'],
    [{ cover: 1 }, 'cover', 'is an embedded model'],
    [{ name: 1, 'second.city': 1 }, 'second', 'is optional'],
  ] as const)('refuses %j, which may have no value, naming the part', (fields, part, cause) => {
    expect(refusalOf([index(fields, { unique: true })])).toMatchObject({
      code: 'CONTRACT.INDEX_INVALID',
      message: expect.stringContaining(`but "${part}" ${cause}`),
      meta: { partPath: part, reason: 'unique-path-may-lack-value' },
    });
    expect(refusalOf([index(fields, { unique: true, sparse: false })])).toMatchObject({
      meta: { reason: 'unique-path-may-lack-value' },
    });
  });

  it.each([
    ['sparse for a list on the way', { 'items.sku': 1 }, 'sparse: true'],
    ['sparse for an optional document on the way', { 'second.city': 1 }, 'sparse: true'],
    ['sparse for an optional document in a list', { 'items.detail.code': 1 }, 'sparse: true'],
    ['sparse for a list in a list', { 'items.parts.code': 1 }, 'sparse: true'],
    ['sparse for a list with nullable elements', { 'loose.sku': 1 }, 'sparse: true'],
    [
      'a filter for an optional last part, which may be stored as null',
      { 'address.street': 1 },
      'partialFilterExpression: {"addr.street":{"$gte":""}}',
    ],
    [
      'a filter for a list as the last part',
      { 'address.tags': 1 },
      'partialFilterExpression: {"addr.tags":{"$gte":""}}',
    ],
    [
      'a condition for each text that may have no value',
      { 'address.city': 1, 'second.city': 1, 'items.sku': 1 },
      'partialFilterExpression: {"second.city":{"$gte":""},"items.sku":{"$gte":""}}',
    ],
    [
      'what the filter must do for a type other than text',
      { 'second.geo.lat': 1, name: 1 },
      'a partialFilterExpression that matches only documents with a value other than null in the stored path "second.geo.lat"',
    ],
    [
      'what the filter must do for each path, when one is not text',
      { 'second.geo.lat': 1, 'items.sku': 1 },
      'a partialFilterExpression that matches only documents with a value other than null in the stored paths "second.geo.lat" and "items.sku"',
    ],
    [
      'what the filter must do for an embedded document',
      { cover: 1, name: 1 },
      'a partialFilterExpression that matches only documents with a value other than null in the stored path "cvr"',
    ],
  ] as const)('offers %s', (_, fields, option) => {
    const edit = `Leave them out with ${option}`;
    expect(refusalOf([index(fields, { unique: true })])).toMatchObject({
      message: expect.stringMatching(
        endingWith(
          `and MongoDB indexes a missing value as null, so two documents without one conflict. ${edit}.`,
        ),
      ),
      nextActions: [{ kind: 'edit-file', label: edit }],
    });
  });

  it.each([
    [
      { 'items.note': 1 },
      'items.note',
      'Make "items.note" required, and leave out documents with an empty list with sparse: true',
    ],
    [
      { name: 1, 'items.note': 1 },
      'items.note',
      'Make "items.note" required, and leave out documents with an empty list with partialFilterExpression: {"items.note":{"$gte":""}}',
    ],
    [
      { name: 1, 'loose.sku': 1 },
      'loose',
      'Make the elements of "loose" required, and leave out documents with an empty list with partialFilterExpression: {"loose.sku":{"$gte":""}}',
    ],
    [{ name: 1, 'items.parts.code': 1 }, 'items.parts', 'Remove the index'],
    [{ 'items.labels': 1 }, 'items.labels', 'Remove the index'],
  ] as const)(
    'does not offer only a filter for %j, where it is not enough',
    (fields, part, edit) => {
      expect(refusalOf([index(fields, { unique: true })])).toMatchObject({
        message: expect.stringMatching(
          endingWith(
            `so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. ${edit}.`,
          ),
        ),
        meta: { partPath: part },
        nextActions: [{ kind: 'edit-file', label: edit }],
      });
    },
  );

  it('does not offer sparse on a variant, whose index has a filter', () => {
    const { message } = refusalOf([], [index({ 'extras.sku': 1 }, { unique: true })]);
    expect(message).toContain('"extras" is a list');
    expect(message).not.toContain('sparse');
  });

  it('accepts one whose parts are all required, and one that says which documents it covers', () => {
    const indexes = [
      index({ 'address.city': 1 }, { unique: true }),
      index({ 'second.city': 1 }, { unique: true, sparse: true }),
      index(
        { 'items.sku': 1 },
        { unique: true, partialFilterExpression: { 'items.sku': { $gte: '' } } },
      ),
    ];
    expect(storedIndexes('shops', build(indexes))).toEqual([
      expect.objectContaining({ name: 'addr.city_1', unique: true }),
      expect.objectContaining({ name: 'second.city_1', unique: true, sparse: true }),
      expect.objectContaining({
        name: 'items.sku_1',
        unique: true,
        partialFilterExpression: { 'items.sku': { $gte: '' } },
      }),
    ]);
  });
});

describe('an index on a path in a collection with a default collation', () => {
  const en = { locale: 'en', strength: 2 } as const;
  const simple = { locale: 'simple' } as const;

  function people(indexes: Indexes) {
    return defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: {
        Person: model('Person', {
          collection: 'people',
          collectionOptions: { collation: en },
          fields: { _id: id(), address: field.valueObject(Address).mongo({ field: 'addr' }) },
          indexes,
        }),
      },
      valueObjects: { Address, Geo },
    });
  }

  it('keeps one without a collation and a simple one, which are two indexes', () => {
    const indexes = [
      index({ 'address.city': 1 }),
      index({ 'address.city': 1 }, { name: 'exact', collation: simple }),
    ];
    expect(storedIndexes('people', people(indexes))).toMatchObject([
      { name: 'addr.city_1', keys: [{ field: 'addr.city', direction: 1 }] },
      { name: 'exact', keys: [{ field: 'addr.city', direction: 1 }], collation: simple },
    ]);
  });

  it('refuses one without a collation beside one that writes out the default', () => {
    const indexes = [
      index({ 'address.city': 1 }),
      index({ 'address.city': 1 }, { name: 'written', collation: en }),
    ];
    expect(() => people(indexes)).toThrow(
      "An index without a collation gets the collection's default collation",
    );
  });

  it('merges a plain one into a unique one that writes out the default', () => {
    const indexes = [
      index({ 'address.city': 1 }),
      index({ 'address.city': 1 }, { unique: true, collation: en }),
    ];
    expect(storedIndexes('people', people(indexes))).toEqual([
      {
        kind: 'mongo-index',
        name: 'addr.city_1',
        keys: [{ field: 'addr.city', direction: 1 }],
        unique: true,
        collation: en,
      },
    ]);
  });

  it('refuses a text index that is not simple, and accepts a simple one', () => {
    expect(() => people([index({ 'address.city': 'text' })])).toThrow(
      'which MongoDB indexes only with the simple collation',
    );
    const accepted = people([index({ 'address.city': 'text' }, { collation: simple })]);
    expect(storedIndexes('people', accepted)).toMatchObject([{ name: 'addr.city_text' }]);
  });
});

describe('an index on a path through a relation that may not embed its model', () => {
  it('refuses the relation', () => {
    const Author = model('Author', {
      collection: 'authors',
      fields: { _id: id(), name: string() },
    });
    const Book = model('Book', {
      collection: 'books',
      fields: { _id: id() },
      relations: { author: rel.hasOne('Author') },
      indexes: [index({ 'author.name': 1 })],
    });
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { Author, Book },
      }),
    ).toThrow('Relation "Book.author" embeds model "Author"');
  });
});

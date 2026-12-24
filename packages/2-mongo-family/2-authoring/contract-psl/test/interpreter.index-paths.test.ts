import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import { interpretMongoContract } from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const lookups = {
  scalarTypes: new Map([
    ['String', 'mongo/string@1'],
    ['Json', 'mongo/json@1'],
    ['ObjectId', 'mongo/objectId@1'],
  ]),
  defaultFunctionRegistry: new Map(),
  codecLookup: mongoCodecLookup,
  dataTypes: mongoDataTypeSupport,
} as const;

function shop(attributes: string, idAttributes = '') {
  return `type Geo {
  lat String
}

type Address {
  city   String
  street String?
  geo    Geo
  meta   Json
}

type Item {
  sku  String
  note String?
}

model User {
  id    ObjectId @id @map("_id")
  name  String
  shops Shop[]
}

model Shop {
  id       ObjectId @id @map("_id") ${idAttributes}
  name     String
  authorId ObjectId
  author   User     @relation(fields: [authorId], references: [id])
  address  Address  @map("addr")
  second   Address?
  items    Item[]
  ${attributes}
  @@map("shops")
}
`;
}

function indexesOf(schema: string): unknown {
  const result = interpretMongoContract(schema, lookups);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return JSON.parse(JSON.stringify(result.value.storage)).namespaces.unbound.entries.collection
    .shops.indexes;
}

/** Each diagnostic with the schema text it points at. */
function refusalsOf(schema: string) {
  const result = interpretMongoContract(schema, lookups);
  if (result.ok) throw new Error('expected a refusal');
  return result.failure.diagnostics.map(({ code, message, span }) => ({
    code,
    message,
    at: span === undefined ? undefined : schema.slice(span.start.offset, span.end.offset),
  }));
}

describe('a PSL index on a path into a composite type', () => {
  it.each([
    ['@@index([address.city])', 'addr.city', 1],
    ['@@index([sort(address.city, Desc)])', 'addr.city', -1],
    ['@@index([address.geo.lat])', 'addr.geo.lat', 1],
    ['@@index([address.geo])', 'addr.geo', 1],
    ['@@index([address.street])', 'addr.street', 1],
    ['@@index([items.sku])', 'items.sku', 1],
    ['@@index([address.city], type: "hashed")', 'addr.city', 'hashed'],
    ['@@textIndex([address.city])', 'addr.city', 'text'],
    ['@@index([wildcard(address.meta)])', 'addr.meta.$**', 1],
  ])('accepts %s, and stores and names it by its stored path', (attribute, path, direction) => {
    expect(indexesOf(shop(attribute))).toEqual([
      { kind: 'mongo-index', name: `${path}_${direction}`, keys: [{ field: path, direction }] },
    ]);
  });

  it('accepts a path beside another field, and a unique index on a required path', () => {
    expect(
      indexesOf(shop('@@index([sort(address.city, Desc), name])\n  @@unique([address.city])')),
    ).toMatchObject([{ name: 'addr.city_-1_name_1' }, { name: 'addr.city_1', unique: true }]);
  });

  it.each([
    [
      '@@index([name, address.town])',
      'PSL_INDEX_FIELD_NOT_FOUND',
      'Index on model "Shop" references unknown field "address.town": "Address" has no field "town"',
      'address.town',
    ],
    [
      '@@index([sort(adress.city, Desc)])',
      'PSL_INDEX_FIELD_NOT_FOUND',
      'Index on model "Shop" references unknown field "adress.city": "Shop" has no field "adress"',
      'adress.city',
    ],
    [
      '@@index([wildcard(address.town)])',
      'PSL_INDEX_FIELD_NOT_FOUND',
      'Index on model "Shop" references unknown field "address.town": "Address" has no field "town"',
      'address.town',
    ],
    [
      '@@index([name.city])',
      'PSL_INVALID_INDEX',
      'Index field "name.city" on model "Shop": "name" is not an embedded document. Index "name" itself, or a field of a composite type.',
      'name.city',
    ],
    [
      '@@index([address.meta.a])',
      'PSL_INVALID_INDEX',
      'Index field "address.meta.a" on model "Shop": "address.meta" can hold any value, so nothing can check that the path exists. Declare what it holds as a `type`, or index everything inside it with wildcard(address.meta).',
      'address.meta.a',
    ],
    [
      '@@textIndex([address.meta.a])',
      'PSL_INVALID_INDEX',
      'Index field "address.meta.a" on model "Shop": "address.meta" can hold any value, so nothing can check that the path exists. Declare what it holds as a `type`.',
      'address.meta.a',
    ],
    [
      '@@index([author.name])',
      'PSL_INVALID_INDEX',
      'Index field "author.name" on model "Shop": "author" is stored in another collection. Put the index on model "User".',
      'author.name',
    ],
    [
      '@@index([address.city(sort: Desc)])',
      'PSL_INVALID_ATTRIBUTE_SYNTAX',
      '"address.city" is a field, not a function. Write sort(address.city, Desc).',
      'address.city(sort: Desc)',
    ],
    [
      '@@index([name(sort: Desc)])',
      'PSL_INVALID_ATTRIBUTE_SYNTAX',
      '"name" is a field, not a function. Write sort(name, Desc).',
      'name(sort: Desc)',
    ],
    [
      '@@index([items.sku], type: "hashed")',
      'PSL_INVALID_INDEX',
      'A hashed index cannot be on a list, or on a field inside one: MongoDB refuses every document that holds a list there, an empty one too. Leave out `type: "hashed"`; an ordinary index covers each element.',
      '@@index([items.sku], type: "hashed")',
    ],
    [
      '@@index([address.city()])',
      'PSL_INVALID_ATTRIBUTE_SYNTAX',
      '"address.city" is a field, not a function. Write address.city.',
      'address.city()',
    ],
    [
      '@@unique([address.street])',
      'PSL_INVALID_INDEX',
      'Unique index field "address.street" on model "Shop": "address.street" is optional. MongoDB would allow only one document without a value there, and a unique index that allows more is not supported yet. Make "address.street" required, or choose which documents the index covers with `filter`, which names fields as MongoDB stores them, here "addr.street".',
      'address.street',
    ],
    [
      '@@unique([name, items.sku])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.sku" on model "Shop": "items" is a list, which may be empty. MongoDB would allow only one document without a value there, and a unique index that allows more is not supported yet. Choose which documents the index covers with `filter`, which names fields as MongoDB stores them, here "items.sku".',
      'items.sku',
    ],
    [
      '@@unique([items.note])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.note" on model "Shop": "items.note" is optional. So one element of a list can have a value and another none, and MongoDB refuses the next document like that, with a filter too. Make "items.note" required.',
      'items.note',
    ],
    [
      '@@index([name], sparse: true, filter: "{}")',
      'PSL_INVALID_INDEX',
      'Index on model "Shop" combines `sparse: true` with a filter, which MongoDB does not allow. The index of a variant always has a filter, the condition of the variant. Remove `sparse`, and say in `filter` which documents the index covers.',
      '@@index([name], sparse: true, filter: "{}")',
    ],
    [
      '@@unique([items.sku])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.sku" on model "Shop": "items" is a list, which may be empty. MongoDB would allow only one document without a value there, and a unique index that allows more is not supported yet. Choose which documents the index covers with `filter`, which names fields as MongoDB stores them, here "items.sku", or with `sparse: true`.',
      'items.sku',
    ],
  ])('refuses %s once, at the path', (attribute, code, message, at) => {
    expect(refusalsOf(shop(attribute))).toEqual([{ code, message, at }]);
  });

  it('keeps reporting an unknown field written without a path', () => {
    expect(refusalsOf(shop('@@index([nmae])'))).toEqual([
      {
        code: 'PSL_UNRESOLVED_REFERENCE',
        message: 'Cannot find field "nmae" on "Shop"',
        at: 'nmae',
      },
    ]);
  });

  it('says a path into a relation that does not pair leads to another collection', () => {
    const schema = shop('').replace(
      '  shops Shop[]\n',
      '  shops Shop[] @relation(name: "none")\n  @@index([shops.name])\n',
    );
    expect(refusalsOf(schema).filter(({ at }) => at === 'shops.name')).toEqual([
      {
        code: 'PSL_INVALID_INDEX',
        message:
          'Index field "shops.name" on model "User": "shops" is stored in another collection. Put the index on model "Shop".',
        at: 'shops.name',
      },
    ]);
  });

  it('reports a nested field with an unknown type once', () => {
    const schema = shop('@@index([address.city])').replace('city   String', 'city   Strng');
    expect(refusalsOf(schema).map(({ at }) => at)).toEqual([expect.stringContaining('Strng')]);
  });

  it('accepts a unique index on an optional path that says which documents it covers', () => {
    expect(
      indexesOf(
        shop('@@unique([second.city], sparse: true)\n  @@unique([items.sku], filter: "{}")'),
      ),
    ).toMatchObject([
      { name: 'second.city_1', unique: true, sparse: true },
      { name: 'items.sku_1', unique: true, partialFilterExpression: {} },
    ]);
  });
});

describe('a PSL index on the id alone', () => {
  const message =
    'Model "Shop" indexes the field stored as _id alone. MongoDB has its own index on _id and creates no other. Remove this one.';

  it.each([
    '@@index([id])',
    '@@index([sort(id, Desc)])',
    '@@index([id], map: "by_id", sparse: true)',
    '@@unique([id])',
  ])('refuses %s', (attribute) => {
    expect(refusalsOf(shop(attribute))).toEqual([
      { code: 'PSL_INVALID_INDEX', message, at: attribute },
    ]);
  });

  it('refuses @unique on the id', () => {
    expect(refusalsOf(shop('', '@unique'))).toEqual([
      { code: 'PSL_INVALID_INDEX', message, at: '@unique' },
    ]);
  });

  it('accepts a hashed index on the id, and one with more fields', () => {
    expect(indexesOf(shop('@@index([id], type: "hashed")\n  @@index([id, name])'))).toMatchObject([
      { name: '_id_hashed' },
      { name: '_id_1_name_1' },
    ]);
  });
});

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

function shop(attributes: string) {
  return `type Geo {
  lat String
}

type Address {
  city   String
  street String?
  geo    Geo
  meta   Json
}

type Part {
  code String
  note String?
}

type Item {
  sku    String
  note   String?
  parts  Part[]
  detail Part?
}

model User {
  id    ObjectId @id @map("_id")
  name  String
  shops Shop[]
}

model Shop {
  id       ObjectId @id @map("_id")
  name     String
  nick     String?
  authorId ObjectId
  author   User     @relation(fields: [authorId], references: [id])
  address  Address  @map("addr")
  second   Address?
  items    Item[]
  loose    Item?[]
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
      '@@index([address.city()])',
      'PSL_INVALID_ATTRIBUTE_SYNTAX',
      '"address.city" is a field, not a function. Write address.city.',
      'address.city()',
    ],
    [
      '@@unique([address.street])',
      'PSL_INVALID_INDEX',
      'Unique index field "address.street" on model "Shop": "address.street" is optional, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `filter: "{\\"addr.street\\":{\\"$gte\\":\\"\\"}}"`.',
      'address.street',
    ],
    [
      '@@unique([name, items.sku])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.sku" on model "Shop": "items" is a list, which may be empty, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `filter: "{\\"items.sku\\":{\\"$gte\\":\\"\\"}}"`.',
      'items.sku',
    ],
    [
      '@@unique([second.meta])',
      'PSL_INVALID_INDEX',
      'Unique index field "second.meta" on model "Shop": "second" is optional, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `sparse: true`.',
      'second.meta',
    ],
    [
      '@@unique([name, second.meta])',
      'PSL_INVALID_INDEX',
      'Unique index field "second.meta" on model "Shop": "second" is optional, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with a `filter` that matches only documents with a value other than null in the stored path "second.meta".',
      'second.meta',
    ],
    [
      '@@unique([items.note])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.note" on model "Shop": "items.note" is optional, so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. Make "items.note" required, and leave out documents with an empty list with `sparse: true`.',
      'items.note',
    ],
    [
      '@@unique([items.sku])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.sku" on model "Shop": "items" is a list, which may be empty, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `sparse: true`.',
      'items.sku',
    ],
    [
      '@@unique([loose.sku])',
      'PSL_INVALID_INDEX',
      'Unique index field "loose.sku" on model "Shop": "loose" is a list, which may be empty, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `sparse: true`.',
      'loose.sku',
    ],
    [
      '@@unique([items.parts.code])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.parts.code" on model "Shop": "items" is a list, which may be empty, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `sparse: true`.',
      'items.parts.code',
    ],
    [
      '@@unique([items.detail.code])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.detail.code" on model "Shop": "items" is a list, which may be empty, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `sparse: true`.',
      'items.detail.code',
    ],
    [
      '@@unique([items.detail.note])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.detail.note" on model "Shop": "items.detail.note" is optional, so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. Make "items.detail.note" required, and leave out documents with an empty list with `sparse: true`.',
      'items.detail.note',
    ],
    [
      '@@unique([name, items.detail.note])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.detail.note" on model "Shop": "items.detail" is optional, so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. Make "items.detail" and "items.detail.note" required, and leave out documents with an empty list with `filter: "{\\"items.detail.note\\":{\\"$gte\\":\\"\\"}}"`.',
      'items.detail.note',
    ],
    [
      '@@unique([items.note, items.detail.code])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.note" on model "Shop": "items.note" is optional, so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. Make "items.note" and "items.detail" required, and leave out documents with an empty list with `filter: "{\\"items.note\\":{\\"$gte\\":\\"\\"},\\"items.detail.code\\":{\\"$gte\\":\\"\\"}}"`.',
      'items.note',
    ],
    [
      '@@unique([nick, second.city])',
      'PSL_INVALID_INDEX',
      'Unique index field "second.city" on model "Shop": "second" is optional, and MongoDB indexes a missing value as null, so two documents without one conflict. Leave them out with `filter: "{\\"nick\\":{\\"$gte\\":\\"\\"},\\"second.city\\":{\\"$gte\\":\\"\\"}}"`.',
      'second.city',
    ],
    [
      '@@unique([name, loose.sku])',
      'PSL_INVALID_INDEX',
      'Unique index field "loose.sku" on model "Shop": "loose" is a list whose elements may be null, so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. Make the elements of "loose" required, and leave out documents with an empty list with `filter: "{\\"loose.sku\\":{\\"$gte\\":\\"\\"}}"`.',
      'loose.sku',
    ],
    [
      '@@unique([name, items.parts.code])',
      'PSL_INVALID_INDEX',
      'Unique index field "items.parts.code" on model "Shop": "items.parts" is a list, which may be empty, so one element of a list can have a value and another none. MongoDB then indexes null too, and two such documents conflict, even with a filter. Remove the index.',
      'items.parts.code',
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

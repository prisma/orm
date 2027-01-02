/**
 * Indexes on fields inside embedded documents, on MongoDB collections that hold documents.
 */

import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { runDbVerify } from '../utils/journey-test-helpers';
import {
  apply,
  begin,
  documents,
  expectSettled,
  type MongoJourney,
  update,
  useFixture,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

function shops(indexes: string, { address = 'city String', items = 'items Item[]' } = {}): string {
  return `// use prisma-8

type Geo {
  lat Float
}

type Address {
  ${address}
  geo  Geo
  meta Json
}

type Item {
  sku String
}

model Shop {
  id      ObjectId @id @map("_id")
  name    String
  address Address  @map("addr")
  second  Address?
  ${items}

  ${indexes}
  @@map("shops")
}
`;
}

const ALL_FIELDS = `city   String
  street String
  zip    String
  code   String`;

const ALL_FORMS = `@@index([address.city])
  @@index([sort(address.street, Desc), name])
  @@index([address.geo.lat])
  @@index([address.geo])
  @@index([items.sku])
  @@index([address.code], type: "hashed")
  @@index([wildcard(address.meta)])
  @@unique([address.zip])
  @@unique([second.city], sparse: true)
  @@textIndex([name, address.city])
  @@index([id, name])`;

const shop = (name: string, city: string) => ({
  _id: new ObjectId(),
  name,
  addr: { city, geo: { lat: 1.5 }, meta: { floor: 2 } },
  second: null,
  items: [{ sku: `${name}-1` }, { sku: `${name}-2` }],
});

async function insertShops({ db }: MongoJourney) {
  await db.collection('shops').insertMany([shop('a', 'Rome'), shop('b', 'Oslo')]);
}

async function indexNames({ db }: MongoJourney, collection = 'shops') {
  const indexes = await db.collection(collection).listIndexes().toArray();
  return indexes
    .map(({ name }) => name)
    .filter((name) => name !== '_id_')
    .sort();
}

async function usedIndexes({ db }: MongoJourney, collection: string, filter: object) {
  const plan = JSON.stringify(await db.collection(collection).find(filter).explain());
  return [...new Set([...plan.matchAll(/"indexName":"([^"]+)"/g)].map(([, name]) => name))];
}

async function expectVerified(journey: MongoJourney, label: string) {
  const verified = await runDbVerify(journey.ctx, ['--strict', '--json']);
  expect(verified.exitCode, `${label}: ${verified.stdout}\n${verified.stderr}`).toBe(0);
  await expectSettled(journey, label);
}

describe('Journeys (MongoDB): indexes on fields inside embedded documents', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const start = useMongoJourneys('nested-indexes');

  it('N1: creates each form, verifies it, and queries use it', async () => {
    const journey = start('nested_indexes_n1');
    await begin(journey, 'migration plan', shops('', { address: ALL_FIELDS }), 'N1');
    await journey.db.collection('shops').insertMany(
      ['a', 'b'].map((name) => {
        const { addr, ...rest } = shop(name, 'Rome');
        return { ...rest, addr: { ...addr, street: `street ${name}`, zip: name, code: name } };
      }),
    );
    await useSchema(journey, shops(ALL_FORMS, { address: ALL_FIELDS }), 'N1');
    await apply(journey, 'migration plan', [], 'N1 indexes');

    expect(await indexNames(journey)).toEqual([
      '_id_1_name_1',
      'addr.city_1',
      'addr.code_hashed',
      'addr.geo.lat_1',
      'addr.geo_1',
      'addr.meta.$**_1',
      'addr.street_-1_name_1',
      'addr.zip_1',
      'items.sku_1',
      'name_text_addr.city_text',
      'second.city_1',
    ]);
    expect({
      nested: await usedIndexes(journey, 'shops', { 'addr.geo.lat': 1.5 }),
      list: await usedIndexes(journey, 'shops', { 'items.sku': 'a-1' }),
      wildcard: await usedIndexes(journey, 'shops', { 'addr.meta.floor': 2 }),
      compound: await usedIndexes(journey, 'shops', { 'addr.street': 'street a', name: 'a' }),
      unique: await usedIndexes(journey, 'shops', { 'addr.zip': 'a' }),
      hashed: await usedIndexes(journey, 'shops', { 'addr.code': 'a' }),
      text: await usedIndexes(journey, 'shops', { $text: { $search: 'rome' } }),
    }).toEqual({
      nested: ['addr.geo.lat_1'],
      list: ['items.sku_1'],
      wildcard: ['addr.meta.$**_1'],
      compound: ['addr.street_-1_name_1'],
      unique: ['addr.zip_1'],
      hashed: ['addr.code_hashed'],
      text: ['name_text_addr.city_text'],
    });
    await expectVerified(journey, 'N1');
  });

  it('N2: creates indexes on an embedded model and on a field inside it', async () => {
    const journey = start('nested_indexes_n2');
    await useFixture(journey, 'contract-lines-indexed.ts', 'N2');
    await apply(journey, 'migration plan', [], 'N2 start');
    await journey.db
      .collection('users')
      .insertOne({ _id: new ObjectId(), email: 'a@example.com', ln: [{ s: 'x' }] });

    expect(await indexNames(journey, 'users')).toEqual(['ln.s_1', 'ln_1']);
    expect(await usedIndexes(journey, 'users', { 'ln.s': 'x' })).toEqual(['ln.s_1']);
    await expectVerified(journey, 'N2');
  });

  it('N3: replaces the index of a renamed nested field', async () => {
    const journey = start('nested_indexes_n3');
    await begin(journey, 'migration plan', shops('@@index([address.city])'), 'N3');
    await insertShops(journey);
    const renamed = shops('@@index([address.town])', { address: 'town String' });
    await useSchema(journey, renamed, 'N3 renamed');
    await apply(journey, 'migration plan', ['--rename', 'Address.city:Address.town'], 'N3 rename');

    expect(await indexNames(journey)).toEqual(['addr.town_1']);
    expect(await usedIndexes(journey, 'shops', { 'addr.town': 'Rome' })).toEqual(['addr.town_1']);
    await expectVerified(journey, 'N3');
  });

  it('N4: drops the index of a removed nested field', async () => {
    const journey = start('nested_indexes_n4');
    await begin(journey, 'migration plan', shops('@@index([address.city])'), 'N4');
    await insertShops(journey);
    await useSchema(journey, shops('', { address: '' }), 'N4 removed');
    await apply(journey, 'migration plan', ['--delete', 'Address.city'], 'N4 remove');

    expect(await indexNames(journey)).toEqual([]);
    await expectVerified(journey, 'N4');
  });

  it('N5: adopts an index made by hand', async () => {
    const journey = start('nested_indexes_n5');
    await begin(journey, 'db update', shops(''), 'N5');
    await insertShops(journey);
    await journey.db.collection('shops').createIndex({ 'addr.city': 1 });
    await useSchema(journey, shops('@@index([address.city])'), 'N5');

    expect(await update(journey, [], 'N5 adopt')).toEqual([]);
    expect(await indexNames(journey)).toEqual(['addr.city_1']);
    await expectVerified(journey, 'N5');
  });

  it('N6: gives the existing documents an empty list for a new required list under a sparse unique index on a field inside it', async () => {
    const journey = start('nested_indexes_n6');
    await begin(journey, 'migration plan', shops('', { items: '' }), 'N6');
    const withoutItems = ['a', 'b'].map((name) => {
      const { items: _, ...rest } = shop(name, 'Rome');
      return rest;
    });
    await journey.db.collection('shops').insertMany(withoutItems);
    await useSchema(journey, shops('@@unique([items.sku], sparse: true)'), 'N6');
    await apply(journey, 'migration plan', [], 'N6 list');

    expect(await indexNames(journey)).toEqual(['items.sku_1']);
    expect(await documents(journey.db, 'shops')).toMatchObject([{ items: [] }, { items: [] }]);
    await expectVerified(journey, 'N6');
  });

  it('N7: creates indexes on a path of a variant, and queries on the variant use them', async () => {
    const journey = start('nested_indexes_n7');
    const variants = (indexes: string) => `// use prisma-8

type Spot {
  city String
  code String
}

model Place {
  id   ObjectId @id @map("_id")
  kind String

  @@discriminator(kind)
  @@map("places")
}

model Kiosk {
  spot Spot @map("sp")

  @@base(Place, "kiosk")
  ${indexes}
}

model Office {
  floor Int

  @@base(Place, "office")
}
`;
    await begin(journey, 'migration plan', variants(''), 'N7');
    const places = journey.db.collection('places');
    await places.insertMany([
      { kind: 'kiosk', sp: { city: 'Rome', code: 'a' } },
      { kind: 'office', floor: 1 },
      { kind: 'office', floor: 2 },
    ]);
    await useSchema(journey, variants('@@index([spot.city])\n  @@unique([spot.code])'), 'N7');
    await apply(journey, 'migration plan', [], 'N7 indexes');

    expect(await indexNames(journey, 'places')).toEqual(['sp.city_1', 'sp.code_1']);
    expect({
      plain: await usedIndexes(journey, 'places', { kind: 'kiosk', 'sp.city': 'Rome' }),
      unique: await usedIndexes(journey, 'places', { kind: 'kiosk', 'sp.code': 'a' }),
    }).toEqual({ plain: ['sp.city_1'], unique: ['sp.code_1'] });
    await expect(
      places.insertOne({ kind: 'kiosk', sp: { city: 'Oslo', code: 'a' } }),
    ).rejects.toMatchObject({ code: 11000 });
    await expectVerified(journey, 'N7');
  });

  it('N8: creates indexes on paths in a collection with a default collation', async () => {
    const journey = start('nested_indexes_n8');
    await useFixture(journey, 'contract-nested-default-collation.ts', 'N8');
    await apply(journey, 'migration plan', [], 'N8');

    const people = journey.db.collection('people');
    const indexes = await people.listIndexes().toArray();
    expect(
      Object.fromEntries(
        indexes.map(({ name, collation }) => [
          name,
          collation === undefined ? 'simple' : `${collation.locale} ${collation.strength}`,
        ]),
      ),
    ).toEqual({
      _id_: 'en 2',
      'addr.city_1': 'en 2',
      'addr.code_hashed': 'en 2',
      'addr.meta.$**_1': 'en 2',
      'addr.note_text': 'simple',
      'addr.street_-1': 'en 2',
      'addr.zip_1': 'fr 3',
      city_exact: 'simple',
    });
    const person = (city: string) => ({
      _id: new ObjectId(),
      addr: { city, street: 's', zip: 'z', code: 'c', note: 'n', meta: { floor: 2 } },
    });
    await people.insertOne(person('Rome'));
    await expect(people.insertOne(person('ROME'))).rejects.toMatchObject({ code: 11000 });
    await expectVerified(journey, 'N8');
  });

  it('N9: creates a unique index with a filter on a path that may have no value', async () => {
    const journey = start('nested_indexes_n9');
    const address = { address: 'city String\n  street String?' };
    const filter = JSON.stringify(JSON.stringify({ 'addr.street': { $gte: '' } }));
    await begin(journey, 'migration plan', shops('', address), 'N9');
    await insertShops(journey);
    await useSchema(journey, shops(`@@unique([address.street], filter: ${filter})`, address), 'N9');
    await apply(journey, 'migration plan', [], 'N9 index');

    expect(await indexNames(journey)).toEqual(['addr.street_1']);
    const collection = journey.db.collection('shops');
    const withStreet = (name: string, street: string | null) => {
      const { addr, ...rest } = shop(name, 'Rome');
      return { ...rest, addr: { ...addr, street } };
    };
    await collection.insertMany([withStreet('c', null), withStreet('d', null)]);
    await collection.insertOne(withStreet('e', 'Main Street'));
    await expect(collection.insertOne(withStreet('f', 'Main Street'))).rejects.toMatchObject({
      code: 11000,
    });
    expect(await usedIndexes(journey, 'shops', { 'addr.street': 'Main Street' })).toEqual([
      'addr.street_1',
    ]);
    await expectVerified(journey, 'N9');
  });
});

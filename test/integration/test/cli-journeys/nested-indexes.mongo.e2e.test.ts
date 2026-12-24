/**
 * Indexes on fields inside embedded documents, on MongoDB collections that hold documents.
 *
 * N1 applies each form an index can take, and N2 the same on an embedded model from TypeScript: `db verify --strict` finds nothing, a second plan is empty, and a query on the nested field uses the index. N3 renames a nested field and N4 removes one: the plan replaces or drops its index. N5 adopts an index made by hand. N6 adds a required list under a unique index on a field inside it: the plan warns, and does not fill it with one value for every document.
 */

import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { runDbVerify, runMigrationPlan } from '../utils/journey-test-helpers';
import {
  apply,
  begin,
  expectSettled,
  type MongoJourney,
  operationLabels,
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

const ALL_FORMS = `@@index([address.city])
  @@index([sort(address.city, Desc), name])
  @@index([address.geo.lat])
  @@index([address.geo])
  @@index([items.sku])
  @@index([second.city], type: "hashed")
  @@index([wildcard(address.meta)])
  @@unique([address.city, name])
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
    await begin(journey, 'migration plan', shops(''), 'N1');
    await insertShops(journey);
    await useSchema(journey, shops(ALL_FORMS), 'N1');
    await apply(journey, 'migration plan', [], 'N1 indexes');

    expect(await indexNames(journey)).toEqual([
      '_id_1_name_1',
      'addr.city_-1_name_1',
      'addr.city_1',
      'addr.city_1_name_1',
      'addr.geo.lat_1',
      'addr.geo_1',
      'addr.meta.$**_1',
      'items.sku_1',
      'name_text_addr.city_text',
      'second.city_1',
      'second.city_hashed',
    ]);
    expect({
      nested: await usedIndexes(journey, 'shops', { 'addr.geo.lat': 1.5 }),
      list: await usedIndexes(journey, 'shops', { 'items.sku': 'a-1' }),
      wildcard: await usedIndexes(journey, 'shops', { 'addr.meta.floor': 2 }),
    }).toEqual({
      nested: ['addr.geo.lat_1'],
      list: ['items.sku_1'],
      wildcard: ['addr.meta.$**_1'],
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

  it('N6: warns about a new required list under a unique index on a field inside it, and does not fill it', async () => {
    const journey = start('nested_indexes_n6');
    await begin(journey, 'migration plan', shops('', { items: '' }), 'N6');
    const { items: _, ...withoutItems } = shop('a', 'Rome');
    await journey.db.collection('shops').insertOne(withoutItems);
    await useSchema(journey, shops('@@unique([items.sku], sparse: true)'), 'N6');
    const planned = await runMigrationPlan(journey.ctx, [
      ...(journey.origin === undefined ? [] : ['--from', journey.origin]),
      '--json',
    ]);

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(operationLabels(planned).filter((label) => /fill/i.test(label))).toEqual([]);
    expect(planned.stdout).toContain('MIGRATION.REQUIRED_FIELD_NOT_FILLED');
    expect(planned.stdout).toContain('Shop.items');
  });
});

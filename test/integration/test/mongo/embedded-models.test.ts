/**
 * The validator of a collection whose documents embed models, on a real MongoDB: each may be absent or `null`, except one stored as `_id`, and the client reads what it accepts.
 */

import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { timeouts } from '@repo/test-utils';
import type { Db, Document, ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { withMongod } from './setup';

const text = field.scalar(type.String());
const Order = model('Order', {
  collection: 'orders',
  fields: { _id: field.scalar(type.Int32()), name: text },
  relations: { address: rel.hasOne('Address'), parcels: rel.hasMany('Parcel') },
});
const Parcel = model('Parcel', {
  owner: Order,
  fields: { weight: field.scalar(type.Int32()) },
  relations: { label: rel.hasOne('Label') },
});
const Slot = model('Slot', {
  collection: 'slots',
  fields: { name: text },
  relations: { key: rel.hasOne('Key') },
  storageRelations: { key: { field: '_id' } },
});

const contract = defineContract({
  models: {
    Order,
    Address: model('Address', { owner: Order, fields: { city: text } }),
    Parcel,
    Label: model('Label', { owner: Parcel, fields: { code: text } }),
    Slot,
    Key: model('Key', { owner: Slot, fields: { shelf: text } }),
  },
});

async function createCollections(db: Db): Promise<void> {
  const collections = contract.storage.namespaces['unbound']?.entries.collection ?? {};
  for (const [name, { validator }] of Object.entries(collections)) {
    if (validator === undefined) throw new Error(`${name} has no validator`);
    await db.createCollection(name, { validator: { $jsonSchema: validator.jsonSchema } });
  }
}

const isRefused = (write: Promise<unknown>): Promise<boolean> =>
  write.then(
    () => false,
    (error: { code?: number }) => {
      if (error.code !== 121) throw error;
      return true;
    },
  );

const ACCEPTED: readonly Document[] = [
  {},
  { address: null, parcels: null },
  { address: { city: 'Prague' }, parcels: [] },
  { parcels: [{ weight: 1 }, { weight: 2, label: null }, { weight: 3, label: { code: 'a' } }] },
];

const REFUSED: readonly Document[] = [
  { address: 'Prague' },
  { address: [{ city: 'Prague' }] },
  { address: {} },
  { address: { city: null } },
  { address: { city: 'Prague', zip: '1' } },
  { parcels: { weight: 1 } },
  { parcels: [null] },
  { parcels: [{ weight: 1 }, null] },
  { parcels: [{ weight: 1, size: 2 }] },
  { parcels: [{ weight: 1, label: { code: 'a', size: 2 } }] },
  { parcels: [{ weight: 1, label: [] }] },
];

describe('the validator of an embedded model', () => {
  it(
    'accepts an absent one and null beside the object or list, and the client reads each as it is stored',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const orders = db.collection<Document & { _id: number }>('orders');
        const rows = ACCEPTED.map((document, _id) => ({ _id, name: 'a', ...document }));
        await orders.insertMany(rows);

        const taken: Document[] = [];
        for (const document of REFUSED) {
          if (!(await isRefused(orders.insertOne({ _id: 100, name: 'a', ...document })))) {
            taken.push(document);
          }
        }
        expect(taken).toEqual([]);

        const { orm } = mongo({ contract, mongoClient: client, dbName });
        expect(await orm.orders.orderBy({ _id: 1 }).all()).toEqual(rows);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses null for one that is stored as _id',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const insert = (_id: unknown) =>
          db.collection('slots').insertOne({ _id: _id as ObjectId, name: 'a' });
        await insert({ shelf: 'a' });
        expect(await isRefused(insert(null))).toBe(true);

        const { orm } = mongo({ contract, mongoClient: client, dbName });
        expect(await orm.slots.all()).toEqual([{ key: { shelf: 'a' }, name: 'a' }]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'keeps a stored null from losing a write: each update operator of the client fails, and a set replaces it',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db);
        const orders = db.collection<Document & { _id: number }>('orders');
        const stored = { _id: 1, name: 'a', address: null, parcels: null };
        await orders.insertOne({ ...stored });
        const { orm } = mongo({ contract, mongoClient: client, dbName });
        const order = orm.orders.where({ _id: 1 });

        type Fields = Parameters<Extract<Parameters<typeof order.updateFirst>[0], Function>>[0];
        type Operations = Record<
          'push' | 'addToSet' | 'pull' | 'pop' | 'set',
          (value: unknown) => ReturnType<Fields['name']['set']>
        >;
        /** The types of the callback leave embedded models out, but at run time it takes their names. */
        const named = (fields: Fields, name: string) =>
          (fields as unknown as Record<string, Operations>)[name]!;
        const parcel = { weight: 1 };
        const operators = [
          ['push', parcel],
          ['addToSet', parcel],
          ['pull', parcel],
          ['pop', 1],
        ] as const;
        for (const [operator, value] of operators) {
          await expect(
            order.updateFirst((fields) => [named(fields, 'parcels')[operator](value)]),
            operator,
          ).rejects.toThrow();
          await expect(
            order.upsert({
              create: { _id: 1, name: 'b' },
              update: (fields) => [named(fields, 'parcels')[operator](value)],
            }),
            `upsert, ${operator}`,
          ).rejects.toThrow();
        }
        await expect(
          order.updateFirst((fields) => [named(fields, 'address.city').set('Prague')]),
        ).rejects.toThrow();
        expect(await orders.find().toArray()).toEqual([stored]);

        await order.updateFirst((fields) => [
          named(fields, 'parcels').set([parcel]),
          named(fields, 'address').set({ city: 'Prague' }),
        ]);
        expect(await orders.find().toArray()).toEqual([
          { ...stored, address: { city: 'Prague' }, parcels: [parcel] },
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

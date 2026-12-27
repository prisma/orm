import { expectTypeOf, test } from 'vitest';
import type { buildMongoStorage } from '../src/build-mongo-storage';
import type { MongoCollection, MongoCollectionInput } from '../src/ir/mongo-collection';

type Collection = Parameters<typeof buildMongoStorage>[0]['collections'][string];

test('buildMongoStorage takes a collection with its documentShapes', () => {
  expectTypeOf<{ documentShapes: []; indexes: [] }>().toExtend<Collection>();
});

test('buildMongoStorage refuses a collection without documentShapes', () => {
  expectTypeOf<Record<never, never>>().not.toExtend<Collection>();
  expectTypeOf<{ indexes: [] }>().not.toExtend<Collection>();
  expectTypeOf<{ documentShapes: undefined }>().not.toExtend<Collection>();
  expectTypeOf<MongoCollection>().not.toExtend<Collection>();
});

test('a collection that is read may still have none', () => {
  expectTypeOf<Record<never, never>>().toExtend<MongoCollectionInput>();
});

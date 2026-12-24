import type { MongoIndexOptionKey } from '@internal/mongo-contract';
import { describe, expectTypeOf, test } from 'vitest';
import type { MongoSchemaIndexOptions } from '../src/schema-index';

describe('MongoSchemaIndexOptions', () => {
  test('has every index option the contract identifies an index by, beside its name, its keys and what a database says about it', () => {
    expectTypeOf<
      Exclude<keyof MongoSchemaIndexOptions, 'keys' | 'name' | 'building' | 'missingOnShards'>
    >().toEqualTypeOf<MongoIndexOptionKey>();
  });
});

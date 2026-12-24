import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { MongoCollection, type MongoContract, MongoIndex } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { verifyMongoSchema } from '../src/core/schema-verify/verify-mongo-schema';

function contractWith(
  options: Record<string, unknown>,
  indexes: readonly MongoIndex[] = [],
): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    roots: {},
    models: {},
    storage: {
      storageHash: 'test',
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          entries: { collection: { posts: new MongoCollection({ indexes, options }) } },
        },
      },
    },
    requiredCapabilities: [],
    extensions: {},
    profileHash: 'profile',
    meta: {},
  } as unknown as MongoContract;
}

function verifies(options: Record<string, unknown>, live?: MongoSchemaCollectionOptions) {
  const schema = new MongoSchemaIR(
    [new MongoSchemaCollection({ name: 'posts', indexes: [], ...(live ? { options: live } : {}) })],
    { fromDatabase: true },
  );
  return verifyMongoSchema({
    contract: contractWith(options),
    schema,
    strict: true,
    frameworkComponents: [],
  }).ok;
}

describe('verifyMongoSchema, options MongoDB reports otherwise than given', () => {
  it('takes the simple collation, which MongoDB does not report, as no collation', () => {
    expect(verifies({ collation: { locale: 'simple' } })).toBe(true);
  });

  it('takes a cap with no limit on the number of documents as the limit MongoDB reports', () => {
    expect(
      verifies(
        { capped: { size: 4096, max: 0 } },
        new MongoSchemaCollectionOptions({ capped: { size: 4096, max: 2147483647 } }),
      ),
    ).toBe(true);
  });

  it('takes a fractional cap size as the whole size MongoDB reports', () => {
    expect(
      verifies(
        { capped: { size: 4096.5 } },
        new MongoSchemaCollectionOptions({ capped: { size: 4096 } }),
      ),
    ).toBe(true);
  });

  it('still reports a collation MongoDB does report', () => {
    expect(verifies({ collation: { locale: 'fr' } })).toBe(false);
  });

  it('takes an index with the simple collation, which MongoDB does not report, as one without', () => {
    const keys = [{ field: 'title', direction: 'text' as const }];
    const index = new MongoIndex({ name: 'title_text', keys, collation: { locale: 'simple' } });
    const live = new MongoSchemaIndex({ name: 'title_text', keys, unique: false });
    const schema = new MongoSchemaIR(
      [new MongoSchemaCollection({ name: 'posts', indexes: [live] })],
      { fromDatabase: true },
    );
    expect(
      verifyMongoSchema({
        contract: contractWith({}, [index]),
        schema,
        strict: true,
        frameworkComponents: [],
      }).ok,
    ).toBe(true);
  });
});

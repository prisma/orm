import { computeStorageHash } from '@internal/contract/hashing';
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { buildMongoStorage } from '../src/build-mongo-storage';
import { MongoIndex } from '../src/ir/mongo-index';
import { MongoStorage } from '../src/ir/mongo-storage';
import { normalizeMongoStorage } from '../src/normal-form';

const userIndex = new MongoIndex({
  name: 'email_1',
  keys: [{ field: 'email', direction: 1 }],
  unique: true,
});

describe('buildMongoStorage', () => {
  it('builds the unbound namespace from collections and value sets', () => {
    const storage = buildMongoStorage({
      namespaceId: UNBOUND_NAMESPACE_ID,
      collections: {
        users: { documentShapes: [], indexes: [userIndex] },
        posts: { documentShapes: [] },
      },
      valueSets: { Role: { kind: 'valueSet', values: ['admin'] } },
    });
    expect(storage).toBeInstanceOf(MongoStorage);
    const entries = storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries;
    expect(Object.keys(entries?.['collection'] ?? {})).toEqual(['users', 'posts']);
    expect(Object.keys(entries?.['valueSet'] ?? {})).toEqual(['Role']);
  });

  it('leaves out the value set entry when there are no value sets', () => {
    const storage = buildMongoStorage({
      namespaceId: UNBOUND_NAMESPACE_ID,
      collections: { posts: { documentShapes: [] } },
      valueSets: {},
    });
    expect(storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries).not.toHaveProperty('valueSet');
  });

  it('hashes the constructed entries with the MongoDB normal form of storage', () => {
    const storage = buildMongoStorage({
      namespaceId: UNBOUND_NAMESPACE_ID,
      collections: { users: { documentShapes: [], indexes: [userIndex] } },
      valueSets: { Role: { kind: 'valueSet', values: ['admin'] } },
    });
    const entries = storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries;
    expect(storage.storageHash).toBe(
      computeStorageHash({
        storage: {
          namespaces: {
            [UNBOUND_NAMESPACE_ID]: {
              id: UNBOUND_NAMESPACE_ID,
              entries: { collection: entries?.['collection'], valueSet: entries?.['valueSet'] },
            },
          },
        },
        normalizeStorage: normalizeMongoStorage,
      }),
    );
  });

  it('gives a different hash when an index changes', () => {
    const withIndex = buildMongoStorage({
      namespaceId: UNBOUND_NAMESPACE_ID,
      collections: { users: { documentShapes: [], indexes: [userIndex] } },
      valueSets: {},
    });
    const withoutIndex = buildMongoStorage({
      namespaceId: UNBOUND_NAMESPACE_ID,
      collections: { users: { documentShapes: [] } },
      valueSets: {},
    });
    expect(withIndex.storageHash).not.toBe(withoutIndex.storageHash);
  });
});

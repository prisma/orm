import { readFileSync } from 'node:fs';
import { assertContractHashes } from '@internal/contract/hashing';
import { describe, expect, it } from 'vitest';
import { normalizeMongoStorage } from '../src/normal-form';

const savedContract = (name: string) =>
  JSON.parse(readFileSync(new URL(`fixtures/hash-rules/${name}.json`, import.meta.url), 'utf8'));

describe('Mongo contract hashes', () => {
  it('do not change within a major', () => {
    expect(() =>
      assertContractHashes({
        contracts: [
          {
            name: 'mongo, with an execution section and namespace kinds',
            contract: savedContract('mongo'),
            storageHash: '9d655b9d13f0551cd12146a1feab61907efa3409e498a12b26b0f6bbfe8998d9',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
            executionHash: '5dd82f0107c344b86224c31b956cbde19316cc6e05be41d81031568dd672952b',
          },
          {
            name: 'mongo, with indexes, validators, collection options, embedded documents and polymorphic models',
            contract: savedContract('mongo-many-constructs'),
            storageHash: 'a08cf57850bbd82926d87bce136f4f842fe479ff5f19945d704d501056f9f966',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'mongo, with every default the family leaves out written out and its ordered lists out of order',
            contract: savedContract('mongo-every-default-written'),
            storageHash: 'ce07c935c73b193ab11760a001e27b135d527d0b8f27b040d1a68205d3a12964',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'mongo, with every default the family leaves out absent and its ordered lists in order',
            contract: savedContract('mongo-every-default-absent'),
            storageHash: 'ce07c935c73b193ab11760a001e27b135d527d0b8f27b040d1a68205d3a12964',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'mongo, as emitted since collections list their documents',
            contract: savedContract('mongo-every-collection-listed'),
            storageHash: 'cd6ebb525e14f31bae2273d88fd279ae244eed5d9841dda37016a45c3a9d585f',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'mongo, read from a Prisma 6 schema with a field no model maps',
            contract: savedContract('mongo-ignored-field'),
            storageHash: 'e1e882c6cfd20745014c15f4a5a496883c6b8121a910555a9c0374b012731a5f',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          ...['mongo-document-shapes-written', 'mongo-document-shapes-absent'].map((name) => ({
            name,
            contract: savedContract(name),
            storageHash: 'b581c300723d8e1eb0770cdb493d4867232687600de1e27924b9b5c5be4b5871',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          })),
        ],
        normalizeStorage: normalizeMongoStorage,
      }),
    ).not.toThrow();
  });

  it('give the same storage one storage hash under another target', () => {
    expect(() =>
      assertContractHashes({
        contracts: [
          {
            name: 'mongo, loaded as another target',
            contract: { ...savedContract('mongo-every-default-absent'), target: 'mongo-other' },
            storageHash: 'ce07c935c73b193ab11760a001e27b135d527d0b8f27b040d1a68205d3a12964',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
        ],
        normalizeStorage: normalizeMongoStorage,
      }),
    ).not.toThrow();
  });

  it('write a contract with every default written out as the contract with them absent', () => {
    expect(normalizeMongoStorage(savedContract('mongo-every-default-written').storage)).toEqual(
      savedContract('mongo-every-default-absent').storage,
    );
  });

  it('write documentShapes out of order, repeated and with every default written out as one ordered list without them', () => {
    expect(normalizeMongoStorage(savedContract('mongo-document-shapes-written').storage)).toEqual(
      savedContract('mongo-document-shapes-absent').storage,
    );
  });
});

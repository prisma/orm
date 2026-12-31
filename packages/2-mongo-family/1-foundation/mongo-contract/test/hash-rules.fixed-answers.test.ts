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
            storageHash: 'c18ac65e115eb9f6965504b54b571aae92b371c0d1959e1a716459756943b685',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          ...['mongo-document-shapes-written', 'mongo-document-shapes-absent'].map((name) => ({
            name: `${name}, with a value object and names that are numbers`,
            contract: savedContract(name),
            storageHash: '5434419a55d8cce4fef68e540f46567a395f5764a61f0269d6fc897f07728511',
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

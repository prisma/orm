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
            storageHash: 'c103378fa91af273b72cd52827a1090d8bda1b9a5786bf590b8d80392fec872a',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
            executionHash: '6fc07402d36e91e7299f2ea7bcd0e111fc8e892f9f57df44db01dced7db4acf9',
          },
          {
            name: 'mongo, with indexes, validators, collection options, embedded documents and polymorphic models',
            contract: savedContract('mongo-many-constructs'),
            storageHash: 'c3396245c81f314814af8b0ec0657a1ccc5719685ac154b4cecb5e59aa81b424',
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
});

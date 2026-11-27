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
            storageHash: '7fac2a713339efe2193dd603dfe74dd065ad95ef487e35312267118e7e356bad',
            profileHash: 'b0f7f586b9805016f9e9be2a4815a7ce4ecb7673f7ac25a8060770d04ea29b67',
            executionHash: 'a47600af698523af2871083263fccc3d428dd16b41bac0b431619ba9ad8887b7',
          },
          {
            name: 'mongo, with every default the family leaves out written out and its ordered lists out of order',
            contract: savedContract('mongo-every-default-written'),
            storageHash: '5a00b01ab9c54acd0ee8dfa14dcaee9ef6e410cd199ae6ae6aecaab98c9c987c',
            profileHash: 'b0f7f586b9805016f9e9be2a4815a7ce4ecb7673f7ac25a8060770d04ea29b67',
          },
          {
            name: 'mongo, with every default the family leaves out absent and its ordered lists in order',
            contract: savedContract('mongo-every-default-absent'),
            storageHash: '5a00b01ab9c54acd0ee8dfa14dcaee9ef6e410cd199ae6ae6aecaab98c9c987c',
            profileHash: 'b0f7f586b9805016f9e9be2a4815a7ce4ecb7673f7ac25a8060770d04ea29b67',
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

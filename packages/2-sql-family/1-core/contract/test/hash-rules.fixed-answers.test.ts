import { readFileSync } from 'node:fs';
import { assertContractHashes } from '@internal/contract/hashing';
import { describe, expect, it } from 'vitest';
import { normalizeSqlStorage } from '../src/normal-form';

const savedContract = (name: string) =>
  JSON.parse(readFileSync(new URL(`fixtures/hash-rules/${name}.json`, import.meta.url), 'utf8'));

describe('SQL contract hashes', () => {
  it('do not change within a major', () => {
    expect(() =>
      assertContractHashes({
        contracts: [
          {
            name: 'postgres, with an execution section, namespace kinds and two capability namespaces',
            contract: savedContract('postgres'),
            storageHash: '1f5b83bcf759a1e0003e1cd14de38894091856b7750960aeb97a3dace0c0c563',
            profileHash: 'f4faf93e1cddab09bdeafc949a76b457e79e08c78c276f7a8a57a5997d19b622',
            executionHash: '5fef4d209ecf689f61efcbb145d08eb7cfaa7ecd798f00b05535f139863b6a7e',
          },
          {
            name: 'postgres, with value objects, value sets, checks, index options, polymorphic models and extension packs',
            contract: savedContract('postgres-many-constructs'),
            storageHash: 'e774846c4aacfff32e488a4955be1df8e6573dc91dcba6f5fda7483f53357f05',
            profileHash: 'f4faf93e1cddab09bdeafc949a76b457e79e08c78c276f7a8a57a5997d19b622',
            executionHash: 'df20266dec0224257db2aeffd21920d2d64611f95004001eb0c1b0224eaaf885',
          },
          {
            name: 'mysql',
            contract: savedContract('mysql'),
            storageHash: 'ea6044a890bc269bc48128d193095a1e52303c067584cf75752c12aeacf07415',
            profileHash: 'ac878e7102bc582331223f66ff3bee03656c0df5bcc413513682b60aa6121d04',
          },
          {
            name: 'sqlite',
            contract: savedContract('sqlite'),
            storageHash: 'b5c947ff219d931f9e91bbbfd44041504a45599f730f7038d14767273d06ff39',
            profileHash: '06db4b2b131f47bd4457381c96495c1a09d5a037d248852f31e698d452c8c853',
          },
          {
            name: 'postgres, with every default the family leaves out written out and its ordered lists out of order',
            contract: savedContract('postgres-every-default-written'),
            storageHash: '9d7dd0bb3294a7273ba8d6aa0efd94bc884d45b2e978438c6d2ac124adf5505b',
            profileHash: 'e9f7d6f93fc72335323ff9f24f34aa6f21aabcc3ceec6ac4848a3a5e8322b3d5',
          },
          {
            name: 'postgres, with every default the family leaves out absent and its ordered lists in order',
            contract: savedContract('postgres-every-default-absent'),
            storageHash: '9d7dd0bb3294a7273ba8d6aa0efd94bc884d45b2e978438c6d2ac124adf5505b',
            profileHash: 'e9f7d6f93fc72335323ff9f24f34aa6f21aabcc3ceec6ac4848a3a5e8322b3d5',
          },
        ],
        normalizeStorage: normalizeSqlStorage,
      }),
    ).not.toThrow();
  });

  it('give the same storage one storage hash under another target', () => {
    expect(() =>
      assertContractHashes({
        contracts: [
          {
            name: 'mysql, loaded as mariadb',
            contract: { ...savedContract('mysql'), target: 'mariadb' },
            storageHash: 'ea6044a890bc269bc48128d193095a1e52303c067584cf75752c12aeacf07415',
            profileHash: 'ac878e7102bc582331223f66ff3bee03656c0df5bcc413513682b60aa6121d04',
          },
        ],
        normalizeStorage: normalizeSqlStorage,
      }),
    ).not.toThrow();
  });

  it('write a contract with every default written out as the contract with them absent', () => {
    expect(normalizeSqlStorage(savedContract('postgres-every-default-written').storage)).toEqual(
      savedContract('postgres-every-default-absent').storage,
    );
  });
});

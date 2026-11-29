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
            profileHash: '40bfa4c847b75a8ad0b17148c1b54cec831cd110f3429ff5c10064db0d5bbc65',
            executionHash: '5fef4d209ecf689f61efcbb145d08eb7cfaa7ecd798f00b05535f139863b6a7e',
          },
          {
            name: 'mysql',
            contract: savedContract('mysql'),
            storageHash: 'ea6044a890bc269bc48128d193095a1e52303c067584cf75752c12aeacf07415',
            profileHash: 'fd54fa57a0b14408a15b6e59a6c645038433035cb26cf7a7b2ae967d9fb4d0fd',
          },
          {
            name: 'sqlite',
            contract: savedContract('sqlite'),
            storageHash: 'b5c947ff219d931f9e91bbbfd44041504a45599f730f7038d14767273d06ff39',
            profileHash: '68e4d215b9d65e3dfdbc42e0cc77fc572a3c4814920c1cc7c4412db2e11dfd6c',
          },
          {
            name: 'postgres, with every default the family leaves out written out and its ordered lists out of order',
            contract: savedContract('postgres-every-default-written'),
            storageHash: '9d7dd0bb3294a7273ba8d6aa0efd94bc884d45b2e978438c6d2ac124adf5505b',
            profileHash: 'be1da7152135ca4cbcc69f76a71813fab4e880555dd85a0c63abf2f74875ebef',
          },
          {
            name: 'postgres, with every default the family leaves out absent and its ordered lists in order',
            contract: savedContract('postgres-every-default-absent'),
            storageHash: '9d7dd0bb3294a7273ba8d6aa0efd94bc884d45b2e978438c6d2ac124adf5505b',
            profileHash: 'be1da7152135ca4cbcc69f76a71813fab4e880555dd85a0c63abf2f74875ebef',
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
            profileHash: 'fd54fa57a0b14408a15b6e59a6c645038433035cb26cf7a7b2ae967d9fb4d0fd',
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

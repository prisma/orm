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
            profileHash: 'acce1918cc027c4643d54a338c3244818bcb05a68c5bf3bee655dc1ed12e8310',
            executionHash: '5fef4d209ecf689f61efcbb145d08eb7cfaa7ecd798f00b05535f139863b6a7e',
          },
          {
            name: 'postgres, with value objects, value sets, checks, index options, polymorphic models and extension packs',
            contract: savedContract('postgres-many-constructs'),
            storageHash: 'e774846c4aacfff32e488a4955be1df8e6573dc91dcba6f5fda7483f53357f05',
            profileHash: 'acce1918cc027c4643d54a338c3244818bcb05a68c5bf3bee655dc1ed12e8310',
            executionHash: 'df20266dec0224257db2aeffd21920d2d64611f95004001eb0c1b0224eaaf885',
          },
          {
            name: 'mysql',
            contract: savedContract('mysql'),
            storageHash: 'b934e681037260855f5095254766a06b068b5c5a608d68ba82393e5fc4143e08',
            profileHash: '3a8231013646194c3910ee1157d6e6926718ba174954abea45b57a333c236279',
          },
          {
            name: 'sqlite',
            contract: savedContract('sqlite'),
            storageHash: 'bdfbf47f61d21698783c2c8551e13ca0849e0b5d7706f4c2bb5f8424d4d2c26f',
            profileHash: '8b5fafacb970ddee2dc15db783e417a1db2d6ce48eb5a5de8138cce640879dbe',
          },
          {
            name: 'postgres, with a model read from a view',
            contract: savedContract('postgres-view'),
            storageHash: 'aace8357da1fcb4f9e44d4a4b6e5d3ecf10a85bed4d8b7ea4b6c4462fa843645',
            profileHash: '920532fde7341fbe4f5288c999ab3fa01252b7c83634ff4234ad3e8c751e2cc7',
          },
          {
            name: 'mysql, with a model read from a view',
            contract: savedContract('mysql-view'),
            storageHash: 'c90bcd36e56b10a6a0fb907f9799c3c1c2f54d126756a499cd02b9eb822ee75e',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'sqlite, with a model read from a view',
            contract: savedContract('sqlite-view'),
            storageHash: 'c653e6473ac50438ebeaf4a0b84783faaf7a78d0e4ee91936876a17da265190d',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'postgres, with every default the family leaves out written out and its ordered lists out of order',
            contract: savedContract('postgres-every-default-written'),
            storageHash: '9d7dd0bb3294a7273ba8d6aa0efd94bc884d45b2e978438c6d2ac124adf5505b',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
          },
          {
            name: 'postgres, with every default the family leaves out absent and its ordered lists in order',
            contract: savedContract('postgres-every-default-absent'),
            storageHash: '9d7dd0bb3294a7273ba8d6aa0efd94bc884d45b2e978438c6d2ac124adf5505b',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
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
            storageHash: 'b934e681037260855f5095254766a06b068b5c5a608d68ba82393e5fc4143e08',
            profileHash: '3a8231013646194c3910ee1157d6e6926718ba174954abea45b57a333c236279',
          },
          {
            name: 'mysql with a view, loaded as mariadb',
            contract: { ...savedContract('mysql-view'), target: 'mariadb' },
            storageHash: 'c90bcd36e56b10a6a0fb907f9799c3c1c2f54d126756a499cd02b9eb822ee75e',
            profileHash: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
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

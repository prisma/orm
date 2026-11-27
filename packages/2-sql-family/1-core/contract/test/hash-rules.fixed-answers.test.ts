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
            storageHash: 'b04c6ddd6cd4e9fa7c5c263e514b75b0cdea82923b4c9ae5a3e2765af6155dce',
            profileHash: '33f2ca043d1cb90fc7b22448bc0db1ec781b436d82e5a692ee090d9b8ecb97b7',
            executionHash: 'b0582e3d20e49c8f911cbc589a31579d66ced2b8afc9353b6f3b199c0a5a2a35',
          },
          {
            name: 'mysql',
            contract: savedContract('mysql'),
            storageHash: '73a74ebec7b2307f44dddf78f7d8932c27656351f9769f15254ecbfd91112607',
            profileHash: 'eee0faf0d7b64daa7dc17d035cb643e9156d03ad76bd91edf13d620b48d8c866',
          },
          {
            name: 'sqlite',
            contract: savedContract('sqlite'),
            storageHash: 'ef001a917572669b81f16c13aac6f54c3c173afc38511f1fb9a57315c5ee075e',
            profileHash: '62691cc5a0660192c2a18e0b1beaa468c63f6628eb53a4534fa88254687dcaaf',
          },
          {
            name: 'postgres, with every default the family leaves out written out and its ordered lists out of order',
            contract: savedContract('postgres-every-default-written'),
            storageHash: '103bfcd5ba155e67f0ddeda73386902ed2d02739e50a86f46ce85f94ebafbb7b',
            profileHash: 'cc89e0dd937941081070a874f13302df24d25676095cd7fc067769de61cccb48',
          },
          {
            name: 'postgres, with every default the family leaves out absent and its ordered lists in order',
            contract: savedContract('postgres-every-default-absent'),
            storageHash: '103bfcd5ba155e67f0ddeda73386902ed2d02739e50a86f46ce85f94ebafbb7b',
            profileHash: 'cc89e0dd937941081070a874f13302df24d25676095cd7fc067769de61cccb48',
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

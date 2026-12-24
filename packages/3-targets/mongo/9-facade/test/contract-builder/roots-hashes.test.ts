import { describe, expect, it } from 'vitest';
import { defineContract, field, model, type } from '../../src/exports/contract-builder';

const models = {
  Owner: model('Owner', {
    collection: 'owners',
    fields: {
      _id: field.scalar(type.ObjectId()),
      createdAt: field.scalar(type.temporal.CreatedAt()),
    },
  }),
};

function hashesOf(contract: {
  readonly storage: { readonly storageHash: string };
  readonly profileHash: string;
  readonly execution?: { readonly executionHash: string };
}) {
  return {
    storage: contract.storage.storageHash,
    profile: contract.profileHash,
    execution: contract.execution?.executionHash,
  };
}

describe('the hashes of a contract', () => {
  it('are the same whether its roots have model names or the collection names of earlier releases', () => {
    const byModel = defineContract({ models });
    const byCollection = defineContract({}, () => ({ models, roots: { owners: 'Owner' } }));

    expect([Object.keys(byModel.roots), Object.keys(byCollection.roots)]).toEqual([
      ['Owner'],
      ['owners'],
    ]);
    expect(hashesOf(byModel)).toEqual({
      storage: expect.any(String),
      profile: expect.any(String),
      execution: expect.any(String),
    });
    expect(hashesOf(byCollection)).toEqual(hashesOf(byModel));
  });
});

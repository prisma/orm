import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

type Indexes = NonNullable<Parameters<typeof model>[1]['indexes']>;

function define(collection: string, indexes: Indexes, collectionOptions = {}) {
  return defineContract({
    family: mongoFamilyPack,
    target: mongoTargetPack,
    models: {
      Reading: model('Reading', {
        collection,
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          name: field.scalar(type.String()),
          at: field.scalar(type.DateTime()),
        },
        collectionOptions,
        indexes,
      }),
    },
  });
}

function storedIndexes(contract: ReturnType<typeof define>) {
  return JSON.parse(JSON.stringify(contract.storage)).namespaces.unbound.entries.collection.readings
    .indexes;
}

describe('an index on the id alone', () => {
  it.each([
    [index({ id: 1 })],
    [index({ id: -1 })],
    [index({ id: 1 }, { unique: true })],
    [index({ id: 1 }, { name: 'by_id', partialFilterExpression: { name: 'a' } })],
  ])('refuses %j', (refused) => {
    expect(() => define('readings', [refused])).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message: expect.stringContaining('MongoDB has its own index on _id and creates no other'),
        meta: expect.objectContaining({ reason: 'document-id' }),
        nextActions: [{ kind: 'edit-file', label: 'Remove the index on the id' }],
      }),
    );
  });

  it('accepts a hashed one, and one with more fields', () => {
    const contract = define('readings', [index({ id: 'hashed' }), index({ id: 1, name: 1 })]);
    expect(storedIndexes(contract)).toMatchObject([
      { name: '_id_hashed' },
      { name: '_id_1_name_1' },
    ]);
  });

  it('accepts a descending one in a time-series collection, and refuses an ascending one', () => {
    const timeseries = { timeseries: { timeField: 'at' } };
    const descending = define('readings', [index({ id: -1 })], timeseries);
    expect(storedIndexes(descending)).toMatchObject([{ name: '_id_-1' }]);
    expect(() => define('readings', [index({ id: 1 })], timeseries)).toThrow(
      'there a descending index is supported',
    );
  });
});

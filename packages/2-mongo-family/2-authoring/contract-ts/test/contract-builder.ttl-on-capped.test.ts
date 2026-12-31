import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const capped = { capped: true, size: 4096 };

function events(options: {
  readonly collectionOptions?: typeof capped;
  readonly expireAfterSeconds?: number;
}) {
  const { collectionOptions, expireAfterSeconds } = options;
  return defineContract({
    family: mongoFamilyPack,
    target: mongoTargetPack,
    models: {
      Event: model('Event', {
        collection: 'events',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          at: field.scalar(type.DateTime()),
        },
        ...(collectionOptions === undefined ? {} : { collectionOptions }),
        indexes: [index({ at: 1 }, expireAfterSeconds === undefined ? {} : { expireAfterSeconds })],
      }),
    },
  });
}

describe('an index with expireAfterSeconds and a capped collection', () => {
  it.each([60, 0])('refuses the index with %i seconds on the capped collection', (seconds) => {
    expect(() => events({ collectionOptions: capped, expireAfterSeconds: seconds })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message: `Model "Event" index {"fields":{"at":1},"options":{"expireAfterSeconds":${seconds}}} sets expireAfterSeconds on a capped collection, which some MongoDB versions that Prisma supports do not allow. Remove expireAfterSeconds, or use a collection that is not capped.`,
        meta: expect.objectContaining({ reason: 'ttl-on-capped-collection' }),
      }),
    );
  });

  it('accepts each without the other', () => {
    expect(() => events({ expireAfterSeconds: 60 })).not.toThrow();
    expect(() => events({ collectionOptions: capped })).not.toThrow();
  });
});

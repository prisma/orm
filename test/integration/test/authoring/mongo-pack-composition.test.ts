import { defineContract, field, model, type } from '@internal/mongo/contract-builder';
import { describe, expect, it } from 'vitest';

describe('Mongo pack composition', () => {
  it('composes the official Mongo family and target packs with TS authoring', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        email: field.scalar(type.String()),
      },
    });

    const contract = defineContract({
      models: { User },
    });

    expect(contract).toMatchObject({
      targetFamily: 'mongo',
      target: 'mongo',
      roots: {
        users: { namespace: 'unbound', model: 'User' },
      },
      storage: {
        namespaces: {
          unbound: {
            id: 'unbound',
            entries: {
              collection: {
                users: {},
              },
            },
          },
        },
      },
    });
  });
});

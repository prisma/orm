import { domainModelsAtDefaultNamespace } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, gen, model, type } from '../../src/exports/contract-builder';

describe('mongo defineContract wrap', () => {
  it('pre-binds family and target (definition form, no models)', () => {
    const result = defineContract({});
    expect(result.target).toBe('mongo');
    expect(result.targetFamily).toBe('mongo');
  });

  it('pre-binds family and target (factory form)', () => {
    const result = defineContract({}, ({ model: m, field: f, type: t }) => ({
      models: {
        Foo: m('Foo', { fields: { id: f.scalar(t.ObjectId()) } }),
      },
    }));
    expect(result.target).toBe('mongo');
    expect(result.targetFamily).toBe('mongo');
    expect(domainModelsAtDefaultNamespace(result.domain)['Foo']).toBeDefined();
  });

  it('accepts extensions: undefined', () => {
    const result = defineContract({ extensions: undefined });
    expect(result.target).toBe('mongo');
  });

  it('produces a model when defined inline', () => {
    const result = defineContract({
      models: {
        Bar: model('Bar', { fields: { id: field.scalar(type.ObjectId()) } }),
      },
    });
    expect(domainModelsAtDefaultNamespace(result.domain)['Bar']).toBeDefined();
  });

  it('gives the same hashes whether or not the contract sets roots', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        createdAt: field.scalar(type.DateTime()).onCreate(gen.now()),
      },
    });
    const byModelName = defineContract({ models: { User } });
    const byCollection = defineContract({}, () => ({ models: { User }, roots: { users: 'User' } }));
    const hashes = {
      storage: byModelName.storage.storageHash,
      profile: byModelName.profileHash,
      execution: byModelName.execution?.executionHash,
    };

    expect([Object.keys(byModelName.roots), Object.keys(byCollection.roots)]).toEqual([
      ['User'],
      ['users'],
    ]);
    expect(hashes.execution).toMatch(/^[0-9a-f]{64}$/);
    expect({
      storage: byCollection.storage.storageHash,
      profile: byCollection.profileHash,
      execution: byCollection.execution?.executionHash,
    }).toEqual(hashes);
  });
});

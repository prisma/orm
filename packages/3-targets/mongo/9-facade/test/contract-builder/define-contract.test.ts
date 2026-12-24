import { domainModelsAtDefaultNamespace } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model, type } from '../../src/exports/contract-builder';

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

  it('refuses roots in both forms, naming what db.orm has instead', () => {
    const models = {
      Cat: model('Cat', { collection: 'cats', fields: { _id: field.scalar(type.ObjectId()) } }),
    };
    const input = { models, roots: { pets: 'Cat' } };
    expect(() => defineContract(input as never)).toThrow('- db.orm.pets: db.orm.Cat');
    expect(() => defineContract({}, (() => input) as never)).toThrow('- db.orm.pets: db.orm.Cat');
  });
});

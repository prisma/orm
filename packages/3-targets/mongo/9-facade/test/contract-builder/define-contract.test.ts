import { crossRef, domainModelsAtDefaultNamespace } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model, type } from '../../src/exports/contract-builder';
import mongoStatic from '../../src/exports/static';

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

  const models = {
    Cat: model('Cat', { collection: 'cats', fields: { _id: field.scalar(type.ObjectId()) } }),
  };

  it.each([
    ['definition form, a name', () => defineContract({ models, roots: { pets: 'Cat' } })],
    ['definition form, a model', () => defineContract({ models, roots: { pets: models.Cat } })],
    ['factory form, a name', () => defineContract({}, () => ({ models, roots: { pets: 'Cat' } }))],
    [
      'factory form, a model',
      () => defineContract({}, () => ({ models, roots: { pets: models.Cat } })),
    ],
  ])('takes roots (%s)', (_, build) => {
    expect(build().roots).toEqual({ pets: crossRef('Cat') });
  });

  it.each([
    ['definition form', () => defineContract({ models, roots: { pets: 'Dog' } })],
    ['factory form', () => defineContract({}, () => ({ models, roots: { pets: 'Dog' } }))],
  ])('a client refuses a root that names no model of the contract (%s)', (_, build) => {
    const contract = build();
    expect(() => mongoStatic({ contract })).toThrow(
      'Root "pets" references model "unbound:Dog" which does not exist',
    );
  });
});

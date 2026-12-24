import type { ControlPolicy } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { missingListMeansEmpty } from '../src/missing-list-means-empty';

const validator = { jsonSchema: {}, validationLevel: 'strict', validationAction: 'error' };
const timeseries = { timeField: 'at' };

function contractWith(
  collection: {
    readonly validator?: unknown;
    readonly options?: { readonly timeseries?: unknown };
    readonly control?: ControlPolicy;
  },
  defaultControlPolicy?: ControlPolicy,
) {
  return {
    storage: { namespaces: { unbound: { entries: { collection: { posts: collection } } } } },
    defaultControlPolicy,
  };
}

describe('missingListMeansEmpty', () => {
  it('holds for a managed collection with no validator that is not a time series', () => {
    expect({
      byDefault: missingListMeansEmpty(contractWith({}), 'posts'),
      declared: missingListMeansEmpty(contractWith({ control: 'managed' }, 'tolerated'), 'posts'),
      capped: missingListMeansEmpty(contractWith({ options: {} }), 'posts'),
    }).toEqual({ byDefault: true, declared: true, capped: true });
  });

  it('does not hold for a collection with a validator', () => {
    expect(missingListMeansEmpty(contractWith({ validator }), 'posts')).toBe(false);
  });

  it('does not hold for a time series, with or without a validator', () => {
    expect(missingListMeansEmpty(contractWith({ options: { timeseries } }), 'posts')).toBe(false);
    expect(
      missingListMeansEmpty(contractWith({ validator, options: { timeseries } }), 'posts'),
    ).toBe(false);
  });

  it.each(['tolerated', 'external', 'observed'] as const)(
    'does not hold for a collection that is %s, by its own policy or the default',
    (policy) => {
      expect(missingListMeansEmpty(contractWith({ control: policy }), 'posts')).toBe(false);
      expect(missingListMeansEmpty(contractWith({}, policy), 'posts')).toBe(false);
    },
  );

  it('does not hold when another namespace has a validator for the same collection', () => {
    const { storage } = contractWith({});
    const other = contractWith({ validator }).storage.namespaces.unbound;
    const namespaces = { ...storage.namespaces, other };
    expect(missingListMeansEmpty({ storage: { namespaces } }, 'posts')).toBe(false);
  });

  it('does not hold for a collection the contract does not have', () => {
    expect(missingListMeansEmpty(contractWith({}), 'constructor')).toBe(false);
  });
});

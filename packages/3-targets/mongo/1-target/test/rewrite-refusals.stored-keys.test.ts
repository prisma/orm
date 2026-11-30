import type { ContractWithDomain } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { rewriteRefusals } from '../src/core/migrations/mongo-rewrite-refusals';

const noModels = { domain: { namespaces: {} } } as unknown as ContractWithDomain;

function timeSeriesRefusal(kind: 'renameStoredKey' | 'removeStoredKey' | 'fillStoredKey') {
  return rewriteRefusals(
    {
      kind,
      collection: 'readings',
      field: 'sensor',
      variant: undefined,
      model: undefined,
      storedKey: undefined,
      keepAdvice: undefined,
      renameStatement: undefined,
    },
    noModels,
    { timeSeries: true, validator: undefined },
    undefined,
  );
}

describe('rewrite refusals of keys inside a field', () => {
  it('refuse a key rename a statement asks for in a time-series collection', () => {
    expect(timeSeriesRefusal('renameStoredKey')).toEqual([
      {
        kind: 'unsupportedOperation',
        summary:
          'Cannot rename a key inside field "sensor" in collection "readings": it is a time-series collection',
        why: "MongoDB updates the documents of a time-series collection only through its metaField, so the key cannot be renamed in the documents. Keep the key's name in the contract, then run this command again without this statement.",
      },
    ]);
  });

  it('give no time-series refusal of a key removal, which the planner plans only to fit a validator', () => {
    expect(timeSeriesRefusal('removeStoredKey')).toEqual([]);
  });

  it('refuse a key fill a statement asks for in a time-series collection', () => {
    expect(timeSeriesRefusal('fillStoredKey')).toEqual([
      {
        kind: 'fieldFillRefused',
        summary:
          'Cannot fill a key inside field "sensor" in collection "readings": it is a time-series collection',
        why: 'MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot fill the key. Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and the documents written before stay without the key.',
      },
    ]);
  });
});

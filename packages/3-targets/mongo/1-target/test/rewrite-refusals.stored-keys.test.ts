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
  it('refuse a key rename in a time-series collection', () => {
    expect(timeSeriesRefusal('renameStoredKey')).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot rename a key inside field "sensor" in collection "readings": it is a time-series collection',
        why: "MongoDB updates the documents of a time-series collection only through its metaField, so the key cannot be renamed in the documents. Put back the key's old name in the contract source; then run `prisma contract emit`; then run the command again.",
      },
    ]);
  });

  it('refuse a key removal in a time-series collection', () => {
    expect(timeSeriesRefusal('removeStoredKey')).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot remove a key inside field "sensor" in collection "readings": it is a time-series collection',
        why: 'MongoDB updates the documents of a time-series collection only through its metaField, so the key cannot be removed from the documents that hold it. Put the key back in the contract source, as an optional field if new documents leave it out; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });

  it('refuse a key fill in a time-series collection', () => {
    expect(timeSeriesRefusal('fillStoredKey')).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot fill a key inside field "sensor" in collection "readings": it is a time-series collection',
        why: 'MongoDB updates the documents of a time-series collection only through its metaField, so the key cannot be filled in the documents. Make the key optional in the contract source; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });
});

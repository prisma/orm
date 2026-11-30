import type { AggregateContractSpace } from '@internal/migration-tools/aggregate';
import { describe, expect, it } from 'vitest';
import { spacePathOfRecordedPath } from '../../src/control-api/operations/migrate';

describe('spacePathOfRecordedPath for an outcome a later release adds', () => {
  it('treats an outcome its own release cannot produce as a bug', () => {
    expect(() =>
      spacePathOfRecordedPath(
        { kind: '%future added value' },
        {
          spaceId: 'app',
          isAppSpace: true,
          liveSignature: null,
          targetHash: 'head',
          targetInvariants: [],
          targetSpace: {} as AggregateContractSpace,
          refName: undefined,
        },
      ),
    ).toThrow('Resolving a recorded path gave an outcome of kind "%future added value".');
  });
});

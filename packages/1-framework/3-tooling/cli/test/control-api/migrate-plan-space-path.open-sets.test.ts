import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { spacePathOfRecordedPath } from '../../src/control-api/operations/migrate';

const LATER = 'later' as unknown as FutureCase;

describe('spacePathOfRecordedPath for an outcome a later release adds', () => {
  it('treats an outcome its own release cannot produce as a bug', () => {
    expect(() =>
      spacePathOfRecordedPath(
        { kind: LATER },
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
    ).toThrow('Resolving a recorded path gave an outcome of kind "later".');
  });
});

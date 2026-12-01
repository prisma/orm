import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { planOrigin } from '../../src/control-api/operations/migration-plan';

const LATER = 'later' as unknown as FutureCase;

describe('planOrigin', () => {
  it('starts a greenfield plan from nothing, and says whether the origin was defaulted', () => {
    expect(
      planOrigin({ kind: 'greenfield', fromHash: null, fromContract: null, defaulted: true }),
    ).toEqual({
      fromHash: null,
      fromContract: null,
      fromContractInStore: false,
      isAutoBaseline: false,
      fromDefaulted: true,
      forks: undefined,
    });
  });

  it('treats a resolution its own release cannot produce as a bug', () => {
    expect(() => planOrigin({ kind: LATER, fromHash: null, fromContract: null })).toThrow(
      'The plan\'s origin resolved to a resolution of kind "later".',
    );
  });
});

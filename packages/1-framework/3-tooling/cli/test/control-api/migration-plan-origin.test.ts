import { describe, expect, it } from 'vitest';
import { planOrigin } from '../../src/control-api/operations/migration-plan';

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
    expect(() =>
      planOrigin({ kind: '%future added value', fromHash: null, fromContract: null }),
    ).toThrow('The plan\'s origin resolved to a resolution of kind "%future added value".');
  });
});

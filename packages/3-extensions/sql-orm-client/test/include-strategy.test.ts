import { describe, expect, it } from 'vitest';
import { selectIncludeStrategy } from '../src/include-strategy';
import { getTestContract } from './helpers';

const oneQueryIncludeCapabilities = [
  'db.jsonAgg',
  'db.outerReferencesInDerivedTables',
  'db.jsonAggWithoutTruncation',
] as const;

function contractRequiring(requiredCapabilities: readonly string[]) {
  return { ...getTestContract(), requiredCapabilities };
}

describe('selectIncludeStrategy', () => {
  it("chooses 'join' when the contract requires all three database capabilities", () => {
    expect(selectIncludeStrategy(contractRequiring(oneQueryIncludeCapabilities))).toBe('join');
  });

  it.each(oneQueryIncludeCapabilities)("chooses 'query' when %s is missing", (missing) => {
    const required = oneQueryIncludeCapabilities.filter((key) => key !== missing);
    expect(selectIncludeStrategy(contractRequiring(required))).toBe('query');
  });

  it("chooses 'query' when the keys name another provider", () => {
    const contract = contractRequiring([
      'conn.jsonAgg',
      'conn.outerReferencesInDerivedTables',
      'conn.jsonAggWithoutTruncation',
    ]);
    expect(selectIncludeStrategy(contract)).toBe('query');
  });

  it("chooses 'query' when the contract requires no capabilities", () => {
    expect(selectIncludeStrategy(contractRequiring([]))).toBe('query');
  });
});

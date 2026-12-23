import { describe, expect, it } from 'vitest';
import { contractFromJson } from '../src/static/contract-from-json';
import staleContractJson from './fixtures/emitted-before-capabilities-by-version/contract.json' with {
  type: 'json',
};

describe('a contract emitted by an earlier Prisma version', () => {
  it('is refused for its missing format version, with the advice to follow the upgrade instructions', () => {
    expect(() => contractFromJson(staleContractJson)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.FORMAT_VERSION_MISSING',
        fix: expect.stringMatching(/^A pre-release of Prisma 8 wrote this file\./),
      }),
    );
  });
});

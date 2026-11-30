import { describe, expect, it } from 'vitest';
import { contractFromJson } from '../src/static/contract-from-json';
import staleContractJson from './fixtures/emitted-before-capabilities-by-version/contract.json' with {
  type: 'json',
};

describe('a contract emitted by an earlier Prisma version', () => {
  it('is refused as written by an earlier release, because it stores the capabilities it requires as `capabilities`', () => {
    expect(() => contractFromJson(staleContractJson)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message:
          'This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED',
      }),
    );
  });
});

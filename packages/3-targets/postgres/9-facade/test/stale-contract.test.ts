import { describe, expect, it } from 'vitest';
import { contractFromJson } from '../src/static/contract-from-json';
import staleContractJson from './fixtures/emitted-before-capabilities-by-version/contract.json' with {
  type: 'json',
};

describe('a contract emitted by an earlier Prisma version', () => {
  it('is refused, naming the upgrade script, because it stores the capabilities it requires as `capabilities`', () => {
    expect(() => contractFromJson(staleContractJson)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message:
          'This contract was written by an earlier release of Prisma, whose list of the capabilities a contract requires this release cannot read. This release stores it as `requiredCapabilities`, with each key prefixed by who provides it, `db.` for the database or `conn.` for the connection. Run the `contract-hash-inputs` upgrade script on the project, which rewrites the emitted contract and every migration snapshot, then emit the contract again with `prisma contract emit`.',
      }),
    );
  });
});

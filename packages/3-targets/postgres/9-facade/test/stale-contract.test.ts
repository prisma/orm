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
        why: expect.stringMatching(/ A pre-release of Prisma 8 wrote this file\.$/),
        nextActions: [
          {
            kind: 'open-url',
            label:
              'Follow the upgrade guide of each release since the one that wrote the file; the 8.0.0-rc.25 to 8.0.0-rc.26 guide says what to do before and after its `stored-files-format-version` script, which adds the format version, and its `contract-hash-inputs` script, which is also needed when 8.0.0-rc.25 or an earlier release wrote the contract',
            url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading',
          },
        ],
      }),
    );
  });
});

import { notOk } from '@internal/utils/result';
import { describe, expect, it } from 'vitest';
import { renderSnapshotDeclarations } from '../../src/control-api/operations/snapshot-declarations';

const RECORDED = `a1b2c3d${'0'.repeat(57)}`;
const COMPUTED = 'b'.repeat(64);

describe('renderSnapshotDeclarations for a contract whose storage hash its storage does not give', () => {
  it('names both hashes and how to write the file again', async () => {
    const result = await renderSnapshotDeclarations({
      client: {
        renderContractDts: async () =>
          notOk({
            code: 'CONTRACT_VALIDATION_FAILED',
            summary: 'Contract validation failed',
            why: 'not shown',
            storageHashMismatch: { recorded: RECORDED, computed: COMPUTED },
          }),
      },
      contractJson: {},
      contractJsonPath: 'output/contract.json',
      typesModule: '@acme/orm-db/contract-types',
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'CONTRACT.VALIDATION_FAILED',
      why: `The contract at output/contract.json records the storage hash ${RECORDED}, but its storage section hashes to ${COMPUTED}: the file was edited, holds a made-up hash, or was written by an earlier release's hash rules. Write it again with \`{bin} contract emit\`, or, if an earlier release wrote it, follow the upgrade instructions of each release since.`,
      meta: { recordedStorageHash: RECORDED, computedStorageHash: COMPUTED },
    });
  });
});

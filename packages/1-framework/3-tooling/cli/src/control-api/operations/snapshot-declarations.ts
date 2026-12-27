import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { CliStructuredError, errorContractValidationFailed } from '../../utils/cli-errors';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import { chooseAction, runCommandAction, type SnapshotRewrite } from '../../utils/next-actions';
import type { RenderContractDtsFailure } from '../render-contract-dts';
import type { ControlClient } from '../types';

/** How a refused contract that is a stored snapshot is advised: as a snapshot, with the command that writes it again when there is one. */
export interface StoredSnapshotSource {
  readonly rewrittenBy: SnapshotRewrite | undefined;
}

function errorContractDtsRenderFailed(
  contractJsonPath: string,
  failure: RenderContractDtsFailure,
  snapshot: StoredSnapshotSource | undefined,
): CliStructuredError {
  const why = failure.why ?? failure.summary;
  const snapshotOptions =
    snapshot === undefined
      ? {}
      : { artifact: 'snapshot' as const, ...ifDefined('rewrittenBy', snapshot.rewrittenBy) };
  if (failure.storageHashMismatch !== undefined) {
    const { recorded, computed } = failure.storageHashMismatch;
    return errorContractValidationFailed(
      `The contract at ${contractJsonPath} records the storage hash ${recorded}, but its storage section hashes to ${computed}: the file was edited, holds a made-up hash, or was written by an earlier release's hash rules. Write it again with \`{bin} contract emit\`, or, if an earlier release wrote it, follow the upgrade instructions of each release since.`,
      {
        where: { path: contractJsonPath },
        meta: { recordedStorageHash: recorded, computedStorageHash: computed },
        ...snapshotOptions,
      },
    );
  }
  if (failure.code === 'CONTRACT_VALIDATION_FAILED') {
    return errorContractValidationFailed(
      `Contract at ${contractJsonPath} failed to deserialize: ${why}`,
      {
        where: { path: contractJsonPath },
        ...ifDefined('cause', failure.cause),
        meta: contractValidationMeta(failure.cause),
        ...snapshotOptions,
      },
    );
  }
  return new CliStructuredError('CONTRACT.TYPES_RENDER_FAILED', 'Failed to render contract types', {
    why: `The types for the contract at ${contractJsonPath} could not be rendered: ${why}`,
    nextActions: [
      runCommandAction('See why the contract does not emit', '{bin} contract emit'),
      chooseAction('Then fix the contract, and run the command that gave this error again.'),
    ],
    where: { path: contractJsonPath },
    ...ifDefined('cause', failure.cause),
  });
}

/**
 * The `contract.d.ts` half of a snapshot, rendered from the `contract.json`
 * half through the control client. Every snapshot writer renders before it
 * writes anything, so a contract that cannot be snapshotted refuses the
 * command with nothing on disk changed.
 */
export async function renderSnapshotDeclarations(args: {
  readonly client: Pick<ControlClient, 'renderContractDts'>;
  readonly contractJson: unknown;
  readonly contractJsonPath: string;
  readonly typesModule: string;
  /** Set when the contract is a stored snapshot rather than the emitted contract. */
  readonly snapshot?: StoredSnapshotSource;
}): Promise<Result<string, CliStructuredError>> {
  const rendered = await args.client.renderContractDts({
    contract: args.contractJson,
    typesModule: args.typesModule,
  });
  if (!rendered.ok) {
    return notOk(
      errorContractDtsRenderFailed(args.contractJsonPath, rendered.failure, args.snapshot),
    );
  }
  return ok(rendered.value.contractDts);
}

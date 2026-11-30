import { writeContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { CliStructuredError } from '../../utils/cli-errors';
import { contractTypesModuleOf } from '../../utils/command-helpers';
import type { ControlClient } from '../types';
import { renderSnapshotDeclarations, type StoredSnapshotSource } from './snapshot-declarations';

/** A contract snapshot's two halves: the JSON and the declarations rendered from it. */
export interface ContractIR {
  readonly contract: unknown;
  readonly contractDts: string;
}

/** The contract a command brings a database to, and what renders its declarations. */
export interface AppliedSnapshotSource {
  readonly contractJson: Record<string, unknown>;
  readonly contractJsonPath: string;
  readonly config: { readonly contract?: { readonly typesModule?: string } };
  readonly client: Pick<ControlClient, 'renderContractDts'>;
  /** Set when the contract is a stored snapshot rather than the emitted contract. */
  readonly snapshot?: StoredSnapshotSource;
}

/**
 * Renders the snapshot of the contract a command brings a database to, before the command touches
 * the database, so a contract that cannot be snapshotted refuses the command before it changes
 * anything.
 */
export async function prepareAppliedSnapshot(
  source: AppliedSnapshotSource,
): Promise<Result<ContractIR, CliStructuredError>> {
  const typesModule = contractTypesModuleOf(source.config);
  if (!typesModule.ok) {
    return typesModule;
  }
  const rendered = await renderSnapshotDeclarations({
    client: source.client,
    contractJson: source.contractJson,
    contractJsonPath: source.contractJsonPath,
    typesModule: typesModule.value,
    ...ifDefined('snapshot', source.snapshot),
  });
  if (!rendered.ok) {
    return rendered;
  }
  return ok({ contract: source.contractJson, contractDts: rendered.value });
}

/**
 * Writes the snapshot of the contract a database was just brought to, replacing the one under the
 * same storage hash, whether or not a ref moved: the next run against that database plans from it
 * (ADR 240).
 */
export async function replaceAppliedSnapshot(args: {
  readonly migrationsDir: string;
  readonly hash: string;
  readonly contractIR: ContractIR;
}): Promise<Result<void, CliStructuredError>> {
  try {
    await writeContractSnapshot(
      args.migrationsDir,
      args.hash,
      { contractJson: args.contractIR.contract, contractDts: args.contractIR.contractDts },
      { whenPresent: 'replace' },
    );
    return ok(undefined);
  } catch (error) {
    if (MigrationToolsError.is(error)) return notOk(error);
    throw error;
  }
}

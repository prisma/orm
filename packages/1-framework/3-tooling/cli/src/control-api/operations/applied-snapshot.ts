import type { PrismaConfig } from '@internal/config/config-types';
import { convertContractDocument } from '@internal/contract/format-version';
import { createControlStack, planOriginOf } from '@internal/framework-components/control';
import {
  contractSnapshotFiles,
  readContractSnapshotJsonTolerant,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { CliStructuredError } from '../../utils/cli-errors';
import { contractTypesModuleOf, getTargetMigrations } from '../../utils/command-helpers';
import { assertFrameworkComponentsCompatible } from '../../utils/framework-components';
import type { ControlClient } from '../types';
import { buildContractSpaceAggregate } from './contract-space-aggregate-loader';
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
 * What recording a contract did to the snapshot under its storage hash: wrote it, found it there
 * already, kept another contract whose questions no run has answered, or wrote nothing because
 * the database is at another storage than the contract describes.
 */
export type RecordedSnapshot = 'written' | 'unchanged' | 'kept' | 'other-storage';

export const KEPT_SNAPSHOT_WARNING =
  'Kept the contract snapshot of this storage: it holds an earlier contract, and a plan from it to this contract asks questions this run did not answer, so db update still asks them of every database at this storage.';

/**
 * Records the contract a run brought a database or a ref to, as the snapshot under its storage hash
 * (ADR 240). Every database at that storage plans from that snapshot, so it changes only when no
 * database at the storage can lose a question by it: when the store has none, when this run planned
 * from it and answered every question that plan asked, or when a plan from it to the contract asks
 * none and changes nothing.
 */
export async function recordAppliedContract(args: {
  readonly config: PrismaConfig;
  readonly migrationsDir: string;
  readonly hash: string;
  readonly contractIR: ContractIR;
  /** True when this run planned from the snapshot under `hash` and answered every question of that plan. */
  readonly answered: boolean;
}): Promise<Result<RecordedSnapshot, CliStructuredError>> {
  const contractJson = convertContractDocument(args.contractIR.contract);
  if (storageHashOf(contractJson) !== args.hash) {
    return ok('other-storage');
  }
  try {
    const stored = await readContractSnapshotJsonTolerant(args.migrationsDir, args.hash);
    if (stored !== undefined) {
      if (canonicalJson(stored) === canonicalJson(contractJson)) {
        return ok('unchanged');
      }
      if (
        !args.answered &&
        (await planFromAsks(args.config, args.migrationsDir, stored, contractJson))
      ) {
        return ok('kept');
      }
    }
    await writeContractSnapshot(
      args.migrationsDir,
      args.hash,
      { contractJson, contractDts: args.contractIR.contractDts },
      { whenPresent: 'replace' },
    );
    return ok('written');
  } catch (error) {
    if (MigrationToolsError.is(error)) return notOk(error);
    throw error;
  }
}

function canonicalJson(contractJson: unknown): string {
  return contractSnapshotFiles({ contractJson, contractDts: '' }).contractJson;
}

function storageHashOf(contractJson: unknown): unknown {
  const storage: unknown = Reflect.get(Object(contractJson), 'storage');
  return Reflect.get(Object(storage), 'storageHash');
}

/**
 * Whether a plan from `from` to `to`, two contracts of one storage, asks a question, is refused or
 * changes the database: the plan `migration plan` makes between them, and the one `db update`
 * makes against a database at that storage.
 */
async function planFromAsks(
  config: PrismaConfig,
  migrationsDir: string,
  from: unknown,
  to: unknown,
): Promise<boolean> {
  const migrations = getTargetMigrations(config.target);
  if (migrations === undefined) return false;
  const stack = createControlStack(config);
  const familyInstance = config.family.create(stack);
  let fromContract: ReturnType<typeof familyInstance.deserializeContract>;
  try {
    fromContract = familyInstance.deserializeContract(from);
  } catch {
    return false;
  }
  const toContract = familyInstance.deserializeContract(to);
  const aggregate = await buildContractSpaceAggregate({
    targetId: config.target.targetId,
    migrationsDir,
    appContract: toContract,
    extensions: config.extensions ?? [],
    deserializeContract: (json: unknown) => familyInstance.deserializeContract(json),
  });
  if (!aggregate.ok) return true;
  const frameworkComponents = assertFrameworkComponentsCompatible(
    config.family.familyId,
    config.target.targetId,
    [config.target, config.adapter, ...(config.extensions ?? [])],
  );
  const planned = migrations.createPlanner(config.adapter.create(stack)).plan({
    contract: toContract,
    schema: migrations.contractToSchema(fromContract, frameworkComponents),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract,
    origin: planOriginOf(fromContract),
    statements: [],
    frameworkComponents,
    spaceId: aggregate.value.app.spaceId,
    ownership: aggregate.value,
    snapshotsImportPath: '',
  });
  return (
    planned.kind === 'failure' || planned.dataLoss.length > 0 || planned.plan.operations.length > 0
  );
}

import type { PrismaConfig } from '@internal/config/config-types';
import { convertContractDocument } from '@internal/contract/format-version';
import { createControlStack } from '@internal/framework-components/control';
import {
  contractSnapshotFiles,
  readContractSnapshotJsonTolerant,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { isStructuredError } from '@internal/utils/structured-error';
import type { CliStructuredError } from '../../utils/cli-errors';
import { contractTypesModuleOf, getTargetMigrations } from '../../utils/command-helpers';
import { assertFrameworkComponentsCompatible } from '../../utils/framework-components';
import type { ControlClient } from '../types';
import { buildContractSpaceAggregate } from './contract-space-aggregate-loader';
import { planOffline } from './offline-plan';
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
 * already, wrote nothing because the database is at another storage than the contract describes,
 * or kept another contract there, with the warning the command shows.
 */
export type RecordedStorageContract =
  | { readonly kind: 'written' | 'unchanged' | 'other-storage' }
  | { readonly kind: 'kept'; readonly warning: string };

const SHARED_SNAPSHOT =
  'Every database at this storage plans from that snapshot, so db update asks those questions of each of them, and records the first answer given for all of them. A database created at this contract holds data written for this contract, not data of the earlier one, so give the answer on a database that holds the earlier data; --rename keeps the rows in either.';

/**
 * Added to each question `db update` asks when the database is already at the storage of the
 * contract, since every database at that storage plans from one snapshot.
 */
export const SHARED_SNAPSHOT_ANSWER =
  'Every database at this storage plans from one contract snapshot, so db update records this answer for all of them and does not ask the others. A database created at the new contract holds data written for it, not data of the earlier contract, so give the answer on a database that holds the earlier data; --rename keeps the rows in either.';

export const KEPT_SNAPSHOT_WARNING = `Kept the contract snapshot of this storage: it holds an earlier contract, and a plan from it to this contract asks questions this run did not answer. ${SHARED_SNAPSHOT}`;

function cannotTellWarning(reason: string): string {
  return `Kept the contract snapshot of this storage: it holds an earlier contract, and this run could not tell whether a plan from it to this contract asks a question: ${reason}. ${SHARED_SNAPSHOT}`;
}

type Judgement =
  | { readonly kind: 'replace' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'kept'; readonly warning: string };

/**
 * Records the contract a run brought a database or a ref to, as the snapshot under its storage hash
 * (ADR 240). Every database at that storage plans from that snapshot, so it changes only when no
 * database at the storage can lose a question by it: when the store has none, when this run planned
 * from it and answered every question that plan asked, or when the offline plan from it to the
 * contract asks none and changes nothing. It runs after the database changed, so when it cannot
 * tell, it keeps the snapshot and warns rather than failing the command.
 */
export async function recordStorageContract(args: {
  readonly config: PrismaConfig;
  readonly migrationsDir: string;
  readonly hash: string;
  readonly contractIR: ContractIR;
  /** True when this run planned from the snapshot under `hash` and answered every question of that plan. */
  readonly answered: boolean;
}): Promise<Result<RecordedStorageContract, CliStructuredError>> {
  const contractJson = convertContractDocument(args.contractIR.contract);
  if (storageHashOf(contractJson) !== args.hash) {
    return ok({ kind: 'other-storage' });
  }
  const judged = await judgeStoredContract(args, contractJson);
  if (judged.kind !== 'replace') return ok(judged);
  try {
    await writeContractSnapshot(
      args.migrationsDir,
      args.hash,
      { contractJson, contractDts: args.contractIR.contractDts },
      { whenPresent: 'replace' },
    );
    return ok({ kind: 'written' });
  } catch (error) {
    if (MigrationToolsError.is(error)) return notOk(error);
    throw error;
  }
}

async function judgeStoredContract(
  args: {
    readonly config: PrismaConfig;
    readonly migrationsDir: string;
    readonly hash: string;
    readonly answered: boolean;
  },
  contractJson: unknown,
): Promise<Judgement> {
  try {
    const stored = await readContractSnapshotJsonTolerant(args.migrationsDir, args.hash);
    if (stored === undefined) return { kind: 'replace' };
    if (canonicalJson(stored) === canonicalJson(contractJson)) return { kind: 'unchanged' };
    if (args.answered) return { kind: 'replace' };
    const asks = await offlinePlanAsks(args.config, args.migrationsDir, stored, contractJson);
    if (!asks.ok) return { kind: 'kept', warning: cannotTellWarning(asks.failure) };
    return asks.value ? { kind: 'kept', warning: KEPT_SNAPSHOT_WARNING } : { kind: 'replace' };
  } catch (error) {
    return { kind: 'kept', warning: cannotTellWarning(reasonOf(error)) };
  }
}

function reasonOf(error: unknown): string {
  if (isStructuredError(error)) {
    return error.why === undefined ? error.message : `${error.message}: ${error.why}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function canonicalJson(contractJson: unknown): string {
  return contractSnapshotFiles({ contractJson, contractDts: '' }).contractJson;
}

function storageHashOf(contractJson: unknown): unknown {
  const storage: unknown = Reflect.get(Object(contractJson), 'storage');
  return Reflect.get(Object(storage), 'storageHash');
}

/**
 * Whether the offline plan from `from` to `to`, two contracts of one storage, asks a question or
 * changes the database: the plan `migration plan` makes between them, and the one `db update`
 * makes against a database at that storage. Fails with the reason when the plan cannot be made.
 */
async function offlinePlanAsks(
  config: PrismaConfig,
  migrationsDir: string,
  from: unknown,
  to: unknown,
): Promise<Result<boolean, string>> {
  const migrations = getTargetMigrations(config.target);
  if (migrations === undefined) return ok(false);
  const stack = createControlStack(config);
  const familyInstance = config.family.create(stack);
  const fromContract = familyInstance.deserializeContract(from);
  const toContract = familyInstance.deserializeContract(to);
  const aggregate = await buildContractSpaceAggregate({
    targetId: config.target.targetId,
    migrationsDir,
    appContract: toContract,
    extensions: config.extensions ?? [],
    deserializeContract: (json: unknown) => familyInstance.deserializeContract(json),
  });
  if (!aggregate.ok) return notOk(reasonOf(aggregate.failure));
  const planned = planOffline({
    planner: migrations.createPlanner(config.adapter.create(stack)),
    migrations,
    frameworkComponents: assertFrameworkComponentsCompatible(
      config.family.familyId,
      config.target.targetId,
      [config.target, config.adapter, ...(config.extensions ?? [])],
    ),
    contract: toContract,
    fromContract,
    statements: [],
    spaceId: aggregate.value.app.spaceId,
    ownership: aggregate.value,
    snapshotsImportPath: '',
  });
  if (planned.kind === 'failure') {
    return notOk(
      `the plan is refused: ${planned.conflicts.map(({ summary }) => summary).join('; ')}`,
    );
  }
  return ok(planned.dataLoss.length > 0 || planned.plan.operations.length > 0);
}

import { readdir } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import { convertContractDocument } from '@internal/contract/format-version';
import type { Contract } from '@internal/contract/types';
import { createControlStack } from '@internal/framework-components/control';
import {
  contractSnapshotDir,
  contractSnapshotFiles,
  readContractSnapshotJson,
  type SnapshotContentVerifier,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { isStructuredError } from '@internal/utils/structured-error';
import { join, relative } from 'pathe';
import {
  type CliStructuredError,
  type UnreadableSnapshot,
  unreadableSnapshotAdvice,
  WITHOUT_SNAPSHOT,
} from '../../utils/cli-errors';
import { contractTypesModuleOf, getTargetMigrations } from '../../utils/command-helpers';
import { assertFrameworkComponentsCompatible } from '../../utils/framework-components';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import type { ControlClient } from '../types';
import { buildContractSpaceAggregate } from './contract-space-aggregate-loader';
import { planOffline } from './offline-plan';
import { renderSnapshotDeclarations, type StoredSnapshotSource } from './snapshot-declarations';

/** A contract snapshot's two halves: the JSON and the declarations rendered from it. */
export interface ContractIR {
  readonly contract: unknown;
  readonly contractDts: string;
}

/** A contract whose declarations are rendered only if its snapshot is written. */
export interface PendingContractIR {
  readonly contract: unknown;
  readonly renderContractDts: () => Promise<Result<string, CliStructuredError>>;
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
 * or kept another contract there, or one it cannot read, with the warning the command shows.
 */
export type RecordedStorageContract =
  | { readonly kind: 'written' | 'unchanged' | 'other-storage'; readonly warning?: undefined }
  | { readonly kind: 'kept'; readonly warning: string };

/**
 * The contract snapshot under a storage hash: absent, present but unreadable by any command, or
 * read. Unreadable is every way an entry can exist without holding a contract: its folder has no
 * `contract.json`, the file does not parse, has no format version, does not match its hash when a
 * content check is given, or the family cannot deserialize it. A format version of a newer release
 * throws, since a newer CLI can read it.
 */
export type StoredContract =
  | { readonly kind: 'absent' }
  | ({ readonly kind: 'unreadable' } & UnreadableSnapshot)
  | { readonly kind: 'read'; readonly json: unknown; readonly contract: Contract };

const CONTRACT_JSON_FILE = 'contract.json';

/**
 * The read errors that make an entry unreadable, and whether each one's fix is about a contract
 * snapshot. The invalid-JSON fix re-emits a migration package, which a snapshot folder is not.
 */
const UNREADABLE_READ_CODES: ReadonlyMap<string, { readonly keepsFix: boolean }> = new Map([
  ['MIGRATION.INVALID_JSON', { keepsFix: false }],
  ['MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH', { keepsFix: true }],
  ['CONTRACT.FORMAT_VERSION_MISSING', { keepsFix: true }],
]);

/** The `contract.json` of the snapshot of a storage, as the user sees its path. */
export function contractSnapshotFile(migrationsDir: string, hash: string): string {
  return relative(
    process.cwd(),
    join(contractSnapshotDir(migrationsDir, hash), CONTRACT_JSON_FILE),
  );
}

export async function readStoredContract(input: {
  readonly migrationsDir: string;
  readonly hash: string;
  readonly deserializeContract: (json: unknown) => Contract;
  readonly verifySnapshotContent?: SnapshotContentVerifier;
}): Promise<StoredContract> {
  const directory = contractSnapshotDir(input.migrationsDir, input.hash);
  const unreadable = (reason: string, remedy?: UnreadableSnapshot['remedy']): StoredContract => ({
    kind: 'unreadable',
    path: contractSnapshotFile(input.migrationsDir, input.hash),
    directory: relative(process.cwd(), directory),
    reason: reason.replace(/\.+$/, ''),
    ...ifDefined('remedy', remedy),
  });
  let json: unknown;
  try {
    json = await readContractSnapshotJson(
      input.migrationsDir,
      input.hash,
      input.verifySnapshotContent,
    );
  } catch (error) {
    if (MigrationToolsError.is(error) && error.code === 'MIGRATION.CONTRACT_SNAPSHOT_MISSING') {
      return (await holdsFiles(directory))
        ? unreadable(`its folder has no ${CONTRACT_JSON_FILE}`)
        : { kind: 'absent' };
    }
    const read = isStructuredError(error) ? UNREADABLE_READ_CODES.get(error.code) : undefined;
    if (read !== undefined) {
      return unreadable(reasonOf(error), read.keepsFix ? remedyOf(error) : undefined);
    }
    throw error;
  }
  try {
    return { kind: 'read', json, contract: input.deserializeContract(json) };
  } catch (error) {
    return unreadable(reasonOf(error));
  }
}

function remedyOf(error: unknown): UnreadableSnapshot['remedy'] {
  if (!isStructuredError(error) || error.fix === undefined) return undefined;
  return {
    fix: error.fix,
    nextActions: error.nextActions ?? [{ kind: 'user-choice', label: error.fix }],
  };
}

/** Whether a snapshot folder with no `contract.json` still holds something; an empty one records nothing. */
async function holdsFiles(directory: string): Promise<boolean> {
  const entries = await readdir(directory).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  });
  return entries.length > 0;
}

/** The databases at the contract's storage, in words the user can check: one answer settles them all. */
export const MATCHING_DATABASES = 'the databases whose structure already matches your contract';

/** Why the databases at the contract's storage share one answer: the change leaves their structure as it was. */
export const STRUCTURE_UNCHANGED =
  "Your change needs nothing in the database's structure to change";

/**
 * Why one answer at a storage settles every database there, and which database to give it on:
 * added to the first question `db update` asks when the database is already at the contract's
 * storage.
 */
export const SHARED_SNAPSHOT_ANSWER = `${STRUCTURE_UNCHANGED}, so ${MATCHING_DATABASES} share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.`;

/** The folder of the snapshot of a storage, as the user sees its path. */
export function contractSnapshotFolder(migrationsDir: string, hash: string): string {
  return `${relative(process.cwd(), contractSnapshotDir(migrationsDir, hash))}/`;
}

const KEPT_SNAPSHOT_IS =
  'an earlier version of your contract that describes the same database structure, which db update compares your contract with';

function keptSnapshot(folder: string): string {
  return `This run kept the contract snapshot in ${folder}, ${KEPT_SNAPSHOT_IS}.`;
}

const NEXT_RUN_ASKS =
  'db update against a database whose structure matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.';

export function keptSnapshotWarning(folder: string): string {
  return `${keptSnapshot(folder)} The comparison raises questions this run did not answer. The next ${NEXT_RUN_ASKS}`;
}

function cannotTellWarning(folder: string, reason: string): string {
  return `${keptSnapshot(folder)} This run could not tell whether the comparison raises questions: ${reason}. If it does, the next ${NEXT_RUN_ASKS}`;
}

type Judgement =
  | { readonly kind: 'replace' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'kept'; readonly warning: string };

/** Said when a command keeps a snapshot it cannot read, with the advice `db update` refuses with. */
export function unreadableSnapshotWarning(snapshot: UnreadableSnapshot): string {
  return `Kept the contract snapshot ${snapshot.path}, which this run cannot read: ${snapshot.reason}. ${WITHOUT_SNAPSHOT} ${unreadableSnapshotAdvice(snapshot)}`;
}

/**
 * Records the contract a run brought a database or a ref to, as the snapshot under its storage hash
 * (ADR 240). Every database at that storage plans from that snapshot, so it changes only when no
 * database at the storage can lose a question by it: when the store has none, when this run planned
 * from it and answered every question that plan asked, or when the offline plan from it to the
 * contract asks none and changes nothing. It runs after the database changed, so when it cannot
 * tell, or the snapshot exists and cannot be read, it keeps the snapshot and warns rather than
 * failing the command. A store the file system will not read throws, since it cannot tell whether
 * an entry exists; the caller reports the snapshot as not written.
 */
export async function recordStorageContract(args: {
  readonly config: PrismaConfig;
  readonly migrationsDir: string;
  readonly hash: string;
  readonly contractIR: ContractIR | PendingContractIR;
  /** True when this run planned from the snapshot under `hash` and answered every question of that plan. */
  readonly answered: boolean;
}): Promise<Result<RecordedStorageContract, CliStructuredError>> {
  const contractJson = convertContractDocument(args.contractIR.contract);
  if (storageHashOf(contractJson) !== args.hash) {
    return ok({ kind: 'other-storage' });
  }
  const judged = await judgeStoredContract(args, contractJson);
  if (judged.kind !== 'replace') return ok(judged);
  const contractDts =
    'contractDts' in args.contractIR
      ? ok(args.contractIR.contractDts)
      : await args.contractIR.renderContractDts();
  if (!contractDts.ok) return contractDts;
  try {
    await writeContractSnapshot(
      args.migrationsDir,
      args.hash,
      { contractJson, contractDts: contractDts.value },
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
  const folder = contractSnapshotFolder(args.migrationsDir, args.hash);
  let stored: StoredContract;
  try {
    stored = await readStoredContract({
      migrationsDir: args.migrationsDir,
      hash: args.hash,
      deserializeContract: (json) =>
        args.config.family.create(createControlStack(args.config)).deserializeContract(json),
      ...ifDefined('verifySnapshotContent', snapshotVerifierFor(args.config)),
    });
  } catch (error) {
    if (!isStructuredError(error)) throw error;
    return { kind: 'kept', warning: cannotTellWarning(folder, reasonOf(error)) };
  }
  if (stored.kind === 'absent') return { kind: 'replace' };
  if (stored.kind === 'unreadable') {
    return { kind: 'kept', warning: unreadableSnapshotWarning(stored) };
  }
  if (canonicalJson(stored.json) === canonicalJson(contractJson)) return { kind: 'unchanged' };
  if (args.answered) return { kind: 'replace' };
  try {
    const asks = await offlinePlanAsks(
      args.config,
      args.migrationsDir,
      stored.contract,
      contractJson,
    );
    if (!asks.ok) return { kind: 'kept', warning: cannotTellWarning(folder, asks.failure) };
    return asks.value
      ? { kind: 'kept', warning: keptSnapshotWarning(folder) }
      : { kind: 'replace' };
  } catch (error) {
    return { kind: 'kept', warning: cannotTellWarning(folder, reasonOf(error)) };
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
  fromContract: Contract,
  to: unknown,
): Promise<Result<boolean, string>> {
  const migrations = getTargetMigrations(config.target);
  if (migrations === undefined) return ok(false);
  const stack = createControlStack(config);
  const familyInstance = config.family.create(stack);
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

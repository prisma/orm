import type { ContractSignatureRecord, LedgerEntryRecord } from '@internal/contract/types';
import type {
  ContractSignatureInsert,
  ControlAdapterDescriptor,
  ControlAdapterInstance,
  ControlDriverInstance,
  DatabaseConfigRecord,
  DatabasePolicies,
} from '@internal/framework-components/control';
import type { MongoAdapter, MongoQueryable } from '@internal/mongo-lowering';
import type {
  AnyMongoDdlCommand,
  MongoInspectionCommandVisitor,
} from '@internal/mongo-query-ast/control';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';

/** What a write of the signature expects to find: the storage hash, the profile hash when given, and, when `recordOwner` is given, the record of an unfinished migration: that run's, or, for `null`, none. */
export interface SignatureExpectation {
  readonly storageHash: string;
  readonly profileHash?: string;
  readonly recordOwner?: string | null;
}

/** A ledger entry as the runner writes it, one per applied migration. */
export interface LedgerEntryInsert {
  readonly from: string;
  readonly to: string;
  readonly migrationName: string;
  readonly migrationHash: string;
  readonly operations: readonly unknown[];
}

/** What a command of a finished operation did, and the names it works on. It holds no document and no value, so no data of the application gets into the signature. */
export interface FinishedCommand {
  readonly kind: string;
  readonly collection?: string;
  /** The new name, for a rename. */
  readonly to?: string;
  readonly copiesInto?: {
    readonly stage: '$out' | '$merge';
    readonly collection: string;
    readonly database?: string;
  };
}

/** An operation that has finished. `hash` is of its whole commands, so a later run can tell whether the migration still has it. `unchecked` marks a data transform without a check. */
export interface FinishedOperation {
  readonly id: string;
  readonly hash: string;
  readonly commands: readonly FinishedCommand[];
  readonly unchecked: boolean;
}

/** A collection as MongoDB identifies it: it keeps its uuid through renames, writes, index changes and `collMod`, and gets a new one when it is dropped and made again or replaced by `$out`. `null` for one that was missing although a finished operation had left it. */
export interface CollectionIdentity {
  readonly name: string;
  readonly uuid: string | null;
}

/**
 * What has finished of a migration that has not, kept in the optional field `unfinishedMigration` of the space's signature document. See ADR 190, "The operations that have finished".
 */
export interface UnfinishedMigration {
  /** The id of the run that wrote it last or took it over. */
  readonly run: string;
  readonly migration: { readonly name: string; readonly from: string; readonly to: string };
  readonly operations: readonly FinishedOperation[];
  /** The collections the finished operations left, as they were when the last of them finished. */
  readonly collections: readonly CollectionIdentity[];
}

/** The record of an unfinished migration as a read finds it. `laterForm`: a later release wrote it, in a form this one does not know. */
export type UnfinishedMigrationRead =
  | { readonly kind: 'none' }
  | { readonly kind: 'found'; readonly unfinished: UnfinishedMigration }
  | { readonly kind: 'laterForm' };

/** A space's signature, and the run that owns its record of an unfinished migration, `null` when there is no record. */
export interface SignatureWithRecordOwner {
  readonly signature: ContractSignatureRecord | null;
  readonly recordOwner: string | null;
}

/**
 * The operations on Prisma's own collections the Mongo runner depends on, bound to one driver. Every signature method takes a `space` so each contract space addresses its own signature (ADR 212).
 */
export interface PrismaCollectionOperations {
  /** Where the database keeps the contract signatures, as messages name it to the user. */
  readonly signatureLocation: string;
  /** Where the database records its config, as messages name it to the user. */
  readonly databaseConfigLocation: string;
  /** The names of Prisma's own collections the database lacks, which only the Prisma contract space's first migration creates. */
  missingPrismaCollections(): Promise<readonly string[]>;
  readSignature(space: string): Promise<ContractSignatureRecord | null>;
  /** Reads the database's config; see `MongoControlAdapter.readDatabaseConfig`. */
  readDatabaseConfig(): Promise<DatabaseConfigRecord>;
  /** Inserts the signature of a space that has none. Returns `false` when another process wrote the space's signature first. */
  initSignature(space: string, destination: ContractSignatureInsert): Promise<boolean>;
  /** Updates the signature of `space`; see `MongoControlAdapter.updateSignature`. */
  updateSignature(
    space: string,
    expected: SignatureExpectation,
    destination: ContractSignatureInsert,
  ): Promise<boolean>;
  /** Reads the signature together with the owner of the record; see `MongoControlAdapter.readSignatureWithRecordOwner`. */
  readSignatureWithRecordOwner(space: string): Promise<SignatureWithRecordOwner>;
  /** Reads the record of an unfinished migration; see `MongoControlAdapter.readUnfinishedMigration`. */
  readUnfinishedMigration(space: string): Promise<UnfinishedMigrationRead>;
  /** Writes the record on a database without a signature; see `MongoControlAdapter.initUnfinishedMigration`. */
  initUnfinishedMigration(
    space: string,
    unfinished: UnfinishedMigration,
    profileHash: string,
  ): Promise<boolean>;
  /** Writes the whole record; see `MongoControlAdapter.writeUnfinishedMigration`. */
  writeUnfinishedMigration(
    space: string,
    expected: { readonly storageHash: string; readonly recordOwner: string | null },
    unfinished: UnfinishedMigration,
  ): Promise<boolean>;
  /** Adds an operation to the record; see `MongoControlAdapter.addFinishedOperation`. */
  addFinishedOperation(
    space: string,
    expected: { readonly storageHash: string; readonly recordOwner: string },
    operation: FinishedOperation,
    collections: readonly CollectionIdentity[],
  ): Promise<boolean>;
  /** Makes `run` the owner of the record; see `MongoControlAdapter.takeOverUnfinishedMigration`. */
  takeOverUnfinishedMigration(
    space: string,
    from: string,
    run: string,
  ): Promise<UnfinishedMigrationRead>;
  /** Removes the record; see `MongoControlAdapter.removeUnfinishedMigration`. */
  removeUnfinishedMigration(space: string): Promise<void>;
  /** Deletes the signature of `space` while it holds `storageHash`; see `MongoControlAdapter.deleteSignature`. */
  deleteSignature(space: string, storageHash: string): Promise<boolean>;
  /** Records the database's policies; see `MongoControlAdapter.recordDatabasePolicies`. */
  recordDatabasePolicies(
    policies: DatabasePolicies,
    checkedPolicies: DatabasePolicies | undefined,
  ): Promise<boolean>;
  /** Writes the ledger entries of one run; see `MongoControlAdapter.writeLedgerEntries`. */
  writeLedgerEntries(
    space: string,
    startedFrom: string | null,
    entries: readonly LedgerEntryInsert[],
  ): Promise<void>;
}

/**
 * Everything the Mongo migration runner needs to talk to one database, bound to a single control driver. See ADR 198.
 */
export interface MongoRunnerDependencies {
  readonly inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>;
  readonly adapter: MongoAdapter;
  readonly driver: MongoQueryable;
  readonly executeDdl: (command: AnyMongoDdlCommand) => Promise<void>;
  readonly prismaCollectionOps: PrismaCollectionOperations;
  readonly introspectSchema: () => Promise<MongoSchemaIR>;
}

/**
 * Mongo control adapter interface for control-plane operations.
 * Implemented by target-specific adapters (e.g. `@internal/adapter-mongo`).
 *
 * Mirrors `SqlControlAdapter` so the family layer dispatches every
 * driver-bound wire operation through a single SPI surface instead of
 * importing target-package internals directly. The adapter is the
 * natural home for these method bodies because it owns both the
 * `ControlDriverInstance` (which exposes the underlying `Db`) and the
 * Mongo command vocabulary used to talk to it.
 *
 * @template TTarget - The target ID (today only `'mongo'`).
 */
export interface MongoControlAdapter<TTarget extends string = string>
  extends ControlAdapterInstance<'mongo', TTarget> {
  /** Where the database keeps the contract signatures, as messages name it to the user. */
  readonly signatureLocation: string;

  /** Where the database records its config, as messages name it to the user. */
  readonly databaseConfigLocation: string;

  /** The names of Prisma's own collections the database lacks, which only the Prisma contract space's first migration creates. MongoDB creates a collection on its first write, so a write before that migration would create one without its validator. */
  missingPrismaCollections(
    driver: ControlDriverInstance<'mongo', TTarget>,
  ): Promise<readonly string[]>;

  /**
   * Reads the database's config, the one document of `prisma_config`, whatever the signatures hold. A database without it records no policies. A read that fails fails closed, and a database whose records are still where a release candidate of Prisma 8 kept them is behind.
   */
  readDatabaseConfig(
    driver: ControlDriverInstance<'mongo', TTarget>,
  ): Promise<DatabaseConfigRecord>;

  /**
   * Reads the contract signature document of `space`, or `null` when there is none. A database whose records are still where a release candidate of Prisma 8 kept them is behind, for every space but the Prisma contract space.
   */
  readSignature(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
  ): Promise<ContractSignatureRecord | null>;

  /**
   * Reads every signature document (one per contract space) and returns
   * them keyed by `space`. Used by the per-space verifier to detect
   * signature-vs-on-disk drift and orphan signature rows. Returns an empty
   * map when no signature documents exist yet.
   */
  readAllSignatures(
    driver: ControlDriverInstance<'mongo', TTarget>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>>;

  /**
   * Inserts the signature document of a space that has none. Returns `false` when another process wrote the space's signature first.
   */
  initSignature(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<boolean>;

  /**
   * Atomically updates the signature document of `space` while it holds the storage hash of `expected` and, when `expected` gives them, its profile hash and the owner of its record. The update removes the record of an unfinished migration. Returns `true` when the swap succeeded, `false` when another process changed the signature or took the record over first.
   */
  updateSignature(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    expected: SignatureExpectation,
    destination: ContractSignatureInsert,
  ): Promise<boolean>;

  /** Reads the signature of `space` as `readSignature` does, together with the run that owns its record of an unfinished migration. The runner asks this before each operation, so it does not read the record itself. */
  readSignatureWithRecordOwner(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
  ): Promise<SignatureWithRecordOwner>;

  /**
   * Reads what has finished of a migration that has not finished in `space`. A record from before the last write of the signature counts as none, whatever its form: a release that does not know the field leaves it when it writes the signature.
   */
  readUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
  ): Promise<UnfinishedMigrationRead>;

  /**
   * Inserts the document of a space that has none, at the contract the migration starts from, which is the empty one, with `profileHash`: a place for the record, which reads as no signature (ADR 190). Returns `false` when another process wrote the space's document first.
   */
  initUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    unfinished: UnfinishedMigration,
    profileHash: string,
  ): Promise<boolean>;

  /**
   * Writes the whole record, without a change to when the signature was written, while the signature holds the given storage hash and the record belongs to `recordOwner`, or, for `null`, there is none. Returns `false` otherwise.
   */
  writeUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    expected: { readonly storageHash: string; readonly recordOwner: string | null },
    unfinished: UnfinishedMigration,
  ): Promise<boolean>;

  /** Adds an operation to the record that `recordOwner` owns, and replaces its collections. Returns `false` when the signature moved or the record has no owner or another one. */
  addFinishedOperation(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    expected: { readonly storageHash: string; readonly recordOwner: string },
    operation: FinishedOperation,
    collections: readonly CollectionIdentity[],
  ): Promise<boolean>;

  /** Makes `run` the owner of the record that `from` owns, so that a run which still works on it stops before its next operation, and returns the record as it was then. `none` when `from` no longer owns it. */
  takeOverUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    from: string,
    run: string,
  ): Promise<UnfinishedMigrationRead>;

  /** Removes the record of `space` in whatever form it is, for a command that changes the database in another way than the migration it is of. */
  removeUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
  ): Promise<void>;

  /**
   * Deletes the signature document of `space` while it holds `storageHash`, with one filtered delete. Returns `true` when it deleted the document, `false` when there was none or it held another hash.
   */
  deleteSignature(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    storageHash: string,
  ): Promise<boolean>;

  /**
   * Records the database's policies in `prisma_config`, and, when `checkedPolicies` is given, only while the policies it records read as them, however they are stored, so a change another process made is never overridden. Returns `false` when they no longer do.
   */
  recordDatabasePolicies(
    driver: ControlDriverInstance<'mongo', TTarget>,
    policies: DatabasePolicies,
    checkedPolicies: DatabasePolicies | undefined,
  ): Promise<boolean>;

  /**
   * Writes the ledger entries of migrations a run applied in `space`, in order, before the signature moves past them. `startedFrom` is the storage hash the space's signature records until then, or `null` when it has none. Each entry is written once for its migration, `startedFrom`, and the latest entry that recorded reaching `startedFrom` before this write, so a run retried after its signature write failed, or two runs at once, record each migration once. An entry of a self-edge, which starts where it ends, does not count as reaching its point, so a self-edge applied again from the same arrival, as by a retry after its signature write failed, is recorded once. A starting point the ledger never recorded reaching, such as no signature or one `db sign` or a hand edit set, records a repeat application of the same migration only once, and so does one whose arrival another process recorded with an earlier clock; the operations still ran, and the signature says where the database is.
   */
  writeLedgerEntries(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    startedFrom: string | null,
    entries: readonly LedgerEntryInsert[],
  ): Promise<void>;

  /**
   * Reads the per-migration ledger journal in apply order. When `space` is
   * omitted, returns rows for every space.
   */
  readLedger(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]>;

  /**
   * Introspects the live database and returns a `MongoSchemaIR`.
   */
  introspectSchema(driver: ControlDriverInstance<'mongo', TTarget>): Promise<MongoSchemaIR>;

  /**
   * Builds the migration runner's dependencies bound to `driver`.
   */
  createRunnerDependencies(
    driver: ControlDriverInstance<'mongo', TTarget>,
  ): MongoRunnerDependencies;
}

/**
 * Mongo control adapter descriptor. Mirrors `SqlControlAdapterDescriptor`:
 * extends the framework's `ControlAdapterDescriptor` and narrows the
 * `create()` return to a `MongoControlAdapter<TTarget>`.
 */
export interface MongoControlAdapterDescriptor<TTarget extends string = string>
  extends ControlAdapterDescriptor<'mongo', TTarget, MongoControlAdapter<TTarget>> {}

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

/** A ledger entry as the runner writes it, one per applied migration. */
export interface LedgerEntryInsert {
  readonly from: string;
  readonly to: string;
  readonly migrationName: string;
  readonly migrationHash: string;
  readonly operations: readonly unknown[];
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
    expected: { readonly storageHash: string; readonly profileHash?: string },
    destination: ContractSignatureInsert,
  ): Promise<boolean>;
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
   * Atomically updates the signature document of `space` while it holds the storage hash of `expected` and, when `expected` gives one, its profile hash. Returns `true` when the swap succeeded, `false` when another process changed the signature first.
   */
  updateSignature(
    driver: ControlDriverInstance<'mongo', TTarget>,
    space: string,
    expected: { readonly storageHash: string; readonly profileHash?: string },
    destination: ContractSignatureInsert,
  ): Promise<boolean>;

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
   * Writes the ledger entries one run applied in `space`, in order. `startedFrom` is the storage hash the space's signature recorded when the run began, or `null` when it had none. Each entry is written once for its migration, `startedFrom`, and the latest entry that recorded reaching `startedFrom` when the run began, so a run retried after its signature write failed, or two runs at once, record each migration once. An entry of a self-edge, which starts where it ends, does not count as reaching its point, so a self-edge applied again from the same arrival, as by a retry after its signature write failed, is recorded once. A starting point the ledger never recorded reaching, such as no signature or one `db sign` or a hand edit set, records a repeat application of the same migration only once, and so does one whose arrival another process recorded with an earlier clock; the operations still ran, and the signature says where the database is.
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

  /** Why a collection the contract declares is not in the schema although the database has it, and what to do: its name is Prisma's, so `introspectSchema` left it out and named it in `unreadCollections`. `extension` is the extension whose contract declares it, absent for the application's. */
  explainUnreadCollection?(collection: string, extension?: string): string;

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

import type { ContractSignatureRecord, LedgerEntryRecord } from '@internal/contract/types';
import type {
  ContractSignatureDestination,
  ContractSignatureInsert,
  ControlAdapterInstance,
  ControlStack,
  DatabaseConfigRecord,
  DatabasePolicies,
} from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import type {
  AnyQueryAst,
  DdlColumn,
  DdlNode,
  LoweredStatement,
  LowererContext,
  SqlExecuteRequest,
} from '@internal/sql-relational-core/ast';
import type { SqlSchemaIRNode } from '@internal/sql-schema-ir/types';

/**
 * Structural interface for anything that can lower a SQL/DDL AST node to a
 * `LoweredStatement`. `SqlControlAdapter` satisfies this interface; the
 * migration planner and op-factory calls accept `Lowerer` rather than the
 * full `SqlControlAdapter` so they are not coupled to the broader control
 * adapter surface.
 */
export interface Lowerer {
  lower(ast: AnyQueryAst | DdlNode, context: LowererContext<unknown>): LoweredStatement;
}

/**
 * Extends {@link Lowerer} with async codec-routed DDL lowering. Control
 * adapters implement this; the planner's `CreateTableCall.toOp` and
 * `CreateSchemaCall.toOp` accept it to produce executable DDL statements
 * with literal defaults encoded through their codec.
 */
export interface ExecuteRequestLowerer extends Lowerer {
  lowerToExecuteRequest(
    ast: AnyQueryAst | DdlNode,
    context?: LowererContext<unknown>,
  ): Promise<SqlExecuteRequest>;
  /**
   * The `DEFAULT …` clause DDL writes for `column`'s default, or `''` when it has none or writes it another way, as an autoincrement column does. A literal default, and each element of a list default, is read by the column's codec first, so a value the codec refuses is `CONTRACT.DEFAULT_INVALID` naming `table` and the column. Every DDL statement that writes a column default writes this clause.
   */
  renderColumnDefault(column: DdlColumn, table: string): Promise<string>;
}

/**
 * SQL control adapter interface for control-plane operations.
 * Implemented by target-specific adapters (e.g., Postgres, MySQL).
 *
 * @template TTarget - The target ID (e.g., 'postgres', 'mysql')
 */
export interface SqlControlAdapter<TTarget extends string = string>
  extends ControlAdapterInstance<'sql', TTarget>,
    ExecuteRequestLowerer {
  /** Where the database keeps the contract signatures, as messages name it to the user, such as `prisma.signatures` on PostgreSQL. */
  readonly signatureLocation: string;

  /** Where the database records its config, as messages name it to the user, such as "the table prisma.config" on PostgreSQL. */
  readonly databaseConfigLocation: string;

  /**
   * Reads the database's config from wherever the target records it, whatever contract spaces the database has signed. A database that records none reads as a record whose fields are all `undefined`. See `ControlFamilyInstance.readDatabaseConfig`.
   */
  readDatabaseConfig(driver: SqlControlDriverInstance<TTarget>): Promise<DatabaseConfigRecord>;

  /**
   * Records the database's policies in its config without signing any space, as a run that changes only the policies does.
   */
  recordDatabasePolicies(
    driver: SqlControlDriverInstance<TTarget>,
    policies: DatabasePolicies,
  ): Promise<void>;

  /**
   * Reads the contract signature for `space` from the database, returning
   * `null` if no signature row exists for that space (or if the signature
   * table itself is missing). Implementations are responsible for the
   * dialect-specific existence probe (e.g. Postgres
   * `information_schema.tables` vs SQLite `sqlite_master`) and parameter
   * placeholders.
   *
   * `space` is required so callers cannot accidentally fall through to
   * the app's signature row when reading per-extension signatures.
   *
   * A target whose tables an earlier release left in another form, which a command that changes the database brings up to date, throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` here and in {@link readAllSignatures} and {@link readLedger}, except for the `_prisma` space, whose row no earlier release wrote.
   *
   * @param driver - ControlDriverInstance for executing queries (target-specific)
   * @param space - Contract space id whose signature row to read (e.g. `'app'`)
   * @returns Resolved signature record, or `null` if not yet stamped.
   */
  readSignature(
    driver: SqlControlDriverInstance<TTarget>,
    space: string,
  ): Promise<ContractSignatureRecord | null>;

  /**
   * Reads every signature row from `prisma.signatures` on PostgreSQL (one per
   * contract space) and returns them keyed by `space`. Used by the
   * per-space verifier to detect signature-vs-on-disk drift and orphan
   * signature rows. Returns an empty map when the signature table does not
   * yet exist (fresh database / never-signed project).
   */
  readAllSignatures(
    driver: SqlControlDriverInstance<TTarget>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>>;

  /**
   * Reads the per-migration ledger journal in apply order. When `space` is
   * omitted, returns rows for every space.
   */
  readLedger(
    driver: SqlControlDriverInstance<TTarget>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]>;

  /**
   * Inserts the initial signature row for `space` (`INSERT` only). Fails when a
   * row for that space already exists. Used by `signSpaces()` so concurrent first-time
   * stamps cannot silently overwrite each other. `updated_at` is DB-side
   * (`now()` / `strftime('%Y-%m-%dT%H:%M:%fZ','now')`). Mirrors `MongoControlAdapter.initSignature`.
   */
  insertSignature(
    driver: SqlControlDriverInstance<TTarget>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<void>;

  /**
   * Writes the initial signature row for `space` as an upsert (`INSERT … ON
   * CONFLICT (space) DO UPDATE SET …`), so re-stamping a space overwrites the
   * existing row rather than failing. `updated_at` is stamped with a DB-side
   * time expression (`now()` / `strftime('%Y-%m-%dT%H:%M:%fZ','now')`), never an app-side clock.
   */
  initSignature(
    driver: SqlControlDriverInstance<TTarget>,
    space: string,
    destination: ContractSignatureDestination,
  ): Promise<void>;

  /**
   * Atomically advances the signature row for `space` (compare-and-swap on
   * `core_hash = expectedFrom`). Returns `true` when the swap matched a row,
   * `false` when another process advanced the signature first. `destination.invariants`
   * is written verbatim when supplied (the union/dedupe policy lives upstream)
   * and left untouched when omitted. Mirrors `MongoControlAdapter.updateSignature`.
   */
  updateSignature(
    driver: SqlControlDriverInstance<TTarget>,
    space: string,
    expectedFrom: string,
    destination: ContractSignatureDestination,
  ): Promise<boolean>;

  /**
   * Deletes the signature row of `space` only while its storage hash is `storageHash`. Returns `true` when it deleted the row, `false` when there was none or it held another hash. Callers run it under the signature lock, in the transaction that writes signatures.
   */
  deleteSignature(
    driver: SqlControlDriverInstance<TTarget>,
    space: string,
    storageHash: string,
  ): Promise<boolean>;

  /**
   * Appends a ledger entry for `space`.
   * The SQL ledger table keys rows by an autoincrement id and partitions reads
   * by `space`, so `entry.edgeId` carries no dedicated column; `from` / `to`
   * land in `origin_core_hash` / `destination_core_hash`.
   */
  writeLedgerEntry(
    driver: SqlControlDriverInstance<TTarget>,
    space: string,
    entry: {
      readonly edgeId: string;
      readonly from: string;
      readonly to: string;
      readonly migrationName: string;
      readonly migrationHash: string;
      readonly operations: readonly unknown[];
    },
  ): Promise<void>;

  /**
   * Runs `fn` in one transaction on `driver`: `BEGIN`, then `COMMIT` when `fn` resolves, or `ROLLBACK` and the error rethrown when it throws. The driver must send `BEGIN`, every statement `fn` sends through it and the final `COMMIT` or `ROLLBACK` over one database session; the Postgres and SQLite control drivers each hold one connection.
   */
  withTransaction<T>(driver: SqlControlDriverInstance<TTarget>, fn: () => Promise<T>): Promise<T>;

  /**
   * Inside a transaction `withTransaction` opened, takes the signature lock for `db sign` while it reads and writes signatures. Migration runners take the same lock themselves. The lock covers the signature table, so it is the same for every space. The adapter decides how long the lock lives and releases it no later than when that transaction ends, whether it commits or rolls back. A target that already holds the lock there, through `withTransaction` or {@link holdSignatureLock}, does nothing here.
   */
  lockSignature(driver: SqlControlDriverInstance<TTarget>): Promise<void>;

  /**
   * For a target whose signature lock lives for the session, not the transaction: takes the lock outside any transaction, runs `work`, and releases the lock when `work` ends. `signSpaces` then writes the signatures in a transaction inside `work`. Without it, `signSpaces` takes the lock with {@link lockSignature} inside that transaction.
   */
  holdSignatureLock?<T>(
    driver: SqlControlDriverInstance<TTarget>,
    work: () => Promise<T>,
  ): Promise<T>;

  /**
   * Introspects a database schema and returns the target's schema-IR node.
   *
   * This is a pure schema discovery operation that queries the database catalog
   * and returns the schema structure without type mapping or contract enrichment.
   * Type mapping and enrichment are handled separately by enrichment helpers.
   *
   * The return type is the family-base `SqlSchemaIRNode` so each target returns
   * its own node shape: SQLite returns a flat `SqlSchemaIR`, Postgres returns a
   * `PostgresDatabaseSchemaNode` tree root. Consumers `ensure` the concrete
   * target type before walking it.
   *
   * The result leaves out Prisma's own tables, and the tables another migration tool keeps beside the application's (`isUndeclaredOtherMigrationToolTable`) unless the contract declares a table of that name: on PostgreSQL, in the schema being read; on SQLite, MySQL and MariaDB, whose contracts have one namespace, anywhere in the contract. PostgreSQL also leaves out a table or native enum type an extension owns, such as PostGIS's `spatial_ref_sys`, unless the contract declares one of that name in the schema being read.
   *
   * @param driver - ControlDriverInstance instance for executing queries (target-specific)
   * @param contract - Optional contract for contract-guided introspection (filtering, optimization)
   * @param schema - Schema name to introspect (defaults to 'public')
   * @returns Promise resolving to the live database schema node
   */
  introspect(
    driver: SqlControlDriverInstance<TTarget>,
    contract?: unknown,
    schema?: string,
  ): Promise<SqlSchemaIRNode>;
}

/**
 * A contract store the database keeps: each migration's destination contract, under its storage hash, as Prisma Studio and the Console read it. A target whose adapter provides one declares it on its adapter descriptor (`SqlControlAdapterDescriptor.contractStore`), so the family knows before it creates the adapter. The family stores a migration's contract through it, on the runner's driver, before that migration's ledger row.
 */
export interface SqlContractStore<TTarget extends string = string> {
  /** Stores `contractJson` under `storageHash`; a hash already stored keeps its one copy. */
  storeContract(options: {
    readonly adapter: SqlControlAdapter<TTarget>;
    readonly driver: SqlControlDriverInstance<TTarget>;
    readonly storageHash: string;
    readonly contractJson: unknown;
  }): Promise<void>;

  /** The contract JSON stored under `storageHash`, as stored, or `undefined` when none is. */
  readContract(options: {
    readonly adapter: SqlControlAdapter<TTarget>;
    readonly driver: SqlControlDriverInstance<TTarget>;
    readonly storageHash: string;
  }): Promise<unknown>;
}

/**
 * SQL control adapter descriptor interface.
 * Provides a factory method to create control adapter instances.
 *
 * @template TTarget - The target ID (e.g., 'postgres', 'mysql')
 */
export interface SqlControlAdapterDescriptor<TTarget extends string = string> {
  /**
   * Creates a SQL control adapter instance for control-plane operations.
   *
   * Receives the assembled `ControlStack` so adapters can read aggregated
   * metadata (codec lookup, extension contributions) when materializing.
   */
  create(stack: ControlStack<'sql', TTarget>): SqlControlAdapter<TTarget>;
}

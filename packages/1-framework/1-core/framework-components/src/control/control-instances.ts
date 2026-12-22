import type {
  Contract,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import type {
  AdapterInstance,
  DriverInstance,
  ExtensionInstance,
  FamilyInstance,
  TargetBoundComponentDescriptor,
  TargetInstance,
} from '../shared/framework-components';
import type { MigrationPlanOperation } from './control-migration-types';
import type {
  LeftoverSignature,
  SignSpacesResult,
  SpaceToSign,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from './control-operation-results';
import type { DatabaseConfigRecord } from './database-config';
import type { DatabasePolicies } from './database-policies';
import type { MigrationAccessChange } from './migration-statements';

export interface ControlFamilyInstance<TFamilyId extends string, TSchemaIR>
  extends FamilyInstance<TFamilyId> {
  /**
   * The family seam-of-record for on-disk contract reads. Structurally
   * validates the JSON envelope and hydrates IR-class instances via the
   * per-target ContractSerializer. The single named entry point every
   * CLI on-disk read crosses (TML-2536) — `as Contract` casts in
   * production package sources are a serializer-bypass smell guarded by
   * `pnpm lint:no-contract-cast`.
   */
  deserializeContract(contractJson: unknown): Contract;

  /** The name the database knows the object an operation acts on by. */
  storageNameOf(operation: MigrationPlanOperation): string;

  /**
   * The operations of one recorded migration that change who can read or write data, each by its position in `operations`. Pass one migration's operations at a time: whether an operation changes access can depend on the rest of its migration. Recognised from each operation's structure, never its label. An operation whose effect the family cannot read, such as one its author wrote by hand, is not listed.
   */
  accessChangesOf(operations: readonly MigrationPlanOperation[]): readonly MigrationAccessChange[];

  /** Where the database keeps the contract signatures, as messages name it to the user, such as `prisma.signatures` on PostgreSQL. The control adapter names it. */
  readonly signatureLocation: string;

  /** A phrase that names where the database records its config, for messages that tell the user what to correct or grant access to. The control adapter names it. */
  readonly databaseConfigLocation: string;

  verify(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
    readonly contract: unknown;
    readonly expectedTargetId: string;
    readonly contractPath: string;
    readonly configPath?: string;
  }): Promise<VerifyDatabaseResult>;

  /**
   * Verify a contract against an already-introspected schema.
   *
   * Callers that need to verify against the live database compose
   * {@link introspect} + `verifySchema` directly. The aggregate verifier
   * verifies each member against the full introspected schema and scopes the
   * result to that member's contract space afterwards — it never prunes the
   * schema up front.
   *
   * Synchronous — no I/O. Idempotent.
   */
  verifySchema(options: {
    readonly contract: unknown;
    readonly schema: TSchemaIR;
    readonly strict: boolean;
    readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, string>>;
  }): VerifyDatabaseSchemaResult;

  /**
   * Writes the signature of every space in `spaces` with its contract's hashes. Does not check the schema: callers verify each space first. A space whose signature no longer holds `expected`, when it is read or when it is written, is reported as a conflict and its signature is left as it was. A family whose database can write every signature in one transaction takes the migration runner's signature lock and does so, so a failed write leaves every signature as it was. A family that cannot writes the signatures one by one, so a failed write can leave earlier signatures written; running the command again finishes the job.
   */
  signSpaces(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
    readonly spaces: readonly SpaceToSign[];
    /**
     * The database's policies as the caller read them when it checked the signature. The family compares them with the database's config before it writes any signature, under its lock where it has one, and writes the application space's signature only while it still records them. When they no longer hold it returns a `databasePolicies` conflict for the application space and signs nothing further.
     */
    readonly expectedDatabasePolicies?: DatabasePolicies;
    /**
     * Signatures of spaces the project no longer has. After its writes succeed, and only when it signed every space without a conflict, the family removes each under the same lock, and in the same transaction where it writes them all in one, while it still holds the storage hash given. It never removes the Prisma contract space's signature. A family that writes the signatures one by one has written them before the removal, so a removal that fails does not fail the call: it reports the signatures it left in `signaturesNotRemoved`, with the cause.
     */
    readonly leftoverSignatures?: readonly LeftoverSignature[];
  }): Promise<SignSpacesResult>;

  /**
   * Reads the contract signature for `space` from the database: that space's signature. Read the database's policies with {@link readDatabaseConfig}; a signature does not carry them. Returns
   * `null` if no signature row exists for that space (or if the signature
   * table itself is missing).
   *
   * `space` is required at every call site so the type system surfaces
   * every place that needs to thread the value: callers in app-only
   * paths pass {@link import('./control-spaces').APP_SPACE_ID}
   * (`'app'`); per-extension callers pass the extension's space id.
   * Defaulting at the family-interface level was a silent bug door —
   * it let callers forget to pass `space` and collapse onto the app's
   * signature row.
   *
   * Families whose underlying storage doesn't yet support per-space
   * signatures (Mongo, today) accept `space` for interface conformance and
   * reject any non-`APP_SPACE_ID` value rather than silently ignoring
   * it; see the family-specific implementation for details.
   */
  readSignature(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
    readonly space: string;
  }): Promise<ContractSignatureRecord | null>;

  /**
   * Reads every signature row keyed by `space`, signatures alone, as {@link readSignature} does. Used by the per-space
   * verifier to detect orphan signature rows and signature-vs-on-disk drift.
   * Returns an empty map when the signature table does not yet exist.
   */
  readAllSignatures(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
  }): Promise<ReadonlyMap<string, ContractSignatureRecord>>;

  /**
   * Reads the database's config: the one record of settings for the whole database, whatever contract spaces it has signed. A database that records none reads as a record whose fields are all `undefined`. A read that cannot see all of it fails rather than return a record missing what it could not see.
   */
  readDatabaseConfig(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
  }): Promise<DatabaseConfigRecord>;

  /**
   * Reads the per-migration ledger journal in apply order. When `space` is
   * omitted, returns rows for every space. Returns an empty array when the
   * ledger store does not yet exist or has no matching rows.
   */
  readLedger(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
    readonly space?: string;
  }): Promise<readonly LedgerEntryRecord[]>;

  introspect(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
    readonly contract?: unknown;
  }): Promise<TSchemaIR>;
}

export interface ControlTargetInstance<TFamilyId extends string, TTargetId extends string>
  extends TargetInstance<TFamilyId, TTargetId> {}

export interface ControlAdapterInstance<TFamilyId extends string, TTargetId extends string>
  extends AdapterInstance<TFamilyId, TTargetId> {}

export interface ControlDriverInstance<TFamilyId extends string, TTargetId extends string>
  extends DriverInstance<TFamilyId, TTargetId> {
  close(): Promise<void>;
  /**
   * Name of the database this connection is bound to, when the target names
   * one. `db update` asks the user to type it before applying destructive
   * operations, so it names where the data would be lost.
   */
  databaseName?(): Promise<string | undefined>;
}

export interface ControlExtensionInstance<TFamilyId extends string, TTargetId extends string>
  extends ExtensionInstance<TFamilyId, TTargetId> {}

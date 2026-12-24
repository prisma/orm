import {
  type ColumnDefault,
  type ColumnDefaultLiteralInputValue,
  type ContractSignatureRecord,
  type LedgerEntryRecord,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import {
  errorDatabasePoliciesReadFailed,
  errorLedgerReadFailed,
  rethrowSignatureReadError,
  withLedgerReadErrorHandling,
  withSignatureReadErrorHandling,
} from '@internal/errors/execution';
import {
  type ContractColumn,
  checkSqlDefaultText,
  contractColumns,
  contractTableNamesByNamespace,
  contractViewNamesByNamespace,
  errorPrismaTablesAtEarlierContract,
  errorPrismaTablesMissing,
  isUndeclaredOtherMigrationToolTable,
  type ReadColumnDefault,
  readColumnDefault,
  unlessPrismaContractSpace,
} from '@internal/family-sql/control';
import {
  resolveIntrospectedColumnType,
  type SqlContractStore,
  type SqlControlAdapter,
} from '@internal/family-sql/control-adapter';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import type { CodecRef } from '@internal/framework-components/codec';
import {
  type CodecLookupWithDescriptors,
  codecForRef,
  type DataType,
  type DataTypeLookup,
} from '@internal/framework-components/codec';
import {
  APP_SPACE_ID,
  type ContractSignatureDestination,
  type ContractSignatureInsert,
  type DatabaseConfigRecord,
  type DatabasePolicies,
  type SchemaNodeRef,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import { REFERENTIAL_ACTION_SQL } from '@internal/sql-contract/referential-action-sql';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import type {
  AnyQueryAst,
  ContractCodecRegistry,
  ContractSignatureReadResult,
  DdlColumn,
  DdlTableConstraint,
  FunctionColumnDefault,
  LiteralColumnDefault,
  LoweredStatement,
  LowererContext,
  SqlExecuteRequest,
} from '@internal/sql-relational-core/ast';
import {
  DeleteAst,
  type EncodedLiteralDefault,
  encodeListLiteralDefault,
  encodeLiteralDefault,
  isDdlNode,
  type LiteralDefaultColumn,
  renderOpaqueSql,
} from '@internal/sql-relational-core/ast';
import type { ColumnDescriptor, ExcludedProxy } from '@internal/sql-relational-core/contract-free';
import { type IndexColumn, namingOfLiveName } from '@internal/sql-schema-ir/naming';
import type {
  PrimaryKeyInput,
  ReportedSqlType,
  SqlCheckConstraintIRInput,
  SqlColumnIRInput,
  SqlForeignKeyIRInput,
  SqlIndexIRInput,
  SqlReferentialAction,
  SqlUniqueIRInput,
  SqlViewColumnIRInput,
} from '@internal/sql-schema-ir/types';
import { RelationalSchemaNodeKind, SqlViewIR } from '@internal/sql-schema-ir/types';
import type { PostgresCodecRegistry } from '@internal/target-postgres/codecs';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  PRISMA_TABLES_SCHEMA,
  prismaTableLocation,
  qualifiedPrismaTable,
} from '@internal/target-postgres/contract-free';
import type {
  AddColumnAction,
  AddConstraintAction,
  AlterColumnTypeAction,
  AlterTableActionVisitor,
  AnyAlterTableAction,
  DropDefaultAction,
  PostgresAlterIndexRename,
  PostgresAlterPolicyRename,
  PostgresAlterSchemaRename,
  PostgresAlterTable,
  PostgresAlterTableSetSchema,
  PostgresCreateIndex,
  PostgresCreatePolicy,
  PostgresCreateSchema,
  PostgresCreateTable,
  PostgresCreateType,
  PostgresDdlNode,
  PostgresDisableRowLevelSecurity,
  PostgresDropIndex,
  PostgresDropPolicy,
  PostgresDropSchema,
  PostgresDropType,
  RlsPolicyOperation,
} from '@internal/target-postgres/ddl';
import { withoutDefaultNulls } from '@internal/target-postgres/ddl';
import { readPostgresDefault } from '@internal/target-postgres/default-normalizer';
import { postgresError } from '@internal/target-postgres/errors';
import { parsePostgresListText } from '@internal/target-postgres/list-decoder';
import {
  dataTypeWithoutLength,
  introspectedTypeText,
} from '@internal/target-postgres/native-type-normalizer';
import { POLICY_COMMAND_SQL, policyRoleList } from '@internal/target-postgres/rls-policy-sql';
import { PostgresSchemaNodeKind } from '@internal/target-postgres/schema-node-kinds';
import { readPostgresServerVersionNumber } from '@internal/target-postgres/server-version-number';
import { SIGNATURE_LOCK_KEY, SIGNATURE_LOCK_SQL } from '@internal/target-postgres/signature-lock';
import { quoteIdentifier } from '@internal/target-postgres/sql-identifiers';
import {
  CONTROL_PLANE_LC_MONETARY,
  escapeLiteral,
  inlineLiteral,
} from '@internal/target-postgres/sql-literals';
import {
  PostgresDatabaseSchemaNode,
  PostgresExtensionSchemaNode,
  PostgresNamespaceSchemaNode,
  PostgresNativeEnumSchemaNode,
  PostgresPolicySchemaNode,
  PostgresRoleSchemaNode,
  PostgresTableSchemaNode,
} from '@internal/target-postgres/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isRecord } from '@internal/utils/guards';
import { isStructuredError } from '@internal/utils/structured-error';
import { adapterError } from './adapter-errors';
import { encodeControlQueryParams } from './control-codecs';
import {
  type PrismaTableRead,
  releaseCandidateMarkerExists,
  withReadAdvice,
} from './prisma-table-read';
import { reportedSqlType } from './reported-sql-type';
import {
  config,
  execute,
  ledger,
  ledgerContract,
  ledgerReadShape,
  mergeInvariants,
  NOW,
  PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS,
  prismaTableExists,
  prismaTableHasColumns,
  signatures,
} from './signature-ledger';
import {
  decodePostgresSignatureRow,
  POSTGRES_SIGNATURES_TABLE,
  readPostgresSignature,
  SIGNATURES_READ,
} from './signature-read';
import { renderLoweredSql } from './sql-renderer';
import type { PostgresContract } from './types';

const POSTGRES_CONFIG_TABLE = prismaTableLocation(PRISMA_TABLE_NAMES.config);
/** Where messages say the policies are recorded: named as a table, so nobody reads it as the project's `prisma.config.ts`. */
const POSTGRES_DATABASE_CONFIG_LOCATION = `the table ${POSTGRES_CONFIG_TABLE}`;
const POSTGRES_LEDGER_TABLE = prismaTableLocation(PRISMA_TABLE_NAMES.ledger);

/** The contract store in the table `prisma.contract`, keyed by storage hash. */
export const postgresContractStore: SqlContractStore<'postgres'> = {
  async storeContract({ adapter, driver, storageHash, contractJson }) {
    await execute(
      (query) => adapter.lower(query, { contract: undefined }),
      driver,
      ledgerContract
        .upsert({ core_hash: storageHash, contract_json: contractJson })
        .onConflict(ledgerContract.core_hash)
        .doNothing()
        .build(),
    );
  },

  async readContract({ adapter, driver, storageHash }) {
    if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.contract))) {
      if (await releaseCandidateMarkerExists(driver)()) {
        throw errorPrismaTablesAtEarlierContract(PRISMA_TABLES_LOCATIONS);
      }
      return undefined;
    }
    const rows = await execute(
      (query) => adapter.lower(query, { contract: undefined }),
      driver,
      ledgerContract
        .select(ledgerContract.contract_json)
        .where(ledgerContract.core_hash.eq(storageHash))
        .build(),
    );
    return rows[0]?.['contract_json'];
  },
};

/** Whether the role may read the policies column of `prisma.config`, and whether row-level security filters what it reads there, from the catalogues. */
const CONFIG_ACCESS_SQL = `SELECT pg_catalog.has_column_privilege(c.oid, $3, 'SELECT') AS "readable",
  pg_catalog.row_security_active(c.oid) AS "filtered"
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = $1 AND c.relname = $2`;

const LEDGER_READ: PrismaTableRead = {
  location: POSTGRES_LEDGER_TABLE,
  records: 'the migrations applied to the database',
  refused: (options) =>
    errorLedgerReadFailed({ ...options, ledgerLocation: POSTGRES_LEDGER_TABLE }),
};

function errorConfigUnreadable(
  why: string,
  options: { readonly fix?: string; readonly cause?: unknown } = {},
) {
  return errorDatabasePoliciesReadFailed({
    why,
    databaseConfigLocation: POSTGRES_DATABASE_CONFIG_LOCATION,
    ...ifDefined('fix', options.fix),
    ...ifDefined('cause', options.cause),
  });
}

/** Records the database's policies, in the form the framework stores them, as the one row of `prisma.config`. Its one parameter is that form as JSON text. */
const RECORD_DATABASE_POLICIES_SQL = `INSERT INTO ${qualifiedPrismaTable(PRISMA_TABLE_NAMES.config)} ("policies") VALUES ($1::jsonb)
ON CONFLICT ("id") DO UPDATE SET "policies" = EXCLUDED."policies"`;

/** Refuses a role that would read no row of `prisma.config` while it holds one, so the defaults are never read in place of the policies. Under row-level security a role cannot tell a hidden row from a missing one, so any filtering is refused. */
async function assertPoliciesReadable(driver: SqlControlDriverInstance<'postgres'>): Promise<void> {
  const { rows } = await driver.query<{ readonly readable: boolean; readonly filtered: boolean }>(
    CONFIG_ACCESS_SQL,
    [PRISMA_TABLES_SCHEMA, PRISMA_TABLE_NAMES.config, config.policies.columnName],
  );
  const [access] = rows;
  if (access === undefined) return;
  if (!access.readable) {
    throw errorConfigUnreadable(
      `The role that runs this command may not read ${POSTGRES_DATABASE_CONFIG_LOCATION}, which records the database's policies.`,
      {
        fix: `Grant the role that runs this command SELECT on ${POSTGRES_DATABASE_CONFIG_LOCATION}, or run the command as a role that has it.`,
      },
    );
  }
  if (access.filtered) {
    throw errorConfigUnreadable(
      `Row-level security applies to the role that runs this command on ${POSTGRES_DATABASE_CONFIG_LOCATION}, which records the database's policies, so Prisma cannot tell whether it hides them.`,
      {
        fix: `Run the command as a role that row-level security does not apply to on ${POSTGRES_DATABASE_CONFIG_LOCATION}, such as the table's owner, or disable row-level security on that table.`,
      },
    );
  }
}

type PostgresLedgerRow = {
  readonly space: string;
  readonly migration_name: string;
  readonly migration_hash: string;
  readonly origin_core_hash: string | null;
  readonly destination_core_hash: string;
  readonly operations: unknown;
  readonly created_at: Date | string;
};

/** The catalog facts of the type of a column `a`, joined by {@link REPORTED_TYPE_JOINS}. */
const REPORTED_TYPE_COLUMNS = `format_type(COALESCE(et.oid, t.oid), a.atttypmod) AS reported_text,
           COALESCE(et.typtype, t.typtype) AS reported_typtype,
           tns.nspname AS reported_type_schema,
           COALESCE(et.typname, t.typname) AS reported_type_name,
           quote_ident(tns.nspname) AS reported_type_quoted_schema,
           EXISTS (
             SELECT 1
             FROM pg_catalog.pg_type other
             LEFT JOIN pg_catalog.pg_class other_class ON other_class.oid = other.typrelid
             WHERE other.typname = COALESCE(et.typname, t.typname)
               AND other.oid <> COALESCE(et.oid, t.oid)
               AND (
                 other.typtype = 'b'
                 OR (
                   pg_type_is_visible(other.oid)
                   AND (other.typtype <> 'c' OR other_class.relkind = 'c')
                 )
               )
           ) AS reported_type_name_is_shared`;

const REPORTED_TYPE_JOINS = `JOIN pg_catalog.pg_type t
           ON t.oid = a.atttypid
         LEFT JOIN pg_catalog.pg_type et
           ON et.typarray = t.oid
         JOIN pg_catalog.pg_namespace tns
           ON tns.oid = COALESCE(et.typnamespace, t.typnamespace)`;

interface ReportedTypeRow {
  readonly reported_text: string | null;
  readonly reported_typtype: string;
  readonly reported_type_schema: string;
  readonly reported_type_name: string;
  readonly reported_type_quoted_schema: string;
  readonly reported_type_name_is_shared: boolean;
}

function reportedTypeOfRow(row: ReportedTypeRow): ReportedSqlType | undefined {
  return row.reported_text
    ? reportedSqlType({
        text: row.reported_text,
        typtype: row.reported_typtype,
        schema: row.reported_type_schema,
        name: row.reported_type_name,
        quotedSchema: row.reported_type_quoted_schema,
        nameIsShared: row.reported_type_name_is_shared,
      })
    : undefined;
}

/** What `pg_class.relkind` says a relation is, for the kinds that can have the name of a view. */
const RELATION_KIND_NAMES: Readonly<Record<string, string>> = {
  r: 'table',
  p: 'partitioned table',
  f: 'foreign table',
  S: 'sequence',
  i: 'index',
  I: 'partitioned index',
  c: 'composite type',
};

const VIEW_RELATION_KINDS: ReadonlySet<string> = new Set(['v', 'm']);

/**
 * Postgres control plane adapter for control-plane operations like introspection.
 * Provides target-specific implementations for control-plane domain actions.
 */
export class PostgresControlAdapter implements SqlControlAdapter<'postgres'> {
  readonly familyId = 'sql' as const;
  readonly targetId = 'postgres' as const;
  readonly signatureLocation = POSTGRES_SIGNATURES_TABLE;
  readonly databaseConfigLocation = POSTGRES_DATABASE_CONFIG_LOCATION;

  /** `declaredDataTypes` are the stack's data types in assembly order, which introspection resolves each column's reported type over. */
  constructor(
    private readonly codecRegistry: PostgresCodecRegistry,
    private readonly dataTypeLookup: DataTypeLookup,
    private readonly declaredDataTypes: readonly DataType[],
  ) {}

  /**
   * Lower a SQL query AST into a Postgres-flavored `{ sql, params }` payload.
   *
   * Delegates to the shared `renderLoweredSql` renderer so the control adapter
   * emits byte-identical SQL to `PostgresAdapterImpl.lower()` for the same AST
   * and contract. Used at migration plan/emit time (e.g. by `dataTransform`)
   * without instantiating the runtime adapter.
   */
  lower(ast: AnyQueryAst | PostgresDdlNode, context: LowererContext<unknown>): LoweredStatement {
    if (isDdlNode(ast)) {
      throw adapterError(
        'RUNTIME.DDL_UNSUPPORTED',
        'lower() cannot lower DDL: DDL default literals require inline codec encoding, which is async. Use lowerToExecuteRequest().',
        { meta: { surface: 'control-adapter' } },
      );
    }
    const contract = blindCast<PostgresContract, 'caller must supply a matching PostgresContract'>(
      context.contract,
    );
    return renderLoweredSql(ast, contract, this.codecRegistry, this.dataTypeLookup);
  }

  async renderColumnDefault(column: DdlColumn, table: string): Promise<string> {
    if (column.default === undefined) return '';
    return pgRenderDdlColumnDefault(
      column.default,
      column.type,
      this.codecRegistry,
      column.codecRef,
      {
        table,
        column: column.name,
      },
    );
  }

  /**
   * Lower an AST all the way to a driver-ready statement. For DDL nodes,
   * literal column defaults are formatted as inline SQL with proper quoting and
   * a `::` cast to the column's type. For query ASTs, params are kept as `$N`
   * placeholders; wire values go in `params`. Does NOT call `this.lower()` —
   * independent implementation.
   */
  async lowerToExecuteRequest(
    ast: AnyQueryAst | PostgresDdlNode,
    context?: LowererContext<unknown>,
  ): Promise<SqlExecuteRequest> {
    if (isDdlNode(ast)) {
      return pgRenderDdlExecuteRequest(
        blindCast<PostgresDdlNode, 'isDdlNode guard'>(ast),
        this.codecRegistry,
      );
    }
    const contract = blindCast<PostgresContract, 'Caller must supply matching contract'>(
      context?.contract,
    );
    const lowered = renderLoweredSql(ast, contract, this.codecRegistry, this.dataTypeLookup);
    const codecRegistry = blindCast<
      ContractCodecRegistry,
      'framework CodecRegistry: its descriptors materialise SQL codecs; the framework Codec type erases to BaseCodec at this boundary'
    >(this.codecRegistry);
    const params = await encodeControlQueryParams(lowered, ast, codecRegistry);
    return { sql: lowered.sql, params };
  }

  /**
   * Reads the signature of `space` from `prisma.signatures`. Probes the catalogues for the table first so a fresh database (where the `prisma` schema doesn't yet exist) returns `null` instead of a "relation does not exist" error — some Postgres wire-protocol clients (e.g. PGlite's TCP proxy) don't fully recover from extended-protocol parse errors, so we probe before reading. A role that may not read the table is told so, not that the database is unsigned.
   */
  async readSignature(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
  ): Promise<ContractSignatureRecord | null> {
    const result = await this.readSignatureDiscriminated(driver, space);
    if (result.kind === 'earlier-contract')
      throw errorPrismaTablesAtEarlierContract(PRISMA_TABLES_LOCATIONS);
    return result.kind === 'present' ? result.record : null;
  }

  async readSignatureDiscriminated(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
  ): Promise<ContractSignatureReadResult> {
    return readPostgresSignature(
      driver,
      (query) => this.lower(query, { contract: undefined }),
      space,
    );
  }

  /**
   * Reads the database's config from the one row of `prisma.config`, whatever `prisma.signatures` holds. A database without the table, or without its policies column, records no policies, unless a release candidate of Prisma 8 left the tables in its own schema, which a command that changes the database brings up to date first. A role that may not read the table, or that row-level security applies to there, gets `CONTRACT.DATABASE_POLICIES_READ_FAILED`, so it never reads the defaults in place of the policies.
   */
  async readDatabaseConfig(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<DatabaseConfigRecord> {
    try {
      return await this.readDatabaseConfigResult(driver);
    } catch (error) {
      if (isStructuredError(error)) throw error;
      throw errorConfigUnreadable(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
  }

  private async readDatabaseConfigResult(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<DatabaseConfigRecord> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (
      !(await prismaTableHasColumns(driver, PRISMA_TABLE_NAMES.config, [
        config.policies.columnName,
      ]))
    ) {
      if (await unlessPrismaContractSpace(undefined, releaseCandidateMarkerExists(driver))) {
        throw errorPrismaTablesAtEarlierContract(PRISMA_TABLES_LOCATIONS);
      }
      return { policies: undefined };
    }
    await assertPoliciesReadable(driver);
    const [row] = await execute(lower, driver, config.select(config.policies).build());
    return { policies: row?.['policies'] };
  }

  /**
   * Reads every row from `prisma.signatures` and returns them keyed
   * by `space`. Mirrors the existence probe in {@link readSignature}: a
   * fresh database without the `prisma` schema returns an empty
   * map rather than raising "relation does not exist".
   */
  async readAllSignatures(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    const signatureContext = { space: APP_SPACE_ID, signatureLocation: POSTGRES_SIGNATURES_TABLE };
    return withSignatureReadErrorHandling(
      () =>
        withReadAdvice(SIGNATURES_READ, () => this.readAllSignaturesResult(driver), APP_SPACE_ID),
      signatureContext,
    );
  }

  private async readAllSignaturesResult(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
      if (await unlessPrismaContractSpace(undefined, releaseCandidateMarkerExists(driver))) {
        throw errorPrismaTablesAtEarlierContract(PRISMA_TABLES_LOCATIONS);
      }
      return new Map();
    }

    const rawRows = await execute(
      lower,
      driver,
      signatures.select(...PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS).build(),
    );
    const rows = blindCast<
      ReadonlyArray<{ space: string } & Record<string, unknown>>,
      'Driver returns rows shaped by SELECT'
    >(rawRows);

    const out = new Map<string, ContractSignatureRecord>();
    for (const row of rows) {
      try {
        const decodedRow = decodePostgresSignatureRow(row, row.space);
        out.set(row.space, parseContractSignatureRow(decodedRow));
      } catch (error) {
        rethrowSignatureReadError(error, {
          space: row.space,
          signatureLocation: POSTGRES_SIGNATURES_TABLE,
        });
      }
    }
    return out;
  }

  /**
   * Reads per-migration ledger rows from `prisma.ledger` in apply order. Probes the catalogues for the table first so a fresh database without the ledger table returns `[]` instead of raising "relation does not exist"; a role that may not read the table gets `CONTRACT.LEDGER_READ_FAILED`, whose advice names `prisma.ledger` and the grant the role needs.
   */
  async readLedger(
    driver: SqlControlDriverInstance<'postgres'>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]> {
    return withLedgerReadErrorHandling(
      () => withReadAdvice(LEDGER_READ, () => this.readLedgerResult(driver, space), space),
      { space, ledgerLocation: POSTGRES_LEDGER_TABLE },
    );
  }

  private async readLedgerResult(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string | undefined,
  ): Promise<readonly LedgerEntryRecord[]> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.ledger))) {
      if (await unlessPrismaContractSpace(space, releaseCandidateMarkerExists(driver))) {
        throw errorPrismaTablesAtEarlierContract(PRISMA_TABLES_LOCATIONS);
      }
      return [];
    }

    const base = ledgerReadShape.select(
      ledgerReadShape.space,
      ledgerReadShape.migration_name,
      ledgerReadShape.migration_hash,
      ledgerReadShape.origin_core_hash,
      ledgerReadShape.destination_core_hash,
      ledgerReadShape.operations,
      ledgerReadShape.created_at,
    );
    const filtered = space !== undefined ? base.where(ledgerReadShape.space.eq(space)) : base;
    const rawRows = await execute(lower, driver, filtered.orderBy(ledgerReadShape.id).build());
    const rows = blindCast<readonly PostgresLedgerRow[], 'Driver returns rows shaped by SELECT'>(
      rawRows,
    );

    return rows.map((row) => {
      const appliedAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
      return {
        space: row.space,
        migrationName: row.migration_name,
        migrationHash: row.migration_hash,
        from: ledgerOriginFromStored(row.origin_core_hash),
        to: row.destination_core_hash,
        appliedAt,
        operationCount: Array.isArray(row.operations) ? row.operations.length : 0,
      };
    });
  }

  /**
   * Stamps the initial signature row for `space` via the shared contract-free DML
   * builder, lowered through {@link lower} and executed on the driver. See the
   * `SqlControlAdapter.initSignature` contract.
   */
  async insertSignature(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<void> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
      throw errorPrismaTablesMissing({
        missing: [prismaTableLocation(PRISMA_TABLE_NAMES.signatures)],
        locations: PRISMA_TABLES_LOCATIONS,
        signatureLocation: this.signatureLocation,
      });
    }
    await execute(
      lower,
      driver,
      signatures
        .insert({
          space,
          core_hash: destination.storageHash,
          profile_hash: destination.profileHash,
          signed_at: NOW,
          invariants: destination.invariants ?? [],
        })
        .build(),
    );
  }

  async initSignature(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
    destination: ContractSignatureDestination,
  ): Promise<void> {
    await execute(
      (query) => this.lower(query, { contract: undefined }),
      driver,
      signatures
        .upsert({
          space,
          core_hash: destination.storageHash,
          profile_hash: destination.profileHash,
          signed_at: NOW,
          invariants: destination.invariants ?? [],
        })
        .onConflict(signatures.space)
        .doUpdate((excluded: ExcludedProxy<ContractSignatureUpsertSchema>) => ({
          core_hash: excluded.core_hash,
          profile_hash: excluded.profile_hash,
          signed_at: NOW,
          invariants: excluded.invariants,
        }))
        .build(),
    );
    if (destination.databasePolicies !== undefined) {
      await this.recordDatabasePolicies(driver, destination.databasePolicies);
    }
  }

  /**
   * Compare-and-swap advance of the signature row for `space`. See the
   * `SqlControlAdapter.updateSignature` contract.
   */
  async updateSignature(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
    expectedFrom: string,
    destination: ContractSignatureDestination,
  ): Promise<boolean> {
    const currentInvariants =
      destination.invariants === undefined
        ? []
        : ((await this.readSignature(driver, space))?.invariants ?? []);
    const mergedInvariants =
      destination.invariants === undefined
        ? undefined
        : mergeInvariants(currentInvariants, destination.invariants);

    const query = signatures
      .update()
      .set({
        core_hash: destination.storageHash,
        profile_hash: destination.profileHash,
        signed_at: NOW,
        ...ifDefined('invariants', mergedInvariants),
      })
      .where(signatures.space.eq(space).and(signatures.core_hash.eq(expectedFrom)))
      .returning(signatures.space)
      .build();

    const rows = await execute((q) => this.lower(q, { contract: undefined }), driver, query);
    if (rows.length === 0) return false;
    if (destination.databasePolicies !== undefined) {
      await this.recordDatabasePolicies(driver, destination.databasePolicies);
    }
    return true;
  }

  async deleteSignature(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
    storageHash: string,
  ): Promise<boolean> {
    const query = DeleteAst.from(signatures.source)
      .withWhere(signatures.space.eq(space).and(signatures.core_hash.eq(storageHash)).ast)
      .withReturning([signatures.space.toProjectionItem()]);
    const rows = await execute((q) => this.lower(q, { contract: undefined }), driver, query);
    return rows.length > 0;
  }

  /** The database's policies are the one row of `prisma.config`. The signature writes call this beside the application space's signature, in the same transaction, and the runner calls it for a run that changes only the policies. It is the only code outside the migrations of the `_prisma` contract space that writes the table. */
  async recordDatabasePolicies(
    driver: SqlControlDriverInstance<'postgres'>,
    policies: DatabasePolicies,
  ): Promise<void> {
    await driver.query(RECORD_DATABASE_POLICIES_SQL, [
      JSON.stringify(storedDatabasePolicies(policies)),
    ]);
  }

  async withTransaction<T>(
    driver: SqlControlDriverInstance<'postgres'>,
    fn: () => Promise<T>,
  ): Promise<T> {
    await driver.query('BEGIN');
    let result: T;
    try {
      result = await fn();
    } catch (error) {
      try {
        await driver.query('ROLLBACK');
      } catch (rollbackError) {
        if (error instanceof Error && error.cause === undefined) {
          error.cause = rollbackError;
        }
      }
      throw error;
    }
    await driver.query('COMMIT');
    return result;
  }

  async lockSignature(driver: SqlControlDriverInstance<'postgres'>): Promise<void> {
    await driver.query(SIGNATURE_LOCK_SQL, [SIGNATURE_LOCK_KEY]);
  }

  /** Appends a ledger entry for `space`. See the `SqlControlAdapter.writeLedgerEntry` contract. */
  async writeLedgerEntry(
    driver: SqlControlDriverInstance<'postgres'>,
    space: string,
    entry: {
      readonly edgeId: string;
      readonly from: string;
      readonly to: string;
      readonly migrationName: string;
      readonly migrationHash: string;
      readonly operations: readonly unknown[];
    },
  ): Promise<void> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    await execute(
      lower,
      driver,
      ledger
        .insert({
          space,
          migration_name: entry.migrationName,
          migration_hash: entry.migrationHash,
          origin_core_hash: entry.from,
          destination_core_hash: entry.to,
          operations: entry.operations,
        })
        .build(),
    );
  }

  /**
   * Introspects a Postgres database schema and returns a raw SqlSchemaIR.
   *
   * This is a pure schema discovery operation that queries the Postgres catalog
   * and returns the schema structure without type mapping or contract enrichment.
   * Type mapping and enrichment are handled separately by enrichment helpers.
   *
   * When `contract` is provided and its storage declares more than one
   * namespace (or any explicit bound namespace), the adapter walks every
   * declared namespace and merges the per-schema introspection results
   * into a single `SqlSchemaIR`. `UNBOUND_NAMESPACE_ID` resolves to the
   * connection's `current_schema()` so late-bound tables follow the
   * runtime `search_path`. When no contract is passed, the adapter falls
   * back to introspecting the single `schema` argument (defaulting to
   * `'public'`).
   *
   * Uses batched queries to minimize database round trips (6 queries per
   * schema walked).
   *
   * @param driver - SqlControlDriverInstance<'postgres'> instance for executing queries
   * @param contract - Optional contract for contract-guided introspection (multi-namespace walk, filtering)
   * @param schema - Schema name to introspect when no contract is provided (defaults to 'public')
   * @returns Promise resolving to SqlSchemaIR representing the live database schema
   */
  async introspect(
    driver: SqlControlDriverInstance<'postgres'>,
    contract?: unknown,
    schema = 'public',
  ): Promise<PostgresDatabaseSchemaNode> {
    return readWithDefaultOutputSettings(driver, async () => {
      const declaredTables = contractTableNamesByNamespace(contract);
      const declaredTablesBySchema =
        declaredTables.size > 0
          ? await this.resolveNamespaceSchemas(driver, declaredTables, contract)
          : new Map([
              [
                schema,
                {
                  tables: new Set<string>(),
                  views: new Set<string>(),
                  enums: new Set<string>(),
                  namespaceIds: [],
                },
              ],
            ]);
      const contractColumnsOf = contractColumns(contract);

      // Walk schemas sequentially: every introspectSchema call shares the one
      // control connection, so a parallel walk only serialises behind the wire
      // protocol and trips pg's "already executing a query" deprecation.
      const namespaces: Record<string, PostgresNamespaceSchemaNode> = {};
      for (const [resolved, declaredHere] of declaredTablesBySchema) {
        const namespace = await this.introspectSchema(
          driver,
          resolved,
          declaredHere,
          (table, column) => contractColumnsOf.columnOf(declaredHere.namespaceIds, table, column),
        );
        defineOwn(namespaces, resolved, namespace);
      }

      const roles = await this.introspectRoles(driver);
      const extensions = await this.introspectExtensions(driver);
      const existingSchemas = await this.listExistingSchemas(driver);
      const serverVersionNumber = await readPostgresServerVersionNumber(driver);
      return new PostgresDatabaseSchemaNode({
        namespaces,
        roles,
        extensions,
        existingSchemas,
        serverVersionNumber,
      });
    });
  }

  /**
   * Reads cluster-scoped database roles. Roles are not schema-qualified, so
   * this is queried once for the whole database rather than per namespace.
   */
  private async introspectRoles(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<readonly PostgresRoleSchemaNode[]> {
    const rolesResult = await driver.query<{ rolname: string }>(
      `SELECT rolname
       FROM pg_catalog.pg_roles
       WHERE rolname NOT LIKE 'pg_%'
         AND rolname != 'postgres'
       ORDER BY rolname`,
    );
    return rolesResult.rows.map(
      (row) => new PostgresRoleSchemaNode({ name: row.rolname, namespaceId: UNBOUND_NAMESPACE_ID }),
    );
  }

  /** Reads every installed extension with the schema that holds its objects and the connection's search path, which locates an extension the contract declares in the unbound namespace. */
  private async introspectExtensions(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<readonly PostgresExtensionSchemaNode[]> {
    const result = await driver.query<{ extname: string; nspname: string }>(
      `SELECT e.extname, n.nspname
       FROM pg_catalog.pg_extension e
       JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
       ORDER BY e.extname`,
    );
    const searchPath = await this.readSearchPath(driver);
    return result.rows.map(
      (row) =>
        new PostgresExtensionSchemaNode({
          name: row.extname,
          location: { kind: 'installed', schemaName: row.nspname, searchPath },
          control: undefined,
        }),
    );
  }

  /** The schemas the connection resolves unqualified names in, in order, including the implicit `pg_catalog`. */
  private async readSearchPath(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<readonly string[]> {
    const result = await driver.query<{ schema_name: string }>(
      `SELECT s.schema_name
       FROM pg_catalog.unnest(pg_catalog.current_schemas(true)) WITH ORDINALITY AS s(schema_name, position)
       ORDER BY s.position`,
    );
    return result.rows.map((row) => row.schema_name);
  }

  /**
   * Lists every non-system schema present in the connected database.
   * The introspection consumer (`verifyPostgresNamespacePresence`)
   * treats the result as the authoritative ground truth — declared
   * namespaces whose `ddlSchemaName` is missing from this list become
   * `missing_schema` issues, and the planner emits the matching
   * `CREATE SCHEMA` before table DDL.
   */
  private async listExistingSchemas(
    driver: SqlControlDriverInstance<'postgres'>,
  ): Promise<readonly string[]> {
    const result = await driver.query<{ nspname: string }>(
      `SELECT nspname
       FROM pg_catalog.pg_namespace
       WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
         AND nspname NOT LIKE 'pg_temp_%'
         AND nspname NOT LIKE 'pg_toast_temp_%'
       ORDER BY nspname`,
    );
    return result.rows.map((row) => row.nspname);
  }

  /**
   * Reads a column's reported default: a function or SQL NULL as itself, and a literal with the column's codec, when the contract declares the column. A literal of a column the contract does not declare keeps only its raw text. When the contract's default is an expression that writes a literal, the codec reads that literal too, for the diff to compare the two values.
   */
  private async readReportedDefault(
    rawDefault: string,
    many: boolean,
    column: ContractColumn | undefined,
  ): Promise<ReadDefault> {
    const reported = readPostgresDefault(rawDefault, many);
    if (reported.kind === 'function') return { resolvedDefault: reported };
    if (reported.kind === 'null') return { resolvedDefault: { kind: 'literal', value: null } };
    const codec =
      column === undefined ? undefined : codecForRef(this.codecRegistry, column.codecRef);
    if (codec === undefined) return {};
    const expression = column?.defaultExpression;
    const written = expression === undefined ? undefined : readPostgresDefault(expression, many);
    return readColumnDefault(
      codec,
      { literal: reported.literal, raw: rawDefault },
      expression !== undefined && written?.kind === 'literal'
        ? { literal: written.literal, expression }
        : undefined,
    );
  }

  private async resolveNamespaceSchemas(
    driver: SqlControlDriverInstance<'postgres'>,
    declaredTables: ReadonlyMap<string, readonly string[]>,
    contract: unknown,
  ): Promise<ReadonlyMap<string, DeclaredInSchema>> {
    const bySchema = new Map<string, { tables: Set<string>; namespaceIds: string[] }>();
    for (const [id, tableNames] of declaredTables) {
      const resolved = id === UNBOUND_NAMESPACE_ID ? await this.currentSchema(driver) : id;
      const declared = bySchema.get(resolved) ?? { tables: new Set<string>(), namespaceIds: [] };
      for (const name of tableNames) declared.tables.add(name);
      declared.namespaceIds.push(id);
      bySchema.set(resolved, declared);
    }
    const declaredViews = contractViewNamesByNamespace(contract);
    return new Map(
      [...bySchema].map(([resolved, declared]) => [
        resolved,
        {
          ...declared,
          views: new Set(declared.namespaceIds.flatMap((id) => declaredViews.get(id) ?? [])),
          enums: contractNativeEnumTypeNames(contract, declared.namespaceIds),
        },
      ]),
    );
  }

  private async currentSchema(driver: SqlControlDriverInstance<'postgres'>): Promise<string> {
    const { rows } = await driver.query<{ current_schema: string }>(
      'SELECT current_schema() AS current_schema',
    );
    return rows[0]?.current_schema ?? 'public';
  }

  /**
   * Introspects a single Postgres schema and returns the namespace node for
   * that schema (its tables, their policies, and its native enum type names),
   * alongside the cluster-scoped Postgres version. Used by `introspect` as
   * the per-namespace walk.
   */
  private async introspectSchema(
    driver: SqlControlDriverInstance<'postgres'>,
    schema: string,
    declared: DeclaredInSchema,
    contractColumnOf: (table: string, column: string) => ContractColumn | undefined,
  ): Promise<PostgresNamespaceSchemaNode> {
    // Issue the schema-wide queries one at a time. A single control connection
    // serialises queries anyway, so Promise.all buys no parallelism here and
    // makes pg emit a "client is already executing a query" deprecation. One
    // schema-wide query per relation kind keeps this to 7 round-trips, not 6T+1.
    // Query all tables
    const tablesResult = await driver.query<{ table_name: string; extension_owned: boolean }>(
      `SELECT t.table_name,
           EXISTS (
             SELECT 1
             FROM pg_catalog.pg_depend d
             JOIN pg_catalog.pg_class c ON c.oid = d.objid
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE d.classid = 'pg_catalog.pg_class'::regclass
               AND d.refclassid = 'pg_catalog.pg_extension'::regclass
               AND d.deptype = 'e'
               AND n.nspname = t.table_schema
               AND c.relname = t.table_name
           ) AS extension_owned
         FROM information_schema.tables t
         WHERE t.table_schema = $1
           AND t.table_type = 'BASE TABLE'
         ORDER BY t.table_name`,
      [schema],
    );
    // Query all columns for all tables in schema
    const columnsResult = await driver.query<
      {
        table_name: string;
        column_name: string;
        data_type: string;
        udt_name: string;
        is_nullable: string;
        character_maximum_length: number | null;
        numeric_precision: number | null;
        numeric_scale: number | null;
        column_default: string | null;
        formatted_type: string | null;
        attidentity: string;
      } & ReportedTypeRow
    >(
      `SELECT
           c.table_name,
           column_name,
           data_type,
           udt_name,
           is_nullable,
           character_maximum_length,
           numeric_precision,
           numeric_scale,
           column_default,
           format_type(a.atttypid, a.atttypmod) AS formatted_type,
           a.attidentity,
           ${REPORTED_TYPE_COLUMNS}
         FROM information_schema.columns c
         JOIN pg_catalog.pg_class cl
           ON cl.relname = c.table_name
         JOIN pg_catalog.pg_namespace ns
           ON ns.nspname = c.table_schema
           AND ns.oid = cl.relnamespace
         JOIN pg_catalog.pg_attribute a
           ON a.attrelid = cl.oid
           AND a.attname = c.column_name
           AND a.attnum > 0
           AND NOT a.attisdropped
         ${REPORTED_TYPE_JOINS}
         WHERE c.table_schema = $1
         ORDER BY c.table_name, c.ordinal_position`,
      [schema],
    );
    // Query all primary keys for all tables in schema. Reads pg_catalog, not
    // information_schema: `information_schema.table_constraints` hides
    // constraints on tables where the connecting role's only privilege is
    // SELECT (its filter grants visibility for INSERT/UPDATE/DELETE/TRUNCATE/
    // REFERENCES/TRIGGER — not SELECT), so a SELECT-only table introspects
    // with all its columns but zero constraints and verify reports every
    // declared constraint as missing. pg_catalog is not privilege-filtered.
    const pkResult = await driver.query<{
      table_name: string;
      constraint_name: string;
      column_name: string;
      ordinal_position: number;
    }>(
      `SELECT
           cl.relname AS table_name,
           con.conname AS constraint_name,
           a.attname AS column_name,
           k.ord AS ordinal_position
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid
         JOIN pg_catalog.pg_namespace ns ON ns.oid = cl.relnamespace
         JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
         JOIN pg_catalog.pg_attribute a
           ON a.attrelid = con.conrelid
           AND a.attnum = k.attnum
         WHERE ns.nspname = $1
           AND con.contype = 'p'
         ORDER BY cl.relname, k.ord`,
      [schema],
    );
    // Query all foreign keys for all tables in schema, including referential
    // actions. Reads pg_catalog only (see the primary-key query above for why
    // information_schema is unusable here); `unnest(conkey) WITH ORDINALITY`
    // pairs source and referenced columns positionally, so composite FKs
    // round-trip in declared order. The referential-action CASEs mirror
    // pg_constraint's confdeltype/confupdtype encoding and produce the same
    // rule strings information_schema.referential_constraints reports.
    const fkResult = await driver.query<{
      table_name: string;
      constraint_name: string;
      column_name: string;
      ordinal_position: number;
      referenced_table_schema: string;
      referenced_table_name: string;
      referenced_column_name: string;
      delete_rule: string;
      update_rule: string;
    }>(
      `SELECT
           cl.relname AS table_name,
           con.conname AS constraint_name,
           a.attname AS column_name,
           k.ord AS ordinal_position,
           ref_ns.nspname AS referenced_table_schema,
           ref_cl.relname AS referenced_table_name,
           ref_att.attname AS referenced_column_name,
           CASE con.confdeltype
             WHEN 'a' THEN 'NO ACTION'
             WHEN 'r' THEN 'RESTRICT'
             WHEN 'c' THEN 'CASCADE'
             WHEN 'n' THEN 'SET NULL'
             WHEN 'd' THEN 'SET DEFAULT'
           END AS delete_rule,
           CASE con.confupdtype
             WHEN 'a' THEN 'NO ACTION'
             WHEN 'r' THEN 'RESTRICT'
             WHEN 'c' THEN 'CASCADE'
             WHEN 'n' THEN 'SET NULL'
             WHEN 'd' THEN 'SET DEFAULT'
           END AS update_rule
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid
         JOIN pg_catalog.pg_namespace ns ON ns.oid = cl.relnamespace
         JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
         JOIN pg_catalog.pg_attribute a
           ON a.attrelid = con.conrelid
           AND a.attnum = k.attnum
         JOIN pg_catalog.pg_class ref_cl
           ON ref_cl.oid = con.confrelid
         JOIN pg_catalog.pg_namespace ref_ns
           ON ref_ns.oid = ref_cl.relnamespace
         JOIN pg_catalog.pg_attribute ref_att
           ON ref_att.attrelid = con.confrelid
           AND ref_att.attnum = con.confkey[k.ord]
         WHERE ns.nspname = $1
           AND con.contype = 'f'
         ORDER BY cl.relname, con.conname, k.ord`,
      [schema],
    );
    // Query all unique constraints for all tables in schema (excluding PKs).
    // Reads pg_catalog (see the primary-key query above).
    const uniqueResult = await driver.query<{
      table_name: string;
      constraint_name: string;
      column_name: string;
      ordinal_position: number;
    }>(
      `SELECT
           cl.relname AS table_name,
           con.conname AS constraint_name,
           a.attname AS column_name,
           k.ord AS ordinal_position
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid
         JOIN pg_catalog.pg_namespace ns ON ns.oid = cl.relnamespace
         JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
         JOIN pg_catalog.pg_attribute a
           ON a.attrelid = con.conrelid
           AND a.attnum = k.attnum
         WHERE ns.nspname = $1
           AND con.contype = 'u'
         ORDER BY cl.relname, con.conname, k.ord`,
      [schema],
    );
    // Query all indexes for all tables in schema (excluding constraints).
    // `index_position` is the column's position within the index (1-based),
    // derived from `pg_index.indkey` so composite indexes round-trip with
    // their declared column order intact.
    const indexResult = await driver.query<{
      tablename: string;
      indexname: string;
      indisunique: boolean;
      where_predicate: string | null;
      attname: string | null;
      element_def: string | null;
      index_position: number;
      indoption: number;
      amname: string | null;
      // `pg_index.reloptions` is raw Postgres array text, not a JS array.
      reloptions: string | null;
    }>(
      // `ix.indkey` is an int2vector of column numbers in the order the
      // columns appear in the index definition. Unnest it WITH ORDINALITY
      // so each (index, column) row carries its position in the index,
      // then ORDER BY that position. Without this the rows come back in
      // table-column order (`a.attnum`), which silently shuffles the
      // columns of any composite index whose index order differs from
      // the table order — verification compares against the contract
      // with order-sensitive equality and reports a spurious
      // `index_mismatch`.
      //
      // `element_def` is the per-position element text as Postgres reprints
      // it (`pg_get_indexdef` with pretty-printing); an expression element
      // has attnum 0 so its `attname` is null and the element text is the
      // only faithful capture. A mixed index (columns + expressions) carries
      // the WHOLE element list as one opaque string, so the reprint must
      // fire for every position of an expression-carrying index — the CASE
      // bounds the per-element catalog reconstruction to those indexes,
      // which keeps pure-column schemas free of the reprint cost.
      // `where_predicate` is the reprinted partial-index predicate, null
      // for total indexes.
      `SELECT
           i.tablename,
           i.indexname,
           ix.indisunique,
           pg_get_expr(ix.indpred, ix.indrelid) AS where_predicate,
           a.attname,
           CASE WHEN 0 = ANY(ix.indkey::int[]) THEN pg_get_indexdef(ix.indexrelid, k.ord::int, true) END AS element_def,
           k.ord AS index_position,
           COALESCE(NULLIF(split_part(ix.indoption::text, ' ', k.ord::int), '')::int, 0) AS indoption,
           am.amname,
           ic.reloptions
         FROM pg_indexes i
         JOIN pg_class ic ON ic.relname = i.indexname
         JOIN pg_namespace ins ON ins.oid = ic.relnamespace AND ins.nspname = $1
         JOIN pg_index ix ON ix.indexrelid = ic.oid
         JOIN pg_am am ON am.oid = ic.relam
         JOIN pg_class t ON t.oid = ix.indrelid
         JOIN pg_namespace tn ON tn.oid = t.relnamespace AND tn.nspname = $1
         JOIN LATERAL unnest(ix.indkey::int[]) WITH ORDINALITY AS k(attnum, ord) ON true
         LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum AND a.attnum > 0
         WHERE i.schemaname = $1
           AND NOT EXISTS (
             SELECT 1
             FROM pg_catalog.pg_constraint con
             WHERE con.conindid = ic.oid
               AND con.contype IN ('p', 'u', 'x')
           )
         ORDER BY i.tablename, i.indexname, k.ord`,
      [schema],
    );
    // Every check constraint on a relation in this schema, captured opaquely.
    //
    // `pg_get_expr(c.conbin, c.conrelid)` yields the bare predicate — no
    // `CHECK (…)` wrapper and no `NOT VALID` / `NO INHERIT` suffix, since those
    // qualify the constraint rather than the expression. The body is stored
    // verbatim and never parsed: Postgres reprints predicates in its own
    // normalized form (a `varchar` membership test comes back as
    // `((col)::text = ANY ((ARRAY[…])::text[]))`), so any structured reading of
    // it would drift against the authored text.
    //
    // `c.conislocal` keeps one row per constraint: a partition or inheriting
    // child carries a non-local copy of its parent's constraint, which would
    // otherwise surface as a second node. `c.conrelid <> 0` excludes domain
    // constraints, which are `contype = 'c'` but belong to a type rather than a
    // relation — previously excluded only as a side effect of the pg_class join.
    const checkResult = await driver.query<{
      table_name: string;
      constraint_name: string;
      check_expression: string;
    }>(
      `SELECT
           cl.relname AS table_name,
           c.conname AS constraint_name,
           pg_get_expr(c.conbin, c.conrelid) AS check_expression
         FROM pg_catalog.pg_constraint c
         JOIN pg_catalog.pg_class cl ON cl.oid = c.conrelid
         JOIN pg_catalog.pg_namespace ns ON ns.oid = cl.relnamespace
         WHERE ns.nspname = $1
           AND c.contype = 'c'
           AND c.conislocal
           AND c.conrelid <> 0
         ORDER BY cl.relname, c.conname`,
      [schema],
    );

    // Group results by table name for efficient lookup
    const columnsByTable = groupBy(columnsResult.rows, 'table_name');
    const pksByTable = groupBy(pkResult.rows, 'table_name');
    const fksByTable = groupBy(fkResult.rows, 'table_name');
    const uniquesByTable = groupBy(uniqueResult.rows, 'table_name');
    const indexesByTable = groupBy(indexResult.rows, 'tablename');
    const checksByTable = groupBy(checkResult.rows, 'table_name');

    // Get set of PK constraint names per table (to exclude from uniques)
    const pkConstraintsByTable = new Map<string, Set<string>>();
    for (const row of pkResult.rows) {
      let constraints = pkConstraintsByTable.get(row.table_name);
      if (!constraints) {
        constraints = new Set();
        pkConstraintsByTable.set(row.table_name, constraints);
      }
      constraints.add(row.constraint_name);
    }

    const tableInputs: Record<
      string,
      {
        name: string;
        columns: Record<string, SqlColumnIRInput>;
        primaryKey?: PrimaryKeyInput;
        foreignKeys: readonly SqlForeignKeyIRInput[];
        uniques: readonly SqlUniqueIRInput[];
        indexes: readonly SqlIndexIRInput[];
        checks?: SqlCheckConstraintIRInput[];
      }
    > = {};

    for (const tableRow of tablesResult.rows) {
      const tableName = tableRow.table_name;

      // Process columns for this table
      const columns: Record<string, SqlColumnIRInput> = {};
      for (const colRow of columnsByTable.get(tableName) ?? []) {
        const reportedType = reportedTypeOfRow(colRow);
        const { typeText, many } = introspectedTypeText({
          formattedType: colRow.formatted_type,
          informationSchemaType: colRow.data_type,
          udtName: colRow.udt_name,
          characterMaximumLength: colRow.character_maximum_length,
          numericPrecision: colRow.numeric_precision,
          numericScale: colRow.numeric_scale,
          ...(reportedType?.kind === 'enum'
            ? { enumType: { schema: colRow.reported_type_schema, name: colRow.reported_type_name } }
            : {}),
        });
        const rawDefault = colRow.column_default ?? undefined;
        // `GENERATED ALWAYS AS IDENTITY` ('a') and `GENERATED BY DEFAULT AS
        // IDENTITY` ('d') both report a NULL column_default — Postgres tracks
        // generation via attidentity, not a default expression — so neither
        // variant is visible in `rawDefault` at all. The contract has no
        // syntax to distinguish the two, so both resolve directly to the same
        // `autoincrement()` a `serial` column's `nextval(...)` default
        // already maps to. This is the only place identity is recognized —
        // there is no `SqlColumnIR.identity` field; every consumer compares
        // `resolvedDefault` instead.
        const isIdentityColumn = colRow.attidentity === 'a' || colRow.attidentity === 'd';
        const readDefault: ReadDefault = isIdentityColumn
          ? { resolvedDefault: { kind: 'function', expression: 'autoincrement()' } }
          : rawDefault !== undefined
            ? await this.readReportedDefault(
                rawDefault,
                many === true,
                contractColumnOf(tableName, colRow.column_name),
              )
            : {};
        defineOwn(columns, colRow.column_name, {
          name: colRow.column_name,
          typeText,
          nullable: colRow.is_nullable === 'YES',
          ...ifDefined('default', rawDefault),
          ...ifDefined('many', many),
          ...readDefault,
          ...ifDefined('reportedType', reportedType),
          ...(reportedType === undefined
            ? {}
            : resolveIntrospectedColumnType(reportedType, this.declaredDataTypes)),
        });
      }

      // Process primary key
      const pkRows = [...(pksByTable.get(tableName) ?? [])];
      const primaryKeyColumns = pkRows
        .sort((a, b) => a.ordinal_position - b.ordinal_position)
        .map((row) => row.column_name);
      const primaryKey: PrimaryKeyInput | undefined =
        primaryKeyColumns.length > 0
          ? {
              columns: primaryKeyColumns,
              ...(pkRows[0]?.constraint_name ? { name: pkRows[0].constraint_name } : {}),
              dependsOn: postgresColumnDependsOn(schema, tableName, primaryKeyColumns),
            }
          : undefined;

      // Process foreign keys
      const foreignKeysMap = new Map<
        string,
        {
          columns: string[];
          referencedTable: string;
          referencedSchema: string;
          referencedColumns: string[];
          name: string;
          deleteRule: string;
          updateRule: string;
        }
      >();
      for (const fkRow of fksByTable.get(tableName) ?? []) {
        const existing = foreignKeysMap.get(fkRow.constraint_name);
        if (existing) {
          existing.columns.push(fkRow.column_name);
          existing.referencedColumns.push(fkRow.referenced_column_name);
        } else {
          foreignKeysMap.set(fkRow.constraint_name, {
            columns: [fkRow.column_name],
            referencedTable: fkRow.referenced_table_name,
            referencedSchema: fkRow.referenced_table_schema,
            referencedColumns: [fkRow.referenced_column_name],
            name: fkRow.constraint_name,
            deleteRule: fkRow.delete_rule,
            updateRule: fkRow.update_rule,
          });
        }
      }
      const foreignKeys: readonly SqlForeignKeyIRInput[] = Array.from(foreignKeysMap.values()).map(
        (fk) => ({
          columns: freezeStringArray(fk.columns),
          referencedTable: fk.referencedTable,
          referencedSchema: fk.referencedSchema,
          referencedColumns: freezeStringArray(fk.referencedColumns),
          name: fk.name,
          ...ifDefined('onDelete', mapReferentialAction(fk.deleteRule)),
          ...ifDefined('onUpdate', mapReferentialAction(fk.updateRule)),
          dependsOn: [
            postgresTableDependsOn(fk.referencedSchema, fk.referencedTable),
            ...postgresColumnDependsOn(schema, tableName, fk.columns),
          ],
        }),
      );

      // Process unique constraints (excluding those that are also PKs)
      const pkConstraints = pkConstraintsByTable.get(tableName) ?? new Set();
      const uniquesMap = new Map<string, { columns: string[]; name: string }>();
      for (const uniqueRow of uniquesByTable.get(tableName) ?? []) {
        // Skip if this constraint is also a primary key
        if (pkConstraints.has(uniqueRow.constraint_name)) {
          continue;
        }
        const existing = uniquesMap.get(uniqueRow.constraint_name);
        if (existing) {
          existing.columns.push(uniqueRow.column_name);
        } else {
          uniquesMap.set(uniqueRow.constraint_name, {
            columns: [uniqueRow.column_name],
            name: uniqueRow.constraint_name,
          });
        }
      }
      const uniques: readonly SqlUniqueIRInput[] = Array.from(uniquesMap.values()).map((uq) => ({
        columns: freezeStringArray(uq.columns),
        name: uq.name,
        dependsOn: postgresColumnDependsOn(schema, tableName, uq.columns),
      }));

      // Process indexes — keyed by catalog-unique index name, so two same-
      // tuple siblings (a unique index beside a redundant plain index) and
      // expression indexes all enter the tree at full fidelity.
      const indexesMap = new Map<
        string,
        {
          name: string;
          elements: { attname: string | null; elementDef: string | null; indoption: number }[];
          unique: boolean;
          where: string | null;
          type: string | undefined;
          options: Record<string, string> | undefined;
        }
      >();
      for (const idxRow of indexesByTable.get(tableName) ?? []) {
        const existing = indexesMap.get(idxRow.indexname);
        if (existing) {
          existing.elements.push({
            attname: idxRow.attname,
            elementDef: idxRow.element_def,
            indoption: idxRow.indoption,
          });
        } else {
          // SqlIndexIR's constructor normalizes the btree default to absent
          // for both derivation paths.
          const indexType = idxRow.amname ?? undefined;
          const indexOptions = parsePgReloptions(idxRow.reloptions, idxRow.indexname);
          indexesMap.set(idxRow.indexname, {
            name: idxRow.indexname,
            elements: [
              {
                attname: idxRow.attname,
                elementDef: idxRow.element_def,
                indoption: idxRow.indoption,
              },
            ],
            unique: idxRow.indisunique,
            where: idxRow.where_predicate,
            type: indexType,
            options: indexOptions,
          });
        }
      }
      const indexes: readonly SqlIndexIRInput[] = Array.from(indexesMap.values()).map((idx) => {
        // An expression element has attnum 0, which the attribute LEFT JOIN
        // cannot resolve — its attname is null. Any such element makes the
        // whole index an expression node: the entire element list (real
        // columns included) is carried as one opaque reprinted string.
        const isExpression = idx.elements.some((el) => el.attname === null);
        const columnNames = idx.elements.flatMap((el) => (el.attname !== null ? [el.attname] : []));
        const indexColumns = idx.elements.flatMap((el) =>
          el.attname !== null ? [indexColumnOf(el.attname, el.indoption)] : [],
        );
        const base = {
          naming: namingOfLiveName(idx.name),
          where: idx.where ?? undefined,
          unique: idx.unique,
          partial: idx.where !== null,
          type: idx.type,
          options: idx.options,
          annotations: undefined,
          // Expression indexes stamp chains to every column of the table —
          // the opaque expression is never parsed, so the deterministic
          // over-approximation keeps drops ordered.
          dependsOn: postgresColumnDependsOn(
            schema,
            tableName,
            isExpression ? Object.keys(columns) : columnNames,
          ),
        };
        return isExpression
          ? { ...base, expression: idx.elements.map((el) => el.elementDef ?? '').join(', ') }
          : { ...base, columns: Object.freeze(indexColumns) };
      });

      // Every check row becomes a node — nothing is skipped. `namingOfLiveName`
      // makes a shape-only claim: a wire-shaped name gets the wire arm so the
      // rename pass can pair it by prefix, but the hash is never recomputed from
      // the introspected body. The differ always lets the contract-derived side
      // choose the comparison, so that claim never suppresses one.
      const checksForTable: SqlCheckConstraintIRInput[] = (checksByTable.get(tableName) ?? []).map(
        (checkRow) => ({
          naming: namingOfLiveName(checkRow.constraint_name),
          expression: checkRow.check_expression,
          // Every column of the table — the predicate is opaque, so which
          // columns it constrains is unknowable here. Postgres drops a check
          // along with any column it covers, so the check must be torn down
          // first.
          dependsOn: postgresColumnDependsOn(schema, tableName, Object.keys(columns)),
        }),
      );

      defineOwn(tableInputs, tableName, {
        name: tableName,
        columns,
        ...ifDefined('primaryKey', primaryKey),
        foreignKeys,
        uniques,
        indexes,
        ...ifDefined('checks', checksForTable.length > 0 ? checksForTable : undefined),
      });
    }

    const nativeEnumResult = await driver.query<{
      typname: string;
      enumvalues: unknown;
      extension_owned: boolean;
    }>(
      `SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS enumvalues,
           EXISTS (
             SELECT 1
             FROM pg_catalog.pg_depend d
             WHERE d.classid = 'pg_catalog.pg_type'::regclass
               AND d.objid = t.oid
               AND d.refclassid = 'pg_catalog.pg_extension'::regclass
               AND d.deptype = 'e'
           ) AS extension_owned
         FROM pg_catalog.pg_type t
         JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
         JOIN pg_catalog.pg_enum e ON e.enumtypid = t.oid
         WHERE t.typtype = 'e'
           AND n.nspname = $1
         GROUP BY t.oid, t.typname
         ORDER BY t.typname`,
      [schema],
    );
    const enums = nativeEnumResult.rows
      .filter((r) => !r.extension_owned || declared.enums.has(r.typname))
      .map(
        (r) =>
          new PostgresNativeEnumSchemaNode({
            typeName: r.typname,
            namespaceId: schema,
            members: parsePgNameArray(r.enumvalues),
          }),
      );
    const policiesResult = await driver.query<{
      schemaname: string;
      tablename: string;
      policyname: string;
      cmd: string;
      // `pg_policies.roles` is raw Postgres array text, not a JS array.
      roles: string;
      qual: string | null;
      with_check: string | null;
      permissive: string;
      // Raw Postgres array text, or null: the schemas and names of the other tables the policy's expressions use, pairwise.
      used_schemas: string | null;
      used_tables: string | null;
    }>(
      `SELECT p.schemaname, p.tablename, p.policyname, p.cmd, p.roles, p.qual, p.with_check,
              p.permissive, u.used_schemas, u.used_tables
       FROM pg_catalog.pg_policies p
       LEFT JOIN LATERAL (
         SELECT array_agg(d.nspname ORDER BY d.nspname, d.relname) AS used_schemas,
                array_agg(d.relname ORDER BY d.nspname, d.relname) AS used_tables
         FROM (
           SELECT DISTINCT rn.nspname, rc.relname
           FROM pg_catalog.pg_policy pol
           JOIN pg_catalog.pg_class pc ON pc.oid = pol.polrelid
           JOIN pg_catalog.pg_namespace pn ON pn.oid = pc.relnamespace
           JOIN pg_catalog.pg_depend dep
             ON dep.classid = 'pg_catalog.pg_policy'::regclass
            AND dep.objid = pol.oid
            AND dep.refclassid = 'pg_catalog.pg_class'::regclass
            AND dep.refobjid <> pol.polrelid
           JOIN pg_catalog.pg_class rc ON rc.oid = dep.refobjid AND rc.relkind IN ('r', 'p')
           JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
           WHERE pol.polname = p.policyname
             AND pc.relname = p.tablename
             AND pn.nspname = p.schemaname
         ) d
       ) u ON true
       WHERE p.schemaname = $1
       ORDER BY p.tablename, p.policyname`,
      [schema],
    );
    const policiesByTable = new Map<string, PostgresPolicySchemaNode[]>();
    for (const row of policiesResult.rows) {
      const operation = mapPgCmd(row.cmd);
      const policyRoles = [
        ...new Set(parsePgNameArray(row.roles).map((r) => r.toLowerCase())),
      ].sort();
      const permissive = row.permissive.toUpperCase() === 'PERMISSIVE';
      const usedSchemas = parsePgNameArray(row.used_schemas);
      const usedTables = parsePgNameArray(row.used_tables);
      const policy = new PostgresPolicySchemaNode({
        naming: namingOfLiveName(row.policyname),
        tableName: row.tablename,
        namespaceId: row.schemaname,
        operation,
        roles: policyRoles,
        using: row.qual ?? undefined,
        withCheck: row.with_check ?? undefined,
        permissive,
        dependsOn: [
          postgresTableDependsOn(row.schemaname, row.tablename),
          ...usedTables.map((table, index) =>
            postgresTableDependsOn(usedSchemas[index] ?? row.schemaname, table),
          ),
          ...policyRoles.map(postgresRoleDependsOn),
        ],
      });
      const list = policiesByTable.get(row.tablename) ?? [];
      list.push(policy);
      policiesByTable.set(row.tablename, list);
    }

    // RLS enablement is a table attribute (`pg_class.relrowsecurity`), not a
    // function of the policy set — a table can have RLS on with zero
    // policies (deny-all) or policies present with RLS off. relkind covers
    // both plain ('r') and partitioned ('p') tables: the table listing above
    // (`information_schema.tables`, BASE TABLE) includes partitioned parents,
    // and Postgres supports RLS on them.
    //
    // Kept as a SEPARATE query from the table listing on purpose. Folding
    // relrowsecurity into the listing would mean replacing
    // `information_schema.tables` (which filters by the connection role's
    // grants) with a raw `pg_class` scan (which does not), changing WHICH
    // tables the introspection returns — a real behavior shift, not a
    // cleanup, and one the offline golden-diff can't catch (introspection is
    // live-only). The only cost of two queries is the concurrent-DDL window:
    // a table listed but missed by this scan defaults (`?? false`) to
    // RLS-off. That default is fail-safe — the worst case downstream is a
    // spurious ENABLE (idempotent), never a spurious DISABLE.
    const rlsEnabledResult = await driver.query<{ tablename: string; rls_enabled: boolean }>(
      `SELECT c.relname AS tablename, c.relrowsecurity AS rls_enabled
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1
           AND c.relkind IN ('r', 'p')
         ORDER BY c.relname`,
      [schema],
    );
    const rlsEnabledByTable = new Map<string, boolean>(
      rlsEnabledResult.rows.map((row) => [row.tablename, row.rls_enabled]),
    );

    const tables: Record<string, PostgresTableSchemaNode> = {};
    const extensionOwnedTables = new Set(
      tablesResult.rows.filter((row) => row.extension_owned).map((row) => row.table_name),
    );
    for (const [tableName, input] of Object.entries(tableInputs)) {
      if (isUndeclaredOtherMigrationToolTable(tableName, declared.tables)) continue;
      if (extensionOwnedTables.has(tableName) && !declared.tables.has(tableName)) continue;
      defineOwn(
        tables,
        tableName,
        new PostgresTableSchemaNode({
          ...input,
          policies: policiesByTable.get(tableName) ?? [],
          rlsEnabled: rlsEnabledByTable.get(tableName) ?? false,
        }),
      );
    }

    return new PostgresNamespaceSchemaNode({
      schemaName: schema,
      tables,
      nativeEnums: enums,
      views: await this.introspectDeclaredViews(driver, schema, declared.views),
    });
  }

  /** As {@link resolveIntrospectedColumnType}, and without parameters for a type that has lost its length in an expression. */
  private viewColumnType(
    reported: ReportedSqlType,
  ): Pick<SqlViewColumnIRInput, 'storedType' | 'storedTypeParams'> {
    const withoutLength = dataTypeWithoutLength(reported);
    return withoutLength === undefined
      ? resolveIntrospectedColumnType(reported, this.declaredDataTypes)
      : { storedType: withoutLength };
  }

  /**
   * Reads the views of `schema` that the contract declares, and no others: Prisma never mentions a view nobody declared. Where another relation has the name of a declared view, the node says what it is. It reads `pg_catalog`, because `information_schema.columns` leaves out materialized views and everything the connection has no privilege on.
   */
  private async introspectDeclaredViews(
    driver: SqlControlDriverInstance<'postgres'>,
    schema: string,
    declaredViews: ReadonlySet<string>,
  ): Promise<Readonly<Record<string, SqlViewIR>>> {
    if (declaredViews.size === 0) return {};
    const { rows } = await driver.query<
      {
        view_name: string;
        relkind: string;
        column_name: string | null;
        formatted_type: string | null;
        udt_name: string | null;
      } & ReportedTypeRow
    >(
      `SELECT
           cl.relname AS view_name,
           cl.relkind,
           a.attname AS column_name,
           format_type(a.atttypid, a.atttypmod) AS formatted_type,
           t.typname AS udt_name,
           ${REPORTED_TYPE_COLUMNS}
         FROM pg_catalog.pg_class cl
         JOIN pg_catalog.pg_namespace ns
           ON ns.oid = cl.relnamespace
         LEFT JOIN (
           pg_catalog.pg_attribute a
           ${REPORTED_TYPE_JOINS}
         )
           ON a.attrelid = cl.oid
           AND a.attnum > 0
           AND NOT a.attisdropped
         WHERE ns.nspname = $1
           AND cl.relname = ANY(ARRAY(SELECT jsonb_array_elements_text($2::jsonb)))
         ORDER BY cl.relname, a.attnum`,
      [schema, JSON.stringify([...declaredViews])],
    );
    const views: Record<string, SqlViewIR> = {};
    for (const [name, viewRows] of groupBy(rows, 'view_name')) {
      const relkind = viewRows[0]?.relkind ?? '';
      if (!VIEW_RELATION_KINDS.has(relkind)) {
        const occupiedBy = RELATION_KIND_NAMES[relkind] ?? `relation of kind "${relkind}"`;
        defineOwn(views, name, new SqlViewIR({ name, columns: {}, occupiedBy }));
        continue;
      }
      const columns: Record<string, SqlViewColumnIRInput> = {};
      for (const row of viewRows) {
        if (row.column_name === null || row.formatted_type === null) continue;
        const reportedType = reportedTypeOfRow(row);
        const { typeText, many } = introspectedTypeText({
          formattedType: row.formatted_type,
          informationSchemaType: row.formatted_type,
          udtName: row.udt_name ?? '',
          characterMaximumLength: null,
          numericPrecision: null,
          numericScale: null,
          ...(reportedType?.kind === 'enum'
            ? { enumType: { schema: row.reported_type_schema, name: row.reported_type_name } }
            : {}),
        });
        defineOwn(columns, row.column_name, {
          name: row.column_name,
          typeText,
          ...ifDefined('many', many),
          ...ifDefined('reportedType', reportedType),
          ...(reportedType === undefined ? {} : this.viewColumnType(reportedType)),
        });
      }
      defineOwn(views, name, new SqlViewIR({ name, columns }));
    }
    return views;
  }
}

/**
 * Normalises a `name[]` column value from Postgres catalog views such as
 * `pg_policies.roles` and aggregate queries over `pg_enum.enumlabel`.
 *
 * Control-plane queries use the Postgres driver's raw-text parser policy for
 * array OIDs, so this helper accepts raw Postgres array literals only. A native
 * JS array at this boundary means the caller bypassed target-owned framing and
 * is rejected rather than normalized as a second representation.
 *
 * The parser honors Postgres array-literal quoting: an element
 * containing a comma, quote, backslash, brace, or significant whitespace is
 * emitted double-quoted with `\"` / `\\` escapes, and unquoted elements are
 * whitespace-trimmed — so a label like `in progress` or `say "hi"` parses to
 * its true value instead of being split or kept escaped.
 */
export function parsePgNameArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    throw new TypeError(`expected raw text for a Postgres array, got ${typeof value}`);
  }
  if (typeof value !== 'string') {
    return [];
  }
  return parsePostgresListText(value).map((entry: unknown) => String(entry));
}

/**
 * Maps `pg_policies.cmd` text values to the `RlsPolicyOperation` union.
 * The `pg_policies` view renders the internal command code as an uppercase
 * English keyword; this function lowercases to match the IR type.
 */
function mapPgCmd(cmd: string): RlsPolicyOperation {
  switch (cmd.toUpperCase()) {
    case 'SELECT':
      return 'select';
    case 'INSERT':
      return 'insert';
    case 'UPDATE':
      return 'update';
    case 'DELETE':
      return 'delete';
    default:
      return 'all';
  }
}

function freezeStringArray(values: readonly string[]): readonly string[] {
  return Object.freeze([...values]);
}

/** What introspection holds of a column's reported default. */
type ReadDefault = ReadColumnDefault | { readonly resolvedDefault?: ColumnDefault };

/** The type names of the native enums `contract` declares in the namespaces `namespaceIds`. */
function contractNativeEnumTypeNames(
  contract: unknown,
  namespaceIds: readonly string[],
): ReadonlySet<string> {
  const namespaces = recordAt(recordAt(contract, 'storage'), 'namespaces');
  return new Set(
    namespaceIds.flatMap((id) =>
      Object.values(recordAt(recordAt(recordAt(namespaces, id), 'entries'), 'native_enum') ?? {})
        .map((entity) => (isRecord(entity) ? entity['typeName'] : undefined))
        .filter((typeName) => typeof typeName === 'string'),
    ),
  );
}

function recordAt(value: unknown, key: string): Readonly<Record<string, unknown>> | undefined {
  if (!isRecord(value)) return undefined;
  const found = value[key];
  return isRecord(found) ? found : undefined;
}

/** The tables, views and native enum types a contract declares in one database schema, and the ids of the contract namespaces that resolve to it. Introspection keeps an object an extension owns only when the contract declares it. */
interface DeclaredInSchema {
  readonly tables: ReadonlySet<string>;
  readonly views: ReadonlySet<string>;
  readonly enums: ReadonlySet<string>;
  readonly namespaceIds: readonly string[];
}

/**
 * The five standard PostgreSQL referential action rules as returned by
 * `information_schema.referential_constraints.delete_rule` / `update_rule`.
 */
type PgReferentialActionRule = 'NO ACTION' | 'RESTRICT' | 'CASCADE' | 'SET NULL' | 'SET DEFAULT';

const PG_REFERENTIAL_ACTION_MAP: Record<PgReferentialActionRule, SqlReferentialAction> = {
  'NO ACTION': 'noAction',
  RESTRICT: 'restrict',
  CASCADE: 'cascade',
  'SET NULL': 'setNull',
  'SET DEFAULT': 'setDefault',
};

/**
 * Maps a Postgres referential action rule to the canonical SqlReferentialAction.
 * Returns undefined for 'NO ACTION' (the database default) to keep the IR sparse.
 * Throws for unrecognized rules to prevent silent data loss.
 */
function isPgReferentialActionRule(rule: string): rule is PgReferentialActionRule {
  return Object.hasOwn(PG_REFERENTIAL_ACTION_MAP, rule);
}

function mapReferentialAction(rule: string): SqlReferentialAction | undefined {
  if (!isPgReferentialActionRule(rule)) {
    throw adapterError(
      'CONTRACT.INTROSPECTION_UNSUPPORTED',
      `Unknown PostgreSQL referential action rule: "${rule}". Expected one of: NO ACTION, RESTRICT, CASCADE, SET NULL, SET DEFAULT.`,
      { meta: { rule } },
    );
  }
  const mapped = PG_REFERENTIAL_ACTION_MAP[rule];
  if (mapped === 'noAction') return undefined;
  return mapped;
}

/**
 * A FK/policy dependency chain, mirroring the shape the expected-side
 * derivation stamps (`contractToPostgresDatabaseSchemaNode`): the database
 * root's fixed sentinel id, then the namespace, then the table.
 */
function postgresTableDependsOn(namespaceId: string, tableName: string): SchemaNodeRef {
  return [
    { nodeKind: PostgresSchemaNodeKind.database, id: 'database' },
    { nodeKind: PostgresSchemaNodeKind.namespace, id: namespaceId },
    { nodeKind: PostgresSchemaNodeKind.table, id: tableName },
  ];
}

/** A policy's dependency chain onto one of the roles it grants to. */
function postgresRoleDependsOn(role: string): SchemaNodeRef {
  return [
    { nodeKind: PostgresSchemaNodeKind.database, id: 'database' },
    { nodeKind: PostgresSchemaNodeKind.role, id: role },
  ];
}

/**
 * The chains from a table-child object (foreign key, index, unique, primary
 * key) to each of the own columns it is built on — the introspection-side
 * mirror of `contractToPostgresDatabaseSchemaNode`'s `columnDependsOn`. An
 * object is dropped before the columns it covers.
 */
function postgresColumnDependsOn(
  namespaceId: string,
  tableName: string,
  columns: readonly string[],
): SchemaNodeRef[] {
  return columns.map((column) => [
    ...postgresTableDependsOn(namespaceId, tableName),
    { nodeKind: RelationalSchemaNodeKind.column, id: `column:${column}` },
  ]);
}

/**
 * Groups an array of objects by a specified key.
 * Returns a Map for O(1) lookup by group key.
 */
/**
 * Parses a `pg_class.reloptions` array into a `Record<string, string>`.
 *
 * Postgres returns reloptions as a `text[]` whose entries are `key=value`
 * strings; the value side is always a string regardless of the underlying
 * scalar type. The verifier compares contract options to introspected
 * options after coercing both sides to strings, so keeping the raw text
 * here is correct.
 *
 * Returns `undefined` when the input is null/empty (no WITH clause).
 */
export function parsePgReloptions(
  reloptions: unknown,
  indexName: string,
): Record<string, string> | undefined {
  if (Array.isArray(reloptions)) {
    throw new TypeError(`expected raw text for a Postgres array, got ${typeof reloptions}`);
  }
  if (reloptions === null || reloptions === undefined) {
    return undefined;
  }
  if (typeof reloptions !== 'string') {
    return undefined;
  }
  const entries = parsePostgresListText(reloptions).map((entry: unknown) => String(entry));
  if (entries.length === 0) {
    return undefined;
  }
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq === -1) {
      throw adapterError(
        'CONTRACT.INTROSPECTION_UNSUPPORTED',
        `Postgres introspection: malformed reloption entry "${entry}" on index "${indexName}" (expected "key=value")`,
        { meta: { entry, indexName } },
      );
    }
    const key = entry.slice(0, eq);
    const value = entry.slice(eq + 1);
    result[key] = value;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Stores `value` as an own key of `target`, so a name the database returns, such as `__proto__`, is a key rather than the prototype. */
function defineOwn<Value>(target: Record<string, Value>, key: string, value: Value): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function groupBy<T, K extends keyof T>(items: readonly T[], key: K): Map<T[K], T[]> {
  const map = new Map<T[K], T[]>();
  for (const item of items) {
    const groupKey = item[key];
    let group = map.get(groupKey);
    if (!group) {
      group = [];
      map.set(groupKey, group);
    }
    group.push(item);
  }
  return map;
}

// ---------------------------------------------------------------------------
// pgRenderDdlExecuteRequest — independent DDL walker for lowerToExecuteRequest
// ---------------------------------------------------------------------------

interface OutputSettings {
  readonly timeZone: string;
  readonly dateStyle: string;
  readonly intervalStyle: string;
  readonly byteaOutput: string;
  readonly lcMonetary: string;
}

const INTROSPECTION_OUTPUT_SETTINGS: OutputSettings = {
  timeZone: 'UTC',
  dateStyle: 'ISO, MDY',
  intervalStyle: 'postgres',
  byteaOutput: 'hex',
  lcMonetary: CONTROL_PLANE_LC_MONETARY,
};

const TRANSACTION_PROBE = 'prisma.introspection_in_transaction';

type CallerTransaction =
  | { readonly insideTransaction: false }
  | { readonly insideTransaction: true; readonly callerSettings: OutputSettings };

/** Whether the connection is inside a transaction, and if so the caller's output settings in it. A local setting outlives its own statement only inside a transaction, so reading one back tells the two apart. */
async function callerTransaction(
  driver: SqlControlDriverInstance<'postgres'>,
): Promise<CallerTransaction> {
  await driver.query(`SELECT set_config('${TRANSACTION_PROBE}', 'on', true)`);
  const { rows } = await driver.query<OutputSettings & { readonly insideTransaction: boolean }>(
    `SELECT current_setting('${TRANSACTION_PROBE}', true) = 'on' AS "insideTransaction",
            current_setting('TimeZone') AS "timeZone",
            current_setting('DateStyle') AS "dateStyle",
            current_setting('IntervalStyle') AS "intervalStyle",
            current_setting('bytea_output') AS "byteaOutput",
            current_setting('lc_monetary') AS "lcMonetary"`,
  );
  const row = rows[0];
  if (row?.insideTransaction !== true) return { insideTransaction: false };
  const { insideTransaction, ...callerSettings } = row;
  return { insideTransaction, callerSettings };
}

async function applyLocalOutputSettings(
  driver: SqlControlDriverInstance<'postgres'>,
  settings: OutputSettings,
): Promise<void> {
  await driver.query(
    `SELECT set_config('TimeZone', $1, true),
            set_config('DateStyle', $2, true),
            set_config('IntervalStyle', $3, true),
            set_config('bytea_output', $4, true),
            set_config('lc_monetary', $5, true)`,
    [
      settings.timeZone,
      settings.dateStyle,
      settings.intervalStyle,
      settings.byteaOutput,
      settings.lcMonetary,
    ],
  );
}

/**
 * Runs `read` with the settings that shape printed values pinned to Postgres's defaults, and `lc_monetary` to C. Postgres prints a `timestamptz` default in the session time zone, dates, intervals and bytea in the session styles, and money in the session's monetary locale, so pinning them gives the same text whatever the server, the role, or the caller set.
 *
 * The settings are always set locally, so they never reach a server connection that a connection pooler shares with other clients. Only the transaction probe stays: after a probe outside a transaction, the session keeps an empty `prisma.introspection_in_transaction` setting, which changes nothing. Inside the caller's transaction they are restored locally afterwards, so the caller's values return for the rest of it; when `read` fails there, the failure aborts the transaction and the caller's rollback restores them. Outside a transaction, `read` runs in a transaction of its own, which is rolled back.
 */
async function readWithDefaultOutputSettings<T>(
  driver: SqlControlDriverInstance<'postgres'>,
  read: () => Promise<T>,
): Promise<T> {
  const caller = await callerTransaction(driver);
  if (!caller.insideTransaction) return readInOwnTransaction(driver, read);
  const { callerSettings } = caller;
  await applyLocalOutputSettings(driver, INTROSPECTION_OUTPUT_SETTINGS);
  const restore = () => applyLocalOutputSettings(driver, callerSettings);
  let result: T;
  try {
    result = await read();
  } catch (error) {
    await restore().catch(() => undefined);
    throw error;
  }
  await restore();
  return result;
}

async function readInOwnTransaction<T>(
  driver: SqlControlDriverInstance<'postgres'>,
  read: () => Promise<T>,
): Promise<T> {
  await driver.query('BEGIN');
  let result: T;
  try {
    await applyLocalOutputSettings(driver, INTROSPECTION_OUTPUT_SETTINGS);
    result = await read();
  } catch (error) {
    await driver.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
  await driver.query('ROLLBACK');
  return result;
}

/** A value as DDL writes it, with a `Date` written as its ISO 8601 text, which an invalid `Date` has none of. */
function pgInlineLiteral(wire: unknown, typeText: string, where: LiteralDefaultColumn): string {
  const dateAsText = (value: unknown) => {
    if (!(value instanceof Date)) return value;
    if (Number.isNaN(value.getTime())) {
      throw adapterError(
        'CONTRACT.DEFAULT_INVALID',
        `Column "${where.table}"."${where.column}" has an invalid Date default`,
        { meta: { table: where.table, column: where.column, reason: 'invalid-date-default' } },
      );
    }
    return value.toISOString();
  };
  return inlineLiteral(
    Array.isArray(wire) && typeText.endsWith('[]') ? wire.map(dateAsText) : dateAsText(wire),
    typeText,
  );
}

const SERIAL_FAMILY_TYPES = new Set([
  'serial',
  'serial4',
  'bigserial',
  'serial8',
  'smallserial',
  'serial2',
]);

async function pgRenderDdlColumnDefault(
  def: LiteralColumnDefault | FunctionColumnDefault,
  typeText: string,
  codecLookup: CodecLookupWithDescriptors,
  codecRef: CodecRef | undefined,
  where: LiteralDefaultColumn,
): Promise<string> {
  if (def.kind === 'function') {
    if (def.expression.text === 'autoincrement()') {
      if (!SERIAL_FAMILY_TYPES.has(typeText.toLowerCase())) {
        throw postgresError(
          'CONTRACT.DEFAULT_INVALID',
          `Column type "${typeText}" has an autoincrement() default but is not a SERIAL-family pseudo-type. ` +
            'Autoincrement columns must declare their type as SERIAL (or SERIAL4), BIGSERIAL (or SERIAL8), ' +
            `or SMALLSERIAL (or SERIAL2) — e.g. col(name, "SERIAL", { default: fn("autoincrement()") }).`,
          { meta: { typeText } },
        );
      }
      return '';
    }
    if (checkSqlDefaultText(def.expression.text) !== undefined) {
      throw postgresError(
        'CONTRACT.DEFAULT_INVALID',
        `Unsafe default expression in contract: "${def.expression.text}". ` +
          'Default expressions must not contain semicolons, SQL comment tokens, dollar-quoting, or subqueries.',
        { meta: { expression: def.expression.text } },
      );
    }
    return `DEFAULT (${renderOpaqueSql(def.expression)})`;
  }
  const written = await pgWrittenDefault(def.value, typeText, codecLookup, codecRef, where);
  return `DEFAULT ${pgInlineLiteral(written, typeText, where)}`;
}

/**
 * The value DDL writes for a literal default, and for each element of a list default: a value the codec reads as SQL NULL as `null`, and anything else as the codec's wire value (`fromDataTypeValue`, then `toWire`). Without a codec, the value as written.
 */
async function pgWrittenDefault(
  value: ColumnDefaultLiteralInputValue,
  typeText: string,
  codecLookup: CodecLookupWithDescriptors,
  codecRef: CodecRef | undefined,
  where: LiteralDefaultColumn,
): Promise<unknown> {
  if (value === null && typeText.endsWith('[]')) return null;
  if (Array.isArray(value) && typeText.endsWith('[]')) {
    const encoded =
      codecRef === undefined
        ? undefined
        : await encodeListLiteralDefault(codecLookup, codecRef, value, where);
    return value.map((element, index) => pgWrittenValue(element, encoded?.[index]));
  }
  const encoded =
    codecRef === undefined
      ? undefined
      : await encodeLiteralDefault(codecLookup, codecRef, value, where);
  return pgWrittenValue(value, encoded);
}

function pgWrittenValue(
  value: ColumnDefaultLiteralInputValue,
  encoded: EncodedLiteralDefault | undefined,
): unknown {
  if (encoded === undefined) return value;
  return encoded.kind === 'sql-null' ? null : encoded.wire;
}

async function pgRenderDdlColumn(
  column: DdlColumn,
  codecLookup: CodecLookupWithDescriptors,
  table: string,
): Promise<string> {
  const parts = [quoteIdentifier(column.name), column.type];
  if (column.default) {
    const clause = await pgRenderDdlColumnDefault(
      column.default,
      column.type,
      codecLookup,
      column.codecRef,
      { table, column: column.name },
    );
    if (clause.length > 0) parts.push(clause);
  }
  if (column.notNull) parts.push('NOT NULL');
  if (column.primaryKey) parts.push('PRIMARY KEY');
  return parts.join(' ');
}

function pgRenderDdlConstraint(constraint: DdlTableConstraint): string {
  if (constraint.kind === 'primary-key') {
    const cols = constraint.columns.map(quoteIdentifier).join(', ');
    if (constraint.name !== undefined) {
      return `CONSTRAINT ${quoteIdentifier(constraint.name)} PRIMARY KEY (${cols})`;
    }
    return `PRIMARY KEY (${cols})`;
  }
  if (constraint.kind === 'foreign-key') {
    const cols = constraint.columns.map(quoteIdentifier).join(', ');
    const refTable = constraint.refTable.split('.').map(quoteIdentifier).join('.');
    const refCols = constraint.refColumns.map(quoteIdentifier).join(', ');
    let sql = `FOREIGN KEY (${cols}) REFERENCES ${refTable} (${refCols})`;
    if (constraint.onDelete !== undefined) {
      sql += ` ON DELETE ${REFERENTIAL_ACTION_SQL[constraint.onDelete]}`;
    }
    if (constraint.onUpdate !== undefined) {
      sql += ` ON UPDATE ${REFERENTIAL_ACTION_SQL[constraint.onUpdate]}`;
    }
    if (constraint.name !== undefined) {
      sql = `CONSTRAINT ${quoteIdentifier(constraint.name)} ${sql}`;
    }
    return sql;
  }
  if (constraint.kind === 'check-expression') {
    return `CONSTRAINT ${quoteIdentifier(constraint.name)} CHECK (${renderOpaqueSql(constraint.expression)})`;
  }
  const cols = constraint.columns.map(quoteIdentifier).join(', ');
  if (constraint.name !== undefined) {
    return `CONSTRAINT ${quoteIdentifier(constraint.name)} UNIQUE (${cols})`;
  }
  return `UNIQUE (${cols})`;
}

async function pgRenderCreateTable(
  node: PostgresCreateTable,
  codecLookup: CodecLookupWithDescriptors,
): Promise<SqlExecuteRequest> {
  const ifNotExists = node.ifNotExists ? 'IF NOT EXISTS ' : '';
  const tableRef = pgQualify(node.schema, node.table);
  const columnDefs = await Promise.all(
    node.columns.map((col: DdlColumn) => pgRenderDdlColumn(col, codecLookup, node.table)),
  );
  const constraintDefs =
    node.constraints !== undefined ? node.constraints.map(pgRenderDdlConstraint) : [];
  const allDefs = [...columnDefs, ...constraintDefs].join(',\n  ');
  return {
    sql: `CREATE TABLE ${ifNotExists}${tableRef} (\n  ${allDefs}\n)`,
    params: [],
  };
}

function pgRenderCreateSchema(node: PostgresCreateSchema): SqlExecuteRequest {
  const ifNotExists = node.ifNotExists ? 'IF NOT EXISTS ' : '';
  return {
    sql: `CREATE SCHEMA ${ifNotExists}${quoteIdentifier(node.schema)}`,
    params: [],
  };
}

function pgRenderCreateType(node: PostgresCreateType): SqlExecuteRequest {
  const qualifiedName = pgQualify(node.schema, node.name);
  const values = node.values.map((value: string) => `'${escapeLiteral(value)}'`).join(', ');
  return {
    sql: `CREATE TYPE ${qualifiedName} AS ENUM (${values})`,
    params: [],
  };
}

function pgRenderDropType(node: PostgresDropType): SqlExecuteRequest {
  const qualifiedName = pgQualify(node.schema, node.name);
  return {
    sql: `DROP TYPE ${qualifiedName}`,
    params: [],
  };
}

async function pgRenderAlterTable(
  node: PostgresAlterTable,
  codecLookup: CodecLookupWithDescriptors,
): Promise<SqlExecuteRequest> {
  const tableRef = pgQualify(node.schema, node.table);
  const actionVisitor: AlterTableActionVisitor<Promise<string>> = {
    async addColumn(action: AddColumnAction): Promise<string> {
      const colFragment = await pgRenderDdlColumn(action.column, codecLookup, node.table);
      return `ADD COLUMN ${colFragment}`;
    },
    dropDefault(action: DropDefaultAction): Promise<string> {
      return Promise.resolve(`ALTER COLUMN ${quoteIdentifier(action.columnName)} DROP DEFAULT`);
    },
    addConstraint(action: AddConstraintAction): Promise<string> {
      return Promise.resolve(`ADD ${pgRenderDdlConstraint(action.constraint)}`);
    },
    alterColumnType(action: AlterColumnTypeAction): Promise<string> {
      const column = quoteIdentifier(action.columnName);
      const using =
        action.using === undefined ? `${column}::${action.type}` : renderOpaqueSql(action.using);
      return Promise.resolve(`ALTER COLUMN ${column} TYPE ${action.type} USING ${using}`);
    },
  };
  const actionSqls = await Promise.all(
    node.actions.map((action: AnyAlterTableAction) => action.accept(actionVisitor)),
  );
  return {
    sql: `ALTER TABLE ${tableRef} ${actionSqls.join(', ')}`,
    params: [],
  };
}

type ContractSignatureUpsertSchema = {
  readonly space: ColumnDescriptor;
  readonly core_hash: ColumnDescriptor;
  readonly profile_hash: ColumnDescriptor;
  readonly signed_at: ColumnDescriptor;
  readonly invariants: ColumnDescriptor;
};

function pgRenderCreatePolicy(node: PostgresCreatePolicy): SqlExecuteRequest {
  const tableRef = `${quoteIdentifier(node.schema)}.${quoteIdentifier(node.table)}`;
  const permissiveness = node.permissive ? 'PERMISSIVE' : 'RESTRICTIVE';
  const command = POLICY_COMMAND_SQL[node.operation];
  const roles = policyRoleList(node.roles).join(', ');
  let sql = `CREATE POLICY ${quoteIdentifier(node.name)} ON ${tableRef} AS ${permissiveness} FOR ${command} TO ${roles}`;
  if (node.using !== undefined) {
    sql += ` USING (${renderOpaqueSql(node.using)})`;
  }
  if (node.withCheck !== undefined) {
    sql += ` WITH CHECK (${renderOpaqueSql(node.withCheck)})`;
  }
  return { sql, params: [] };
}

function pgRenderDropPolicy(node: PostgresDropPolicy): SqlExecuteRequest {
  const tableRef = `${quoteIdentifier(node.schema)}.${quoteIdentifier(node.table)}`;
  return {
    sql: `DROP POLICY ${quoteIdentifier(node.name)} ON ${tableRef}`,
    params: [],
  };
}

function pgRenderAlterPolicyRename(node: PostgresAlterPolicyRename): SqlExecuteRequest {
  const tableRef = `${quoteIdentifier(node.schema)}.${quoteIdentifier(node.table)}`;
  return {
    sql: `ALTER POLICY ${quoteIdentifier(node.name)} ON ${tableRef} RENAME TO ${quoteIdentifier(node.newName)}`,
    params: [],
  };
}

/**
 * Renders one index reloption value: strings single-quote-escaped, finite
 * numbers verbatim, booleans in the `on`/`off` catalog spelling (the
 * canonical form the wire hash and the option equality commit to).
 */
function pgRenderIndexOptionValue(key: string, value: unknown): string {
  if (typeof value === 'string') return `'${escapeLiteral(value)}'`;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  throw postgresError(
    'CONTRACT.INDEX_INVALID',
    `Index option "${key}" must be a string, finite number, or boolean; got ${typeof value}`,
    { meta: { key, valueType: typeof value } },
  );
}

/** Qualifies an object name; an absent schema renders it unqualified (unbound namespace). */
function pgQualify(schema: string | undefined, name: string): string {
  return schema === undefined
    ? quoteIdentifier(name)
    : `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;
}

const INDOPTION_DESC = 1;
const INDOPTION_NULLS_FIRST = 2;

function indexColumnOf(name: string, indoption: number): IndexColumn {
  const direction = (indoption & INDOPTION_DESC) !== 0 ? 'desc' : undefined;
  const nulls = (indoption & INDOPTION_NULLS_FIRST) !== 0 ? 'first' : 'last';
  return withoutDefaultNulls({ name, ...(direction !== undefined && { direction }), nulls });
}

function pgRenderIndexColumn(column: IndexColumn): string {
  if (typeof column === 'string') return quoteIdentifier(column);
  const direction = column.direction === undefined ? '' : ` ${column.direction.toUpperCase()}`;
  const nulls = column.nulls === undefined ? '' : ` NULLS ${column.nulls.toUpperCase()}`;
  return `${quoteIdentifier(column.name)}${direction}${nulls}`;
}

function pgRenderCreateIndex(node: PostgresCreateIndex): SqlExecuteRequest {
  const elementList =
    'columns' in node.elements
      ? node.elements.columns.map(pgRenderIndexColumn).join(', ')
      : renderOpaqueSql(node.elements.expression);
  const unique = node.unique ? 'UNIQUE ' : '';
  const using = node.type !== undefined ? ` USING ${quoteIdentifier(node.type)}` : '';
  const withClause =
    node.options !== undefined && Object.keys(node.options).length > 0
      ? ` WITH (${Object.entries(node.options)
          .map(
            ([key, value]) => `${quoteIdentifier(key)} = ${pgRenderIndexOptionValue(key, value)}`,
          )
          .join(', ')})`
      : '';
  const whereClause = node.where !== undefined ? ` WHERE (${renderOpaqueSql(node.where)})` : '';
  return {
    sql: `CREATE ${unique}INDEX ${quoteIdentifier(node.name)} ON ${pgQualify(node.schema, node.table)}${using} (${elementList})${withClause}${whereClause}`,
    params: [],
  };
}

function pgRenderDropIndex(node: PostgresDropIndex): SqlExecuteRequest {
  return {
    sql: `DROP INDEX ${pgQualify(node.schema, node.name)}`,
    params: [],
  };
}

function pgRenderAlterIndexRename(node: PostgresAlterIndexRename): SqlExecuteRequest {
  return {
    sql: `ALTER INDEX ${pgQualify(node.schema, node.from)} RENAME TO ${quoteIdentifier(node.to)}`,
    params: [],
  };
}

function pgRenderDisableRowLevelSecurity(node: PostgresDisableRowLevelSecurity): SqlExecuteRequest {
  const tableRef = `${quoteIdentifier(node.schema)}.${quoteIdentifier(node.table)}`;
  return {
    sql: `ALTER TABLE ${tableRef} DISABLE ROW LEVEL SECURITY`,
    params: [],
  };
}

function pgRenderAlterTableSetSchema(node: PostgresAlterTableSetSchema): SqlExecuteRequest {
  return {
    sql: `ALTER TABLE ${pgQualify(node.schema, node.table)} SET SCHEMA ${quoteIdentifier(node.to)}`,
    params: [],
  };
}

function pgRenderAlterSchemaRename(node: PostgresAlterSchemaRename): SqlExecuteRequest {
  return {
    sql: `ALTER SCHEMA ${quoteIdentifier(node.schema)} RENAME TO ${quoteIdentifier(node.to)}`,
    params: [],
  };
}

function pgRenderDropSchema(node: PostgresDropSchema): SqlExecuteRequest {
  return { sql: `DROP SCHEMA ${quoteIdentifier(node.schema)}`, params: [] };
}

async function pgRenderDdlExecuteRequest(
  ast: PostgresDdlNode,
  codecLookup: CodecLookupWithDescriptors,
): Promise<SqlExecuteRequest> {
  const visitor = {
    createTable: (node: PostgresCreateTable) => pgRenderCreateTable(node, codecLookup),
    createSchema: (node: PostgresCreateSchema) => Promise.resolve(pgRenderCreateSchema(node)),
    createType: (node: PostgresCreateType) => Promise.resolve(pgRenderCreateType(node)),
    dropType: (node: PostgresDropType) => Promise.resolve(pgRenderDropType(node)),
    alterTable: (node: PostgresAlterTable) => pgRenderAlterTable(node, codecLookup),
    createPolicy: (node: PostgresCreatePolicy) => Promise.resolve(pgRenderCreatePolicy(node)),
    dropPolicy: (node: PostgresDropPolicy) => Promise.resolve(pgRenderDropPolicy(node)),
    alterPolicyRename: (node: PostgresAlterPolicyRename) =>
      Promise.resolve(pgRenderAlterPolicyRename(node)),
    createIndex: (node: PostgresCreateIndex) => Promise.resolve(pgRenderCreateIndex(node)),
    dropIndex: (node: PostgresDropIndex) => Promise.resolve(pgRenderDropIndex(node)),
    alterIndexRename: (node: PostgresAlterIndexRename) =>
      Promise.resolve(pgRenderAlterIndexRename(node)),
    disableRowLevelSecurity: (node: PostgresDisableRowLevelSecurity) =>
      Promise.resolve(pgRenderDisableRowLevelSecurity(node)),
    alterTableSetSchema: (node: PostgresAlterTableSetSchema) =>
      Promise.resolve(pgRenderAlterTableSetSchema(node)),
    alterSchemaRename: (node: PostgresAlterSchemaRename) =>
      Promise.resolve(pgRenderAlterSchemaRename(node)),
    dropSchema: (node: PostgresDropSchema) => Promise.resolve(pgRenderDropSchema(node)),
  };
  return ast.accept(visitor);
}

import type {
  ColumnDefault,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import type { CliStructuredError } from '@internal/errors/control';
import {
  errorDatabasePoliciesReadFailed,
  parseSignatureRowSafely,
  withLedgerReadErrorHandling,
  withSignatureReadErrorHandling,
} from '@internal/errors/execution';
import {
  type ContractColumn,
  checkSqlDefaultText,
  contractColumns,
  contractTableNames,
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
  type SqlControlAdapter,
} from '@internal/family-sql/control-adapter';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import type { CodecRef } from '@internal/framework-components/codec';
import {
  type CodecLookupWithDescriptors,
  codecForRef,
  type DataType,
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
import { SqlQueryError } from '@internal/sql-errors';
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
  encodeLiteralDefault,
  isDdlNode,
  type LiteralDefaultColumn,
  renderOpaqueSql,
} from '@internal/sql-relational-core/ast';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import type {
  PrimaryKeyInput,
  SqlColumnIRInput,
  SqlForeignKeyIRInput,
  SqlIndexIRInput,
  SqlReferentialAction,
  SqlUniqueIRInput,
  SqlViewColumnIRInput,
} from '@internal/sql-schema-ir/types';
import {
  RelationalSchemaNodeKind,
  SqlSchemaIR,
  SqlTableIR,
  SqlViewIR,
} from '@internal/sql-schema-ir/types';
import { type SqliteCodecRegistry, sqliteNowExpressionFor } from '@internal/target-sqlite/codecs';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  RELEASE_CANDIDATE_TABLE_NAMES,
  RESERVED_TABLE_NAMES,
} from '@internal/target-sqlite/contract-free';
import type { SqliteCreateTable, SqliteDdlNode } from '@internal/target-sqlite/ddl';
import { readSqliteDefault } from '@internal/target-sqlite/default-normalizer';
import { readSqliteVersionText } from '@internal/target-sqlite/server-version';
import { escapeLiteral, quoteIdentifier } from '@internal/target-sqlite/sql-utils';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError, structuredError } from '@internal/utils/structured-error';
import { renderLoweredSql } from './adapter';
import { encodeControlQueryParams } from './control-codecs';
import { coerceLedgerAppliedAt, operationCountFromStored } from './ledger-decode';
import {
  CONFIG_ROW_ID,
  config,
  decodeSqliteSignatureRow,
  execute,
  ledger,
  ledgerReadShape,
  mergeInvariants,
  NOW,
  PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS,
  signatures,
  tableExists,
} from './signature-ledger';
import {
  readSqliteSignature,
  releaseCandidateMarkerExists,
  SQLITE_SIGNATURES_TABLE,
} from './signature-read';
import type { SqliteContract } from './types';

const SQLITE_LEDGER_TABLE = PRISMA_TABLE_NAMES.ledger;
/** Where messages say the policies are recorded: named as a table, so nobody reads it as the project's `prisma.config.ts`. */
const SQLITE_DATABASE_CONFIG_LOCATION = `the table ${PRISMA_TABLE_NAMES.config}`;

/** `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, naming only the release candidates' tables the database still has. */
async function errorReleaseCandidateTablesLeft(
  driver: SqlControlDriverInstance<'sqlite'>,
): Promise<CliStructuredError> {
  const left: string[] = [];
  for (const table of Object.values(RELEASE_CANDIDATE_TABLE_NAMES)) {
    if (await tableExists(driver, table)) left.push(table);
  }
  return errorPrismaTablesAtEarlierContract(PRISMA_TABLES_LOCATIONS, left);
}

type SqliteLedgerRow = {
  readonly space: string;
  readonly migration_name: string;
  readonly migration_hash: string;
  readonly origin_core_hash: string | null;
  readonly destination_core_hash: string;
  readonly operations: unknown;
  readonly created_at: Date | string;
};

// PRAGMA result row types
type PragmaTableInfoRow = {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
};

type PragmaForeignKeyRow = {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  on_update: string;
  on_delete: string;
};

type PragmaIndexListRow = {
  seq: number;
  name: string;
  unique: number;
  origin: string;
  partial: number;
};

type PragmaIndexXinfoRow = {
  seqno: number;
  cid: number;
  name: string | null;
  desc: number;
  key: number;
};

type FkAccumulator = {
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
  onDelete: string;
  onUpdate: string;
};

/** Records the database's policies, in the form the framework stores them, as the one row of `prisma_config`. Its one parameter is that form as JSON text. */
const RECORD_DATABASE_POLICIES_SQL = `INSERT INTO "${PRISMA_TABLE_NAMES.config}" ("id", "policies") VALUES (${CONFIG_ROW_ID}, ?1)
ON CONFLICT ("id") DO UPDATE SET "policies" = excluded."policies"`;

/** The policies as `prisma_config` holds them, JSON text. Text that is not JSON is returned as it is, which the framework reports as policies it cannot read, never as the defaults. */
function storedPoliciesOf(text: unknown): unknown {
  if (typeof text !== 'string') return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export class SqliteControlAdapter implements SqlControlAdapter<'sqlite'> {
  readonly familyId = 'sql' as const;
  readonly targetId = 'sqlite' as const;
  readonly signatureLocation = SQLITE_SIGNATURES_TABLE;
  readonly databaseConfigLocation = SQLITE_DATABASE_CONFIG_LOCATION;

  private readonly codecRegistry: SqliteCodecRegistry;
  private readonly declaredDataTypes: readonly DataType[];

  /** `declaredDataTypes` are the stack's data types in assembly order, which introspection resolves each column's reported type over. */
  constructor(codecRegistry: SqliteCodecRegistry, declaredDataTypes: readonly DataType[]) {
    this.codecRegistry = codecRegistry;
    this.declaredDataTypes = declaredDataTypes;
  }

  /**
   * Lower a SQL query AST into a SQLite-flavored `{ sql, params }` payload.
   *
   * Delegates to the shared `renderLoweredSql` renderer so the control adapter
   * emits byte-identical SQL to `SqliteAdapterImpl.lower()` for the same AST
   * and contract. Used at migration plan/emit time (e.g. by `dataTransform`)
   * without instantiating the runtime adapter.
   */
  lower(ast: AnyQueryAst | SqliteDdlNode, context: LowererContext<unknown>): LoweredStatement {
    if (isDdlNode(ast)) {
      throw structuredError(
        'RUNTIME.DDL_UNSUPPORTED',
        'lower() cannot lower DDL: DDL default literals require inline codec encoding, which is async. Use lowerToExecuteRequest().',
        { meta: { surface: 'control-adapter' } },
      );
    }
    return renderLoweredSql(
      ast,
      blindCast<SqliteContract, 'caller must supply a matching SqliteContract'>(context.contract),
      this.codecRegistry,
    );
  }

  async renderColumnDefault(column: DdlColumn, table: string): Promise<string> {
    if (column.default === undefined) return '';
    return sqliteRenderDdlColumnDefault(column.default, this.codecRegistry, column.codecRef, {
      table,
      column: column.name,
    });
  }

  /**
   * Lower an AST all the way to a driver-ready statement. For DDL nodes,
   * literal column defaults are formatted as inline SQL with SQLite-specific
   * literal syntax (no cast suffix, boolean as 0/1, blob via X'hex'). For
   * query ASTs, params are kept as numbered `?N` placeholders; wire values go in
   * `params`. Does NOT call `this.lower()` — independent implementation.
   */
  async lowerToExecuteRequest(
    ast: AnyQueryAst | SqliteDdlNode,
    context?: LowererContext<unknown>,
  ): Promise<SqlExecuteRequest> {
    if (isDdlNode(ast)) {
      return sqliteRenderDdlExecuteRequest(
        blindCast<SqliteDdlNode, 'isDdlNode guard'>(ast),
        this.codecRegistry,
      );
    }
    const contract = blindCast<SqliteContract, 'Caller must supply matching contract'>(
      context?.contract,
    );
    const lowered = renderLoweredSql(ast, contract, this.codecRegistry);
    const codecRegistry = blindCast<
      ContractCodecRegistry,
      'framework CodecRegistry: its descriptors materialise SQL codecs; the framework Codec type erases to BaseCodec at this boundary'
    >(this.codecRegistry);
    const params = await encodeControlQueryParams(lowered, ast, codecRegistry);
    return { sql: lowered.sql, params };
  }

  /**
   * Reads the signature of `space` from `prisma_signatures`. Probes `sqlite_master` first so a fresh database (no signatures table) returns `null` instead of a "no such table" error, and a database whose tables a release candidate of Prisma 8 left raises `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`.
   */
  async readSignature(
    driver: SqlControlDriverInstance<'sqlite'>,
    space: string,
  ): Promise<ContractSignatureRecord | null> {
    const result = await this.readSignatureDiscriminated(driver, space);
    if (result.kind === 'earlier-contract') throw await errorReleaseCandidateTablesLeft(driver);
    return result.kind === 'present' ? result.record : null;
  }

  async readSignatureDiscriminated(
    driver: SqlControlDriverInstance<'sqlite'>,
    space: string,
  ): Promise<ContractSignatureReadResult> {
    return readSqliteSignature(
      driver,
      (query) => this.lower(query, { contract: undefined }),
      space,
    );
  }

  /**
   * Reads the database's config from the one row of `prisma_config`, whatever `prisma_signatures` holds. A database without the table records no policies, unless a release candidate of Prisma 8 left its tables, which a command that changes the database brings up to date first. Policies that are not JSON are returned as text, which the framework reports as unreadable.
   */
  async readDatabaseConfig(
    driver: SqlControlDriverInstance<'sqlite'>,
  ): Promise<DatabaseConfigRecord> {
    try {
      return await this.readDatabaseConfigResult(driver);
    } catch (error) {
      if (isStructuredError(error)) throw error;
      throw errorDatabasePoliciesReadFailed({
        why: error instanceof Error ? error.message : String(error),
        databaseConfigLocation: SQLITE_DATABASE_CONFIG_LOCATION,
        cause: error,
      });
    }
  }

  private async readDatabaseConfigResult(
    driver: SqlControlDriverInstance<'sqlite'>,
  ): Promise<DatabaseConfigRecord> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await tableExists(driver, PRISMA_TABLE_NAMES.config))) {
      if (await unlessPrismaContractSpace(undefined, releaseCandidateMarkerExists(driver))) {
        throw await errorReleaseCandidateTablesLeft(driver);
      }
      return { policies: undefined };
    }
    const [row] = await execute(lower, driver, config.select(config.policies).build());
    return { policies: row === undefined ? undefined : storedPoliciesOf(row['policies']) };
  }

  /**
   * Reads every row from `prisma_signatures` and returns them keyed by `space`. Mirrors the existence probe in {@link readSignature}: a fresh database without the signatures table returns an empty map.
   */
  async readAllSignatures(
    driver: SqlControlDriverInstance<'sqlite'>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    const signatureContext = { space: APP_SPACE_ID, signatureLocation: SQLITE_SIGNATURES_TABLE };
    return withSignatureReadErrorHandling(
      () => this.readAllSignaturesResult(driver),
      signatureContext,
    );
  }

  private async readAllSignaturesResult(
    driver: SqlControlDriverInstance<'sqlite'>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await tableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
      if (await unlessPrismaContractSpace(undefined, releaseCandidateMarkerExists(driver))) {
        throw await errorReleaseCandidateTablesLeft(driver);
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
      out.set(
        row.space,
        parseSignatureRowSafely(
          row,
          (raw) => parseContractSignatureRow(decodeSqliteSignatureRow(raw)),
          {
            space: row.space,
            signatureLocation: SQLITE_SIGNATURES_TABLE,
          },
        ),
      );
    }
    return out;
  }

  /**
   * Reads per-migration ledger rows from `prisma_ledger` in apply order. Probes `sqlite_master` first so a fresh database without the ledger table returns `[]` instead of raising "no such table".
   */
  async readLedger(
    driver: SqlControlDriverInstance<'sqlite'>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]> {
    return withLedgerReadErrorHandling(() => this.readLedgerResult(driver, space), {
      space,
      ledgerLocation: SQLITE_LEDGER_TABLE,
    });
  }

  private async readLedgerResult(
    driver: SqlControlDriverInstance<'sqlite'>,
    space: string | undefined,
  ): Promise<readonly LedgerEntryRecord[]> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await tableExists(driver, PRISMA_TABLE_NAMES.ledger))) {
      if (await unlessPrismaContractSpace(space, releaseCandidateMarkerExists(driver))) {
        throw await errorReleaseCandidateTablesLeft(driver);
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
    const rows = blindCast<readonly SqliteLedgerRow[], 'Driver returns rows shaped by SELECT'>(
      rawRows,
    );

    return rows.map((row) => ({
      space: row.space,
      migrationName: row.migration_name,
      migrationHash: row.migration_hash,
      from: ledgerOriginFromStored(row.origin_core_hash),
      to: row.destination_core_hash,
      appliedAt: coerceLedgerAppliedAt(row.created_at),
      operationCount: operationCountFromStored(row.operations),
    }));
  }

  /**
   * Stamps the initial signature row for `space` via the shared contract-free DML builder, lowered through {@link lower} and executed on the driver. See the `SqlControlAdapter.initSignature` contract.
   */
  async insertSignature(
    driver: SqlControlDriverInstance<'sqlite'>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<void> {
    const lower = (query: AnyQueryAst) => this.lower(query, { contract: undefined });
    if (!(await tableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
      throw errorPrismaTablesMissing({
        missing: [PRISMA_TABLE_NAMES.signatures],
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
    driver: SqlControlDriverInstance<'sqlite'>,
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
        .doUpdate((excluded) => ({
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
   * Compare-and-swap advance of the signature row for `space`. See the `SqlControlAdapter.updateSignature` contract.
   */
  async updateSignature(
    driver: SqlControlDriverInstance<'sqlite'>,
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
    driver: SqlControlDriverInstance<'sqlite'>,
    space: string,
    storageHash: string,
  ): Promise<boolean> {
    const query = DeleteAst.from(signatures.source)
      .withWhere(signatures.space.eq(space).and(signatures.core_hash.eq(storageHash)).ast)
      .withReturning([signatures.space.toProjectionItem()]);
    const rows = await execute((q) => this.lower(q, { contract: undefined }), driver, query);
    return rows.length > 0;
  }

  /** The database's policies are the one row of `prisma_config`. The signature writes call this beside the application space's signature, in the same transaction, and the runner calls it for a run that changes only the policies. It is the only code outside the migrations of the `_prisma` contract space that writes the table. */
  async recordDatabasePolicies(
    driver: SqlControlDriverInstance<'sqlite'>,
    policies: DatabasePolicies,
  ): Promise<void> {
    await driver.query(RECORD_DATABASE_POLICIES_SQL, [
      JSON.stringify(storedDatabasePolicies(policies)),
    ]);
  }

  async withTransaction<T>(
    driver: SqlControlDriverInstance<'sqlite'>,
    fn: () => Promise<T>,
  ): Promise<T> {
    await driver.query('BEGIN IMMEDIATE');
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

  async lockSignature(_driver: SqlControlDriverInstance<'sqlite'>): Promise<void> {}

  /**
   * Appends a ledger entry for `space`. See the `SqlControlAdapter.writeLedgerEntry` contract.
   */
  async writeLedgerEntry(
    driver: SqlControlDriverInstance<'sqlite'>,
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
    await execute(
      (query) => this.lower(query, { contract: undefined }),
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
   * Reads a column's reported default: a function or SQL NULL as itself, and a literal with the column's codec, when the contract declares the column. A literal of a column the contract does not declare keeps only its raw text. When the contract's default is an expression that writes a literal, the codec reads that literal too, for the diff to compare the two values.
   */
  private async readReportedDefault(
    rawDefault: string,
    declaredType: string,
    column: ContractColumn | undefined,
  ): Promise<ReadColumnDefault | { readonly resolvedDefault?: ColumnDefault }> {
    const reported = readSqliteDefault(rawDefault, declaredType);
    if (reported.kind === 'function') return { resolvedDefault: reported };
    if (reported.kind === 'null') return { resolvedDefault: { kind: 'literal', value: null } };
    const codec =
      column === undefined ? undefined : codecForRef(this.codecRegistry, column.codecRef);
    if (codec === undefined) return {};
    const expression = column?.defaultExpression;
    const written =
      expression === undefined ? undefined : readSqliteDefault(expression, declaredType);
    return readColumnDefault(
      codec,
      { literal: reported.literal, raw: rawDefault },
      expression !== undefined && written?.kind === 'literal'
        ? { literal: written.literal, expression }
        : undefined,
    );
  }

  async introspect(
    driver: SqlControlDriverInstance<'sqlite'>,
    contract?: unknown,
  ): Promise<SqlSchemaIR> {
    const contractColumnsOf = contractColumns(contract);
    const declaredTables = contractTableNames(contract);
    // Prisma's own tables belong to the `_prisma` contract space, not to the contract being
    // introspected, so strict schema verification must not see them as extra tables.
    const tablesResult = await driver.query<{ name: string; sql: string | null }>(
      `SELECT name, sql FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND lower(name) NOT IN (SELECT lower(value) FROM json_each(?1))
       ORDER BY name`,
      [JSON.stringify([...RESERVED_TABLE_NAMES])],
    );

    const tables: Record<string, SqlTableIR> = {};

    for (const tableRow of tablesResult.rows) {
      const tableName = tableRow.name;
      if (isUndeclaredOtherMigrationToolTable(tableName, declaredTables)) continue;

      // SQLite's synchronous driver serializes reads — no benefit from Promise.all
      const columnsResult = await driver.query<PragmaTableInfoRow>(
        `PRAGMA table_info(${quoteIdentifier(tableName)})`,
      );
      const fkResult = await driver.query<PragmaForeignKeyRow>(
        `PRAGMA foreign_key_list(${quoteIdentifier(tableName)})`,
      );
      const indexListResult = await driver.query<PragmaIndexListRow>(
        `PRAGMA index_list(${quoteIdentifier(tableName)})`,
      );

      const columns: Record<string, SqlColumnIRInput> = {};
      const pkColumns: Array<{ name: string; pk: number }> = [];
      const autoincrementColumn = autoincrementColumnOf(tableRow.sql, columnsResult.rows);

      for (const col of columnsResult.rows) {
        // The default read with the column's codec, comparable against the
        // contract-derived side; the raw default stays alongside.
        const rawDefault = col.dflt_value ?? undefined;
        const readDefault =
          col.name === autoincrementColumn
            ? { resolvedDefault: AUTOINCREMENT_DEFAULT }
            : rawDefault === undefined
              ? {}
              : await this.readReportedDefault(
                  rawDefault,
                  col.type,
                  contractColumnsOf.columnOf(undefined, tableName, col.name),
                );
        const reportedType = {
          text: col.type,
          kind: undefined,
          schema: undefined,
          name: undefined,
        };
        defineOwn(columns, col.name, {
          name: col.name,
          typeText: col.type.toLowerCase(),
          nullable: col.notnull === 0 && col.pk === 0,
          ...ifDefined('default', rawDefault),
          ...readDefault,
          reportedType,
          ...resolveIntrospectedColumnType(reportedType, this.declaredDataTypes),
        });
        if (col.pk > 0) {
          pkColumns.push({ name: col.name, pk: col.pk });
        }
      }

      pkColumns.sort((a, b) => a.pk - b.pk);
      const primaryKey: PrimaryKeyInput | undefined =
        pkColumns.length > 0
          ? {
              columns: pkColumns.map((c) => c.name),
              dependsOn: flatColumnDependsOn(
                tableName,
                pkColumns.map((c) => c.name),
              ),
            }
          : undefined;

      const fkMap = new Map<number, FkAccumulator>();
      for (const fk of fkResult.rows) {
        const existing = fkMap.get(fk.id);
        if (existing) {
          existing.columns.push(fk.from);
          existing.referencedColumns.push(fk.to);
        } else {
          fkMap.set(fk.id, {
            columns: [fk.from],
            referencedTable: fk.table,
            referencedColumns: [fk.to],
            onDelete: fk.on_delete,
            onUpdate: fk.on_update,
          });
        }
      }
      const foreignKeys: readonly SqlForeignKeyIRInput[] = Array.from(fkMap.values()).map((fk) => ({
        columns: Object.freeze([...fk.columns]) as readonly string[],
        referencedTable: fk.referencedTable,
        referencedColumns: Object.freeze([...fk.referencedColumns]) as readonly string[],
        ...ifDefined('onDelete', mapSqliteReferentialAction(fk.onDelete)),
        ...ifDefined('onUpdate', mapSqliteReferentialAction(fk.onUpdate)),
        dependsOn: [
          flatTableDependsOn(fk.referencedTable),
          ...flatColumnDependsOn(tableName, fk.columns),
        ],
      }));

      const uniques: SqlUniqueIRInput[] = [];
      const indexes: SqlIndexIRInput[] = [];

      for (const idx of indexListResult.rows) {
        // origin: 'c' = CREATE INDEX, 'u' = UNIQUE constraint, 'pk' = PRIMARY KEY
        const idxInfoResult = await driver.query<PragmaIndexXinfoRow>(
          `PRAGMA index_xinfo(${quoteIdentifier(idx.name)})`,
        );

        const keyRows = idxInfoResult.rows
          .filter((r) => r.key === 1)
          .sort((a, b) => a.seqno - b.seqno);

        if (idx.origin === 'c' && keyRows.some((r) => r.name === null)) {
          indexes.push({
            naming: { kind: 'exact', name: idx.name },
            expression: await readIndexExpression(driver, idx.name),
            where: undefined,
            unique: idx.unique === 1,
            partial: idx.partial === 1,
            type: undefined,
            options: undefined,
            annotations: undefined,
            dependsOn: flatColumnDependsOn(
              tableName,
              columnsResult.rows.map((c) => c.name),
            ),
          });
          continue;
        }

        const keyColumns = keyRows.flatMap((r) =>
          r.name === null ? [] : [{ name: r.name, descending: r.desc === 1 }],
        );
        const idxColumns = keyColumns.map((column) => column.name);
        const orderedColumns: readonly IndexColumn[] = keyColumns.map((column) =>
          column.descending ? { name: column.name, direction: 'desc' } : column.name,
        );

        if (idx.origin === 'u') {
          uniques.push({
            columns: Object.freeze([...idxColumns]),
            name: idx.name,
            dependsOn: flatColumnDependsOn(tableName, idxColumns),
          });
        } else if (idx.origin === 'c') {
          indexes.push({
            naming: { kind: 'exact', name: idx.name },
            columns: Object.freeze([...orderedColumns]),
            where: undefined,
            unique: idx.unique === 1,
            partial: idx.partial === 1,
            type: undefined,
            options: undefined,
            annotations: undefined,
            dependsOn: flatColumnDependsOn(tableName, idxColumns),
          });
        }
        // Skip 'pk' origin — already captured in primaryKey
      }

      defineOwn(
        tables,
        tableName,
        new SqlTableIR({
          name: tableName,
          columns,
          ...ifDefined('primaryKey', primaryKey),
          foreignKeys,
          uniques,
          indexes,
        }),
      );
    }

    return new SqlSchemaIR({
      tables,
      views: await this.introspectDeclaredViews(driver, contract),
      databaseVersionText: await readSqliteVersionText(driver),
    });
  }

  /**
   * Reads the views that the contract declares, and no others: Prisma never mentions a view nobody declared. SQLite takes names that differ only in the case of ASCII letters for one name, so an object under such a name stands in the view's place. It doesn't check a view's SQL before it is read, so a view can be there and be unreadable.
   */
  private async introspectDeclaredViews(
    driver: SqlControlDriverInstance<'sqlite'>,
    contract: unknown,
  ): Promise<Readonly<Record<string, SqlViewIR>>> {
    const declared = [...contractViewNamesByNamespace(contract).values()].flat();
    if (declared.length === 0) return {};
    const { rows } = await driver.query<{ declared: string; name: string; type: string }>(
      `SELECT d.value AS declared, m.name, m.type
       FROM json_each(?1) d
       JOIN sqlite_master m ON m.name = d.value COLLATE NOCASE
       WHERE m.type IN ('table', 'view', 'index')
       ORDER BY m.name = d.value, m.name`,
      [JSON.stringify(declared)],
    );
    const views: Record<string, SqlViewIR> = {};
    for (const { declared: name, name: found, type } of rows) {
      defineOwn(
        views,
        name,
        type !== 'view' || found !== name
          ? new SqlViewIR({
              name,
              columns: {},
              occupiedBy: found === name ? type : `${type} "${found}"`,
            })
          : await this.introspectView(driver, name),
      );
    }
    return views;
  }

  private async introspectView(
    driver: SqlControlDriverInstance<'sqlite'>,
    name: string,
  ): Promise<SqlViewIR> {
    const columns: Record<string, SqlViewColumnIRInput> = {};
    try {
      const { rows } = await driver.query<{ name: string; type: string }>(
        'SELECT name, type FROM pragma_table_info(?1)',
        [name],
      );
      for (const column of rows) {
        defineOwn(columns, column.name, { name: column.name, ...this.viewColumnType(column.type) });
      }
    } catch (error) {
      if (!SqlQueryError.is(error)) throw error;
      return new SqlViewIR({ name, columns: {}, unreadable: error.message });
    }
    return new SqlViewIR({ name, columns });
  }

  /** A view's column has the type its table's column was declared with. For anything computed SQLite reports no type, or the affinity of a cast: `INT` for one to an integer type, and `NUM` for one to any type it doesn't know, which says nothing. */
  private viewColumnType(text: string): Omit<SqlViewColumnIRInput, 'name'> {
    if (text === '' || text === 'NUM') return { typeText: '' };
    const reportedType = { text, kind: undefined, schema: undefined, name: undefined };
    return {
      typeText: text.toLowerCase(),
      reportedType,
      ...resolveIntrospectedColumnType(
        text === 'INT' ? { ...reportedType, text: 'INTEGER' } : reportedType,
        this.declaredDataTypes,
      ),
    };
  }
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

const SQLITE_REFERENTIAL_ACTION_MAP: Record<string, SqlReferentialAction> = {
  'NO ACTION': 'noAction',
  RESTRICT: 'restrict',
  CASCADE: 'cascade',
  'SET NULL': 'setNull',
  'SET DEFAULT': 'setDefault',
};

function mapSqliteReferentialAction(rule: string): SqlReferentialAction | undefined {
  const normalized = rule.toUpperCase();
  const mapped = SQLITE_REFERENTIAL_ACTION_MAP[normalized];
  if (mapped === undefined) {
    throw structuredError(
      'CONTRACT.INTROSPECTION_UNSUPPORTED',
      `Unknown SQLite referential action rule: "${rule}". ` +
        'Expected one of: NO ACTION, RESTRICT, CASCADE, SET NULL, SET DEFAULT.',
      { meta: { rule } },
    );
  }
  if (mapped === 'noAction') return undefined;
  return mapped;
}

/**
 * The referenced table's chain in the flat (single-schema) tree this
 * introspection builds: the root (`SqlSchemaIR`, fixed `'database'` id)
 * followed by the table's own id. Mirrors the expected-side derivation
 * (`contractToSchemaIR`'s `convertForeignKey`).
 */
function flatTableDependsOn(tableName: string): SchemaNodeRef {
  return [
    { nodeKind: RelationalSchemaNodeKind.schema, id: 'database' },
    { nodeKind: RelationalSchemaNodeKind.table, id: tableName },
  ];
}

/**
 * The chains from a table-child object (foreign key, index, unique, primary
 * key) to each of the own columns it is built on — the introspection-side
 * mirror of `contractToSchemaIR`'s `flatColumnDependsOn`. An object is dropped
 * before the columns it covers.
 */
function flatColumnDependsOn(tableName: string, columns: readonly string[]): SchemaNodeRef[] {
  return columns.map((column) => [
    ...flatTableDependsOn(tableName),
    { nodeKind: RelationalSchemaNodeKind.column, id: `column:${column}` },
  ]);
}

// ---------------------------------------------------------------------------
// sqliteRenderDdlExecuteRequest — independent DDL walker for lowerToExecuteRequest
// ---------------------------------------------------------------------------

function sqliteInlineLiteral(wire: unknown, where: LiteralDefaultColumn): string {
  if (wire === null) return 'NULL';
  if (typeof wire === 'boolean') return wire ? '1' : '0';
  if (typeof wire === 'number') {
    if (Number.isNaN(wire)) {
      throw structuredError(
        'CONTRACT.DEFAULT_INVALID',
        `Column "${where.table}"."${where.column}" has a NaN default, which SQLite stores as NULL`,
        { meta: { table: where.table, column: where.column, value: 'NaN', reason: 'nan-default' } },
      );
    }
    if (!Number.isFinite(wire)) return wire > 0 ? '9e999' : '-9e999';
    return String(wire);
  }
  if (typeof wire === 'bigint') return String(wire);
  if (wire instanceof Date) {
    if (Number.isNaN(wire.getTime())) {
      throw structuredError(
        'CONTRACT.DEFAULT_INVALID',
        `Column "${where.table}"."${where.column}" has an invalid Date default`,
        { meta: { table: where.table, column: where.column, reason: 'invalid-date-default' } },
      );
    }
    return `'${escapeLiteral(wire.toISOString())}'`;
  }
  if (typeof wire === 'string') return `'${escapeLiteral(wire)}'`;
  if (wire instanceof Uint8Array) {
    const hex = Array.from(wire)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `X'${hex}'`;
  }
  if (typeof wire === 'object') return `'${escapeLiteral(JSON.stringify(wire))}'`;
  throw structuredError(
    'CONTRACT.PACK_CONTRIBUTION_INVALID',
    `sqliteRenderDdlExecuteRequest: unexpected wire type "${typeof wire}"`,
    { meta: { wireType: typeof wire } },
  );
}

const AUTOINCREMENT_DEFAULT: ColumnDefault = { kind: 'function', expression: 'autoincrement()' };

const SQL_LITERAL_IDENTIFIER_OR_COMMENT =
  /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/;

/** `CREATE TABLE` text with its string literals, quoted identifiers and comments removed. */
function createTableKeywords(createSql: string): string {
  return createSql.replace(new RegExp(SQL_LITERAL_IDENTIFIER_OR_COMMENT.source, 'g'), ' ');
}

function createIndexElementList(createIndexSql: string): string | undefined {
  const tokens = new RegExp(`${SQL_LITERAL_IDENTIFIER_OR_COMMENT.source}|[()]`, 'g');
  let depth = 0;
  let start = 0;
  for (const token of createIndexSql.matchAll(tokens)) {
    if (token[0] === '(') {
      if (depth === 0) start = token.index + 1;
      depth += 1;
    } else if (token[0] === ')' && depth > 0) {
      depth -= 1;
      if (depth === 0) return createIndexSql.slice(start, token.index).trim();
    }
  }
  return undefined;
}

async function readIndexExpression(
  driver: SqlControlDriverInstance<'sqlite'>,
  indexName: string,
): Promise<string> {
  const result = await driver.query<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?1",
    [indexName],
  );
  const createIndexSql = result.rows[0]?.sql;
  const elementList =
    typeof createIndexSql === 'string' ? createIndexElementList(createIndexSql) : undefined;
  if (elementList === undefined) {
    throw structuredError(
      'CONTRACT.INTROSPECTION_UNSUPPORTED',
      `SQLite index "${indexName}" has an expression, but sqlite_master holds no CREATE INDEX statement with an element list to read it from.`,
      { meta: { index: indexName, sql: createIndexSql ?? null } },
    );
  }
  return elementList;
}

/**
 * The column SQLite numbers with `AUTOINCREMENT`, which it keeps only in the table's `CREATE TABLE`
 * text. SQLite accepts the keyword only on a table's sole `INTEGER PRIMARY KEY` column.
 * See https://www.sqlite.org/autoinc.html.
 */
function autoincrementColumnOf(
  createSql: string | null,
  columns: readonly PragmaTableInfoRow[],
): string | undefined {
  if (!createSql || !/\bAUTOINCREMENT\b/i.test(createTableKeywords(createSql))) {
    return undefined;
  }
  const primaryKey = columns.filter((column) => column.pk > 0);
  const [column] = primaryKey;
  return primaryKey.length === 1 && column?.type.toUpperCase() === 'INTEGER'
    ? column.name
    : undefined;
}

async function sqliteRenderDdlColumnDefault(
  def: LiteralColumnDefault | FunctionColumnDefault,
  codecLookup: CodecLookupWithDescriptors,
  codecRef: CodecRef | undefined,
  where: LiteralDefaultColumn,
): Promise<string> {
  if (def.kind === 'function') {
    if (def.expression.text === 'autoincrement()') return '';
    if (def.expression.text === 'now()') {
      const dataType =
        codecRef === undefined ? undefined : codecLookup.descriptorFor(codecRef.codecId)?.dataType;
      const now = sqliteNowExpressionFor(dataType);
      if (now === undefined) {
        throw structuredError(
          'CONTRACT.DEFAULT_INVALID',
          `The column "${where.table}"."${where.column}" has a now() default, but its data type ${dataType} stores no date or time, so there is no current value to write. Remove the default, or give the field a date or time type.`,
          {
            meta: {
              table: where.table,
              column: where.column,
              dataType,
              reason: 'now-default-not-date-or-time',
            },
          },
        );
      }
      return `DEFAULT (${now})`;
    }
    if (checkSqlDefaultText(def.expression.text) !== undefined) {
      throw structuredError(
        'CONTRACT.DEFAULT_INVALID',
        `Unsafe default expression in contract: "${def.expression.text}". ` +
          'Default expressions must not contain semicolons, SQL comment tokens, dollar-quoting, or subqueries.',
        { meta: { expression: def.expression.text } },
      );
    }
    return `DEFAULT (${renderOpaqueSql(def.expression)})`;
  }
  const encoded =
    codecRef === undefined
      ? undefined
      : await encodeLiteralDefault(codecLookup, codecRef, def.value, where);
  if (encoded?.kind === 'sql-null') return 'DEFAULT NULL';
  if (encoded !== undefined) return `DEFAULT ${sqliteInlineLiteral(encoded.wire, where)}`;
  // Fallback: codec-less literal defaults follow RawSqlLiteral wire-scalar semantics.
  return `DEFAULT ${sqliteInlineLiteral(def.value, where)}`;
}

async function sqliteRenderDdlColumn(
  column: DdlColumn,
  codecLookup: CodecLookupWithDescriptors,
  table: string,
): Promise<string> {
  if (column.type.includes('AUTOINCREMENT')) {
    return `${quoteIdentifier(column.name)} ${column.type}`;
  }
  const parts = [quoteIdentifier(column.name), column.type];
  if (column.notNull) parts.push('NOT NULL');
  if (column.primaryKey) parts.push('PRIMARY KEY');
  if (column.default) {
    const clause = await sqliteRenderDdlColumnDefault(
      column.default,
      codecLookup,
      column.codecRef,
      {
        table,
        column: column.name,
      },
    );
    if (clause.length > 0) parts.push(clause);
  }
  return parts.join(' ');
}

function sqliteRenderDdlConstraint(constraint: DdlTableConstraint): string {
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
    throw structuredError(
      'CONTRACT.CONSTRAINT_INVALID',
      `The SQLite target does not support CHECK constraints (constraint "${constraint.name}"). The "checkConstraint" capability is Postgres-only — remove the "@@check" / "check()" declaration, or target Postgres.`,
      { meta: { constraintName: constraint.name } },
    );
  }
  const cols = constraint.columns.map(quoteIdentifier).join(', ');
  if (constraint.name !== undefined) {
    return `CONSTRAINT ${quoteIdentifier(constraint.name)} UNIQUE (${cols})`;
  }
  return `UNIQUE (${cols})`;
}

async function sqliteRenderDdlExecuteRequest(
  ast: SqliteDdlNode,
  codecLookup: CodecLookupWithDescriptors,
): Promise<SqlExecuteRequest> {
  const node = blindCast<SqliteCreateTable, 'SQLite DDL only has create-table'>(ast);
  const ifNotExists = node.ifNotExists ? 'IF NOT EXISTS ' : '';
  const tableRef = quoteIdentifier(node.table);
  const columnDefs = await Promise.all(
    node.columns.map((col) => sqliteRenderDdlColumn(col, codecLookup, node.table)),
  );
  const constraintDefs =
    node.constraints !== undefined ? node.constraints.map(sqliteRenderDdlConstraint) : [];
  const allDefs = [...columnDefs, ...constraintDefs].join(',\n  ');
  return {
    sql: `CREATE TABLE ${ifNotExists}${tableRef} (\n  ${allDefs}\n)`,
    params: [],
  };
}

import type { ContractSignatureRecord, LedgerEntryRecord } from '@internal/contract/types';
import {
  errorDatabasePoliciesReadFailed,
  parseSignatureRowSafely,
  withLedgerReadErrorHandling,
  withSignatureReadErrorHandling,
} from '@internal/errors/execution';
import {
  contractColumns,
  contractTableNames,
  errorPrismaTablesMissing,
  isUndeclaredOtherMigrationToolTable,
  readColumnDefault,
  unlessPrismaContractSpace,
} from '@internal/family-sql/control';
import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import { codecForRef, type DataType } from '@internal/framework-components/codec';
import {
  APP_SPACE_ID,
  type ContractSignatureDestination,
  type ContractSignatureInsert,
  type ControlStack,
  type DatabaseConfigRecord,
  type DatabasePolicies,
} from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import {
  type AnyQueryAst,
  type DdlColumn,
  type DdlNode,
  isDdlNode,
  type LoweredStatement,
  type SqlExecuteRequest,
} from '@internal/sql-relational-core/ast';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { assembleMysqlCodecRegistry, type MysqlCodecRegistry } from '@internal/target-mysql/codecs';
import { PRISMA_TABLE_NAMES, PRISMA_TABLES_LOCATIONS } from '@internal/target-mysql/contract-free';
import type { MysqlCreateTable, MysqlDdlNode, MysqlDdlVisitor } from '@internal/target-mysql/ddl';
import { mysqlQueryNotYetSupported } from '@internal/target-mysql/errors';
import { readMysqlVersionText } from '@internal/target-mysql/server-version';
import { withSignatureLock } from '@internal/target-mysql/signature-lock';
import { isStructuredError, structuredError } from '@internal/utils/structured-error';
import { prismaTableExists, readPrismaTablesState } from '../prisma-tables-state';
import {
  decodeMysqlSignatureRow,
  readSignatureResult,
  selectSignatureRows,
} from '../signature-read';
import { renderMysqlColumnDefault, renderMysqlCreateTable } from './ddl-renderer';
import { declaredIndexes } from './declared-indexes';
import { introspectDeclaredViews, type MysqlViewColumnType } from './introspect-views';
import { buildMysqlSchemaIR, type MysqlCatalogRows } from './introspection';
import { errorReleaseCandidateTablesLeft } from './release-candidate-tables-error';
import {
  compareAndSwapSignatureRow,
  deleteSignatureRow,
  insertLedgerRow,
  insertSignatureRow,
  readLedgerEntries,
  readStoredPolicies,
  recordPolicies,
  upsertSignatureRow,
} from './signature-ledger';

const SIGNATURES_TABLE = PRISMA_TABLE_NAMES.signatures;
const LEDGER_TABLE = PRISMA_TABLE_NAMES.ledger;
/** Where messages say the policies are recorded: named as a table, so nobody reads it as the project's `prisma.config.ts`. */
const DATABASE_CONFIG_LOCATION = `the table ${PRISMA_TABLE_NAMES.config}`;

/** Reads the catalog of the driver's database as MySQL reports it. A target that extends MySQL reads its own catalog and converts its rows to MySQL's form, so MySQL's introspection reads them unchanged. */
export type MysqlCatalogReader = (
  driver: SqlControlDriverInstance<string>,
) => Promise<MysqlCatalogRows>;

/** What a target that extends MySQL gives the MySQL control adapter. */
export interface MysqlControlAdapterOptions {
  readonly readCatalog: MysqlCatalogReader;
  /** The type of a view's column in MySQL's form, from the type the catalog reports and the data type the contract declares for the column. Without it the reported type stands. */
  readonly viewColumnType?: MysqlViewColumnType;
}

/** A DDL node MySQL does not build, such as one another target's visitor accepts. */
function unsupportedDdl(ast: DdlNode): Error {
  return structuredError(
    'RUNTIME.DDL_UNSUPPORTED',
    `The MySQL and MariaDB control adapter cannot lower the DDL node "${ast.kind}".`,
    { meta: { surface: 'control-adapter', kind: ast.kind } },
  );
}

/**
 * The MySQL control adapter, for MySQL or a target that extends it. It introspects the connection's database from `information_schema`, reads and writes Prisma's own tables, which the target's `_prisma` contract space creates, takes the signature lock, and runs work in a transaction. Query lowering refuses with `RUNTIME.AST_UNSUPPORTED`.
 */
export class MysqlControlAdapter<TargetId extends string> implements SqlControlAdapter<TargetId> {
  readonly familyId = 'sql' as const;
  readonly signatureLocation = SIGNATURES_TABLE;
  readonly databaseConfigLocation = DATABASE_CONFIG_LOCATION;

  /** `declaredDataTypes` are the stack's data types, which introspection resolves each column's reported type over. */
  constructor(
    private readonly codecRegistry: MysqlCodecRegistry,
    private readonly declaredDataTypes: readonly DataType[],
    readonly targetId: TargetId,
    private readonly readCatalog: MysqlCatalogReader,
    private readonly viewColumnType?: MysqlViewColumnType,
  ) {}

  lower(ast: AnyQueryAst | DdlNode): LoweredStatement {
    if (isDdlNode(ast)) {
      throw structuredError(
        'RUNTIME.DDL_UNSUPPORTED',
        'lower() cannot lower DDL: DDL default literals require inline codec encoding, which is async. Use lowerToExecuteRequest().',
        { meta: { surface: 'control-adapter' } },
      );
    }
    throw mysqlQueryNotYetSupported('Lowering queries');
  }

  async lowerToExecuteRequest(ast: AnyQueryAst | MysqlDdlNode): Promise<SqlExecuteRequest> {
    if (!isDdlNode(ast)) throw mysqlQueryNotYetSupported('Lowering queries');
    if (typeof ast.accept !== 'function') throw unsupportedDdl(ast);
    const visitor: MysqlDdlVisitor<Promise<SqlExecuteRequest>> = {
      createTable: (node: MysqlCreateTable) => renderMysqlCreateTable(node, this.codecRegistry),
    };
    return ast.accept(
      new Proxy(visitor, {
        get: (target, method) =>
          Reflect.get(target, method) ?? (() => Promise.reject(unsupportedDdl(ast))),
      }),
    );
  }

  async renderColumnDefault(column: DdlColumn, table: string): Promise<string> {
    if (column.default === undefined) return '';
    return renderMysqlColumnDefault(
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

  async readSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
  ): Promise<ContractSignatureRecord | null> {
    const result = await readSignatureResult(driver, space);
    if (result.kind === 'earlier-contract')
      throw errorReleaseCandidateTablesLeft(result.tablesLeft);
    return result.kind === 'present' ? result.record : null;
  }

  /**
   * Reads the database's config from the one row of `prisma_config`, whatever `prisma_signatures` holds. A database without the table records no policies, which only the server's answer that the table does not exist shows: `information_schema` also hides a table the role holds no grant on. A database that still has a table of the Prisma contract space's earlier contract, the release candidates', is behind, and a command that changes the database brings it up to date first. A read that fails, such as one the role may not make, fails closed.
   */
  async readDatabaseConfig(
    driver: SqlControlDriverInstance<TargetId>,
  ): Promise<DatabaseConfigRecord> {
    try {
      const { releaseCandidateTablesLeft } = await readPrismaTablesState(driver);
      if (releaseCandidateTablesLeft !== undefined) {
        throw errorReleaseCandidateTablesLeft(releaseCandidateTablesLeft);
      }
      if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.config))) {
        return { policies: undefined };
      }
      return { policies: await readStoredPolicies(driver) };
    } catch (error) {
      if (isStructuredError(error)) throw error;
      throw errorDatabasePoliciesReadFailed({
        why: error instanceof Error ? error.message : String(error),
        databaseConfigLocation: DATABASE_CONFIG_LOCATION,
        cause: error,
      });
    }
  }

  async readAllSignatures(
    driver: SqlControlDriverInstance<TargetId>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    return withSignatureReadErrorHandling(
      async () => {
        const { signaturesTable, releaseCandidateTablesLeft } = await readPrismaTablesState(driver);
        if (releaseCandidateTablesLeft !== undefined) {
          throw errorReleaseCandidateTablesLeft(releaseCandidateTablesLeft);
        }
        const signatures = new Map<string, ContractSignatureRecord>();
        if (signaturesTable === 'missing') return signatures;
        for (const row of await selectSignatureRows(driver, undefined)) {
          const space = String(row['space']);
          signatures.set(
            space,
            parseSignatureRowSafely(row, () => decodeMysqlSignatureRow(row), {
              space,
              signatureLocation: SIGNATURES_TABLE,
            }),
          );
        }
        return signatures;
      },
      { space: APP_SPACE_ID, signatureLocation: SIGNATURES_TABLE },
    );
  }

  async readLedger(
    driver: SqlControlDriverInstance<TargetId>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]> {
    return withLedgerReadErrorHandling(
      async () => {
        const found = await unlessPrismaContractSpace(
          space,
          async () => (await readPrismaTablesState(driver)).releaseCandidateTablesLeft,
        );
        if (found !== undefined) throw errorReleaseCandidateTablesLeft(found);
        return (await readLedgerEntries(driver, space)) ?? [];
      },
      { space, ledgerLocation: LEDGER_TABLE },
    );
  }

  async insertSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<void> {
    if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
      throw errorPrismaTablesMissing({
        missing: [PRISMA_TABLE_NAMES.signatures],
        locations: PRISMA_TABLES_LOCATIONS,
        signatureLocation: this.signatureLocation,
      });
    }
    await insertSignatureRow(driver, space, destination);
  }

  async initSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    destination: ContractSignatureDestination,
  ): Promise<void> {
    await upsertSignatureRow(driver, space, destination);
  }

  /** The database's policies are the one row of `prisma_config`. The signature writes record them beside the application space's signature, in the same transaction, and the runner calls this for a run that changes only the policies. */
  async recordDatabasePolicies(
    driver: SqlControlDriverInstance<TargetId>,
    policies: DatabasePolicies,
  ): Promise<void> {
    await recordPolicies(driver, policies);
  }

  async updateSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    expectedFrom: string,
    destination: ContractSignatureDestination,
  ): Promise<boolean> {
    return compareAndSwapSignatureRow(driver, space, expectedFrom, destination);
  }

  async deleteSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    storageHash: string,
  ): Promise<boolean> {
    return deleteSignatureRow(driver, space, storageHash);
  }

  async writeLedgerEntry(
    driver: SqlControlDriverInstance<TargetId>,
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
    await insertLedgerRow(driver, space, entry);
  }

  /** Takes no lock: MySQL's `GET_LOCK` lives for the session, not the transaction, so {@link holdSignatureLock} takes it around the transaction instead. */
  async lockSignature(_driver: SqlControlDriverInstance<TargetId>): Promise<void> {}

  /** Takes `GET_LOCK` before `work` runs and releases it when `work` ends: MySQL keeps the lock for the session, not the transaction, so `db sign` holds it around the transaction that writes the signatures. */
  async holdSignatureLock<T>(
    driver: SqlControlDriverInstance<TargetId>,
    work: () => Promise<T>,
  ): Promise<T> {
    return withSignatureLock(driver, work);
  }

  async withTransaction<T>(
    driver: SqlControlDriverInstance<TargetId>,
    fn: () => Promise<T>,
  ): Promise<T> {
    return this.#inTransaction(driver, fn);
  }

  async #inTransaction<T>(
    driver: SqlControlDriverInstance<TargetId>,
    fn: () => Promise<T>,
  ): Promise<T> {
    await driver.query('START TRANSACTION');
    let result: T;
    try {
      result = await fn();
    } catch (error) {
      try {
        await driver.query('ROLLBACK');
      } catch (rollbackError) {
        if (error instanceof Error && error.cause === undefined) error.cause = rollbackError;
      }
      throw error;
    }
    await driver.query('COMMIT');
    return result;
  }

  async introspect(
    driver: SqlControlDriverInstance<TargetId>,
    contract?: unknown,
  ): Promise<SqlSchemaIR> {
    const columns = contractColumns(contract);
    const declaredTables = contractTableNames(contract);
    const catalog = await this.readCatalog(driver);
    const views = await introspectDeclaredViews(
      driver,
      contract,
      catalog.columns,
      this.declaredDataTypes,
      this.viewColumnType,
    );
    const schema = await buildMysqlSchemaIR(
      {
        ...catalog,
        tables: catalog.tables.filter(
          (table) => !isUndeclaredOtherMigrationToolTable(table, declaredTables),
        ),
        databaseVersionText: await readMysqlVersionText(driver),
      },
      this.declaredDataTypes,
      async (tableName, columnName, rawDefault, body) => {
        const column = columns.columnOf(undefined, tableName, columnName);
        const codec =
          column === undefined ? undefined : codecForRef(this.codecRegistry, column.codecRef);
        if (codec === undefined) return {};
        return readColumnDefault(
          codec,
          { literal: { kind: 'value', body }, raw: rawDefault },
          undefined,
        );
      },
      declaredIndexes(contract),
    );
    return Object.keys(views).length === 0
      ? schema
      : new SqlSchemaIR({
          tables: schema.tables,
          views,
          databaseVersionText: schema.databaseVersionText,
        });
  }
}

/** The control adapter of MySQL, or of a target that extends it, for the stack the adapter descriptor is given. */
export function createMysqlControlAdapter<TargetId extends string>(
  stack: ControlStack<'sql', TargetId>,
  options: MysqlControlAdapterOptions,
): SqlControlAdapter<TargetId> {
  return new MysqlControlAdapter(
    assembleMysqlCodecRegistry(stack.target, stack.extensions),
    stack.declaredDataTypes.map(({ type }) => type),
    stack.target.targetId,
    options.readCatalog,
    options.viewColumnType,
  );
}

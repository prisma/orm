import type { ContractSignatureRecord, LedgerEntryRecord } from '@internal/contract/types';
import {
  parseSignatureRowSafely,
  withSignatureReadErrorHandling,
} from '@internal/errors/execution';
import { contractColumns, readColumnDefault } from '@internal/family-sql/control';
import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import { codecForRef, type DataType } from '@internal/framework-components/codec';
import {
  APP_SPACE_ID,
  type ContractSignatureDestination,
  type ContractSignatureInsert,
  type ControlStack,
  DATABASE_POLICIES_META_KEY,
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
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { assembleMysqlCodecRegistry, type MysqlCodecRegistry } from '@internal/target-mysql/codecs';
import {
  buildControlTableBootstrapQueries,
  buildSignBootstrapQueries,
} from '@internal/target-mysql/contract-free';
import { LEDGER_TABLE_NAME, MARKER_TABLE_NAME } from '@internal/target-mysql/control-tables';
import type { MysqlCreateTable, MysqlDdlNode, MysqlDdlVisitor } from '@internal/target-mysql/ddl';
import { mysqlQueryNotYetSupported } from '@internal/target-mysql/errors';
import { readMysqlVersionText } from '@internal/target-mysql/server-version';
import { withSignatureLock } from '@internal/target-mysql/signature-lock';
import { structuredError } from '@internal/utils/structured-error';
import { decodeMysqlSignatureRow, readSignatureResult, readSignatureRows } from '../signature-read';
import { renderMysqlColumnDefault, renderMysqlCreateTable } from './ddl-renderer';
import { declaredIndexes } from './declared-indexes';
import { buildMysqlSchemaIR, type MysqlCatalogRows } from './introspection';
import {
  compareAndSwapSignatureRow,
  insertLedgerRow,
  insertSignatureRow,
  readLedgerEntries,
  recordPoliciesInAppSignature,
  upsertSignatureRow,
} from './signature-ledger';

/** Reads the catalog of the driver's database as MySQL reports it. A target that extends MySQL reads its own catalog and converts its rows to MySQL's form, so MySQL's introspection reads them unchanged. */
export type MysqlCatalogReader = (
  driver: SqlControlDriverInstance<string>,
) => Promise<MysqlCatalogRows>;

/** What a target that extends MySQL gives the MySQL control adapter. */
export interface MysqlControlAdapterOptions {
  readonly readCatalog: MysqlCatalogReader;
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
 * The MySQL control adapter, for MySQL or a target that extends it. It introspects the connection's database from `information_schema`, creates, reads and writes the signature and ledger tables, takes the signature lock, and runs work in a transaction. Query lowering refuses with `RUNTIME.AST_UNSUPPORTED`.
 */
export class MysqlControlAdapter<TargetId extends string> implements SqlControlAdapter<TargetId> {
  readonly familyId = 'sql' as const;
  readonly signatureLocation = MARKER_TABLE_NAME;
  readonly databaseConfigLocation =
    `the application space's contract signature in ${MARKER_TABLE_NAME}`;

  /** `declaredDataTypes` are the stack's data types, which introspection resolves each column's reported type over. */
  constructor(
    private readonly codecRegistry: MysqlCodecRegistry,
    private readonly declaredDataTypes: readonly DataType[],
    readonly targetId: TargetId,
    private readonly readCatalog: MysqlCatalogReader,
  ) {}

  bootstrapControlTableQueries(): readonly MysqlDdlNode[] {
    return buildControlTableBootstrapQueries();
  }

  bootstrapSignQueries(): readonly MysqlDdlNode[] {
    return buildSignBootstrapQueries();
  }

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
    return result.kind === 'present' ? result.record : null;
  }

  /** MySQL and MariaDB record the database's policies in the application space's signature, under `meta.policies`, so its config is read from that signature. */
  async readDatabaseConfig(
    driver: SqlControlDriverInstance<TargetId>,
  ): Promise<DatabaseConfigRecord> {
    const signature = await this.readSignature(driver, APP_SPACE_ID);
    return { policies: signature?.meta[DATABASE_POLICIES_META_KEY] };
  }

  async readAllSignatures(
    driver: SqlControlDriverInstance<TargetId>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    return withSignatureReadErrorHandling(
      async () => {
        const signatures = new Map<string, ContractSignatureRecord>();
        for (const row of (await readSignatureRows(driver, undefined)) ?? []) {
          const space = String(row['space']);
          signatures.set(
            space,
            parseSignatureRowSafely(row, () => decodeMysqlSignatureRow(row), {
              space,
              signatureLocation: MARKER_TABLE_NAME,
            }),
          );
        }
        return signatures;
      },
      { space: APP_SPACE_ID, signatureLocation: MARKER_TABLE_NAME },
    );
  }

  async readLedger(
    driver: SqlControlDriverInstance<TargetId>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]> {
    return withSignatureReadErrorHandling(() => readLedgerEntries(driver, space), {
      space: space ?? '*',
      signatureLocation: LEDGER_TABLE_NAME,
    });
  }

  async insertSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<void> {
    await insertSignatureRow(driver, space, destination);
  }

  async initSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    destination: ContractSignatureDestination,
  ): Promise<void> {
    await upsertSignatureRow(driver, space, destination);
  }

  /** MySQL and MariaDB record the database's policies in the application space's signature; see {@link recordPoliciesInAppSignature}. */
  async recordDatabasePolicies(
    driver: SqlControlDriverInstance<TargetId>,
    policies: DatabasePolicies,
  ): Promise<void> {
    await recordPoliciesInAppSignature(driver, policies);
  }

  async updateSignature(
    driver: SqlControlDriverInstance<TargetId>,
    space: string,
    expectedFrom: string,
    destination: ContractSignatureDestination,
  ): Promise<boolean> {
    return compareAndSwapSignatureRow(driver, space, expectedFrom, destination);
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

  /** Takes `GET_LOCK` before `work` runs and releases it when `work` ends, so `db sign` creates the signature table, whose DDL would end a transaction, under the lock. */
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
    return buildMysqlSchemaIR(
      {
        ...(await this.readCatalog(driver)),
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
  );
}

import type {
  ConnectionInfo,
  IsolationLevel,
  SqlDriverAdapter,
  SqlMigrationAwareDriverAdapterFactory,
  SqlQuery,
  SqlQueryable,
  SqlResultSet,
  Transaction,
  TransactionOptions,
} from '@prisma/driver-adapter-utils'
import { Debug, DriverAdapterError } from '@prisma/driver-adapter-utils'
import { Mutex } from 'async-mutex'
import type { Database as BetterSQLite3, Options as BetterSQLite3Options } from 'better-sqlite3'
import Database from 'better-sqlite3'

import { name as packageName } from '../package.json'
import { getColumnTypes, mapArg, mapRow, Row } from './conversion'
import { convertDriverError } from './errors'

const debug = Debug('prisma:driver-adapter:better-sqlite3')

type StdClient = BetterSQLite3

type BetterSQLite3ResultSet = {
  declaredTypes: Array<string | null>
  columnNames: string[]
  values: unknown[][]
}

type BetterSQLite3Meta = {
  /**
   * the total number of rows that were inserted, updated, or deleted by an operation.
   */
  changes: number

  /**
   * The rowid of the last row inserted into the database.
   */
  lastInsertRowid: number | bigint
}

type Placeholder =
  | { kind: 'anonymous' }
  | { kind: 'positional'; index: number; key: string }
  | { kind: 'named'; name: string }

/**
 * better-sqlite3 binds anonymous `?` from an array, while `?NNN` and `:name`
 * placeholders require a named object (`{ 1: v }` / `{ name: v }`). Scan `sql`
 * for placeholders outside quotes/comments and return the arguments to pass to
 * `.bind()`. Anonymous-only queries keep the plain array in a single slot.
 */
function bindArgs(sql: string, args: unknown[]): unknown[] {
  const placeholders: Placeholder[] = []
  let i = 0
  while (i < sql.length) {
    const char = sql[i]
    if (char === "'" || char === '"' || char === '`') {
      i++
      while (i < sql.length) {
        if (sql[i] === char) {
          if (sql[i + 1] === char) {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      continue
    }
    if (char === '[') {
      i++
      while (i < sql.length && sql[i] !== ']') i++
      i++
      continue
    }
    if (char === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
      continue
    }
    if (char === '/' && sql[i + 1] === '*') {
      i += 2
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (char === '?') {
      let j = i + 1
      while (j < sql.length && sql[j] >= '0' && sql[j] <= '9') j++
      const key = sql.slice(i + 1, j)
      const index = key.length > 0 ? Number(key) : 0
      placeholders.push(index > 0 ? { kind: 'positional', index, key } : { kind: 'anonymous' })
      i = j
      continue
    }
    if (char === ':' && /[A-Za-z_]/.test(sql[i + 1] ?? '')) {
      let j = i + 1
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++
      placeholders.push({ kind: 'named', name: sql.slice(i + 1, j) })
      i = j
      continue
    }
    i++
  }

  if (!placeholders.some((p) => p.kind !== 'anonymous')) {
    return [args]
  }

  const bound: Record<string, unknown> = Object.create(null)
  // SQLite keeps the first spelling of each slot (e.g. `?01` before `?1` expects key "01").
  const slotKeys = new Map<number, string>()
  const namedSlots = new Map<string, number>()
  let maxIndex = 0
  for (const placeholder of placeholders) {
    if (placeholder.kind === 'positional') {
      if (!slotKeys.has(placeholder.index)) {
        slotKeys.set(placeholder.index, placeholder.key)
        bound[placeholder.key] = args[placeholder.index - 1]
      }
      maxIndex = Math.max(maxIndex, placeholder.index)
    } else if (placeholder.kind === 'named') {
      // Args carry no name metadata, so named params bind in order of first
      // appearance; declaration-order TypedSQL (`:second, :first`) can misbind.
      if (!namedSlots.has(placeholder.name)) {
        const slot = ++maxIndex
        namedSlots.set(placeholder.name, slot)
        if (!slotKeys.has(slot)) {
          slotKeys.set(slot, placeholder.name)
          bound[placeholder.name] = args[slot - 1]
        }
      }
    } else {
      maxIndex++
    }
  }

  if (args.length > maxIndex) {
    throw new RangeError('Too many parameter values were provided')
  }

  const positional: unknown[] = []
  for (let slot = 1; slot <= maxIndex; slot++) {
    if (!slotKeys.has(slot)) {
      positional.push(args[slot - 1])
    }
  }
  return positional.length > 0 ? [positional, bound] : [bound]
}

class BetterSQLite3Queryable<ClientT extends StdClient> implements SqlQueryable {
  readonly provider = 'sqlite'
  readonly adapterName = packageName

  protected readonly lock = new Mutex()

  constructor(
    protected readonly client: ClientT,
    protected readonly adapterOptions?: PrismaBetterSqlite3Options,
  ) {}

  /**
   * Execute a query given as SQL, interpolating the given parameters.
   */
  async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
    const tag = '[js::queryRaw]'
    debug(`${tag} %O`, query)

    const { columnNames, declaredTypes, values } = await this.performIO(query)
    const rows = values as Array<Row>

    const columnTypes = getColumnTypes(declaredTypes, rows)

    return {
      columnNames,
      columnTypes,
      rows: rows.map((row) => mapRow(row, columnTypes)),
    }
  }

  /**
   * Execute a query given as SQL, interpolating the given parameters and
   * returning the number of affected rows.
   * Note: Queryable expects a u64, but napi.rs only supports u32.
   */
  async executeRaw(query: SqlQuery): Promise<number> {
    const tag = '[js::executeRaw]'
    debug(`${tag} %O`, query)

    return (await this.executeIO(query)).changes
  }

  /**
   * Run a query against the database, returning the result set.
   * Should the query fail due to a connection error, the connection is
   * marked as unhealthy.
   */
  private async executeIO(query: SqlQuery): Promise<BetterSQLite3Meta> {
    const release = await this.lock.acquire()
    try {
      const args = query.args.map((arg, i) => mapArg(arg, query.argTypes[i], this.adapterOptions))
      const stmt = this.client.prepare(query.sql).bind(...bindArgs(query.sql, args))
      return stmt.run()
    } catch (e) {
      this.onError(e)
    } finally {
      release()
    }
  }

  /**
   * Run a query against the database, returning the result set.
   * Should the query fail due to a connection error, the connection is
   * marked as unhealthy.
   */
  private async performIO(query: SqlQuery): Promise<BetterSQLite3ResultSet> {
    const release = await this.lock.acquire()
    try {
      const args = query.args.map((arg, i) => mapArg(arg, query.argTypes[i], this.adapterOptions))
      const stmt = this.client.prepare(query.sql).bind(...bindArgs(query.sql, args))

      // Queries that do not return data (e.g. inserts) cannot call stmt.raw()/stmt.columns(). => Use stmt.run() instead.
      if (!stmt.reader) {
        stmt.run()
        return {
          columnNames: [],
          declaredTypes: [],
          values: [],
        }
      }

      const columns = stmt.columns()

      return {
        declaredTypes: columns.map((column) => column.type),
        columnNames: columns.map((column) => column.name),
        values: stmt.raw().all() as unknown[][],
      }
    } catch (e) {
      this.onError(e)
    } finally {
      release()
    }
  }

  protected onError(error: any): never {
    debug('Error in performIO: %O', error)
    throw new DriverAdapterError(convertDriverError(error))
  }
}

class BetterSQLite3Transaction extends BetterSQLite3Queryable<StdClient> implements Transaction {
  readonly #unlockParent: () => void

  constructor(
    client: StdClient,
    readonly options: TransactionOptions,
    adapterOptions: PrismaBetterSqlite3Options | undefined,
    unlockParent: () => void,
  ) {
    super(client, adapterOptions)
    this.#unlockParent = unlockParent
  }

  commit(): Promise<void> {
    debug(`[js::commit]`)
    this.#unlockParent()
    return Promise.resolve()
  }

  rollback(): Promise<void> {
    debug(`[js::rollback]`)
    this.#unlockParent()
    return Promise.resolve()
  }

  async createSavepoint(name: string): Promise<void> {
    await this.executeRaw({ sql: `SAVEPOINT ${name}`, args: [], argTypes: [] })
  }

  async rollbackToSavepoint(name: string): Promise<void> {
    await this.executeRaw({ sql: `ROLLBACK TO ${name}`, args: [], argTypes: [] })
  }

  async releaseSavepoint(name: string): Promise<void> {
    await this.executeRaw({ sql: `RELEASE SAVEPOINT ${name}`, args: [], argTypes: [] })
  }
}

export class PrismaBetterSqlite3Adapter extends BetterSQLite3Queryable<StdClient> implements SqlDriverAdapter {
  readonly #maxBindValues: number | undefined

  constructor(client: StdClient, adapterOptions?: PrismaBetterSqlite3Options) {
    super(client, adapterOptions)
    this.#maxBindValues = readMaxBindValues(client)
  }

  getConnectionInfo(): ConnectionInfo {
    return {
      maxBindValues: this.#maxBindValues,
      supportsRelationJoins: false,
    }
  }

  async executeScript(script: string): Promise<void> {
    const release = await this.lock.acquire()
    try {
      this.client.exec(script)
    } catch (e) {
      this.onError(e)
    } finally {
      release()
    }
  }

  async startTransaction(isolationLevel?: IsolationLevel): Promise<Transaction> {
    if (isolationLevel && isolationLevel !== 'SERIALIZABLE') {
      throw new DriverAdapterError({
        kind: 'InvalidIsolationLevel',
        level: isolationLevel,
      })
    }

    const options: TransactionOptions = {
      usePhantomQuery: false,
    }

    const tag = '[js::startTransaction]'
    debug('%s options: %O', tag, options)

    const release = await this.lock.acquire()

    try {
      this.client.prepare('BEGIN').run()

      return new BetterSQLite3Transaction(this.client, options, this.adapterOptions, release)
    } catch (e) {
      // the lock must stay held on success, until the transaction is committed or rolled back,
      // hence `catch` and not `finally`.
      release()
      this.onError(e)
    }
  }

  dispose(): Promise<void> {
    this.client.close()
    return Promise.resolve()
  }
}

type BetterSQLite3InputParams = BetterSQLite3Options & {
  url: ':memory:' | (string & {})
}

export type PrismaBetterSqlite3Options = {
  shadowDatabaseUrl?: string
  timestampFormat?: 'iso8601' | 'unixepoch-ms'
}

export class PrismaBetterSqlite3AdapterFactory implements SqlMigrationAwareDriverAdapterFactory {
  readonly provider = 'sqlite'
  readonly adapterName = packageName

  readonly #config: BetterSQLite3InputParams
  readonly #options?: PrismaBetterSqlite3Options

  constructor(config: BetterSQLite3InputParams, options?: PrismaBetterSqlite3Options) {
    this.#config = config
    this.#options = options
  }

  connect(): Promise<SqlDriverAdapter> {
    return Promise.resolve(new PrismaBetterSqlite3Adapter(createBetterSQLite3Client(this.#config), this.#options))
  }

  connectToShadowDb(): Promise<SqlDriverAdapter> {
    const url = this.#options?.shadowDatabaseUrl ?? ':memory:'
    return Promise.resolve(
      new PrismaBetterSqlite3Adapter(createBetterSQLite3Client({ ...this.#config, url }), this.#options),
    )
  }
}

/**
 * SQLite's bind parameter limit is set at compile time: 999 before SQLite 3.32.0, 32766 since.
 * Read it from the loaded build so the query interpreter doesn't fall back to the old 999 default.
 * Returns `undefined` (keeping that default) when the build doesn't report it.
 */
function readMaxBindValues(client: StdClient): number | undefined {
  const options = client.pragma('compile_options') as Array<{ compile_options: string }>
  const option = options.find(({ compile_options }) => compile_options.startsWith('MAX_VARIABLE_NUMBER='))
  const value = Number(option?.compile_options.slice('MAX_VARIABLE_NUMBER='.length))
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function createBetterSQLite3Client(input: BetterSQLite3InputParams): StdClient {
  const { url, ...config } = input
  const dbPath = url.replace(/^file:/, '')
  const db = new Database(dbPath, config)
  db.defaultSafeIntegers(true)
  return db
}

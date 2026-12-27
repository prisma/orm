/* eslint-disable @typescript-eslint/require-await */

import type {
  ColumnType,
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
// @ts-ignore: this is used to avoid the `Module '"<path>/node_modules/@types/pg/index"' has no default export.` error.
import pg from 'pg'
import { parse as parseConnectionString } from 'pg-connection-string'

import { name as packageName } from '../package.json'
import { FIRST_NORMAL_OBJECT_ID } from './constants'
import { customParsers, fieldToColumnType, mapArg, UnsupportedNativeDataType } from './conversion'
import { convertDriverError, isDriverError } from './errors'

const types = pg.types

const debug = Debug('prisma:driver-adapter:pg')

type StdClient = pg.Pool
type TransactionClient = pg.PoolClient

function isPgPoolLike(poolOrConfig: unknown): poolOrConfig is pg.Pool {
  if (typeof poolOrConfig !== 'object' || poolOrConfig === null) {
    return false
  }
  const candidate = poolOrConfig as Record<string, unknown>
  return (
    typeof candidate.query === 'function' &&
    typeof candidate.connect === 'function' &&
    typeof candidate.end === 'function' &&
    typeof candidate.on === 'function' &&
    typeof candidate.removeListener === 'function' &&
    typeof candidate.options === 'object' &&
    candidate.options !== null
  )
}

class PgQueryable<ClientT extends StdClient | TransactionClient> implements SqlQueryable {
  readonly provider = 'postgres'
  readonly adapterName = packageName

  // `pg.Client` and `pg.PoolClient` are single connections and don't support
  // concurrent queries (deprecated in pg@8, an error in pg@9), so queries must
  // be serialized. `pg.Pool` handles concurrency itself and must not be
  // serialized, or the whole pool would be limited to one query at a time.
  protected readonly serializeQueries: boolean = true
  // Resolve-only lock: it tracks completion of the previous query and can
  // never carry its error, so a failed query rejects only its own caller.
  #queryLock: Promise<void> = Promise.resolve()

  constructor(
    protected readonly client: ClientT,
    protected readonly pgOptions?: PrismaPgOptions,
  ) {}

  /**
   * Execute a query given as SQL, interpolating the given parameters.
   */
  async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
    const tag = '[js::query_raw]'
    debug(`${tag} %O`, query)

    const { fields, rows } = await this.performIO(query)

    const columnNames = fields.map((field) => field.name)
    let columnTypes: ColumnType[] = []

    try {
      columnTypes = fields.map((field) => fieldToColumnType(field.dataTypeID))
    } catch (e) {
      if (e instanceof UnsupportedNativeDataType) {
        throw new DriverAdapterError({
          kind: 'UnsupportedNativeDataType',
          type: e.type,
        })
      }
      throw e
    }

    const udtParser = this.pgOptions?.userDefinedTypeParser
    if (udtParser) {
      for (let i = 0; i < fields.length; i++) {
        const field = fields[i]
        if (field.dataTypeID >= FIRST_NORMAL_OBJECT_ID && !Object.hasOwn(customParsers, field.dataTypeID)) {
          for (let j = 0; j < rows.length; j++) {
            rows[j][i] = await udtParser(field.dataTypeID, rows[j][i], this)
          }
        }
      }
    }

    return {
      columnNames,
      columnTypes,
      rows,
    }
  }

  /**
   * Execute a query given as SQL, interpolating the given parameters and
   * returning the number of affected rows.
   * Note: Queryable expects a u64, but napi.rs only supports u32.
   */
  async executeRaw(query: SqlQuery): Promise<number> {
    const tag = '[js::execute_raw]'
    debug(`${tag} %O`, query)

    // Note: `rowsAffected` can sometimes be null (e.g., when executing `"BEGIN"`)
    return (await this.performIO(query)).rowCount ?? 0
  }

  /**
   * Run a query against the database, returning the result set.
   * Should the query fail due to a connection error, the connection is
   * marked as unhealthy.
   */
  protected async performIO(query: SqlQuery): Promise<pg.QueryArrayResult<any>> {
    if (!this.serializeQueries) {
      return this.sendQuery(query)
    }
    const previous = this.#queryLock
    let release!: () => void
    this.#queryLock = new Promise((resolve) => (release = resolve))
    await previous
    try {
      return await this.sendQuery(query)
    } finally {
      release()
    }
  }

  protected async sendQuery(query: SqlQuery): Promise<pg.QueryArrayResult<any>> {
    const { sql, args } = query
    const values = args.map((arg, i) => mapArg(arg, query.argTypes[i]))

    try {
      const result = await this.client.query({
        name: this.pgOptions?.statementNameGenerator?.(query),
        text: sql,
        values,
        rowMode: 'array',
        types: {
          getTypeParser: (oid: number, format?) => {
            if (format === 'text' && customParsers[oid]) {
              return customParsers[oid]
            }

            return types.getTypeParser(oid, format)
          },
        },
      })

      return result
    } catch (e) {
      this.onError(e)
    }
  }

  protected onError(error: unknown): never {
    debug('Error in performIO: %O', error)
    throw new DriverAdapterError(convertDriverError(error))
  }
}

class PgTransaction extends PgQueryable<TransactionClient> implements Transaction {
  private closed = false
  private runningStatements = 0
  #releaseError: Error | undefined

  constructor(
    client: pg.PoolClient,
    readonly options: TransactionOptions,
    readonly pgOptions?: PrismaPgOptions,
    readonly cleanup?: () => void,
  ) {
    super(client, pgOptions)
  }

  protected override async performIO(query: SqlQuery): Promise<pg.QueryArrayResult<any>> {
    this.assertOpen()

    this.runningStatements++
    try {
      return await super.performIO(query)
    } finally {
      this.runningStatements--
    }
  }

  protected override async sendQuery(query: SqlQuery): Promise<pg.QueryArrayResult<any>> {
    this.assertOpen()
    return super.sendQuery(query)
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new DriverAdapterError({
        kind: 'TransactionAlreadyClosed',
        cause: 'The transaction has already been committed or rolled back',
      })
    }
  }

  /**
   * Closes the transaction at most once. Once the pool has lent the client to
   * a new owner, a second `release()` would corrupt the pool's bookkeeping, so
   * it is skipped. A client with a statement still running is released with an
   * error so the pool destroys it instead of lending out a busy connection.
   */
  private close(): void {
    if (this.closed) {
      return
    }
    this.closed = true

    try {
      this.cleanup?.()
    } finally {
      if (this.runningStatements > 0) {
        this.client.release(new Error('Transaction closed with a statement still running'))
      } else {
        this.client.release(this.#releaseError)
      }
    }
  }

  async commit(): Promise<void> {
    debug(`[js::commit]`)

    this.close()
  }

  async rollback(): Promise<void> {
    debug(`[js::rollback]`)

    this.close()
  }

  protected override onError(error: unknown): never {
    if (this.#releaseError === undefined && !isDriverError(error)) {
      this.#releaseError = error instanceof Error ? error : new Error(String(error))
    }
    super.onError(error)
  }

  async createSavepoint(name: string): Promise<void> {
    await this.executeRaw({ sql: `SAVEPOINT ${name}`, args: [], argTypes: [] })
  }

  async rollbackToSavepoint(name: string): Promise<void> {
    await this.executeRaw({ sql: `ROLLBACK TO SAVEPOINT ${name}`, args: [], argTypes: [] })
  }

  async releaseSavepoint(name: string): Promise<void> {
    await this.executeRaw({ sql: `RELEASE SAVEPOINT ${name}`, args: [], argTypes: [] })
  }
}

export type PrismaPgOptions = {
  /**
   * The name of the schema to use in generated queries. When not set, the `?schema=` parameter of the
   * connection string is used, including the connection string of a pre-built `pg.Pool`. Raw queries are
   * not affected: they resolve unqualified names through the connection's `search_path`. Qualify the
   * name in raw SQL (`"mySchema"."User"`), or set the search path on the database role
   * (`ALTER ROLE ... SET search_path = ...`). The adapter does not set it itself, because behind a
   * connection pooler in transaction mode a session setting is shared with the pooler's other clients.
   */
  schema?: string
  /**
   * Whether to call `pool.end()` on an externally provided pool when the adapter is disposed.
   * Defaults to `false`.
   */
  disposeExternalPool?: boolean
  /** Callback attached to the pool's 'error' events. */
  onPoolError?: (err: Error) => void
  /** Callback attached to connection's 'error' events. */
  onConnectionError?: (err: Error) => void
  /**
   * Optional parser for user-defined types. Called with the type's OID, the value to parse, and
   * a queryable for performing additional queries if necessary.
   */
  userDefinedTypeParser?: UserDefinedTypeParser
  /**
   * Optional function to generate names for prepared statements. The generated strings are passed
   * as the `name` property in the query to `pg.Client#query()`, which uses them to cache the
   * underlying statements. If not provided, prepared statements are not cached.
   */
  statementNameGenerator?: StatementNameGenerator
}

export type UserDefinedTypeParser = (oid: number, value: unknown, adapter: SqlQueryable) => Promise<unknown>
export type StatementNameGenerator = (query: SqlQuery) => string

export class PrismaPgAdapter extends PgQueryable<StdClient> implements SqlDriverAdapter {
  protected override readonly serializeQueries = false

  constructor(
    client: StdClient,
    protected readonly pgOptions?: PrismaPgOptions,
    private readonly release?: () => Promise<void>,
  ) {
    super(client)
  }

  async startTransaction(isolationLevel?: IsolationLevel): Promise<Transaction> {
    const options: TransactionOptions = {
      usePhantomQuery: false,
    }

    const tag = '[js::startTransaction]'
    debug('%s options: %O', tag, options)

    const conn = await this.client.connect().catch((error) => this.onError(error))
    const onError = (err: Error) => {
      debug(`Error from pool connection: ${err.message} %O`, err)
      this.pgOptions?.onConnectionError?.(err)
    }
    conn.on('error', onError)

    const cleanup = () => {
      conn.removeListener('error', onError)
    }

    try {
      const tx = new PgTransaction(conn, options, this.pgOptions, cleanup)
      await tx.executeRaw({ sql: 'BEGIN', args: [], argTypes: [] })
      if (isolationLevel) {
        await tx.executeRaw({
          sql: `SET TRANSACTION ISOLATION LEVEL ${isolationLevel}`,
          args: [],
          argTypes: [],
        })
      }
      return tx
    } catch (error) {
      cleanup()
      conn.release(error)
      this.onError(error)
    }
  }

  async executeScript(script: string): Promise<void> {
    // FIXME: there's no guarantee that the semicolon is between statements
    // and not inside one.
    const statements = script
      .split(';')
      .map((stmt) => stmt.trim())
      .filter((stmt) => stmt.length > 0)

    for (const stmt of statements) {
      try {
        await this.client.query(stmt)
      } catch (error) {
        this.onError(error)
      }
    }
  }

  getConnectionInfo(): ConnectionInfo {
    return {
      schemaName: this.pgOptions?.schema,
      supportsRelationJoins: true,
    }
  }

  async dispose(): Promise<void> {
    return this.release?.()
  }

  underlyingDriver(): pg.Pool {
    return this.client
  }
}

const unsupportedConnectionStringMessage =
  'Cannot create the shadow database connection: the connection string is not a valid URL'

/**
 * Returns a copy of the pool config that connects to `database`.
 *
 * `pg` merges `connectionString` over the other fields, so the database named in the URL
 * would win over `database`. The URL has to be rewritten too.
 */
export function withDatabase(config: pg.PoolConfig, database: string): pg.PoolConfig {
  const { connectionString } = config
  if (connectionString === undefined || connectionString === '') {
    return { ...config, database }
  }

  if (connectionString.charAt(0) === '/') {
    const host = connectionString.split(' ')[0]
    return { ...config, host, database, connectionString: undefined }
  }

  if (/^socket:/i.test(connectionString)) {
    return { ...config, connectionString: withSocketDatabase(connectionString, database), database }
  }

  const parts = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)[^?#]*(.*)$/i.exec(connectionString)
  if (parts === null) {
    throw new Error(unsupportedConnectionStringMessage)
  }
  const [, schemeAndAuthority, queryAndFragment] = parts
  return {
    ...config,
    connectionString: `${schemeAndAuthority}/${encodeURIComponent(database)}${queryAndFragment}`,
    database,
  }
}

function withSocketDatabase(connectionString: string, database: string): string {
  const fragmentStart = connectionString.search(/#|$/)
  const beforeFragment = connectionString.slice(0, fragmentStart)
  const fragment = connectionString.slice(fragmentStart)
  const queryStart = beforeFragment.search(/\?|$/)
  const base = beforeFragment.slice(0, queryStart)
  const query = beforeFragment.slice(queryStart + 1)
  const params = query.split('&').filter((param) => param !== '' && !new URLSearchParams(param).has('db'))
  params.push(`db=${encodeURIComponent(database)}`)
  return `${base}?${params.join('&')}${fragment}`
}

export class PrismaPgAdapterFactory implements SqlMigrationAwareDriverAdapterFactory {
  readonly provider = 'postgres'
  readonly adapterName = packageName
  private readonly config: pg.PoolConfig
  private externalPool: pg.Pool | null

  constructor(
    poolOrConfig: pg.Pool | pg.PoolConfig | string,
    private readonly options?: PrismaPgOptions,
  ) {
    if (isPgPoolLike(poolOrConfig)) {
      this.externalPool = poolOrConfig
      this.config = poolOrConfig.options
    } else {
      this.externalPool = null
      this.config = typeof poolOrConfig === 'string' ? { connectionString: poolOrConfig } : poolOrConfig
    }

    const schema = options?.schema ?? schemaFromConnectionString(this.config.connectionString)
    if (schema !== undefined) {
      this.options = { ...options, schema }
    }
  }

  private attachIdleClientErrorListener(client: pg.Pool): () => void {
    const onIdleClientError = (err: Error) => {
      debug(`Error from idle pool client: ${err.message} %O`, err)
      this.options?.onPoolError?.(err)
    }
    client.on('error', onIdleClientError)
    return () => {
      client.removeListener('error', onIdleClientError)
    }
  }

  async connect(): Promise<PrismaPgAdapter> {
    const client = this.externalPool ?? new pg.Pool(this.config)
    const removeIdleClientErrorListener = this.attachIdleClientErrorListener(client)

    return new PrismaPgAdapter(client, this.options, async () => {
      if (this.externalPool) {
        if (this.options?.disposeExternalPool) {
          await this.externalPool.end()
          this.externalPool = null
        } else {
          removeIdleClientErrorListener()
        }
      } else {
        await client.end()
      }
    })
  }

  async connectToShadowDb(): Promise<PrismaPgAdapter> {
    const database = `prisma_migrate_shadow_db_${globalThis.crypto.randomUUID()}`
    const shadowConfig = withDatabase(this.config, database)

    const externalPool = this.externalPool
    let conn: PrismaPgAdapter
    if (externalPool) {
      const removeIdleClientErrorListener = this.attachIdleClientErrorListener(externalPool)
      conn = new PrismaPgAdapter(externalPool, this.options, async () => {
        removeIdleClientErrorListener()
      })
    } else {
      conn = await this.connect()
    }
    try {
      await conn.executeScript(`CREATE DATABASE "${database}"`)
    } catch (error) {
      await conn.dispose()
      throw error
    }

    const client = new pg.Pool(shadowConfig)
    return new PrismaPgAdapter(client, undefined, async () => {
      try {
        await client.end()
      } finally {
        try {
          await conn.executeScript(`DROP DATABASE "${database}"`)
        } finally {
          await conn.dispose()
        }
      }
    })
  }
}

/**
 * Reads `?schema=` with the parser `pg` uses, so the adapter and the connection agree on what the
 * connection string says.
 */
function schemaFromConnectionString(connectionString: string | undefined): string | undefined {
  if (connectionString === undefined) {
    return undefined
  }

  let schema: unknown
  try {
    schema = parseConnectionString(withoutTlsParameters(connectionString)).schema
  } catch {
    // `pg` rejects the malformed string itself when it connects.
    return undefined
  }
  return typeof schema === 'string' && schema !== '' ? schema : undefined
}

/**
 * The parser reads the certificate files these parameters name and throws on some `sslmode`
 * combinations. Neither affects the schema, and `pg` does both itself when it connects.
 */
const TLS_PARAMETERS = ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']

function withoutTlsParameters(connectionString: string): string {
  const queryStart = connectionString.indexOf('?')
  if (queryStart === -1) {
    return connectionString
  }
  const fragmentStart = connectionString.indexOf('#', queryStart)
  const queryEnd = fragmentStart === -1 ? connectionString.length : fragmentStart
  const params = new URLSearchParams(connectionString.slice(queryStart + 1, queryEnd))
  for (const name of TLS_PARAMETERS) {
    params.delete(name)
  }
  return `${connectionString.slice(0, queryStart)}?${params.toString()}${connectionString.slice(queryEnd)}`
}

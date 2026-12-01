import timers from 'node:timers/promises'

import { getLogs } from '@prisma/debug'
import { DriverAdapterError, type SqlQuery } from '@prisma/driver-adapter-utils'
import pg, { DatabaseError } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PrismaPgAdapter, PrismaPgAdapterFactory, withDatabase } from '../pg'

describe('PrismaPgAdapterFactory', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('should subscribe to pool error events', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const shutdownError = new DatabaseError('terminating connection due to administrator command', 116, 'error')
    shutdownError.severity = 'FATAL'
    shutdownError.code = '57P01'
    shutdownError.routine = 'ProcessInterrupts'
    shutdownError.line = '3197'
    shutdownError.file = 'postgres.c'

    adapter['client'].emit('error', shutdownError)
    await adapter.dispose()
    const debug = getLogs()
    expect(debug).toContain('terminating connection due to administrator command')
  })

  it('should call onPoolError when supplied', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const onPoolError = vi.fn()
    const factory = new PrismaPgAdapterFactory(config, { onPoolError })
    const adapter = await factory.connect()
    const error = new Error('Pool error')
    adapter['client'].emit('error', error)
    expect(onPoolError).toHaveBeenCalledWith(error)
    await adapter.dispose()
  })

  it('should accept a connection string URL', async () => {
    const connectionString = 'postgresql://test:test@localhost:5432/test'
    const factory = new PrismaPgAdapterFactory(connectionString)

    expect((factory as any).config).toEqual({ connectionString })

    const adapter = await factory.connect()
    expect(adapter.underlyingDriver().options.connectionString).toBe(connectionString)
    await adapter.dispose()
  })

  it('should add and remove error event listener when using an external Pool', async () => {
    const pool = new pg.Pool({ user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' })
    pool.on('error', () => {})
    const factory = new PrismaPgAdapterFactory(pool)
    const adapter = await factory.connect()
    expect(adapter).toBeDefined()
    expect(adapter.adapterName).toBeDefined()
    expect(pool.listenerCount('error')).toEqual(2)
    await adapter.dispose()
    expect(pool.listenerCount('error')).toEqual(1)
    await pool.end()
  })

  it('should remove connection error listener after transaction commit', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const mockConnection = {
      on: vi.fn(),
      removeListener: vi.fn(),
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(1),
    }

    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    expect(mockConnection.listenerCount('error')).toEqual(1)

    mockConnection.listenerCount.mockReturnValue(0)
    await transaction.commit()
    expect(mockConnection.removeListener).toHaveBeenCalledWith('error', expect.any(Function))
    expect(mockConnection.listenerCount('error')).toEqual(0)

    await adapter.dispose()
  })

  it('should remove connection error listener after transaction rollback', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const mockConnection = {
      on: vi.fn(),
      removeListener: vi.fn(),
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(1),
    }

    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    expect(mockConnection.listenerCount('error')).toEqual(1)

    mockConnection.listenerCount.mockReturnValue(0)
    await transaction.rollback()
    expect(mockConnection.removeListener).toHaveBeenCalledWith('error', expect.any(Function))
    expect(mockConnection.listenerCount('error')).toEqual(0)

    await adapter.dispose()
  })

  it('should extract schema from connection string URL when not provided in options', async () => {
    const connectionString = 'postgresql://test:test@localhost:5432/test?schema=custom_schema'
    const factory = new PrismaPgAdapterFactory(connectionString)
    const adapter = await factory.connect()

    const connectionInfo = adapter.getConnectionInfo()
    expect(connectionInfo.schemaName).toBe('custom_schema')

    await adapter.dispose()
  })

  it('should prefer schema from options over connection string URL', async () => {
    const connectionString = 'postgresql://test:test@localhost:5432/test?schema=url_schema'
    const factory = new PrismaPgAdapterFactory(connectionString, { schema: 'options_schema' })
    const adapter = await factory.connect()

    const connectionInfo = adapter.getConnectionInfo()
    expect(connectionInfo.schemaName).toBe('options_schema')

    await adapter.dispose()
  })

  it('should extract schema from PoolConfig connectionString when not provided in options', async () => {
    const factory = new PrismaPgAdapterFactory({
      connectionString: 'postgresql://test:test@localhost:5432/test?schema=url_schema',
    })
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('url_schema')

    await adapter.dispose()
  })

  it('should accept a libpq-style connection string without extracting a schema', async () => {
    const factory = new PrismaPgAdapterFactory('host=localhost port=5432 dbname=test user=test password=test')
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBeUndefined()

    await adapter.dispose()
  })

  it('should not mutate the caller-provided PoolConfig', async () => {
    const config: pg.PoolConfig = {
      connectionString: 'postgresql://test:test@localhost:5432/test?schema=url_schema',
      options: '-cstatement_timeout=5000',
    }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    expect(config).toEqual({
      connectionString: 'postgresql://test:test@localhost:5432/test?schema=url_schema',
      options: '-cstatement_timeout=5000',
    })

    await adapter.dispose()
  })

  it('should honor the explicit schema option for external pools', async () => {
    const pool = new pg.Pool({ user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' })
    pool.on('error', () => {})
    const factory = new PrismaPgAdapterFactory(pool, { schema: 'custom_schema' })
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('custom_schema')

    await adapter.dispose()
    await pool.end()
  })

  it('should extract schema from the connection string of an external pool without changing the pool', async () => {
    const connectionString = 'postgresql://test:test@localhost:5432/test?schema=url_schema'
    const pool = new pg.Pool({ connectionString })
    pool.on('error', () => {})
    const factory = new PrismaPgAdapterFactory(pool)
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('url_schema')
    expect(pool.options).toEqual(expect.objectContaining({ connectionString }))
    expect(pool.options.options).toBeUndefined()

    await adapter.dispose()
    await pool.end()
  })

  it.each([
    ['a Unix socket URL with an empty host', 'postgresql://u:p@/db?host=/var/run/postgresql&schema=socket_schema'],
    ['a socket:// URL', 'socket://u:p@/var/run/postgresql?db=db&schema=socket_schema'],
  ])('should extract schema from %s, as pg parses it', async (_, connectionString) => {
    const factory = new PrismaPgAdapterFactory(connectionString)
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('socket_schema')

    await adapter.dispose()
  })

  it('should take the last of repeated schema parameters, as pg does', async () => {
    const factory = new PrismaPgAdapterFactory('postgresql://test:test@localhost:5432/test?schema=first&schema=last')
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('last')

    await adapter.dispose()
  })

  it('should extract the schema without reading the TLS files the URL names', async () => {
    const factory = new PrismaPgAdapterFactory(
      'postgresql://test:test@localhost:5432/test?sslmode=verify-ca&sslrootcert=/does/not/exist/ca.pem&sslcert=/does/not/exist/cert.pem&sslkey=/does/not/exist/key.pem&schema=app',
    )
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('app')

    await adapter.dispose()
  })

  it('should not include a URL fragment in the schema', async () => {
    const factory = new PrismaPgAdapterFactory(
      'postgresql://test:test@localhost:5432/test?sslmode=require&schema=app#fragment',
    )
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('app')

    await adapter.dispose()
  })

  it('should keep an encoded # in the schema name', async () => {
    const factory = new PrismaPgAdapterFactory(
      'postgresql://test:test@localhost:5432/test?sslmode=require&schema=a%23b#fragment',
    )
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('a#b')

    await adapter.dispose()
  })

  it('should not extract a schema from an empty schema parameter', async () => {
    const factory = new PrismaPgAdapterFactory('postgresql://test:test@localhost:5432/test?schema=')
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBeUndefined()

    await adapter.dispose()
  })

  it('should pass generated name when statement name generator is provided', async () => {
    const mockGenerator = vi.fn(() => 'test-name')
    const factory = new PrismaPgAdapterFactory('postgresql://test:test@localhost/test', {
      statementNameGenerator: mockGenerator,
    })
    const adapter = await factory.connect()

    const mockQuery = vi.fn().mockResolvedValue({
      rows: [],
      fields: [],
      rowCount: 0,
    })
    adapter['client'].query = mockQuery

    const query: SqlQuery = { sql: 'SELECT 1', args: [], argTypes: [] }
    await adapter.queryRaw(query)

    expect(mockGenerator).toHaveBeenCalledWith(query)
    expect(mockQuery).toHaveBeenCalledWith(expect.objectContaining({ name: 'test-name' }))

    await adapter.dispose()
  })

  it('should not add startup options to the pool config when a schema is provided', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config, { schema: 'my_schema' })
    const adapter = await factory.connect()

    expect(adapter.underlyingDriver().options.options).toBeUndefined()

    await adapter.dispose()
  })

  it('should not add startup parameters to the connection when the schema comes from the URL', async () => {
    vi.stubEnv('PGOPTIONS', undefined)
    vi.stubEnv('PGAPPNAME', undefined)
    vi.stubEnv('PGREPLICATION', undefined)
    const factory = new PrismaPgAdapterFactory('postgresql://test:test@localhost:5432/test?schema=url_schema')
    const adapter = await factory.connect()

    expect(adapter.getConnectionInfo().schemaName).toBe('url_schema')
    // `pg` re-parses `connectionString` at connect time, so check the startup message a client would send.
    const client = new pg.Client(adapter.underlyingDriver().options) as unknown as {
      getStartupConf(): Record<string, string>
    }
    expect(client.getStartupConf()).toEqual({ user: 'test', database: 'test' })

    await adapter.dispose()
  })

  it('should not pass name when statement name generator is not provided', async () => {
    const factory = new PrismaPgAdapterFactory('postgresql://test:test@localhost/test')
    const adapter = await factory.connect()

    const mockQuery = vi.fn().mockResolvedValue({
      rows: [],
      fields: [],
      rowCount: 0,
    })
    adapter['client'].query = mockQuery

    const query: SqlQuery = { sql: 'SELECT 1', args: [], argTypes: [] }
    await adapter.queryRaw(query)

    expect(mockQuery).toHaveBeenCalledWith(expect.objectContaining({ name: undefined }))

    await adapter.dispose()
  })

  it.each(['commit', 'rollback'] as const)(
    'should release connection with the client error after %s when a query failed with a non-server error',
    async (method) => {
      const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
      const factory = new PrismaPgAdapterFactory(config)
      const adapter = await factory.connect()

      const queryError = new Error('Query read timeout')
      const mockConnection = {
        on: vi.fn(),
        removeListener: vi.fn(),
        query: vi.fn().mockResolvedValueOnce({ rows: [], rowCount: 0 }).mockRejectedValueOnce(queryError),
        release: vi.fn(),
        listenerCount: vi.fn().mockReturnValue(0),
      }
      adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

      const transaction = await adapter.startTransaction()
      await expect(transaction.executeRaw({ sql: 'SELECT 1', args: [], argTypes: [] })).rejects.toBe(queryError)

      await transaction[method]()
      expect(mockConnection.release).toHaveBeenCalledTimes(1)
      expect(mockConnection.release.mock.calls[0][0]).toBe(queryError)

      await adapter.dispose()
    },
  )

  it('should release connection without error after rollback when a query failed with a server error', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const serverError = new DatabaseError('duplicate key value violates unique constraint', 0, 'error')
    serverError.severity = 'ERROR'
    serverError.code = '23505'

    const mockConnection = {
      on: vi.fn(),
      removeListener: vi.fn(),
      query: vi.fn().mockResolvedValueOnce({ rows: [], rowCount: 0 }).mockRejectedValueOnce(serverError),
      release: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
    }
    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    await expect(transaction.executeRaw({ sql: 'SELECT 1', args: [], argTypes: [] })).rejects.toBeInstanceOf(
      DriverAdapterError,
    )

    await transaction.rollback()
    expect(mockConnection.release).toHaveBeenCalledTimes(1)
    expect(mockConnection.release.mock.calls[0][0]).toBeUndefined()

    await adapter.dispose()
  })

  it('should release connection without error after commit when no query failed', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const mockConnection = {
      on: vi.fn(),
      removeListener: vi.fn(),
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
    }
    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    await transaction.commit()
    expect(mockConnection.release).toHaveBeenCalledTimes(1)
    expect(mockConnection.release.mock.calls[0][0]).toBeUndefined()

    await adapter.dispose()
  })

  it('should keep only the first non-server error for connection release', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const firstError = new Error('Query read timeout')
    const secondError = new Error('Connection terminated unexpectedly')
    const mockConnection = {
      on: vi.fn(),
      removeListener: vi.fn(),
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockRejectedValueOnce(firstError)
        .mockRejectedValueOnce(secondError),
      release: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
    }
    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    await expect(transaction.executeRaw({ sql: 'SELECT 1', args: [], argTypes: [] })).rejects.toBe(firstError)
    await expect(transaction.executeRaw({ sql: 'SELECT 2', args: [], argTypes: [] })).rejects.toBe(secondError)

    await transaction.commit()
    expect(mockConnection.release).toHaveBeenCalledTimes(1)
    expect(mockConnection.release.mock.calls[0][0]).toBe(firstError)

    await adapter.dispose()
  })

  it('should release connection with an Error wrapping a non-Error rejection after rollback', async () => {
    const config: pg.PoolConfig = { user: 'test', password: 'test', database: 'test', port: 5432, host: 'localhost' }
    const factory = new PrismaPgAdapterFactory(config)
    const adapter = await factory.connect()

    const mockConnection = {
      on: vi.fn(),
      removeListener: vi.fn(),
      query: vi.fn().mockResolvedValueOnce({ rows: [], rowCount: 0 }).mockRejectedValueOnce('connection lost'),
      release: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
    }
    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    await expect(transaction.executeRaw({ sql: 'SELECT 1', args: [], argTypes: [] })).rejects.toBe('connection lost')

    await transaction.rollback()
    expect(mockConnection.release).toHaveBeenCalledTimes(1)
    expect(mockConnection.release.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(mockConnection.release.mock.calls[0][0]).toHaveProperty('message', 'connection lost')

    await adapter.dispose()
  })
})

describe('query serialization', () => {
  const query = (sql: string): SqlQuery => ({ sql, args: [], argTypes: [] })
  const emptyResult = { rows: [], fields: [], rowCount: 0 }

  function trackingQueryMock() {
    let inFlight = 0
    let maxInFlight = 0
    const mock = vi.fn(async () => {
      maxInFlight = Math.max(maxInFlight, ++inFlight)
      await timers.setImmediate()
      inFlight--
      return emptyResult
    })
    return { mock, maxInFlight: () => maxInFlight }
  }

  async function connectedAdapter() {
    const factory = new PrismaPgAdapterFactory('postgresql://test:test@localhost:5432/test')
    return await factory.connect()
  }

  it('serializes concurrent queries on a transaction connection', async () => {
    const adapter = await connectedAdapter()
    const { mock, maxInFlight } = trackingQueryMock()
    const mockConnection = { on: vi.fn(), removeListener: vi.fn(), query: mock, release: vi.fn() }
    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const transaction = await adapter.startTransaction()
    await Promise.all([
      transaction.queryRaw(query('SELECT 1')),
      transaction.queryRaw(query('SELECT 2')),
      transaction.queryRaw(query('SELECT 3')),
    ])

    // A pg.PoolClient is a single connection: queries must never overlap.
    expect(maxInFlight()).toBe(1)
    await transaction.commit()
    await adapter.dispose()
  })

  it('does not serialize queries on the pool', async () => {
    const adapter = await connectedAdapter()
    const { mock, maxInFlight } = trackingQueryMock()
    adapter['client'].query = mock

    await Promise.all([
      adapter.queryRaw(query('SELECT 1')),
      adapter.queryRaw(query('SELECT 2')),
      adapter.queryRaw(query('SELECT 3')),
    ])

    // The pool handles concurrency itself; serializing here would limit the
    // whole application to one query at a time.
    expect(maxInFlight()).toBe(3)
    await adapter.dispose()
  })

  it('keeps serializing after a failed query', async () => {
    const adapter = await connectedAdapter()
    const events: string[] = []
    const mock = vi.fn(async ({ text }: { text: string }) => {
      events.push(`start ${text}`)
      await timers.setImmediate()
      events.push(`end ${text}`)
      if (text === 'SELECT 1') {
        throw new Error('boom')
      }
      return emptyResult
    })
    const mockConnection = { on: vi.fn(), removeListener: vi.fn(), query: mock, release: vi.fn() }
    adapter['client'].connect = vi.fn().mockResolvedValue(mockConnection)

    const tx = await adapter.startTransaction()
    const failing = tx.queryRaw(query('SELECT 1'))
    const following = Promise.all([tx.queryRaw(query('SELECT 2')), tx.queryRaw(query('SELECT 3'))])

    await expect(failing).rejects.toThrow()
    await expect(following).resolves.toBeDefined()
    expect(events).toEqual([
      'start BEGIN',
      'end BEGIN',
      'start SELECT 1',
      'end SELECT 1',
      'start SELECT 2',
      'end SELECT 2',
      'start SELECT 3',
      'end SELECT 3',
    ])
    await adapter.dispose()
  })
})

describe('PgTransaction', () => {
  // Regression tests for https://github.com/prisma/prisma/issues/29952: when an
  // interactive transaction timeout expires while COMMIT is in flight, the query
  // engine settles the transaction twice (the abandoned commit chain and the
  // compensating rollback), which must not release the pooled client twice or
  // dispatch SQL on a client the pool may have re-lent.
  //
  // No database is needed: pg.Client's connect/query/end are stubbed and the
  // engine's settlement sequences are scripted directly against the adapter.

  const statements: string[] = []
  const pools: pg.Pool[] = []

  afterEach(async () => {
    await Promise.all(pools.map((pool) => pool.end()))
    pools.length = 0
    vi.restoreAllMocks()
  })

  async function setup(queryImpl?: (text: string) => Promise<unknown> | undefined) {
    statements.length = 0

    vi.spyOn(pg.Client.prototype, 'connect').mockImplementation(function (cb?: (err?: Error) => void) {
      process.nextTick(() => cb?.())
    } as never)
    vi.spyOn(pg.Client.prototype, 'end').mockImplementation((() => Promise.resolve()) as never)
    vi.spyOn(pg.Client.prototype, 'query').mockImplementation(((query: string | { text: string }) => {
      const text = typeof query === 'string' ? query : query.text
      statements.push(text)
      return queryImpl?.(text) ?? Promise.resolve({ rowCount: 0, rows: [], fields: [] })
    }) as never)

    const pool = new pg.Pool({
      connectionString: 'postgresql://user:pass@localhost:5432/db',
      max: 1,
    })
    pools.push(pool)
    const releases: unknown[] = []
    pool.on('release', (err) => releases.push(err))
    const adapter = await new PrismaPgAdapterFactory(pool).connect()

    return { pool, adapter, releases }
  }

  it('should release the client exactly once when COMMIT is sent before commit()', async () => {
    const { pool, adapter, releases } = await setup()
    const tx = await adapter.startTransaction()

    await tx.executeRaw({ sql: 'COMMIT', args: [], argTypes: [] })
    await tx.commit()

    expect(statements).toEqual(['BEGIN', 'COMMIT'])
    expect(releases).toEqual([undefined])
    expect(pool.idleCount).toBe(1)
    expect(pool.totalCount).toBe(1)
  })

  it('should treat the second settlement as a no-op instead of releasing twice', async () => {
    const { pool, adapter, releases } = await setup()
    const tx = await adapter.startTransaction()

    await tx.commit()
    await expect(tx.rollback()).resolves.toBeUndefined()

    expect(releases).toEqual([undefined])
    expect(pool.idleCount).toBe(1)
    expect(pool.totalCount).toBe(1)
  })

  it('should not release a client the pool has re-lent to a new owner', async () => {
    const { pool, adapter } = await setup()
    const tx = await adapter.startTransaction()

    // The engine's compensation sequence when the transaction deadline drops an
    // in-flight commit: rollback wins first, the pool re-lends the client, then
    // the orphaned commit chain lands late.
    await tx.rollback()
    const nextOwner = await pool.connect()
    await tx.commit()

    expect(() => nextOwner.release()).not.toThrow()
    expect(pool.idleCount).toBe(1)
    expect(pool.totalCount).toBe(1)
  })

  it('should reject queries after settlement without dispatching SQL', async () => {
    const { adapter } = await setup()
    const tx = await adapter.startTransaction()

    await tx.rollback()
    statements.length = 0

    await expect(tx.executeRaw({ sql: 'ROLLBACK', args: [], argTypes: [] })).rejects.toMatchObject({
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionAlreadyClosed' },
    })
    await expect(tx.queryRaw({ sql: 'SELECT 1', args: [], argTypes: [] })).rejects.toMatchObject({
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionAlreadyClosed' },
    })
    expect(statements).toEqual([])
  })

  it('should destroy the connection when closing with a statement still running', async () => {
    const { pool, adapter, releases } = await setup((text) =>
      text === 'SELECT pending' ? new Promise(() => {}) : undefined,
    )
    const tx = await adapter.startTransaction()

    void tx.executeRaw({ sql: 'SELECT pending', args: [], argTypes: [] })
    await timers.setImmediate()
    await tx.rollback()

    expect(releases).toEqual([expect.any(Error)])
    expect(pool.totalCount).toBe(0)
  })

  it('should not dispatch a statement still waiting for the connection when the transaction closes', async () => {
    let finishPending!: () => void
    const { adapter } = await setup((text) =>
      text === 'SELECT pending'
        ? new Promise((resolve) => {
            finishPending = () => resolve({ rowCount: 0, rows: [], fields: [] })
          })
        : undefined,
    )
    const tx = await adapter.startTransaction()

    const pending = tx.executeRaw({ sql: 'SELECT pending', args: [], argTypes: [] })
    const waiting = tx.executeRaw({ sql: 'SELECT waiting', args: [], argTypes: [] })
    await timers.setImmediate()
    await tx.rollback()
    finishPending()

    await expect(pending).resolves.toBe(0)
    await expect(waiting).rejects.toMatchObject({
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionAlreadyClosed' },
    })
    expect(statements).toEqual(['BEGIN', 'SELECT pending'])
  })

  it('should destroy the connection after a client-side error and rollback', async () => {
    const timeoutError = new Error('Query read timeout')
    const { pool, adapter, releases } = await setup((text) =>
      text === 'SELECT slow' ? Promise.reject(timeoutError) : undefined,
    )
    const tx = await adapter.startTransaction()

    await expect(tx.executeRaw({ sql: 'SELECT slow', args: [], argTypes: [] })).rejects.toBe(timeoutError)
    await tx.rollback()

    expect(releases).toEqual([timeoutError])
    expect(pool.totalCount).toBe(0)
  })

  it('should keep the connection after a server error and rollback', async () => {
    const serverError = new DatabaseError('duplicate key value violates unique constraint', 0, 'error')
    serverError.severity = 'ERROR'
    serverError.code = '23505'
    const { pool, adapter, releases } = await setup((text) =>
      text === 'INSERT duplicate' ? Promise.reject(serverError) : undefined,
    )
    const tx = await adapter.startTransaction()

    await expect(tx.executeRaw({ sql: 'INSERT duplicate', args: [], argTypes: [] })).rejects.toBeInstanceOf(
      DriverAdapterError,
    )
    await tx.rollback()

    expect(releases).toEqual([undefined])
    expect(pool.idleCount).toBe(1)
    expect(pool.totalCount).toBe(1)
  })
})

describe('withDatabase', () => {
  const effectiveDatabase = (config: pg.PoolConfig) => new pg.Client(config).connectionParameters.database

  it('replaces the database of a connection string', () => {
    const config = withDatabase({ connectionString: 'postgresql://user:pass@host:5432/maindb' }, 'shadow_db')
    expect(effectiveDatabase(config)).toBe('shadow_db')
  })

  it('keeps the other parts of the connection string', () => {
    const config = withDatabase(
      { connectionString: 'postgresql://user:p%40ss@host:6543/maindb?application_name=app&sslmode=disable' },
      'shadow_db',
    )
    const params = new pg.Client(config).connectionParameters
    expect(params.database).toBe('shadow_db')
    expect(params.user).toBe('user')
    expect(params.password).toBe('p@ss')
    expect(params.host).toBe('host')
    expect(params.port).toBe(6543)
    expect(params.application_name).toBe('app')
  })

  it('works when the connection string has no database', () => {
    const config = withDatabase({ connectionString: 'postgresql://user:pass@host' }, 'shadow_db')
    expect(effectiveDatabase(config)).toBe('shadow_db')
  })

  it('sets the database when there is no connection string', () => {
    const config = withDatabase({ user: 'user', host: 'host', database: 'maindb' }, 'shadow_db')
    expect(effectiveDatabase(config)).toBe('shadow_db')
  })

  it('treats an empty connection string as absent', () => {
    const config = withDatabase(
      { connectionString: '', user: 'user', host: 'host', database: 'maindb', port: 5432 },
      'shadow_db',
    )
    expect(effectiveDatabase(config)).toBe('shadow_db')
  })

  it('preserves the socket path when changing the database', () => {
    const config = withDatabase({ connectionString: 'socket:/var/run/postgresql?db=maindb' }, 'shadow_db')
    const params = new pg.Client(config).connectionParameters
    expect(params.host).toBe('/var/run/postgresql')
    expect(params.database).toBe('shadow_db')
  })

  it('replaces a percent-encoded db key in a socket query', () => {
    const config = withDatabase({ connectionString: 'socket:/var/run/postgresql?%64b=maindb' }, 'shadow_db')
    const params = new pg.Client(config).connectionParameters
    expect(params.host).toBe('/var/run/postgresql')
    expect(params.database).toBe('shadow_db')
  })

  it('replaces every db key in a socket query and keeps other parameters as written', () => {
    const config = withDatabase(
      { connectionString: 'socket:/var/run/my pg?options=-c search_path=app&db=a&%64%62=b' },
      'shadow_db',
    )
    const params = new pg.Client(config).connectionParameters
    expect(params).toMatchObject({ database: 'shadow_db', options: '-c search_path=app' })
  })

  it('keeps a URL with an empty host and the socket path in the query', () => {
    const config = withDatabase(
      { connectionString: 'postgresql://user:pass@/maindb?host=/var/run/postgresql' },
      'shadow_db',
    )
    expect(config.connectionString).toBe('postgresql://user:pass@/shadow_db?host=/var/run/postgresql')
    const params = new pg.Client(config).connectionParameters
    expect(params).toMatchObject({
      host: '/var/run/postgresql',
      user: 'user',
      password: 'pass',
      database: 'shadow_db',
    })
  })

  it('changes the database of a socket URL with credentials and an empty host', () => {
    const config = withDatabase(
      { connectionString: 'socket://user:pass@/var/run/pgsql?encoding=utf8&db=maindb' },
      'shadow_db',
    )
    expect(config.connectionString).toBe('socket://user:pass@/var/run/pgsql?encoding=utf8&db=shadow_db')
    const params = new pg.Client(config).connectionParameters
    expect(params).toMatchObject({
      host: '/var/run/pgsql',
      user: 'user',
      password: 'pass',
      database: 'shadow_db',
    })
  })

  it('accepts a unix-socket connection string', () => {
    const config = withDatabase({ connectionString: '/var/run/postgresql maindb' }, 'shadow_db')
    const params = new pg.Client(config).connectionParameters
    expect(params.host).toBe('/var/run/postgresql')
    expect(params.database).toBe('shadow_db')
  })
})

describe('connectToShadowDb', () => {
  function stubDatabaseScripts(adapter: PrismaPgAdapter, order: string[]) {
    const created: string[] = []
    const originalExecuteScript = adapter.executeScript.bind(adapter)
    adapter.executeScript = async (script: string) => {
      const match = /^CREATE DATABASE "(.+)"$/.exec(script)
      if (match) {
        order.push('create')
        created.push(match[1])
        return
      }
      if (script.startsWith('DROP DATABASE')) {
        order.push('drop')
        return
      }
      return originalExecuteScript(script)
    }
    const originalDispose = adapter.dispose.bind(adapter)
    adapter.dispose = () => {
      order.push('dispose admin connection')
      return Promise.resolve()
    }
    return { created, originalDispose }
  }

  it('connects the shadow pool to the created database when the factory has a connection string', async () => {
    const factory = new PrismaPgAdapterFactory('postgresql://user:pass@host:5432/maindb')
    const mainAdapter = await factory.connect()
    const { created, originalDispose } = stubDatabaseScripts(mainAdapter, [])
    vi.spyOn(factory, 'connect').mockResolvedValue(mainAdapter)

    try {
      const shadow = await factory.connectToShadowDb()
      const params = new pg.Client(shadow.underlyingDriver().options).connectionParameters
      expect(created).toHaveLength(1)
      expect(params.database).toBe(created[0])
      await shadow.dispose()
    } finally {
      await originalDispose()
    }
  })

  it('creates nothing when the connection string cannot be rewritten', async () => {
    const factory = new PrismaPgAdapterFactory('host=localhost dbname=maindb')
    const connectSpy = vi.spyOn(factory, 'connect')

    await expect(factory.connectToShadowDb()).rejects.toThrow('Cannot create the shadow database connection')
    expect(connectSpy).not.toHaveBeenCalled()
  })

  it('ends the shadow pool before dropping the database', async () => {
    const order: string[] = []
    const factory = new PrismaPgAdapterFactory({ user: 'user', host: 'host', database: 'maindb', port: 5432 })
    const mainAdapter = await factory.connect()
    const { originalDispose } = stubDatabaseScripts(mainAdapter, order)
    vi.spyOn(factory, 'connect').mockResolvedValue(mainAdapter)

    const endSpy = vi.spyOn(pg.Pool.prototype, 'end').mockImplementation(() => {
      order.push('end')
      return Promise.resolve()
    })

    try {
      const shadow = await factory.connectToShadowDb()
      await shadow.dispose()
      expect(order).toEqual(['create', 'end', 'drop', 'dispose admin connection'])
    } finally {
      endSpy.mockRestore()
      await originalDispose()
    }
  })

  it('drops the database and closes the admin connection when ending the shadow pool fails', async () => {
    const order: string[] = []
    const factory = new PrismaPgAdapterFactory({ user: 'user', host: 'host', database: 'maindb', port: 5432 })
    const mainAdapter = await factory.connect()
    const { originalDispose } = stubDatabaseScripts(mainAdapter, order)
    vi.spyOn(factory, 'connect').mockResolvedValue(mainAdapter)

    const endSpy = vi.spyOn(pg.Pool.prototype, 'end').mockImplementation(() => Promise.reject(new Error('end failed')))

    try {
      const shadow = await factory.connectToShadowDb()
      await expect(shadow.dispose()).rejects.toThrow('end failed')
      expect(order).toEqual(['create', 'drop', 'dispose admin connection'])
    } finally {
      endSpy.mockRestore()
      await originalDispose()
    }
  })

  it('closes the admin connection when creating the database fails', async () => {
    const order: string[] = []
    const factory = new PrismaPgAdapterFactory({ user: 'user', host: 'host', database: 'maindb', port: 5432 })
    const mainAdapter = await factory.connect()
    const { originalDispose } = stubDatabaseScripts(mainAdapter, order)
    mainAdapter.executeScript = () => Promise.reject(new Error('create failed'))
    vi.spyOn(factory, 'connect').mockResolvedValue(mainAdapter)

    try {
      await expect(factory.connectToShadowDb()).rejects.toThrow('create failed')
      expect(order).toEqual(['dispose admin connection'])
    } finally {
      await originalDispose()
    }
  })

  it('leaves a pool the user passed in open', async () => {
    const userPool = new pg.Pool({ user: 'user', host: 'host', database: 'maindb', port: 5432 })
    const userPoolEnd = vi.spyOn(userPool, 'end')
    const factory = new PrismaPgAdapterFactory(userPool, { disposeExternalPool: true })
    const executeScript = vi.spyOn(PrismaPgAdapter.prototype, 'executeScript').mockResolvedValue()

    try {
      const shadow = await factory.connectToShadowDb()
      await shadow.dispose()
      expect(executeScript).toHaveBeenCalledWith(expect.stringMatching(/^DROP DATABASE /))
      expect(userPoolEnd).not.toHaveBeenCalled()
    } finally {
      executeScript.mockRestore()
      userPoolEnd.mockRestore()
      await userPool.end()
    }
  })

  it('forwards an idle client error from an external pool and removes the listener without ending the pool', async () => {
    const userPool = new pg.Pool({ user: 'user', host: 'host', database: 'maindb', port: 5432 })
    const userPoolEnd = vi.spyOn(userPool, 'end')
    const onPoolError = vi.fn()
    const factory = new PrismaPgAdapterFactory(userPool, { disposeExternalPool: true, onPoolError })
    const executeScript = vi.spyOn(PrismaPgAdapter.prototype, 'executeScript').mockResolvedValue()

    try {
      const shadow = await factory.connectToShadowDb()
      const idleError = new Error('idle client failed')
      expect(() => userPool.emit('error', idleError)).not.toThrow()
      expect(onPoolError).toHaveBeenCalledTimes(1)
      expect(onPoolError).toHaveBeenCalledWith(idleError)

      await shadow.dispose()

      expect(userPoolEnd).not.toHaveBeenCalled()
      expect(userPool.listenerCount('error')).toBe(0)
      expect(() => userPool.emit('error', new Error('after cleanup'))).toThrow('after cleanup')
      expect(onPoolError).toHaveBeenCalledTimes(1)
    } finally {
      executeScript.mockRestore()
      userPoolEnd.mockRestore()
      await userPool.end()
    }
  })
})

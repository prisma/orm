import pg from 'pg'
import { describe, expect, it, vi } from 'vitest'

import { PrismaPgAdapterFactory } from '../pg'

/**
 * Stands in for a pool from a `pg` fork such as `@yugabytedb/pg`, or from a second installed copy of `pg`: it has the members the adapter uses but is not an instance of the bundled `pg.Pool`. It does not implement all of `pg.Pool`, so the tests cast it.
 */
class CompatiblePool {
  readonly options: pg.PoolConfig = {
    user: 'test',
    password: 'test',
    database: 'test',
    host: 'localhost',
    port: 5432,
  }

  readonly query = vi.fn(() => Promise.resolve({ command: '', rows: [], fields: [], rowCount: 0, oid: 0 }))
  readonly connect = vi.fn(() => Promise.resolve({} as pg.PoolClient))
  readonly end = vi.fn(() => Promise.resolve())
  readonly on = vi.fn(() => this)
  readonly removeListener = vi.fn(() => this)
  readonly emit = vi.fn(() => true)
  readonly listenerCount = vi.fn(() => 0)
}

describe('PrismaPgAdapterFactory with a pg-compatible pool', () => {
  it('accepts a pool that structurally matches pg.Pool but is not an instance of it', async () => {
    const pool = new CompatiblePool()
    expect(pool).not.toBeInstanceOf(pg.Pool)

    const factory = new PrismaPgAdapterFactory(pool as unknown as pg.Pool)
    const adapter = await factory.connect()

    expect(adapter.underlyingDriver()).toBe(pool)
    expect(pool.on).toHaveBeenCalledWith('error', expect.any(Function))

    await adapter.dispose()
  })

  it('accepts a compatible pool that exposes only the listener methods the adapter calls', async () => {
    const pool = {
      options: { host: 'localhost', port: 5432 },
      query: vi.fn(() => Promise.resolve({ command: '', rows: [], fields: [], rowCount: 0, oid: 0 })),
      connect: vi.fn(() => Promise.resolve({} as pg.PoolClient)),
      end: vi.fn(() => Promise.resolve()),
      on: vi.fn(),
      removeListener: vi.fn(),
    }
    const factory = new PrismaPgAdapterFactory(pool as unknown as pg.Pool)
    const adapter = await factory.connect()

    expect(adapter.underlyingDriver()).toBe(pool)
    expect(pool.on).toHaveBeenCalledWith('error', expect.any(Function))

    await adapter.dispose()
  })

  it('treats a PoolConfig-shaped object as config, not as an external pool', async () => {
    const configLike = {
      host: 'localhost',
      port: 5432,
      query: vi.fn(() => Promise.resolve({ rows: [], fields: [], rowCount: 0 })),
      connect: vi.fn(() => Promise.resolve({})),
      end: vi.fn(() => Promise.resolve()),
      options: '-c search_path=public',
    }
    const factory = new PrismaPgAdapterFactory(configLike)
    const adapter = await factory.connect()

    expect(adapter.underlyingDriver()).not.toBe(configLike)

    await adapter.dispose()
  })
})

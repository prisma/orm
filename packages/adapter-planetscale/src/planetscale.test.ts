import * as planetScale from '@planetscale/database'
import { DriverAdapterError } from '@prisma/driver-adapter-utils'
import { describe, expect, test, vi } from 'vitest'

import { PrismaPlanetScaleAdapterFactory } from './planetscale'

describe('behavior of PrismaPlanetScaleAdapterFactory', () => {
  test('uses the provided adapter instance', async () => {
    const inst = new planetScale.Client({})
    const factory = new PrismaPlanetScaleAdapterFactory(inst)
    const spy = vi.spyOn(inst, 'execute')

    const adapter = await factory.connect()
    await adapter.queryRaw({ sql: 'SELECT 1', argTypes: [], args: [] }).catch(() => {})
    expect(spy).toHaveBeenCalledWith('SELECT 1', [], expect.anything())
  })
})

describe('startTransaction / commit / rollback', () => {
  // A fake of PlanetScale's HTTP Execute endpoint. Every response carries a new
  // session, as the real endpoint's do, and the driver sends each statement with
  // the session from the latest response on its connection, so `sent` shows which
  // statements ran in the same database session.
  async function connectToFakeDatabase(errorFor: (query: string) => string | undefined = () => undefined) {
    const sent: { query: string; session: string | null }[] = []
    let n = 0
    const fetch = (_url: string, init?: { body?: string }) => {
      const { query, session } = JSON.parse(init!.body!) as { query: string; session: string | null }
      sent.push({ query, session })
      const message = errorFor(query)
      const result = message === undefined ? { result: { rowsAffected: '0' } } : { error: { message, code: 'UNKNOWN' } }
      return Promise.resolve(new Response(JSON.stringify({ session: `session-${++n}`, ...result, timing: 0 })))
    }

    const adapter = await new PrismaPlanetScaleAdapterFactory({
      url: 'mysql://user:password@db.test/app',
      fetch,
    }).connect()
    return { adapter, sent }
  }

  test('sends SET TRANSACTION and BEGIN in the same session', async () => {
    // Regression test for https://github.com/prisma/orm/issues/30622: SET TRANSACTION
    // only applies to the next transaction in the same session.
    const { adapter, sent } = await connectToFakeDatabase()
    const tx = await adapter.startTransaction('READ COMMITTED')
    await tx.executeRaw({ sql: 'UPDATE t SET v = 1 WHERE id = 1', args: [], argTypes: [] })
    await tx.commit()

    expect(sent).toEqual([
      { query: 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED', session: null },
      { query: 'BEGIN', session: 'session-1' },
      { query: 'UPDATE t SET v = 1 WHERE id = 1', session: 'session-2' },
      { query: 'COMMIT', session: 'session-3' },
    ])
  })

  test('rollback ends the transaction in its session and does not throw', async () => {
    const { adapter, sent } = await connectToFakeDatabase()
    const tx = await adapter.startTransaction('SERIALIZABLE')
    await tx.rollback()

    expect(sent).toEqual([
      { query: 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE', session: null },
      { query: 'BEGIN', session: 'session-1' },
      { query: 'ROLLBACK', session: 'session-2' },
    ])
  })

  test('commit rejects with the COMMIT error and rolls back', async () => {
    const { adapter, sent } = await connectToFakeDatabase((query) =>
      query === 'COMMIT' ? 'target: .0.primary: vttablet: deadline exceeded (errno 1317) (sqlstate 70100)' : undefined,
    )
    const tx = await adapter.startTransaction()

    await expect(tx.commit()).rejects.toThrow('deadline exceeded')
    expect(sent.map(({ query }) => query)).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK'])
  })

  test('startTransaction rejects when BEGIN fails', async () => {
    const { adapter, sent } = await connectToFakeDatabase((query) =>
      query === 'BEGIN' ? 'vttablet: rpc error: code = Unavailable (errno 1105) (sqlstate HY000)' : undefined,
    )

    await expect(adapter.startTransaction()).rejects.toBeInstanceOf(DriverAdapterError)
    expect(sent.map(({ query }) => query)).toEqual(['BEGIN'])
  })

  test('startTransaction rejects without sending BEGIN when SET TRANSACTION fails', async () => {
    const { adapter, sent } = await connectToFakeDatabase((query) =>
      query.startsWith('SET TRANSACTION')
        ? 'You have an error in your SQL syntax (errno 1064) (sqlstate 42000)'
        : undefined,
    )

    await expect(adapter.startTransaction('SNAPSHOT')).rejects.toBeInstanceOf(DriverAdapterError)
    expect(sent.map(({ query }) => query)).toEqual(['SET TRANSACTION ISOLATION LEVEL SNAPSHOT'])
  })
})

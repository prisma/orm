import * as planetScale from '@planetscale/database'
import { describe, expect, test, vi } from 'vitest'

import { PrismaPlanetScaleAdapter, PrismaPlanetScaleAdapterFactory } from './planetscale'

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
  function createAdapterWithMockConnection(mockTransaction: (fn: (tx: any) => Promise<void>) => Promise<void>) {
    const client = new planetScale.Client({})
    const mockConnection = {
      execute: vi.fn(),
      transaction: mockTransaction,
    }
    vi.spyOn(client, 'connection').mockReturnValue(mockConnection as any)
    return new PrismaPlanetScaleAdapter(client)
  }

  // The real @planetscale/database driver defers the callback invocation by at least
  // one microtask (via internal async operations like BEGIN). We simulate this with
  // `await Promise.resolve()` to avoid the `txResultPromise` temporal dead zone.
  function deferredTransaction(afterCallback?: () => never | void) {
    return vi.fn((fn: (tx: any) => Promise<void>) => {
      const mockTx = { execute: vi.fn() }
      return Promise.resolve()
        .then(() => fn(mockTx))
        .then(() => {
          afterCallback?.()
        })
    })
  }

  test('commit succeeds when conn.transaction() resolves', async () => {
    const adapter = createAdapterWithMockConnection(deferredTransaction())
    const tx = await adapter.startTransaction()
    await tx.commit()
  })

  test('commit throws when conn.transaction() rejects after COMMIT failure', async () => {
    const commitError = new Error('target: .0.primary: vttablet: deadline exceeded (errno 1317) (sqlstate 70100)')

    const adapter = createAdapterWithMockConnection(
      deferredTransaction(() => {
        throw commitError
      }),
    )
    const tx = await adapter.startTransaction()

    // commit() should propagate the COMMIT error instead of silently swallowing it
    await expect(tx.commit()).rejects.toThrow(commitError)
  })

  test('rollback does not throw (RollbackError is swallowed)', async () => {
    const adapter = createAdapterWithMockConnection(deferredTransaction())
    const tx = await adapter.startTransaction()

    // rollback should not throw — RollbackError is intentionally swallowed
    await tx.rollback()
  })
})

describe('commit / rollback wait for the in-flight query', () => {
  // Regression test for https://github.com/prisma/orm/issues/31354: the
  // driver sends COMMIT/ROLLBACK with the session from the latest response,
  // and only the in-flight statement's response carries the session that
  // holds the transaction. A fake fetch stands in for PlanetScale's Execute
  // endpoint and holds the UPDATE's response, as a row lock would.
  function createAdapterWithLockedUpdate() {
    const sent: { query: string; session: string | null }[] = []
    let n = 0
    let release!: () => void
    const lock = new Promise<void>((resolve) => (release = resolve))
    const fetch = async (_url: string, init?: { body?: string }) => {
      const { query, session } = JSON.parse(init!.body!)
      sent.push({ query, session })
      if (query.startsWith('UPDATE')) {
        await lock
      }
      return new Response(JSON.stringify({ session: `session-${++n}`, result: { rowsAffected: '1' }, timing: 0 }))
    }

    const adapterPromise = new PrismaPlanetScaleAdapterFactory({
      url: 'mysql://u:p@db.test/app',
      fetch,
    }).connect()
    return { adapterPromise, sent, release }
  }

  test('rollback waits for the in-flight UPDATE and uses its session', async () => {
    const { adapterPromise, sent, release } = createAdapterWithLockedUpdate()
    const adapter = await adapterPromise
    const tx = await adapter.startTransaction()
    const update = tx.executeRaw({ sql: 'UPDATE t SET x = 1 WHERE id = 1', args: [], argTypes: [] })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const rollback = tx.rollback()
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    await update
    await rollback
    expect(sent).toEqual([
      { query: 'BEGIN', session: null },
      { query: 'UPDATE t SET x = 1 WHERE id = 1', session: 'session-1' },
      { query: 'ROLLBACK', session: 'session-2' },
    ])
  })

  test('commit waits for the in-flight UPDATE and uses its session', async () => {
    const { adapterPromise, sent, release } = createAdapterWithLockedUpdate()
    const adapter = await adapterPromise
    const tx = await adapter.startTransaction()
    const update = tx.executeRaw({ sql: 'UPDATE t SET x = 1 WHERE id = 1', args: [], argTypes: [] })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const commit = tx.commit()
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    await update
    await commit
    expect(sent).toEqual([
      { query: 'BEGIN', session: null },
      { query: 'UPDATE t SET x = 1 WHERE id = 1', session: 'session-1' },
      { query: 'COMMIT', session: 'session-2' },
    ])
  })

  test('rollback does not hang when the in-flight UPDATE never settles', async () => {
    // The UPDATE's response never arrives (release() is never called), as
    // on a dead connection. rollback() must still return within a bound
    // instead of waiting on the transaction mutex forever — otherwise the
    // TransactionManager's cancelAllTransactions() can never finish.
    const { adapterPromise, sent } = createAdapterWithLockedUpdate()
    const adapter = await adapterPromise
    const tx = await adapter.startTransaction()
    const update = tx.executeRaw({ sql: 'UPDATE t SET x = 1 WHERE id = 1', args: [], argTypes: [] })
    await new Promise((resolve) => setTimeout(resolve, 10))
    await tx.rollback()
    // Best effort: the ROLLBACK goes out with the last-known session, since
    // the UPDATE's response (which would have carried the transaction's
    // session) never arrived. The in-flight UPDATE never settles, so it is
    // deliberately not awaited.
    void update
    expect(sent).toEqual([
      { query: 'BEGIN', session: null },
      { query: 'UPDATE t SET x = 1 WHERE id = 1', session: 'session-1' },
      { query: 'ROLLBACK', session: 'session-1' },
    ])
  })
})

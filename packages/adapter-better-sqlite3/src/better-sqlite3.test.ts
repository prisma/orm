import type { ArgType, SqlDriverAdapter } from '@prisma/driver-adapter-utils'
import { ColumnTypeEnum } from '@prisma/driver-adapter-utils'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

import { PrismaBetterSqlite3Adapter, PrismaBetterSqlite3AdapterFactory } from './better-sqlite3'

function selectWithParams(adapter: SqlDriverAdapter, count: number) {
  const argType: ArgType = { scalarType: 'int', arity: 'scalar' }
  return adapter.queryRaw({
    sql: `SELECT 1 WHERE 1 IN (${Array.from({ length: count }, () => '?').join(', ')})`,
    args: Array.from({ length: count }, () => 1),
    argTypes: Array.from({ length: count }, () => argType),
  })
}

describe('getConnectionInfo', () => {
  it.each(['connect', 'connectToShadowDb'] as const)(
    '%s reports the bind parameter limit of the loaded SQLite build',
    async (method) => {
      const adapter = await new PrismaBetterSqlite3AdapterFactory({ url: ':memory:' })[method]()
      try {
        const maxBindValues = adapter.getConnectionInfo?.().maxBindValues

        // SQLite has defaulted to 32766 since 3.32.0, well above the 999 fallback.
        expect(maxBindValues).toBeGreaterThan(999)
        await expect(selectWithParams(adapter, maxBindValues!)).resolves.toMatchObject({ rows: [[1]] })
        await expect(selectWithParams(adapter, maxBindValues! + 1)).rejects.toThrow('too many SQL variables')
      } finally {
        await adapter.dispose()
      }
    },
  )

  it('leaves maxBindValues unset when the SQLite build does not report it', async () => {
    const client = new Database(':memory:')
    // Builds with SQLITE_OMIT_COMPILEOPTION_DIAGS return no compile options.
    client.pragma = () => []
    const adapter = new PrismaBetterSqlite3Adapter(client)
    try {
      expect(adapter.getConnectionInfo().maxBindValues).toBeUndefined()
    } finally {
      await adapter.dispose()
    }
  })

  it('does not report relation join support', async () => {
    const adapter = await new PrismaBetterSqlite3AdapterFactory({ url: ':memory:' }).connect()
    try {
      expect(adapter.getConnectionInfo?.().supportsRelationJoins).toBe(false)
    } finally {
      await adapter.dispose()
    }
  })
})

describe('queryRaw', () => {
  it('returns Bytes for a BLOB expression with no declared column type', async () => {
    const adapter = await new PrismaBetterSqlite3AdapterFactory({ url: ':memory:' }).connect()
    try {
      const result = await adapter.queryRaw({ sql: "SELECT X'DEADBEEF' AS b", args: [], argTypes: [] })

      expect(result.columnNames).toEqual(['b'])
      expect(result.columnTypes).toEqual([ColumnTypeEnum.Bytes])
      expect(Array.from(result.rows[0][0] as Uint8Array)).toEqual([0xde, 0xad, 0xbe, 0xef])
    } finally {
      await adapter.dispose()
    }
  })
})

describe('startTransaction mutex release', () => {
  it('releases the mutex when BEGIN throws so a later transaction can proceed', async () => {
    const client = new Database(':memory:')
    const adapter = new PrismaBetterSqlite3Adapter(client)

    try {
      const originalPrepare = client.prepare.bind(client)
      let shouldThrow = true

      // Make the first BEGIN call throw to simulate SQLITE_BUSY
      client.prepare = ((sql: string) => {
        if (shouldThrow && sql === 'BEGIN') {
          shouldThrow = false
          throw new Error('SQLITE_BUSY')
        }
        return originalPrepare(sql)
      }) as any

      // First transaction should reject because BEGIN threw
      await expect(adapter.startTransaction()).rejects.toThrow()

      // Second transaction should succeed - if the mutex was leaked, this would hang
      const tx = await adapter.startTransaction()
      await tx.rollback()
    } finally {
      await adapter.dispose()
    }
  })
})

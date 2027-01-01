import type { ArgType, SqlDriverAdapter } from '@prisma/driver-adapter-utils'
import { ColumnTypeEnum } from '@prisma/driver-adapter-utils'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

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

describe('placeholder binding', () => {
  const intArg: ArgType = { scalarType: 'int', arity: 'scalar' }
  const textArg: ArgType = { scalarType: 'string', arity: 'scalar' }

  let adapter: SqlDriverAdapter

  beforeEach(async () => {
    adapter = await new PrismaBetterSqlite3AdapterFactory({ url: ':memory:' }).connect()
    await adapter.executeScript(
      "CREATE TABLE user (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO user VALUES (1, 'a'), (2, 'b');",
    )
  })

  afterEach(async () => {
    await adapter.dispose()
  })

  it('binds anonymous ? placeholders from the args array', async () => {
    const result = await adapter.queryRaw({
      sql: 'SELECT name FROM user WHERE id = ?',
      args: [1],
      argTypes: [intArg],
    })

    expect(result.rows).toEqual([['a']])
  })

  it('binds ?NNN by number, not by appearance order', async () => {
    const result = await adapter.queryRaw({
      sql: 'SELECT ?2, ?1',
      args: ['first', 'second'],
      argTypes: [textArg, textArg],
    })

    expect(result.rows).toEqual([['second', 'first']])

    // Also cover executeRaw (executeIO takes the same binding path).
    await adapter.executeRaw({
      sql: 'INSERT INTO user (id, name) VALUES (?2, ?1)',
      args: ['c', 3],
      argTypes: [textArg, intArg],
    })
    const inserted = await adapter.queryRaw({ sql: 'SELECT name FROM user WHERE id = 3', args: [], argTypes: [] })
    expect(inserted.rows).toEqual([['c']])
  })

  it('reuses the same ?NNN index multiple times', async () => {
    const result = await adapter.queryRaw({
      sql: 'SELECT ?1, ?1, ?2, ?2',
      args: ['first', 'second'],
      argTypes: [textArg, textArg],
    })

    expect(result.rows).toEqual([['first', 'first', 'second', 'second']])
  })

  it('binds :name placeholders, reusing a name multiple times', async () => {
    const result = await adapter.queryRaw({
      sql: 'SELECT name FROM user WHERE id = :x OR id = :x',
      args: [1],
      argTypes: [intArg],
    })

    expect(result.rows).toEqual([['a']])
  })

  it('ignores placeholder-like text inside bracket- and backtick-quoted identifiers', async () => {
    const bracket = await adapter.queryRaw({
      sql: 'SELECT ? AS [:x]',
      args: [7],
      argTypes: [intArg],
    })
    const backtick = await adapter.queryRaw({
      sql: 'SELECT ? AS `:x`',
      args: [7],
      argTypes: [intArg],
    })

    expect(bracket.rows).toEqual([[7]])
    expect(backtick.rows).toEqual([[7]])
  })

  it('binds named parameters whose names collide with Object.prototype properties', async () => {
    const result = await adapter.queryRaw({
      sql: 'SELECT :toString, :constructor',
      args: ['first', 'second'],
      argTypes: [textArg, textArg],
    })

    expect(result.rows).toEqual([['first', 'second']])
  })

  it('preserves original digits for leading-zero numbered placeholders', async () => {
    const single = await adapter.queryRaw({
      sql: 'SELECT ?01',
      args: ['padded'],
      argTypes: [textArg],
    })
    const mixedFirst = await adapter.queryRaw({
      sql: 'SELECT ?01, ?1',
      args: ['first'],
      argTypes: [textArg],
    })

    expect(single.rows).toEqual([['padded']])
    expect(mixedFirst.rows).toEqual([['first', 'first']])
  })

  it.each(['SELECT ?1', 'SELECT :name', 'SELECT ?'])('rejects surplus arguments for %s', async (sql) => {
    await expect(adapter.queryRaw({ sql, args: [7, 8], argTypes: [intArg, intArg] })).rejects.toThrow(
      'Too many parameter values were provided',
    )
  })

  it('binds mixed anonymous, named, and gapped numbered placeholders', async () => {
    const numberedThenAnon = await adapter.queryRaw({
      sql: 'SELECT ?1, ?',
      args: [7, 8],
      argTypes: [intArg, intArg],
    })
    const anonThenNumbered = await adapter.queryRaw({
      sql: 'SELECT ?, ?2',
      args: [7, 8],
      argTypes: [intArg, intArg],
    })
    const gapped = await adapter.queryRaw({
      sql: 'SELECT ?3',
      args: [null, null, 9],
      argTypes: [intArg, intArg, intArg],
    })
    const combined = await adapter.queryRaw({
      sql: 'SELECT ?1, :name, ?',
      args: [7, 'foo', 9],
      argTypes: [intArg, textArg, intArg],
    })

    expect(numberedThenAnon.rows).toEqual([[7, 8]])
    expect(anonThenNumbered.rows).toEqual([[7, 8]])
    expect(gapped.rows).toEqual([[9]])
    expect(combined.rows).toEqual([[7, 'foo', 9]])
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

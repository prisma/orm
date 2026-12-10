import { Decimal } from '@prisma/client-runtime-utils'
import { describe, expect, test } from 'vitest'

import { CompactedBatchResponse, convertCompactedRows } from './batch'
import { UserFacingError } from './user-facing-error'

function compactedBatch(keys: string[], args: Record<string, {}>[], expectNonEmpty = false): CompactedBatchResponse {
  return {
    type: 'compacted',
    plan: {} as CompactedBatchResponse['plan'],
    arguments: args,
    nestedSelection: [...keys, 'name'],
    keys,
    expectNonEmpty,
  }
}

describe('convertCompactedRows', () => {
  test('returns the row of each argument, in argument order', () => {
    const rows = [
      { id: 'a', name: 'A', hidden: 1 },
      { id: 'b', name: 'B', hidden: 2 },
    ]
    const batch = compactedBatch(['id'], [{ id: 'b' }, { id: 'x' }, { id: 'a' }, { id: 'b' }])

    expect(convertCompactedRows(rows, batch)).toEqual([
      { id: 'b', name: 'B' },
      null,
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ])
  })

  test('returns P2025 for a missing row when the batch expects one', () => {
    const batch = compactedBatch(['id'], [{ id: 'x' }], true)

    const [result] = convertCompactedRows([{ id: 'a', name: 'A' }], batch)

    expect(result).toBeInstanceOf(UserFacingError)
    expect((result as UserFacingError).code).toBe('P2025')
  })

  test('matches compound keys', () => {
    const rows = [
      { a: 1, b: 'x', name: '1x' },
      { a: 1, b: 'y', name: '1y' },
      { a: 2, b: 'x', name: '2x' },
    ]
    const batch = compactedBatch(
      ['a', 'b'],
      [
        { a: 2, b: 'x' },
        { a: 1, b: 'y' },
        { a: 2, b: 'y' },
      ],
    )

    expect(convertCompactedRows(rows, batch)).toEqual([
      { a: 2, b: 'x', name: '2x' },
      { a: 1, b: 'y', name: '1y' },
      null,
    ])
  })

  test('still matches keys that doKeysMatch converts between types', () => {
    const rows = [
      { id: 1, name: 'number' },
      { id: 2, name: 'other' },
    ]
    const batch = compactedBatch(['id'], [{ id: '1' }, { id: 1n }, { id: new Decimal(1) }])

    expect(convertCompactedRows(rows, batch)).toEqual([
      { id: 1, name: 'number' },
      { id: 1, name: 'number' },
      { id: 1, name: 'number' },
    ])
  })

  test('still matches when the key column mixes types', () => {
    const rows = [
      { id: 'a', name: 'string' },
      { id: 1n, name: 'bigint' },
    ]
    const batch = compactedBatch(['id'], [{ id: 1 }, { id: 'a' }])

    expect(convertCompactedRows(rows, batch)).toEqual([
      { id: 1n, name: 'bigint' },
      { id: 'a', name: 'string' },
    ])
  })

  test('matches a large batch in linear time', () => {
    const n = 20_000
    const rows = Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, name: `${i}` }))
    const batch = compactedBatch(
      ['id'],
      Array.from({ length: n }, (_, i) => ({ id: `id-${n - 1 - i}` })),
    )

    const start = performance.now()
    const result = convertCompactedRows(rows, batch)
    const elapsed = performance.now() - start

    expect(result[0]).toEqual({ id: `id-${n - 1}`, name: `${n - 1}` })
    // a scan per argument needs about 2 * 10^8 comparisons here, which takes several seconds
    expect(elapsed).toBeLessThan(1000)
  })
})

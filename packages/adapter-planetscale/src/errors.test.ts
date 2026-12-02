import { describe, expect, test } from 'vitest'

import { convertDriverError } from './errors'

describe('PlanetScale error handling', () => {
  test('check constraint violation (3819) reports the constraint name', () => {
    const error = { code: 3819, message: "Check constraint 't_sum_check' is violated.", state: 'HY000' }
    expect(convertDriverError(error)).toEqual({
      kind: 'CheckConstraintViolation',
      constraint: { index: 't_sum_check' },
      originalCode: '3819',
      originalMessage: error.message,
    })
  })

  test('NULL into a NOT NULL column (1263) reports the column, not the row number', () => {
    const error = {
      code: 1263,
      message: "Column set to default value; NULL supplied to NOT NULL column 'name' at row 2",
      state: '22004',
    }
    expect(convertDriverError(error)).toEqual({
      kind: 'NullConstraintViolation',
      constraint: { fields: ['name'] },
      originalCode: '1263',
      originalMessage: error.message,
    })
  })
})

import { describe, expect, test } from 'vitest'

import { convertDriverError } from './errors'

describe('D1 error handling', () => {
  test('check constraint violation reports the constraint name', () => {
    const message = 'D1_ERROR: CHECK constraint failed: t_sum_check'
    expect(convertDriverError({ message })).toEqual({
      kind: 'CheckConstraintViolation',
      constraint: { index: 't_sum_check' },
      originalMessage: message,
    })
  })

  test('check constraint violation keeps an expression that contains a colon', () => {
    const message = "D1_ERROR: CHECK constraint failed: status IN ('a: b', 'c')"
    expect(convertDriverError({ message })).toEqual({
      kind: 'CheckConstraintViolation',
      constraint: { index: "status IN ('a: b', 'c')" },
      originalMessage: message,
    })
  })

  test.each([
    [
      'check constraint',
      'D1_ERROR: CHECK constraint failed: t_sum_check: SQLITE_CONSTRAINT',
      { kind: 'CheckConstraintViolation', constraint: { index: 't_sum_check' } },
    ],
    [
      'check constraint on an expression that contains a colon',
      "D1_ERROR: CHECK constraint failed: status IN ('a: b', 'c'): SQLITE_CONSTRAINT",
      { kind: 'CheckConstraintViolation', constraint: { index: "status IN ('a: b', 'c')" } },
    ],
    [
      'foreign key',
      'D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT',
      { kind: 'ForeignKeyConstraintViolation', constraint: { foreignKey: {} } },
    ],
    [
      'not null on a column whose name looks like an offset',
      'D1_ERROR: NOT NULL constraint failed: t.x at offset 3: SQLITE_CONSTRAINT',
      { kind: 'NullConstraintViolation', constraint: { fields: ['x at offset 3'] } },
    ],
  ])('%s: the violation is reported without the result code', (_name, message, expected) => {
    expect(convertDriverError({ message })).toEqual({ ...expected, originalMessage: message })
  })

  test('check constraint violation drops the extended result code', () => {
    const message =
      'D1_ERROR: CHECK constraint failed: age_check: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_CHECK)'
    expect(convertDriverError({ message })).toEqual({
      kind: 'CheckConstraintViolation',
      constraint: { index: 'age_check' },
      originalMessage: message,
    })
  })

  test.each([
    [
      'a missing column in a query',
      'D1_ERROR: no such column: main.User.nope at offset 7: SQLITE_ERROR',
      { kind: 'ColumnNotFound', column: 'main.User.nope' },
    ],
    [
      'a missing column in an insert',
      'D1_ERROR: table main.User has no column named nope: SQLITE_ERROR',
      { kind: 'ColumnNotFound', column: 'nope' },
    ],
  ])('%s is reported without the suffix D1 adds', (_name, message, expected) => {
    expect(convertDriverError({ message })).toEqual({ ...expected, originalMessage: message })
  })

  test('a message without the D1_ERROR prefix is reported without the offset and result code', () => {
    const message = 'no such column: nope at offset 7: SQLITE_ERROR'
    expect(convertDriverError({ message })).toEqual({
      kind: 'ColumnNotFound',
      column: 'nope',
      originalMessage: message,
    })
  })

  test('foreign key constraint violation is still a foreign key violation', () => {
    const message = 'D1_ERROR: FOREIGN KEY constraint failed'
    expect(convertDriverError({ message })).toEqual({
      kind: 'ForeignKeyConstraintViolation',
      constraint: { foreignKey: {} },
      originalMessage: message,
    })
  })
})

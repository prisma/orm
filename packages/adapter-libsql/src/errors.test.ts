import { describe, expect, test } from 'vitest'

import { convertDriverError } from './errors'

describe('LibSQL error handling', () => {
  test('missing error code gets defaulted to 1', () => {
    const dbError = convertDriverError({ code: '123456', message: 'An error occurred', rawCode: undefined })
    expect(dbError).toEqual({
      kind: 'sqlite',
      message: 'An error occurred',
      extendedCode: 1,
      originalMessage: 'An error occurred',
    })
  })

  describe('remote errors without a numeric code', () => {
    const remote = (message: string) => ({
      code: 'SQLITE_CONSTRAINT',
      message: `SQLITE_CONSTRAINT: SQLITE_CONSTRAINT: SQLite error: ${message}`,
      cause: { code: 'SQLITE_CONSTRAINT' },
    })

    test.each([
      [
        'unique',
        'UNIQUE constraint failed: User.email',
        { kind: 'UniqueConstraintViolation', constraint: { fields: ['email'] }, table: 'User' },
      ],
      [
        'primary key',
        'UNIQUE constraint failed: User.id',
        { kind: 'UniqueConstraintViolation', constraint: { fields: ['id'] }, table: 'User' },
      ],
      [
        'not null',
        'NOT NULL constraint failed: User.name',
        { kind: 'NullConstraintViolation', constraint: { fields: ['name'] } },
      ],
      [
        'not null on a column named like another constraint',
        'NOT NULL constraint failed: User.UNIQUE constraint failed',
        { kind: 'NullConstraintViolation', constraint: { fields: ['UNIQUE constraint failed'] } },
      ],
      [
        'foreign key',
        'FOREIGN KEY constraint failed',
        { kind: 'ForeignKeyConstraintViolation', constraint: { foreignKey: {} } },
      ],
      [
        'check',
        'CHECK constraint failed: t_sum_check',
        { kind: 'CheckConstraintViolation', constraint: { index: 't_sum_check' } },
      ],
    ])('%s violation is mapped from the message', (_name, message, expected) => {
      const error = remote(message)
      expect(convertDriverError(error)).toEqual({
        ...expected,
        originalCode: undefined,
        originalMessage: error.message,
      })
    })

    test('a non-constraint error that mentions a check constraint keeps the generic code', () => {
      const error = { code: 'SQLITE_ERROR', message: "SQLITE_ERROR: SQLite error: near 'CHECK constraint failed: x'" }
      expect(convertDriverError(error)).toEqual({
        kind: 'sqlite',
        extendedCode: 1,
        message: error.message,
        originalCode: undefined,
        originalMessage: error.message,
      })
    })

    test('other remote errors keep the generic code', () => {
      const error = { code: 'SQLITE_ERROR', message: 'SQLITE_ERROR: SQLite error: near "SELEC": syntax error' }
      expect(convertDriverError(error)).toEqual({
        kind: 'sqlite',
        extendedCode: 1,
        message: error.message,
        originalCode: undefined,
        originalMessage: error.message,
      })
    })
  })

  test.each([
    ['a missing table', 'SQLITE_ERROR: no such table: main.Nope', { kind: 'TableDoesNotExist', table: 'main.Nope' }],
    [
      'a missing column',
      'SQLITE_ERROR: no such column: main.User.nope',
      { kind: 'ColumnNotFound', column: 'main.User.nope' },
    ],
    [
      'a missing table whose name looks like an offset',
      'SQLITE_ERROR: no such table: main.t (at offset 3)',
      { kind: 'TableDoesNotExist', table: 'main.t (at offset 3)' },
    ],
    [
      'a missing table whose name contains a colon',
      'SQLITE_ERROR: no such table: main.a: b',
      { kind: 'TableDoesNotExist', table: 'main.a: b' },
    ],
    [
      'a missing column whose name contains a colon',
      'SQLITE_ERROR: no such column: a: b',
      { kind: 'ColumnNotFound', column: 'a: b' },
    ],
    [
      'a missing table whose name repeats the message',
      'SQLITE_ERROR: no such table: main.a no such table: b',
      { kind: 'TableDoesNotExist', table: 'main.a no such table: b' },
    ],
    [
      'a missing column whose name repeats the message',
      'SQLITE_ERROR: no such column: a no such column: b',
      { kind: 'ColumnNotFound', column: 'a no such column: b' },
    ],
  ])('local error for %s is mapped', (_name, message, expected) => {
    expect(convertDriverError({ code: 'SQLITE_ERROR', message, rawCode: 1 })).toEqual({
      ...expected,
      originalCode: '1',
      originalMessage: message,
    })
  })

  test.each([
    [
      'a missing table',
      'SQLITE_UNKNOWN',
      'SQLITE_UNKNOWN: SQLite error: no such table: main.Nope',
      { kind: 'TableDoesNotExist', table: 'main.Nope' },
    ],
    [
      'a missing column',
      'SQL_INPUT_ERROR',
      'SQL_INPUT_ERROR: SQL input error: no such column: main.User.nope (at offset 7)',
      { kind: 'ColumnNotFound', column: 'main.User.nope' },
    ],
  ])('remote error for %s is mapped', (_name, code, message, expected) => {
    expect(convertDriverError({ code, message })).toEqual({
      ...expected,
      originalCode: undefined,
      originalMessage: message,
    })
  })

  test('unique constraint violation reports the fields and the table', () => {
    const dbError = convertDriverError({
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      message: 'UNIQUE constraint failed: app_major_versions.appId, app_major_versions.number',
      rawCode: 2067,
    })
    expect(dbError).toEqual({
      kind: 'UniqueConstraintViolation',
      constraint: { fields: ['appId', 'number'] },
      table: 'app_major_versions',
      originalCode: '2067',
      originalMessage: 'UNIQUE constraint failed: app_major_versions.appId, app_major_versions.number',
    })
  })

  test('unique constraint violation reports no table when the column has no table prefix', () => {
    const dbError = convertDriverError({
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      message: "UNIQUE constraint failed: index 'users_email_idx'",
      rawCode: 2067,
    })
    expect(dbError).toEqual({
      kind: 'UniqueConstraintViolation',
      constraint: { fields: ["index 'users_email_idx'"] },
      originalCode: '2067',
      originalMessage: "UNIQUE constraint failed: index 'users_email_idx'",
    })
  })

  test('check constraint violation reports the constraint name', () => {
    const message = 'SQLITE_CONSTRAINT: CHECK constraint failed: t_sum_check'
    expect(convertDriverError({ code: 'SQLITE_CONSTRAINT', message, rawCode: 275 })).toEqual({
      kind: 'CheckConstraintViolation',
      constraint: { index: 't_sum_check' },
      originalCode: '275',
      originalMessage: message,
    })
  })
})

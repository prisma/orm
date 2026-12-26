import pg from 'pg'
import { describe, expect, it } from 'vitest'

import { customParsers, mapArg } from '../conversion'

describe('mapArg', () => {
  it('converts a date with a 4-digit year (value >= 1000-01-01) to the correct date', () => {
    const date = new Date('1999-12-31T23:59:59.999Z')
    const result = mapArg(date, { dbType: 'DATE', scalarType: 'datetime', arity: 'scalar' })
    expect(result).toBe('1999-12-31')
  })

  it('converts a date with a 3-digit year (0100-01-01 <= value < 1000-01-01) to the correct date', () => {
    const date = new Date('0999-12-31T23:59:59.999Z')
    const result = mapArg(date, { dbType: 'DATE', scalarType: 'datetime', arity: 'scalar' })
    expect(result).toBe('0999-12-31')
  })

  it('converts a date with a 2-digit year (0000-01-01 <= value < 0100-01-01) to the correct date', () => {
    const date = new Date('0099-12-31T23:59:59.999Z')
    const result = mapArg(date, { dbType: 'DATE', scalarType: 'datetime', arity: 'scalar' })
    expect(result).toBe('0099-12-31')
  })

  it('converts a date with a 4-digit year (value >= 1000-01-01) to the correct datetime', () => {
    const date = new Date('1999-12-31T23:59:59.999Z')
    const result = mapArg(date, { dbType: 'DATETIME', scalarType: 'datetime', arity: 'scalar' })
    expect(result).toBe('1999-12-31 23:59:59.999')
  })

  it('converts a date with a 3-digit year (0100-01-01 <= value < 1000-01-01) to the correct datetime', () => {
    const date = new Date('0999-12-31T23:59:59.999Z')
    const result = mapArg(date, { dbType: 'DATETIME', scalarType: 'datetime', arity: 'scalar' })
    expect(result).toBe('0999-12-31 23:59:59.999')
  })

  it('converts a date with a 2-digit year (0000-01-01 <= value < 0100-01-01) to the correct datetime', () => {
    const date = new Date('0099-12-31T23:59:59.999Z')
    const result = mapArg(date, { dbType: 'DATETIME', scalarType: 'datetime', arity: 'scalar' })
    expect(result).toBe('0099-12-31 23:59:59.999')
  })
})

describe('customParsers', () => {
  const MONEY = pg.types.builtins.MONEY
  const MONEY_ARRAY = 791

  it.each([
    ['$999.50', '999.50'],
    ['$1,234.50', '1234.50'],
    ['-$120.00', '-120.00'],
    ['-$1,620.00', '-1620.00'],
    ['$0.00', '0.00'],
    ['£999.50', '999.50'],
    ['¥500', '500'],
    ['￥1,234,568', '1234568'],
    ['₹1,234.50', '1234.50'],
    ['€5.00', '5.00'],
    ['HK$1,234.50', '1234.50'],
    ['-£120.00', '-120.00'],
    ['CHF-120.00', '-120.00'],
    ['￥-120', '-120'],
  ])('parses money %s as %s', (input, expected) => {
    expect(customParsers[MONEY](input)).toBe(expected)
  })

  it('parses a money array', () => {
    expect(customParsers[MONEY_ARRAY]('{"$1,234.50","-$5.00"}')).toEqual(['1234.50', '-5.00'])
  })

  it.each([
    '5,00 €',
    '$1.234,50',
    '₺1.234,00',
    '€ 5,00',
    'R$ 1.234,00',
    '$1.234',
    '($120.00)',
    '-$-120.00',
    '1,234.00₪',
    '$1234.50',
    '120.00',
    '$',
    'CHF 15.00',
    '−$120.00',
    '$−120.00',
    '－￥120',
    '+$5.00',
    '$5.00-',
  ])('rejects money %s, whose separators or sign cannot be read safely', (input) => {
    expect(() => customParsers[MONEY](input)).toThrow('Unsupported money format')
  })
})

describe('dates and timestamps with years above 9999', () => {
  const { DATE, TIMESTAMP, TIMESTAMPTZ } = pg.types.builtins
  const DATE_ARRAY = 1182
  const TIMESTAMP_ARRAY = 1115
  const TIMESTAMPTZ_ARRAY = 1185
  const instant = (value: unknown) => new Date(String(value)).toISOString()

  it('leaves 4-digit years unchanged', () => {
    expect(customParsers[DATE]('2026-09-02')).toBe('2026-09-02')
    expect(customParsers[TIMESTAMP]('2026-09-02 05:00:00')).toBe('2026-09-02T05:00:00+00:00')
    expect(customParsers[TIMESTAMPTZ]('2026-09-02 05:00:00+00')).toBe('2026-09-02T05:00:00+00:00')
  })

  it.each([
    ['10000-01-01 00:00:00', '+010000-01-01T00:00:00.000Z'],
    ['99999-12-31 23:59:59', '+099999-12-31T23:59:59.000Z'],
    ['202609-02-05 05:00:00', '+202609-02-05T05:00:00.000Z'],
    ['10000-06-15 12:34:56.123456', '+010000-06-15T12:34:56.123Z'],
  ])('reads timestamp %s as %s', (input, expected) => {
    expect(instant(customParsers[TIMESTAMP](input))).toBe(expected)
  })

  it.each([
    ['10000-01-01 00:00:00+00', '+010000-01-01T00:00:00.000Z'],
    ['99999-12-31 23:59:59+00', '+099999-12-31T23:59:59.000Z'],
    ['202609-02-05 05:00:00+00', '+202609-02-05T05:00:00.000Z'],
    ['10000-06-15 12:34:56.123456+00', '+010000-06-15T12:34:56.123Z'],
  ])('reads timestamptz %s as %s', (input, expected) => {
    expect(instant(customParsers[TIMESTAMPTZ](input))).toBe(expected)
  })

  it('reads a date', () => {
    expect(instant(customParsers[DATE]('10000-01-01'))).toBe('+010000-01-01T00:00:00.000Z')
  })

  it('reads arrays', () => {
    expect(customParsers[DATE_ARRAY]('{10000-01-01,2026-09-02}')).toEqual(['+010000-01-01', '2026-09-02'])
    expect(customParsers[TIMESTAMP_ARRAY]('{"10000-01-01 00:00:00","2026-09-02 05:00:00"}')).toEqual([
      '+010000-01-01T00:00:00+00:00',
      '2026-09-02T05:00:00+00:00',
    ])
    expect(customParsers[TIMESTAMPTZ_ARRAY]('{"10000-01-01 00:00:00+00","2026-09-02 05:00:00+00"}')).toEqual([
      '+010000-01-01T00:00:00+00:00',
      '2026-09-02T05:00:00+00:00',
    ])
  })
})

import { type ArgType, ColumnTypeEnum } from '@prisma/driver-adapter-utils'
import { describe, expect, it, test } from 'vitest'

import { ArrayColumnType, builtinParsers, convertArgs, fieldToColumnType, ScalarColumnType } from './conversion'

function getParser(oid: number) {
  const entry = builtinParsers.find((p) => p.oid === oid)
  if (!entry) {
    throw new Error(`No parser registered for OID ${oid}`)
  }
  return entry.parse
}

describe('conversion', () => {
  describe('null handling in type parsers', () => {
    test('normalize_date returns null for null input', () => {
      const parse = getParser(ScalarColumnType.DATE)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('normalize_timestamp returns null for null input', () => {
      const parse = getParser(ScalarColumnType.TIMESTAMP)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('normalize_timestamptz returns null for null input', () => {
      const parse = getParser(ScalarColumnType.TIMESTAMPTZ)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('normalize_timez returns null for null input', () => {
      const parse = getParser(ScalarColumnType.TIMETZ)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('normalize_money returns null for null input', () => {
      const parse = getParser(ScalarColumnType.MONEY)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('normalize_bool returns null for null input', () => {
      const parse = getParser(ScalarColumnType.BOOL)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('convertBytes returns null for null input', () => {
      const parse = getParser(ScalarColumnType.BYTEA)
      expect(parse(null as unknown as string)).toBeNull()
    })
  })

  describe('null handling in array type parsers', () => {
    test('date array parser returns null for null input', () => {
      const parse = getParser(ArrayColumnType.DATE_ARRAY)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('timestamp array parser returns null for null input', () => {
      const parse = getParser(ArrayColumnType.TIMESTAMP_ARRAY)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('timestamptz array parser returns null for null input', () => {
      const parse = getParser(ArrayColumnType.TIMESTAMPTZ_ARRAY)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('money array parser returns null for null input', () => {
      const parse = getParser(ArrayColumnType.MONEY_ARRAY)
      expect(parse(null as unknown as string)).toBeNull()
    })

    test('bytea array parser returns null for null input', () => {
      const parse = getParser(ArrayColumnType.BYTEA_ARRAY)
      expect(parse(null as unknown as string)).toBeNull()
    })
  })

  describe('normalize_timestamp', () => {
    const parse = getParser(ScalarColumnType.TIMESTAMP)

    test('converts space separator to T and appends UTC offset', () => {
      expect(parse('1996-12-19 16:39:57')).toBe('1996-12-19T16:39:57+00:00')
    })

    test('preserves fractional seconds', () => {
      expect(parse('2024-01-15 08:30:00.123456')).toBe('2024-01-15T08:30:00.123456+00:00')
    })

    test('supports arrays of timestamps', () => {
      expect(getParser(ArrayColumnType.TIMESTAMP_ARRAY)('{1996-12-19 16:39:57,2024-01-15 08:30:00}')).toEqual([
        '1996-12-19T16:39:57+00:00',
        '2024-01-15T08:30:00+00:00',
      ])
    })
  })

  describe('normalize_timestamptz', () => {
    const parse = getParser(ScalarColumnType.TIMESTAMPTZ)

    test('normalizes positive offset to UTC', () => {
      expect(parse('1996-12-19 16:39:57+05:30')).toBe('1996-12-19T16:39:57+00:00')
    })

    test('normalizes negative offset to UTC', () => {
      expect(parse('2024-01-15 08:30:00-08:00')).toBe('2024-01-15T08:30:00+00:00')
    })

    test('normalizes short offset format', () => {
      expect(parse('2024-01-15 08:30:00+05')).toBe('2024-01-15T08:30:00+00:00')
    })

    test('supports arrays of timestamptz', () => {
      expect(
        getParser(ArrayColumnType.TIMESTAMPTZ_ARRAY)('{1996-12-19 16:39:57+05:30,2024-01-15 08:30:00-08:00}'),
      ).toEqual(['1996-12-19T16:39:57+00:00', '2024-01-15T08:30:00+00:00'])
    })
  })

  describe('normalize_timez', () => {
    const parse = getParser(ScalarColumnType.TIMETZ)

    test('applies positive offset', () => {
      expect(parse('16:39:57+05:30')).toBe('11:09:57')
    })

    test('applies negative offset', () => {
      expect(parse('08:30:00-08:00')).toBe('16:30:00')
    })

    test('keeps fractional seconds and handles hour-only offsets', () => {
      expect(parse('10:30:00.123456+02')).toBe('08:30:00.123456')
      expect(parse('10:30:00+00')).toBe('10:30:00')
    })

    test('wraps across midnight', () => {
      expect(parse('01:00:00+02')).toBe('23:00:00')
      expect(parse('23:00:00-02')).toBe('01:00:00')
    })
  })

  describe('normalize_money', () => {
    const parse = getParser(ScalarColumnType.MONEY)

    test.each([
      ['$999.50', '999.50'],
      ['$1,234.56', '1234.56'],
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
    ])('parses %s as %s', (input, expected) => {
      expect(parse(input)).toBe(expected)
    })

    test('supports arrays of money', () => {
      expect(getParser(ArrayColumnType.MONEY_ARRAY)('{"$1,234.56","-$7,890.12"}')).toEqual(['1234.56', '-7890.12'])
    })

    test.each([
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
    ])('rejects %s, whose separators or sign cannot be read safely', (input) => {
      expect(() => parse(input)).toThrow('Unsupported money format')
    })
  })

  describe('normalize_bool', () => {
    const parse = getParser(ScalarColumnType.BOOL)

    test('converts f to false', () => {
      expect(parse('f')).toBe('false')
    })

    test('converts t to true', () => {
      expect(parse('t')).toBe('true')
    })
  })

  describe('convertBytes', () => {
    const parse = getParser(ScalarColumnType.BYTEA)

    test('converts base64 string to Buffer', () => {
      const result = parse('aGVsbG8=')
      expect(Buffer.isBuffer(result)).toBe(true)
      expect(result!.toString('utf8')).toBe('hello')
    })

    test('supports arrays of bytea', () => {
      const result = getParser(ArrayColumnType.BYTEA_ARRAY)('{aGVsbG8=,NULL}')
      expect(Array.isArray(result)).toBe(true)
      expect(result!.length).toBe(2)
      expect(Buffer.isBuffer(result![0])).toBe(true)
      expect(result![0]!.toString()).toBe('aGVsbG8=')
      expect(result![1]).toBeNull()
    })
  })

  describe('TIMETZ[]', () => {
    it('maps the timetz array OID to TimeArray instead of throwing', () => {
      expect(fieldToColumnType(ArrayColumnType.TIMETZ_ARRAY)).toBe(ColumnTypeEnum.TimeArray)
    })

    it('normalizes elements the same way scalar TIMETZ does', () => {
      const parse = getParser(ArrayColumnType.TIMETZ_ARRAY)
      expect(parse('{10:30:00+02,11:00:00-05:00,12:00:00}')).toEqual(['08:30:00', '16:00:00', '12:00:00'])
    })
  })

  describe('"char" and name columns', () => {
    it('maps "char" to Character instead of throwing', () => {
      expect(fieldToColumnType(ScalarColumnType.CHAR)).toBe(ColumnTypeEnum.Character)
    })

    it('maps name to Text instead of throwing', () => {
      expect(fieldToColumnType(ScalarColumnType.NAME)).toBe(ColumnTypeEnum.Text)
    })

    it('maps name[] to TextArray instead of throwing', () => {
      expect(fieldToColumnType(ArrayColumnType.NAME_ARRAY)).toBe(ColumnTypeEnum.TextArray)
    })

    it('parses name[] into an array', () => {
      expect(getParser(ArrayColumnType.NAME_ARRAY)('{pg_catalog,"my schema",NULL}')).toEqual([
        'pg_catalog',
        'my schema',
        null,
      ])
    })
  })

  describe('list columns', () => {
    test('every array type has a parser, so none comes back as the raw literal', () => {
      const missing = Object.entries(ArrayColumnType)
        .filter(([, oid]) => !builtinParsers.some((p) => p.oid === oid))
        .map(([name]) => name)
      expect(missing).toEqual([])
    })

    test('every array type maps to a column type', () => {
      for (const [name, oid] of Object.entries(ArrayColumnType)) {
        expect(() => fieldToColumnType(oid), name).not.toThrow()
      }
    })

    test('parses timestamptz arrays', () => {
      expect(fieldToColumnType(ArrayColumnType.TIMESTAMPTZ_ARRAY)).toBe(ColumnTypeEnum.DateTimeArray)
      expect(getParser(ArrayColumnType.TIMESTAMPTZ_ARRAY)('{"2024-01-15 08:30:00+00"}')).toEqual([
        '2024-01-15T08:30:00+00:00',
      ])
    })

    test('parses text-family arrays, keeping quoted commas and spaces and NULL', () => {
      const literal = '{a,"b c","x,y",NULL}'
      for (const oid of [ArrayColumnType.TEXT_ARRAY, ArrayColumnType.VARCHAR_ARRAY, ArrayColumnType.BPCHAR_ARRAY]) {
        expect(getParser(oid)(literal)).toEqual(['a', 'b c', 'x,y', null])
      }
    })

    test('parses uuid arrays', () => {
      expect(
        getParser(ArrayColumnType.UUID_ARRAY)(
          '{a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11,a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12}',
        ),
      ).toEqual(['a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12'])
    })

    test('parses numeric arrays element by element', () => {
      expect(getParser(ArrayColumnType.INT4_ARRAY)('{1,-2,NULL}')).toEqual(['1', '-2', null])
      expect(getParser(ArrayColumnType.INT8_ARRAY)('{9007199254740993}')).toEqual(['9007199254740993'])
      expect(getParser(ArrayColumnType.FLOAT8_ARRAY)('{1.5,-0.25}')).toEqual(['1.5', '-0.25'])
    })

    test('parses boolean arrays the same way as the scalar boolean', () => {
      expect(getParser(ArrayColumnType.BOOL_ARRAY)('{t,f,NULL}')).toEqual(['true', 'false', null])
    })

    test('returns null for a null list', () => {
      expect(getParser(ArrayColumnType.TEXT_ARRAY)(null as unknown as string)).toBeNull()
    })
  })

  describe('dates and timestamps with years above 9999', () => {
    const instant = (value: unknown) => new Date(String(value)).toISOString()

    test('leaves 4-digit years unchanged', () => {
      expect(getParser(ScalarColumnType.DATE)('2026-09-02')).toBe('2026-09-02')
      expect(getParser(ScalarColumnType.TIMESTAMP)('2026-09-02 05:00:00')).toBe('2026-09-02T05:00:00+00:00')
      expect(getParser(ScalarColumnType.TIMESTAMPTZ)('2026-09-02 05:00:00+00')).toBe('2026-09-02T05:00:00+00:00')
    })

    test.each([
      ['10000-01-01 00:00:00', '+010000-01-01T00:00:00.000Z'],
      ['99999-12-31 23:59:59', '+099999-12-31T23:59:59.000Z'],
      ['202609-02-05 05:00:00', '+202609-02-05T05:00:00.000Z'],
      ['10000-06-15 12:34:56.123456', '+010000-06-15T12:34:56.123Z'],
    ])('reads timestamp %s as %s', (input, expected) => {
      expect(instant(getParser(ScalarColumnType.TIMESTAMP)(input))).toBe(expected)
    })

    test.each([
      ['10000-01-01 00:00:00+00', '+010000-01-01T00:00:00.000Z'],
      ['99999-12-31 23:59:59+00', '+099999-12-31T23:59:59.000Z'],
      ['202609-02-05 05:00:00+00', '+202609-02-05T05:00:00.000Z'],
      ['10000-06-15 12:34:56.123456+00', '+010000-06-15T12:34:56.123Z'],
    ])('reads timestamptz %s as %s', (input, expected) => {
      expect(instant(getParser(ScalarColumnType.TIMESTAMPTZ)(input))).toBe(expected)
    })

    test('reads a date', () => {
      expect(instant(getParser(ScalarColumnType.DATE)('10000-01-01'))).toBe('+010000-01-01T00:00:00.000Z')
    })

    test('reads arrays', () => {
      expect(getParser(ArrayColumnType.DATE_ARRAY)('{10000-01-01,2026-09-02}')).toEqual(['+010000-01-01', '2026-09-02'])
      expect(getParser(ArrayColumnType.TIMESTAMP_ARRAY)('{"10000-01-01 00:00:00","2026-09-02 05:00:00"}')).toEqual([
        '+010000-01-01T00:00:00+00:00',
        '2026-09-02T05:00:00+00:00',
      ])
      expect(
        getParser(ArrayColumnType.TIMESTAMPTZ_ARRAY)('{"10000-01-01 00:00:00+00","2026-09-02 05:00:00+00"}'),
      ).toEqual(['+010000-01-01T00:00:00+00:00', '2026-09-02T05:00:00+00:00'])
    })
  })

  describe('convertArgs', () => {
    const list = (scalarType: ArgType['scalarType']): ArgType => ({ scalarType, arity: 'list' })
    const scalar = (scalarType: ArgType['scalarType']): ArgType => ({ scalarType, arity: 'scalar' })

    test('sends a string list as an array literal', () => {
      expect(convertArgs([['a', 'b']], [list('string')])).toEqual(['{"a","b"}'])
    })

    test('quotes commas, braces and spaces and escapes quotes and backslashes', () => {
      expect(convertArgs([['a,b', '{c}', 'say "hi"', 'c\\d']], [list('string')])).toEqual([
        '{"a,b","{c}","say \\"hi\\"","c\\\\d"}',
      ])
    })

    test('sends a null element as NULL and an empty list as {}', () => {
      expect(convertArgs([['a', null], []], [list('string'), list('string')])).toEqual(['{"a",NULL}', '{}'])
    })

    test('converts each element with the scalar rules', () => {
      expect(
        convertArgs(
          [[1, 2], [true, false], [new Date('2024-01-15T08:30:00.000Z')]],
          [list('int'), list('boolean'), list('datetime')],
        ),
      ).toEqual(['{"1","2"}', '{"true","false"}', '{"2024-01-15T08:30:00.000Z"}'])
    })

    test('leaves scalar arguments as they were', () => {
      expect(convertArgs(['a,b', 42, null], [scalar('string'), scalar('int'), scalar('string')])).toEqual([
        'a,b',
        '42',
        null,
      ])
    })
  })
})

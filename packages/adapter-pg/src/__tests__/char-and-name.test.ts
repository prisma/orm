import { ColumnTypeEnum } from '@prisma/driver-adapter-utils'
import { describe, expect, it } from 'vitest'

import { customParsers, fieldToColumnType } from '../conversion'

const CHAR_OID = 18
const NAME_OID = 19
const CHAR_ARRAY_OID = 1002
const NAME_ARRAY_OID = 1003

describe('"char" and name columns', () => {
  it('maps "char" to Character instead of throwing', () => {
    expect(fieldToColumnType(CHAR_OID)).toBe(ColumnTypeEnum.Character)
  })

  it('maps name to Text', () => {
    expect(fieldToColumnType(NAME_OID)).toBe(ColumnTypeEnum.Text)
  })

  it('maps name[] to TextArray instead of throwing', () => {
    expect(fieldToColumnType(NAME_ARRAY_OID)).toBe(ColumnTypeEnum.TextArray)
  })

  it('parses "char"[] into an array instead of returning the array literal', () => {
    const parse = customParsers[CHAR_ARRAY_OID] as (value: string) => (string | null)[]
    expect(parse('{r,",","\\"",NULL}')).toEqual(['r', ',', '"', null])
  })

  it('parses name[] into an array', () => {
    const parse = customParsers[NAME_ARRAY_OID] as (value: string) => (string | null)[]
    expect(parse('{pg_catalog,"my schema",NULL}')).toEqual(['pg_catalog', 'my schema', null])
  })
})

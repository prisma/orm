import { describe, expect, it } from 'vitest';
import { prisma7PostgresBinding } from '../src/core/prisma7-binding';

const string = (value: string) => ({ kind: 'string', value }) as const;
const number = (value: string) => ({ kind: 'number', value }) as const;
const status = { namespaceId: 'public', typeName: 'status', members: [{ value: 'ACTIVE' }] };
const text = { columnName: 'title', dataType: 'pg/text', value: string('x') };

describe('the Prisma 7 binding states no predicate for', () => {
  it('no comparisons', () => {
    expect(prisma7PostgresBinding.indexPredicate([])).toBeUndefined();
  });

  it.each([
    ['a date and time', { ...text, dataType: 'pg/timestamp', value: string('2020-01-01') }],
    ['a uuid', { ...text, dataType: 'pg/uuid' }],
    ['a char', { ...text, dataType: 'pg/char' }],
    ['a decimal', { ...text, dataType: 'pg/numeric', value: number('1') }],
    ['a float', { ...text, dataType: 'pg/float8', value: number('1.5') }],
    ['an integer outside int4', { ...text, dataType: 'pg/int8', value: number('2147483648') }],
    ['an integer with leading zeros', { ...text, dataType: 'pg/int4', value: number('007') }],
    ['negative zero', { ...text, dataType: 'pg/int4', value: number('-0') }],
    ['a list compared with a value', { ...text, list: true }],
    ['a label the enum does not have', { ...text, dataType: 'pg/enum', nativeEnum: status }],
    ['a column whose quoting depends on the PostgreSQL version', { ...text, columnName: 'json' }],
    [
      'an enum whose quoting depends on the PostgreSQL version',
      {
        ...text,
        dataType: 'pg/enum',
        value: string('ACTIVE'),
        nativeEnum: { ...status, typeName: 'system_user' },
      },
    ],
  ])('%s', (_label, { dataType, ...comparison }) => {
    const stated = {
      columnName: 'deleted',
      column: { dataType: 'pg/bool' },
      list: false,
      nativeEnum: undefined,
      not: false,
      value: { kind: 'boolean', value: false },
    } as const;
    expect(prisma7PostgresBinding.indexPredicate([stated])).toBe('(deleted = false)');
    expect(
      prisma7PostgresBinding.indexPredicate([
        stated,
        { ...stated, ...comparison, column: { dataType } },
      ]),
    ).toBeUndefined();
  });
});

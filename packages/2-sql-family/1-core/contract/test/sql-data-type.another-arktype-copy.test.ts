import { fromAnotherArktypeCopy } from '@repo/test-utils/another-arktype-copy';
import { type Type, type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { resolveWrittenSqlTypes, type SqlTypeParams, sqlDataType } from '../src/sql-data-type';

type LengthParams = { readonly length?: number };

/** A schema whose output is the parameters it was given; a morph types its output as the morph, which `sqlDataType` does not take. */
const lengthSchema = (schema: Type<unknown>) => schema as Type<LengthParams>;

const schemas: readonly (readonly [string, Type<LengthParams>])[] = [
  ['a plain schema', type({ 'length?': 'number.integer >= 1' })],
  [
    'a schema that constrains after a morph with .to',
    lengthSchema(
      type({
        'length?': type('number')
          .pipe((length) => length)
          .to('number.integer >= 1'),
      }),
    ),
  ],
  [
    'a schema that constrains after a morph with .pipe',
    lengthSchema(
      type({ 'length?': type('number').pipe((length) => length, type('number.integer >= 1')) }),
    ),
  ],
  [
    'a morph that refuses with ctx.error',
    lengthSchema(
      type({
        'length?': type('number').pipe((length, ctx) =>
          length >= 1 ? length : ctx.error('at least 1'),
        ),
      }),
    ),
  ],
];

const copies = [
  ['this copy of arktype', <T extends Type<unknown>>(schema: T) => schema],
  ['another copy of arktype', fromAnotherArktypeCopy],
] as const;

describe.each(copies)(
  'a SQL data type whose parameter schema is built by %s',
  (_copy, fromCopy) => {
    describe.each(schemas)('with %s', (_schema, params) => {
      const declared = sqlDataType<SqlTypeParams & LengthParams>('t/bit', {
        read: (json) => json,
        params: fromCopy(params),
        paramKeys: { length: 'optional' },
        texts: [
          { text: 'bit', written: true },
          { text: 'bit({length})', written: true, catalog: true },
        ],
        normalize: (given) => ({ ...given, length: Math.max(given.length ?? 1, 1) }),
      });

      it('keeps parameters its schema refuses as written, in its normal form and its catalog form', () => {
        expect({
          normalForm: declared.sql.normalize({ length: 0 }),
          catalogForm: declared.sql.catalogParams({ length: 0 }),
        }).toEqual({ normalForm: { length: 0 }, catalogForm: { length: 0 } });
      });

      it('reads no type from a text whose parameters its schema refuses', () => {
        expect(resolveWrittenSqlTypes('bit(0)', [declared])).toEqual([]);
      });

      it('reads a text whose parameters its schema accepts', () => {
        expect(
          resolveWrittenSqlTypes('bit(3)', [declared]).map(({ dataType, typeParams }) => ({
            dataType: dataType.id,
            typeParams,
          })),
        ).toEqual([{ dataType: 't/bit', typeParams: { length: 3 } }]);
      });
    });
  },
);

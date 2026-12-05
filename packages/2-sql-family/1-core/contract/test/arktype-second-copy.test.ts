import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { createContract } from '@repo/test-utils';
import { type } from 'arktype';
import { type as typeOfSecondCopy } from 'arktype-second-copy';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { col, index, table } from '../src/factories';
import { validateIndexTypes } from '../src/index-type-validation';
import { defineIndexTypes, indexTypeRegistryOf } from '../src/index-types';
import { renderSqlTypeName, resolveWrittenSqlTypes, sqlDataType } from '../src/sql-data-type';
import type { SqlStorage } from '../src/types';

const keyColumnOptions = typeOfSecondCopy({ '+': 'reject', key_column: 'string' });

const lengthParams = typeOfSecondCopy({ 'length?': 'number.integer >= 1' });

function contractWithIndex(options: Record<string, unknown>) {
  return createContract<SqlStorage>({
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          kind: 'test-sql-namespace',
          entries: {
            table: {
              doc: table(
                { id: col('pg/int4', 'pg/int4@1'), body: col('pg/text', 'pg/text@1') },
                {
                  pk: { columns: ['id'] },
                  indexes: [index('doc_body_idx', ['body'], { type: 'fixture_am', options })],
                },
              ),
            },
          },
        },
      },
    },
  });
}

describe('validators built by a real second copy of arktype', () => {
  it('are a second copy: their errors are not this copy’s class', () => {
    expect(keyColumnOptions({}) instanceof type.errors).toBe(false);
  });

  it('are accepted as a data type’s parameter schema, which takes any Standard Schema', () => {
    const declared = sqlDataType('t/x', {
      read: (json) => json,
      params: typeOfSecondCopy({ 'length?': 'number' }),
      paramKeys: { length: 'optional' },
    });
    expectTypeOf(declared.sql.normalize).parameter(0).toEqualTypeOf<{ length?: number }>();
  });

  describe('as an extension’s index-type options validator', () => {
    const indexTypes = defineIndexTypes().add('fixture_am', { options: keyColumnOptions });
    const registry = indexTypeRegistryOf({ id: 'fixture', indexTypes });

    it('narrows the options the index type takes', () => {
      expectTypeOf<(typeof indexTypes.IndexTypes)['fixture_am']['options']>().toEqualTypeOf<{
        key_column: string;
      }>();
    });

    it('narrows the options of a validator with a morph to what an author writes', () => {
      const parsed = defineIndexTypes().add('m', {
        options: typeOfSecondCopy({ fill: 'string.numeric.parse' }),
      });
      expectTypeOf<(typeof parsed.IndexTypes)['m']['options']>().toEqualTypeOf<{
        fill: string;
      }>();
    });

    it('accepts valid options', () => {
      expect(() =>
        validateIndexTypes(contractWithIndex({ key_column: 'id' }), registry, () => []),
      ).not.toThrow();
    });

    it('refuses invalid options with the validator’s message', () => {
      expect(() =>
        validateIndexTypes(contractWithIndex({ wrong_key: 'id' }), registry, () => []),
      ).toThrow(
        `Namespace "${UNBOUND_NAMESPACE_ID}" table "doc" index "doc_body_idx" has invalid options for type "fixture_am": key_column must be a string (was missing)\nwrong_key must be removed`,
      );
    });
  });

  describe('as an extension’s data-type parameter schema', () => {
    const bit = sqlDataType('t/bit', {
      read: (json) => json,
      params: lengthParams,
      paramKeys: { length: 'optional' },
      texts: [
        { text: 'bit', written: true },
        { text: 'bit({length})', written: true, catalog: true },
      ],
      normalize: (given) => ({ ...given, length: Math.max(given.length ?? 1, 1) }),
    });

    it('keeps refused parameters as written in their normal form', () => {
      expect(bit.sql.normalize({ length: 0 })).toEqual({ length: 0 });
    });

    it('reads no type from a text whose parameters it refuses, and reads one it accepts', () => {
      expect({
        refused: resolveWrittenSqlTypes('bit(0)', [bit]),
        accepted: resolveWrittenSqlTypes('bit(3)', [bit]).map(({ typeParams }) => typeParams),
      }).toEqual({ refused: [], accepted: [{ length: 3 }] });
    });

    it('is refused when built by this copy, which the framework’s parameter check recognises', () => {
      const thisCopyBit = sqlDataType('t/bit', {
        read: (json) => json,
        params: type({ 'length?': 'number.integer >= 1' }),
        paramKeys: { length: 'optional' },
        texts: [
          { text: 'bit', written: true },
          { text: 'bit({length})', written: true, catalog: true },
        ],
        normalize: (given) => ({ ...given, length: Math.max(given.length ?? 1, 1) }),
      });
      expect(() => renderSqlTypeName(thisCopyBit, { length: 0 })).toThrow(
        expect.objectContaining({ code: 'CONTRACT.TYPE_PARAMS_INVALID' }),
      );
    });

    it('refuses parameters a second copy’s schema refuses', () => {
      expect(() => renderSqlTypeName(bit, { length: 0 })).toThrow(
        expect.objectContaining({ code: 'CONTRACT.TYPE_PARAMS_INVALID' }),
      );
    });
  });
});

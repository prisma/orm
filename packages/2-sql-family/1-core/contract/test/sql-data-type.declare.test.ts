import type { JsonValue } from '@internal/contract/types';
import { dataType } from '@internal/framework-components/codec';
import { InvariantError } from '@internal/utils/invariant-error';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { isSqlDataType, sqlDataType } from '../src/sql-data-type';
import { enumType, int4, numeric } from './sql-data-type-fixtures';

const precisionParams = type({ 'precision?': 'number.integer >= 0' });
const precisionKeys = { precision: 'optional' } as const;

describe('sqlDataType', () => {
  it('declares a data type with its SQL facts', () => {
    expect(int4).toMatchObject({ id: 't/int4', casts: {} });
    expect(int4.sql.texts).toEqual([
      { text: 'int4', written: true },
      { text: 'integer', catalog: true },
      { text: 'int' },
    ]);
    expect(int4.sql.claimsKind).toBeUndefined();
    expect(int4.sql.render).toBeUndefined();
    expect(int4.sql.fromReported).toBeUndefined();
  });

  it('refuses a parameter schema without parameter keys, naming the data type', () => {
    expect(() =>
      // @ts-expect-error a data type with a parameter schema declares its parameter keys
      sqlDataType('t/unkeyed-params', { read: (json) => json, params: precisionParams }),
    ).toThrow(
      expect.objectContaining({
        name: 'InvariantError',
        message: expect.stringMatching(/t\/unkeyed-params/),
      }),
    );
  });

  it('normalizes with the identity unless a normal form is declared', () => {
    expect(int4.sql.normalize({})).toEqual({});
    expect(numeric.sql.normalize({ precision: 10 })).toEqual({ precision: 10, scale: 0 });
  });

  it('keeps parameters its schema refuses as written, in its normal form and in a value', () => {
    expect({
      normalForm: numeric.sql.normalize({ precision: 0 }),
      value: numeric.valueFrom('1', { precision: 0 }).params,
    }).toEqual({ normalForm: { precision: 0 }, value: { precision: 0 } });
  });

  it('keeps the casts, list cast and parameter schema of the framework declaration', () => {
    const params = type({ 'length?': 'number.integer >= 1' });
    const declared = sqlDataType('t/varchar', {
      read: (json) => json,
      params,
      paramKeys: { length: 'optional' },
      casts: { [int4.id]: (value) => String(value) },
      listCast: { of: [int4.id], cast: (elements) => [...elements] },
      texts: [{ text: 'varchar', written: true, catalog: true }],
    });
    expect(declared.params).toBe(params);
    expect(declared.casts[int4.id]?.(1)).toBe('1');
    expect(declared.listCast?.of).toEqual(['t/int4']);
  });

  it('keeps every field of the framework declaration', () => {
    const casts = { [int4.id]: (value: JsonValue) => value };
    const read = (json: JsonValue) => (json === 'old' ? 'new' : json);
    const declared = sqlDataType('t/kept', {
      read,
      casts,
      texts: [{ text: 'kept', written: true, catalog: true }],
    });
    const plain = dataType('t/kept', { read, casts });
    const fields = (type: object) =>
      Object.fromEntries(
        Object.entries(type).filter(([key, value]) => key !== 'sql' && typeof value !== 'function'),
      );
    expect(fields(declared)).toEqual(fields(plain));
    const refusal = 't/kept JSON value must be "new", as t/kept stores this value';
    expect(() => declared.fromContract('old', {})).toThrow(refusal);
    expect(() => plain.fromContract('old', {})).toThrow(refusal);
    expect(declared.toContract(declared.fromContract('new', {}))).toBe('new');
  });

  it('validates its id like every data type', () => {
    expect(() => sqlDataType('t/int4@1', { read: (json) => json })).toThrow(
      /is not a data type id/,
    );
  });

  describe('a text is lower case, single-spaced, literal characters and placeholders', () => {
    it.each([
      ['an upper-case letter', 'Integer'],
      ['two spaces in a row', 'double  precision'],
      ['a leading space', ' int4'],
      ['a trailing space', 'int4 '],
      ['a tab', 'double\tprecision'],
      ['a character outside the literal set', 'int4[]'],
      ['a double quote', '"char"'],
      ['an unclosed placeholder', 'numeric({precision'],
      ['an empty placeholder', 'numeric({})'],
      ['an empty text', ''],
    ])('refuses %s', (_why, text) => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: precisionParams,
          paramKeys: precisionKeys,
          texts: [{ text }],
        }),
      ).toThrow(InvariantError);
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: precisionParams,
          paramKeys: precisionKeys,
          texts: [{ text }],
        }),
      ).toThrow(/t\/bad/);
    });

    it('refuses a placeholder that names no parameter', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: precisionParams,
          paramKeys: precisionKeys,
          texts: [{ text: 'numeric({scale})' }],
        }),
      ).toThrow(/scale/);
    });

    it('refuses a placeholder on a type without parameters', () => {
      expect(() =>
        sqlDataType('t/bad', { read: (json) => json, texts: [{ text: 'numeric({precision})' }] }),
      ).toThrow(InvariantError);
    });

    it('accepts brackets, commas, spaces and placeholders in one text', () => {
      const declared = sqlDataType('t/ok', {
        read: (json) => json,
        params: precisionParams,
        paramKeys: precisionKeys,
        texts: [{ text: 'time({precision}) with time zone', catalog: true }],
      });
      expect(declared.sql.texts).toHaveLength(1);
    });
  });

  describe('one written and one catalog text per placeholder set', () => {
    it('refuses two written texts with the same placeholders', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          texts: [
            { text: 'int4', written: true },
            { text: 'integer', written: true },
          ],
        }),
      ).toThrow(InvariantError);
    });

    it('refuses two catalog texts with the same placeholders', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: precisionParams,
          paramKeys: precisionKeys,
          texts: [
            { text: 'time({precision})', catalog: true },
            { text: 'time({precision}) without time zone', catalog: true },
          ],
        }),
      ).toThrow(/t\/bad/);
    });

    it('allows one text to be both written and catalog', () => {
      expect(
        sqlDataType('t/ok', {
          read: (json) => json,
          texts: [{ text: 'text', written: true, catalog: true }],
        }).sql.texts,
      ).toHaveLength(1);
    });

    it('allows several texts that only claim to share a placeholder set', () => {
      expect(
        sqlDataType('t/ok', {
          read: (json) => json,
          texts: [{ text: 'int4', written: true }, { text: 'int' }, { text: 'integer' }],
        }).sql.texts,
      ).toHaveLength(3);
    });

    it('counts placeholder sets by name, not by position', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: type({ 'a?': 'number', 'b?': 'number' }),
          paramKeys: { a: 'optional', b: 'optional' },
          texts: [
            { text: 'x({a},{b})', written: true },
            { text: 'y({b},{a})', written: true },
          ],
        }),
      ).toThrow(InvariantError);
    });
  });

  describe('display differs from text in letter case only', () => {
    it('refuses a display that differs in more than case', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          texts: [{ text: 'geometry', written: true, display: 'Geometry ' }],
        }),
      ).toThrow(InvariantError);
    });

    it('refuses a display that writes a placeholder differently', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: type({ 'srid?': 'number' }),
          paramKeys: { srid: 'optional' },
          texts: [
            {
              text: 'geometry(geometry,{srid})',
              written: true,
              display: 'geometry(Geometry,{SRID})',
            },
          ],
        }),
      ).toThrow(/t\/bad.*SRID/);
    });

    it('allows a display that differs in case only', () => {
      const declared = sqlDataType('t/ok', {
        read: (json) => json,
        params: type({ srid: 'number' }),
        paramKeys: { srid: 'required' },
        texts: [
          {
            text: 'geometry(geometry,{srid})',
            written: true,
            display: 'geometry(Geometry,{srid})',
          },
        ],
      });
      expect(declared.sql.texts[0]?.display).toBe('geometry(Geometry,{srid})');
    });
  });

  describe('render goes with claimsKind or nameIsCatalogText; fromReported goes with claimsKind, which excludes texts', () => {
    it('refuses render without claimsKind or nameIsCatalogText', () => {
      expect(() => sqlDataType('t/bad', { read: (json) => json, render: () => 'x' })).toThrow(
        InvariantError,
      );
    });

    it('allows render with nameIsCatalogText and no texts or kind', () => {
      const named = sqlDataType('t/named', {
        read: (json) => json,
        nameIsCatalogText: true,
        render: () => 'x',
      });
      expect(named.sql).toMatchObject({
        texts: [],
        claimsKind: undefined,
        nameIsCatalogText: true,
      });
      expect(named.sql.render?.({})).toBe('x');
    });

    it('refuses nameIsCatalogText without render, next to texts, or next to claimsKind', () => {
      const render = () => 'x';
      expect(
        [
          () => sqlDataType('t/bad', { read: (json) => json, nameIsCatalogText: true }),
          () =>
            sqlDataType('t/bad', {
              read: (json) => json,
              nameIsCatalogText: true,
              render,
              texts: [{ text: 'x', written: true }],
            }),
          () =>
            sqlDataType('t/bad', {
              read: (json) => json,
              nameIsCatalogText: true,
              render,
              claimsKind: 'enum',
            }),
        ].map((declare) => {
          try {
            declare();
            return 'declared';
          } catch (error) {
            return error instanceof InvariantError ? 'refused' : 'other';
          }
        }),
      ).toEqual(['refused', 'refused', 'refused']);
    });

    it('refuses fromReported without claimsKind', () => {
      expect(() =>
        sqlDataType('t/bad', { read: (json) => json, fromReported: () => ({}) }),
      ).toThrow(/t\/bad/);
    });

    it('refuses texts next to claimsKind', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          claimsKind: 'enum',
          texts: [{ text: 'enum' }],
        }),
      ).toThrow(InvariantError);
    });

    it('allows a kind claim with render and fromReported', () => {
      expect(enumType.sql.claimsKind).toBe('enum');
      expect(enumType.sql.render?.({ typeName: 'app.status' })).toBe('"app"."status"');
      expect(
        enumType.sql.fromReported?.({
          text: 'status',
          kind: 'enum',
          schema: 'public',
          name: 'status',
        }),
      ).toEqual({ typeName: 'status' });
    });
  });

  describe('every normal form has a written text', () => {
    const lengthParams = type({ 'length?': 'number.integer >= 1' });
    const lengthOneWhenBare = (params: { readonly length?: number }) =>
      params.length === undefined ? { ...params, length: 1 } : params;

    it('refuses a normal form whose parameters only a catalog text takes, naming them', () => {
      expect(() =>
        sqlDataType('t/bad', {
          read: (json) => json,
          params: lengthParams,
          paramKeys: { length: 'optional' },
          texts: [
            { text: 'bit', written: true },
            { text: 'bit({length})', catalog: true },
          ],
          normalize: lengthOneWhenBare,
        }),
      ).toThrow(/t\/bad.*\[length\]/);
    });

    it('accepts a normal form that a written text takes', () => {
      const declared = sqlDataType('t/ok', {
        read: (json) => json,
        params: lengthParams,
        paramKeys: { length: 'optional' },
        texts: [
          { text: 'bit', written: true },
          { text: 'bit({length})', written: true, catalog: true },
        ],
        normalize: lengthOneWhenBare,
      });
      expect(declared.sql.normalize({})).toEqual({ length: 1 });
    });

    it('exempts a type that is never written', () => {
      expect(
        sqlDataType('t/never-written', { read: (json) => json, texts: [{ text: 'anyarray' }] }).sql
          .texts,
      ).toEqual([{ text: 'anyarray' }]);
    });
  });
});

describe('isSqlDataType', () => {
  it('recognises a SQL data type', () => {
    expect(isSqlDataType(int4)).toBe(true);
  });

  it('does not claim a plain data type', () => {
    expect(isSqlDataType(dataType('t/plain', { read: (json) => json }))).toBe(false);
  });
});

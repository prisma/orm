import { describe, expect, it } from 'vitest';
import { ParamRef, RawExpr } from '../../src/exports/ast';
import { createRawSql, param } from '../../src/exports/expression';

const sql = createRawSql({
  inferCodec: (value) => (typeof value === 'number' ? 'test/int' : 'test/text'),
});

function parts(builder: ReturnType<typeof sql>) {
  const ast = builder.returns('test/int').buildAst();
  expect(ast).toBeInstanceOf(RawExpr);
  if (!(ast instanceof RawExpr)) throw new Error('Expected a raw expression');
  return ast.parts;
}

function params(builder: ReturnType<typeof sql>) {
  return parts(builder).filter((part): part is ParamRef => part instanceof ParamRef);
}

describe('raw SQL fragments', () => {
  it('splices unfinished templates without inventing an expression codec', () => {
    const condition = sql`id = ${7}`;
    const query = sql`SELECT id FROM users WHERE ${condition} AND active = ${true}`;
    expect(params(query).map((parameter) => parameter.value)).toEqual([7, true]);
    expect(
      parts(query)
        .filter((part) => typeof part === 'string')
        .join(''),
    ).toBe('SELECT id FROM users WHERE id =  AND active = ');
    expect(parts(query).some((part) => part instanceof RawExpr)).toBe(false);
  });

  it('joins values with their inferred and explicit codecs in authored order', () => {
    const date = new Date('2026-01-01T00:00:00.000Z');
    const explicit = param(date, { codecId: 'test/date' });
    const values = sql.join([3, explicit, "quoted' value"]);
    const query = sql`SELECT ${values}`;
    expect(params(query).map((parameter) => [parameter.value, parameter.codec?.codecId])).toEqual([
      [3, 'test/int'],
      [date, 'test/date'],
      ["quoted' value", 'test/text'],
    ]);
    expect(params(query)[1]).toBe(explicit);
    expect(
      parts(query)
        .filter((part) => typeof part === 'string')
        .join(''),
    ).toBe('SELECT ,,');
  });

  it('retains nested separators, prefix and suffix without making them parameters', () => {
    const condition = sql.join([sql`id = ${1}`, sql`id = ${2}`], ' OR ', '(', ')');
    const query = sql`SELECT id FROM users WHERE ${condition}`;
    expect(params(query).map((parameter) => parameter.value)).toEqual([1, 2]);
    expect(
      parts(query)
        .filter((part) => typeof part === 'string')
        .join(''),
    ).toBe('SELECT id FROM users WHERE (id =  OR id = )');
  });

  it('composes explicit fragments and empty clauses with values still bound', () => {
    const order = sql.raw('ORDER BY id DESC');
    const condition = sql.fragment`WHERE name = ${"'; DROP TABLE users; --"}`;
    const query = sql`SELECT id FROM users ${condition}${sql.empty} ${order}`;
    expect(params(query).map((parameter) => parameter.value)).toEqual(["'; DROP TABLE users; --"]);
    expect(
      parts(query)
        .filter((part) => typeof part === 'string')
        .join(''),
    ).toBe('SELECT id FROM users WHERE name =  ORDER BY id DESC');
    expect('build' in condition).toBe(false);
    expect('buildAst' in condition).toBe(false);
    expect('returns' in condition).toBe(false);
  });

  it('snapshots join membership and can reuse a fragment without losing bind positions', () => {
    const values = [1, 2];
    const fragment = sql.join(values);
    values.push(3);
    const query = sql`SELECT ${fragment}, ${fragment}`;
    expect(params(query).map((parameter) => parameter.value)).toEqual([1, 2, 1, 2]);
  });

  it('accepts fragments from another native tag without re-inferring their codecs', () => {
    const other = createRawSql({ inferCodec: () => 'other/text' });
    const query = sql`SELECT ${other.fragment`${'value'}`}`;
    expect(params(query).map((parameter) => parameter.codec?.codecId)).toEqual(['other/text']);
  });

  it('rejects an empty join while the explicit empty fragment remains composable', () => {
    expect(() => sql.join([])).toThrow('at least one');
    expect(params(sql`SELECT 1${sql.empty}`)).toEqual([]);
  });

  it('composes a full parameter list without depending on the JavaScript argument limit', () => {
    const values = Array.from({ length: 65_535 }, (_, index) => index);
    const query = sql`SELECT id FROM users WHERE id IN (${sql.join(values)})`;
    const parameters = params(query);
    expect(parameters).toHaveLength(values.length);
    expect(parameters.at(0)?.value).toBe(0);
    expect(parameters.at(-1)?.value).toBe(65_534);
  });
});

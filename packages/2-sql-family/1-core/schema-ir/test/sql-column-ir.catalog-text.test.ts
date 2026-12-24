import { dataType } from '@internal/framework-components/codec';
import { describe, expect, it } from 'vitest';
import { SqlColumnIR, type SqlColumnIRInput, sqlColumnTypesEqual } from '../src/ir/sql-column-ir';

const raw = dataType('sql/raw', { read: (json) => json });
const int4 = dataType('t/int4', { read: (json) => json });

/** A contract-derived column whose type is named by its catalog text. */
function expectedColumn(text: string, overrides: Partial<SqlColumnIRInput> = {}): SqlColumnIR {
  return new SqlColumnIR({
    name: 'c',
    typeText: text,
    nullable: false,
    storedType: raw,
    storedTypeParams: { sql: text },
    catalogText: text,
    ...overrides,
  });
}

function introspectedColumn(text: string, overrides: Partial<SqlColumnIRInput> = {}): SqlColumnIR {
  return new SqlColumnIR({
    name: 'c',
    typeText: text,
    nullable: false,
    reportedType: { text, kind: undefined, schema: 'pg_catalog', name: text },
    ...overrides,
  });
}

describe('a column whose type is named by its catalog text', () => {
  const integerColumn = introspectedColumn('integer', { storedType: int4, storedTypeParams: {} });

  it('matches a column the database reports with the same text, whichever side is asked, even where a data type claims it', () => {
    expect([
      expectedColumn('integer').isEqualTo(integerColumn),
      integerColumn.isEqualTo(expectedColumn('integer')),
      expectedColumn('ltree').isEqualTo(introspectedColumn('ltree')),
    ]).toEqual([true, true, true]);
  });

  it('differs from a column reported with another text, case included', () => {
    expect([
      expectedColumn('int4').isEqualTo(integerColumn),
      integerColumn.isEqualTo(expectedColumn('int4')),
      expectedColumn('LTREE').isEqualTo(introspectedColumn('ltree')),
    ]).toEqual([false, false, false]);
  });

  const inSchema = (text: string, qualifiedText: string, many = false) =>
    introspectedColumn(text, {
      many,
      reportedType: { text, qualifiedText, kind: undefined, schema: undefined, name: undefined },
    });

  it('matches a type by the schema its text names, whether or not the database reports the schema', () => {
    const bare = inSchema('vector(8)', 'pdb.vector(8)');
    const bareList = inSchema('vector(8)', 'pdb.vector(8)', true);
    const qualified = inSchema('pdb.vector(8)', 'pdb.vector(8)');
    expect({
      withoutSchema: expectedColumn('pdb.vector(8)').isEqualTo(bare),
      reversed: bare.isEqualTo(expectedColumn('pdb.vector(8)')),
      withSchema: expectedColumn('pdb.vector(8)').isEqualTo(qualified),
      list: expectedColumn('pdb.vector(8)[]').isEqualTo(bareList),
      listFlag: expectedColumn('pdb.vector(8)', { many: true }).isEqualTo(bareList),
      nameWithDot: expectedColumn('"a.b"').isEqualTo(inSchema('"a.b"', 'public."a.b"')),
      anotherSchema: expectedColumn('public.vector(8)').isEqualTo(bare),
      anotherLength: expectedColumn('pdb.vector(3)').isEqualTo(bare),
      bareName: expectedColumn('vector(8)').isEqualTo(qualified),
      needlessQuotes: expectedColumn('"pdb".vector(8)').isEqualTo(bare),
      needlessQuotesWithSchema: expectedColumn('"pdb".vector(8)').isEqualTo(qualified),
    }).toEqual({
      withoutSchema: true,
      reversed: true,
      withSchema: true,
      list: true,
      listFlag: true,
      nameWithDot: true,
      anotherSchema: false,
      anotherLength: false,
      bareName: false,
      needlessQuotes: false,
      needlessQuotesWithSchema: false,
    });
  });

  it('shows the reported type with its schema, as a contract writes it, when the text names another', () => {
    expect(
      expectedColumn('app.email').explainMismatch(inSchema('email', '"My Ext".email'))?.text,
    ).toContain('but the database reports ""My Ext".email"');
  });

  it('compares a list column with the reported element type and the list flag', () => {
    const tsvectors = introspectedColumn('tsvector', { many: true });
    expect([
      expectedColumn('tsvector', { many: true }).isEqualTo(tsvectors),
      expectedColumn('tsvector[]').isEqualTo(tsvectors),
      expectedColumn('tsvector').isEqualTo(tsvectors),
    ]).toEqual([true, true, false]);
  });

  it('matches another such column only when the texts match', () => {
    expect([
      sqlColumnTypesEqual(expectedColumn('circle'), expectedColumn('circle')),
      sqlColumnTypesEqual(expectedColumn('circle'), expectedColumn('tsvector')),
    ]).toEqual([true, false]);
  });

  const contractInteger = (overrides: Partial<SqlColumnIRInput> = {}) =>
    new SqlColumnIR({
      name: 'c',
      typeText: 'integer',
      nullable: false,
      storedType: int4,
      storedTypeParams: {},
      ...overrides,
    });

  it('matches a contract column of another data type by the text the database would report for it, whichever side is asked', () => {
    const integer = contractInteger({ expectedReportedText: 'integer' });
    const integers = contractInteger({ expectedReportedText: 'integer', many: true });
    expect({
      sameText: expectedColumn('integer').isEqualTo(integer),
      reversed: integer.isEqualTo(expectedColumn('integer')),
      list: expectedColumn('integer[]').isEqualTo(integers),
      renamed: expectedColumn('integer').isEqualTo(integer.withName('d')),
      otherText: expectedColumn('int4').isEqualTo(integer),
      withSchema: expectedColumn('app.integer').isEqualTo(integer),
      listAgainstElement: expectedColumn('integer').isEqualTo(integers),
    }).toEqual({
      sameText: true,
      reversed: true,
      list: true,
      renamed: true,
      otherText: false,
      withSchema: false,
      listAgainstElement: false,
    });
  });

  it('differs from a contract column of another data type whose reported text is not known', () => {
    expect(sqlColumnTypesEqual(expectedColumn('integer'), contractInteger())).toBe(false);
  });

  it('still compares nullability', () => {
    expect(
      expectedColumn('integer').isEqualTo(introspectedColumn('integer', { nullable: true })),
    ).toBe(false);
  });

  it('explains a type mismatch with both texts', () => {
    expect(expectedColumn('int4').explainMismatch(integerColumn)).toEqual({
      text: 'The column type is "int4", but the database reports "integer". A type named by its catalog text is compared with the text the database reports, exactly.',
      cause: 'differs',
    });
  });

  it('explains a mismatch with an unclaimed type by both texts', () => {
    expect(expectedColumn('ltree').explainMismatch(introspectedColumn('tsvector'))).toEqual({
      text: 'The column type is "ltree", but the database reports "tsvector". A type named by its catalog text is compared with the text the database reports, exactly.',
      cause: 'differs',
    });
  });
});

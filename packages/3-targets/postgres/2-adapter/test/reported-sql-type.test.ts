import { describe, expect, it } from 'vitest';
import { reportedSqlType } from '../src/core/reported-sql-type';

describe('reportedSqlType', () => {
  it('names the kind of each type Postgres distinguishes, and none for a base type', () => {
    const kinds = ['b', 'e', 'd', 'c', 'r', 'm', 'p'].map(
      (typtype) =>
        reportedSqlType({
          text: 't',
          typtype,
          schema: 'public',
          quotedSchema: 'public',
          name: 't',
          nameIsShared: false,
        }).kind,
    );
    expect(kinds).toEqual([
      undefined,
      'enum',
      'domain',
      'composite',
      'range',
      'multirange',
      undefined,
    ]);
  });

  it('removes the schema from the text of a base type outside pg_catalog', () => {
    expect(
      reportedSqlType({
        text: 'extensions.vector(3)',
        typtype: 'b',
        schema: 'extensions',
        quotedSchema: 'extensions',
        name: 'vector',
        nameIsShared: false,
      }),
    ).toEqual({
      text: 'vector(3)',
      qualifiedText: 'extensions.vector(3)',
      kind: undefined,
      schema: 'extensions',
      name: 'vector',
    });
  });

  it('keeps the schema of a base type whose name another type has', () => {
    expect(
      reportedSqlType({
        text: 'pdb.vector(8)',
        typtype: 'b',
        schema: 'pdb',
        quotedSchema: 'pdb',
        name: 'vector',
        nameIsShared: true,
      }),
    ).toEqual({
      text: 'pdb.vector(8)',
      qualifiedText: 'pdb.vector(8)',
      kind: undefined,
      schema: 'pdb',
      name: 'vector',
    });
  });

  it('removes a schema that format_type quotes', () => {
    const texts = [
      { text: '"My Ext".vector(3)', schema: 'My Ext', quotedSchema: '"My Ext"' },
      { text: '"a""b".vector', schema: 'a"b', quotedSchema: '"a""b"' },
    ].map((row) => {
      const reported = reportedSqlType({
        ...row,
        typtype: 'b',
        name: 'vector',
        nameIsShared: false,
      });
      return [reported.text, reported.qualifiedText];
    });
    expect(texts).toEqual([
      ['vector(3)', '"My Ext".vector(3)'],
      ['vector', '"a""b".vector'],
    ]);
  });

  it('keeps the text of a type with a kind, of a pg_catalog type, and of a type printed without its schema', () => {
    const texts = [
      { text: 'extensions.pair', typtype: 'c', schema: 'extensions', name: 'pair' },
      { text: 'email', typtype: 'd', schema: 'app', name: 'email' },
      { text: 'pg_catalog.int4', typtype: 'b', schema: 'pg_catalog', name: 'int4' },
      { text: 'vector(3)', typtype: 'b', schema: 'public', name: 'vector' },
    ].map((row) => {
      const reported = reportedSqlType({ ...row, quotedSchema: row.schema, nameIsShared: false });
      return [reported.text, reported.qualifiedText];
    });
    expect(texts).toEqual([
      ['extensions.pair', 'extensions.pair'],
      ['email', 'app.email'],
      ['pg_catalog.int4', undefined],
      ['vector(3)', 'public.vector(3)'],
    ]);
  });
});

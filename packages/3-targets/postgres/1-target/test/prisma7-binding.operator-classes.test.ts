import { describe, expect, it } from 'vitest';
import { prisma7PostgresOperatorClasses } from '../src/core/prisma7-operator-classes';

describe('the operator classes of the Prisma 7 binding of Postgres', () => {
  it.each([
    ['text_pattern_ops', 'text_pattern_ops'],
    [' JSONB_Path_Ops ', 'jsonb_path_ops'],
    ['"MyOps"', 'MyOps'],
    ['"desc"', 'desc'],
    ['"my""ops"', 'my"ops'],
    ['ÄB_ops', 'Äb_ops'],
  ])('reads the raw text %j as the class PostgreSQL finds for it', (sql, name) => {
    expect(prisma7PostgresOperatorClasses.raw(sql)).toEqual({ kind: 'class', name });
  });

  it.each([
    ['ext.gin_trgm_ops', 'gin_trgm_ops'],
    ['"My Ext" . "MyOps"', '"MyOps"'],
  ])('reads the raw text %j as a class with its schema', (sql, unqualified) => {
    expect(prisma7PostgresOperatorClasses.raw(sql)).toEqual({
      kind: 'schemaQualified',
      unqualified,
    });
  });

  it.each([
    ['gist_trgm_ops(siglen=32)', 'gist_trgm_ops'],
    ['ext."MyOps" (siglen = 32)', '"MyOps"'],
  ])('reads the raw text %j as a class with parameters', (sql, unqualified) => {
    expect(prisma7PostgresOperatorClasses.raw(sql)).toEqual({ kind: 'parameterized', unqualified });
  });

  it.each(['', 'text_ops DESC', 'desc', ' ASC ', 'a.b.c', '1ops', 'text_ops)'])(
    'reads the raw text %j as no class',
    (sql) => {
      expect(prisma7PostgresOperatorClasses.raw(sql)).toEqual({ kind: 'notAClass' });
    },
  );
});

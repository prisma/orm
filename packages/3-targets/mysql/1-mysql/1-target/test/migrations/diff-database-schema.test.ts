import { sqlTypeLookupsOf } from '@internal/family-sql/control';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import {
  diffMysqlSchema,
  mysqlContractToSchema,
} from '../../src/core/migrations/diff-database-schema';
import { contractOf, frameworkComponents, int, text } from './fixtures';

const types = sqlTypeLookupsOf(frameworkComponents);

describe('mysqlContractToSchema and diffMysqlSchema constraint names', () => {
  const contract = contractOf('mysql-constraint-names', {
    author: {
      columns: { id: int },
      primaryKey: { columns: ['id'] },
    },
    post: {
      columns: { id: int, authorId: int, reviewerId: int, slug: text, code: text },
      primaryKey: { columns: ['id'] },
      uniques: [{ columns: ['slug'] }, { columns: ['code'], name: 'post_custom_code_uq' }],
      foreignKeys: [
        {
          source: { namespaceId: '__unbound__', tableName: 'post', columns: ['authorId'] },
          target: { namespaceId: '__unbound__', tableName: 'author', columns: ['id'] },
          index: false,
        },
        {
          source: { namespaceId: '__unbound__', tableName: 'post', columns: ['reviewerId'] },
          target: { namespaceId: '__unbound__', tableName: 'author', columns: ['id'] },
          name: 'post_custom_reviewer_fk',
          index: false,
        },
      ],
    },
  });

  it('stamps default foreign key and unique names and keeps explicit names', () => {
    const schema = mysqlContractToSchema(contract, types);
    const post = schema.tables['post']!;
    expect(post.foreignKeys.map((fk) => fk.name)).toEqual([
      'post_authorId_fkey',
      'post_custom_reviewer_fk',
    ]);
    expect(post.uniques.map((u) => u.name)).toEqual(['post_slug_key', 'post_custom_code_uq']);
  });

  it('reports foreign key and unique name mismatches in diffMysqlSchema', () => {
    const expected = mysqlContractToSchema(contract, types);
    const expectedPost = expected.tables['post']!;
    const drifted = new SqlSchemaIR({
      tables: {
        author: expected.tables['author']!,
        post: {
          name: expectedPost.name,
          columns: expectedPost.columns,
          ...(expectedPost.primaryKey === undefined ? {} : { primaryKey: expectedPost.primaryKey }),
          indexes: expectedPost.indexes,
          foreignKeys: [
            {
              columns: ['authorId'],
              referencedTable: 'author',
              referencedColumns: ['id'],
              name: 'post_ibfk_1',
            },
            {
              columns: ['reviewerId'],
              referencedTable: 'author',
              referencedColumns: ['id'],
              name: 'post_custom_reviewer_fk',
            },
          ],
          uniques: [
            { columns: ['slug'], name: 'slug' },
            { columns: ['code'], name: 'post_custom_code_uq' },
          ],
        },
      },
    });

    const diff = diffMysqlSchema({ contract, schema: drifted, frameworkComponents });
    expect(diff.issues).toEqual([
      expect.objectContaining({
        path: ['database', 'post', 'foreign-key:authorId->.author(id)'],
        expected: expect.objectContaining({ name: 'post_authorId_fkey' }),
        actual: expect.objectContaining({ name: 'post_ibfk_1' }),
      }),
      expect.objectContaining({
        path: ['database', 'post', 'unique:slug'],
        expected: expect.objectContaining({ name: 'post_slug_key' }),
        actual: expect.objectContaining({ name: 'slug' }),
      }),
    ]);
  });

  it('reports no issues when live constraint names match the expected names', () => {
    const expected = mysqlContractToSchema(contract, types);
    const diff = diffMysqlSchema({ contract, schema: expected, frameworkComponents });
    expect(diff.issues).toEqual([]);
  });
});

import {
  defineContract,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import type { IndexTypeEntry } from '@internal/sql-contract/index-types';
import { isMaterializedSqlNamespace, type SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import pgvectorPack from '../src/exports/pack';
import { loadPslContract } from './helpers/psl-contract';

const int4Column = { codecId: 'pg/int4@1' } as const;

function entry(type: string): IndexTypeEntry {
  const found = pgvectorPack.indexTypes.entries.find((candidate) => candidate.type === type);
  if (found === undefined) throw new Error(`pgvector registers no index type "${type}"`);
  return found;
}

function accepts(type: string, options: Record<string, unknown>): boolean {
  const result = entry(type).options['~standard'].validate(options);
  if (result instanceof Promise) throw new Error('validators answer synchronously');
  return result.issues === undefined;
}

function postIndexes(storage: SqlStorage) {
  const namespace = storage.namespaces['public'];
  if (!isMaterializedSqlNamespace(namespace)) throw new Error('no public namespace');
  return namespace.entries.table?.['post']?.indexes;
}

describe('pgvector index types', () => {
  it('registers hnsw and ivfflat as access methods', () => {
    expect(
      pgvectorPack.indexTypes.entries.map(({ type, accessMethod }) => ({ type, accessMethod })),
    ).toEqual([
      { type: 'hnsw', accessMethod: undefined },
      { type: 'ivfflat', accessMethod: undefined },
    ]);
  });

  it.each([
    ['hnsw', {}],
    ['hnsw', { m: 16, ef_construction: 64 }],
    ['hnsw', { m: '16', ef_construction: '64' }],
    ['ivfflat', {}],
    ['ivfflat', { lists: 100 }],
    ['ivfflat', { lists: '100' }],
    ['hnsw', { m: 2, ef_construction: 4 }],
    ['hnsw', { m: '100', ef_construction: '1000' }],
    ['ivfflat', { lists: 1 }],
    ['ivfflat', { lists: '32768' }],
  ])('%s accepts %j', (type, options) => {
    expect(accepts(type, options)).toBe(true);
  });

  it.each([
    ['hnsw', { lists: 100 }],
    ['hnsw', { m: 16, ef: 64 }],
    ['hnsw', { m: 'sixteen' }],
    ['hnsw', { m: '1.5' }],
    ['hnsw', { m: 0 }],
    ['hnsw', { m: 1.5 }],
    ['ivfflat', { m: 16 }],
    ['ivfflat', { lists: '-1' }],
    ['ivfflat', { lists: true }],
    ['hnsw', { m: 1 }],
    ['hnsw', { m: '101' }],
    ['hnsw', { ef_construction: 3 }],
    ['hnsw', { ef_construction: '1001' }],
    ['ivfflat', { lists: 0 }],
    ['ivfflat', { lists: 32769 }],
    ['ivfflat', { lists: '100000' }],
  ])('%s refuses %j', (type, options) => {
    expect(accepts(type, options)).toBe(false);
  });
});

describe('an hnsw expression index written in TypeScript', () => {
  it('lowers to an index of type hnsw with its options', () => {
    const contract = defineContract(
      {
        requiredCapabilities: [...postgres18, ...postgresDriver],
        extensions: { pgvector: pgvectorPack },
      },
      ({ field, model, type }) => ({
        models: {
          Post: model('Post', {
            fields: {
              id: field.column(int4Column).id(),
              embedding: field.column(type.pgvector.Vector(3)),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'post',
            indexes: [
              constraints.index({
                expression: sql`"embedding" vector_cosine_ops`,
                type: 'hnsw',
                options: { m: 16, ef_construction: 64 },
                name: 'post_embedding',
              }),
              constraints.index({
                expression: {
                  fields: [cols.embedding],
                  render: ([column]) => `"${column?.name}" vector_l2_ops`,
                },
                type: 'ivfflat',
                options: { lists: 100 },
                name: 'post_embedding_l2',
              }),
            ],
          })),
        },
      }),
    );

    expect(postIndexes(contract.storage)).toMatchObject([
      {
        expression: '"embedding" vector_cosine_ops',
        type: 'hnsw',
        options: { m: 16, ef_construction: 64 },
        prefix: 'post_embedding',
      },
      {
        expression: '"embedding" vector_l2_ops',
        type: 'ivfflat',
        options: { lists: 100 },
        prefix: 'post_embedding_l2',
      },
    ]);
  });
});

describe('an hnsw expression index written in a Prisma schema', () => {
  const load = (indexAttribute: string) =>
    loadPslContract(`extension vector {}

model Post {
  id        Int                @id
  embedding pgvector.Vector(3)

  ${indexAttribute}
  @@map("post")
}
`);

  it('loads with its options as the strings PSL writes', async () => {
    const contract = await load(
      '@@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16", ef_construction: "64" }, name: "post_embedding")',
    );

    expect(postIndexes(contract.storage)).toMatchObject([
      {
        expression: '"embedding" vector_cosine_ops',
        type: 'hnsw',
        options: { m: '16', ef_construction: '64' },
        prefix: 'post_embedding',
      },
    ]);
  });

  it('refuses an option the type does not have', async () => {
    await expect(
      load(
        '@@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { lists: "100" }, name: "post_embedding")',
      ),
    ).rejects.toThrow(/invalid options for type "hnsw"/);
  });
});

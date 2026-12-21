import {
  defineContract,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import { test } from 'vitest';
import pgvectorPack from '../src/exports/pack';

const int4Column = { codecId: 'pg/int4@1' } as const;

test('an hnsw index takes m and ef_construction as numbers or numeric strings, and no other option', () => {
  defineContract(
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
        }).sql(({ constraints }) => ({
          table: 'post',
          indexes: [
            constraints.index({
              expression: sql`"embedding" vector_cosine_ops`,
              type: 'hnsw',
              options: { m: 16, ef_construction: '64' },
              name: 'post_hnsw',
            }),
            constraints.index({
              expression: sql`"embedding" vector_cosine_ops`,
              type: 'ivfflat',
              options: { lists: 100 },
              name: 'post_ivfflat',
            }),
            // @ts-expect-error lists is an ivfflat option, not an hnsw one
            constraints.index({
              expression: sql`"embedding" vector_cosine_ops`,
              type: 'hnsw',
              options: { lists: 100 },
              name: 'post_wrong_option',
            }),
            // @ts-expect-error m is a number or a numeric string
            constraints.index({
              expression: sql`"embedding" vector_cosine_ops`,
              type: 'hnsw',
              options: { m: 'sixteen' },
              name: 'post_wrong_value',
            }),
          ],
        })),
      },
    }),
  );
});

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import pgTrgm from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
  readonly indexes: boolean;
  readonly titleIndexName?: string;
}

export const postContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { pg_trgm: pgTrgm },
      entities: options.extension ? [extension('pg_trgm')] : [],
    },
    ({ field, model, type }) => ({
      models: {
        Post: model('Post', {
          fields: {
            id: field.column(type.Int()).id(),
            title: field.column(type.String()),
            body: field.column(type.String()).optional(),
          },
        }).sql(({ constraints }) => ({
          table: 'post',
          indexes: options.indexes
            ? [
                constraints.index({
                  expression: sql`"title" gin_trgm_ops`,
                  type: 'gin',
                  options: {},
                  name: options.titleIndexName ?? 'post_title_trgm',
                }),
                constraints.index({
                  expression: sql`"body" gist_trgm_ops`,
                  type: 'gist',
                  options: {},
                  name: 'post_body_trgm',
                }),
              ]
            : [],
        })),
      },
    }),
  );

export const contract = postContract({ extension: true, indexes: true });
export type Contract = typeof contract;

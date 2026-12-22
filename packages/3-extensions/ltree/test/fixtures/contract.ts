import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { ltree } from '../../src/exports/column-types';
import ltreePack from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
  readonly index: boolean;
}

export const categoryContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { ltree: ltreePack },
      entities: options.extension ? [extension('ltree')] : [],
    },
    ({ field, model, type }) => ({
      models: {
        Category: model('Category', {
          fields: {
            id: field.column(type.Int()).id(),
            name: field.column(type.String()),
            path: field.column(ltree()),
            movedFrom: field.column(ltree()).optional(),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'category',
          indexes: options.index
            ? [constraints.index([cols.path], { name: 'category_path', type: 'gist', options: {} })]
            : [],
        })),
      },
    }),
  );

export const contract = categoryContract({ extension: true, index: true });
export type Contract = typeof contract;

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { hstore } from '../../src/exports/column-types';
import hstorePack from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
  readonly index: boolean;
}

export const productContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { hstore: hstorePack },
      entities: options.extension ? [extension('hstore')] : [],
    },
    ({ field, model, type }) => ({
      models: {
        Product: model('Product', {
          fields: {
            id: field.column(type.Int()).id(),
            name: field.column(type.String()),
            attributes: field.column(hstore()),
            overrides: field.column(hstore()).optional(),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'product',
          indexes: options.index
            ? [
                constraints.index([cols.attributes], {
                  name: 'product_attributes',
                  type: 'gin',
                  options: {},
                }),
                constraints.index([cols.overrides], {
                  name: 'product_overrides',
                  type: 'gist',
                  options: {},
                }),
              ]
            : [],
        })),
      },
    }),
  );

export const contract = productContract({ extension: true, index: true });
export type Contract = typeof contract;

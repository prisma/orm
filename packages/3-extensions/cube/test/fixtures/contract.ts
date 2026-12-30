import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { cube } from '../../src/exports/column-types';
import cubePack from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
  readonly index: boolean;
}

export const placeContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { cube: cubePack },
      entities: options.extension ? [extension('cube')] : [],
    },
    ({ field, model, type }) => ({
      models: {
        Place: model('Place', {
          fields: {
            id: field.column(type.Int()).id(),
            position: field.column(cube()),
            area: field.column(cube()).optional(),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'place',
          indexes: options.index
            ? [
                constraints.index([cols.position], {
                  name: 'place_position',
                  type: 'gist',
                  options: {},
                }),
              ]
            : [],
        })),
      },
    }),
  );

export const contract = placeContract({ extension: true, index: true });
export type Contract = typeof contract;

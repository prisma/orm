import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { ltree } from '../../src/exports/column-types';
import ltreePack from '../../src/exports/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { ltree: ltreePack },
    entities: [extension('ltree')],
  },
  ({ field, model, type }) => ({
    models: {
      Category: model('Category', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          path: field.column(ltree()).unique(),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'category',
        indexes: [
          constraints.index([cols.path], { name: 'category_path', type: 'gist', options: {} }),
        ],
      })),
    },
  }),
);

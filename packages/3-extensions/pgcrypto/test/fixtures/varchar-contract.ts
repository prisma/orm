import { citext } from '@internal/extension-citext/column-types';
import citextPack from '@internal/extension-citext/pack';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import pgcrypto from '../../src/exports/pack';

export const varcharContract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgcrypto, citext: citextPack },
    entities: [extension('pgcrypto'), extension('citext')],
  },
  ({ field, model, type }) => ({
    models: {
      Tag: model('Tag', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.Varchar(64)),
          code: field.column(type.Char(8)),
          label: field.column(citext()),
          sealed: field.column(type.Bytes()),
        },
      }).sql({ table: 'tag' }),
    },
  }),
);

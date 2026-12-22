import { defineContract, mariadb10_11, mariadbDriver } from '@prisma/orm-mariadb/contract-builder';
import {
  mariadb as fixture,
  mariadbRegistration as fixtureRegistration,
} from 'declaration-emit-index-type-extension/pack';

export const indexTypeMariadb = defineContract(
  {
    extensions: { fixture, fixtureRegistration },
    requiredCapabilities: [...mariadb10_11, ...mariadbDriver],
  },
  ({ field, model, type }) => ({
    models: {
      Note: model('Note', {
        fields: {
          id: field.column(type.Int()).id(),
          body: field.column(type.String()),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'note',
        indexes: [
          constraints.index([cols.body], { type: 'fixture_am', options: { key_column: 'id' } }),
          constraints.index([cols.id], {
            type: 'fixture_registered_am',
            options: { key_column: 'body' },
          }),
        ],
      })),
    },
  }),
);

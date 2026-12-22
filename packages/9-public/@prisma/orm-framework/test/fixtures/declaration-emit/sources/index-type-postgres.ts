import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';
import {
  postgres as fixture,
  postgresRegistration as fixtureRegistration,
} from 'declaration-emit-index-type-extension/pack';

export const indexTypePostgres = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { fixture, fixtureRegistration },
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

import { defineContract, sqlite3_38, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';
import {
  sqlite as fixture,
  sqliteRegistration as fixtureRegistration,
} from 'declaration-emit-index-type-extension/pack';

export const indexTypeSqlite = defineContract(
  {
    extensions: { fixture, fixtureRegistration },
    requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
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

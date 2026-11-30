import { defineContract } from '@prisma/orm-mysql/contract-builder';
import { mysql as fixture } from 'declaration-emit-index-type-extension/pack';

export const indexTypeMysql = defineContract(
  { extensions: { fixture } },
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
        ],
      })),
    },
  }),
);
